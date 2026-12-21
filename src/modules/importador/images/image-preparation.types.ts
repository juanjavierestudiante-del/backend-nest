export const IMAGE_PREPARATION_SCHEMA_VERSION = 5 as const;
export const LEGACY_V4_IMAGE_PREPARATION_SCHEMA_VERSION = 4 as const;
export const LEGACY_V3_IMAGE_PREPARATION_SCHEMA_VERSION = 3 as const;
export const LEGACY_V2_IMAGE_PREPARATION_SCHEMA_VERSION = 2 as const;
export const LEGACY_IMAGE_PREPARATION_SCHEMA_VERSION = 1 as const;

export type ImagePreparationStatus = 'open' | 'closed';
export type ImageSearchPurpose = 'exploratory' | 'definitive';
export type ImageSearchMode = 'text' | 'visual' | 'combined';
export type TextMatchStrategy = 'all_terms' | 'any_terms';
export type VisualSimilarityMode = 'exact' | 'broad';
export type CombinedSearchStrategy = 'native' | 'fused';
export type ImageSearchExecutionMode =
  | 'text_only'
  | 'visual_only'
  | 'combined_native'
  | 'combined_fused';
/** Valores persistidos históricamente en manifiestos v1/v2. */
export type LegacyImageSearchExecutionMode =
  | 'text_only'
  | 'visual_only'
  | 'combined_native'
  | 'combined_merged';
export type LegacyImageSimilarityMode = 'exact' | 'broad';
export type ImageCandidateStatus = 'available' | 'discarded';
export type ImageCandidatePreviewStatus = 'not_downloaded' | 'cached';
export type ImageSelectionStatus = 'active' | 'removed';
export type ImageMatchQuality = 'exact' | 'approximate' | 'broad' | 'ambiguous';
export type ImageLicenseStatus =
  | 'unknown'
  | 'commercial'
  | 'attribution_required'
  | 'not_allowed';
export type ImageLicenseVerification = 'not_verified' | 'provider_reported';

export interface ImagePreparationTargetDraft {
  kind: 'draft';
  draftId: string;
}

export interface ImagePreparationTargetProduct {
  kind: 'product';
  idProducto: number;
}

export type ImagePreparationTarget =
  | ImagePreparationTargetDraft
  | ImagePreparationTargetProduct;

/** A file already stored in controlled local preparation storage. */
export interface ManagedImageFileRef {
  fileId: string;
  mime: string;
  size: number;
  sha256: string | null;
}

/** External provenance metadata. Never use these URLs directly as UI image sources. */
export interface ExternalImageReference {
  provider: string;
  providerResultId: string;
  sourcePageUrl: string;
  originalImageUrl: string;
}

export interface ImagePreparationReference {
  id: string;
  fileId: string;
  originalName: string;
  mime: string;
  size: number;
  sha256: string | null;
  sourceAttachmentId: string | null;
  createdAt: string;
}

export interface ImageSearchTarget {
  kind: 'gallery' | 'variant';
  variantId: string | null;
}

export interface ImagePreparationSearchBase {
  id: string;
  purpose: ImageSearchPurpose;
  mode: ImageSearchMode;
  text: string | null;
  referenceId: string | null;
  target: ImageSearchTarget | null;
  provider: string | null;
  providers: string[];
  fichaFingerprint: string | null;
  /** Búsqueda exploratoria de origen cuando este registro nació de una repetición. */
  repeatedFromSearchId: string | null;
  createdAt: string;
}

export interface ImagePreparationLegacyMetadata {
  schemaVersion: typeof LEGACY_IMAGE_PREPARATION_SCHEMA_VERSION | typeof LEGACY_V2_IMAGE_PREPARATION_SCHEMA_VERSION;
  similarity: LegacyImageSimilarityMode;
  executionMode: LegacyImageSearchExecutionMode | null;
}

export interface CurrentImagePreparationSearch extends ImagePreparationSearchBase {
  recordOrigin: 'current';
  interpretationStatus: 'complete';
  legacy?: null;
  textMatch: TextMatchStrategy | null;
  visualSimilarity: VisualSimilarityMode | null;
  combinedStrategy: CombinedSearchStrategy | null;
  executionMode: ImageSearchExecutionMode;
}

export interface LegacyMigratedImagePreparationSearch extends ImagePreparationSearchBase {
  recordOrigin: 'legacy_migrated';
  interpretationStatus: 'incomplete_legacy';
  legacy: ImagePreparationLegacyMetadata;
  textMatch: null;
  visualSimilarity: null;
  combinedStrategy: null;
  executionMode: null;
}

export type ImagePreparationSearch =
  | CurrentImagePreparationSearch
  | LegacyMigratedImagePreparationSearch;

export interface ImageMatchInfo {
  quality: ImageMatchQuality;
  score: number | null;
  labels: string[];
}

export interface ImageLicenseInfo {
  status: ImageLicenseStatus;
  name: string | null;
  url: string | null;
  attribution: string | null;
  verification: ImageLicenseVerification;
}

export interface ImageSearchCandidateOrigin {
  provider: string;
  providerResultId: string;
  sourcePageUrl: string;
  originalImageUrl: string;
  /**
   * Fuente explícita de previsualización proporcionada por este origen.
   * null significa que el origen no ofrece una fuente de miniatura; nunca se
   * infiere de sourcePageUrl ni de originalImageUrl.
   */
  previewImageUrl: string | null;
  modality: 'text' | 'visual' | 'combined';
  match: ImageMatchInfo;
  license: ImageLicenseInfo;
}

