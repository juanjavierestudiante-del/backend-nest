import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { RolUsuario } from '@prisma/client';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import request from 'supertest';
import { configureApp } from '../src/app.setup.js';
import { RolesGuard } from '../src/common/guards/roles.guard.js';
import { JwtAuthGuard } from '../src/modules/auth/jwt-auth.guard.js';
import { JwtStrategy } from '../src/modules/auth/jwt.strategy.js';
import { ImportadorController } from '../src/modules/importador/importador.controller.js';
import { ImportadorService } from '../src/modules/importador/importador.service.js';
import { ImportadorDraftStore } from '../src/modules/importador/drafts/importador-draft.store.js';
import { FichaApprovalService } from '../src/modules/importador/approval/ficha-approval.service.js';
import { ImportadorProposalService } from '../src/modules/importador/proposals/importador-proposal.service.js';
import { ProposalValidatorService } from '../src/modules/importador/proposals/proposal-validator.service.js';
import { ProposalMergeService } from '../src/modules/importador/proposals/proposal-merge.service.js';
import { ProposalStateValidatorService } from '../src/modules/importador/proposals/proposal-state-validator.service.js';
import { CatalogContextService } from '../src/modules/importador/proposals/catalog-context.service.js';
import { ImagePreparationStore } from '../src/modules/importador/images/image-preparation.store.js';
import { ExploratoryImageSearchService } from '../src/modules/importador/images/exploratory-image-search.service.js';
import { FixtureImageSearchProvider } from '../src/modules/importador/images/fixture-image-search.provider.js';
import { IMAGE_SEARCH_PROVIDER } from '../src/modules/importador/images/image-search.provider.js';
import { OpenCodeClient } from '../src/modules/importador/opencode/opencode.client.js';
import { OpenCodeManagerService } from '../src/modules/importador/opencode/opencode.manager.js';
import { ImagePreviewProcessor } from '../src/modules/importador/images/image-preview.processor.js';
import { ImagePreviewService } from '../src/modules/importador/images/image-preview.service.js';
import {
  IMAGE_PREVIEW_SOURCE_RESOLVER,
  ExplicitOriginPreviewSourceResolver,
  type ImagePreviewCandidateSource,
  type ImagePreviewSourceResolver,
} from '../src/modules/importador/images/image-preview.source.js';
import {
  DisabledPreviewDnsResolver,
  IMAGE_PREVIEW_DNS_RESOLVER,
  ImagePreviewSsrfPolicy,
  type PreviewDnsResolver,
} from '../src/modules/importador/images/image-preview.ssrf-policy.js';
import {
  DisabledImagePreviewTransport,
  IMAGE_PREVIEW_TRANSPORT,
  type ImagePreviewTransport,
  type ImagePreviewTransportRequest,
  type ImagePreviewTransportResponse,
} from '../src/modules/importador/images/image-preview.transport.js';

const JWT_SECRET = 'e2e-importador-b3-local-secret';

const catalogStub = {
  getSnapshot: async () => ({ generatedAt: new Date().toISOString(), attributes: [], categories: [] }),
  getFreshSnapshot: async () => ({ generatedAt: new Date().toISOString(), attributes: [], categories: [] }),
  findAttribute: () => null,
  findValue: () => null,
  findLeafCategory: () => null,
  buildPromptContext: async () => 'CATALOGO',
} as unknown as CatalogContextService;

class TestSourceResolver implements ImagePreviewSourceResolver {
  resolve(): ImagePreviewCandidateSource {
    return { url: 'https://images.example.com/source-image' };
  }
}

class TestDnsResolver implements PreviewDnsResolver {
  async resolve(): Promise<string[]> {
    return ['93.184.216.34'];
  }
}

class TestTransport implements ImagePreviewTransport {
  calls = 0;
  constructor(private readonly body: Buffer) {}
  async fetchThumbnail(
    _request: ImagePreviewTransportRequest,
  ): Promise<ImagePreviewTransportResponse> {
    this.calls += 1;
    return {
      status: 200,
      headers: { 'content-type': 'text/html' },
      body: this.body,
    };
  }
}

interface AppHarness {
  app: INestApplication;
  root: string;
  imagesRoot: string;
  tokenAdmin: string;
  tokenEmpleado: string;
  tokenCliente: string;
  images: ImagePreparationStore;
  drafts: ImportadorDraftStore;
  transport?: TestTransport;
}

