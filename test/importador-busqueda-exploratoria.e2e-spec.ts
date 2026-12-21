import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { RolUsuario } from '@prisma/client';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import type { NextFunction, Request, Response } from 'express';
import { configureApp } from '../src/app.setup.js';
import { RolesGuard } from '../src/common/guards/roles.guard.js';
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

const catalogStub = {
  getSnapshot: async () => ({ generatedAt: new Date().toISOString(), attributes: [], categories: [] }),
  getFreshSnapshot: async () => ({ generatedAt: new Date().toISOString(), attributes: [], categories: [] }),
  findAttribute: () => null,
  findValue: () => null,
  findLeafCategory: () => null,
  buildPromptContext: async () => 'CATALOGO',
} as unknown as CatalogContextService;

describe('Importador búsqueda exploratoria HTTP (e2e aislado, sin base de datos)', () => {
  let root: string;
  let imagesRoot: string;
  let app: INestApplication;
  let drafts: ImportadorDraftStore;
  let draftId: string;
  let draftFile: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'importador-e2e-search-draft-'));
    imagesRoot = await mkdtemp(path.join(os.tmpdir(), 'importador-e2e-search-images-'));
    const config = new ConfigService({
      FRONTEND_URL: 'http://localhost:5173',
      IMPORTADOR_DATA_DIR: root,
      IMPORTADOR_IMAGES_DIR: imagesRoot,
      IMPORTADOR_ENABLED: true,
    });
    const moduleRef = await Test.createTestingModule({
      controllers: [ImportadorController],
      providers: [
        { provide: APP_GUARD, useClass: RolesGuard },
        { provide: ConfigService, useValue: config },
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
        FichaApprovalService,
        ProposalValidatorService,
        ProposalMergeService,
        ProposalStateValidatorService,
        ImportadorProposalService,
        ImportadorService,
      ],
    }).compile();

    app = moduleRef.createNestApplication();
    app.use((req: Request & { user?: unknown }, _res: Response, next: NextFunction) => {
      const rawRole = req.headers['x-test-role'];
      const role = typeof rawRole === 'string' ? rawRole : RolUsuario.ADMIN;
      req.user = {
        sub: role === RolUsuario.ADMIN ? 1 : 9,
        email: role === RolUsuario.ADMIN ? 'admin@example.test' : 'empleado@example.test',
        role,
      };
      next();
    });
    configureApp(app);
    await app.init();
    drafts = app.get(ImportadorDraftStore);
    const draft = await drafts.create('Globo', 'Inicio');
    draftId = draft.id;
    draftFile = path.join(root, draftId, 'draft.json');
  });

  afterAll(async () => {
    await app?.close();
    await rm(root, { recursive: true, force: true });
    await rm(imagesRoot, { recursive: true, force: true });
  });

  it('crea búsqueda textual y no modifica draft, con replay idempotente sin duplicar', async () => {
    const before = await readFile(draftFile);
    const payload = {
      text: 'globo dorado',
      textMatch: 'all_terms',
      maxResults: 10,
      idempotencyKey: 'e2e-key-1',
    };
    const created = await request(app.getHttpServer())
      .post(`/admin/importador/drafts/${draftId}/image-searches`)
      .send(payload)
      .expect(201);
    expect(created.body.data.search.purpose).toBe('exploratory');
    expect(created.body.data.search.mode).toBe('text');
    expect(created.body.data.search.provider).toBe('fixture');
    expect(created.body.data.search.fichaFingerprint).toBeNull();
    expect(created.body.data.verifiable).toBe(false);
    expect(created.body.data.candidates[0].thumbnail).toBeNull();
    expect(created.body.data.candidates[0].previewStatus).toBe('not_downloaded');
    expect(created.body.data.candidates[0].license.verification).toBe('not_verified');
    expect(created.body.data.replayed).toBe(false);
    expect(await readFile(draftFile)).toEqual(before);

    const replay = await request(app.getHttpServer())
      .post(`/admin/importador/drafts/${draftId}/image-searches`)
      .send(payload)
      .expect(201);
    expect(replay.body.data.replayed).toBe(true);
    expect(replay.body.data.search.id).toBe(created.body.data.search.id);

    await request(app.getHttpServer())
      .post(`/admin/importador/drafts/${draftId}/image-searches`)
      .send({ ...payload, text: 'globo plateado' })
      .expect(409);
    const prep = await app
      .get(ImagePreparationStore)
      .getOrCreateDraftPreparation(draftId);
    const manifest = await app.get(ImagePreparationStore).getPreparation(prep.id);
    expect(manifest.searches).toHaveLength(1);
    expect(manifest.candidates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ searchId: created.body.data.search.id }),
      ]),
    );
  });

  it('rechaza DTO inválido y campos prohibidos', async () => {
    const invalidBodies: Array<Record<string, unknown>> = [
      { text: 'globo' },
      { text: '   ', idempotencyKey: 'key-empty' },
      { text: 'globo', idempotencyKey: '' },
      { text: 'globo', idempotencyKey: 'k', textMatch: 'exact' },
      { text: 'globo', idempotencyKey: 'k2', maxResults: 0 },
      { text: 'globo', idempotencyKey: 'k3', maxResults: 51 },
      { text: 'globo', idempotencyKey: 'k4', provider: 'fixture' },
      { text: 'globo', idempotencyKey: 'k5', purpose: 'definitive' },
      {
        text: 'globo',
        idempotencyKey: 'k6',
        fichaFingerprint: `sha256:${'a'.repeat(64)}`,
      },
      { text: 'globo', idempotencyKey: 'k7', mode: 'visual' },
      { text: 'globo', idempotencyKey: 'k8', similarity: 'exact' },
      { text: 'globo', idempotencyKey: 'k9', visualSimilarity: 'broad' },
      { text: 'globo', idempotencyKey: 'k10', combinedStrategy: 'native' },
      { text: 'globo', idempotencyKey: 'k11', referenceId: 'ref_1' },
      { text: 'globo', idempotencyKey: 'k12', extra: true },
    ];
    for (const body of invalidBodies) {
      await request(app.getHttpServer())
        .post(`/admin/importador/drafts/${draftId}/image-searches`)
        .send(body)
        .expect(400);
    }
    await request(app.getHttpServer())
      .post('/admin/importador/drafts/imp_00000000-0000-4000-8000-000000000001/image-searches')
      .send({ text: 'globo', idempotencyKey: 'missing-draft' })
      .expect(404);
  });

  it('exige rol ADMIN', async () => {
    await request(app.getHttpServer())
      .post(`/admin/importador/drafts/${draftId}/image-searches`)
      .set('x-test-role', RolUsuario.EMPLEADO)
      .send({ text: 'globo', idempotencyKey: 'employee-key' })
      .expect(403);
  });
});
