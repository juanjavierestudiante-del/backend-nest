import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { RolUsuario } from '@prisma/client';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { AuthUser } from '../../../common/decorators/current-user.decorator.js';
import { ImportadorDraftStore } from '../drafts/importador-draft.store.js';
import { ImagePreparationStore } from '../images/image-preparation.store.js';
import { ImagePreparationSelectionError } from '../images/image-preparation.errors.js';
import { DefinitiveSelectionService, type DefinitiveSelectionApprovalProvider } from '../images/definitive-selection.service.js';
import type { AddImageCandidateInput } from '../images/image-preparation.types.js';
import type { CatalogContextService, CatalogSnapshot } from '../proposals/catalog-context.service.js';
import type { StructuredProposal } from '../importador.types.js';
import { ImportadorProposalService } from '../proposals/importador-proposal.service.js';
import { ProposalMergeService } from '../proposals/proposal-merge.service.js';
import { ProposalStateValidatorService } from '../proposals/proposal-state-validator.service.js';
import { ProposalValidatorService } from '../proposals/proposal-validator.service.js';
import { FichaApprovalService } from './ficha-approval.service.js';
import { FichaDefinitiveSelectionApprovalProvider } from './ficha-definitive-selection-approval.provider.js';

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

let cachedCatalogOverride: CatalogSnapshot | null = null;
let freshCatalogOverride: CatalogSnapshot | null = null;

const catalogStub = {
  getSnapshot: async () => cachedCatalogOverride ?? snapshot,
  getFreshSnapshot: async () => freshCatalogOverride ?? snapshot,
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
      (category) =>
        category.active &&
        category.leaf &&
        ((slug && category.slug === slug) || (name && category.name === name)),
    ) ?? null,
} as unknown as CatalogContextService;

const admin: AuthUser = {
  sub: 7,
  email: 'admin@example.test',
  role: RolUsuario.ADMIN,
};

function completeProposal(): StructuredProposal {
  const now = '2026-01-01T00:00:00.000Z';
  return {
    schemaVersion: '1.0',
    generatedAt: now,
    sourceMessageId: 'msg_1',
    product: {
      name: 'Globo látex rojo',
      shortDescription: 'Globo rojo 30 cm',
      editedName: null,
      editedShortDescription: null,
      brand: null,
      editedBrand: null,
      description: 'Globo de látex para decoración.',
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
        reason: 'Categoría hoja.',
        dependency: null,
      },
      reason: 'Visible en la foto.',
      status: 'accepted',
      mergeStatus: 'unchanged',
      pendingSuggestion: null,
    },
    variantAxis: {
      attributeName: 'Color',
      attributeExists: true,
      catalogAttributeId: 1,
      noVariantsConfirmed: false,
      source: 'agent_inference',
      confidence: 'high',
      reason: 'Diferencia por color.',
      status: 'accepted',
      mergeStatus: 'unchanged',
      pendingSuggestion: null,
    },
    attributes: [
      {
        id: 'attr_1',
        name: 'Color',
        value: 'Rojo',
        type: 'TEXTO',
        status: 'accepted',
        confidence: 'high',
        source: 'image_analysis',
        reason: 'Visible.',
        existing: true,
        attributeExists: true,
        valueExists: true,
        attributeActive: true,
        valueActive: true,
        catalogAttributeId: 1,
        catalogValueId: 11,
        catalogAttributeName: 'Color',
        typeMismatch: false,
        editedName: null,
        editedValue: null,
        pendingSuggestion: null,
        mergeStatus: 'unchanged',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'attr_tamano',
        name: 'Tamaño',
        value: '30 cm',
        type: 'TEXTO',
        status: 'proposed',
        confidence: 'low',
        source: 'agent_inference',
        reason: 'Estimado por proporción.',
        existing: false,
        attributeExists: false,
        valueExists: false,
        attributeActive: false,
        valueActive: false,
        catalogAttributeId: null,
        catalogValueId: null,
        catalogAttributeName: null,
        typeMismatch: false,
        editedName: null,
        editedValue: null,
        pendingSuggestion: null,
        mergeStatus: 'new',
        createdAt: now,
        updatedAt: now,
      },
    ],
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
        source: 'image_analysis',
        confidence: 'high',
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
        reason: 'Venta por unidad.',
        status: 'accepted',
        mergeStatus: 'unchanged',
        complete: true,
        missing: [],
        order: 1,
        principal: true,
        source: 'agent_inference',
        confidence: 'medium',
        pendingSuggestion: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    unknowns: [],
    validation: {
      valid: true,
      errors: [],
      warnings: [],
      checkedAt: now,
    },
  };
}

