import type {
  ImagePreparationCandidate,
  ImagePreparationManifest,
  ImagePreparationSearch,
} from './image-preparation.types.js';
import {
  INITIAL_FICHA_APPROVAL_STATE,
  INITIAL_FINAL_APPROVAL_STATE,
  INITIAL_IMPORT_STATUS,
  evaluateDefinitiveSelectionGate,
  initialWorkflowState,
  isSearchPotentiallyOutdated,
} from './image-preparation.state.js';

const now = '2026-01-01T00:00:00.000Z';
const fingerprint = `sha256:${'a'.repeat(64)}`;
const otherFingerprint = `sha256:${'b'.repeat(64)}`;

function manifest(): ImagePreparationManifest {
  return {
    schemaVersion: 5,
    id: 'prep_00000000-0000-4000-8000-000000000001',
    target: { kind: 'draft', draftId: 'imp_1' },
    status: 'open',
    revision: 1,
    fichaFingerprint: fingerprint,
    createdAt: now,
    updatedAt: now,
    closedAt: null,
    creationIdempotency: null,
    references: [],
    searches: [],
    candidates: [],
    selections: [],
    operations: [],
  };
}

function search(purpose: ImagePreparationSearch['purpose'], searchFingerprint = fingerprint): ImagePreparationSearch {
  return {
    id: 'search_1',
    purpose,
    mode: 'text',
    recordOrigin: 'current',
    interpretationStatus: 'complete',
    text: 'globo',
    textMatch: 'all_terms',
    referenceId: null,
    visualSimilarity: null,
    combinedStrategy: null,
    target: null,
    provider: 'fixture',
    providers: ['fixture'],
    executionMode: 'text_only',
    fichaFingerprint: searchFingerprint,
    repeatedFromSearchId: null,
    createdAt: now,
  };
}

function candidate(searchId = 'search_1', status: ImagePreparationCandidate['status'] = 'available'): ImagePreparationCandidate {
  return {
    id: 'cand_1',
    searchId,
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
    status,
    discardedAt: status === 'discarded' ? now : null,
    fichaFingerprint: fingerprint,
    createdAt: now,
  };
}

const approved = {
  ...INITIAL_FICHA_APPROVAL_STATE,
  status: 'approved' as const,
  approvedFingerprint: fingerprint,
  approvedAt: now,
};

describe('ImagePreparation state machine', () => {
  it('expone estados iniciales sin marcar aprobación ni importación', () => {
    expect(INITIAL_FICHA_APPROVAL_STATE.status).toBe('not_approved');
    expect(INITIAL_FINAL_APPROVAL_STATE.status).toBe('not_approved');
    expect(INITIAL_IMPORT_STATUS).toBe('not_imported');
    expect(initialWorkflowState()).toEqual({
      fichaApproval: { ...INITIAL_FICHA_APPROVAL_STATE },
      finalApproval: { ...INITIAL_FINAL_APPROVAL_STATE },
      importStatus: 'not_imported',
    });
  });

  it('marca búsquedas como potencialmente desactualizadas cuando cambia el fingerprint', () => {
    expect(isSearchPotentiallyOutdated(search('exploratory'), fingerprint)).toBe(false);
    expect(isSearchPotentiallyOutdated(search('exploratory'), otherFingerprint)).toBe(true);
    expect(isSearchPotentiallyOutdated(search('exploratory'), null)).toBe(true);
  });

  it('rechaza selección definitiva de resultados exploratorios', () => {
    const result = evaluateDefinitiveSelectionGate({
      manifest: manifest(),
      search: search('exploratory'),
      candidate: candidate(),
      currentFichaFingerprint: fingerprint,
      approval: approved,
    });
    expect(result.allowed).toBe(false);
    if (!result.allowed) {
      expect(result.reason).toContain('exploratorios');
    }
  });

  it('exige ficha aprobada vigente y fingerprint coincidente', () => {
    const base = {
      manifest: manifest(),
      search: search('definitive'),
      candidate: candidate(),
      currentFichaFingerprint: fingerprint,
    };
    const notApproved = evaluateDefinitiveSelectionGate({
      ...base,
      approval: { ...INITIAL_FICHA_APPROVAL_STATE },
    });
    expect(notApproved.allowed).toBe(false);

    const outdated = evaluateDefinitiveSelectionGate({
      ...base,
      currentFichaFingerprint: otherFingerprint,
      approval: approved,
    });
    expect(outdated.allowed).toBe(false);

    const searchOtherVersion = evaluateDefinitiveSelectionGate({
      ...base,
      search: search('definitive', otherFingerprint),
      approval: approved,
    });
    expect(searchOtherVersion.allowed).toBe(false);
  });

  it('permite selección definitiva con aprobación vigente y candidato disponible', () => {
    expect(
      evaluateDefinitiveSelectionGate({
        manifest: manifest(),
        search: search('definitive'),
        candidate: candidate(),
        currentFichaFingerprint: fingerprint,
        approval: approved,
      }),
    ).toEqual({ allowed: true });
  });

  it('rechaza inconsistencias entre fingerprint de manifiesto, búsqueda y candidato', () => {
    const wrongManifest = evaluateDefinitiveSelectionGate({
      manifest: { ...manifest(), fichaFingerprint: otherFingerprint },
      search: search('definitive'),
      candidate: candidate(),
      currentFichaFingerprint: fingerprint,
      approval: approved,
    });
    expect(wrongManifest.allowed).toBe(false);

    const wrongSearch = evaluateDefinitiveSelectionGate({
      manifest: manifest(),
      search: search('definitive', otherFingerprint),
      candidate: candidate(),
      currentFichaFingerprint: fingerprint,
      approval: approved,
    });
    expect(wrongSearch.allowed).toBe(false);

    const wrongCandidate = evaluateDefinitiveSelectionGate({
      manifest: manifest(),
      search: search('definitive'),
      candidate: { ...candidate(), fichaFingerprint: otherFingerprint },
      currentFichaFingerprint: fingerprint,
      approval: approved,
    });
    expect(wrongCandidate.allowed).toBe(false);
    if (!wrongCandidate.allowed) {
      expect(wrongCandidate.reason).toContain('candidato');
    }
  });

  it('rechaza candidato descartado o preparación cerrada', () => {
    expect(
      evaluateDefinitiveSelectionGate({
        manifest: manifest(),
        search: search('definitive'),
        candidate: candidate('search_1', 'discarded'),
        currentFichaFingerprint: fingerprint,
        approval: approved,
      }).allowed,
    ).toBe(false);
    expect(
      evaluateDefinitiveSelectionGate({
        manifest: { ...manifest(), status: 'closed' },
        search: search('definitive'),
        candidate: candidate(),
        currentFichaFingerprint: fingerprint,
        approval: approved,
      }).allowed,
    ).toBe(false);
  });
});