async function createHarness(useTestPipeline: boolean): Promise<AppHarness> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'importador-e2e-b3-draft-'));
  const imagesRoot = await mkdtemp(path.join(os.tmpdir(), 'importador-e2e-b3-images-'));
  const sourceImage = await sharp({
    create: {
      width: 80,
      height: 50,
      channels: 3,
      background: { r: 30, g: 160, b: 90 },
    },
  })
    .png()
    .toBuffer();
  const transport = useTestPipeline ? new TestTransport(sourceImage) : undefined;
  const config = new ConfigService({
    FRONTEND_URL: 'http://localhost:5173',
    IMPORTADOR_DATA_DIR: root,
    IMPORTADOR_IMAGES_DIR: imagesRoot,
    IMPORTADOR_ENABLED: true,
    JWT_SECRET,
  });
  const moduleRef = await Test.createTestingModule({
    imports: [PassportModule],
    controllers: [ImportadorController],
    providers: [
      { provide: ConfigService, useValue: config },
      { provide: APP_GUARD, useClass: JwtAuthGuard },
      { provide: APP_GUARD, useClass: RolesGuard },
      JwtStrategy,
      { provide: CatalogContextService, useValue: catalogStub },
      {
        provide: OpenCodeManagerService,
        useValue: { isEnabled: () => true, isStopping: () => false },
      },
      { provide: OpenCodeClient, useValue: {} },
      ImportadorDraftStore,
      ImagePreparationStore,
      {
        provide: IMAGE_SEARCH_PROVIDER,
        useFactory: () => new FixtureImageSearchProvider(),
      },
      ExploratoryImageSearchService,
      ImagePreviewProcessor,
      {
        provide: IMAGE_PREVIEW_DNS_RESOLVER,
        useValue: useTestPipeline
          ? new TestDnsResolver()
          : new DisabledPreviewDnsResolver(),
      },
      {
        provide: IMAGE_PREVIEW_TRANSPORT,
        useValue: transport ?? new DisabledImagePreviewTransport(),
      },
      {
        provide: IMAGE_PREVIEW_SOURCE_RESOLVER,
        useValue: useTestPipeline
          ? new TestSourceResolver()
          : new ExplicitOriginPreviewSourceResolver(),
      },
      ImagePreviewSsrfPolicy,
      ImagePreviewService,
      FichaApprovalService,
      ProposalValidatorService,
      ProposalMergeService,
      ProposalStateValidatorService,
      ImportadorProposalService,
      ImportadorService,
    ],
  }).compile();

  const app = moduleRef.createNestApplication();
  configureApp(app);
  await app.init();
  const jwt = new JwtService({ secret: JWT_SECRET });
  return {
    app,
    root,
    imagesRoot,
    images: app.get(ImagePreparationStore),
    drafts: app.get(ImportadorDraftStore),
    tokenAdmin: jwt.sign({ sub: 1, email: 'admin@example.test', role: RolUsuario.ADMIN }),
    tokenEmpleado: jwt.sign({ sub: 2, email: 'empleado@example.test', role: RolUsuario.EMPLEADO }),
    tokenCliente: jwt.sign({ sub: 3, email: 'cliente@example.test', role: RolUsuario.CLIENTE }),
    transport,
  };
}

function auth(req: request.Test, token: string): request.Test {
  return req.set('Authorization', `Bearer ${token}`);
}

function baseRoute(draftId: string, searchId: string, candidateId: string): string {
  return `/admin/importador/drafts/${draftId}/image-searches/${searchId}/candidates/${candidateId}/preview`;
}

async function createExploratorySearch(
  app: INestApplication,
  tokenAdmin: string,
  draftId: string,
  key: string,
): Promise<{ searchId: string; candidateId: string }> {
  const created = await auth(
    request(app.getHttpServer())
      .post(`/admin/importador/drafts/${draftId}/image-searches`)
      .send({ text: 'globo', maxResults: 2, idempotencyKey: key }),
    tokenAdmin,
  ).expect(201);
  return {
    searchId: created.body.data.search.id as string,
    candidateId: created.body.data.candidates[0].id as string,
  };
}

