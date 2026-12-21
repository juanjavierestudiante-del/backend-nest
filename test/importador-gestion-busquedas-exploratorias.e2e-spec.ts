import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { RolUsuario } from '@prisma/client';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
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

const JWT_SECRET = 'e2e-importador-b2-local-secret';

const catalogStub = {
  getSnapshot: async () => ({ generatedAt: new Date().toISOString(), attributes: [], categories: [] }),
  getFreshSnapshot: async () => ({ generatedAt: new Date().toISOString(), attributes: [], categories: [] }),
  findAttribute: () => null,
  findValue: () => null,
  findLeafCategory: () => null,
  buildPromptContext: async () => 'CATALOGO',
} as unknown as CatalogContextService;

describe('Importador gestión de búsquedas exploratorias HTTP (e2e aislado, sin base de datos)', () => {
  let root: string;
  let imagesRoot: string;
  let app: INestApplication;
  let images: ImagePreparationStore;
  let draftId: string;
  let tokenAdmin: string;
  let tokenEmpleado: string;
  let tokenCliente: string;

  function withAuth(req: request.Test, token: string): request.Test {
    return req.set('Authorization', `Bearer ${token}`);
  }

  function route(draft: string): string {
    return `/admin/importador/drafts/${draft}/image-searches`;
  }

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'importador-e2e-b2-draft-'));
    imagesRoot = await mkdtemp(path.join(os.tmpdir(), 'importador-e2e-b2-images-'));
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
        { provide: CatalogContextService, useValue: catalogStub },
        {
          provide: OpenCodeManagerService,
          useValue: { isEnabled: () => true, isStopping: () => false },
        },
        { provide: OpenCodeClient, useValue: {} },
        { provide: APP_GUARD, useClass: JwtAuthGuard },
        { provide: APP_GUARD, useClass: RolesGuard },
        JwtStrategy,
        ImportadorDraftStore,
        ImagePreparationStore,
        {
          provide: IMAGE_SEARCH_PROVIDER,
          useFactory: () => new FixtureImageSearchProvider(),
        },
        ExploratoryImageSearchService,
        FichaApprovalService,
        ProposalValidatorService,
        ProposalMergeService,
        ProposalStateValidatorService,
        ImportadorProposalService,
        ImportadorService,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    images = app.get(ImagePreparationStore);
    const jwt = new JwtService({ secret: JWT_SECRET });
    tokenAdmin = jwt.sign({ sub: 1, email: 'admin@example.test', role: RolUsuario.ADMIN });
    tokenEmpleado = jwt.sign({ sub: 2, email: 'empleado@example.test', role: RolUsuario.EMPLEADO });
    tokenCliente = jwt.sign({ sub: 3, email: 'cliente@example.test', role: RolUsuario.CLIENTE });

    const createdDraft = await withAuth(
      request(app.getHttpServer())
        .post('/admin/importador/drafts')
        .send({ name: 'Globo E2E', initialMessage: 'Inicio' }),
      tokenAdmin,
    ).expect(201);
    draftId = createdDraft.body.data.id as string;
  });

  afterAll(async () => {
    await app?.close();
    await rm(root, { recursive: true, force: true });
    await rm(imagesRoot, { recursive: true, force: true });
  });

  it('exige 401 sin token y 403 para roles distintos de ADMIN en las cuatro rutas', async () => {
    const fakeSearch = 'search_00000000-0000-4000-8000-000000000001';
    const fakeCandidate = 'cand_00000000-0000-4000-8000-000000000001';
    const endpoints: Array<{ method: 'get' | 'post'; path: string; body?: object }> = [
      { method: 'get', path: route(draftId) },
      { method: 'get', path: `${route(draftId)}/${fakeSearch}` },
      {
        method: 'post',
        path: `${route(draftId)}/${fakeSearch}/repeat`,
        body: { idempotencyKey: 'auth-repeat' },
      },
      {
        method: 'post',
        path: `${route(draftId)}/${fakeSearch}/candidates/${fakeCandidate}/discard`,
        body: { expectedRevision: 0, idempotencyKey: 'auth-discard' },
      },
    ];
    for (const endpoint of endpoints) {
      const noAuth =
        endpoint.method === 'get'
          ? request(app.getHttpServer()).get(endpoint.path)
          : request(app.getHttpServer()).post(endpoint.path).send(endpoint.body ?? {});
      await noAuth.expect(401);
      const empleado =
        endpoint.method === 'get'
          ? withAuth(request(app.getHttpServer()).get(endpoint.path), tokenEmpleado)
          : withAuth(
              request(app.getHttpServer()).post(endpoint.path).send(endpoint.body ?? {}),
              tokenEmpleado,
            );
      await empleado.expect(403);
      const cliente =
        endpoint.method === 'get'
          ? withAuth(request(app.getHttpServer()).get(endpoint.path), tokenCliente)
          : withAuth(
              request(app.getHttpServer()).post(endpoint.path).send(endpoint.body ?? {}),
              tokenCliente,
            );
      await cliente.expect(403);
    }
  });

  it('ADMIN lista, detalla, repite y descarta con replay idempotente sin mutar la ficha', async () => {
    const draftFile = path.join(root, draftId, 'draft.json');
    const draftBefore = await readFile(draftFile);

    const emptyList = await withAuth(
      request(app.getHttpServer()).get(route(draftId)),
      tokenAdmin,
    ).expect(200);
    expect(emptyList.body).toEqual({
      data: [],
      meta: { page: 1, limit: 20, total: 0 },
    });
    expect((await images.readDraftPreparation(draftId))).toBeNull();
    expect(await readdir(imagesRoot)).toEqual([]);

    const created = await withAuth(
      request(app.getHttpServer())
        .post(route(draftId))
        .send({ text: 'globo dorado', maxResults: 2, idempotencyKey: 'e2e-create-1' }),
      tokenAdmin,
    ).expect(201);
    const originalSearch = created.body.data.search;
    expect(originalSearch.repeatedFromSearchId).toBeNull();
    expect(created.body.data.candidates[0].thumbnail).toBeNull();
    expect(created.body.data.candidates[0].previewStatus).toBe('not_downloaded');
    expect(created.body.data.candidates[0].license.verification).toBe('not_verified');
    const originalSnapshot = JSON.stringify(
      (await images.readDraftPreparation(draftId))?.searches[0],
    );

    const list = await withAuth(
      request(app.getHttpServer()).get(`${route(draftId)}?page=1&limit=10`),
      tokenAdmin,
    ).expect(200);
    expect(list.body.meta).toEqual({ page: 1, limit: 10, total: 1 });
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({
      id: originalSearch.id,
      purpose: 'exploratory',
      mode: 'text',
      recordOrigin: 'current',
      interpretationStatus: 'complete',
      provider: 'fixture',
      text: 'globo dorado',
      textMatch: 'all_terms',
      legacy: null,
      repeatedFromSearchId: null,
      candidateCount: 1,
      availableCount: 1,
      discardedCount: 0,
      repeatable: true,
      repeatBlockedReason: null,
    });
    expect(JSON.stringify(list.body)).not.toContain(imagesRoot);
    expect(JSON.stringify(list.body)).not.toContain('thumbnailSourceUrl');

    const detail = await withAuth(
      request(app.getHttpServer()).get(`${route(draftId)}/${originalSearch.id}`),
      tokenAdmin,
    ).expect(200);
    expect(detail.body.data.preparationRevision).toBe(1);
    expect(detail.body.data.search.id).toBe(originalSearch.id);
    expect(detail.body.data.candidates).toHaveLength(1);
    expect(detail.body.data.candidates[0].searchId).toBe(originalSearch.id);
    expect(detail.body.data.candidates[0].thumbnail).toBeNull();
    expect(detail.body.data.candidates[0].previewStatus).toBe('not_downloaded');
    expect(detail.body.data.candidates[0].license.verification).toBe('not_verified');
    expect(JSON.stringify(detail.body)).not.toContain(imagesRoot);
    expect(detail.body.data.candidates[0]).not.toHaveProperty('external');
    expect(detail.body.data.candidates[0]).not.toHaveProperty('fichaFingerprint');

    await withAuth(
      request(app.getHttpServer()).get(route(draftId)),
      tokenAdmin,
    ).query({ limit: 51 })
      .expect(400);
    await withAuth(
      request(app.getHttpServer()).get(route(draftId)),
      tokenAdmin,
    ).query({ extra: 'no-permitido' })
      .expect(400);
    await withAuth(
      request(app.getHttpServer())
        .post(`${route(draftId)}/${originalSearch.id}/repeat`)
        .send({ idempotencyKey: 'e2e-repeat-1', text: 'no-permitido' }),
      tokenAdmin,
    ).expect(400);

    const repeated = await withAuth(
      request(app.getHttpServer())
        .post(`${route(draftId)}/${originalSearch.id}/repeat`)
        .send({ idempotencyKey: 'e2e-repeat-1', maxResults: 2 }),
      tokenAdmin,
    ).expect(201);
    expect(repeated.body.data).toMatchObject({
      sourceSearchId: originalSearch.id,
      repeatedFromSearchId: originalSearch.id,
      replayed: false,
    });
    expect(repeated.body.data.search.id).not.toBe(originalSearch.id);
    expect(repeated.body.data.search.repeatedFromSearchId).toBe(originalSearch.id);
    expect(repeated.body.data.search.text).toBe('globo dorado');
    expect(repeated.body.data.candidates.every((c: { searchId: string }) => c.searchId === repeated.body.data.search.id)).toBe(true);
    expect(JSON.stringify(repeated.body)).not.toContain(imagesRoot);

    const repeatReplay = await withAuth(
      request(app.getHttpServer())
        .post(`${route(draftId)}/${originalSearch.id}/repeat`)
        .send({ idempotencyKey: 'e2e-repeat-1', maxResults: 2 }),
      tokenAdmin,
    ).expect(201);
    expect(repeatReplay.body.data.replayed).toBe(true);
    expect(repeatReplay.body.data.search.id).toBe(repeated.body.data.search.id);
    await withAuth(
      request(app.getHttpServer())
        .post(`${route(draftId)}/${originalSearch.id}/repeat`)
        .send({ idempotencyKey: 'e2e-repeat-1', maxResults: 1 }),
      tokenAdmin,
    ).expect(409);
    await withAuth(
      request(app.getHttpServer())
        .post(`${route(draftId)}/${originalSearch.id}/repeat`)
        .send({ idempotencyKey: 'e2e-create-1' }),
      tokenAdmin,
    ).expect(409);

    const manifestAfterRepeat = await images.readDraftPreparation(draftId);
    expect(manifestAfterRepeat?.searches).toHaveLength(2);
    expect(JSON.stringify(manifestAfterRepeat?.searches[0])).toBe(originalSnapshot);

    // IDOR: otra ficha no puede ver ni descartar una búsqueda de este borrador.
    const otherDraft = await withAuth(
      request(app.getHttpServer())
        .post('/admin/importador/drafts')
        .send({ name: 'Otro', initialMessage: 'Inicio' }),
      tokenAdmin,
    ).expect(201);
    const otherDraftId = otherDraft.body.data.id as string;
    await withAuth(
      request(app.getHttpServer()).get(`${route(otherDraftId)}/${originalSearch.id}`),
      tokenAdmin,
    ).expect(404);
    const otherPrep = await images.getOrCreateDraftPreparation(otherDraftId);
    const otherSearch = await images.recordSearch(
      otherPrep.id,
      {
        purpose: 'exploratory',
        mode: 'text',
        textMatch: 'all_terms',
        text: 'globo',
        provider: 'fixture',
        executionMode: 'text_only',
        fichaFingerprint: null,
      },
      { expectedRevision: 0, idempotencyKey: 'other-search' },
    );
    await withAuth(
      request(app.getHttpServer()).get(`${route(draftId)}/${otherSearch.result.id}`),
      tokenAdmin,
    ).expect(404);

    const originalDetail = await withAuth(
      request(app.getHttpServer()).get(`${route(draftId)}/${originalSearch.id}`),
      tokenAdmin,
    ).expect(200);
    const candidate = originalDetail.body.data.candidates[0] as {
      id: string;
      license: unknown;
      origins: unknown;
    };
    const revision = originalDetail.body.data.preparationRevision as number;
    await withAuth(
      request(app.getHttpServer())
        .post(`${route(draftId)}/${originalSearch.id}/candidates/${candidate.id}/discard`)
        .send({ expectedRevision: revision, idempotencyKey: 'e2e-discard-1', status: 'x' }),
      tokenAdmin,
    ).expect(400);
    const discarded = await withAuth(
      request(app.getHttpServer())
        .post(`${route(draftId)}/${originalSearch.id}/candidates/${candidate.id}/discard`)
        .send({ expectedRevision: revision, idempotencyKey: 'e2e-discard-1' }),
      tokenAdmin,
    ).expect(200);
    expect(discarded.body.data).toMatchObject({
      searchId: originalSearch.id,
      preparationRevision: revision + 1,
      replayed: false,
      candidate: {
        id: candidate.id,
        status: 'discarded',
        license: candidate.license,
        origins: candidate.origins,
      },
    });
    expect(discarded.body.data.candidate.discardedAt).toEqual(expect.any(String));

    const discardReplay = await withAuth(
      request(app.getHttpServer())
        .post(`${route(draftId)}/${originalSearch.id}/candidates/${candidate.id}/discard`)
        .send({ expectedRevision: revision, idempotencyKey: 'e2e-discard-1' }),
      tokenAdmin,
    ).expect(200);
    expect(discardReplay.body.data.replayed).toBe(true);
    expect(discardReplay.body.data.candidate.discardedAt).toBe(
      discarded.body.data.candidate.discardedAt,
    );
    expect(discardReplay.body.data.preparationRevision).toBe(revision + 1);
    await withAuth(
      request(app.getHttpServer())
        .post(`${route(draftId)}/${originalSearch.id}/candidates/${candidate.id}/discard`)
        .send({ expectedRevision: revision + 1, idempotencyKey: 'e2e-discard-new-key' }),
      tokenAdmin,
    ).expect(409);

    // Descarte de otra ficha/pertenencia inválida y búsqueda inexistente: 404.
    const otherState = await images.readDraftPreparation(otherDraftId);
    await withAuth(
      request(app.getHttpServer())
        .post(
          `${route(otherDraftId)}/${originalSearch.id}/candidates/${candidate.id}/discard`,
        )
        .send({
          expectedRevision: otherState!.revision,
          idempotencyKey: 'e2e-idor-discard',
        }),
      tokenAdmin,
    ).expect(404);
    await withAuth(
      request(app.getHttpServer())
        .post(`${route(draftId)}/search_no_existe/candidates/${candidate.id}/discard`)
        .send({ expectedRevision: revision + 1, idempotencyKey: 'e2e-missing-search' }),
      tokenAdmin,
    ).expect(404);
    await withAuth(
      request(app.getHttpServer())
        .post(`${route(draftId)}/${originalSearch.id}/candidates/cand_no_existe/discard`)
        .send({ expectedRevision: revision + 1, idempotencyKey: 'e2e-missing-candidate' }),
      tokenAdmin,
    ).expect(404);
    await withAuth(
      request(app.getHttpServer()).get(`${route(draftId)}/search_no_existe`),
      tokenAdmin,
    ).expect(404);
    await withAuth(
      request(app.getHttpServer()).get(route('imp_00000000-0000-4000-8000-000000000001')),
      tokenAdmin,
    ).expect(404);

    const finalManifest = await images.readDraftPreparation(draftId);
    expect(finalManifest?.selections).toEqual([]);
    expect(finalManifest?.searches[0].id).toBe(originalSearch.id);
    expect(await readFile(draftFile)).toEqual(draftBefore);
    const finalDraft = await app.get(ImportadorDraftStore).get(draftId);
    expect(finalDraft.fichaApproval?.status).toBe('not_approved');
    expect(finalDraft.approvedSnapshots).toEqual([]);
  });

  it('devuelve 503 controlado ante manifiesto corrupto sin reparar ni cuarentenar', async () => {
    const createdDraft = await withAuth(
      request(app.getHttpServer())
        .post('/admin/importador/drafts')
        .send({ name: 'Corrupto', initialMessage: 'Inicio' }),
      tokenAdmin,
    ).expect(201);
    const corruptDraftId = createdDraft.body.data.id as string;
    const created = await withAuth(
      request(app.getHttpServer())
        .post(route(corruptDraftId))
        .send({ text: 'globo', idempotencyKey: 'corrupt-create' }),
      tokenAdmin,
    ).expect(201);
    const searchId = created.body.data.search.id as string;
    const prep = await images.readDraftPreparation(corruptDraftId);
    const dir = path.join(imagesRoot, prep!.id);
    await writeFile(path.join(dir, 'manifest.json'), '{ corrupto', 'utf8');
    await withAuth(
      request(app.getHttpServer()).get(route(corruptDraftId)),
      tokenAdmin,
    ).expect(503);
    await withAuth(
      request(app.getHttpServer()).get(`${route(corruptDraftId)}/${searchId}`),
      tokenAdmin,
    ).expect(503);
    await withAuth(
      request(app.getHttpServer())
        .post(`${route(corruptDraftId)}/${searchId}/repeat`)
        .send({ idempotencyKey: 'corrupt-repeat' }),
      tokenAdmin,
    ).expect(503);
    const files = await readdir(dir);
    expect(files.some((name) => name.startsWith('manifest.corrupt.'))).toBe(false);
  });
});