function candidateInput(): AddImageCandidateInput {
  return {
    provider: 'fixture',
    external: {
      provider: 'fixture',
      providerResultId: 'r1',
      sourcePageUrl: 'https://fixture.invalid/p',
      originalImageUrl: 'https://fixture.invalid/i.jpg',
    },
    title: 'Globo',
    author: null,
    thumbnail: null,
    previewStatus: 'not_downloaded',
    match: { quality: 'exact', score: 0.9, labels: [] },
    license: {
      status: 'unknown',
      name: null,
      url: null,
      attribution: null,
      verification: 'not_verified',
    },
    origins: [
      {
        provider: 'fixture',
        providerResultId: 'r1',
        sourcePageUrl: 'https://fixture.invalid/p',
        originalImageUrl: 'https://fixture.invalid/i.jpg',
        previewImageUrl: null,
        modality: 'text',
        match: { quality: 'exact', score: 0.9, labels: [] },
        license: {
          status: 'unknown',
          name: null,
          url: null,
          attribution: null,
          verification: 'not_verified',
        },
      },
    ],
  };
}

describe('FichaApprovalService', () => {
  let root: string;
  let imagesRoot: string;
  let drafts: ImportadorDraftStore;
  let images: ImagePreparationStore;
  let approval: FichaApprovalService;
  let provider: FichaDefinitiveSelectionApprovalProvider;

  beforeEach(async () => {
    cachedCatalogOverride = null;
    freshCatalogOverride = null;
    root = await mkdtemp(path.join(os.tmpdir(), 'importador-approval-'));
    imagesRoot = await mkdtemp(path.join(os.tmpdir(), 'importador-approval-images-'));
    drafts = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await drafts.onModuleInit();
    images = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: imagesRoot }),
    );
    approval = new FichaApprovalService(drafts, catalogStub);
    provider = new FichaDefinitiveSelectionApprovalProvider(drafts, approval, images);
  });

  afterEach(async () => {
    await drafts?.onModuleDestroy().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
    await rm(imagesRoot, { recursive: true, force: true });
  });

  async function seed(proposal: StructuredProposal = completeProposal()) {
    const draft = await drafts.create('Globo', 'Inicio');
    const seeded = await drafts.mutate(draft.id, (current) => {
      current.structuredProposal = proposal;
    });
    return seeded;
  }

  async function seedDefinitive(imageStore: ImagePreparationStore, draftId: string, fp: string) {
    const preparation = await imageStore.createPreparation({
      target: { kind: 'draft', draftId },
      fichaFingerprint: fp,
    });
    const search = await imageStore.recordSearch(
      preparation.id,
      {
        purpose: 'definitive',
        mode: 'text',
        text: 'globo',
        textMatch: 'all_terms',
        referenceId: null,
        target: { kind: 'gallery', variantId: null },
        provider: 'fixture',
        executionMode: 'text_only',
        fichaFingerprint: fp,
      },
      { expectedRevision: 0 },
    );
    const candidates = await imageStore.recordCandidates(
      preparation.id,
      search.result.id,
      [candidateInput()],
      { expectedRevision: 1 },
    );
    return {
      preparationId: preparation.id,
      candidateId: candidates.result.addedIds[0],
    };
  }

  it('evalúa completitud, calidad, aprobación y preparación como estados independientes', async () => {
    const draft = await seed();
    const state = await approval.assessDraft(draft);

    expect(state.completeness.status).toBe('complete');
    expect(state.completeness.blockers).toEqual([]);
    expect(state.quality.counts.inferred).toBeGreaterThan(0);
    expect(state.quality.hasInferred).toBe(true);
    expect(state.approval.status).toBe('not_approved');
    expect(state.approval.canApprove).toBe(true);
    expect(state.preparation.status).toBe('ready_for_approval');
  });

  it('bloquea con explicaciones exactas cuando faltan críticos', async () => {
    const proposal = completeProposal();
    proposal.product.status = 'proposed';
    proposal.variantAxis.status = 'proposed';
    proposal.variants[0].status = 'proposed';
    proposal.presentations[0].minimum = 3;
    proposal.presentations[0].step = 2;
    const draft = await seed(proposal);
    const state = await approval.assessDraft(draft);

    expect(state.completeness.status).toBe('incomplete');
    expect(state.completeness.critical.productName).toBe(false);
    expect(state.completeness.critical.variantAxis).toBe(false);
    expect(state.completeness.critical.variants).toBe(false);
    expect(state.completeness.critical.presentations).toBe(false);
    expect(state.completeness.blockers).toEqual(
      expect.arrayContaining([
        'El nombre del producto debe ser confirmado por el usuario.',
        'El eje de variantes debe ser confirmado por el usuario.',
        'La variante "Rojo" debe ser confirmada por el usuario.',
        expect.stringContaining('mínimo múltiplo del salto'),
      ]),
    );
    expect(state.approval.canApprove).toBe(false);
    expect(state.preparation.status).toBe('draft');
    await expect(approval.approve(draft.id, admin)).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('rechaza aprobación de un usuario no ADMIN', async () => {
    const draft = await seed();
    await expect(
      approval.approve(draft.id, {
        sub: 9,
        email: 'empleado@example.test',
        role: RolUsuario.EMPLEADO,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect((await drafts.get(draft.id)).approvedSnapshots).toHaveLength(0);
  });

  it('solo aprueba cuando el backend confirma críticos y el fingerprint esperado coincide', async () => {
    const draft = await seed();
    const state = await approval.assessDraft(draft);
    await expect(
      approval.approve(draft.id, admin, {
        expectedFingerprint: `sha256:${'0'.repeat(64)}`,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect((await drafts.get(draft.id)).approvedSnapshots).toHaveLength(0);

    const approved = await approval.approve(draft.id, admin, {
      expectedFingerprint: state.approval.currentFingerprint,
    });
    expect(approved.fichaState.approval.status).toBe('approved');
    expect(approved.fichaState.preparation.status).toBe('approved');
    expect(approved.approvedSnapshots).toHaveLength(1);
    const snapshot = approved.approvedSnapshots[0];
    expect(snapshot.version).toBe(1);
    expect(snapshot.preparationId).toBe(draft.id);
    expect(snapshot.fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(snapshot.fingerprint).toBe(state.approval.currentFingerprint);
    expect(snapshot.approvedBy).toEqual({ idUsuario: admin.sub, email: admin.email });
    expect(snapshot.status).toBe('approved');
    expect(approval.verifySnapshotIntegrity(snapshot)).toBe(true);
    expect(approved.decisionHistory.some((entry) => entry.action === 'ficha_approved')).toBe(
      true,
    );

    const reloaded = await draftReload(draft.id);
    expect(reloaded.fichaApproval.status).toBe('approved');
    expect(await approval.listSnapshots(draft.id)).toHaveLength(1);
    expect((await approval.getSnapshot(draft.id, snapshot.id)).id).toBe(snapshot.id);
  });

  async function draftReload(id: string) {
    return drafts.get(id);
  }

  it('no duplica snapshot si la ficha aprobada no cambió y conserva cambios irrelevantes', async () => {
    const draft = await seed();
    const approved = await approval.approve(draft.id, admin);
    const fingerprint = approved.fichaState.approval.currentFingerprint;

    const repeated = await approval.approve(draft.id, admin);
    expect(repeated.approvedSnapshots).toHaveLength(1);
    expect(repeated.fichaState.approval.currentFingerprint).toBe(fingerprint);

    const unchanged = await drafts.mutate(draft.id, (current) => {
      current.structuredProposal!.product.reason = 'Motivo distinto no comercial';
      current.structuredProposal!.product.mergeStatus = 'updated';
      current.structuredProposal!.validation.checkedAt = '2030-01-01T00:00:00.000Z';
      current.structuredProposal!.unknowns.push({
        id: 'unk_1',
        field: 'stock',
        reason: 'Dato no inventado',
        status: 'unknown',
        relatedFields: [],
      });
      approval.syncApprovalAfterChange(current);
    });
    expect(unchanged.fichaApproval.status).toBe('approved');
    const state = await approval.assessDraft(unchanged);
    expect(state.approval.status).toBe('approved');
    expect(state.approval.currentFingerprint).toBe(fingerprint);
  });

  it('invalida a outdated al cambiar un dato relevante y versiona sin borrar snapshots', async () => {
    const draft = await seed();
    const first = await approval.approve(draft.id, admin);
    const oldSnapshot = first.approvedSnapshots[0];

    const edited = await drafts.mutate(draft.id, (current) => {
      current.structuredProposal!.product.editedName = 'Globo látex rojo premium';
      current.structuredProposal!.product.status = 'edited';
      approval.syncApprovalAfterChange(current);
    });
    expect(edited.fichaApproval.status).toBe('outdated');
    const outdatedState = await approval.assessDraft(edited);
    expect(outdatedState.approval.status).toBe('outdated');
    expect(outdatedState.preparation.status).toBe('outdated');
    expect(outdatedState.approval.currentFingerprint).not.toBe(oldSnapshot.fingerprint);
    expect(outdatedState.approval.approvedFingerprint).toBe(oldSnapshot.fingerprint);

    await expect(
      approval.approve(draft.id, admin, { expectedFingerprint: oldSnapshot.fingerprint }),
    ).rejects.toBeInstanceOf(ConflictException);

    const second = await approval.approve(draft.id, admin, {
      expectedFingerprint: outdatedState.approval.currentFingerprint,
      expectedRevision: edited.revision,
    });
    expect(second.fichaState.approval.status).toBe('approved');
    expect(second.approvedSnapshots).toHaveLength(2);
    expect(second.approvedSnapshots[0]).toEqual(oldSnapshot);
    expect(second.approvedSnapshots[1].version).toBe(2);
    expect(second.approvedSnapshots[1].fingerprint).toBe(
      outdatedState.approval.currentFingerprint,
    );
    expect(second.decisionHistory.filter((entry) => entry.action === 'ficha_approved')).toHaveLength(
      2,
    );
  });

  it('rechaza revisión esperada desactualizada para evitar pisar cambios concurrentes', async () => {
    const draft = await seed();
    const stale = draft.revision;
    await drafts.mutate(draft.id, (current) => {
      current.name = 'Cambio concurrente';
    });
    await expect(
      approval.approve(draft.id, admin, { expectedRevision: stale }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect((await drafts.get(draft.id)).approvedSnapshots).toHaveLength(0);
  });

  it('expone el contexto persistido al proveedor y lo bloquea cuando la aprobación queda obsoleta', async () => {
    const draft = await seed();
    const approved = await approval.approve(draft.id, admin);
    const fingerprint = approved.fichaState.approval.currentFingerprint!;

    const prep = await images.createPreparation({
      target: { kind: 'draft', draftId: draft.id },
      fichaFingerprint: fingerprint,
    });

    const context = await provider.getApprovalContext(prep.id);
    expect(context).toEqual({
      approval: {
        status: 'approved',
        approvedFingerprint: fingerprint,
        approvedAt: approved.fichaApproval.approvedAt,
      },
      currentFichaFingerprint: fingerprint,
    });
    expect((await provider.getApprovalContext(draft.id))?.approval.status).toBe('approved');

    const edited = await drafts.mutate(draft.id, (current) => {
      current.structuredProposal!.product.editedDescription = 'Descripción nueva';
      current.structuredProposal!.product.status = 'edited';
      approval.syncApprovalAfterChange(current);
    });
    const outdatedContext = await approval.getDefinitiveSelectionApprovalContext(edited.id);
    expect(outdatedContext?.approval.status).toBe('outdated');
    expect(outdatedContext?.approval.approvedFingerprint).toBe(fingerprint);
    expect(outdatedContext?.currentFichaFingerprint).not.toBe(fingerprint);

    const other = await images.createPreparation({
      target: { kind: 'product', idProducto: 99 },
      fichaFingerprint: fingerprint,
    });
    expect(await provider.getApprovalContext(other.id)).toBeNull();
    expect(await provider.getApprovalContext('imp_00000000-0000-0000-0000-000000000000')).toBeNull();
  });

  it('invalida la aprobación si una categoría deja de ser hoja/activa o cambia la dependencia de catálogo', async () => {
    const draft = await seed();
    await approval.approve(draft.id, admin);
    const prep = await images.createPreparation({
      target: { kind: 'draft', draftId: draft.id },
      fichaFingerprint: (await approval.assessDraft(await drafts.get(draft.id))).approval
        .currentFingerprint,
    });
    const category = snapshot.categories[0];
    const previousActive = category.active;
    const previousLeaf = category.leaf;
    try {
      category.active = false;
      let state = await approval.assessDraft(await drafts.get(draft.id));
      expect(state.completeness.status).toBe('incomplete');
      expect(state.approval.status).toBe('outdated');
      expect(state.preparation.status).toBe('outdated');
      let context = await provider.getApprovalContext(prep.id);
      expect(context?.approval.status).toBe('outdated');

      category.active = true;
      category.leaf = false;
      state = await approval.assessDraft(await drafts.get(draft.id));
      expect(state.completeness.status).toBe('incomplete');
      expect(state.approval.status).toBe('outdated');
      context = await provider.getApprovalContext(prep.id);
      expect(context?.approval.status).toBe('outdated');
    } finally {
      category.active = previousActive;
      category.leaf = previousLeaf;
    }

    // Dependencia de Material que aparece después de aprobar: stored dependency era null.
    const materialAttribute = {
      id: 9,
      name: 'Material',
      type: 'TEXTO' as const,
      unit: null,
      visualType: 'text',
      active: true,
      values: [{ id: 91, value: 'Látex', active: true }],
    };
    snapshot.attributes.push(materialAttribute);
    try {
      const state = await approval.assessDraft(await drafts.get(draft.id));
      expect(state.completeness.status).toBe('incomplete');
      expect(state.completeness.blockers.join(' ')).toContain('Material = Látex');
      expect(state.approval.status).toBe('outdated');
      const context = await provider.getApprovalContext(prep.id);
      expect(context?.approval.status).toBe('outdated');
    } finally {
      snapshot.attributes.pop();
    }
  });

  it('invalida la aprobación si el eje de variantes queda inactivo en el catálogo', async () => {
    const draft = await seed();
    await approval.approve(draft.id, admin);
    const color = snapshot.attributes[0];
    const previous = color.active;
    try {
      color.active = false;
      const state = await approval.assessDraft(await drafts.get(draft.id));
      expect(state.completeness.status).toBe('incomplete');
      expect(state.completeness.blockers.join(' ')).toContain('inactivo');
      expect(state.approval.status).toBe('outdated');
      expect(state.preparation.status).toBe('outdated');
    } finally {
      color.active = previous;
    }
  });

  it('rechaza selección definitiva con aprobación antigua si una edición se intercala antes de persistir', async () => {
    const draft = await seed();
    const approved = await approval.approve(draft.id, admin);
    const fp = approved.fichaState.approval.currentFingerprint!;
    const { preparationId, candidateId } = await seedDefinitive(images, draft.id, fp);
    let release!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let staleContext = null as Awaited<
      ReturnType<FichaDefinitiveSelectionApprovalProvider['getApprovalContext']>
    >;
    const wrapper: DefinitiveSelectionApprovalProvider = {
      withLockedApprovalContext: async (id, task) => {
        staleContext = await provider.getApprovalContext(id);
        markStarted();
        await gate;
        return provider.withLockedApprovalContext(id, task);
      },
    };
    const service = new DefinitiveSelectionService(images, wrapper);
    const attempt = service.createSelection(
      preparationId,
      {
        candidateId,
        target: { kind: 'gallery', variantId: null },
        order: 1,
        isPrimary: true,
      },
      { expectedRevision: 2 },
    );
    await started;
    expect(staleContext?.approval.status).toBe('approved');
    await drafts.mutate(draft.id, (current) => {
      current.structuredProposal!.product.editedDescription = 'Edición concurrente';
      current.structuredProposal!.product.status = 'edited';
      approval.syncApprovalAfterChange(current);
    });
    release();
    await expect(attempt).rejects.toBeInstanceOf(ImagePreparationSelectionError);
    expect((await images.getPreparation(preparationId)).selections).toHaveLength(0);
  });

  it('mantiene el lock del draft durante toda la persistencia de la selección (sin ventana TOCTOU)', async () => {
    const draft = await seed();
    const approved = await approval.approve(draft.id, admin);
    const fp = approved.fichaState.approval.currentFingerprint!;
    const holdingStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: imagesRoot }),
    );
    const { preparationId, candidateId } = await seedDefinitive(holdingStore, draft.id, fp);
    const holdingProvider = new FichaDefinitiveSelectionApprovalProvider(
      drafts,
      approval,
      holdingStore,
    );
    const originalCreate = holdingStore.createSelectionWithApproval.bind(holdingStore);
    let release!: () => void;
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    holdingStore.createSelectionWithApproval = async (
      ...args: Parameters<ImagePreparationStore['createSelectionWithApproval']>
    ) => {
      markStarted();
      await gate;
      return originalCreate(...args);
    };
    const service = new DefinitiveSelectionService(holdingStore, holdingProvider);
    const selection = service.createSelection(
      preparationId,
      {
        candidateId,
        target: { kind: 'gallery', variantId: null },
        order: 1,
        isPrimary: true,
      },
      { expectedRevision: 2 },
    );
    await started;
    let editApplied = false;
    const edit = drafts.mutate(draft.id, (current) => {
      editApplied = true;
      current.structuredProposal!.product.editedDescription = 'Edición posterior';
      current.structuredProposal!.product.status = 'edited';
      approval.syncApprovalAfterChange(current);
    });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(editApplied).toBe(false);
    release();
    const result = await selection;
    expect(result.result.status).toBe('active');
    await edit;
    expect(editApplied).toBe(true);
    expect((await drafts.get(draft.id)).fichaApproval.status).toBe('outdated');
  });

  it('verifica integridad de snapshots y permite nueva aprobación sin borrar evidencia corrupta', async () => {
    const draft = await seed();
    const approved = await approval.approve(draft.id, admin);
    const originalSnapshot = approved.approvedSnapshots[0];
    await drafts.mutate(draft.id, (current) => {
      current.approvedSnapshots[0].ficha.product.name = 'Ficha manipulada';
    });
    const tampered = (await drafts.get(draft.id)).approvedSnapshots[0];
    expect(approval.verifySnapshotIntegrity(tampered)).toBe(false);
    expect(approval.verifySnapshotIntegrity(originalSnapshot)).toBe(true);
    await expect(approval.listSnapshots(draft.id)).rejects.toBeInstanceOf(ConflictException);
    await expect(
      approval.getSnapshot(draft.id, originalSnapshot.id),
    ).rejects.toBeInstanceOf(ConflictException);
    const state = await approval.assessDraft(await drafts.get(draft.id));
    expect(state.approval.status).toBe('outdated');
    const context = await approval.getDefinitiveSelectionApprovalContext(draft.id);
    expect(context?.approval.status).toBe('outdated');
    const renewed = await approval.approve(draft.id, admin);
    expect(renewed.fichaState.approval.status).toBe('approved');
    // La respuesta inmediata usa la misma vista coherente que getDraftView():
    // no presenta el snapshot corrupto como válido, pero no lo borra del disco.
    expect(renewed.approvedSnapshots).toHaveLength(1);
    expect(approval.verifySnapshotIntegrity(renewed.approvedSnapshots[0])).toBe(true);
    expect(renewed.approvedSnapshots[0].version).toBe(2);
    const persisted = (await drafts.get(draft.id)).approvedSnapshots;
    expect(persisted).toHaveLength(2);
    expect(persisted[0].ficha.product.name).toBe('Ficha manipulada');
    expect(approval.verifySnapshotIntegrity(persisted[0])).toBe(false);
    expect(approval.verifySnapshotIntegrity(persisted[1])).toBe(true);
    await expect(
      approval.listSnapshots(draft.id),
    ).rejects.toBeInstanceOf(ConflictException);
    const validNew = await approval.getSnapshot(
      draft.id,
      renewed.approvedSnapshots[0].id,
    );
    expect(validNew.version).toBe(2);

    // Corrupción estructural: no debe producir TypeError/500 sin control.
    await drafts.mutate(draft.id, (current) => {
      current.approvedSnapshots.push({
        id: 'snap_structural_corrupt',
        preparationId: draft.id,
        version: 99,
      } as never);
      current.fichaApproval = {
        status: 'approved',
        currentSnapshotId: 'snap_structural_corrupt',
        approvedFingerprint: originalSnapshot.fingerprint,
        approvedAt: originalSnapshot.createdAt,
        approvedBy: originalSnapshot.approvedBy,
      };
    });
    const corruptedDraft = await drafts.get(draft.id);
    expect(approval.verifySnapshotIntegrity(corruptedDraft.approvedSnapshots[2])).toBe(false);
    const corruptedState = await approval.assessDraft(corruptedDraft);
    expect(corruptedState.approval.status).toBe('outdated');
    const safeView = await approval.getDraftView(corruptedDraft);
    expect(
      safeView.approvedSnapshots.some((item) => item.id === 'snap_structural_corrupt'),
    ).toBe(false);
    expect(
      safeView.approvedSnapshots.some((item) => item.ficha.product.name === 'Ficha manipulada'),
    ).toBe(false);
    await expect(
      approval.getSnapshot(draft.id, 'snap_structural_corrupt'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('permite completar manualmente categoría y presentación faltantes hasta aprobar la ficha', async () => {
    const validator = new ProposalValidatorService(catalogStub);
    const raw = {
      version: '1.0',
      product: {
        name: 'Globo manual',
        shortDescription: null,
        category: null,
        reason: 'Propuesta sin categoría.',
      },
      variantAxis: { attributeName: 'Color', reason: 'Color.' },
      attributes: [],
      variants: [
        {
          name: 'Rojo',
          status: 'proposed',
          differentiators: [{ attribute: 'Color', value: 'Rojo' }],
          reason: 'Visible.',
        },
      ],
      presentations: [],
      unknowns: [],
    };
    const validation = validator.validateWithSnapshot(raw, snapshot);
    expect(validation.ok).toBe(true);
    const draft = await seed(validation.proposal!);
    const proposals = new ImportadorProposalService(
      drafts,
      catalogStub,
      validator,
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
      approval,
    );
    await expect(approval.approve(draft.id, admin)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      proposals.updateCategory(draft.id, { idCategoria: 9999 }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const category = snapshot.categories[0];
    const savedActive = category.active;
    const savedLeaf = category.leaf;
    try {
      category.active = false;
      await expect(
        proposals.updateCategory(draft.id, { idCategoria: 22 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      category.active = true;
      category.leaf = false;
      await expect(
        proposals.updateCategory(draft.id, { idCategoria: 22 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    } finally {
      category.active = savedActive;
      category.leaf = savedLeaf;
    }
    snapshot.attributes.push({
      id: 9,
      name: 'Material',
      type: 'TEXTO',
      unit: null,
      visualType: 'text',
      active: true,
      values: [{ id: 91, value: 'Látex', active: true }],
    });
    try {
      await expect(
        proposals.updateCategory(draft.id, { idCategoria: 22 }),
      ).rejects.toBeInstanceOf(BadRequestException);
    } finally {
      snapshot.attributes.pop();
    }
    const categorized = await proposals.updateCategory(draft.id, { idCategoria: 22 });
    expect(categorized.structuredProposal?.product.category.name).toBe('Látex Estándar');
    expect(categorized.structuredProposal?.product.category.status).toBe('edited');
    expect(categorized.structuredProposal?.product.category.source).toBe('user_input');
    expect(
      categorized.decisionHistory?.some((entry) => entry.action === 'category_updated'),
    ).toBe(true);
    await expect(
      proposals.createPresentation(draft.id, {
        name: 'Inválida',
        unitsReference: 1,
        minimum: 3,
        step: 2,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    const withPresentation = await proposals.createPresentation(draft.id, {
      name: 'Unidad',
      unitsReference: 1,
      minimum: 1,
      step: 1,
      principal: true,
    });
    const presentation = withPresentation.structuredProposal?.presentations[0];
    expect(presentation?.name).toBe('Unidad');
    expect(presentation?.source).toBe('user_input');
    expect(presentation?.principal).toBe(true);
    expect(
      withPresentation.decisionHistory?.some((entry) => entry.action === 'presentation_created'),
    ).toBe(true);
    const current = await drafts.get(draft.id);
    const variantId = current.structuredProposal!.variants[0].id;
    await proposals.updateProduct(draft.id, { status: 'accepted' });
    await proposals.updateVariantAxis(draft.id, { status: 'accepted' });
    await proposals.updateVariant(draft.id, variantId, { status: 'accepted' });
    const ready = await approval.assessDraft(await drafts.get(draft.id));
    expect(ready.completeness.status).toBe('complete');
    const approved = await approval.approve(draft.id, admin);
    expect(approved.fichaState.approval.status).toBe('approved');
  });

  it('rechaza la aprobación con catálogo fresco incompatible aunque la caché ordinaria esté activa', async () => {
    cachedCatalogOverride = structuredClone(snapshot);
    freshCatalogOverride = structuredClone(snapshot);
    const draft = await seed();
    const fresh = freshCatalogOverride!;
    fresh.categories[0].active = false;

    const ordinary = await approval.assessDraft(await drafts.get(draft.id));
    expect(ordinary.completeness.status).toBe('complete');
    expect(ordinary.approval.status).toBe('not_approved');
    await expect(approval.approve(draft.id, admin)).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect((await drafts.get(draft.id)).approvedSnapshots).toHaveLength(0);

    fresh.categories[0].active = true;
    const approved = await approval.approve(draft.id, admin);
    expect(approved.fichaState.approval.status).toBe('approved');
  });

  it('rechaza la aprobación si el atributo del eje está inactivo solo en el catálogo fresco', async () => {
    cachedCatalogOverride = structuredClone(snapshot);
    freshCatalogOverride = structuredClone(snapshot);
    const draft = await seed();
    freshCatalogOverride!.attributes[0].active = false;
    const cached = await approval.assessDraft(await drafts.get(draft.id));
    expect(cached.completeness.status).toBe('complete');
    await expect(approval.approve(draft.id, admin)).rejects.toThrow(/inactivo/i);
    expect((await drafts.get(draft.id)).approvedSnapshots).toHaveLength(0);
  });

  it('bloquea aprobación y selección definitiva cuando el catálogo fresco cambia tras aprobar', async () => {
    cachedCatalogOverride = structuredClone(snapshot);
    freshCatalogOverride = structuredClone(snapshot);
    const draft = await seed();
    const approved = await approval.approve(draft.id, admin);
    const fp = approved.fichaState.approval.currentFingerprint!;
    const { preparationId, candidateId } = await seedDefinitive(images, draft.id, fp);
    freshCatalogOverride!.categories[0].active = false;

    // La lectura ordinaria cacheada sigue viendo el snapshot anterior.
    const cachedState = await approval.assessDraft(await drafts.get(draft.id));
    expect(cachedState.completeness.status).toBe('complete');
    expect(cachedState.approval.status).toBe('approved');

    const freshContext = await approval.getDefinitiveSelectionApprovalContext(draft.id);
    expect(freshContext?.approval.status).toBe('outdated');
    const context = await provider.getApprovalContext(preparationId);
    expect(context?.approval.status).toBe('outdated');
    const selection = new DefinitiveSelectionService(images, provider);
    await expect(
      selection.createSelection(
        preparationId,
        {
          candidateId,
          target: { kind: 'gallery', variantId: null },
          order: 1,
          isPrimary: true,
        },
        { expectedRevision: 2 },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationSelectionError);
    expect((await images.getPreparation(preparationId)).selections).toHaveLength(0);
    await expect(approval.approve(draft.id, admin)).rejects.toThrow(/categoría/i);
  });

  it('rechaza con error controlado si la lectura fresca de catálogo falla', async () => {
    cachedCatalogOverride = structuredClone(snapshot);
    freshCatalogOverride = structuredClone(snapshot);
    const draft = await seed();
    const original = catalogStub.getFreshSnapshot;
    (catalogStub as unknown as { getFreshSnapshot: () => Promise<CatalogSnapshot> }).getFreshSnapshot =
      async () => {
        throw new Error('catálogo no disponible');
      };
    try {
      await expect(approval.approve(draft.id, admin)).rejects.toThrow(
        /catálogo no disponible/,
      );
      expect((await drafts.get(draft.id)).approvedSnapshots).toHaveLength(0);
    } finally {
      (catalogStub as unknown as { getFreshSnapshot: typeof original }).getFreshSnapshot =
        original;
    }
  });

  it('permite agregar Material manual del catálogo, completar dependencia y aprobar sin duplicados', async () => {
    const materialAttribute = {
      id: 9,
      name: 'Material',
      type: 'TEXTO' as const,
      unit: null,
      visualType: 'text',
      active: true,
      values: [
        { id: 91, value: 'Látex', active: true },
        { id: 92, value: 'Plástico', active: true },
        { id: 93, value: 'Inactivo', active: false },
      ],
    };
    snapshot.attributes.push(materialAttribute);
    try {
      const validator = new ProposalValidatorService(catalogStub);
      const raw = {
        version: '1.0',
        product: {
          name: 'Globo manual',
          shortDescription: null,
          category: null,
          reason: 'Sin categoría.',
        },
        variantAxis: { attributeName: 'Color', reason: 'Color.' },
        attributes: [],
        variants: [
          {
            name: 'Rojo',
            status: 'proposed',
            differentiators: [{ attribute: 'Color', value: 'Rojo' }],
            reason: 'Visible.',
          },
        ],
        presentations: [],
        unknowns: [],
      };
      const validation = validator.validateWithSnapshot(raw, snapshot);
      expect(validation.ok).toBe(true);
      const draft = await seed(validation.proposal!);
      const proposals = new ImportadorProposalService(
        drafts,
        catalogStub,
        validator,
        new ProposalMergeService(),
        new ProposalStateValidatorService(catalogStub),
        approval,
      );

      const options = await proposals.listAttributeOptions();
      const materialOption = options.find((item) => item.name === 'Material');
      expect(materialOption?.values.map((value) => value.value)).toEqual(['Látex', 'Plástico']);

      // La categoría dependiente exige Material confirmado del catálogo.
      await expect(
        proposals.updateCategory(draft.id, { idCategoria: 22 }),
      ).rejects.toBeInstanceOf(BadRequestException);

      await expect(
        proposals.createAttribute(draft.id, { idAtributo: 999, idValor: 91 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        proposals.createAttribute(draft.id, { idAtributo: 9, idValor: 999 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        proposals.createAttribute(draft.id, { idAtributo: 9, idValor: 93 }),
      ).rejects.toThrow(/inactivo/i);
      materialAttribute.active = false;
      await expect(
        proposals.createAttribute(draft.id, { idAtributo: 9, idValor: 91 }),
      ).rejects.toThrow(/inactivo/i);
      materialAttribute.active = true;

      const withAttribute = await proposals.createAttribute(draft.id, {
        idAtributo: 9,
        idValor: 91,
        reason: 'Confirmado en bodega.',
      });
      const attribute = withAttribute.structuredProposal?.attributes[0];
      expect(attribute?.name).toBe('Material');
      expect(attribute?.value).toBe('Látex');
      expect(attribute?.type).toBe('TEXTO');
      expect(attribute?.status).toBe('edited');
      expect(attribute?.source).toBe('user_input');
      expect(attribute?.catalogAttributeId).toBe(9);
      expect(attribute?.catalogValueId).toBe(91);
      expect(attribute?.attributeExists).toBe(true);
      expect(attribute?.valueExists).toBe(true);
      expect(
        withAttribute.decisionHistory?.some((entry) => entry.action === 'attribute_created'),
      ).toBe(true);
      expect(
        withAttribute.structuredProposal?.product.category.dependency,
      ).toBeNull();

      await expect(
        proposals.createAttribute(draft.id, { idAtributo: 9, idValor: 92 }),
      ).rejects.toThrow(/ya existe/i);

      const categorized = await proposals.updateCategory(draft.id, { idCategoria: 22 });
      expect(categorized.structuredProposal?.product.category.status).toBe('edited');
      expect(categorized.structuredProposal?.product.category.dependency?.satisfied).toBe(
        true,
      );

      // Regeneración posterior no sobrescribe el atributo editado.
      const regenerated = await proposals.ingest(
        await drafts.get(draft.id),
        `\`\`\`json\n${JSON.stringify({
          ...raw,
          product: {
            name: 'Globo manual',
            shortDescription: null,
            category: { name: 'Látex Estándar', slug: 'latex-estandar', reason: 'IA.' },
            reason: 'IA.',
          },
          attributes: [
            {
              name: 'Material',
              value: 'Plástico',
              type: 'TEXTO',
              status: 'proposed',
              confidence: 'medium',
              source: 'agent_inference',
              reason: 'Sugerido.',
            },
          ],
        })}\n\`\`\``,
        'msg_regen',
        'attributes',
      );
      const preserved = regenerated.proposal?.attributes.find(
        (item) => item.catalogAttributeId === 9,
      );
      expect(preserved?.value).toBe('Látex');
      expect(preserved?.status).toBe('edited');
      expect(preserved?.pendingSuggestion?.value).toBe('Plástico');

      const current = await drafts.get(draft.id);
      const variantId = current.structuredProposal!.variants[0].id;
      await proposals.updateProduct(draft.id, { status: 'accepted' });
      await proposals.updateVariantAxis(draft.id, { status: 'accepted' });
      await proposals.updateVariant(draft.id, variantId, { status: 'accepted' });
      await proposals.createPresentation(draft.id, {
        name: 'Unidad',
        unitsReference: 1,
        minimum: 1,
        step: 1,
        principal: true,
      });
      const presentationState = await approval.assessDraft(await drafts.get(draft.id));
      expect(presentationState.completeness.status).toBe('complete');
      const approved = await approval.approve(draft.id, admin);
      expect(approved.fichaState.approval.status).toBe('approved');
    } finally {
      snapshot.attributes.pop();
    }
  });

  it('invalida una aprobación existente al agregar un atributo manual y conserva user_input', async () => {
    const materialAttribute = {
      id: 9,
      name: 'Material',
      type: 'TEXTO' as const,
      unit: null,
      visualType: 'text',
      active: true,
      values: [{ id: 91, value: 'Látex', active: true }],
    };
    const validator = new ProposalValidatorService(catalogStub);
    const draft = await seed();
    const approved = await approval.approve(draft.id, admin);
    expect(approved.fichaState.approval.status).toBe('approved');
    snapshot.attributes.push(materialAttribute);
    try {
      const proposals = new ImportadorProposalService(
        drafts,
        catalogStub,
        validator,
        new ProposalMergeService(),
        new ProposalStateValidatorService(catalogStub),
        approval,
      );
      const added = await proposals.createAttribute(draft.id, {
        idAtributo: 9,
        idValor: 91,
      });
      expect(added.fichaApproval?.status).toBe('outdated');
      const addedState = await approval.assessDraft(await drafts.get(draft.id));
      expect(addedState.approval.status).toBe('outdated');
      const manual = added.structuredProposal?.attributes.find(
        (item) => item.catalogAttributeId === 9,
      );
      expect(manual?.source).toBe('user_input');
      expect(manual?.status).toBe('edited');
    } finally {
      snapshot.attributes.pop();
    }
  });
});
