import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { RolUsuario } from '@prisma/client';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import type { NextFunction, Request, Response } from 'express';
import { configureApp } from '../src/app.setup.js';
import { ImportadorController } from '../src/modules/importador/importador.controller.js';
import { ImportadorService } from '../src/modules/importador/importador.service.js';
import { ImportadorDraftStore } from '../src/modules/importador/drafts/importador-draft.store.js';
import { FichaApprovalService } from '../src/modules/importador/approval/ficha-approval.service.js';
import { FichaDefinitiveSelectionApprovalProvider } from '../src/modules/importador/approval/ficha-definitive-selection-approval.provider.js';
import {
  DEFINITIVE_SELECTION_APPROVAL_PROVIDER,
  DefinitiveSelectionService,
} from '../src/modules/importador/images/definitive-selection.service.js';
import { ImagePreparationStore } from '../src/modules/importador/images/image-preparation.store.js';
import { CatalogContextService, type CatalogSnapshot } from '../src/modules/importador/proposals/catalog-context.service.js';
import { ImportadorProposalService } from '../src/modules/importador/proposals/importador-proposal.service.js';
import { ProposalMergeService } from '../src/modules/importador/proposals/proposal-merge.service.js';
import { ProposalStateValidatorService } from '../src/modules/importador/proposals/proposal-state-validator.service.js';
import { ProposalValidatorService } from '../src/modules/importador/proposals/proposal-validator.service.js';
import { OpenCodeClient } from '../src/modules/importador/opencode/opencode.client.js';
import { OpenCodeManagerService } from '../src/modules/importador/opencode/opencode.manager.js';
import type { StructuredProposal } from '../src/modules/importador/importador.types.js';

const snapshot: CatalogSnapshot = {
  generatedAt: '2026-01-01T00:00:00.000Z',
  attributes: [
    {
      id: 1,
      name: 'Color',
      type: 'TEXTO',
      unit: null,
      visualType: 'color',
      active: true,
      values: [{ id: 11, value: 'Rojo', active: true }],
    },
  ],
  categories: [
    {
      id: 22,
      name: 'Látex Estándar',
      slug: 'latex-estandar',
      path: 'Globos > Látex Estándar',
      active: true,
      leaf: true,
    },
  ],
};

const catalogStub = {
  getSnapshot: async () => snapshot,
  getFreshSnapshot: async () => snapshot,
  findAttribute: (snap: CatalogSnapshot, name: string) =>
    snap.attributes.find((attribute) => attribute.name.toLowerCase() === name.toLowerCase()) ??
    null,
  findValue: (
    attribute: CatalogSnapshot['attributes'][number] | null,
    value: string | number | boolean,
  ) =>
    attribute?.values.find(
      (item) => String(item.value).toLowerCase() === String(value).toLowerCase(),
    ) ?? null,
  findLeafCategory: (snap: CatalogSnapshot, name: string | null, slug: string | null) =>
    snap.categories.find(
      (category) => (slug && category.slug === slug) || (name && category.name === name),
    ) ?? null,
  buildPromptContext: async () => 'CATÁLOGO DE PRUEBA',
} as unknown as CatalogContextService;

function completeProposal(): StructuredProposal {
  const now = '2026-01-01T00:00:00.000Z';
  return {
    schemaVersion: '1.0',
    generatedAt: now,
    sourceMessageId: 'msg_1',
    product: {
      name: 'Globo látex rojo',
      shortDescription: 'Globo rojo',
      editedName: null,
      editedShortDescription: null,
      brand: null,
      editedBrand: null,
      description: null,
      editedDescription: null,
      source: 'agent_inference',
      confidence: 'high',
      category: {
        name: 'Látex Estándar',
        slug: 'latex-estandar',
        idCategoria: 22,
        exists: true,
        status: 'accepted',
        mergeStatus: 'unchanged',
        reason: null,
        dependency: null,
      },
      reason: 'Prueba',
      status: 'accepted',
      mergeStatus: 'unchanged',
      pendingSuggestion: null,
    },
    variantAxis: {
      attributeName: 'Color',
      attributeExists: true,
      catalogAttributeId: 1,
      noVariantsConfirmed: false,
      reason: 'Color.',
      status: 'accepted',
      mergeStatus: 'unchanged',
      pendingSuggestion: null,
    },
    attributes: [],
    variants: [
      {
        id: 'var_1',
        name: 'Rojo',
        differentiators: [
          {
            attribute: 'Color',
            value: 'Rojo',
            attributeExists: true,
            valueExists: true,
            catalogAttributeId: 1,
            catalogValueId: 11,
            typeMismatch: false,
          },
        ],
        reason: 'Visible.',
        status: 'accepted',
        mergeStatus: 'unchanged',
        complete: true,
        missing: [],
        editedName: null,
        editedDifferentiators: null,
        pendingSuggestion: null,
        order: 1,
        createdAt: now,
        updatedAt: now,
      },
    ],
    presentations: [
      {
        id: 'pres_1',
        name: 'Unidad',
        unitsReference: 1,
        minimum: 1,
        step: 1,
        reason: 'Prueba.',
        status: 'accepted',
        mergeStatus: 'unchanged',
        complete: true,
        missing: [],
        order: 1,
        principal: true,
        createdAt: now,
        updatedAt: now,
      },
    ],
    unknowns: [],
    validation: { valid: true, errors: [], warnings: [], checkedAt: now },
  };
}

