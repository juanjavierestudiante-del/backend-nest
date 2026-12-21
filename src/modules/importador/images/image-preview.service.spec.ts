import { ConfigService } from '@nestjs/config';
import {
  BadGatewayException,
  ConflictException,
  GatewayTimeoutException,
  NotFoundException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { ImportadorDraftStore } from '../drafts/importador-draft.store.js';
import type { AddImageCandidateInput } from './image-preparation.types.js';
import {
  ImagePreparationStore,
  operationPayloadHash,
} from './image-preparation.store.js';
import { ImagePreviewProcessor } from './image-preview.processor.js';
import {
  ImagePreviewOutputTooLargeError,
  ImagePreviewTimeoutError,
  ImagePreviewTransportError,
} from './image-preview.errors.js';
import {
  ImagePreviewSsrfPolicy,
  type PreviewDnsResolver,
} from './image-preview.ssrf-policy.js';
import {
  ExplicitOriginPreviewSourceResolver,
  type ImagePreviewCandidateSource,
  type ImagePreviewOriginSelection,
  type ImagePreviewSourceResolver,
} from './image-preview.source.js';
import type {
  ImagePreviewTransport,
  ImagePreviewTransportRequest,
  ImagePreviewTransportResponse,
} from './image-preview.transport.js';
import { ImagePreviewService } from './image-preview.service.js';

function candidateInput(providerResultId: string): AddImageCandidateInput {
  const external = {
    provider: 'fixture',
    providerResultId,
    sourcePageUrl: `https://fixture.invalid/products/${providerResultId}`,
    originalImageUrl: `https://fixture.invalid/images/${providerResultId}.jpg`,
  };
  const match = { quality: 'exact' as const, score: 0.9, labels: [] };
  const license = {
    status: 'unknown' as const,
    name: null,
    url: null,
    attribution: null,
    verification: 'not_verified' as const,
  };
  return {
    provider: 'fixture',
    external,
    title: `Candidato ${providerResultId}`,
    author: 'Fixture',
    thumbnail: null,
    previewStatus: 'not_downloaded',
    match,
    license,
    origins: [
      {
        provider: 'fixture',
        providerResultId,
        sourcePageUrl: external.sourcePageUrl,
        originalImageUrl: external.originalImageUrl,
        previewImageUrl: null,
        modality: 'text',
        match: { ...match, labels: [] },
        license: { ...license },
      },
    ],
  };
}

class FakeResolver implements PreviewDnsResolver {
  calls: string[] = [];
  constructor(private readonly addresses: string[] = ['93.184.216.34']) {}
  async resolve(hostname: string): Promise<string[]> {
    this.calls.push(hostname);
    return [...this.addresses];
  }
}

class FakeSourceResolver implements ImagePreviewSourceResolver {
  calls = 0;
  constructor(
    private readonly url: string | null = 'https://images.example.com/source-image',
  ) {}
  resolve(): ImagePreviewCandidateSource | null {
    this.calls += 1;
    return this.url ? { url: this.url } : null;
  }
}

class FakeTransport implements ImagePreviewTransport {
  calls = 0;
  requests: ImagePreviewTransportRequest[] = [];
  handler: (request: ImagePreviewTransportRequest) => Promise<ImagePreviewTransportResponse>;

  constructor(
    body: Buffer = Buffer.from(''),
    handler?: (request: ImagePreviewTransportRequest) => Promise<ImagePreviewTransportResponse>,
  ) {
    this.handler =
      handler ??
      (async () => ({
        status: 200,
        headers: { 'content-type': 'image/png' },
        body,
      }));
  }

  async fetchThumbnail(
    request: ImagePreviewTransportRequest,
  ): Promise<ImagePreviewTransportResponse> {
    this.calls += 1;
    this.requests.push(request);
    return this.handler(request);
  }
}

async function makePng(width = 64, height = 48): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 20, g: 120, b: 220 },
    },
  })
    .png()
    .toBuffer();
}

