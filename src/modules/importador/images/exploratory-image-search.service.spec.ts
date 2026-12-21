import { ConfigService } from '@nestjs/config';
import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ImportadorDraftStore } from '../drafts/importador-draft.store.js';
import { ImagePreparationStore } from './image-preparation.store.js';
import {
  ImageSearchCapabilityError,
  type ImageSearchCapabilities,
  type ImageSearchProvider,
  type ImageSearchProviderResult,
  type ImageSearchQuery,
} from './image-search.provider.js';
import { FixtureImageSearchProvider } from './fixture-image-search.provider.js';
import { ExploratoryImageSearchService } from './exploratory-image-search.service.js';
import { computeStructuredProposalFingerprint } from './ficha-fingerprint.js';
import type { StructuredProposal } from '../importador.types.js';

function testProposal(): StructuredProposal {
  const now = '2026-01-01T00:00:00.000Z';
  return {
    schemaVersion: '1.0',
    generatedAt: now,
    sourceMessageId: null,
    product: {
      name: 'Globo dorado',
      shortDescription: 'Globo',
      editedName: null,
      editedShortDescription: null,
      brand: null,
      editedBrand: null,
      description: null,
      editedDescription: null,
      source: 'agent_inference',
      confidence: 'high',
      category: {
        name: null,
        slug: null,
        idCategoria: null,
        exists: false,
        status: 'needs_confirmation',
        mergeStatus: 'new',
        reason: null,
        dependency: null,
        source: 'agent_inference',
        pendingSuggestion: null,
      },
      reason: 'Prueba',
      status: 'proposed',
      mergeStatus: 'new',
      pendingSuggestion: null,
    },
    variantAxis: {
      attributeName: null,
      attributeExists: false,
      catalogAttributeId: null,
      noVariantsConfirmed: false,
      source: 'agent_inference',
      confidence: 'medium',
      reason: '',
      status: 'needs_confirmation',
      mergeStatus: 'new',
      pendingSuggestion: null,
    },
    attributes: [],
    variants: [],
    presentations: [],
    unknowns: [],
    validation: { valid: true, errors: [], warnings: [], checkedAt: now },
  };
}

class CountingProvider implements ImageSearchProvider {
  readonly id = 'fixture';
  calls = 0;
  constructor(
    private readonly inner: ImageSearchProvider = new FixtureImageSearchProvider(),
    private readonly before?: () => Promise<void> | void,
  ) {}
  getCapabilities(): ImageSearchCapabilities {
    return this.inner.getCapabilities();
  }
  async search(query: ImageSearchQuery): Promise<ImageSearchProviderResult> {
    this.calls += 1;
    if (this.before) await this.before();
    return this.inner.search(query);
  }
}

