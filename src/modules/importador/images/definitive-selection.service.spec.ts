import { ConfigService } from '@nestjs/config';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DefinitiveSelectionService,
  type DefinitiveSelectionApprovalProvider,
} from './definitive-selection.service.js';
import {
  ImagePreparationIdempotencyConflictError,
  ImagePreparationSelectionError,
  ImagePreparationValidationError,
} from './image-preparation.errors.js';
import { ImagePreparationStore } from './image-preparation.store.js';
import type { DefinitiveSelectionApprovalContext } from './image-preparation.state.js';
import type { AddImageCandidateInput } from './image-preparation.types.js';

const fichaFingerprint = `sha256:${'a'.repeat(64)}`;
const otherFingerprint = `sha256:${'b'.repeat(64)}`;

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

function approvedContext(fingerprint = fichaFingerprint): DefinitiveSelectionApprovalContext {
  return {
    approval: {
      status: 'approved',
      approvedFingerprint: fingerprint,
      approvedAt: '2026-01-01T00:00:00.000Z',
    },
    currentFichaFingerprint: fingerprint,
  };
}

describe('DefinitiveSelectionService', () => {
  let root: string;
  let store: ImagePreparationStore;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'importador-selection-'));
    store = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
    );
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function seed() {
    const preparation = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
      fichaFingerprint,
    });
    const search = await store.recordSearch(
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
        fichaFingerprint,
      },
      { expectedRevision: 0 },
    );
    const candidates = await store.recordCandidates(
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

  function serviceWithContext(
    context: DefinitiveSelectionApprovalContext | null,
  ): DefinitiveSelectionService {
    const provider: DefinitiveSelectionApprovalProvider = {
      withLockedApprovalContext: async (_id, task) => task(context, null),
    };
    return new DefinitiveSelectionService(store, provider);
  }

  it('bloquea selección definitiva sin proveedor confiable de aprobación', async () => {
    const { preparationId, candidateId } = await seed();
    const service = new DefinitiveSelectionService(store);
    await expect(
      service.createSelection(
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
    expect((await store.getPreparation(preparationId)).selections).toHaveLength(0);
  });

  it('rechaza un proveedor legado sin withLockedApprovalContext sin usar aprobación sin lock', async () => {
    const { preparationId, candidateId } = await seed();
    const legacyGet = jest.fn(async () => approvedContext());
    const legacyProvider = {
      getApprovalContext: legacyGet,
    } as unknown as DefinitiveSelectionApprovalProvider;
    const service = new DefinitiveSelectionService(store, legacyProvider);
    await expect(
      service.createSelection(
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
    expect(legacyGet).not.toHaveBeenCalled();
    expect((await store.getPreparation(preparationId)).selections).toHaveLength(0);
  });

  it('crea una selección definitiva solo con proveedor de aprobación vigente', async () => {
    const { preparationId, candidateId } = await seed();
    const service = serviceWithContext(approvedContext());
    const result = await service.createSelection(
      preparationId,
      {
        candidateId,
        target: { kind: 'gallery', variantId: null },
        order: 1,
        isPrimary: true,
      },
      { expectedRevision: 2 },
    );
    expect(result.result.status).toBe('active');
    expect(result.manifest.selections).toHaveLength(1);
  });

  it('rechaza selección sin aprobación o con fingerprint desactualizado', async () => {
    const { preparationId, candidateId } = await seed();
    const input = {
      candidateId,
      target: { kind: 'gallery' as const, variantId: null },
      order: 1,
      isPrimary: true,
    };
    await expect(
      serviceWithContext({
        approval: {
          status: 'not_approved',
          approvedFingerprint: null,
          approvedAt: null,
        },
        currentFichaFingerprint: fichaFingerprint,
      }).createSelection(preparationId, input, { expectedRevision: 2 }),
    ).rejects.toBeInstanceOf(ImagePreparationSelectionError);

    await expect(
      serviceWithContext({
        approval: {
          status: 'approved',
          approvedFingerprint: fichaFingerprint,
          approvedAt: '2026-01-01T00:00:00.000Z',
        },
        currentFichaFingerprint: otherFingerprint,
      }).createSelection(preparationId, input, { expectedRevision: 2 }),
    ).rejects.toBeInstanceOf(ImagePreparationSelectionError);

    await expect(
      serviceWithContext(null).createSelection(preparationId, input, {
        expectedRevision: 2,
      }),
    ).rejects.toBeInstanceOf(ImagePreparationSelectionError);
  });

  it('M2/C: un cambio de fingerprint aprobado con la misma clave no produce replay indistinguible', async () => {
    const { preparationId, candidateId } = await seed();
    const input = {
      candidateId,
      target: { kind: 'gallery' as const, variantId: null },
      order: 1,
      isPrimary: true,
    };
    let context = approvedContext();
    const provider: DefinitiveSelectionApprovalProvider = {
      withLockedApprovalContext: async (_id, task) => task(context, null),
    };
    const service = new DefinitiveSelectionService(store, provider);
    const first = await service.createSelection(
      preparationId,
      input,
      { expectedRevision: 2, idempotencyKey: 'selection-replay-key' },
    );
    expect(first.replayed).toBe(false);

    context = approvedContext(otherFingerprint);
    await expect(
      service.createSelection(
        preparationId,
        input,
        { expectedRevision: 2, idempotencyKey: 'selection-replay-key' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationIdempotencyConflictError);

    context = approvedContext();
    const replay = await service.createSelection(
      preparationId,
      input,
      { expectedRevision: 2, idempotencyKey: 'selection-replay-key' },
    );
    expect(replay.replayed).toBe(true);
  });

  it('rechaza un contexto de aprobación malformado con error controlado', async () => {
    const { preparationId, candidateId } = await seed();
    await expect(
      serviceWithContext({
        approval: {
          status: 'approved',
          approvedFingerprint: 'sha256:truncado',
          approvedAt: null,
        },
        currentFichaFingerprint: fichaFingerprint,
      }).createSelection(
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
  });

  it('el store rechaza crear selección sin contexto y bloquea bypass por mutación genérica', async () => {
    const { preparationId, candidateId } = await seed();
    await expect(
      store.createSelectionWithApproval(
        preparationId,
        {
          candidateId,
          target: { kind: 'gallery', variantId: null },
          order: 1,
          isPrimary: true,
        },
        { expectedRevision: 2 },
        async () => null,
      ),
    ).rejects.toBeInstanceOf(ImagePreparationSelectionError);
    await expect(
      store.mutatePreparation(
        preparationId,
        { expectedRevision: 2 },
        (draft) => {
          draft.selections.push({
            id: 'sel_bypass',
            candidateId,
            searchId: 'search_any',
            target: { kind: 'gallery', variantId: null },
            order: 1,
            isPrimary: true,
            status: 'active',
            original: candidateInput().external,
            license: candidateInput().license,
            storedFile: null,
            fichaFingerprint,
            createdAt: '2026-01-01T00:00:00.000Z',
            removedAt: null,
          });
          return 'bypass';
        },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationSelectionError);
    expect((await store.getPreparation(preparationId)).selections).toHaveLength(0);
    await expect(
      serviceWithContext(approvedContext()).createSelection(
        preparationId,
        {
          candidateId,
          target: { kind: 'gallery', variantId: null },
          order: 0,
          isPrimary: true,
        },
        { expectedRevision: 2 },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationValidationError);
  });
});