describe('Importador aprobación HTTP (e2e aislado, sin base de datos)', () => {
  let root: string;
  let imagesRoot: string;
  let app: INestApplication;
  let store: ImportadorDraftStore;

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'importador-e2e-'));
    imagesRoot = await mkdtemp(path.join(os.tmpdir(), 'importador-e2e-images-'));
    const config = new ConfigService({
      FRONTEND_URL: 'http://localhost:5173',
      IMPORTADOR_DATA_DIR: root,
      IMPORTADOR_IMAGES_DIR: imagesRoot,
      IMPORTADOR_ENABLED: true,
    });
    const moduleRef = await Test.createTestingModule({
      controllers: [ImportadorController],
      providers: [
        { provide: ConfigService, useValue: config },
        { provide: CatalogContextService, useValue: catalogStub },
        {
          provide: OpenCodeManagerService,
          useValue: { isEnabled: () => true, isStopping: () => false },
        },
        { provide: OpenCodeClient, useValue: {} },
        ImportadorDraftStore,
        ProposalValidatorService,
        ProposalMergeService,
        ProposalStateValidatorService,
        ImportadorProposalService,
        FichaApprovalService,
        ImportadorService,
        ImagePreparationStore,
        FichaDefinitiveSelectionApprovalProvider,
        {
          provide: DEFINITIVE_SELECTION_APPROVAL_PROVIDER,
          useExisting: FichaDefinitiveSelectionApprovalProvider,
        },
        DefinitiveSelectionService,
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
    store = app.get(ImportadorDraftStore);
  });

  afterAll(async () => {
    await app?.close();
    await rm(root, { recursive: true, force: true });
    await rm(imagesRoot, { recursive: true, force: true });
  });

  it('expone estado, valida permisos, aprueba, versiona snapshots e invalida al editar', async () => {
    const created = await request(app.getHttpServer())
      .post('/admin/importador/drafts')
      .send({ name: 'Globo', initialMessage: 'Quiero crear un globo rojo.' })
      .expect(201);
    const draftId = created.body.data.id as string;
    expect(created.body.data.fichaState.approval.status).toBe('not_approved');
    expect(created.body.data.fichaState.completeness.status).toBe('incomplete');

    await store.mutate(draftId, (draft) => {
      draft.structuredProposal = completeProposal();
    });

    const loaded = await request(app.getHttpServer())
      .get(`/admin/importador/drafts/${draftId}`)
      .expect(200);
    expect(loaded.body.data.fichaState.completeness.status).toBe('complete');
    expect(loaded.body.data.fichaState.approval.canApprove).toBe(true);
    const fingerprint = loaded.body.data.fichaState.approval.currentFingerprint;

    await request(app.getHttpServer())
      .post(`/admin/importador/drafts/${draftId}/approve`)
      .set('x-test-role', RolUsuario.EMPLEADO)
      .send({ expectedFingerprint: fingerprint })
      .expect(403);

    await request(app.getHttpServer())
      .post(`/admin/importador/drafts/${draftId}/approve`)
      .send({ expectedFingerprint: `sha256:${'f'.repeat(64)}` })
      .expect(409);

    const approved = await request(app.getHttpServer())
      .post(`/admin/importador/drafts/${draftId}/approve`)
      .send({ expectedFingerprint: fingerprint, expectedRevision: loaded.body.data.revision })
      .expect(200);
    expect(approved.body.data.fichaState.approval.status).toBe('approved');
    expect(approved.body.data.approvedSnapshots).toHaveLength(1);
    const firstSnapshotId = approved.body.data.approvedSnapshots[0].id as string;

    const outdated = await request(app.getHttpServer())
      .patch(`/admin/importador/drafts/${draftId}/proposals/product`)
      .send({ description: 'Descripción editada por ADMIN.' })
      .expect(200);
    expect(outdated.body.data.fichaState.approval.status).toBe('outdated');
    expect(outdated.body.data.fichaState.preparation.status).toBe('outdated');

    const snapshots = await request(app.getHttpServer())
      .get(`/admin/importador/drafts/${draftId}/snapshots`)
      .expect(200);
    expect(snapshots.body.data).toHaveLength(1);
    expect(snapshots.body.data[0].id).toBe(firstSnapshotId);

    const second = await request(app.getHttpServer())
      .post(`/admin/importador/drafts/${draftId}/approve`)
      .send({
        expectedFingerprint: outdated.body.data.fichaState.approval.currentFingerprint,
        expectedRevision: outdated.body.data.revision,
      })
      .expect(200);
    expect(second.body.data.approvedSnapshots).toHaveLength(2);
    expect(second.body.data.approvedSnapshots[0].id).toBe(firstSnapshotId);
    expect(second.body.data.approvedSnapshots[1].version).toBe(2);

    const oldSnapshot = await request(app.getHttpServer())
      .get(`/admin/importador/drafts/${draftId}/snapshots/${firstSnapshotId}`)
      .expect(200);
    expect(oldSnapshot.body.data.version).toBe(1);
    expect(oldSnapshot.body.data.fingerprint).toBe(fingerprint);

    await request(app.getHttpServer())
      .patch(`/admin/importador/drafts/${draftId}/proposals/variant-axis`)
      .send({ noVariantsConfirmed: true, status: 'accepted' })
      .expect(400);
  });
});
