import type {
  ImagePreparationCandidate,
  ImagePreparationManifest,
  ImagePreparationSearch,
} from './image-preparation.types.js';

export type FichaApprovalStatus = 'not_approved' | 'approved' | 'outdated';
export type FinalApprovalStatus = 'not_approved' | 'approved' | 'outdated';
export type ImportStatus = 'not_imported' | 'imported';

export interface FichaApprovalState {
  status: FichaApprovalStatus;
  approvedFingerprint: string | null;
  approvedAt: string | null;
}

export interface FinalApprovalState {
  status: FinalApprovalStatus;
  approvedAt: string | null;
}

export const INITIAL_FICHA_APPROVAL_STATE: Readonly<FichaApprovalState> = Object.freeze({
  status: 'not_approved',
  approvedFingerprint: null,
  approvedAt: null,
});

export const INITIAL_FINAL_APPROVAL_STATE: Readonly<FinalApprovalState> = Object.freeze({
  status: 'not_approved',
  approvedAt: null,
});

export const INITIAL_IMPORT_STATUS: ImportStatus = 'not_imported';

export interface DefinitiveSelectionApprovalContext {
  approval: FichaApprovalState;
  currentFichaFingerprint: string | null;
}

export interface DefinitiveSelectionGateInput extends DefinitiveSelectionApprovalContext {
  manifest: ImagePreparationManifest;
  search: ImagePreparationSearch | null;
  candidate: ImagePreparationCandidate | null;
}

export type DefinitiveSelectionGateResult =
  | { allowed: true }
  | { allowed: false; reason: string };

/**
 * Central rule for definitive selection:
 * - exploratory results are reference-only and can never be promoted directly;
 * - the ficha must be approved with a matching content fingerprint;
 * - the candidate must belong to a definitive search and be available.
 */
export function evaluateDefinitiveSelectionGate(
  input: DefinitiveSelectionGateInput,
): DefinitiveSelectionGateResult {
  const { manifest, search, candidate, currentFichaFingerprint, approval } = input;
  if (manifest.status !== 'open') {
    return { allowed: false, reason: 'La preparación de imágenes está cerrada.' };
  }
  if (!search || !candidate) {
    return { allowed: false, reason: 'El candidato no pertenece a esta preparación.' };
  }
  if (search.purpose !== 'definitive') {
    return {
      allowed: false,
      reason:
        'Los resultados exploratorios no pueden convertirse en selecciones definitivas; realiza una nueva búsqueda.',
    };
  }
  if (candidate.searchId !== search.id) {
    return { allowed: false, reason: 'El candidato no corresponde a la búsqueda indicada.' };
  }
  if (candidate.status !== 'available') {
    return { allowed: false, reason: 'El candidato fue descartado y no puede seleccionarse.' };
  }
  if (approval.status !== 'approved' || !approval.approvedFingerprint) {
    return { allowed: false, reason: 'La ficha debe estar aprobada para seleccionar imágenes.' };
  }
  if (!currentFichaFingerprint) {
    return { allowed: false, reason: 'La ficha actual no tiene fingerprint calculado.' };
  }
  if (approval.approvedFingerprint !== currentFichaFingerprint) {
    return {
      allowed: false,
      reason: 'La aprobación de la ficha está desactualizada respecto de su contenido actual.',
    };
  }
  if (!manifest.fichaFingerprint) {
    return {
      allowed: false,
      reason: 'La preparación no tiene fingerprint de ficha asociado.',
    };
  }
  if (manifest.fichaFingerprint !== approval.approvedFingerprint) {
    return {
      allowed: false,
      reason: 'El fingerprint de la preparación no coincide con la ficha aprobada.',
    };
  }
  if (search.fichaFingerprint !== approval.approvedFingerprint) {
    return {
      allowed: false,
      reason: 'La búsqueda pertenece a otra versión de la ficha; vuelve a buscar con la ficha aprobada.',
    };
  }
  if (candidate.fichaFingerprint !== search.fichaFingerprint) {
    return {
      allowed: false,
      reason: 'El fingerprint del candidato no coincide con el de su búsqueda.',
    };
  }
  return { allowed: true };
}

export function isSearchPotentiallyOutdated(
  search: Pick<ImagePreparationSearch, 'fichaFingerprint'>,
  currentFichaFingerprint: string | null,
): boolean {
  if (!currentFichaFingerprint) return true;
  return search.fichaFingerprint !== currentFichaFingerprint;
}

export function initialWorkflowState(): {
  fichaApproval: FichaApprovalState;
  finalApproval: FinalApprovalState;
  importStatus: ImportStatus;
} {
  return {
    fichaApproval: { ...INITIAL_FICHA_APPROVAL_STATE },
    finalApproval: { ...INITIAL_FINAL_APPROVAL_STATE },
    importStatus: INITIAL_IMPORT_STATUS,
  };
}