export interface ImagePreparationCandidate {
  id: string;
  searchId: string;
  provider: string;
  external: ExternalImageReference;
  title: string | null;
  author: string | null;
  /** Controlled reference only; null while the preview has not been downloaded. */
  thumbnail: ManagedImageFileRef | null;
  previewStatus: ImageCandidatePreviewStatus;
  match: ImageMatchInfo;
  license: ImageLicenseInfo;
  origins: ImageSearchCandidateOrigin[];
  status: ImageCandidateStatus;
  discardedAt: string | null;
  fichaFingerprint: string | null;
  createdAt: string;
}

export interface ImagePreparationSelection {
  id: string;
  candidateId: string;
  searchId: string;
  target: ImageSearchTarget;
  order: number;
  isPrimary: boolean;
  status: ImageSelectionStatus;
  original: ExternalImageReference;
  license: ImageLicenseInfo;
  storedFile: ManagedImageFileRef | null;
  fichaFingerprint: string;
  createdAt: string;
  removedAt: string | null;
}

export interface ImagePreparationOperationRecord {
  key: string;
  action: string;
  /** Hash determinístico del payload normalizado de la operación. */
  payloadHash: string;
  /** Hash de la solicitud pre-proveedor para replay seguro; ausente en legacy. */
  requestHash?: string | null;
  revision: number;
  result: unknown;
  createdAt: string;
}

export interface ImagePreparationCreateIdempotency {
  key: string;
  payloadHash: string;
  /** Fingerprint de ficha asociado al payload de creación (null si no había). */
  fichaFingerprint: string | null;
}

export interface ImagePreparationManifest {
  schemaVersion: typeof IMAGE_PREPARATION_SCHEMA_VERSION;
  id: string;
  target: ImagePreparationTarget;
  status: ImagePreparationStatus;
  revision: number;
  fichaFingerprint: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  /** Datos de la clave que creó la preparación, para validar reintentos. */
  creationIdempotency: ImagePreparationCreateIdempotency | null;
  references: ImagePreparationReference[];
  searches: ImagePreparationSearch[];
  candidates: ImagePreparationCandidate[];
  selections: ImagePreparationSelection[];
  /**
   * Ventana de idempotencia: se conservan como máximo las últimas 200
   * operaciones por preparación. Claves más antiguas quedan fuera de la
   * ventana y podrían reutilizarse; no usar claves con retención mayor que
   * esa ventana sin revisar esta política.
   */
  operations: ImagePreparationOperationRecord[];
}

export interface CreateImagePreparationInput {
  target: ImagePreparationTarget;
  fichaFingerprint?: string | null;
}

export interface AddImageSearchInput {
  purpose: ImageSearchPurpose;
  mode: ImageSearchMode;
  textMatch?: TextMatchStrategy | null;
  visualSimilarity?: VisualSimilarityMode | null;
  combinedStrategy?: CombinedSearchStrategy | null;
  text?: string | null;
  referenceId?: string | null;
  target?: ImageSearchTarget | null;
  provider?: string | null;
  executionMode?: ImageSearchExecutionMode | null;
  fichaFingerprint: string | null;
  repeatedFromSearchId?: string | null;
}

export interface AddImageCandidateInput {
  provider: string;
  external: ExternalImageReference;
  title: string | null;
  author: string | null;
  thumbnail: ManagedImageFileRef | null;
  previewStatus: ImageCandidatePreviewStatus;
  match: ImageMatchInfo;
  license: ImageLicenseInfo;
  origins: ImageSearchCandidateOrigin[];
}

export interface AddImageSelectionInput {
  candidateId: string;
  target: ImageSearchTarget;
  order: number;
  isPrimary: boolean;
}

export interface RecordExploratorySearchWithCandidatesInput {
  mode: ImageSearchMode;
  text: string | null;
  textMatch: TextMatchStrategy | null;
  referenceId: string | null;
  visualSimilarity: VisualSimilarityMode | null;
  combinedStrategy: CombinedSearchStrategy | null;
  target: ImageSearchTarget | null;
  provider: string;
  providers: string[];
  executionMode: ImageSearchExecutionMode;
  fichaFingerprint: string | null;
  repeatedFromSearchId?: string | null;
  candidates: AddImageCandidateInput[];
}

export interface RecordExploratorySearchWithCandidatesResult {
  search: ImagePreparationSearch;
  candidates: ImagePreparationCandidate[];
  addedIds: string[];
  skippedIds: string[];
}

export interface ImagePreparationCleanupOptions {
  dryRun?: boolean;
  now?: Date;
  thumbnailTtlMs?: number;
  temporaryFileTtlMs?: number;
  deleteOrphanedTemporaryFiles?: boolean;
  deleteClosedPreparations?: boolean;
  closedPreparationRetentionMs?: number;
}

export interface ImagePreparationCleanupReport {
  scannedPreparations: number;
  deletedPaths: string[];
  skippedCorruptPreparations: string[];
  /** Preparaciones cuyo principal requiere recuperación desde backup. */
  needsRecoveryPreparations: string[];
  /** Preparaciones históricas v1/v2 pendientes de migración en dryRun. */
  needsMigrationPreparations: string[];
  errors: Array<{ path: string; message: string }>;
  dryRun: boolean;
}