describe('ExploratoryImageSearchService', () => {
  let root: string;
  let imagesRoot: string;
  let drafts: ImportadorDraftStore;
  let images: ImagePreparationStore;
  let provider: CountingProvider;
  let service: ExploratoryImageSearchService;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'importador-exploratory-draft-'));
    imagesRoot = await mkdtemp(path.join(os.tmpdir(), 'importador-exploratory-images-'));
    drafts = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await drafts.onModuleInit();
    images = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: imagesRoot }),
    );
    provider = new CountingProvider();
    service = new ExploratoryImageSearchService(drafts, images, provider);
  });

  afterEach(async () => {
    await drafts?.onModuleDestroy().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
    await rm(imagesRoot, { recursive: true, force: true });
  });

  it('busca sin propuesta: fingerprint null, sin aprobación y draft intacto', async () => {
    const draft = await drafts.create('Globo', 'Inicio');
    const draftFile = path.join(root, draft.id, 'draft.json');
    const before = await readFile(draftFile);

    const result = await service.search(draft.id, {
      text: '  Globo, DORADO!! globo  ',
      idempotencyKey: 'key-basic',
    });

    expect(provider.calls).toBe(1);
    expect(result.replayed).toBe(false);
    expect(result.preparationId).toMatch(/^prep_/);
    expect(result.search.purpose).toBe('exploratory');
    expect(result.search.recordOrigin).toBe('current');
    expect(result.search.interpretationStatus).toBe('complete');
    expect(result.search.mode).toBe('text');
    expect(result.search.textMatch).toBe('all_terms');
    expect(result.search.text).toBe('Globo, DORADO!! globo');
    expect(result.search.fichaFingerprint).toBeNull();
    expect(result.search.visualSimilarity).toBeNull();
    expect(result.search.combinedStrategy).toBeNull();
    expect(result.search.provider).toBe('fixture');
    expect(result.search.providers).toEqual(['fixture']);
    expect(result.search.executionMode).toBe('text_only');
    expect(result.currentFichaFingerprint).toBeNull();
    expect(result.verifiable).toBe(false);
    expect(result.outdated).toBe(true);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0].thumbnail).toBeNull();
    expect(result.candidates[0].previewStatus).toBe('not_downloaded');
    expect(result.candidates[0].license.verification).toBe('not_verified');
    expect(result.candidates[0].origins).toHaveLength(1);
    expect(result.candidates[0].origins[0].modality).toBe('text');
    expect(result.candidates[0].origins[0].provider).toBe('fixture');
    expect(result.candidates[0].origins[0].previewImageUrl).toBeNull();
    expect(await readFile(draftFile)).toEqual(before);
  });

  it('calcula fingerprint canónico desde structuredProposal sin aprobar ni mutar la ficha', async () => {
    const draft = await drafts.create('Globo', 'Inicio');
    const proposal = testProposal();
    await drafts.mutate(draft.id, (current) => {
      current.structuredProposal = proposal;
    });
    const draftFile = path.join(root, draft.id, 'draft.json');
    const before = await readFile(draftFile);

    const result = await service.search(draft.id, {
      text: 'globo',
      textMatch: 'any_terms',
      maxResults: 2,
      idempotencyKey: 'key-proposal',
    });

    expect(result.search.fichaFingerprint).toBe(
      computeStructuredProposalFingerprint(proposal),
    );
    expect(result.currentFichaFingerprint).toBe(result.search.fichaFingerprint);
    expect(result.verifiable).toBe(true);
    expect(result.outdated).toBe(false);
    expect(result.candidates.length).toBeLessThanOrEqual(2);
    const after = await readFile(draftFile);
    expect(after).toEqual(before);
    const persistedDraft = await drafts.get(draft.id);
    expect(persistedDraft.fichaApproval?.status).toBe('not_approved');
    expect(persistedDraft.approvedSnapshots).toEqual([]);
  });

  it('replay por idempotencia devuelve resultado histórico sin llamar al proveedor', async () => {
    const draft = await drafts.create('Globo', 'Inicio');
    const input = { text: 'globo dorado', idempotencyKey: 'key-replay' };
    const first = await service.search(draft.id, input);
    expect(provider.calls).toBe(1);
    expect(first.replayed).toBe(false);

    const replay = await service.search(draft.id, input);
    expect(provider.calls).toBe(1);
    expect(replay.replayed).toBe(true);
    expect(replay.search.id).toBe(first.search.id);
    expect(replay.candidates.map((c) => c.id)).toEqual(first.candidates.map((c) => c.id));

    await expect(
      service.search(draft.id, { ...input, text: 'globo plateado' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(provider.calls).toBe(1);

    const prep = await images.getOrCreateDraftPreparation(draft.id);
    const persisted = await images.getPreparation(prep.id);
    expect(persisted.searches).toHaveLength(1);
    expect(persisted.candidates).toHaveLength(first.candidates.length);
    expect(persisted.revision).toBe(1);
  });

  it('una operación legacy sin requestHash devuelve conflicto sin llamar al proveedor', async () => {
    const draft = await drafts.create('Globo', 'Inicio');
    const prep = await images.getOrCreateDraftPreparation(draft.id);
    await images.recordSearch(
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
      { expectedRevision: 0, idempotencyKey: 'legacy-key' },
    );
    await expect(
      service.search(draft.id, { text: 'globo', idempotencyKey: 'legacy-key' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(provider.calls).toBe(0);
  });

  it('comparte una sola llamada al proveedor para la misma clave concurrente', async () => {
    const draft = await drafts.create('Globo', 'Inicio');
    let release!: () => void;
    let markStarted!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const inner = new FixtureImageSearchProvider();
    provider = new CountingProvider(inner, async () => {
      markStarted();
      await gate;
    });
    service = new ExploratoryImageSearchService(drafts, images, provider);
    const input = { text: 'globo', idempotencyKey: 'key-concurrent' };
    const firstPromise = service.search(draft.id, input);
    await started;
    const secondPromise = service.search(draft.id, input);
    release();
    const [first, second] = await Promise.all([firstPromise, secondPromise]);
    expect(provider.calls).toBe(1);
    expect(second.replayed).toBe(true);
    expect(first.search.id).toBe(second.search.id);
    const prep = await images.getOrCreateDraftPreparation(draft.id);
    const persisted = await images.getPreparation(prep.id);
    expect(persisted.searches).toHaveLength(1);
    expect(persisted.candidates).toHaveLength(3);
  });

  it('claves distintas concurrentes no pierden operaciones y reintentan revisión sin repetir proveedor', async () => {
    const draft = await drafts.create('Globo', 'Inicio');
    const inner = new FixtureImageSearchProvider();
    provider = new CountingProvider(inner);
    service = new ExploratoryImageSearchService(drafts, images, provider);
    const [first, second] = await Promise.all([
      service.search(draft.id, { text: 'globo', idempotencyKey: 'key-a' }),
      service.search(draft.id, { text: 'globo', idempotencyKey: 'key-b' }),
    ]);
    expect(provider.calls).toBe(2);
    expect(first.search.id).not.toBe(second.search.id);
    const prep = await images.getOrCreateDraftPreparation(draft.id);
    const persisted = await images.getPreparation(prep.id);
    expect(persisted.searches).toHaveLength(2);
    expect(persisted.candidates).toHaveLength(6);
  });

  it('si la revisión cambia durante el proveedor reintenta persistencia sin repetir búsqueda', async () => {
    const draft = await drafts.create('Globo', 'Inicio');
    let release!: () => void;
    let markStarted!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const inner = new FixtureImageSearchProvider();
    provider = new CountingProvider(inner, async () => {
      markStarted();
      await gate;
    });
    service = new ExploratoryImageSearchService(drafts, images, provider);
    const prep = await images.getOrCreateDraftPreparation(draft.id);
    const pending = service.search(draft.id, {
      text: 'globo',
      idempotencyKey: 'key-revision',
    });
    await started;
    await images.mutatePreparation(prep.id, { expectedRevision: 0 }, () => 'bump');
    release();
    const result = await pending;
    expect(provider.calls).toBe(1);
    expect(result.replayed).toBe(false);
    const persisted = await images.getPreparation(prep.id);
    expect(persisted.searches).toHaveLength(1);
    expect(persisted.candidates).toHaveLength(3);
  });

  it('fallos de proveedor no dejan búsqueda parcial y no requieren aprobación', async () => {
    const draft = await drafts.create('Globo', 'Inicio');
    const failingProvider: ImageSearchProvider = {
      id: 'fixture',
      getCapabilities: () => new FixtureImageSearchProvider().getCapabilities(),
      search: async () => {
        throw new ImageSearchCapabilityError('fallo controlado');
      },
    };
    const failingService = new ExploratoryImageSearchService(
      drafts,
      images,
      failingProvider,
    );
    await expect(
      failingService.search(draft.id, { text: 'globo', idempotencyKey: 'key-fail' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const prep = await images.getOrCreateDraftPreparation(draft.id);
    const persisted = await images.getPreparation(prep.id);
    expect(persisted.searches).toEqual([]);
    expect(persisted.candidates).toEqual([]);
    expect(persisted.revision).toBe(0);
  });

  it('sin proveedor registrado devuelve servicio no disponible', async () => {
    const draft = await drafts.create('Globo', 'Inicio');
    const noProvider = new ExploratoryImageSearchService(drafts, images);
    await expect(
      noProvider.search(draft.id, { text: 'globo', idempotencyKey: 'key-none' }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('no usa proveedor visual para búsqueda textual ni acepta texto vacío', async () => {
    const draft = await drafts.create('Globo', 'Inicio');
    const search = jest.fn();
    const visualOnly: ImageSearchProvider = {
      id: 'visual-only',
      getCapabilities: () => ({
        text: false,
        textMatch: { allTerms: false, anyTerms: false },
        visualReference: true,
        visualSimilarity: { exact: true, broad: true },
        combined: { native: true },
        licenseMetadataCompleteness: 'partial',
        licenseVerification: 'not_verified',
      }),
      search,
    };
    const visualService = new ExploratoryImageSearchService(drafts, images, visualOnly);
    await expect(
      visualService.search(draft.id, { text: 'globo', idempotencyKey: 'key-visual' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(search).not.toHaveBeenCalled();
    await expect(
      service.search(draft.id, { text: '   ', idempotencyKey: 'key-empty' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(provider.calls).toBe(0);
  });

  it('persiste previewImageUrl explícita del proveedor en el origen y no la infiere de otras URLs', async () => {
    const draft = await drafts.create('Preview explícita', 'Inicio');
    const explicitProvider: ImageSearchProvider = {
      id: 'fixture',
      getCapabilities: () => new FixtureImageSearchProvider().getCapabilities(),
      search: async () => ({
        providerId: 'fixture',
        executionMode: 'text_only',
        candidates: [
          {
            providerResultId: 'explicit-1',
            title: 'Candidato explícito',
            author: null,
            sourcePageUrl: 'https://page.example.com/product/1',
            originalImageUrl: 'https://img.example.com/original/1.jpg',
            previewImageUrl: 'https://preview.example.com/previews/1.webp',
            width: 640,
            height: 480,
            license: {
              status: 'unknown',
              name: null,
              url: null,
              attribution: null,
              verification: 'not_verified',
            },
            match: { quality: 'exact', score: 1, labels: [] },
          },
        ],
      }),
    };
    const explicitService = new ExploratoryImageSearchService(
      drafts,
      images,
      explicitProvider,
    );
    const result = await explicitService.search(draft.id, {
      text: 'cualquiera',
      idempotencyKey: 'explicit-preview-source',
    });
    expect(result.candidates[0].origins).toHaveLength(1);
    expect(result.candidates[0].origins[0]).toMatchObject({
      sourcePageUrl: 'https://page.example.com/product/1',
      originalImageUrl: 'https://img.example.com/original/1.jpg',
      previewImageUrl: 'https://preview.example.com/previews/1.webp',
    });
    expect(result.candidates[0].external).not.toHaveProperty('previewImageUrl');
    expect(JSON.stringify(result.candidates[0])).not.toContain('thumbnailSourceUrl');
  });

  it('rechaza una previewImageUrl malformada devuelta por el proveedor sin persistir búsqueda', async () => {
    const draft = await drafts.create('Preview inválida', 'Inicio');
    const invalidProvider: ImageSearchProvider = {
      id: 'fixture',
      getCapabilities: () => new FixtureImageSearchProvider().getCapabilities(),
      search: async () => ({
        providerId: 'fixture',
        executionMode: 'text_only',
        candidates: [
          {
            providerResultId: 'invalid-preview-1',
            title: 'Candidato inválido',
            author: null,
            sourcePageUrl: 'https://page.example.com/product/1',
            originalImageUrl: 'https://img.example.com/original/1.jpg',
            previewImageUrl: 'http://preview.example.com/insegura.webp',
            width: null,
            height: null,
            license: {
              status: 'unknown',
              name: null,
              url: null,
              attribution: null,
              verification: 'not_verified',
            },
            match: { quality: 'exact', score: 1, labels: [] },
          },
        ],
      }),
    };
    const invalidService = new ExploratoryImageSearchService(
      drafts,
      images,
      invalidProvider,
    );
    await expect(
      invalidService.search(draft.id, {
        text: 'cualquiera',
        idempotencyKey: 'invalid-preview-source',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    const prep = await images.readDraftPreparation(draft.id);
    expect(prep).not.toBeNull();
    expect(prep?.searches).toEqual([]);
    expect(prep?.candidates).toEqual([]);
  });

  it('aisla preparaciones y resultados entre borradores', async () => {
    const draftA = await drafts.create('A', 'Inicio');
    const draftB = await drafts.create('B', 'Inicio');
    const resultA = await service.search(draftA.id, {
      text: 'globo',
      idempotencyKey: 'key-isolation',
    });
    const resultB = await service.search(draftB.id, {
      text: 'globo',
      idempotencyKey: 'key-isolation',
    });
    expect(resultA.preparationId).not.toBe(resultB.preparationId);
    const prepA = await images.getPreparation(resultA.preparationId);
    const prepB = await images.getPreparation(resultB.preparationId);
    expect(prepA.target).toEqual({ kind: 'draft', draftId: draftA.id });
    expect(prepB.target).toEqual({ kind: 'draft', draftId: draftB.id });
    expect(prepA.searches).toHaveLength(1);
    expect(prepB.searches).toHaveLength(1);
    expect(prepA.searches[0].id).not.toBe(prepB.searches[0].id);
  });

  it('listado vacío sin preparación no crea directorios ni manifiesto', async () => {
    const draft = await drafts.create('Vacío', 'Inicio');
    const results = await service.listSearches(draft.id);
    expect(results.data).toEqual([]);
    expect(results.meta).toEqual({ page: 1, limit: 20, total: 0 });
    expect(await images.readDraftPreparation(draft.id)).toBeNull();
    expect(await readdir(imagesRoot)).toEqual([]);
  });

  it('listado filtra solo exploratory, pagina en orden persistido y devuelve contadores', async () => {
    const draft = await drafts.create('Listado', 'Inicio');
    const first = await service.search(draft.id, {
      text: 'globo',
      maxResults: 1,
      idempotencyKey: 'list-first',
    });
    const second = await service.search(draft.id, {
      text: 'globo',
      maxResults: 2,
      idempotencyKey: 'list-second',
    });
    const detail = await service.getSearchDetail(draft.id, first.search.id);
    await service.discardCandidate(draft.id, first.search.id, detail.candidates[0].id, {
      expectedRevision: detail.preparationRevision,
      idempotencyKey: 'list-discard',
    });
    const current = await images.readDraftPreparation(draft.id);
    expect(current).not.toBeNull();
    await images.recordSearch(
      current!.id,
      {
        purpose: 'definitive',
        mode: 'text',
        textMatch: 'all_terms',
        text: 'globo',
        provider: 'fixture',
        executionMode: 'text_only',
        fichaFingerprint: null,
      },
      { expectedRevision: current!.revision, idempotencyKey: 'list-definitive' },
    );
    const firstPage = await service.listSearches(draft.id, { page: 1, limit: 1 });
    expect(firstPage.meta).toEqual({ page: 1, limit: 1, total: 2 });
    expect(firstPage.data).toHaveLength(1);
    expect(firstPage.data[0].id).toBe(first.search.id);
    expect(firstPage.data[0]).toMatchObject({
      purpose: 'exploratory',
      mode: 'text',
      recordOrigin: 'current',
      interpretationStatus: 'complete',
      provider: 'fixture',
      providers: ['fixture'],
      text: 'globo',
      textMatch: 'all_terms',
      visualSimilarity: null,
      combinedStrategy: null,
      executionMode: 'text_only',
      legacy: null,
      repeatedFromSearchId: null,
      candidateCount: 1,
      availableCount: 0,
      discardedCount: 1,
      repeatable: true,
      repeatBlockedReason: null,
    });
    const secondPage = await service.listSearches(draft.id, { page: 2, limit: 1 });
    expect(secondPage.data).toHaveLength(1);
    expect(secondPage.data[0].id).toBe(second.search.id);
    expect(secondPage.data[0]).toMatchObject({
      candidateCount: 2,
      availableCount: 2,
      discardedCount: 0,
    });
    const emptyPage = await service.listSearches(draft.id, { page: 5, limit: 1 });
    expect(emptyPage.data).toEqual([]);
    expect(emptyPage.meta).toEqual({ page: 5, limit: 1, total: 2 });
    const text = JSON.stringify([firstPage, secondPage, emptyPage]);
    expect(text).not.toContain('thumbnailSourceUrl');
    expect(text).not.toContain(imagesRoot);
  });

  it('detalle devuelve solo candidatos de la búsqueda y campos seguros', async () => {
    const draft = await drafts.create('Detalle', 'Inicio');
    const first = await service.search(draft.id, {
      text: 'globo',
      idempotencyKey: 'detail-first',
    });
    const second = await service.search(draft.id, {
      text: 'globo',
      idempotencyKey: 'detail-second',
    });
    const detail = await service.getSearchDetail(draft.id, first.search.id);
    expect(detail.search.id).toBe(first.search.id);
    expect(detail.candidates.length).toBeGreaterThan(0);
    expect(detail.candidates.every((c) => c.searchId === first.search.id)).toBe(true);
    expect(detail.candidates.map((c) => c.id)).not.toEqual(
      expect.arrayContaining(
        (await service.getSearchDetail(draft.id, second.search.id)).candidates.map(
          (c) => c.id,
        ),
      ),
    );
    for (const candidate of detail.candidates) {
      expect(candidate.thumbnail).toBeNull();
      expect(candidate.previewStatus).toBe('not_downloaded');
      expect(candidate.license.verification).toBe('not_verified');
      expect(candidate.origins.length).toBeGreaterThan(0);
      expect(candidate.origins[0]).toMatchObject({
        provider: 'fixture',
        modality: 'text',
      });
      expect(candidate).not.toHaveProperty('external');
      expect(candidate).not.toHaveProperty('fichaFingerprint');
      if (candidate.thumbnail) {
        expect(candidate.thumbnail).not.toHaveProperty('path');
      }
    }
    expect(JSON.stringify(detail)).not.toContain(imagesRoot);
    await expect(service.getSearchDetail(draft.id, 'search_no_existe')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const otherDraft = await drafts.create('Otro', 'Inicio');
    await expect(service.getSearchDetail(otherDraft.id, first.search.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    const prep = await images.readDraftPreparation(draft.id);
    const definitive = await images.recordSearch(
      prep!.id,
      {
        purpose: 'definitive',
        mode: 'text',
        textMatch: 'all_terms',
        text: 'globo',
        provider: 'fixture',
        executionMode: 'text_only',
        fichaFingerprint: null,
      },
      { expectedRevision: prep!.revision, idempotencyKey: 'detail-definitive' },
    );
    await expect(
      service.getSearchDetail(draft.id, definitive.result.id),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('presenta legacy incompleto sin reinterpretar y rechaza su repetición sin proveedor', async () => {
    const draft = await drafts.create('Legacy', 'Inicio');
    const created = await service.search(draft.id, {
      text: 'globo',
      idempotencyKey: 'legacy-source',
    });
    const prep = await images.readDraftPreparation(draft.id);
    await images.mutatePreparation(
      prep!.id,
      { expectedRevision: prep!.revision },
      (manifest) => {
        const search = manifest.searches[0];
        Object.assign(search, {
          recordOrigin: 'legacy_migrated',
          interpretationStatus: 'incomplete_legacy',
          legacy: { schemaVersion: 2, similarity: 'exact', executionMode: 'combined_merged' },
          textMatch: null,
          visualSimilarity: null,
          combinedStrategy: null,
          executionMode: null,
          text: null,
          referenceId: null,
        });
      },
    );
    const list = await service.listSearches(draft.id);
    expect(list.data[0]).toMatchObject({
      recordOrigin: 'legacy_migrated',
      interpretationStatus: 'incomplete_legacy',
      text: null,
      textMatch: null,
      visualSimilarity: null,
      combinedStrategy: null,
      executionMode: null,
      legacy: {
        schemaVersion: 2,
        similarity: 'exact',
        executionMode: 'combined_merged',
      },
      repeatable: false,
      repeatBlockedReason: 'legacy_incomplete',
    });
    const detail = await service.getSearchDetail(draft.id, created.search.id);
    expect(detail.search.recordOrigin).toBe('legacy_migrated');
    expect(detail.search.textMatch).toBeNull();
    expect(detail.search.executionMode).toBeNull();
    expect(detail.search.legacy?.executionMode).toBe('combined_merged');
    const callsBefore = provider.calls;
    await expect(
      service.repeatSearch(draft.id, created.search.id, {
        idempotencyKey: 'legacy-repeat',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(provider.calls).toBe(callsBefore);
    expect((await images.readDraftPreparation(draft.id))?.searches).toHaveLength(1);
  });

  it('repite búsqueda textual actual creando nueva búsqueda, candidatos y linaje durable', async () => {
    const draft = await drafts.create('Repetir', 'Inicio');
    const proposal = testProposal();
    await drafts.mutate(draft.id, (current) => {
      current.structuredProposal = proposal;
    });
    const draftFile = path.join(root, draft.id, 'draft.json');
    const original = await service.search(draft.id, {
      text: 'globo dorado',
      textMatch: 'all_terms',
      maxResults: 1,
      idempotencyKey: 'repeat-original',
    });
    const prepBefore = await images.readDraftPreparation(draft.id);
    const draftBeforeRepeat = await readFile(draftFile);
    expect(provider.calls).toBe(1);
    const repeated = await service.repeatSearch(draft.id, original.search.id, {
      idempotencyKey: 'repeat-new-key',
      maxResults: 2,
    });
    expect(provider.calls).toBe(2);
    expect(repeated.replayed).toBe(false);
    expect(repeated.sourceSearchId).toBe(original.search.id);
    expect(repeated.repeatedFromSearchId).toBe(original.search.id);
    expect(repeated.search.id).not.toBe(original.search.id);
    expect(repeated.search.repeatedFromSearchId).toBe(original.search.id);
    expect(repeated.search.text).toBe('globo dorado');
    expect(repeated.search.textMatch).toBe('all_terms');
    expect(repeated.search.provider).toBe('fixture');
    expect(repeated.search.fichaFingerprint).toBe(
      computeStructuredProposalFingerprint(proposal),
    );
    expect(repeated.search.candidateCount).toBeGreaterThan(0);
    expect(repeated.search.candidateCount).toBeLessThanOrEqual(2);
    expect(repeated.candidates.every((c) => c.searchId === repeated.search.id)).toBe(true);
    expect(repeated.candidates.every((c) => c.thumbnail === null)).toBe(true);
    expect(await readFile(draftFile)).toEqual(draftBeforeRepeat);
    const prepAfter = await images.readDraftPreparation(draft.id);
    expect(prepAfter?.revision).toBe((prepBefore?.revision ?? 0) + 1);
    expect(prepAfter?.searches).toHaveLength(2);
    expect(prepAfter?.searches[0]).toEqual(prepBefore?.searches[0]);
    expect(prepAfter?.searches[1].fichaFingerprint).toBe(
      computeStructuredProposalFingerprint(proposal),
    );
    expect(prepAfter?.selections).toEqual([]);
    const draftAfter = await drafts.get(draft.id);
    expect(draftAfter.fichaApproval?.status).toBe('not_approved');
    expect(draftAfter.approvedSnapshots).toEqual([]);
  });

  it('repetición replay y conflictos de idempotencia no vuelven a invocar al proveedor', async () => {
    const draft = await drafts.create('Replay', 'Inicio');
    const first = await service.search(draft.id, {
      text: 'globo',
      idempotencyKey: 'replay-original-one',
    });
    const second = await service.search(draft.id, {
      text: 'globo',
      idempotencyKey: 'replay-original-two',
    });
    const firstRepeat = await service.repeatSearch(draft.id, first.search.id, {
      idempotencyKey: 'repeat-replay-key',
      maxResults: 2,
    });
    const calls = provider.calls;
    const replay = await service.repeatSearch(draft.id, first.search.id, {
      idempotencyKey: 'repeat-replay-key',
      maxResults: 2,
    });
    expect(provider.calls).toBe(calls);
    expect(replay.replayed).toBe(true);
    expect(replay.search.id).toBe(firstRepeat.search.id);
    expect(replay.repeatedFromSearchId).toBe(first.search.id);
    await expect(
      service.repeatSearch(draft.id, first.search.id, {
        idempotencyKey: 'repeat-replay-key',
        maxResults: 3,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.repeatSearch(draft.id, second.search.id, {
        idempotencyKey: 'repeat-replay-key',
        maxResults: 2,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.repeatSearch(draft.id, first.search.id, {
        idempotencyKey: 'replay-original-one',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(provider.calls).toBe(calls);
    const prep = await images.readDraftPreparation(draft.id);
    expect(prep?.searches).toHaveLength(3);
  });

  it('repetición rechaza visual/combined actuales con 409 sin llamar al proveedor', async () => {
    const draft = await drafts.create('Modalidades', 'Inicio');
    const prep = await images.getOrCreateDraftPreparation(draft.id);
    const reference = {
      id: 'ref_1',
      fileId: 'file_ref_1',
      originalName: 'ref.jpg',
      mime: 'image/jpeg',
      size: 10,
      sha256: null,
      sourceAttachmentId: null,
      createdAt: new Date().toISOString(),
    };
    await images.mutatePreparation(
      prep.id,
      { expectedRevision: prep.revision },
      (manifest) => {
        manifest.references.push(reference);
      },
    );
    let current = await images.readDraftPreparation(draft.id);
    const visual = await images.recordSearch(
      prep.id,
      {
        purpose: 'exploratory',
        mode: 'visual',
        visualSimilarity: 'exact',
        referenceId: 'ref_1',
        provider: 'fixture',
        executionMode: 'visual_only',
        fichaFingerprint: null,
      },
      { expectedRevision: current!.revision, idempotencyKey: 'visual-seed' },
    );
    current = await images.readDraftPreparation(draft.id);
    const combined = await images.recordSearch(
      prep.id,
      {
        purpose: 'exploratory',
        mode: 'combined',
        text: 'globo',
        textMatch: 'all_terms',
        visualSimilarity: 'broad',
        combinedStrategy: 'native',
        referenceId: 'ref_1',
        provider: 'fixture',
        executionMode: 'combined_native',
        fichaFingerprint: null,
      },
      { expectedRevision: current!.revision, idempotencyKey: 'combined-seed' },
    );
    const calls = provider.calls;
    await expect(
      service.repeatSearch(draft.id, visual.result.id, { idempotencyKey: 'visual-repeat' }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.repeatSearch(draft.id, combined.result.id, { idempotencyKey: 'combined-repeat' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(provider.calls).toBe(calls);
  });

  it('repetición devuelve 503 sin proveedor y 409 sin compatibilidad de proveedor/capacidad', async () => {
    const draft = await drafts.create('Proveedor', 'Inicio');
    const source = await service.search(draft.id, {
      text: 'globo',
      idempotencyKey: 'provider-source',
    });
    const noProvider = new ExploratoryImageSearchService(drafts, images);
    await expect(
      noProvider.repeatSearch(draft.id, source.search.id, {
        idempotencyKey: 'no-provider-repeat',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    const otherSearch = jest.fn();
    const incompatibleProvider: ImageSearchProvider = {
      id: 'otro',
      getCapabilities: () => new FixtureImageSearchProvider().getCapabilities(),
      search: otherSearch,
    };
    const incompatibleService = new ExploratoryImageSearchService(
      drafts,
      images,
      incompatibleProvider,
    );
    await expect(
      incompatibleService.repeatSearch(draft.id, source.search.id, {
        idempotencyKey: 'incompatible-repeat',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(otherSearch).not.toHaveBeenCalled();

    const disabledSearch = jest.fn();
    const caps = new FixtureImageSearchProvider().getCapabilities();
    const disabledProvider: ImageSearchProvider = {
      id: 'fixture',
      getCapabilities: () => ({ ...caps, text: false }),
      search: disabledSearch,
    };
    const disabledService = new ExploratoryImageSearchService(
      drafts,
      images,
      disabledProvider,
    );
    await expect(
      disabledService.repeatSearch(draft.id, source.search.id, {
        idempotencyKey: 'disabled-repeat',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(disabledSearch).not.toHaveBeenCalled();
  });

  it('fallo del proveedor durante repetición no deja búsqueda ni candidato parcial', async () => {
    const draft = await drafts.create('Fallo', 'Inicio');
    const source = await service.search(draft.id, {
      text: 'globo',
      idempotencyKey: 'failure-source',
    });
    const before = await images.readDraftPreparation(draft.id);
    const failingProvider: ImageSearchProvider = {
      id: 'fixture',
      getCapabilities: () => new FixtureImageSearchProvider().getCapabilities(),
      search: async () => {
        throw new Error('fallo de proveedor simulado');
      },
    };
    const failingService = new ExploratoryImageSearchService(drafts, images, failingProvider);
    await expect(
      failingService.repeatSearch(draft.id, source.search.id, {
        idempotencyKey: 'failure-repeat',
      }),
    ).rejects.toThrow('fallo de proveedor simulado');
    const after = await images.readDraftPreparation(draft.id);
    expect(after?.revision).toBe(before?.revision);
    expect(after?.searches).toHaveLength(1);
    expect(after?.candidates).toEqual(before?.candidates);
  });

  it('repetición concurrente comparte una llamada al proveedor con la misma clave y conserva claves distintas', async () => {
    const draft = await drafts.create('Concurrente', 'Inicio');
    const source = await service.search(draft.id, {
      text: 'globo',
      idempotencyKey: 'concurrent-source',
    });
    let release!: () => void;
    let markStarted!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const inner = new FixtureImageSearchProvider();
    const gatedProvider = new CountingProvider(inner, async () => {
      markStarted();
      await gate;
    });
    const gatedService = new ExploratoryImageSearchService(drafts, images, gatedProvider);
    const firstPromise = gatedService.repeatSearch(draft.id, source.search.id, {
      idempotencyKey: 'concurrent-repeat-same',
    });
    await started;
    const secondPromise = gatedService.repeatSearch(draft.id, source.search.id, {
      idempotencyKey: 'concurrent-repeat-same',
    });
    release();
    const [first, second] = await Promise.all([firstPromise, secondPromise]);
    expect(gatedProvider.calls).toBe(1);
    expect([first.replayed, second.replayed].sort()).toEqual([false, true]);
    expect(first.search.id).toBe(second.search.id);
    expect((await images.readDraftPreparation(draft.id))?.searches).toHaveLength(2);

    const plainProvider = new CountingProvider(new FixtureImageSearchProvider());
    const concurrentService = new ExploratoryImageSearchService(
      drafts,
      images,
      plainProvider,
    );
    const [a, b] = await Promise.all([
      concurrentService.repeatSearch(draft.id, source.search.id, {
        idempotencyKey: 'concurrent-repeat-a',
      }),
      concurrentService.repeatSearch(draft.id, source.search.id, {
        idempotencyKey: 'concurrent-repeat-b',
      }),
    ]);
    expect(plainProvider.calls).toBe(2);
    expect(a.search.id).not.toBe(b.search.id);
    const prep = await images.readDraftPreparation(draft.id);
    expect(prep?.searches).toHaveLength(4);
    expect(prep?.searches.filter((s) => s.repeatedFromSearchId === source.search.id)).toHaveLength(3);
  });

  it('descarte de candidato actualiza solo estado/revisión/operación y respeta replay y conflictos', async () => {
    const draft = await drafts.create('Descarte', 'Inicio');
    const proposal = testProposal();
    await drafts.mutate(draft.id, (current) => {
      current.structuredProposal = proposal;
    });
    const draftFile = path.join(root, draft.id, 'draft.json');
    const draftBefore = await readFile(draftFile);
    const created = await service.search(draft.id, {
      text: 'globo',
      idempotencyKey: 'discard-service-source',
    });
    const detailBefore = await service.getSearchDetail(draft.id, created.search.id);
    const candidate = detailBefore.candidates[0];
    const other = detailBefore.candidates[1];
    const prepBefore = await images.readDraftPreparation(draft.id);
    const result = await service.discardCandidate(
      draft.id,
      created.search.id,
      candidate.id,
      {
        expectedRevision: detailBefore.preparationRevision,
        idempotencyKey: 'discard-service-key',
      },
    );
    expect(result.replayed).toBe(false);
    expect(result.candidate.status).toBe('discarded');
    expect(result.candidate.discardedAt).not.toBeNull();
    expect(result.candidate.license).toEqual(candidate.license);
    expect(result.candidate.origins).toEqual(candidate.origins);
    expect(result.candidate.thumbnail).toBeNull();
    expect(result.preparationRevision).toBe(detailBefore.preparationRevision + 1);
    expect(provider.calls).toBe(1);
    const prepAfter = await images.readDraftPreparation(draft.id);
    expect(prepAfter?.searches).toEqual(prepBefore?.searches);
    expect(prepAfter?.selections).toEqual([]);
    expect(
      prepAfter?.candidates.find((c) => c.id === other.id),
    ).toEqual(prepBefore?.candidates.find((c) => c.id === other.id));
    const storedCandidate = prepAfter?.candidates.find((c) => c.id === candidate.id);
    const originalCandidate = prepBefore?.candidates.find((c) => c.id === candidate.id);
    expect({ ...storedCandidate, status: originalCandidate?.status, discardedAt: originalCandidate?.discardedAt }).toEqual(
      originalCandidate,
    );
    expect(await readFile(draftFile)).toEqual(draftBefore);
    expect((await drafts.get(draft.id)).fichaApproval?.status).toBe('not_approved');

    const replay = await service.discardCandidate(
      draft.id,
      created.search.id,
      candidate.id,
      {
        expectedRevision: detailBefore.preparationRevision,
        idempotencyKey: 'discard-service-key',
      },
    );
    expect(replay.replayed).toBe(true);
    expect(replay.preparationRevision).toBe(result.preparationRevision);
    expect(replay.candidate.discardedAt).toBe(result.candidate.discardedAt);
    expect((await images.readDraftPreparation(draft.id))?.revision).toBe(
      result.preparationRevision,
    );

    await expect(
      service.discardCandidate(draft.id, created.search.id, other.id, {
        expectedRevision: result.preparationRevision,
        idempotencyKey: 'discard-service-key',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.discardCandidate(draft.id, created.search.id, candidate.id, {
        expectedRevision: result.preparationRevision,
        idempotencyKey: 'discard-service-new-key',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      service.discardCandidate(draft.id, created.search.id, other.id, {
        expectedRevision: result.preparationRevision - 1,
        idempotencyKey: 'discard-service-stale-revision',
      }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('descarte rechaza búsqueda/candidato ajeno, definitiva e inexistente y conserva legacy', async () => {
    const draft = await drafts.create('Alcance', 'Inicio');
    const created = await service.search(draft.id, {
      text: 'globo',
      idempotencyKey: 'discard-scope-source',
    });
    const detail = await service.getSearchDetail(draft.id, created.search.id);
    const candidate = detail.candidates[0];
    const other = detail.candidates[1];
    const otherDraft = await drafts.create('Otro', 'Inicio');
    await service.search(otherDraft.id, {
      text: 'globo',
      idempotencyKey: 'discard-other-draft-source',
    });
    const prep = await images.readDraftPreparation(draft.id);
    const definitive = await images.recordSearch(
      prep!.id,
      {
        purpose: 'definitive',
        mode: 'text',
        textMatch: 'all_terms',
        text: 'globo',
        provider: 'fixture',
        executionMode: 'text_only',
        fichaFingerprint: null,
      },
      { expectedRevision: prep!.revision, idempotencyKey: 'discard-scope-definitive' },
    );
    const revision = (await images.readDraftPreparation(draft.id))!.revision;
    await expect(
      service.discardCandidate(draft.id, created.search.id, other.id, {
        expectedRevision: revision,
        idempotencyKey: 'discard-other-candidate',
      }),
    ).resolves.toMatchObject({ candidate: { id: other.id, status: 'discarded' } });
    const afterOther = (await images.readDraftPreparation(draft.id))!.revision;
    await expect(
      service.discardCandidate(draft.id, definitive.result.id, candidate.id, {
        expectedRevision: afterOther,
        idempotencyKey: 'discard-definitive',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      service.discardCandidate(draft.id, created.search.id, 'cand_no_existe', {
        expectedRevision: afterOther,
        idempotencyKey: 'discard-nonexistent',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    const otherDraftPrep = await images.readDraftPreparation(otherDraft.id);
    await expect(
      service.discardCandidate(otherDraft.id, created.search.id, candidate.id, {
        expectedRevision: otherDraftPrep!.revision,
        idempotencyKey: 'discard-other-draft',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect((await images.readDraftPreparation(draft.id))?.revision).toBe(afterOther);
  });

  it('descarte de candidato legacy conserva metadatos y estado legacy de la búsqueda', async () => {
    const draft = await drafts.create('DescarteLegacy', 'Inicio');
    const created = await service.search(draft.id, {
      text: 'globo',
      idempotencyKey: 'discard-legacy-source',
    });
    const prep = await images.readDraftPreparation(draft.id);
    await images.mutatePreparation(
      prep!.id,
      { expectedRevision: prep!.revision },
      (manifest) => {
        const search = manifest.searches[0];
        Object.assign(search, {
          recordOrigin: 'legacy_migrated',
          interpretationStatus: 'incomplete_legacy',
          legacy: { schemaVersion: 1, similarity: 'broad', executionMode: 'combined_merged' },
          textMatch: null,
          visualSimilarity: null,
          combinedStrategy: null,
          executionMode: null,
          text: null,
          referenceId: null,
        });
      },
    );
    const detail = await service.getSearchDetail(draft.id, created.search.id);
    const candidate = detail.candidates[0];
    const result = await service.discardCandidate(
      draft.id,
      created.search.id,
      candidate.id,
      {
        expectedRevision: detail.preparationRevision,
        idempotencyKey: 'discard-legacy-key',
      },
    );
    expect(result.candidate.status).toBe('discarded');
    expect(result.candidate.origins).toEqual(candidate.origins);
    expect(result.candidate.license).toEqual(candidate.license);
    const after = await service.getSearchDetail(draft.id, created.search.id);
    expect(after.search.recordOrigin).toBe('legacy_migrated');
    expect(after.search.interpretationStatus).toBe('incomplete_legacy');
    expect(after.search.legacy).toEqual({
      schemaVersion: 1,
      similarity: 'broad',
      executionMode: 'combined_merged',
    });
  });

  it('validación de paginación rechaza parámetros inválidos y DTO estricto rechaza desconocidos', async () => {
    const draft = await drafts.create('Paginación', 'Inicio');
    await expect(service.listSearches(draft.id, { page: 0, limit: 10 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(service.listSearches(draft.id, { page: 1, limit: 51 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      service.repeatSearch(draft.id, 'search_1', { idempotencyKey: '   ' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.repeatSearch(draft.id, 'search_1', {
        idempotencyKey: 'key-mr',
        maxResults: 51,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

});