describe('Importador previsualización segura (e2e aislado B.3, sin red)', () => {
  let defaultApp: AppHarness;
  let previewApp: AppHarness;
  let defaultDraftId: string;
  let defaultSearchId: string;
  let defaultCandidateId: string;
  let previewDraftId: string;
  let previewSearchId: string;
  let previewCandidateId: string;
  let previewSecondCandidateId: string;

  beforeAll(async () => {
    defaultApp = await createHarness(false);
    previewApp = await createHarness(true);
    for (const harness of [defaultApp, previewApp]) {
      const created = await auth(
        request(harness.app.getHttpServer())
          .post('/admin/importador/drafts')
          .send({ name: 'Borrador B.3', initialMessage: 'Inicio' }),
        harness.tokenAdmin,
      ).expect(201);
      const draftId = created.body.data.id as string;
      if (harness === defaultApp) defaultDraftId = draftId;
      else previewDraftId = draftId;
    }
    const defaultSearch = await createExploratorySearch(
      defaultApp.app,
      defaultApp.tokenAdmin,
      defaultDraftId,
      'e2e-b3-default-search',
    );
    defaultSearchId = defaultSearch.searchId;
    defaultCandidateId = defaultSearch.candidateId;
    const previewSearch = await createExploratorySearch(
      previewApp.app,
      previewApp.tokenAdmin,
      previewDraftId,
      'e2e-b3-preview-search',
    );
    previewSearchId = previewSearch.searchId;
    previewCandidateId = previewSearch.candidateId;
    const prep = await previewApp.images.readDraftPreparation(previewDraftId);
    const search = prep?.searches.find((item) => item.id === previewSearchId);
    const candidates = prep?.candidates.filter((item) => item.searchId === search?.id) ?? [];
    previewSecondCandidateId = candidates[1]?.id as string;
  });

  afterAll(async () => {
    await defaultApp?.app.close();
    await previewApp?.app.close();
    for (const harness of [defaultApp, previewApp]) {
      if (!harness) continue;
      await rm(harness.root, { recursive: true, force: true });
      await rm(harness.imagesRoot, { recursive: true, force: true });
    }
  });

  it('protege las rutas con JWT y ADMIN: 401 sin token, 403 para otros roles', async () => {
    const route = baseRoute(
      defaultDraftId,
      defaultSearchId,
      defaultCandidateId,
    );
    await request(defaultApp.app.getHttpServer()).get(route).expect(401);
    await request(defaultApp.app.getHttpServer())
      .post(route)
      .send({ idempotencyKey: 'no-auth' })
      .expect(401);
    for (const token of [defaultApp.tokenEmpleado, defaultApp.tokenCliente]) {
      await auth(request(defaultApp.app.getHttpServer()).get(route), token).expect(403);
      await auth(
        request(defaultApp.app.getHttpServer())
          .post(route)
          .send({ idempotencyKey: 'forbidden-role' }),
        token,
      ).expect(403);
    }
  });

  it('con el resolver por defecto no usa URLs de procedencia: devuelve 409 controlado sin mutar nada', async () => {
    const route = baseRoute(defaultDraftId, defaultSearchId, defaultCandidateId);
    const draftFile = path.join(defaultApp.root, defaultDraftId, 'draft.json');
    const draftBefore = await readFile(draftFile);
    const manifestBefore = await defaultApp.images.readDraftPreparation(defaultDraftId);
    await auth(
      request(defaultApp.app.getHttpServer())
        .post(route)
        .send({ idempotencyKey: 'no-source-preview' }),
      defaultApp.tokenAdmin,
    ).expect(409);
    const manifestAfter = await defaultApp.images.readDraftPreparation(defaultDraftId);
    expect(manifestAfter?.revision).toBe(manifestBefore?.revision);
    expect(manifestAfter?.operations).toHaveLength(manifestBefore?.operations.length ?? 0);
    expect(
      manifestAfter?.candidates.find((c) => c.id === defaultCandidateId)?.previewStatus,
    ).toBe('not_downloaded');
    expect(await readFile(draftFile)).toEqual(draftBefore);
    await auth(
      request(defaultApp.app.getHttpServer()).get(route),
      defaultApp.tokenAdmin,
    ).expect(404);
    await auth(
      request(defaultApp.app.getHttpServer())
        .post(route)
        .send({
          idempotencyKey: 'no-source-selected-origin',
          origin: {
            provider: 'fixture',
            providerResultId: 'fixture-globo-dorado',
            modality: 'text',
          },
        }),
      defaultApp.tokenAdmin,
    ).expect(409);
    await auth(
      request(defaultApp.app.getHttpServer())
        .post(route)
        .send({
          idempotencyKey: 'missing-origin-selection',
          origin: {
            provider: 'fixture',
            providerResultId: 'no-existe',
            modality: 'text',
          },
        }),
      defaultApp.tokenAdmin,
    ).expect(404);
  });

  it('rechaza URL/path/campos internos en el body y responde 404 en pertenencia o búsqueda definitiva', async () => {
    const route = baseRoute(defaultDraftId, defaultSearchId, defaultCandidateId);
    const forbidden = [
      { idempotencyKey: 'bad-url', url: 'https://images.example.com/a.png' },
      { idempotencyKey: 'bad-path', path: '/etc/passwd' },
      { idempotencyKey: 'bad-provider', provider: 'fixture' },
      { idempotencyKey: 'bad-status', previewStatus: 'cached' },
      { idempotencyKey: 'bad-mime', mime: 'image/webp' },
      { idempotencyKey: 'bad-hash', sha256: 'a'.repeat(64) },
      { idempotencyKey: 'bad-license', license: { status: 'commercial' } },
      {
        idempotencyKey: 'bad-origin-extra',
        origin: {
          provider: 'fixture',
          providerResultId: 'r1',
          modality: 'text',
          previewImageUrl: 'https://images.example.com/x.webp',
        },
      },
      {
        idempotencyKey: 'bad-origin-modality',
        origin: { provider: 'fixture', providerResultId: 'r1', modality: 'audio' },
      },
      { url: 'https://images.example.com/a.png' },
      {},
    ];
    for (const body of forbidden) {
      await auth(
        request(defaultApp.app.getHttpServer()).post(route).send(body),
        defaultApp.tokenAdmin,
      ).expect(400);
    }
    const missingSearch = baseRoute(
      defaultDraftId,
      'search_no_existe',
      defaultCandidateId,
    );
    const missingCandidate = baseRoute(
      defaultDraftId,
      defaultSearchId,
      'cand_no_existe',
    );
    const missingDraft = baseRoute(
      'imp_00000000-0000-4000-8000-000000000001',
      defaultSearchId,
      defaultCandidateId,
    );
    for (const badRoute of [missingSearch, missingCandidate, missingDraft]) {
      await auth(
        request(defaultApp.app.getHttpServer())
          .post(badRoute)
          .send({ idempotencyKey: 'not-found' }),
        defaultApp.tokenAdmin,
      ).expect(404);
      await auth(
        request(defaultApp.app.getHttpServer()).get(badRoute),
        defaultApp.tokenAdmin,
      ).expect(404);
    }

    const prep = await defaultApp.images.readDraftPreparation(defaultDraftId);
    const definitive = await defaultApp.images.recordSearch(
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
      { expectedRevision: prep!.revision, idempotencyKey: 'e2e-b3-definitive' },
    );
    const definitiveRoute = baseRoute(
      defaultDraftId,
      definitive.result.id,
      defaultCandidateId,
    );
    await auth(
      request(defaultApp.app.getHttpServer())
        .post(definitiveRoute)
        .send({ idempotencyKey: 'definitive-preview' }),
      defaultApp.tokenAdmin,
    ).expect(404);
  });

  it('con pipeline simulado seguro: genera, sirve, deduplica, reutiliza y no muta la ficha', async () => {
    const route = baseRoute(previewDraftId, previewSearchId, previewCandidateId);
    const draftFile = path.join(previewApp.root, previewDraftId, 'draft.json');
    const draftBefore = await readFile(draftFile);
    const created = await auth(
      request(previewApp.app.getHttpServer())
        .post(route)
        .send({ idempotencyKey: 'e2e-b3-generate' }),
      previewApp.tokenAdmin,
    ).expect(200);
    expect(created.body.data).toMatchObject({
      searchId: previewSearchId,
      candidateId: previewCandidateId,
      previewStatus: 'cached',
      width: 80,
      height: 50,
      replayed: false,
    });
    expect(created.body.data.thumbnail).toMatchObject({
      mime: 'image/webp',
    });
    expect(previewApp.transport?.calls).toBe(1);
    expect(JSON.stringify(created.body)).not.toContain(previewApp.imagesRoot);
    expect(JSON.stringify(created.body)).not.toContain('images.example.com');

    const replay = await auth(
      request(previewApp.app.getHttpServer())
        .post(route)
        .send({ idempotencyKey: 'e2e-b3-generate' }),
      previewApp.tokenAdmin,
    ).expect(200);
    expect(replay.body.data.replayed).toBe(true);
    expect(replay.body.data.thumbnail).toEqual(created.body.data.thumbnail);
    expect(previewApp.transport?.calls).toBe(1);

    await auth(
      request(previewApp.app.getHttpServer())
        .post(route)
        .send({ idempotencyKey: 'e2e-b3-generate', url: 'https://x.test/a' }),
      previewApp.tokenAdmin,
    ).expect(400);

    const otherRoute = baseRoute(
      previewDraftId,
      previewSearchId,
      previewSecondCandidateId,
    );
    await auth(
      request(previewApp.app.getHttpServer())
        .post(otherRoute)
        .send({ idempotencyKey: 'e2e-b3-generate' }),
      previewApp.tokenAdmin,
    ).expect(409);

    const reusable = await auth(
      request(previewApp.app.getHttpServer())
        .post(otherRoute)
        .send({ idempotencyKey: 'e2e-b3-other-new-key' }),
      previewApp.tokenAdmin,
    ).expect(200);
    expect(reusable.body.data.replayed).toBe(false);
    expect(reusable.body.data.previewStatus).toBe('cached');
    expect(previewApp.transport?.calls).toBe(2);

    const cachedAgain = await auth(
      request(previewApp.app.getHttpServer())
        .post(route)
        .send({ idempotencyKey: 'e2e-b3-cached-new-key' }),
      previewApp.tokenAdmin,
    ).expect(200);
    expect(cachedAgain.body.data.thumbnail).toEqual(created.body.data.thumbnail);
    expect(previewApp.transport?.calls).toBe(2);

    const fileResponse = await auth(
      request(previewApp.app.getHttpServer()).get(route),
      previewApp.tokenAdmin,
    )
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer | string) => {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        });
        res.on('end', () => callback(null, Buffer.concat(chunks)));
        res.on('error', (error: Error) => callback(error, Buffer.alloc(0)));
      })
      .expect(200);
    const headers = fileResponse.headers as Record<string, string>;
    expect(headers['content-type']).toContain('image/webp');
    expect(headers['content-disposition']).toBe('inline; filename="miniatura.webp"');
    expect(headers['cache-control']).toBe('private, no-store');
    expect(headers['x-content-type-options']).toBe('nosniff');
    expect(headers['content-length']).toBe(String(created.body.data.thumbnail.size));
    const bytes = fileResponse.body as Buffer;
    const metadata = await sharp(bytes).metadata();
    expect(metadata.format).toBe('webp');
    expect(metadata.width).toBe(80);
    expect(metadata.height).toBe(50);
    expect(await readFile(draftFile)).toEqual(draftBefore);
    const draft = await previewApp.drafts.get(previewDraftId);
    expect(draft.fichaApproval?.status).toBe('not_approved');
    expect(draft.approvedSnapshots).toEqual([]);
    const prep = await previewApp.images.readDraftPreparation(previewDraftId);
    expect(prep?.selections).toEqual([]);
  });

  it('no sirve una miniatura corrupta (503) y rechaza generación para candidato descartado', async () => {
    const prep = await previewApp.images.readDraftPreparation(previewDraftId);
    const candidate = prep?.candidates.find((c) => c.id === previewCandidateId);
    const fileId = candidate?.thumbnail?.fileId as string;
    const filePath = path.join(previewApp.imagesRoot, prep!.id, 'cache', 'thumbs', `${fileId}.webp`);
    await writeFile(filePath, Buffer.from('corrupto'));
    const route = baseRoute(previewDraftId, previewSearchId, previewCandidateId);
    await auth(
      request(previewApp.app.getHttpServer()).get(route),
      previewApp.tokenAdmin,
    ).expect(503);
    await auth(
      request(previewApp.app.getHttpServer())
        .post(route)
        .send({ idempotencyKey: 'e2e-b3-corrupt-cached' }),
      previewApp.tokenAdmin,
    ).expect(503);

    const otherRoute = baseRoute(
      previewDraftId,
      previewSearchId,
      previewSecondCandidateId,
    );
    const beforeDiscard = await previewApp.images.readDraftPreparation(previewDraftId);
    await previewApp.images.discardExploratoryCandidate(
      previewDraftId,
      previewSearchId,
      previewSecondCandidateId,
      {
        expectedRevision: beforeDiscard!.revision,
        idempotencyKey: 'e2e-b3-discard',
      },
    );
    await auth(
      request(previewApp.app.getHttpServer())
        .post(otherRoute)
        .send({ idempotencyKey: 'e2e-b3-discarded-new-key' }),
      previewApp.tokenAdmin,
    ).expect(409);
  });
});