describe('ImagePreviewService', () => {
  let draftRoot: string;
  let imagesRoot: string;
  let drafts: ImportadorDraftStore;
  let store: ImagePreparationStore;
  let processor: ImagePreviewProcessor;
  let policy: ImagePreviewSsrfPolicy;
  let dns: FakeResolver;
  let sourceResolver: FakeSourceResolver;
  let sourcePng: Buffer;
  let sourceJpeg: Buffer;
  let draftId: string;
  let preparationId: string;
  let searchId: string;
  let candidateId: string;
  let otherCandidateId: string;
  let revision: number;
  let draftFile: string;

  beforeEach(async () => {
    draftRoot = await mkdtemp(path.join(os.tmpdir(), 'importador-preview-draft-'));
    imagesRoot = await mkdtemp(path.join(os.tmpdir(), 'importador-preview-images-'));
    drafts = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: draftRoot, IMPORTADOR_ENABLED: true }),
    );
    await drafts.onModuleInit();
    store = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: imagesRoot }),
    );
    processor = new ImagePreviewProcessor();
    dns = new FakeResolver();
    policy = new ImagePreviewSsrfPolicy(dns);
    sourceResolver = new FakeSourceResolver();
    sourcePng = await makePng();
    sourceJpeg = await sharp({
      create: {
        width: 48,
        height: 32,
        channels: 3,
        background: { r: 180, g: 40, b: 60 },
      },
    })
      .jpeg()
      .toBuffer();

    const draft = await drafts.create('Borrador preview', 'Inicio');
    draftId = draft.id;
    draftFile = path.join(draftRoot, draftId, 'draft.json');
    const prep = await store.getOrCreateDraftPreparation(draft.id);
    preparationId = prep.id;
    const search = await store.recordSearch(
      prep.id,
      {
        purpose: 'exploratory',
        mode: 'text',
        textMatch: 'all_terms',
        text: 'globo',
        provider: 'fixture',
        executionMode: 'text_only',
        fichaFingerprint: null,
      },
      { expectedRevision: prep.revision, idempotencyKey: 'preview-service-search' },
    );
    searchId = search.result.id;
    const candidates = await store.recordCandidates(
      prep.id,
      searchId,
      [candidateInput('r1'), candidateInput('r2')],
      {
        expectedRevision: search.manifest.revision,
        idempotencyKey: 'preview-service-candidates',
      },
    );
    candidateId = candidates.result.addedIds[0];
    otherCandidateId = candidates.result.addedIds[1];
    revision = candidates.manifest.revision;
  });

  afterEach(async () => {
    await drafts?.onModuleDestroy().catch(() => undefined);
    await rm(draftRoot, { recursive: true, force: true });
    await rm(imagesRoot, { recursive: true, force: true });
  });

  function makeService(
    transport: ImagePreviewTransport | undefined,
    resolver: ImagePreviewSourceResolver | undefined = sourceResolver,
    policyOverride: ImagePreviewSsrfPolicy = policy,
  ): ImagePreviewService {
    return new ImagePreviewService(
      drafts,
      store,
      processor,
      policyOverride,
      transport,
      resolver,
    );
  }

  it('sin fuente explícita devuelve error controlado y no usa URLs de procedencia ni transporte', async () => {
    const transport = new FakeTransport(sourcePng);
    const resolver = new FakeSourceResolver(null);
    const service = makeService(transport, resolver);
    await expect(
      service.requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'preview-no-source',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(resolver.calls).toBe(1);
    expect(transport.calls).toBe(0);
    expect(dns.calls).toEqual([]);
    const manifest = await store.getPreparation(preparationId);
    expect(manifest.revision).toBe(revision);
    expect(manifest.searches).toHaveLength(1);
    expect(manifest.candidates.find((c) => c.id === candidateId)?.previewStatus).toBe(
      'not_downloaded',
    );
    expect(manifest.operations).toHaveLength(2);
  });

  it('genera, valida, almacena y sirve la miniatura sin mutar draft, aprobación, snapshots ni selecciones', async () => {
    const transport = new FakeTransport(sourcePng, async () => ({
      status: 200,
      headers: { 'content-type': 'text/html' }, // cabecera deliberadamente falsa
      body: sourcePng,
    }));
    const service = makeService(transport);
    const draftBefore = await readFile(draftFile);
    const result = await service.requestPreview(draftId, searchId, candidateId, {
      idempotencyKey: 'preview-ok',
    });
    expect(result).toMatchObject({
      searchId,
      candidateId,
      previewStatus: 'cached',
      width: 64,
      height: 48,
      replayed: false,
    });
    expect(result.thumbnail.mime).toBe('image/webp');
    expect(result.thumbnail.fileId).toMatch(/^thumb_[0-9a-f]{64}$/);
    expect(result.thumbnail.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(transport.calls).toBe(1);
    expect(transport.requests[0]).toMatchObject({
      url: 'https://images.example.com/source-image',
      hostname: 'images.example.com',
      port: 443,
      resolvedAddresses: ['93.184.216.34'],
    });
    expect(JSON.stringify(result)).not.toContain(imagesRoot);
    expect(JSON.stringify(result)).not.toContain('images.example.com');
    expect(JSON.stringify(result)).not.toContain('fixture.invalid');

    const manifest = await store.getPreparation(preparationId);
    expect(manifest.revision).toBe(revision + 1);
    expect(manifest.searches).toEqual(
      (await store.readDraftPreparation(draftId))?.searches,
    );
    expect(manifest.selections).toEqual([]);
    expect(manifest.candidates.find((c) => c.id === candidateId)).toMatchObject({
      previewStatus: 'cached',
      status: 'available',
      thumbnail: result.thumbnail,
    });
    expect(manifest.candidates.find((c) => c.id === otherCandidateId)?.previewStatus).toBe(
      'not_downloaded',
    );
    expect(await readFile(draftFile)).toEqual(draftBefore);
    const draftAfter = await drafts.get(draftId);
    expect(draftAfter.fichaApproval?.status).toBe('not_approved');
    expect(draftAfter.approvedSnapshots).toEqual([]);

    const file = await service.getPreviewFile(draftId, searchId, candidateId);
    expect(file.bytes.length).toBe(result.thumbnail.size);
    expect(file.mime).toBe('image/webp');
    expect(file.size).toBe(result.thumbnail.size);
    expect(file.sha256).toBe(result.thumbnail.sha256);
    expect(file.width).toBe(64);
    expect(file.height).toBe(48);
    expect(await store.getPreparation(preparationId)).toMatchObject({
      revision: revision + 1,
    });
  });

  it('replay de la misma clave no repite transporte ni revisión y rechaza conflictos de payload/acción', async () => {
    const transport = new FakeTransport(sourcePng);
    const service = makeService(transport);
    const first = await service.requestPreview(draftId, searchId, candidateId, {
      idempotencyKey: 'preview-replay',
    });
    const revisionAfter = (await store.getPreparation(preparationId)).revision;
    const replay = await service.requestPreview(draftId, searchId, candidateId, {
      idempotencyKey: 'preview-replay',
    });
    expect(replay.replayed).toBe(true);
    expect(replay.thumbnail).toEqual(first.thumbnail);
    expect(transport.calls).toBe(1);
    expect((await store.getPreparation(preparationId)).revision).toBe(revisionAfter);

    await expect(
      service.requestPreview(draftId, searchId, otherCandidateId, {
        idempotencyKey: 'preview-replay',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'preview-service-search',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transport.calls).toBe(1);
  });

  it('una clave nueva sobre miniatura cached reutiliza el archivo íntegro sin transporte ni sobrescritura', async () => {
    const transport = new FakeTransport(sourcePng);
    const service = makeService(transport);
    const first = await service.requestPreview(draftId, searchId, candidateId, {
      idempotencyKey: 'preview-first-key',
    });
    const filePath = path.join(
      imagesRoot,
      preparationId,
      'cache',
      'thumbs',
      `${first.thumbnail.fileId}.webp`,
    );
    const fileBefore = await readFile(filePath);
    const mtimeBefore = (await stat(filePath)).mtimeMs;
    const cached = await service.requestPreview(draftId, searchId, candidateId, {
      idempotencyKey: 'preview-second-key',
    });
    expect(cached.replayed).toBe(false);
    expect(cached.thumbnail).toEqual(first.thumbnail);
    expect(transport.calls).toBe(1);
    expect(await readFile(filePath)).toEqual(fileBefore);
    expect((await stat(filePath)).mtimeMs).toBe(mtimeBefore);
    expect((await store.getPreparation(preparationId)).revision).toBe(revision + 2);
  });

  it('miniaturas corruptas o ausentes no se sirven y no se sobrescriben', async () => {
    const transport = new FakeTransport(sourcePng);
    const service = makeService(transport);
    const first = await service.requestPreview(draftId, searchId, candidateId, {
      idempotencyKey: 'preview-corrupt-origin',
    });
    const filePath = path.join(
      imagesRoot,
      preparationId,
      'cache',
      'thumbs',
      `${first.thumbnail.fileId}.webp`,
    );
    await writeFile(filePath, Buffer.from('corrupto'));
    await expect(
      service.getPreviewFile(draftId, searchId, candidateId),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(
      service.requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'preview-corrupt-new-key',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(transport.calls).toBe(1);
    expect(await readFile(filePath)).toEqual(Buffer.from('corrupto'));
  });

  it('valida pertenencia: búsqueda/candidato inexistente, definitiva, ajena y candidato descartado', async () => {
    const transport = new FakeTransport(sourcePng);
    const service = makeService(transport);
    await expect(
      service.requestPreview(draftId, 'search_no_existe', candidateId, {
        idempotencyKey: 'scope-missing-search',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.requestPreview(draftId, searchId, 'cand_no_existe', {
        idempotencyKey: 'scope-missing-candidate',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    const current = await store.getPreparation(preparationId);
    const definitive = await store.recordSearch(
      preparationId,
      {
        purpose: 'definitive',
        mode: 'text',
        textMatch: 'all_terms',
        text: 'globo',
        provider: 'fixture',
        executionMode: 'text_only',
        fichaFingerprint: null,
      },
      { expectedRevision: current.revision, idempotencyKey: 'preview-scope-definitive' },
    );
    await expect(
      service.requestPreview(draftId, definitive.result.id, candidateId, {
        idempotencyKey: 'scope-definitive',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    const secondSearch = await store.recordSearch(
      preparationId,
      {
        purpose: 'exploratory',
        mode: 'text',
        textMatch: 'all_terms',
        text: 'otro',
        provider: 'fixture',
        executionMode: 'text_only',
        fichaFingerprint: null,
      },
      {
        expectedRevision: definitive.manifest.revision,
        idempotencyKey: 'preview-scope-second-search',
      },
    );
    await expect(
      service.requestPreview(draftId, secondSearch.result.id, candidateId, {
        idempotencyKey: 'scope-other-search',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    const otherDraft = await drafts.create('Otro', 'Inicio');
    const otherPrep = await store.getOrCreateDraftPreparation(otherDraft.id);
    await expect(
      service.requestPreview(otherDraft.id, searchId, candidateId, {
        idempotencyKey: 'scope-other-draft',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(otherPrep.id).not.toBe(preparationId);

    const latest = await store.getPreparation(preparationId);
    await store.discardExploratoryCandidate(
      draftId,
      searchId,
      candidateId,
      { expectedRevision: latest.revision, idempotencyKey: 'scope-discard' },
    );
    await expect(
      service.requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'scope-discarded',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transport.calls).toBe(0);
    await expect(
      service.getPreviewFile(draftId, searchId, candidateId),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('un fallo de transporte, timeout, HTTP, tamaño o contenido deja el candidato en not_downloaded sin estado parcial', async () => {
    const draftBefore = await readFile(draftFile);
    const failing = new FakeTransport(sourcePng, async () => {
      throw new ImagePreviewTransportError('fallo simulado', 'connection_error');
    });
    const serviceFail = makeService(failing);
    await expect(
      serviceFail.requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'transport-fail',
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);

    const timeout = new FakeTransport(sourcePng, async () => {
      throw new ImagePreviewTimeoutError('timeout simulado');
    });
    await expect(
      makeService(timeout).requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'transport-timeout',
      }),
    ).rejects.toBeInstanceOf(GatewayTimeoutException);

    const status = new FakeTransport(sourcePng, async () => ({
      status: 404,
      headers: {},
      body: Buffer.from('no encontrado'),
    }));
    await expect(
      makeService(status).requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'transport-status',
      }),
    ).rejects.toBeInstanceOf(BadGatewayException);

    const html = new FakeTransport(sourcePng, async () => ({
      status: 200,
      headers: { 'content-type': 'image/png' },
      body: Buffer.from('<!doctype html><html><body>no es imagen</body></html>'),
    }));
    await expect(
      makeService(html).requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'transport-html',
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    const oversized = new FakeTransport(sourcePng, async () => ({
      status: 200,
      headers: {},
      body: Buffer.alloc(10 * 1024 * 1024 + 1),
    }));
    await expect(
      makeService(oversized).requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'transport-oversized',
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    const manifest = await store.getPreparation(preparationId);
    expect(manifest.revision).toBe(revision);
    expect(manifest.operations).toHaveLength(2);
    expect(manifest.candidates.find((c) => c.id === candidateId)?.previewStatus).toBe(
      'not_downloaded',
    );
    expect(await readFile(draftFile)).toEqual(draftBefore);
  });

  it('ignora Content-Type falso y acepta JPEG real; aplica SSRF y valida redirecciones públicas', async () => {
    const jpegTransport = new FakeTransport(sourceJpeg, async () => ({
      status: 200,
      headers: { 'content-type': 'text/plain' },
      body: sourceJpeg,
    }));
    const jpegService = makeService(jpegTransport);
    const fromJpeg = await jpegService.requestPreview(
      draftId,
      searchId,
      otherCandidateId,
      { idempotencyKey: 'preview-jpeg' },
    );
    expect(fromJpeg.width).toBe(48);
    expect(fromJpeg.height).toBe(32);
    expect(fromJpeg.thumbnail.mime).toBe('image/webp');

    const privateDns = new FakeResolver(['10.0.0.4']);
    const ssrfService = makeService(
      new FakeTransport(sourcePng),
      sourceResolver,
      new ImagePreviewSsrfPolicy(privateDns),
    );
    await expect(
      ssrfService.requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'preview-ssrf',
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);

    const redirectTransport = new FakeTransport(sourcePng, async (request) => {
      if (request.url.endsWith('/source-image')) {
        return {
          status: 302,
          headers: { Location: 'https://images.example.com/final-image' },
          body: Buffer.alloc(0),
        };
      }
      return { status: 200, headers: {}, body: sourcePng };
    });
    const redirectService = makeService(redirectTransport);
    const redirected = await redirectService.requestPreview(
      draftId,
      searchId,
      candidateId,
      { idempotencyKey: 'preview-redirect' },
    );
    expect(redirected.previewStatus).toBe('cached');
    expect(redirectTransport.calls).toBe(2);

    const beforePrivate = await store.getPreparation(preparationId);
    const third = await store.recordCandidates(
      preparationId,
      searchId,
      [candidateInput('r3')],
      { expectedRevision: beforePrivate.revision, idempotencyKey: 'preview-third-candidate' },
    );
    const thirdCandidateId = third.result.addedIds[0];
    const privateRedirect = new FakeTransport(sourcePng, async () => ({
      status: 302,
      headers: { location: 'https://127.0.0.1/privado' },
      body: Buffer.alloc(0),
    }));
    await expect(
      makeService(privateRedirect).requestPreview(draftId, searchId, thirdCandidateId, {
        idempotencyKey: 'preview-private-redirect',
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('mapea salida mayor a 500 KiB a error controlado sin persistir miniatura', async () => {
    const oversizedProcessor = {
      generateThumbnail: async () => {
        throw new ImagePreviewOutputTooLargeError(
          'La miniatura normalizada supera el tamaño máximo de salida.',
        );
      },
      validateStoredThumbnail: async () => {
        throw new Error('no debe validarse');
      },
    } as unknown as ImagePreviewProcessor;
    const transport = new FakeTransport(sourcePng);
    const service = new ImagePreviewService(
      drafts,
      store,
      oversizedProcessor,
      policy,
      transport,
      sourceResolver,
    );
    await expect(
      service.requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'preview-output-oversized',
      }),
    ).rejects.toBeInstanceOf(UnprocessableEntityException);
    const manifest = await store.getPreparation(preparationId);
    expect(manifest.revision).toBe(revision);
    expect(manifest.candidates.find((c) => c.id === candidateId)?.previewStatus).toBe(
      'not_downloaded',
    );
  });

  it('transporte deshabilitado/ausente devuelve 503 sin almacenar miniatura', async () => {
    const disabled = makeService(undefined, sourceResolver);
    await expect(
      disabled.requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'preview-disabled-transport',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    const manifest = await store.getPreparation(preparationId);
    expect(manifest.revision).toBe(revision);
  });

  it('deduplica solicitudes concurrentes con la misma clave y llama una sola vez al transporte', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const startedPromise = new Promise<void>((resolve) => {
      started = resolve;
    });
    const transport = new FakeTransport(sourcePng, async () => {
      started();
      await gate;
      return { status: 200, headers: {}, body: sourcePng };
    });
    const service = makeService(transport);
    const firstPromise = service.requestPreview(draftId, searchId, candidateId, {
      idempotencyKey: 'preview-concurrent',
    });
    await startedPromise;
    const secondPromise = service.requestPreview(draftId, searchId, candidateId, {
      idempotencyKey: 'preview-concurrent',
    });
    release();
    const [first, second] = await Promise.all([firstPromise, secondPromise]);
    expect(transport.calls).toBe(1);
    expect([first.replayed, second.replayed].sort()).toEqual([false, true]);
    expect(first.thumbnail).toEqual(second.thumbnail);
    const manifest = await store.getPreparation(preparationId);
    const cachedOps = manifest.operations.filter(
      (operation) => operation.action === 'cache_candidate_thumbnail',
    );
    expect(cachedOps).toHaveLength(1);
  });

  it('limita la concurrencia local de transporte/procesamiento a dos tareas', async () => {
    const prep = await store.getPreparation(preparationId);
    const extra = await store.recordCandidates(
      preparationId,
      searchId,
      [candidateInput('r3')],
      { expectedRevision: prep.revision, idempotencyKey: 'preview-concurrency-third' },
    );
    const thirdCandidateId = extra.result.addedIds[0];
    const gates: Array<() => void> = [];
    let active = 0;
    let maxActive = 0;
    const transport = new FakeTransport(sourcePng, async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise<void>((resolve) => {
        gates.push(resolve);
      });
      active -= 1;
      return { status: 200, headers: {}, body: sourcePng };
    });
    const service = makeService(transport);
    const waitFor = async (predicate: () => boolean): Promise<void> => {
      const startedAt = Date.now();
      while (!predicate()) {
        if (Date.now() - startedAt > 5_000) {
          throw new Error('Tiempo de espera agotado en la prueba de concurrencia.');
        }
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    };
    const requests = [candidateId, otherCandidateId, thirdCandidateId].map((id, index) =>
      service.requestPreview(draftId, searchId, id, {
        idempotencyKey: `preview-bounded-${index}`,
      }),
    );
    await waitFor(() => transport.calls === 2);
    expect(maxActive).toBe(2);
    gates.shift()?.();
    await waitFor(() => transport.calls === 3);
    expect(maxActive).toBe(2);
    while (gates.length > 0) gates.shift()?.();
    const results = await Promise.all(requests);
    expect(results).toHaveLength(3);
    expect(results.every((result) => result.previewStatus === 'cached')).toBe(true);
    expect(maxActive).toBeLessThanOrEqual(2);
  });

  it('integra el resolver de origen explícito: selección, ambigüedad y ausencia sin DNS ni transporte', async () => {
    const before = await store.getPreparation(preparationId);
    await store.mutatePreparation(
      preparationId,
      { expectedRevision: before.revision },
      (manifest) => {
        const candidate = manifest.candidates.find((c) => c.id === candidateId);
        if (!candidate) throw new Error('missing candidate');
        candidate.origins[0].previewImageUrl =
          'https://images.example.com/selected-text.webp';
        candidate.origins.push({
          ...candidate.origins[0],
          modality: 'visual',
          previewImageUrl: 'https://images.example.com/selected-visual.webp',
        });
      },
    );
    const transport = new FakeTransport(sourcePng);
    const explicitResolver = new ExplicitOriginPreviewSourceResolver();
    const service = makeService(transport, explicitResolver);
    const ambiguousKey = 'b4-ambiguous';

    await expect(
      service.requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: ambiguousKey,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transport.calls).toBe(0);
    expect(dns.calls).toEqual([]);

    await expect(
      service.requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'b4-missing-origin',
        origin: { provider: 'fixture', providerResultId: 'no-existe', modality: 'text' },
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.requestPreview(draftId, searchId, otherCandidateId, {
        idempotencyKey: 'b4-origin-without-source',
        origin: { provider: 'fixture', providerResultId: 'r2', modality: 'text' },
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transport.calls).toBe(0);

    const selection: ImagePreviewOriginSelection = {
      provider: 'fixture',
      providerResultId: 'r1',
      modality: 'text',
    };
    const selected = await service.requestPreview(draftId, searchId, candidateId, {
      idempotencyKey: 'b4-selected',
      origin: selection,
    });
    expect(selected.previewStatus).toBe('cached');
    expect(transport.calls).toBe(1);
    expect(transport.requests[0].url).toBe(
      'https://images.example.com/selected-text.webp',
    );
    expect(dns.calls).toEqual(['images.example.com']);

    const replay = await service.requestPreview(draftId, searchId, candidateId, {
      idempotencyKey: 'b4-selected',
      origin: selection,
    });
    expect(replay.replayed).toBe(true);
    expect(transport.calls).toBe(1);

    await expect(
      service.requestPreview(draftId, searchId, candidateId, {
        idempotencyKey: 'b4-selected',
        origin: { ...selection, modality: 'visual' },
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(transport.calls).toBe(1);
  });

  it('la verificación de payload de idempotencia coincide con la del store', () => {
    expect(
      operationPayloadHash({ draftId, searchId, candidateId }),
    ).toMatch(/^[0-9a-f]{64}$/);
  });
});
