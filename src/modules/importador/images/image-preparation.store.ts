import { Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomUUID } from 'node:crypto';
import path from 'node:path';
import { canonicalizeJson, hashCanonicalPayload } from './canonical-json.js';
import {
  ImagePreparationCandidateAlreadyDiscardedError,
  ImagePreparationCandidateNotFoundError,
  ImagePreparationClosedError,
  ImagePreparationCorruptionError,
  ImagePreparationDurabilityError,
  ImagePreparationIdempotencyConflictError,
  ImagePreparationIdempotencyPayloadRequiredError,
  ImagePreparationNotFoundError,
  ImagePreparationRevisionConflictError,
  ImagePreparationSearchNotFoundError,
  ImagePreparationSelectionError,
  ImagePreparationStorageError,
  ImagePreparationValidationError,
} from './image-preparation.errors.js';
import {
  isUnsupportedDirectoryFsyncError,
  joinSafePath,
  nodePreparationFileSystem,
  normalizeStorageError,
  type PreparationFileStat,
  type PreparationFileSystem,
} from './image-preparation.fs.js';
import {
  evaluateDefinitiveSelectionGate,
  type DefinitiveSelectionApprovalContext,
} from './image-preparation.state.js';
import {
  IMAGE_PREPARATION_SCHEMA_VERSION,
  LEGACY_IMAGE_PREPARATION_SCHEMA_VERSION,
  LEGACY_V2_IMAGE_PREPARATION_SCHEMA_VERSION,
  LEGACY_V3_IMAGE_PREPARATION_SCHEMA_VERSION,
  LEGACY_V4_IMAGE_PREPARATION_SCHEMA_VERSION,
  type AddImageCandidateInput,
  type AddImageSearchInput,
  type AddImageSelectionInput,
  type CreateImagePreparationInput,
  type ImagePreparationCandidate,
  type ImagePreparationCleanupOptions,
  type ImagePreparationCleanupReport,
  type ImagePreparationManifest,
  type ImagePreparationOperationRecord,
  type ImagePreparationSearch,
  type ImagePreparationSelection,
  type ImageSearchTarget,
  type ManagedImageFileRef,
  type RecordExploratorySearchWithCandidatesInput,
  type RecordExploratorySearchWithCandidatesResult,
} from './image-preparation.types.js';
import {
  MAX_PREVIEW_OUTPUT_BYTES,
  MAX_PREVIEW_THUMBNAIL_HEIGHT,
  MAX_PREVIEW_THUMBNAIL_WIDTH,
  PREVIEW_OUTPUT_MIME,
  THUMBNAIL_FILE_ID_PATTERN,
} from './image-preview.limits.js';
import { validatePreviewImageUrlSyntax } from './image-origin-url.js';
import type { ImagePreviewOriginSelection } from './image-preview.source.js';

const PREPARATION_ID_PATTERN = /^prep_[0-9a-f-]{36}$/;
/**
 * Ventana de retención de claves idempotentes: se conservan las últimas 200
 * operaciones por preparación. Las claves más antiguas quedan fuera de la
 * ventana y una reutilización posterior se trataría como una operación nueva.
 */
const MAX_STORED_OPERATIONS = 200;
const DEFAULT_THUMBNAIL_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_TEMPORARY_TTL_MS = 60 * 60 * 1000;
const DEFAULT_CLOSED_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const MANIFEST_FILE = 'manifest.json';
const BACKUP_FILE = 'manifest.json.bak';
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/;
const FICHA_FINGERPRINT_PATTERN = /^sha256:[0-9a-f]{64}$/;
const LEGACY_OPERATION_PAYLOAD_DOMAIN = 'image-preparation-legacy-v1-operation';

const SEARCH_PURPOSES = new Set(['exploratory', 'definitive']);
const SEARCH_MODES = new Set(['text', 'visual', 'combined']);
const TEXT_MATCH_STRATEGIES = new Set(['all_terms', 'any_terms']);
const VISUAL_SIMILARITY_MODES = new Set(['exact', 'broad']);
const COMBINED_STRATEGIES = new Set(['native', 'fused']);
const EXECUTION_MODES = new Set([
  'text_only',
  'visual_only',
  'combined_native',
  'combined_fused',
]);
const LEGACY_EXECUTION_MODES = new Set([
  'text_only',
  'visual_only',
  'combined_native',
  'combined_merged',
]);
const LEGACY_SIMILARITY_MODES = new Set(['exact', 'broad']);
const CANDIDATE_STATUSES = new Set(['available', 'discarded']);
const CANDIDATE_PREVIEW_STATUSES = new Set(['not_downloaded', 'cached']);
const SELECTION_STATUSES = new Set(['active', 'removed']);
const MATCH_QUALITIES = new Set(['exact', 'approximate', 'broad', 'ambiguous']);
const LICENSE_STATUSES = new Set([
  'unknown',
  'commercial',
  'attribution_required',
  'not_allowed',
]);
const LICENSE_VERIFICATIONS = new Set(['not_verified', 'provider_reported']);
const ORIGIN_MODALITIES = new Set(['text', 'visual', 'combined']);
const ORIGIN_MODALITY_ORDER: Record<string, number> = {
  text: 0,
  visual: 1,
  combined: 2,
};

export interface PreparationMutationOptions {
  expectedRevision: number;
  idempotencyKey?: string;
  action?: string;
  /** Payload normalizado usado para vincular la idempotencia a los argumentos. */
  payload?: unknown;
  /** Hash de la solicitud pre-proveedor, usado por búsquedas exploratorias. */
  requestHash?: string;
  now?: Date;
}

export interface PreparationMutationResult<T> {
  manifest: ImagePreparationManifest;
  result: T;
  replayed: boolean;
}

export interface CacheCandidateThumbnailInput {
  bytes: Buffer;
  mime: typeof PREVIEW_OUTPUT_MIME;
  width: number;
  height: number;
  /** Selección explícita opcional de origen para el hash de idempotencia. */
  originSelection?: ImagePreviewOriginSelection | null;
}

export function candidateThumbnailOperationPayload(
  draftId: string,
  searchId: string,
  candidateId: string,
  originSelection?: ImagePreviewOriginSelection | null,
): Record<string, unknown> {
  if (!originSelection) return { draftId, searchId, candidateId };
  return {
    draftId,
    searchId,
    candidateId,
    originSelection: {
      provider: originSelection.provider,
      providerResultId: originSelection.providerResultId,
      modality: originSelection.modality,
    },
  };
}

export interface CachedCandidateThumbnailResult {
  searchId: string;
  candidateId: string;
  previewStatus: 'cached';
  thumbnail: ManagedImageFileRef;
  width: number;
  height: number;
  /** true si ya existía una miniatura íntegra y no se sobrescribió. */
  cachedExisting: boolean;
  generatedAt: string;
}

export interface StoredCandidateThumbnail {
  searchId: string;
  candidateId: string;
  previewStatus: 'cached';
  thumbnail: ManagedImageFileRef;
  bytes: Buffer;
}

export interface DeletePreparationOptions {
  expectedRevision?: number;
  allowCorrupt?: boolean;
}

interface ParsedManifestResult {
  ok: true;
  manifest: ImagePreparationManifest;
  /** true si el manifiesto venía del formato histórico v1 y se normalizó en memoria. */
  migratedFromV1: boolean;
  migratedFromVersion: 1 | 2 | 3 | 4 | 5;
}

interface ParsedManifestError {
  ok: false;
  error: string;
}

type ParseManifestResult = ParsedManifestResult | ParsedManifestError;

interface LoadedManifest {
  manifest: ImagePreparationManifest;
  needsRecovery: boolean;
  needsMigration: boolean;
  migratedFromVersion: 1 | 2 | 3 | 4 | 5;
}

export interface LegacyImagePreparationManifestV1 {
  schemaVersion: typeof LEGACY_IMAGE_PREPARATION_SCHEMA_VERSION;
  id: string;
  target: ImagePreparationManifest['target'];
  status: ImagePreparationManifest['status'];
  revision: number;
  fichaFingerprint: string | null;
  createdAt: string;
  updatedAt: string;
  closedAt: string | null;
  creationIdempotency?: unknown;
  references: unknown[];
  searches: unknown[];
  candidates: unknown[];
  selections: unknown[];
  operations: Array<Record<string, unknown> & { payloadHash?: string }>;
}

interface ValidationOptions {
  version?: 1 | 2 | 3 | 4 | 5;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPreparationId(value: string): boolean {
  return PREPARATION_ID_PATTERN.test(value);
}

function stableUuid(value: string): string {
  const hex = createHash('sha256').update(value).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(12, 15)}-8${hex.slice(15, 18)}-${hex.slice(18, 30)}`;
}

function stablePrefixedId(prefix: string, value: string): string {
  return `${prefix}_${stableUuid(value)}`;
}

function cloneManifest(manifest: ImagePreparationManifest): ImagePreparationManifest {
  return JSON.parse(JSON.stringify(manifest)) as ImagePreparationManifest;
}

function isErrno(error: unknown, code: string): boolean {
  return isRecord(error) && error.code === code;
}

function isoNow(now?: Date): string {
  return (now ?? new Date()).toISOString();
}

function safeTimestamp(date: Date): string {
  return date.toISOString().replace(/[:.]/g, '-');
}

function readConfigNumber(config: ConfigService, key: string, fallback: number): number {
  const raw = config.get<unknown>(key);
  const value = typeof raw === 'number' ? raw : Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function targetKey(input: CreateImagePreparationInput['target']): string {
  return input.kind === 'draft'
    ? `draft:${input.draftId}`
    : `product:${input.idProducto}`;
}

function validateTarget(target: unknown): void {
  if (!isRecord(target)) {
    throw new ImagePreparationValidationError('El destino de la preparación es inválido.');
  }
  if (target.kind === 'draft') {
    if (typeof target.draftId !== 'string' || !target.draftId.trim()) {
      throw new ImagePreparationValidationError('target.draftId es obligatorio.');
    }
    return;
  }
  if (target.kind === 'product') {
    if (
      typeof target.idProducto !== 'number' ||
      !Number.isInteger(target.idProducto) ||
      target.idProducto < 1
    ) {
      throw new ImagePreparationValidationError(
        'target.idProducto debe ser un entero positivo.',
      );
    }
    return;
  }
  throw new ImagePreparationValidationError('target.kind debe ser draft o product.');
}

function normalizeSearchTarget(target: ImageSearchTarget): ImageSearchTarget {
  if (!isRecord(target)) {
    throw new ImagePreparationValidationError('El destino de búsqueda es inválido.');
  }
  if (target.kind === 'gallery') return { kind: 'gallery', variantId: null };
  if (target.kind === 'variant') {
    if (!target.variantId?.trim()) {
      throw new ImagePreparationValidationError(
        'El destino de variante requiere variantId.',
      );
    }
    return { kind: 'variant', variantId: target.variantId.trim() };
  }
  throw new ImagePreparationValidationError('El destino de búsqueda es inválido.');
}

function validationFailure(pathLabel: string, message: string): never {
  throw new ImagePreparationValidationError(`${pathLabel}: ${message}`);
}

function requireRecord(value: unknown, pathLabel: string): Record<string, unknown> {
  if (!isRecord(value)) validationFailure(pathLabel, 'debe ser un objeto.');
  return value;
}

function requireString(value: unknown, pathLabel: string, allowEmpty = false): string {
  if (typeof value !== 'string') validationFailure(pathLabel, 'debe ser texto.');
  if (!allowEmpty && !value.trim()) validationFailure(pathLabel, 'no puede estar vacío.');
  return value;
}

function requireNullableString(value: unknown, pathLabel: string): string | null {
  if (value === null) return null;
  return requireString(value, pathLabel, true);
}

function requireSha256Hex(value: unknown, pathLabel: string): string {
  const text = requireString(value, pathLabel);
  if (!SHA256_HEX_PATTERN.test(text)) {
    validationFailure(pathLabel, 'debe ser un SHA-256 hexadecimal de 64 caracteres.');
  }
  return text;
}

function requireNullableSha256Hex(value: unknown, pathLabel: string): string | null {
  if (value === null) return null;
  return requireSha256Hex(value, pathLabel);
}

function requireFichaFingerprint(value: unknown, pathLabel: string): string {
  const text = requireString(value, pathLabel);
  if (!FICHA_FINGERPRINT_PATTERN.test(text)) {
    validationFailure(pathLabel, 'debe tener formato sha256:<64 hex>.');
  }
  return text;
}

function requireNullableFichaFingerprint(
  value: unknown,
  pathLabel: string,
): string | null {
  if (value === null) return null;
  return requireFichaFingerprint(value, pathLabel);
}

function legacyOperationPayloadHash(
  operation: Omit<ImagePreparationOperationRecord, 'payloadHash'>,
): string {
  return hashCanonicalPayload(LEGACY_OPERATION_PAYLOAD_DOMAIN, {
    key: operation.key,
    action: operation.action,
    revision: operation.revision,
    result: operation.result,
    createdAt: operation.createdAt,
  });
}

function requireBoolean(value: unknown, pathLabel: string): boolean {
  if (typeof value !== 'boolean') validationFailure(pathLabel, 'debe ser booleano.');
  return value;
}

function requireInteger(
  value: unknown,
  pathLabel: string,
  minimum: number,
): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < minimum) {
    validationFailure(pathLabel, `debe ser un entero >= ${minimum}.`);
  }
  return value;
}

function requireNumber(value: unknown, pathLabel: string, minimum?: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    validationFailure(pathLabel, 'debe ser un número finito.');
  }
  if (minimum !== undefined && value < minimum) {
    validationFailure(pathLabel, `debe ser >= ${minimum}.`);
  }
  return value;
}

function requireNullableNumber(
  value: unknown,
  pathLabel: string,
  minimum?: number,
): number | null {
  if (value === null) return null;
  return requireNumber(value, pathLabel, minimum);
}

function requireEnum(
  value: unknown,
  allowed: Set<string>,
  pathLabel: string,
): string {
  if (typeof value !== 'string' || !allowed.has(value)) {
    validationFailure(pathLabel, 'tiene un valor no permitido.');
  }
  return value;
}

function requireStringArray(value: unknown, pathLabel: string): void {
  if (!Array.isArray(value)) validationFailure(pathLabel, 'debe ser un arreglo.');
  value.forEach((item, index) => {
    if (typeof item !== 'string') {
      validationFailure(`${pathLabel}[${index}]`, 'debe ser texto.');
    }
  });
}

function validateManagedFileRef(value: unknown, pathLabel: string): void {
  const ref = requireRecord(value, pathLabel);
  requireString(ref.fileId, `${pathLabel}.fileId`);
  requireString(ref.mime, `${pathLabel}.mime`);
  requireNumber(ref.size, `${pathLabel}.size`, 0);
  requireNullableSha256Hex(ref.sha256, `${pathLabel}.sha256`);
}

function validateExternalImageReference(value: unknown, pathLabel: string): void {
  const ref = requireRecord(value, pathLabel);
  requireString(ref.provider, `${pathLabel}.provider`);
  requireString(ref.providerResultId, `${pathLabel}.providerResultId`);
  requireString(ref.sourcePageUrl, `${pathLabel}.sourcePageUrl`);
  requireString(ref.originalImageUrl, `${pathLabel}.originalImageUrl`);
}

function validateMatchInfo(value: unknown, pathLabel: string): void {
  const match = requireRecord(value, pathLabel);
  requireEnum(match.quality, MATCH_QUALITIES, `${pathLabel}.quality`);
  requireNullableNumber(match.score, `${pathLabel}.score`);
  requireStringArray(match.labels, `${pathLabel}.labels`);
}

function validateLicenseInfo(
  value: unknown,
  pathLabel: string,
  version: 1 | 2 | 3 | 4 | 5 = 5,
): void {
  const license = requireRecord(value, pathLabel);
  requireEnum(license.status, LICENSE_STATUSES, `${pathLabel}.status`);
  requireNullableString(license.name, `${pathLabel}.name`);
  requireNullableString(license.url, `${pathLabel}.url`);
  requireNullableString(license.attribution, `${pathLabel}.attribution`);
  if (version >= 3) {
    requireEnum(license.verification, LICENSE_VERIFICATIONS, `${pathLabel}.verification`);
  }
}

function validateSearchTargetValue(value: unknown, pathLabel: string): void {
  const target = requireRecord(value, pathLabel);
  if (target.kind === 'gallery') {
    if (target.variantId !== null) {
      validationFailure(`${pathLabel}.variantId`, 'debe ser null para gallery.');
    }
    return;
  }
  if (target.kind === 'variant') {
    requireString(target.variantId, `${pathLabel}.variantId`);
    return;
  }
  validationFailure(`${pathLabel}.kind`, 'debe ser gallery o variant.');
}

function validateReference(value: unknown, pathLabel: string): void {
  const reference = requireRecord(value, pathLabel);
  requireString(reference.id, `${pathLabel}.id`);
  requireString(reference.fileId, `${pathLabel}.fileId`);
  requireString(reference.originalName, `${pathLabel}.originalName`);
  requireString(reference.mime, `${pathLabel}.mime`);
  requireNumber(reference.size, `${pathLabel}.size`, 0);
  requireNullableSha256Hex(reference.sha256, `${pathLabel}.sha256`);
  requireNullableString(reference.sourceAttachmentId, `${pathLabel}.sourceAttachmentId`);
  requireString(reference.createdAt, `${pathLabel}.createdAt`);
}

function requireNonEmptyString(value: unknown, pathLabel: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    validationFailure(pathLabel, 'debe ser texto no vacío.');
  }
  return value;
}

function requireNullableFingerprintForV3(value: unknown, pathLabel: string): void {
  if (value === null) return;
  requireFichaFingerprint(value, pathLabel);
}

function validateProviders(value: unknown, pathLabel: string): string[] {
  if (!Array.isArray(value)) {
    validationFailure(pathLabel, 'debe ser un arreglo.');
  }
  const providers: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < value.length; i += 1) {
    const provider = requireNonEmptyString(value[i], `${pathLabel}[${i}]`);
    if (seen.has(provider)) validationFailure(pathLabel, 'no debe contener duplicados.');
    if (providers.length > 0 && providers[providers.length - 1] > provider) {
      validationFailure(pathLabel, 'debe estar ordenado léxicamente y sin duplicados.');
    }
    seen.add(provider);
    providers.push(provider);
  }
  return providers;
}

function compareOriginKeys(
  a: { provider: string; providerResultId: string; modality: string },
  b: { provider: string; providerResultId: string; modality: string },
): number {
  if (a.provider !== b.provider) return a.provider < b.provider ? -1 : 1;
  if (a.providerResultId !== b.providerResultId) {
    return a.providerResultId < b.providerResultId ? -1 : 1;
  }
  const orderA = ORIGIN_MODALITY_ORDER[a.modality] ?? 99;
  const orderB = ORIGIN_MODALITY_ORDER[b.modality] ?? 99;
  if (orderA !== orderB) return orderA < orderB ? -1 : 1;
  return 0;
}

const ORIGIN_ALLOWED_KEYS = new Set([
  'provider',
  'providerResultId',
  'sourcePageUrl',
  'originalImageUrl',
  'previewImageUrl',
  'modality',
  'match',
  'license',
]);

function validateOrigin(
  value: unknown,
  pathLabel: string,
  version: 1 | 2 | 3 | 4 | 5 = 5,
): void {
  const origin = requireRecord(value, pathLabel);
  if (version >= 5) {
    for (const key of Object.keys(origin)) {
      if (!ORIGIN_ALLOWED_KEYS.has(key)) {
        validationFailure(`${pathLabel}.${key}`, 'campo desconocido en el origen.');
      }
    }
    if (!Object.prototype.hasOwnProperty.call(origin, 'previewImageUrl')) {
      validationFailure(`${pathLabel}.previewImageUrl`, 'es obligatorio (texto HTTPS o null).');
    }
    const syntax = validatePreviewImageUrlSyntax(origin.previewImageUrl);
    if (!syntax.ok) {
      validationFailure(
        `${pathLabel}.previewImageUrl`,
        syntax.reason ?? 'URL de previsualización inválida.',
      );
    }
  } else if (Object.prototype.hasOwnProperty.call(origin, 'previewImageUrl')) {
    validationFailure(
      `${pathLabel}.previewImageUrl`,
      'no debe existir antes de la versión 5 del manifiesto.',
    );
  }
  requireNonEmptyString(origin.provider, `${pathLabel}.provider`);
  requireNonEmptyString(origin.providerResultId, `${pathLabel}.providerResultId`);
  requireNonEmptyString(origin.sourcePageUrl, `${pathLabel}.sourcePageUrl`);
  requireNonEmptyString(origin.originalImageUrl, `${pathLabel}.originalImageUrl`);
  requireEnum(origin.modality, ORIGIN_MODALITIES, `${pathLabel}.modality`);
  validateMatchInfo(origin.match, `${pathLabel}.match`);
  validateLicenseInfo(origin.license, `${pathLabel}.license`, version);
}

function validateOrigins(
  value: unknown,
  pathLabel: string,
  version: 1 | 2 | 3 | 4 | 5 = 5,
): void {
  if (!Array.isArray(value) || value.length === 0) {
    validationFailure(pathLabel, 'debe ser un arreglo no vacío.');
  }
  const keys = new Set<string>();
  let previous: { provider: string; providerResultId: string; modality: string } | null = null;
  for (let i = 0; i < value.length; i += 1) {
    const originPath = `${pathLabel}[${i}]`;
    validateOrigin(value[i], originPath, version);
    const origin = value[i] as {
      provider: string;
      providerResultId: string;
      modality: string;
    };
    const key = `${origin.provider}\u0000${origin.providerResultId}\u0000${origin.modality}`;
    if (keys.has(key)) validationFailure(originPath, 'origen duplicado.');
    keys.add(key);
    if (previous && compareOriginKeys(previous, origin) > 0) {
      validationFailure(pathLabel, 'los orígenes deben estar en orden determinista.');
    }
    previous = origin;
  }
}

function validateCandidatePrimaryMatchesOrigin(
  candidate: Record<string, unknown>,
  pathLabel: string,
): void {
  const origins = candidate.origins;
  if (!Array.isArray(origins) || origins.length === 0) return;
  const first = origins[0] as Record<string, unknown>;
  const external = requireRecord(candidate.external, `${pathLabel}.external`);
  if (candidate.provider !== first.provider) {
    validationFailure(`${pathLabel}.provider`, 'debe coincidir con el primer origen.');
  }
  if (
    external.provider !== first.provider ||
    external.providerResultId !== first.providerResultId ||
    external.sourcePageUrl !== first.sourcePageUrl ||
    external.originalImageUrl !== first.originalImageUrl
  ) {
    validationFailure(`${pathLabel}.external`, 'debe coincidir con el primer origen.');
  }
  if (canonicalizeJson(candidate.match) !== canonicalizeJson(first.match)) {
    validationFailure(`${pathLabel}.match`, 'debe coincidir con el primer origen.');
  }
  if (canonicalizeJson(candidate.license) !== canonicalizeJson(first.license)) {
    validationFailure(`${pathLabel}.license`, 'debe coincidir con el primer origen.');
  }
}

function validateCandidateThumbnail(
  thumbnail: unknown,
  previewStatus: unknown,
  pathLabel: string,
  version: 1 | 2 | 3 | 4 | 5,
): void {
  if (version < 3) {
    validateManagedFileRef(thumbnail, `${pathLabel}.thumbnail`);
    return;
  }
  requireEnum(previewStatus, CANDIDATE_PREVIEW_STATUSES, `${pathLabel}.previewStatus`);
  if (previewStatus === 'not_downloaded') {
    if (thumbnail !== null) {
      validationFailure(`${pathLabel}.thumbnail`, 'debe ser null si no está descargada.');
    }
    return;
  }
  if (thumbnail === null) {
    validationFailure(`${pathLabel}.thumbnail`, 'debe existir si previewStatus es cached.');
  }
  validateManagedFileRef(thumbnail, `${pathLabel}.thumbnail`);
}

function validateSearch(
  value: unknown,
  pathLabel: string,
  version: 1 | 2 | 3 | 4 | 5 = 5,
): void {
  const search = requireRecord(value, pathLabel);
  requireString(search.id, `${pathLabel}.id`);
  requireEnum(search.purpose, SEARCH_PURPOSES, `${pathLabel}.purpose`);
  requireEnum(search.mode, SEARCH_MODES, `${pathLabel}.mode`);

  if (version < 3) {
    requireEnum(search.similarity, LEGACY_SIMILARITY_MODES, `${pathLabel}.similarity`);
    requireNullableString(search.text, `${pathLabel}.text`);
    requireNullableString(search.referenceId, `${pathLabel}.referenceId`);
    if (search.target !== null) validateSearchTargetValue(search.target, `${pathLabel}.target`);
    requireNullableString(search.provider, `${pathLabel}.provider`);
    if (search.executionMode !== null) {
      requireEnum(search.executionMode, LEGACY_EXECUTION_MODES, `${pathLabel}.executionMode`);
    }
    requireFichaFingerprint(search.fichaFingerprint, `${pathLabel}.fichaFingerprint`);
    requireString(search.createdAt, `${pathLabel}.createdAt`);
    return;
  }

  requireString(search.createdAt, `${pathLabel}.createdAt`);
  requireNullableString(search.text, `${pathLabel}.text`);
  requireNullableString(search.referenceId, `${pathLabel}.referenceId`);
  if (search.target !== null) validateSearchTargetValue(search.target, `${pathLabel}.target`);
  requireNullableString(search.provider, `${pathLabel}.provider`);
  requireNullableFingerprintForV3(search.fichaFingerprint, `${pathLabel}.fichaFingerprint`);
  const providers = validateProviders(search.providers, `${pathLabel}.providers`);
  if (version >= 4) {
    requireNullableString(search.repeatedFromSearchId, `${pathLabel}.repeatedFromSearchId`);
  }
  const recordOrigin = requireEnum(search.recordOrigin, new Set(['current', 'legacy_migrated']), `${pathLabel}.recordOrigin`);

  if (recordOrigin === 'legacy_migrated') {
    if (search.interpretationStatus !== 'incomplete_legacy') {
      validationFailure(`${pathLabel}.interpretationStatus`, 'debe ser incomplete_legacy.');
    }
    const legacy = requireRecord(search.legacy, `${pathLabel}.legacy`);
    if (
      legacy.schemaVersion !== LEGACY_IMAGE_PREPARATION_SCHEMA_VERSION &&
      legacy.schemaVersion !== LEGACY_V2_IMAGE_PREPARATION_SCHEMA_VERSION
    ) {
      validationFailure(`${pathLabel}.legacy.schemaVersion`, 'debe ser 1 o 2.');
    }
    requireEnum(legacy.similarity, LEGACY_SIMILARITY_MODES, `${pathLabel}.legacy.similarity`);
    if (legacy.executionMode !== null) {
      requireEnum(legacy.executionMode, LEGACY_EXECUTION_MODES, `${pathLabel}.legacy.executionMode`);
    }
    if (
      search.textMatch !== null ||
      search.visualSimilarity !== null ||
      search.combinedStrategy !== null ||
      search.executionMode !== null
    ) {
      validationFailure(
        pathLabel,
        'un registro legacy no puede rellenar campos semánticos nuevos.',
      );
    }
    if (providers.length > 1 || (search.provider !== null && providers[0] !== search.provider)) {
      validationFailure(`${pathLabel}.providers`, 'debe derivarse del provider legacy.');
    }
    return;
  }

  if (recordOrigin !== 'current') return;
  if (search.interpretationStatus !== 'complete') {
    validationFailure(`${pathLabel}.interpretationStatus`, 'debe ser complete.');
  }
  if (search.legacy !== undefined && search.legacy !== null) {
    validationFailure(`${pathLabel}.legacy`, 'no debe existir en registros current.');
  }
  requireEnum(search.executionMode, EXECUTION_MODES, `${pathLabel}.executionMode`);

  if (search.mode === 'text') {
    requireEnum(search.textMatch, TEXT_MATCH_STRATEGIES, `${pathLabel}.textMatch`);
    if (search.visualSimilarity !== null) {
      validationFailure(`${pathLabel}.visualSimilarity`, 'debe ser null en modo text.');
    }
    if (search.combinedStrategy !== null) {
      validationFailure(`${pathLabel}.combinedStrategy`, 'debe ser null en modo text.');
    }
    if (search.referenceId !== null) {
      validationFailure(`${pathLabel}.referenceId`, 'debe ser null en modo text.');
    }
    requireNonEmptyString(search.text, `${pathLabel}.text`);
    if (
      typeof search.provider !== 'string' ||
      search.provider.trim().length === 0 ||
      providers.length !== 1 ||
      providers[0] !== search.provider
    ) {
      validationFailure(`${pathLabel}.providers`, 'debe contener únicamente el provider textual.');
    }
    if (search.executionMode !== 'text_only') {
      validationFailure(`${pathLabel}.executionMode`, 'debe ser text_only.');
    }
    return;
  }

  if (search.mode === 'visual') {
    if (search.textMatch !== null) {
      validationFailure(`${pathLabel}.textMatch`, 'debe ser null en modo visual.');
    }
    requireEnum(search.visualSimilarity, VISUAL_SIMILARITY_MODES, `${pathLabel}.visualSimilarity`);
    if (search.combinedStrategy !== null) {
      validationFailure(`${pathLabel}.combinedStrategy`, 'debe ser null en modo visual.');
    }
    if (search.text !== null) {
      validationFailure(`${pathLabel}.text`, 'debe ser null en modo visual.');
    }
    requireNonEmptyString(search.referenceId, `${pathLabel}.referenceId`);
    if (
      typeof search.provider !== 'string' ||
      search.provider.trim().length === 0 ||
      providers.length !== 1 ||
      providers[0] !== search.provider
    ) {
      validationFailure(`${pathLabel}.providers`, 'debe contener únicamente el provider visual.');
    }
    if (search.executionMode !== 'visual_only') {
      validationFailure(`${pathLabel}.executionMode`, 'debe ser visual_only.');
    }
    return;
  }

  if (search.mode === 'combined') {
    requireEnum(search.textMatch, TEXT_MATCH_STRATEGIES, `${pathLabel}.textMatch`);
    requireEnum(search.visualSimilarity, VISUAL_SIMILARITY_MODES, `${pathLabel}.visualSimilarity`);
    const strategy = requireEnum(
      search.combinedStrategy,
      COMBINED_STRATEGIES,
      `${pathLabel}.combinedStrategy`,
    );
    requireNonEmptyString(search.text, `${pathLabel}.text`);
    requireNonEmptyString(search.referenceId, `${pathLabel}.referenceId`);
    if (strategy === 'native') {
      if (
        typeof search.provider !== 'string' ||
        search.provider.trim().length === 0 ||
        providers.length !== 1 ||
        providers[0] !== search.provider
      ) {
        validationFailure(`${pathLabel}.providers`, 'native requiere un único provider.');
      }
      if (search.executionMode !== 'combined_native') {
        validationFailure(`${pathLabel}.executionMode`, 'debe ser combined_native.');
      }
    } else {
      if (search.executionMode !== 'combined_fused') {
        validationFailure(`${pathLabel}.executionMode`, 'debe ser combined_fused.');
      }
      if (providers.length === 0) {
        validationFailure(`${pathLabel}.providers`, 'fused requiere proveedores.');
      }
      if (
        search.provider !== null &&
        (typeof search.provider !== 'string' || !providers.includes(search.provider))
      ) {
        validationFailure(`${pathLabel}.provider`, 'debe pertenecer a providers.');
      }
    }
    return;
  }
  validationFailure(`${pathLabel}.mode`, 'modo inválido.');
}

function validateCandidateInput(input: AddImageCandidateInput, pathLabel: string): void {
  const candidate = requireRecord(input, pathLabel);
  requireNonEmptyString(candidate.provider, `${pathLabel}.provider`);
  validateExternalImageReference(candidate.external, `${pathLabel}.external`);
  requireNullableString(candidate.title, `${pathLabel}.title`);
  requireNullableString(candidate.author, `${pathLabel}.author`);
  validateCandidateThumbnail(
    candidate.thumbnail,
    candidate.previewStatus,
    pathLabel,
    5,
  );
  validateMatchInfo(candidate.match, `${pathLabel}.match`);
  validateLicenseInfo(candidate.license, `${pathLabel}.license`, 5);
  validateOrigins(candidate.origins, `${pathLabel}.origins`, 5);
  validateCandidatePrimaryMatchesOrigin(candidate, pathLabel);
}

function validateCandidate(
  value: unknown,
  pathLabel: string,
  version: 1 | 2 | 3 | 4 | 5 = 5,
): void {
  const candidate = requireRecord(value, pathLabel);
  requireString(candidate.id, `${pathLabel}.id`);
  requireString(candidate.searchId, `${pathLabel}.searchId`);
  requireNonEmptyString(candidate.provider, `${pathLabel}.provider`);
  validateExternalImageReference(candidate.external, `${pathLabel}.external`);
  requireNullableString(candidate.title, `${pathLabel}.title`);
  requireNullableString(candidate.author, `${pathLabel}.author`);
  validateCandidateThumbnail(
    candidate.thumbnail,
    candidate.previewStatus,
    pathLabel,
    version,
  );
  validateMatchInfo(candidate.match, `${pathLabel}.match`);
  validateLicenseInfo(candidate.license, `${pathLabel}.license`, version);
  if (version >= 3) {
    validateOrigins(candidate.origins, `${pathLabel}.origins`, version);
    validateCandidatePrimaryMatchesOrigin(candidate, pathLabel);
    requireNullableFingerprintForV3(candidate.fichaFingerprint, `${pathLabel}.fichaFingerprint`);
  } else {
    requireFichaFingerprint(candidate.fichaFingerprint, `${pathLabel}.fichaFingerprint`);
  }
  requireEnum(candidate.status, CANDIDATE_STATUSES, `${pathLabel}.status`);
  requireNullableString(candidate.discardedAt, `${pathLabel}.discardedAt`);
  requireString(candidate.createdAt, `${pathLabel}.createdAt`);
}

function validateSelection(
  value: unknown,
  pathLabel: string,
  version: 1 | 2 | 3 | 4 | 5 = 5,
): void {
  const selection = requireRecord(value, pathLabel);
  requireString(selection.id, `${pathLabel}.id`);
  requireString(selection.candidateId, `${pathLabel}.candidateId`);
  requireString(selection.searchId, `${pathLabel}.searchId`);
  validateSearchTargetValue(selection.target, `${pathLabel}.target`);
  requireInteger(selection.order, `${pathLabel}.order`, 1);
  requireBoolean(selection.isPrimary, `${pathLabel}.isPrimary`);
  requireEnum(selection.status, SELECTION_STATUSES, `${pathLabel}.status`);
  validateExternalImageReference(selection.original, `${pathLabel}.original`);
  validateLicenseInfo(selection.license, `${pathLabel}.license`, version);
  if (selection.storedFile !== null) {
    validateManagedFileRef(selection.storedFile, `${pathLabel}.storedFile`);
  }
  requireFichaFingerprint(selection.fichaFingerprint, `${pathLabel}.fichaFingerprint`);
  requireString(selection.createdAt, `${pathLabel}.createdAt`);
  requireNullableString(selection.removedAt, `${pathLabel}.removedAt`);
}

function validateOperation(
  value: unknown,
  pathLabel: string,
  version: 1 | 2 | 3 | 4 | 5 = 5,
): void {
  const operation = requireRecord(value, pathLabel);
  requireString(operation.key, `${pathLabel}.key`);
  requireString(operation.action, `${pathLabel}.action`);
  if (version === 1 && !('payloadHash' in operation)) {
    // Formato histórico v1: se normaliza luego con un hash no replayable.
  } else {
    requireSha256Hex(operation.payloadHash, `${pathLabel}.payloadHash`);
  }
  if (operation.requestHash !== undefined && operation.requestHash !== null) {
    requireSha256Hex(operation.requestHash, `${pathLabel}.requestHash`);
  } else if (version >= 3 && operation.action === 'record_exploratory_search') {
    requireSha256Hex(operation.requestHash, `${pathLabel}.requestHash`);
  }
  requireInteger(operation.revision, `${pathLabel}.revision`, 1);
  if (!('result' in operation)) {
    validationFailure(`${pathLabel}.result`, 'es obligatorio.');
  }
  requireString(operation.createdAt, `${pathLabel}.createdAt`);
}

function validateManifestValue(
  value: unknown,
  expectedId?: string,
  options: ValidationOptions = {},
): ImagePreparationManifest {
  const version = options.version ?? 5;
  const manifest = requireRecord(value, 'manifest');
  const expectedSchemaVersion =
    version === 1
      ? LEGACY_IMAGE_PREPARATION_SCHEMA_VERSION
      : version === 2
        ? LEGACY_V2_IMAGE_PREPARATION_SCHEMA_VERSION
        : version === 3
          ? LEGACY_V3_IMAGE_PREPARATION_SCHEMA_VERSION
          : version === 4
            ? LEGACY_V4_IMAGE_PREPARATION_SCHEMA_VERSION
            : IMAGE_PREPARATION_SCHEMA_VERSION;
  if (manifest.schemaVersion !== expectedSchemaVersion) {
    throw new ImagePreparationValidationError(
      `Versión de manifiesto no soportada: ${String(manifest.schemaVersion)}.`,
    );
  }
  requireString(manifest.id, 'manifest.id');
  if (!isPreparationId(manifest.id as string)) {
    throw new ImagePreparationValidationError('El id de preparación es inválido.');
  }
  if (expectedId !== undefined && manifest.id !== expectedId) {
    throw new ImagePreparationValidationError(
      `El manifiesto corresponde a ${manifest.id}, no a ${expectedId}.`,
    );
  }
  validateTarget(manifest.target);
  if (manifest.status !== 'open' && manifest.status !== 'closed') {
    throw new ImagePreparationValidationError('El estado de preparación es inválido.');
  }
  requireInteger(manifest.revision, 'manifest.revision', 0);
  requireNullableFichaFingerprint(manifest.fichaFingerprint, 'manifest.fichaFingerprint');
  requireString(manifest.createdAt, 'manifest.createdAt');
  requireString(manifest.updatedAt, 'manifest.updatedAt');
  requireNullableString(manifest.closedAt, 'manifest.closedAt');
  if (version >= 2 && !('creationIdempotency' in manifest)) {
    validationFailure('manifest.creationIdempotency', 'es obligatorio.');
  }
  if (
    'creationIdempotency' in manifest &&
    manifest.creationIdempotency !== null &&
    manifest.creationIdempotency !== undefined
  ) {
    const creation = requireRecord(manifest.creationIdempotency, 'manifest.creationIdempotency');
    requireString(creation.key, 'manifest.creationIdempotency.key');
    requireSha256Hex(creation.payloadHash, 'manifest.creationIdempotency.payloadHash');
    if (version >= 2 && !('fichaFingerprint' in creation)) {
      validationFailure('manifest.creationIdempotency.fichaFingerprint', 'es obligatorio.');
    }
    if ('fichaFingerprint' in creation) {
      requireNullableFichaFingerprint(
        creation.fichaFingerprint,
        'manifest.creationIdempotency.fichaFingerprint',
      );
    }
  }

  const collectionKeys = ['references', 'searches', 'candidates', 'selections', 'operations'] as const;
  for (const key of collectionKeys) {
    if (!Array.isArray(manifest[key])) validationFailure(`manifest.${key}`, 'debe ser un arreglo.');
  }
  const references = manifest.references as unknown[];
  const searches = manifest.searches as unknown[];
  const candidates = manifest.candidates as unknown[];
  const selections = manifest.selections as unknown[];
  const operations = manifest.operations as unknown[];

  const referenceIds = new Set<string>();
  references.forEach((item, index) => {
    const pathLabel = `manifest.references[${index}]`;
    validateReference(item, pathLabel);
    const reference = item as { id: string };
    if (referenceIds.has(reference.id)) validationFailure(pathLabel, 'id duplicado.');
    referenceIds.add(reference.id);
  });

  const searchIds = new Map<string, string | null>();
  const searchPurposes = new Map<string, string>();
  searches.forEach((item, index) => {
    const pathLabel = `manifest.searches[${index}]`;
    validateSearch(item, pathLabel, version);
    const search = item as {
      id: string;
      purpose: string;
      referenceId: string | null;
      fichaFingerprint: string | null;
      repeatedFromSearchId?: string | null;
    };
    if (searchIds.has(search.id)) validationFailure(pathLabel, 'id duplicado.');
    if (search.referenceId !== null && !referenceIds.has(search.referenceId)) {
      validationFailure(pathLabel, 'referenceId no existe en references.');
    }
    searchIds.set(search.id, search.fichaFingerprint);
    searchPurposes.set(search.id, search.purpose);
  });

  if (version >= 4) {
    searches.forEach((item, index) => {
      const pathLabel = `manifest.searches[${index}]`;
      const search = item as {
        id: string;
        repeatedFromSearchId?: string | null;
      };
      const repeatedFrom = search.repeatedFromSearchId ?? null;
      if (repeatedFrom === null) return;
      if (repeatedFrom === search.id) {
        validationFailure(
          `${pathLabel}.repeatedFromSearchId`,
          'una búsqueda no puede repetirse a sí misma.',
        );
      }
      if (!searchIds.has(repeatedFrom)) {
        validationFailure(
          `${pathLabel}.repeatedFromSearchId`,
          'debe referenciar una búsqueda existente en la misma preparación.',
        );
      }
      if (searchPurposes.get(repeatedFrom) !== 'exploratory') {
        validationFailure(
          `${pathLabel}.repeatedFromSearchId`,
          'debe referenciar una búsqueda exploratoria.',
        );
      }
    });
  }

  const candidateSearchIds = new Map<string, string>();
  candidates.forEach((item, index) => {
    const pathLabel = `manifest.candidates[${index}]`;
    validateCandidate(item, pathLabel, version);
    const candidate = item as { id: string; searchId: string; fichaFingerprint: string | null };
    if (candidateSearchIds.has(candidate.id)) validationFailure(pathLabel, 'id duplicado.');
    if (!searchIds.has(candidate.searchId)) {
      validationFailure(pathLabel, 'searchId no existe en searches.');
    }
    const searchFingerprint = searchIds.get(candidate.searchId) ?? null;
    if (candidate.fichaFingerprint !== searchFingerprint) {
      validationFailure(pathLabel, 'fichaFingerprint no coincide con el de su búsqueda.');
    }
    candidateSearchIds.set(candidate.id, candidate.searchId);
  });

  const selectionIds = new Set<string>();
  selections.forEach((item, index) => {
    const pathLabel = `manifest.selections[${index}]`;
    validateSelection(item, pathLabel, version);
    const selection = item as {
      id: string;
      candidateId: string;
      searchId: string;
      fichaFingerprint: string;
    };
    if (selectionIds.has(selection.id)) validationFailure(pathLabel, 'id duplicado.');
    selectionIds.add(selection.id);
    const candidateSearchId = candidateSearchIds.get(selection.candidateId);
    if (!candidateSearchId) validationFailure(pathLabel, 'candidateId no existe.');
    if (candidateSearchId !== selection.searchId) {
      validationFailure(pathLabel, 'searchId no coincide con el del candidato.');
    }
    if (!searchIds.has(selection.searchId)) {
      validationFailure(pathLabel, 'searchId no existe en searches.');
    }
    if (selection.fichaFingerprint !== searchIds.get(selection.searchId)) {
      validationFailure(pathLabel, 'fichaFingerprint no coincide con el de su búsqueda.');
    }
  });

  const operationKeys = new Set<string>();
  operations.forEach((item, index) => {
    const pathLabel = `manifest.operations[${index}]`;
    validateOperation(item, pathLabel, version);
    const operation = item as { key: string };
    if (operationKeys.has(operation.key)) validationFailure(pathLabel, 'key duplicada.');
    operationKeys.add(operation.key);
  });

  return value as unknown as ImagePreparationManifest;
}

function migrateV4ManifestToV5(
  value: unknown,
  expectedId?: string,
): ImagePreparationManifest {
  const legacy = validateManifestValue(value, expectedId, {
    version: 4,
  }) as unknown as Record<string, unknown> & {
    candidates: Array<Record<string, unknown>>;
  };
  const candidates = legacy.candidates.map((candidate) => ({
    ...candidate,
    origins: (candidate.origins as Array<Record<string, unknown>>).map((origin) => ({
      ...origin,
      previewImageUrl: null,
    })),
  }));
  const v5 = {
    ...legacy,
    schemaVersion: IMAGE_PREPARATION_SCHEMA_VERSION,
    candidates,
  };
  validateManifestValue(v5, expectedId, { version: 5 });
  return v5 as unknown as ImagePreparationManifest;
}

function migrateV3ManifestToV5(
  value: unknown,
  expectedId?: string,
): ImagePreparationManifest {
  const legacy = validateManifestValue(value, expectedId, {
    version: 3,
  }) as unknown as Record<string, unknown> & {
    searches: Array<Record<string, unknown>>;
  };
  const searches = legacy.searches.map((search) => ({
    ...search,
    repeatedFromSearchId: null,
  }));
  const v4 = {
    ...legacy,
    schemaVersion: LEGACY_V4_IMAGE_PREPARATION_SCHEMA_VERSION,
    searches,
  };
  validateManifestValue(v4, expectedId, { version: 4 });
  return migrateV4ManifestToV5(v4, expectedId);
}

function migrateV2ManifestToV5(
  value: unknown,
  expectedId: string | undefined,
  legacySchemaVersion: 1 | 2 = 2,
): ImagePreparationManifest {
  const legacy = validateManifestValue(value, expectedId, {
    version: 2,
  }) as unknown as {
    schemaVersion: number;
    id: string;
    target: ImagePreparationManifest['target'];
    status: ImagePreparationManifest['status'];
    revision: number;
    fichaFingerprint: string | null;
    createdAt: string;
    updatedAt: string;
    closedAt: string | null;
    creationIdempotency: ImagePreparationManifest['creationIdempotency'];
    references: unknown[];
    searches: Array<Record<string, unknown>>;
    candidates: Array<Record<string, unknown>>;
    selections: Array<Record<string, unknown>>;
    operations: Array<Record<string, unknown>>;
  };

  const searchModes = new Map<string, 'text' | 'visual' | 'combined'>();
  const searches = legacy.searches.map((search) => {
    const mode = search.mode as 'text' | 'visual' | 'combined';
    searchModes.set(search.id as string, mode);
    const provider = (search.provider as string | null) ?? null;
    return {
      id: search.id,
      purpose: search.purpose,
      mode,
      text: search.text ?? null,
      referenceId: search.referenceId ?? null,
      target: search.target ?? null,
      provider,
      providers: provider ? [provider] : [],
      fichaFingerprint: search.fichaFingerprint ?? null,
      createdAt: search.createdAt,
      recordOrigin: 'legacy_migrated',
      interpretationStatus: 'incomplete_legacy',
      legacy: {
        schemaVersion: legacySchemaVersion,
        similarity: search.similarity,
        executionMode: search.executionMode ?? null,
      },
      textMatch: null,
      visualSimilarity: null,
      combinedStrategy: null,
      executionMode: null,
    };
  });

  const withVerification = (value: unknown): Record<string, unknown> => {
    const license = value as Record<string, unknown>;
    return {
      status: license.status,
      name: license.name ?? null,
      url: license.url ?? null,
      attribution: license.attribution ?? null,
      verification: 'not_verified',
    };
  };

  const candidates = legacy.candidates.map((candidate) => {
    const external = candidate.external as Record<string, unknown>;
    const mode = searchModes.get(candidate.searchId as string) ?? 'text';
    const match = candidate.match as Record<string, unknown>;
    const license = withVerification(candidate.license);
    return {
      id: candidate.id,
      searchId: candidate.searchId,
      provider: candidate.provider,
      external,
      title: candidate.title ?? null,
      author: candidate.author ?? null,
      thumbnail: candidate.thumbnail,
      previewStatus: 'cached',
      match,
      license,
      origins: [
        {
          provider: candidate.provider,
          providerResultId: external.providerResultId,
          sourcePageUrl: external.sourcePageUrl,
          originalImageUrl: external.originalImageUrl,
          modality: mode,
          match,
          license,
        },
      ],
      status: candidate.status,
      discardedAt: candidate.discardedAt ?? null,
      fichaFingerprint: candidate.fichaFingerprint ?? null,
      createdAt: candidate.createdAt,
    };
  });

  const selections = legacy.selections.map((selection) => ({
    ...selection,
    license: withVerification(selection.license),
  }));

  const v3 = {
    ...legacy,
    schemaVersion: LEGACY_V3_IMAGE_PREPARATION_SCHEMA_VERSION,
    searches,
    candidates,
    selections,
  };
  validateManifestValue(v3, expectedId, { version: 3 });
  return migrateV3ManifestToV5(v3, expectedId);
}

function migrateLegacyManifestV1(
  value: unknown,
  expectedId?: string,
): ImagePreparationManifest {
  const legacy = validateManifestValue(value, expectedId, {
    version: 1,
  }) as unknown as LegacyImagePreparationManifestV1;
  const v2 = {
    ...legacy,
    schemaVersion: LEGACY_V2_IMAGE_PREPARATION_SCHEMA_VERSION,
    creationIdempotency: null,
    operations: legacy.operations.map((operation) => ({
      ...operation,
      payloadHash:
        typeof operation.payloadHash === 'string'
          ? operation.payloadHash
          : legacyOperationPayloadHash(
              operation as unknown as Omit<ImagePreparationOperationRecord, 'payloadHash'>,
            ),
    })),
  };
  validateManifestValue(v2, expectedId, { version: 2 });
  return migrateV2ManifestToV5(v2, expectedId, 1);
}

export function parseImagePreparationManifest(
  raw: string,
  expectedId?: string,
): ParseManifestResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'JSON inválido.',
    };
  }

  if (isRecord(parsed)) {
    if (parsed.schemaVersion === IMAGE_PREPARATION_SCHEMA_VERSION) {
      try {
        return {
          ok: true,
          manifest: validateManifestValue(parsed, expectedId, { version: 5 }),
          migratedFromV1: false,
          migratedFromVersion: 5,
        };
      } catch (v5Error) {
        return {
          ok: false,
          error: v5Error instanceof Error ? v5Error.message : 'Manifiesto v5 inválido.',
        };
      }
    }
    if (parsed.schemaVersion === LEGACY_V4_IMAGE_PREPARATION_SCHEMA_VERSION) {
      try {
        return {
          ok: true,
          manifest: migrateV4ManifestToV5(parsed, expectedId),
          migratedFromV1: false,
          migratedFromVersion: 4,
        };
      } catch (v4Error) {
        return {
          ok: false,
          error: v4Error instanceof Error ? v4Error.message : 'Manifiesto v4 inválido.',
        };
      }
    }
    if (parsed.schemaVersion === LEGACY_V3_IMAGE_PREPARATION_SCHEMA_VERSION) {
      try {
        return {
          ok: true,
          manifest: migrateV3ManifestToV5(parsed, expectedId),
          migratedFromV1: false,
          migratedFromVersion: 3,
        };
      } catch (v3Error) {
        return {
          ok: false,
          error: v3Error instanceof Error ? v3Error.message : 'Manifiesto v3 inválido.',
        };
      }
    }
    if (parsed.schemaVersion === LEGACY_V2_IMAGE_PREPARATION_SCHEMA_VERSION) {
      try {
        return {
          ok: true,
          manifest: migrateV2ManifestToV5(parsed, expectedId, 2),
          migratedFromV1: false,
          migratedFromVersion: 2,
        };
      } catch (v2Error) {
        return {
          ok: false,
          error: v2Error instanceof Error ? v2Error.message : 'Manifiesto v2 inválido.',
        };
      }
    }
    if (parsed.schemaVersion === LEGACY_IMAGE_PREPARATION_SCHEMA_VERSION) {
      try {
        return {
          ok: true,
          manifest: migrateLegacyManifestV1(parsed, expectedId),
          migratedFromV1: true,
          migratedFromVersion: 1,
        };
      } catch (legacyError) {
        return {
          ok: false,
          error:
            legacyError instanceof Error
              ? legacyError.message
              : 'Manifiesto histórico inválido.',
        };
      }
    }
  }

  try {
    validateManifestValue(parsed, expectedId, { version: 5 });
    return {
      ok: false,
      error: 'Manifiesto inválido.',
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Manifiesto inválido.',
    };
  }
}

function isTemporaryManifestFile(name: string): boolean {
  return /^manifest\.json(\.[A-Za-z0-9_-]+)*\.tmp$/.test(name);
}

function referencedFileIds(manifest: ImagePreparationManifest): Set<string> {
  const refs = new Set<string>();
  for (const reference of manifest.references) refs.add(reference.fileId);
  for (const candidate of manifest.candidates) {
    if (candidate.thumbnail) refs.add(candidate.thumbnail.fileId);
  }
  for (const selection of manifest.selections) {
    if (selection.storedFile) refs.add(selection.storedFile.fileId);
  }
  return refs;
}

function isReferencedFile(name: string, refs: Set<string>): boolean {
  if (refs.has(name)) return true;
  const withoutExtension = name.replace(/\.[^.]+$/, '');
  return refs.has(withoutExtension);
}

export function operationPayloadHash(payload: unknown): string {
  return hashCanonicalPayload('image-preparation-operation-v1', payload ?? null);
}

function normalizeDefinitiveSelectionApprovalContext(
  value: unknown,
): DefinitiveSelectionApprovalContext {
  if (!isRecord(value) || !isRecord(value.approval)) {
    throw new ImagePreparationSelectionError(
      'La creación de una selección definitiva requiere contexto de aprobación válido.',
    );
  }
  const approval = value.approval;
  const status = approval.status;
  if (status !== 'not_approved' && status !== 'approved' && status !== 'outdated') {
    throw new ImagePreparationSelectionError('El estado de aprobación es inválido.');
  }
  const approvedFingerprint = approval.approvedFingerprint;
  if (approvedFingerprint !== null) {
    if (
      typeof approvedFingerprint !== 'string' ||
      !FICHA_FINGERPRINT_PATTERN.test(approvedFingerprint)
    ) {
      throw new ImagePreparationSelectionError(
        'El fingerprint aprobado tiene formato inválido.',
      );
    }
  }
  const approvedAt = approval.approvedAt;
  if (approvedAt !== null && typeof approvedAt !== 'string') {
    throw new ImagePreparationSelectionError('approvedAt es inválido.');
  }
  const currentFichaFingerprint = value.currentFichaFingerprint;
  if (currentFichaFingerprint !== null) {
    if (
      typeof currentFichaFingerprint !== 'string' ||
      !FICHA_FINGERPRINT_PATTERN.test(currentFichaFingerprint)
    ) {
      throw new ImagePreparationSelectionError(
        'El fingerprint actual de la ficha tiene formato inválido.',
      );
    }
  }
  return {
    approval: {
      status,
      approvedFingerprint,
      approvedAt,
    },
    currentFichaFingerprint,
  };
}

function createPayloadHash(
  input: CreateImagePreparationInput,
  normalizedFingerprint: string | null,
): string {
  return hashCanonicalPayload('image-preparation-create-v1', {
    target: input.target,
    fichaFingerprint: normalizedFingerprint,
  });
}

function toStorageError(error: unknown, context: string): ImagePreparationStorageError {
  if (error instanceof ImagePreparationStorageError) return error;
  const normalized = normalizeStorageError(error);
  return new ImagePreparationStorageError(
    `${context}: ${normalized.message}`,
    normalized.code ?? null,
  );
}

function isSafeLeafName(name: string): boolean {
  return (
    name.length > 0 &&
    name !== '.' &&
    name !== '..' &&
    !name.includes('/') &&
    !name.includes('\\') &&
    !name.includes('\0')
  );
}

/**
 * Local single-process image preparation store.
 *
 * Locks are in-memory; the importer must run as one Node instance per
 * IMPORTADOR_DATA_DIR/IMPORTADOR_IMAGES_DIR pair. ImportadorDraftStore holds
 * the process-wide instance lock for the importer data directory.
 */
function normalizeCandidateInput(input: AddImageCandidateInput): AddImageCandidateInput {
  const origins = [...input.origins]
    .map((origin) => ({
      ...origin,
      match: { ...origin.match, labels: [...origin.match.labels] },
      license: { ...origin.license },
    }))
    .sort((a, b) => compareOriginKeys(a, b));
  const normalized: AddImageCandidateInput = {
    ...input,
    external: { ...input.external },
    thumbnail: input.thumbnail ? { ...input.thumbnail } : null,
    match: { ...input.match, labels: [...input.match.labels] },
    license: { ...input.license },
    origins,
  };
  validateCandidateInput(normalized, 'candidate');
  return normalized;
}

function buildStoredCandidate(
  input: AddImageCandidateInput,
  meta: {
    id: string;
    searchId: string;
    fichaFingerprint: string | null;
    createdAt: string;
  },
): ImagePreparationCandidate {
  return {
    id: meta.id,
    searchId: meta.searchId,
    provider: input.provider,
    external: { ...input.external },
    title: input.title,
    author: input.author,
    thumbnail: input.thumbnail ? { ...input.thumbnail } : null,
    previewStatus: input.previewStatus,
    match: { ...input.match, labels: [...input.match.labels] },
    license: { ...input.license },
    origins: input.origins.map((origin) => ({
      ...origin,
      match: { ...origin.match, labels: [...origin.match.labels] },
      license: { ...origin.license },
    })),
    status: 'available',
    discardedAt: null,
    fichaFingerprint: meta.fichaFingerprint,
    createdAt: meta.createdAt,
  };
}

function assertSearchRepeatRelation(
  searches: readonly ImagePreparationSearch[],
  searchId: string,
  repeatedFromSearchId: string | null,
  pathLabel = 'search',
): void {
  if (repeatedFromSearchId === null) return;
  if (typeof repeatedFromSearchId !== 'string' || repeatedFromSearchId.trim().length === 0) {
    validationFailure(`${pathLabel}.repeatedFromSearchId`, 'debe ser texto no vacío o null.');
  }
  if (repeatedFromSearchId === searchId) {
    validationFailure(
      `${pathLabel}.repeatedFromSearchId`,
      'una búsqueda no puede repetirse a sí misma.',
    );
  }
  const source = searches.find((item) => item.id === repeatedFromSearchId);
  if (!source) {
    validationFailure(
      `${pathLabel}.repeatedFromSearchId`,
      'debe referenciar una búsqueda existente en la misma preparación.',
    );
  }
  if (source.purpose !== 'exploratory') {
    validationFailure(
      `${pathLabel}.repeatedFromSearchId`,
      'debe referenciar una búsqueda exploratoria.',
    );
  }
}

function buildCurrentSearch(
  id: string,
  fields: {
    purpose: AddImageSearchInput['purpose'];
    mode: AddImageSearchInput['mode'];
    text: string | null;
    textMatch: AddImageSearchInput['textMatch'];
    referenceId: string | null;
    visualSimilarity: AddImageSearchInput['visualSimilarity'];
    combinedStrategy: AddImageSearchInput['combinedStrategy'];
    target: ImageSearchTarget | null;
    provider: string | null;
    providers: string[];
    executionMode: AddImageSearchInput['executionMode'];
    fichaFingerprint: string | null;
    repeatedFromSearchId: string | null;
    createdAt: string;
  },
): ImagePreparationSearch {
  const search = {
    id,
    purpose: fields.purpose,
    mode: fields.mode,
    text: fields.text,
    textMatch: fields.textMatch ?? null,
    referenceId: fields.referenceId,
    visualSimilarity: fields.visualSimilarity ?? null,
    combinedStrategy: fields.combinedStrategy ?? null,
    target: fields.target,
    provider: fields.provider,
    providers: fields.providers,
    executionMode: fields.executionMode,
    fichaFingerprint: fields.fichaFingerprint,
    repeatedFromSearchId: fields.repeatedFromSearchId,
    createdAt: fields.createdAt,
    recordOrigin: 'current' as const,
    interpretationStatus: 'complete' as const,
  };
  validateSearch(search, 'search', 5);
  return search as unknown as ImagePreparationSearch;
}

@Injectable()
export class ImagePreparationStore {
  private readonly rootDir: string;
  private readonly defaultThumbnailTtlMs: number;
  private readonly defaultTemporaryTtlMs: number;
  private readonly defaultClosedRetentionMs: number;
  private readonly locks = new Map<string, Promise<void>>();

  constructor(
    private readonly config: ConfigService,
    @Optional() private readonly fileSystem: PreparationFileSystem = nodePreparationFileSystem,
  ) {
    const configured = config.get<string>('IMPORTADOR_IMAGES_DIR');
    this.rootDir = path.resolve(
      configured && configured.trim()
        ? configured
        : path.join(process.cwd(), 'data', 'importador-images'),
    );
    this.defaultThumbnailTtlMs = readConfigNumber(
      config,
      'IMPORTADOR_IMAGES_THUMBNAIL_TTL_MS',
      DEFAULT_THUMBNAIL_TTL_MS,
    );
    this.defaultTemporaryTtlMs = readConfigNumber(
      config,
      'IMPORTADOR_IMAGES_TEMP_TTL_MS',
      DEFAULT_TEMPORARY_TTL_MS,
    );
    this.defaultClosedRetentionMs = readConfigNumber(
      config,
      'IMPORTADOR_IMAGES_CLOSED_RETENTION_MS',
      DEFAULT_CLOSED_RETENTION_MS,
    );
  }

  getRootDir(): string {
    return this.rootDir;
  }

  async createPreparation(
    input: CreateImagePreparationInput,
    options: { idempotencyKey?: string; now?: Date } = {},
  ): Promise<ImagePreparationManifest> {
    validateTarget(input.target);
    const normalizedFingerprint =
      input.fichaFingerprint === undefined || input.fichaFingerprint === null
        ? null
        : input.fichaFingerprint.trim();
    if (normalizedFingerprint !== null) {
      requireFichaFingerprint(normalizedFingerprint, 'fichaFingerprint');
    }
    const payloadHash = createPayloadHash(input, normalizedFingerprint);
    const idempotencyKey = options.idempotencyKey?.trim();
    if (options.idempotencyKey !== undefined && !idempotencyKey) {
      throw new ImagePreparationValidationError('idempotencyKey no puede estar vacío.');
    }
    const id = idempotencyKey
      ? stablePrefixedId('prep', idempotencyKey)
      : `prep_${randomUUID()}`;
    this.assertPreparationId(id);

    return this.withLock(id, async () => {
      const dir = this.preparationDir(id);
      const exists = await this.pathExists(dir);
      if (exists) {
        if (!idempotencyKey) {
          throw new ImagePreparationValidationError(
            `Ya existe un directorio para la preparación ${id}.`,
          );
        }
        let existing: ImagePreparationManifest;
        try {
          existing = await this.loadManifestUnlocked(id);
        } catch (error) {
          if (error instanceof ImagePreparationNotFoundError) {
            throw new ImagePreparationValidationError(
              `Ya existe un directorio para la preparación ${id}.`,
            );
          }
          throw error;
        }
        const creation = existing.creationIdempotency;
        if (
          !creation ||
          creation.key !== idempotencyKey ||
          creation.payloadHash !== payloadHash ||
          creation.fichaFingerprint !== normalizedFingerprint ||
          targetKey(existing.target) !== targetKey(input.target)
        ) {
          throw new ImagePreparationIdempotencyConflictError(idempotencyKey);
        }
        return cloneManifest(existing);
      }

      const now = isoNow(options.now);
      const manifest: ImagePreparationManifest = {
        schemaVersion: IMAGE_PREPARATION_SCHEMA_VERSION,
        id,
        target: { ...input.target },
        status: 'open',
        revision: 0,
        fichaFingerprint: normalizedFingerprint,
        createdAt: now,
        updatedAt: now,
        closedAt: null,
        creationIdempotency: idempotencyKey
          ? {
              key: idempotencyKey,
              payloadHash,
              fichaFingerprint: normalizedFingerprint,
            }
          : null,
        references: [],
        searches: [],
        candidates: [],
        selections: [],
        operations: [],
      };

      try {
        await this.ensurePreparationDirectories(id);
        await this.writeManifestAtomic(id, manifest);
      } catch (error) {
        await this.fileSystem
          .rm(dir, { recursive: true, force: true })
          .catch(() => undefined);
        throw toStorageError(error, 'No se pudo crear la preparación');
      }
      return cloneManifest(manifest);
    });
  }

  async getPreparation(id: string): Promise<ImagePreparationManifest> {
    this.assertPreparationId(id);
    return this.withLock(id, async () => {
      const manifest = await this.loadManifestUnlocked(id);
      return cloneManifest(manifest);
    });
  }

  /**
   * Lectura estrictamente no mutante de la preparación determinista de un
   * borrador. No crea raíz, directorios ni manifiestos; no persiste
   * migraciones, no repara/quarantena archivos ni incrementa revisión u
   * operaciones. Un manifiesto legacy v1/v2/v3 válido se convierte a v4
   * únicamente en memoria. Si el principal está corrupto o falta junto a un
   * backup, se informa corrupción sin tocar disco.
   */
  async readDraftPreparation(
    draftId: string,
  ): Promise<ImagePreparationManifest | null> {
    if (typeof draftId !== 'string' || draftId.trim().length === 0) {
      throw new ImagePreparationValidationError('draftId es obligatorio.');
    }
    const id = stablePrefixedId('prep', `draft-preparation:${draftId}`);
    this.assertPreparationId(id);
    return this.withLock(id, async () => {
      try {
        const loaded = await this.loadManifestInternal(id, false);
        if (loaded.needsRecovery) {
          throw new ImagePreparationCorruptionError(id);
        }
        if (
          loaded.manifest.target.kind !== 'draft' ||
          loaded.manifest.target.draftId !== draftId
        ) {
          throw new ImagePreparationStorageError(
            'La preparación existente no corresponde al borrador solicitado.',
          );
        }
        return cloneManifest(loaded.manifest);
      } catch (error) {
        if (error instanceof ImagePreparationNotFoundError) return null;
        throw error;
      }
    });
  }

  /**
   * Registra de forma atómica una miniatura WebP ya normalizada y validada.
   * Reutiliza lock, idempotencia, revisión optimista y escritura atómica del
   * manifiesto. Bajo el lock valida pertenencia draft -> búsqueda exploratoria
   * -> candidato, rechaza candidatos descartados y no sobrescribe miniaturas
   * existentes cuya integridad no coincida.
   */
  async cacheCandidateThumbnail(
    draftId: string,
    searchId: string,
    candidateId: string,
    input: CacheCandidateThumbnailInput,
    options: PreparationMutationOptions,
  ): Promise<PreparationMutationResult<CachedCandidateThumbnailResult>> {
    if (typeof draftId !== 'string' || draftId.trim().length === 0) {
      throw new ImagePreparationValidationError('draftId es obligatorio.');
    }
    if (typeof searchId !== 'string' || searchId.trim().length === 0) {
      throw new ImagePreparationValidationError('searchId es obligatorio.');
    }
    if (typeof candidateId !== 'string' || candidateId.trim().length === 0) {
      throw new ImagePreparationValidationError('candidateId es obligatorio.');
    }
    if (
      !input ||
      !Buffer.isBuffer(input.bytes) ||
      input.bytes.length === 0 ||
      input.bytes.length > MAX_PREVIEW_OUTPUT_BYTES ||
      input.mime !== PREVIEW_OUTPUT_MIME ||
      !Number.isInteger(input.width) ||
      !Number.isInteger(input.height) ||
      input.width < 1 ||
      input.width > MAX_PREVIEW_THUMBNAIL_WIDTH ||
      input.height < 1 ||
      input.height > MAX_PREVIEW_THUMBNAIL_HEIGHT
    ) {
      throw new ImagePreparationValidationError(
        'La miniatura a almacenar no cumple el contrato WebP normalizado.',
      );
    }
    const normalizedDraftId = draftId.trim();
    const normalizedSearchId = searchId.trim();
    const normalizedCandidateId = candidateId.trim();
    let normalizedSelection: ImagePreviewOriginSelection | null = null;
    if (input.originSelection !== undefined && input.originSelection !== null) {
      const selection = input.originSelection;
      if (
        !selection ||
        typeof selection.provider !== 'string' ||
        typeof selection.providerResultId !== 'string' ||
        !['text', 'visual', 'combined'].includes(selection.modality)
      ) {
        throw new ImagePreparationValidationError(
          'La selección de origen de previsualización es inválida.',
        );
      }
      const provider = selection.provider.trim();
      const providerResultId = selection.providerResultId.trim();
      if (!provider || !providerResultId) {
        throw new ImagePreparationValidationError(
          'La selección de origen de previsualización es inválida.',
        );
      }
      normalizedSelection = {
        provider,
        providerResultId,
        modality: selection.modality,
      };
    }
    const id = stablePrefixedId('prep', `draft-preparation:${normalizedDraftId}`);
    this.assertPreparationId(id);
    const sha256 = createHash('sha256').update(input.bytes).digest('hex');
    const fileId = `thumb_${sha256}`;
    const fileName = `${fileId}.webp`;
    let createdFilePath: string | null = null;

    try {
      return await this.mutatePreparation(
        id,
        {
          ...options,
          action: 'cache_candidate_thumbnail',
          payload: candidateThumbnailOperationPayload(
            normalizedDraftId,
            normalizedSearchId,
            normalizedCandidateId,
            normalizedSelection,
          ),
        },
        async (draft) => {
          if (
            draft.target.kind !== 'draft' ||
            draft.target.draftId !== normalizedDraftId
          ) {
            throw new ImagePreparationSearchNotFoundError(normalizedSearchId);
          }
          const search = draft.searches.find(
            (item) => item.id === normalizedSearchId,
          );
          if (!search || search.purpose !== 'exploratory') {
            throw new ImagePreparationSearchNotFoundError(normalizedSearchId);
          }
          const candidate = draft.candidates.find(
            (item) =>
              item.id === normalizedCandidateId && item.searchId === search.id,
          );
          if (!candidate) {
            throw new ImagePreparationCandidateNotFoundError(
              normalizedCandidateId,
            );
          }
          if (candidate.status === 'discarded') {
            throw new ImagePreparationCandidateAlreadyDiscardedError(
              normalizedCandidateId,
            );
          }
          const dir = this.preparationDir(id);
          await this.assertSafePath(dir);
          const cacheDir = joinSafePath(dir, 'cache');
          const thumbsDir = joinSafePath(cacheDir, 'thumbs');
          await this.ensureSafeDirectory(dir);
          await this.ensureSafeDirectory(cacheDir);
          await this.ensureSafeDirectory(thumbsDir);
          const now = isoNow(options.now);

          if (candidate.previewStatus === 'cached') {
            if (!candidate.thumbnail) {
              throw new ImagePreparationStorageError(
                'La miniatura almacenada no tiene referencia válida.',
              );
            }
            await this.readVerifiedThumbnailBytes(dir, candidate.thumbnail);
            return {
              searchId: normalizedSearchId,
              candidateId: normalizedCandidateId,
              previewStatus: 'cached' as const,
              thumbnail: { ...candidate.thumbnail },
              width: input.width,
              height: input.height,
              cachedExisting: true,
              generatedAt: now,
            };
          }
          if (candidate.thumbnail !== null) {
            throw new ImagePreparationStorageError(
              'El candidato tiene una miniatura inconsistente con su estado.',
            );
          }

          const targetPath = joinSafePath(thumbsDir, fileName);
          await this.assertSafePath(targetPath);
          let cachedExistingFile = false;
          const existing = await this.lstatIfExists(targetPath);
          if (existing) {
            if (existing.isSymbolicLink() || !existing.isFile()) {
              throw new ImagePreparationStorageError(
                'La ruta de miniatura existente no es un archivo regular seguro.',
              );
            }
            const existingBytes = await this.readRegularFileBytesSafe(targetPath);
            const existingSha = createHash('sha256')
              .update(existingBytes)
              .digest('hex');
            if (
              existingBytes.length !== input.bytes.length ||
              existingSha !== sha256
            ) {
              throw new ImagePreparationStorageError(
                'La miniatura existente no coincide con su integridad esperada.',
              );
            }
            cachedExistingFile = true;
          } else {
            createdFilePath = targetPath;
            await this.writeBytesAtomic(targetPath, input.bytes);
            const readBack = await this.readRegularFileBytesSafe(targetPath);
            if (
              readBack.length !== input.bytes.length ||
              createHash('sha256').update(readBack).digest('hex') !== sha256
            ) {
              throw new ImagePreparationStorageError(
                'La miniatura recién escrita no superó la verificación de integridad.',
              );
            }
          }
          const ref: ManagedImageFileRef = {
            fileId,
            mime: input.mime,
            size: input.bytes.length,
            sha256,
          };
          candidate.thumbnail = ref;
          candidate.previewStatus = 'cached';
          return {
            searchId: normalizedSearchId,
            candidateId: normalizedCandidateId,
            previewStatus: 'cached' as const,
            thumbnail: { ...ref },
            width: input.width,
            height: input.height,
            cachedExisting: cachedExistingFile,
            generatedAt: now,
          };
        },
      );
    } catch (error) {
      if (createdFilePath !== null) {
        // La limpieza verifica el manifiesto actual antes de borrar: si el
        // rename del manifiesto se completó y ya referencia la miniatura, se
        // conserva; si el manifiesto anterior sigue vigente, se elimina el
        // archivo propio no referenciado.
        await this.cleanupOwnedThumbnailFile(
          id,
          createdFilePath,
          input.bytes.length,
          sha256,
        ).catch(() => undefined);
      }
      throw error;
    }
  }

  /**
   * Lectura no mutante de una miniatura cacheada. Verifica pertenencia,
   * referencia, ruta segura, tamaño y SHA-256 antes de devolver los bytes.
   * Devuelve null si el candidato todavía no tiene miniatura (`not_downloaded`).
   */
  async readCandidateThumbnail(
    draftId: string,
    searchId: string,
    candidateId: string,
  ): Promise<StoredCandidateThumbnail | null> {
    if (typeof draftId !== 'string' || draftId.trim().length === 0) {
      throw new ImagePreparationValidationError('draftId es obligatorio.');
    }
    if (typeof searchId !== 'string' || searchId.trim().length === 0) {
      throw new ImagePreparationValidationError('searchId es obligatorio.');
    }
    if (typeof candidateId !== 'string' || candidateId.trim().length === 0) {
      throw new ImagePreparationValidationError('candidateId es obligatorio.');
    }
    const normalizedDraftId = draftId.trim();
    const normalizedSearchId = searchId.trim();
    const normalizedCandidateId = candidateId.trim();
    const id = stablePrefixedId('prep', `draft-preparation:${normalizedDraftId}`);
    this.assertPreparationId(id);
    return this.withLock(id, async () => {
      let manifest: ImagePreparationManifest;
      try {
        const loaded = await this.loadManifestInternal(id, false);
        if (loaded.needsRecovery) {
          throw new ImagePreparationCorruptionError(id);
        }
        if (
          loaded.manifest.target.kind !== 'draft' ||
          loaded.manifest.target.draftId !== normalizedDraftId
        ) {
          throw new ImagePreparationStorageError(
            'La preparación existente no corresponde al borrador solicitado.',
          );
        }
        manifest = loaded.manifest;
      } catch (error) {
        if (error instanceof ImagePreparationNotFoundError) return null;
        throw error;
      }
      const search = manifest.searches.find(
        (item) => item.id === normalizedSearchId && item.purpose === 'exploratory',
      );
      if (!search) throw new ImagePreparationSearchNotFoundError(normalizedSearchId);
      const candidate = manifest.candidates.find(
        (item) =>
          item.id === normalizedCandidateId && item.searchId === search.id,
      );
      if (!candidate) {
        throw new ImagePreparationCandidateNotFoundError(normalizedCandidateId);
      }
      if (candidate.previewStatus !== 'cached' || !candidate.thumbnail) {
        return null;
      }
      const bytes = await this.readVerifiedThumbnailBytes(
        this.preparationDir(id),
        candidate.thumbnail,
      );
      return {
        searchId: normalizedSearchId,
        candidateId: normalizedCandidateId,
        previewStatus: 'cached',
        thumbnail: { ...candidate.thumbnail },
        bytes,
      };
    });
  }

  async getOrCreateDraftPreparation(draftId: string): Promise<ImagePreparationManifest> {
    if (typeof draftId !== 'string' || draftId.trim().length === 0) {
      throw new ImagePreparationValidationError('draftId es obligatorio.');
    }
    const id = stablePrefixedId('prep', `draft-preparation:${draftId}`);
    this.assertPreparationId(id);
    return this.withLock(id, async () => {
      try {
        const existing = await this.loadManifestUnlocked(id);
        this.assertDraftPreparationTarget(existing, draftId);
        return cloneManifest(existing);
      } catch (error) {
        if (!(error instanceof ImagePreparationNotFoundError)) throw error;
      }

      await this.ensureRootDirectory();
      const now = isoNow();
      const manifest: ImagePreparationManifest = {
        schemaVersion: IMAGE_PREPARATION_SCHEMA_VERSION,
        id,
        target: { kind: 'draft', draftId },
        status: 'open',
        revision: 0,
        fichaFingerprint: null,
        createdAt: now,
        updatedAt: now,
        closedAt: null,
        creationIdempotency: {
          key: `draft-preparation:${draftId}`,
          payloadHash: createPayloadHash(
            { target: { kind: 'draft', draftId }, fichaFingerprint: null },
            null,
          ),
          fichaFingerprint: null,
        },
        references: [],
        searches: [],
        candidates: [],
        selections: [],
        operations: [],
      };
      const tempDir = joinSafePath(
        this.rootDir,
        `.creating-${id}-${randomUUID()}`,
      );
      let published = false;
      try {
        await this.ensureSafeDirectory(tempDir);
        for (const parts of [
          ['references'],
          ['cache'],
          ['cache', 'thumbs'],
          ['selected'],
          ['searches'],
        ] as const) {
          await this.ensureSafeDirectory(joinSafePath(tempDir, ...parts));
        }
        await this.writeBytesAtomic(
          joinSafePath(tempDir, MANIFEST_FILE),
          Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'),
        );
        const finalDir = this.preparationDir(id);
        await this.assertSafePath(finalDir);
        try {
          await this.fileSystem.rename(tempDir, finalDir);
          published = true;
        } catch (error) {
          if (isErrno(error, 'EEXIST') || isErrno(error, 'ENOTEMPTY')) {
            await this.removeOwnedTempDirectory(tempDir);
            const winner = await this.loadManifestUnlocked(id);
            this.assertDraftPreparationTarget(winner, draftId);
            return cloneManifest(winner);
          }
          throw error;
        }
        try {
          await this.fileSystem.syncDirectory(this.rootDir);
        } catch (syncError) {
          if (!isUnsupportedDirectoryFsyncError(syncError)) {
            const normalized = normalizeStorageError(syncError);
            throw new ImagePreparationDurabilityError(
              `La preparación fue publicada, pero no se pudo confirmar la durabilidad del directorio: ${normalized.message}`,
              normalized.code ?? null,
              finalDir,
            );
          }
        }
        return cloneManifest(manifest);
      } catch (error) {
        if (!published) await this.removeOwnedTempDirectory(tempDir);
        throw error;
      }
    });
  }

  private assertDraftPreparationTarget(
    manifest: ImagePreparationManifest,
    draftId: string,
  ): void {
    if (manifest.target.kind !== 'draft' || manifest.target.draftId !== draftId) {
      throw new ImagePreparationStorageError(
        'La preparación existente no corresponde al borrador solicitado.',
      );
    }
  }

  private async removeOwnedTempDirectory(tempDir: string): Promise<void> {
    const base = path.basename(tempDir);
    if (!base.startsWith('.creating-') || !isSafeLeafName(base)) return;
    try {
      await this.assertSafePath(tempDir);
      const info = await this.lstatIfExists(tempDir);
      if (!info || info.isSymbolicLink() || !info.isDirectory()) return;
      await this.assertTreeHasNoSymlinks(tempDir);
      await this.fileSystem.rm(tempDir, { recursive: true, force: false });
      await this.fileSystem.syncDirectory(this.rootDir);
    } catch {
      // Best-effort cleanup of our own temporary directory.
    }
  }

  async mutatePreparation<T>(
    id: string,
    options: PreparationMutationOptions,
    mutator: (manifest: ImagePreparationManifest) => T | Promise<T>,
  ): Promise<PreparationMutationResult<T>> {
    return this.mutatePreparationInternal(id, options, mutator, false);
  }

  private async mutatePreparationInternal<T>(
    id: string,
    options: PreparationMutationOptions,
    mutator: (
      manifest: ImagePreparationManifest,
      resolvedApproval?: DefinitiveSelectionApprovalContext,
    ) => T | Promise<T>,
    allowSelectionChanges: boolean,
    approvalResolver?: (
      manifest: ImagePreparationManifest,
    ) => Promise<DefinitiveSelectionApprovalContext | null>,
    approvalPayloadBuilder?: (
      context: DefinitiveSelectionApprovalContext,
    ) => unknown,
  ): Promise<PreparationMutationResult<T>> {
    this.assertPreparationId(id);
    if (!Number.isInteger(options.expectedRevision) || options.expectedRevision < 0) {
      throw new ImagePreparationValidationError('expectedRevision debe ser un entero >= 0.');
    }
    const action = options.action ?? 'mutate';
    const idempotencyKey = options.idempotencyKey?.trim();
    if (options.idempotencyKey !== undefined && !idempotencyKey) {
      throw new ImagePreparationValidationError('idempotencyKey no puede estar vacío.');
    }
    if (idempotencyKey) {
      const hasExplicitPayload =
        Object.prototype.hasOwnProperty.call(options, 'payload') &&
        options.payload !== undefined;
      if (!hasExplicitPayload && !approvalPayloadBuilder) {
        throw new ImagePreparationIdempotencyPayloadRequiredError(action);
      }
    }

    return this.withLock(id, async () => {
      const current = await this.loadManifestUnlocked(id);
      let resolvedApproval: DefinitiveSelectionApprovalContext | undefined;
      if (approvalResolver) {
        const rawApproval = await approvalResolver(current);
        if (!rawApproval) {
          throw new ImagePreparationSelectionError(
            'No existe una aprobación de ficha vigente para esta preparación.',
          );
        }
        resolvedApproval = normalizeDefinitiveSelectionApprovalContext(rawApproval);
      }
      const payload = approvalPayloadBuilder
        ? approvalPayloadBuilder(resolvedApproval!)
        : options.payload;
      const payloadHash = operationPayloadHash(payload);
      if (idempotencyKey) {
        const existingOperation = current.operations.find(
          (operation) => operation.key === idempotencyKey,
        );
        if (existingOperation) {
          if (
            existingOperation.action !== action ||
            existingOperation.payloadHash !== payloadHash
          ) {
            throw new ImagePreparationIdempotencyConflictError(idempotencyKey);
          }
          return {
            manifest: cloneManifest(current),
            result: existingOperation.result as T,
            replayed: true,
          };
        }
      }
      if (current.status !== 'open') {
        throw new ImagePreparationClosedError(id);
      }
      if (current.revision !== options.expectedRevision) {
        throw new ImagePreparationRevisionConflictError(
          options.expectedRevision,
          current.revision,
        );
      }

      const draft = cloneManifest(current);
      const selectionsBefore = JSON.stringify(current.selections);
      const result = await mutator(draft, resolvedApproval);
      if (
        !allowSelectionChanges &&
        JSON.stringify(draft.selections) !== selectionsBefore
      ) {
        throw new ImagePreparationSelectionError(
          'Las selecciones definitivas deben crearse o modificarse mediante DefinitiveSelectionService con aprobación vigente.',
        );
      }
      draft.revision = current.revision + 1;
      draft.updatedAt = isoNow(options.now);
      if (idempotencyKey) {
        const operation: ImagePreparationOperationRecord = {
          key: idempotencyKey,
          action,
          payloadHash,
          ...(options.requestHash !== undefined
            ? { requestHash: options.requestHash }
            : {}),
          revision: draft.revision,
          result: result === undefined ? null : result,
          createdAt: draft.updatedAt,
        };
        draft.operations.push(operation);
        if (draft.operations.length > MAX_STORED_OPERATIONS) {
          draft.operations = draft.operations.slice(-MAX_STORED_OPERATIONS);
        }
      }
      await this.writeManifestAtomic(id, draft);
      return {
        manifest: cloneManifest(draft),
        result,
        replayed: false,
      };
    });
  }

  async recordSearch(
    id: string,
    input: AddImageSearchInput,
    options: PreparationMutationOptions,
  ): Promise<PreparationMutationResult<ImagePreparationSearch>> {
    if (!SEARCH_PURPOSES.has(input.purpose)) {
      throw new ImagePreparationValidationError('purpose de búsqueda inválido.');
    }
    if (!SEARCH_MODES.has(input.mode)) {
      throw new ImagePreparationValidationError('mode de búsqueda inválido.');
    }
    if (
      input.textMatch !== undefined &&
      input.textMatch !== null &&
      !TEXT_MATCH_STRATEGIES.has(input.textMatch)
    ) {
      throw new ImagePreparationValidationError('textMatch de búsqueda inválido.');
    }
    if (
      input.visualSimilarity !== undefined &&
      input.visualSimilarity !== null &&
      !VISUAL_SIMILARITY_MODES.has(input.visualSimilarity)
    ) {
      throw new ImagePreparationValidationError('visualSimilarity de búsqueda inválida.');
    }
    if (
      input.combinedStrategy !== undefined &&
      input.combinedStrategy !== null &&
      !COMBINED_STRATEGIES.has(input.combinedStrategy)
    ) {
      throw new ImagePreparationValidationError('combinedStrategy de búsqueda inválida.');
    }
    if (
      input.executionMode !== undefined &&
      input.executionMode !== null &&
      !EXECUTION_MODES.has(input.executionMode)
    ) {
      throw new ImagePreparationValidationError('executionMode de búsqueda inválido.');
    }
    const normalizedFichaFingerprint = input.fichaFingerprint ?? null;
    if (normalizedFichaFingerprint !== null) {
      requireFichaFingerprint(normalizedFichaFingerprint, 'fichaFingerprint');
    }
    const normalizedTarget = input.target ? normalizeSearchTarget(input.target) : null;
    const provider = input.provider?.trim() || null;
    const normalizedRepeatedFrom =
      input.repeatedFromSearchId === undefined || input.repeatedFromSearchId === null
        ? null
        : input.repeatedFromSearchId.trim();
    if (normalizedRepeatedFrom !== null && normalizedRepeatedFrom.length === 0) {
      throw new ImagePreparationValidationError('repeatedFromSearchId no puede estar vacío.');
    }
    const searchFields = {
      purpose: input.purpose,
      mode: input.mode,
      text: input.text?.trim() || null,
      textMatch: input.textMatch ?? null,
      referenceId: input.referenceId?.trim() || null,
      visualSimilarity: input.visualSimilarity ?? null,
      combinedStrategy: input.combinedStrategy ?? null,
      target: normalizedTarget,
      provider,
      providers: provider ? [provider] : [],
      executionMode: input.executionMode ?? null,
      fichaFingerprint: normalizedFichaFingerprint,
      repeatedFromSearchId: normalizedRepeatedFrom,
    };
    // Validate full current-mode coherence before entering the mutation.
    buildCurrentSearch('search_validation', {
      ...searchFields,
      executionMode: searchFields.executionMode as AddImageSearchInput['executionMode'],
      createdAt: isoNow(options.now),
    });
    return this.mutatePreparation(
      id,
      {
        ...options,
        action: options.action ?? 'record_search',
        payload: searchFields,
      },
      (draft) => {
        const now = isoNow(options.now);
        const searchId = options.idempotencyKey
          ? stablePrefixedId('search', `${id}:${options.idempotencyKey}`)
          : `search_${randomUUID()}`;
        if (draft.searches.some((item) => item.id === searchId)) {
          throw new ImagePreparationValidationError('Búsqueda duplicada.');
        }
        assertSearchRepeatRelation(
          draft.searches,
          searchId,
          normalizedRepeatedFrom,
        );
        const search = buildCurrentSearch(searchId, {
          ...searchFields,
          executionMode: searchFields.executionMode,
          createdAt: now,
        });
        draft.searches.push(search);
        return search;
      },
    );
  }

  async recordCandidates(
    id: string,
    searchId: string,
    inputs: AddImageCandidateInput[],
    options: PreparationMutationOptions,
  ): Promise<PreparationMutationResult<{ addedIds: string[]; skippedIds: string[] }>> {
    const normalizedInputs = inputs.map((input) => normalizeCandidateInput(input));
    for (const input of normalizedInputs) {
      if (input.external.provider !== input.provider) {
        throw new ImagePreparationValidationError(
          'external.provider debe coincidir con provider del candidato.',
        );
      }
    }
    return this.mutatePreparation(
      id,
      {
        ...options,
        action: options.action ?? 'record_candidates',
        payload: { searchId, candidates: normalizedInputs },
      },
      (draft) => {
        const search = draft.searches.find((item) => item.id === searchId);
        if (!search) {
          throw new ImagePreparationValidationError(`Búsqueda no encontrada: ${searchId}.`);
        }
        const now = isoNow(options.now);
        const addedIds: string[] = [];
        const skippedIds: string[] = [];
        for (const input of normalizedInputs) {
          if (input.provider !== search.provider) {
            throw new ImagePreparationValidationError(
              'El proveedor del candidato no coincide con el de la búsqueda.',
            );
          }
          const candidateId = stablePrefixedId(
            'cand',
            `${searchId}:${input.provider}:${input.external.providerResultId}`,
          );
          if (draft.candidates.some((candidate) => candidate.id === candidateId)) {
            skippedIds.push(candidateId);
            continue;
          }
          draft.candidates.push(
            buildStoredCandidate(input, {
              id: candidateId,
              searchId,
              fichaFingerprint: search.fichaFingerprint,
              createdAt: now,
            }),
          );
          addedIds.push(candidateId);
        }
        return { addedIds, skippedIds };
      },
    );
  }

  async findOperation(
    id: string,
    idempotencyKey: string,
  ): Promise<ImagePreparationOperationRecord | null> {
    this.assertPreparationId(id);
    const key = idempotencyKey.trim();
    if (!key) throw new ImagePreparationValidationError('idempotencyKey no puede estar vacío.');
    return this.withLock(id, async () => {
      let manifest: ImagePreparationManifest;
      try {
        const loaded = await this.loadManifestInternal(id, false);
        if (loaded.needsRecovery) {
          throw new ImagePreparationCorruptionError(id);
        }
        manifest = loaded.manifest;
      } catch (error) {
        if (error instanceof ImagePreparationNotFoundError) return null;
        throw error;
      }
      const operation = manifest.operations.find((item) => item.key === key);
      return operation ? (JSON.parse(JSON.stringify(operation)) as ImagePreparationOperationRecord) : null;
    });
  }

  async recordExploratorySearchWithCandidates(
    id: string,
    input: RecordExploratorySearchWithCandidatesInput,
    options: PreparationMutationOptions & {
      idempotencyKey: string;
      requestHash: string;
    },
  ): Promise<PreparationMutationResult<RecordExploratorySearchWithCandidatesResult>> {
    this.assertPreparationId(id);
    const idempotencyKey = options.idempotencyKey.trim();
    if (!idempotencyKey) {
      throw new ImagePreparationValidationError('idempotencyKey no puede estar vacío.');
    }
    try {
      requireSha256Hex(options.requestHash, 'requestHash');
    } catch (error) {
      if (error instanceof ImagePreparationValidationError) throw error;
      throw new ImagePreparationValidationError('requestHash inválido.');
    }
    if (input.mode !== 'text') {
      throw new ImagePreparationValidationError(
        'B.1 solo admite registrar búsquedas exploratorias textuales.',
      );
    }
    if (
      input.textMatch !== 'all_terms' &&
      input.textMatch !== 'any_terms'
    ) {
      throw new ImagePreparationValidationError('textMatch de búsqueda inválido.');
    }
    if (
      input.visualSimilarity !== null ||
      input.combinedStrategy !== null ||
      input.referenceId !== null
    ) {
      throw new ImagePreparationValidationError(
        'Una búsqueda textual no admite campos visuales o combinados.',
      );
    }
    if (input.fichaFingerprint !== null) {
      requireFichaFingerprint(input.fichaFingerprint, 'fichaFingerprint');
    }
    const normalizedCandidates = input.candidates.map((candidate) => normalizeCandidateInput(candidate));
    for (const candidate of normalizedCandidates) {
      if (candidate.provider !== input.provider) {
        throw new ImagePreparationValidationError(
          'El proveedor del candidato no coincide con el de la búsqueda.',
        );
      }
      if (candidate.external.provider !== candidate.provider) {
        throw new ImagePreparationValidationError(
          'external.provider debe coincidir con provider del candidato.',
        );
      }
      if (candidate.license.verification !== 'not_verified') {
        throw new ImagePreparationValidationError(
          'B.1 solo permite licencias con verificación not_verified.',
        );
      }
    }
    const providers = [...new Set(input.providers)].sort();
    if (providers.length !== 1 || providers[0] !== input.provider) {
      throw new ImagePreparationValidationError(
        'B.1 requiere un único proveedor coincidente con provider.',
      );
    }
    const normalizedTarget = input.target ? normalizeSearchTarget(input.target) : null;
    const normalizedRepeatedFrom =
      input.repeatedFromSearchId === undefined || input.repeatedFromSearchId === null
        ? null
        : input.repeatedFromSearchId.trim();
    if (normalizedRepeatedFrom !== null && normalizedRepeatedFrom.length === 0) {
      throw new ImagePreparationValidationError('repeatedFromSearchId no puede estar vacío.');
    }
    const nowForValidation = isoNow(options.now);
    buildCurrentSearch('search_validation', {
      purpose: 'exploratory',
      mode: 'text',
      text: input.text,
      textMatch: input.textMatch,
      referenceId: null,
      visualSimilarity: null,
      combinedStrategy: null,
      target: normalizedTarget,
      provider: input.provider.trim(),
      providers,
      executionMode: 'text_only',
      fichaFingerprint: input.fichaFingerprint,
      repeatedFromSearchId: normalizedRepeatedFrom,
      createdAt: nowForValidation,
    });
    if (input.executionMode !== 'text_only') {
      throw new ImagePreparationValidationError('executionMode debe ser text_only.');
    }
    const trimmedProvider = input.provider.trim();
    if (!trimmedProvider) {
      throw new ImagePreparationValidationError('provider no puede estar vacío.');
    }
    const normalizedInput = {
      purpose: 'exploratory' as const,
      mode: 'text' as const,
      text: input.text?.trim() || null,
      textMatch: input.textMatch,
      referenceId: null,
      visualSimilarity: null,
      combinedStrategy: null,
      target: normalizedTarget,
      provider: trimmedProvider,
      providers,
      executionMode: 'text_only' as const,
      fichaFingerprint: input.fichaFingerprint,
      repeatedFromSearchId: normalizedRepeatedFrom,
    };
    const payload = {
      search: normalizedInput,
      candidates: normalizedCandidates,
    };
    return this.mutatePreparation(
      id,
      {
        ...options,
        idempotencyKey,
        action: 'record_exploratory_search',
        payload,
        requestHash: options.requestHash,
      },
      (draft) => {
        const now = isoNow(options.now);
        const searchId = stablePrefixedId('search', `${id}:${idempotencyKey}`);
        if (draft.searches.some((item) => item.id === searchId)) {
          throw new ImagePreparationValidationError('Búsqueda duplicada.');
        }
        assertSearchRepeatRelation(draft.searches, searchId, normalizedRepeatedFrom);
        const search = buildCurrentSearch(searchId, {
          ...normalizedInput,
          createdAt: now,
        });
        draft.searches.push(search);
        const addedIds: string[] = [];
        const skippedIds: string[] = [];
        const addedCandidates: ImagePreparationCandidate[] = [];
        for (const candidate of normalizedCandidates) {
          const candidateId = stablePrefixedId(
            'cand',
            `${searchId}:${candidate.provider}:${candidate.external.providerResultId}`,
          );
          if (draft.candidates.some((item) => item.id === candidateId)) {
            skippedIds.push(candidateId);
            continue;
          }
          const stored = buildStoredCandidate(candidate, {
            id: candidateId,
            searchId,
            fichaFingerprint: search.fichaFingerprint,
            createdAt: now,
          });
          draft.candidates.push(stored);
          addedCandidates.push(stored);
          addedIds.push(candidateId);
        }
        return {
          search,
          candidates: addedCandidates,
          addedIds,
          skippedIds,
        };
      },
    );
  }

  async discardCandidate(
    id: string,
    candidateId: string,
    options: PreparationMutationOptions,
  ): Promise<PreparationMutationResult<ImagePreparationManifest['candidates'][number]>> {
    return this.mutatePreparation(
      id,
      {
        ...options,
        action: options.action ?? 'discard_candidate',
        payload: { candidateId },
      },
      (draft) => {
        const candidate = draft.candidates.find((item) => item.id === candidateId);
        if (!candidate) {
          throw new ImagePreparationValidationError(`Candidato no encontrado: ${candidateId}.`);
        }
        if (candidate.status === 'available') {
          candidate.status = 'discarded';
          candidate.discardedAt = isoNow(options.now);
        }
        return candidate;
      },
    );
  }

  /**
   * Descarte acotado a una búsqueda exploratoria del borrador indicado.
   *
   * La operación se ejecuta bajo el lock y el flujo común de mutaciones:
   * primero se busca la clave idempotente y se devuelve replay o conflicto,
   * antes de validar revisión/estado. Solo la primera transición
   * available -> discarded persiste; un candidato ya descartado con una clave
   * nueva devuelve conflicto sin escritura.
   */
  async discardExploratoryCandidate(
    draftId: string,
    searchId: string,
    candidateId: string,
    options: PreparationMutationOptions,
  ): Promise<PreparationMutationResult<ImagePreparationCandidate>> {
    if (typeof draftId !== 'string' || draftId.trim().length === 0) {
      throw new ImagePreparationValidationError('draftId es obligatorio.');
    }
    if (typeof searchId !== 'string' || searchId.trim().length === 0) {
      throw new ImagePreparationValidationError('searchId es obligatorio.');
    }
    if (typeof candidateId !== 'string' || candidateId.trim().length === 0) {
      throw new ImagePreparationValidationError('candidateId es obligatorio.');
    }
    const normalizedDraftId = draftId.trim();
    const normalizedSearchId = searchId.trim();
    const normalizedCandidateId = candidateId.trim();
    const id = stablePrefixedId('prep', `draft-preparation:${normalizedDraftId}`);
    this.assertPreparationId(id);
    return this.mutatePreparation(
      id,
      {
        ...options,
        action: 'discard_exploratory_candidate',
        payload: {
          draftId: normalizedDraftId,
          searchId: normalizedSearchId,
          candidateId: normalizedCandidateId,
        },
      },
      (draft) => {
        if (
          draft.target.kind !== 'draft' ||
          draft.target.draftId !== normalizedDraftId
        ) {
          throw new ImagePreparationSearchNotFoundError(normalizedSearchId);
        }
        const search = draft.searches.find((item) => item.id === normalizedSearchId);
        if (!search || search.purpose !== 'exploratory') {
          throw new ImagePreparationSearchNotFoundError(normalizedSearchId);
        }
        const candidate = draft.candidates.find(
          (item) =>
            item.id === normalizedCandidateId && item.searchId === search.id,
        );
        if (!candidate) {
          throw new ImagePreparationCandidateNotFoundError(normalizedCandidateId);
        }
        if (candidate.status === 'discarded') {
          throw new ImagePreparationCandidateAlreadyDiscardedError(
            normalizedCandidateId,
          );
        }
        candidate.status = 'discarded';
        candidate.discardedAt = isoNow(options.now);
        return candidate;
      },
    );
  }

  /**
   * Internal definitive-selection boundary.
   *
   * The store does NOT accept a pre-captured approvalContext from arbitrary
   * callers. It requires an internal resolver invoked while the preparation
   * lock is held. DefinitiveSelectionService supplies a resolver coordinated
   * with the draft store lock (draft -> preparation lock order). The resolver
   * is the trust boundary until image selection endpoints are exposed.
   */
  async createSelectionWithApproval(
    id: string,
    input: AddImageSelectionInput,
    options: PreparationMutationOptions,
    resolveApproval: (
      manifest: ImagePreparationManifest,
    ) => Promise<DefinitiveSelectionApprovalContext | null>,
  ): Promise<PreparationMutationResult<ImagePreparationSelection>> {
    if (!Number.isInteger(input.order) || input.order < 1) {
      throw new ImagePreparationValidationError('order debe ser un entero positivo.');
    }
    const target = normalizeSearchTarget(input.target);
    return this.mutatePreparationInternal(
      id,
      {
        ...options,
        action: options.action ?? 'create_selection',
      },
      (draft, resolvedApproval) => {
        if (!resolvedApproval) {
          throw new ImagePreparationSelectionError(
            'La creación de una selección definitiva requiere aprobación vigente.',
          );
        }
        const candidate = draft.candidates.find((item) => item.id === input.candidateId);
        if (!candidate) {
          throw new ImagePreparationValidationError(
            `Candidato no encontrado: ${input.candidateId}.`,
          );
        }
        const search = draft.searches.find((item) => item.id === candidate.searchId);
        if (!search) {
          throw new ImagePreparationValidationError('La búsqueda del candidato no existe.');
        }
        if (search.fichaFingerprint === null) {
          throw new ImagePreparationSelectionError(
            'La búsqueda no tiene fingerprint de ficha verificable.',
          );
        }
        const gate = evaluateDefinitiveSelectionGate({
          manifest: draft,
          search,
          candidate,
          approval: resolvedApproval.approval,
          currentFichaFingerprint: resolvedApproval.currentFichaFingerprint,
        });
        if (!gate.allowed) {
          throw new ImagePreparationSelectionError(gate.reason);
        }
        const existing = draft.selections.find(
          (selection) =>
            selection.status === 'active' &&
            selection.candidateId === candidate.id &&
            selection.target.kind === target.kind &&
            selection.target.variantId === target.variantId,
        );
        if (existing) return existing;

        const now = isoNow(options.now);
        if (input.isPrimary) {
          for (const selection of draft.selections) {
            if (
              selection.status === 'active' &&
              selection.target.kind === target.kind &&
              selection.target.variantId === target.variantId
            ) {
              selection.isPrimary = false;
            }
          }
        }
        const selection: ImagePreparationSelection = {
          id: options.idempotencyKey
            ? stablePrefixedId('sel', `${id}:${options.idempotencyKey}`)
            : `sel_${randomUUID()}`,
          candidateId: candidate.id,
          searchId: search.id,
          target,
          order: input.order,
          isPrimary: input.isPrimary,
          status: 'active',
          original: { ...candidate.external },
          license: { ...candidate.license },
          storedFile: null,
          fichaFingerprint: search.fichaFingerprint,
          createdAt: now,
          removedAt: null,
        };
        draft.selections.push(selection);
        return selection;
      },
      true,
      resolveApproval,
      (context) => ({
        candidateId: input.candidateId,
        target,
        order: input.order,
        isPrimary: input.isPrimary,
        approvalStatus: context.approval.status,
        approvalFingerprint: context.approval.approvedFingerprint,
        currentFichaFingerprint: context.currentFichaFingerprint,
      }),
    );
  }

  /**
   * Removal is intentionally allowed without a current ficha approval: it only
   * reduces active definitive selections (safe cleanup) and cannot promote an
   * exploratory candidate. It remains revision/closed-state guarded, and the
   * generic mutatePreparation API still rejects any selection change.
   */
  async removeSelection(
    id: string,
    selectionId: string,
    options: PreparationMutationOptions,
  ): Promise<PreparationMutationResult<ImagePreparationSelection>> {
    return this.mutatePreparationInternal(
      id,
      {
        ...options,
        action: options.action ?? 'remove_selection',
        payload: { selectionId },
      },
      (draft) => {
        const selection = draft.selections.find((item) => item.id === selectionId);
        if (!selection) {
          throw new ImagePreparationValidationError(
            `Selección no encontrada: ${selectionId}.`,
          );
        }
        if (selection.status === 'active') {
          selection.status = 'removed';
          selection.removedAt = isoNow(options.now);
          selection.isPrimary = false;
        }
        return selection;
      },
      true,
    );
  }

  async closePreparation(
    id: string,
    options: PreparationMutationOptions,
  ): Promise<PreparationMutationResult<ImagePreparationManifest>> {
    return this.mutatePreparation(
      id,
      {
        ...options,
        action: options.action ?? 'close_preparation',
        payload: null,
      },
      (draft) => {
        draft.status = 'closed';
        draft.closedAt = isoNow(options.now);
        return cloneManifest(draft);
      },
    );
  }

  /**
   * Eliminar una preparación es una operación de administración permitida
   * también sobre preparaciones cerradas; las lecturas y cleanup también.
   */
  async deletePreparation(
    id: string,
    options: DeletePreparationOptions = {},
  ): Promise<boolean> {
    this.assertPreparationId(id);
    return this.withLock(id, async () => {
      const dir = this.preparationDir(id);
      const exists = await this.pathExists(dir);
      if (!exists) return false;
      try {
        const manifest = await this.loadManifestUnlocked(id);
        if (
          options.expectedRevision !== undefined &&
          manifest.revision !== options.expectedRevision
        ) {
          throw new ImagePreparationRevisionConflictError(
            options.expectedRevision,
            manifest.revision,
          );
        }
      } catch (error) {
        if (error instanceof ImagePreparationNotFoundError) {
          if (!options.allowCorrupt) throw error;
        } else if (error instanceof ImagePreparationCorruptionError) {
          if (!options.allowCorrupt) throw error;
        } else {
          throw error;
        }
      }
      await this.safeDeleteDirectory(id, dir);
      return true;
    });
  }

  async cleanup(
    options: ImagePreparationCleanupOptions = {},
  ): Promise<ImagePreparationCleanupReport> {
    const now = options.now ?? new Date();
    const nowMs = now.getTime();
    const thumbnailTtlMs = options.thumbnailTtlMs ?? this.defaultThumbnailTtlMs;
    const temporaryTtlMs = options.temporaryFileTtlMs ?? this.defaultTemporaryTtlMs;
    const closedRetentionMs =
      options.closedPreparationRetentionMs ?? this.defaultClosedRetentionMs;
    const dryRun = options.dryRun === true;
    const deleteOrphanedTemporaryFiles = options.deleteOrphanedTemporaryFiles !== false;
    const report: ImagePreparationCleanupReport = {
      scannedPreparations: 0,
      deletedPaths: [],
      skippedCorruptPreparations: [],
      needsRecoveryPreparations: [],
      needsMigrationPreparations: [],
      errors: [],
      dryRun,
    };

    let entries: string[];
    try {
      await this.assertSafePath(this.rootDir);
      const rootStat = await this.lstatIfExists(this.rootDir);
      if (!rootStat) return report;
      if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
        throw new ImagePreparationStorageError(
          'La raíz de almacenamiento no es un directorio seguro.',
        );
      }
      entries = await this.fileSystem.readdir(this.rootDir);
    } catch (error) {
      if (isErrno(error, 'ENOENT')) return report;
      report.errors.push({
        path: this.rootDir,
        message: error instanceof Error ? error.message : 'Error al leer directorio raíz.',
      });
      return report;
    }

    for (const entry of entries) {
      if (!isPreparationId(entry)) continue;
      report.scannedPreparations += 1;
      const dir = joinSafePath(this.rootDir, entry);
      try {
        await this.withLock(entry, async () => {
          let loaded: LoadedManifest;
          try {
            loaded = await this.loadManifestInternal(entry, !dryRun);
          } catch (error) {
            if (
              error instanceof ImagePreparationCorruptionError ||
              error instanceof ImagePreparationNotFoundError
            ) {
              report.skippedCorruptPreparations.push(entry);
              return;
            }
            throw error;
          }
          const manifest = loaded.manifest;
          if (loaded.needsRecovery) report.needsRecoveryPreparations.push(entry);
          if (loaded.needsMigration) report.needsMigrationPreparations.push(entry);

          await this.assertSafePreparationTree(entry);

          if (
            options.deleteClosedPreparations === true &&
            manifest.status === 'closed' &&
            isFiniteDate(manifest.updatedAt) &&
            nowMs - Date.parse(manifest.updatedAt) >= closedRetentionMs
          ) {
            const checkedRevision = manifest.revision;
            const checkedStatus = manifest.status;
            if (
              checkedStatus === 'closed' &&
              manifest.revision === checkedRevision &&
              !dryRun
            ) {
              await this.safeDeleteDirectory(entry, dir);
            }
            report.deletedPaths.push(dir);
            return;
          }

          const refs = referencedFileIds(manifest);
          const thumbsDir = joinSafePath(dir, 'cache', 'thumbs');
          const thumbs = await this.readDirIfExists(thumbsDir);
          for (const fileName of thumbs) {
            if (!isSafeLeafName(fileName)) {
              report.errors.push({
                path: joinSafePath(thumbsDir, fileName),
                message: 'Nombre de archivo no seguro; se omite.',
              });
              continue;
            }
            if (isReferencedFile(fileName, refs)) continue;
            const filePath = joinSafePath(thumbsDir, fileName);
            try {
              await this.assertSafePath(filePath);
              const info = await this.lstatIfExists(filePath);
              if (
                !info ||
                info.isSymbolicLink() ||
                !info.isFile() ||
                nowMs - info.mtimeMs < thumbnailTtlMs
              ) {
                continue;
              }
              if (!dryRun) {
                await this.assertSafePath(filePath);
                await this.fileSystem.unlink(filePath);
              }
              report.deletedPaths.push(filePath);
            } catch (error) {
              if (!isErrno(error, 'ENOENT')) {
                report.errors.push({
                  path: filePath,
                  message:
                    error instanceof Error ? error.message : 'Error al revisar miniatura.',
                });
              }
            }
          }

          if (deleteOrphanedTemporaryFiles) {
            const prepEntries = await this.readDirIfExists(dir);
            for (const fileName of prepEntries) {
              if (!isTemporaryManifestFile(fileName)) continue;
              if (!isSafeLeafName(fileName)) continue;
              const filePath = joinSafePath(dir, fileName);
              try {
                await this.assertSafePath(filePath);
                const info = await this.lstatIfExists(filePath);
                if (
                  !info ||
                  info.isSymbolicLink() ||
                  !info.isFile() ||
                  nowMs - info.mtimeMs < temporaryTtlMs
                ) {
                  continue;
                }
                if (!dryRun) {
                  await this.assertSafePath(filePath);
                  await this.fileSystem.unlink(filePath);
                }
                report.deletedPaths.push(filePath);
              } catch (error) {
                if (!isErrno(error, 'ENOENT')) {
                  report.errors.push({
                    path: filePath,
                    message:
                      error instanceof Error
                        ? error.message
                        : 'Error al revisar archivo temporal.',
                  });
                }
              }
            }
          }
        });
      } catch (error) {
        report.errors.push({
          path: dir,
          message: error instanceof Error ? error.message : 'Error durante limpieza.',
        });
      }
    }
    return report;
  }

  private preparationDir(id: string): string {
    this.assertPreparationId(id);
    return joinSafePath(this.rootDir, id);
  }

  private manifestPath(id: string): string {
    return joinSafePath(this.preparationDir(id), MANIFEST_FILE);
  }

  private backupPath(id: string): string {
    return joinSafePath(this.preparationDir(id), BACKUP_FILE);
  }

  private async ensureRootDirectory(): Promise<void> {
    await this.assertSafePath(this.rootDir);
    const existing = await this.lstatIfExists(this.rootDir);
    if (existing) {
      if (existing.isSymbolicLink() || !existing.isDirectory()) {
        throw new ImagePreparationStorageError(
          'La raíz de almacenamiento debe ser un directorio real, no un symlink o archivo.',
        );
      }
      await this.assertSafePath(this.rootDir);
      return;
    }
    try {
      await this.fileSystem.mkdir(this.rootDir, { recursive: true, mode: 0o700 });
    } catch (error) {
      throw toStorageError(error, 'No se pudo crear la raíz de almacenamiento');
    }
    await this.assertSafePath(this.rootDir);
    const created = await this.lstatIfExists(this.rootDir);
    if (!created || created.isSymbolicLink() || !created.isDirectory()) {
      throw new ImagePreparationStorageError(
        'La raíz de almacenamiento creada no es un directorio seguro.',
      );
    }
  }

  private async ensureSafeDirectory(dirPath: string): Promise<void> {
    await this.assertSafePath(dirPath);
    const existing = await this.lstatIfExists(dirPath);
    if (existing) {
      if (existing.isSymbolicLink() || !existing.isDirectory()) {
        throw new ImagePreparationStorageError(
          `Se rechazó un directorio no seguro en almacenamiento: ${path.basename(dirPath)}.`,
        );
      }
      return;
    }
    try {
      await this.fileSystem.mkdir(dirPath, { recursive: false, mode: 0o700 });
    } catch (error) {
      if (!isErrno(error, 'EEXIST')) {
        throw toStorageError(error, `No se pudo crear ${path.basename(dirPath)}`);
      }
    }
    await this.assertSafePath(dirPath);
    const created = await this.lstatIfExists(dirPath);
    if (!created || created.isSymbolicLink() || !created.isDirectory()) {
      throw new ImagePreparationStorageError(
        `El directorio creado no es seguro: ${path.basename(dirPath)}.`,
      );
    }
  }

  private async ensurePreparationDirectories(id: string): Promise<void> {
    await this.ensureRootDirectory();
    const dir = this.preparationDir(id);
    await this.ensureSafeDirectory(dir);
    for (const parts of [
      ['references'],
      ['cache'],
      ['cache', 'thumbs'],
      ['selected'],
      ['searches'],
    ] as const) {
      await this.ensureSafeDirectory(joinSafePath(dir, ...parts));
    }
  }

  private async loadManifestUnlocked(id: string): Promise<ImagePreparationManifest> {
    return (await this.loadManifestInternal(id, true)).manifest;
  }

  private async preserveExistingBackup(
    backupPath: string,
    replacementRaw: string,
  ): Promise<void> {
    const existing = await this.readTextIfExists(backupPath);
    if (existing === null || existing === replacementRaw) return;
    const preservedPath = joinSafePath(
      path.dirname(backupPath),
      `manifest.pre-migration.${safeTimestamp(new Date())}-${randomUUID().slice(0, 8)}.json`,
    );
    await this.writeBytesAtomic(preservedPath, Buffer.from(existing, 'utf8'));
  }

  private async persistLegacyMigration(
    id: string,
    mainPath: string,
    backupPath: string,
    originalRaw: string,
    migratedManifest: ImagePreparationManifest,
  ): Promise<void> {
    // Preserve the exact original legacy bytes in the backup before replacing main.
    await this.preserveExistingBackup(backupPath, originalRaw);
    await this.writeBytesAtomic(backupPath, Buffer.from(originalRaw, 'utf8'));
    validateManifestValue(migratedManifest, id, { version: 5 });
    await this.writeBytesAtomic(
      mainPath,
      Buffer.from(JSON.stringify(migratedManifest, null, 2), 'utf8'),
    );
  }

  private async loadManifestInternal(
    id: string,
    recover: boolean,
  ): Promise<LoadedManifest> {
    const mainPath = this.manifestPath(id);
    const backupPath = this.backupPath(id);
    const main = await this.readTextIfExists(mainPath);
    if (main !== null) {
      const parsed = parseImagePreparationManifest(main, id);
      if (parsed.ok) {
        const needsMigration = parsed.migratedFromVersion !== 5;
        if (!needsMigration) {
          return {
            manifest: parsed.manifest,
            needsRecovery: false,
            needsMigration: false,
            migratedFromVersion: 5,
          };
        }
        if (!recover) {
          return {
            manifest: parsed.manifest,
            needsRecovery: false,
            needsMigration: true,
            migratedFromVersion: parsed.migratedFromVersion,
          };
        }
        await this.persistLegacyMigration(id, mainPath, backupPath, main, parsed.manifest);
        return {
          manifest: parsed.manifest,
          needsRecovery: false,
          needsMigration: true,
          migratedFromVersion: parsed.migratedFromVersion,
        };
      }

      const backup = await this.readTextIfExists(backupPath);
      if (backup !== null) {
        const parsedBackup = parseImagePreparationManifest(backup, id);
        if (parsedBackup.ok) {
          const needsMigration = parsedBackup.migratedFromVersion !== 5;
          if (!recover) {
            return {
              manifest: parsedBackup.manifest,
              needsRecovery: true,
              needsMigration,
              migratedFromVersion: parsedBackup.migratedFromVersion,
            };
          }
          await this.quarantineCorruptFile(id, mainPath);
          if (needsMigration) {
            validateManifestValue(parsedBackup.manifest, id, { version: 5 });
            await this.writeBytesAtomic(
              mainPath,
              Buffer.from(JSON.stringify(parsedBackup.manifest, null, 2), 'utf8'),
            );
          } else {
            await this.writeBytesAtomic(mainPath, Buffer.from(backup, 'utf8'));
          }
          return {
            manifest: parsedBackup.manifest,
            needsRecovery: true,
            needsMigration,
            migratedFromVersion: parsedBackup.migratedFromVersion,
          };
        }
      }
      throw new ImagePreparationCorruptionError(id);
    }

    const backup = await this.readTextIfExists(backupPath);
    if (backup !== null) {
      const parsedBackup = parseImagePreparationManifest(backup, id);
      if (parsedBackup.ok) {
        const needsMigration = parsedBackup.migratedFromVersion !== 5;
        if (!recover) {
          return {
            manifest: parsedBackup.manifest,
            needsRecovery: true,
            needsMigration,
            migratedFromVersion: parsedBackup.migratedFromVersion,
          };
        }
        if (needsMigration) {
          validateManifestValue(parsedBackup.manifest, id, { version: 5 });
          await this.writeBytesAtomic(
            mainPath,
            Buffer.from(JSON.stringify(parsedBackup.manifest, null, 2), 'utf8'),
          );
        } else {
          await this.writeBytesAtomic(mainPath, Buffer.from(backup, 'utf8'));
        }
        return {
          manifest: parsedBackup.manifest,
          needsRecovery: true,
          needsMigration,
          migratedFromVersion: parsedBackup.migratedFromVersion,
        };
      }
      throw new ImagePreparationCorruptionError(id);
    }
    throw new ImagePreparationNotFoundError(id);
  }

  private async writeManifestAtomic(
    id: string,
    manifest: ImagePreparationManifest,
  ): Promise<void> {
    validateManifestValue(manifest, id, { version: 5 });
    const dir = this.preparationDir(id);
    await this.assertSafePath(dir);
    await this.ensureSafeDirectory(dir);
    const mainPath = this.manifestPath(id);
    const backupPath = this.backupPath(id);
    const existing = await this.readTextIfExists(mainPath);
    if (existing !== null) {
      const parsed = parseImagePreparationManifest(existing, id);
      if (parsed.ok) {
        await this.writeBytesAtomic(backupPath, Buffer.from(existing, 'utf8'));
      } else {
        await this.quarantineCorruptFile(id, mainPath);
      }
    }
    const bytes = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8');
    await this.writeBytesAtomic(mainPath, bytes);
  }

  private async writeBytesAtomic(targetPath: string, bytes: Buffer): Promise<void> {
    const tempPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
    let renamed = false;
    try {
      await this.assertSafePath(targetPath);
      await this.assertSafePath(tempPath);
      await this.fileSystem.writeFile(tempPath, bytes, { mode: 0o600 });
      await this.assertSafePath(targetPath);
      const tempStat = await this.lstatIfExists(tempPath);
      if (!tempStat || tempStat.isSymbolicLink() || !tempStat.isFile()) {
        throw new ImagePreparationStorageError(
          `El archivo temporal de ${path.basename(targetPath)} no es un archivo regular seguro.`,
          null,
          'failed_before_rename',
          false,
          targetPath,
        );
      }
      await this.fileSystem.rename(tempPath, targetPath);
      renamed = true;
      try {
        await this.fileSystem.syncDirectory(path.dirname(targetPath));
      } catch (syncError) {
        if (isUnsupportedDirectoryFsyncError(syncError)) {
          // La plataforma/FS no soporta fsync de directorio; se conserva la
          // garantía de rename atómico y se completa la operación.
        } else {
          const normalized = normalizeStorageError(syncError);
          throw new ImagePreparationDurabilityError(
            `El rename de ${path.basename(targetPath)} se completó, pero no se pudo confirmar la durabilidad del directorio: ${normalized.message}`,
            normalized.code ?? null,
            targetPath,
          );
        }
      }
    } catch (error) {
      if (!renamed) {
        await this.fileSystem.unlink(tempPath).catch(() => undefined);
      }
      if (error instanceof ImagePreparationStorageError) throw error;
      const normalized = normalizeStorageError(error);
      throw new ImagePreparationStorageError(
        `No se pudo escribir de forma atómica ${path.basename(targetPath)} (el destino anterior se conserva): ${normalized.message}`,
        normalized.code ?? null,
        'failed_before_rename',
        false,
        targetPath,
      );
    }
  }

  private async quarantineCorruptFile(id: string, sourcePath: string): Promise<void> {
    const dir = this.preparationDir(id);
    const targetPath = joinSafePath(
      dir,
      `manifest.corrupt.${safeTimestamp(new Date())}-${randomUUID().slice(0, 8)}.json`,
    );
    try {
      await this.assertSafePath(sourcePath);
      const sourceStat = await this.lstatIfExists(sourcePath);
      if (!sourceStat || sourceStat.isSymbolicLink() || !sourceStat.isFile()) {
        throw new ImagePreparationStorageError(
          'El manifiesto corrupto no es un archivo regular seguro.',
        );
      }
      await this.assertSafePath(targetPath);
      await this.fileSystem.rename(sourcePath, targetPath);
      try {
        await this.fileSystem.syncDirectory(dir);
      } catch (syncError) {
        if (!isUnsupportedDirectoryFsyncError(syncError)) {
          const normalized = normalizeStorageError(syncError);
          throw new ImagePreparationDurabilityError(
            `El manifiesto corrupto fue movido a cuarentena, pero no se pudo confirmar la durabilidad del directorio: ${normalized.message}`,
            normalized.code ?? null,
            targetPath,
          );
        }
      }
    } catch (error) {
      throw toStorageError(error, 'No se pudo poner en cuarentena el manifiesto corrupto');
    }
  }

  private async assertTreeHasNoSymlinks(rootDir: string): Promise<void> {
    const entries = await this.readDirIfExists(rootDir);
    for (const entry of entries) {
      if (!isSafeLeafName(entry)) {
        throw new ImagePreparationStorageError(
          'Se encontró un nombre de archivo no seguro en almacenamiento.',
        );
      }
      const entryPath = joinSafePath(rootDir, entry);
      await this.assertSafePath(entryPath);
      const info = await this.lstatIfExists(entryPath);
      if (!info) continue;
      if (info.isSymbolicLink()) {
        throw new ImagePreparationStorageError(
          `Enlace simbólico rechazado en almacenamiento: ${entry}.`,
        );
      }
      if (info.isDirectory()) {
        await this.assertTreeHasNoSymlinks(entryPath);
      }
    }
  }

  private async assertSafePreparationTree(id: string): Promise<void> {
    const dir = this.preparationDir(id);
    await this.assertSafePath(dir);
    const dirStat = await this.lstatIfExists(dir);
    if (!dirStat) return;
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new ImagePreparationStorageError(
        'La preparación no es un directorio seguro.',
      );
    }
    for (const parts of [
      ['references'],
      ['cache'],
      ['cache', 'thumbs'],
      ['selected'],
      ['searches'],
    ] as const) {
      const subPath = joinSafePath(dir, ...parts);
      await this.assertSafePath(subPath);
      const info = await this.lstatIfExists(subPath);
      if (info && (info.isSymbolicLink() || !info.isDirectory())) {
        throw new ImagePreparationStorageError(
          `Se rechazó un subdirectorio no seguro: ${parts.join('/')}.`,
        );
      }
    }
  }

  private async safeDeleteDirectory(id: string, dir: string): Promise<void> {
    const expected = joinSafePath(this.rootDir, id);
    if (path.resolve(dir) !== path.resolve(expected)) {
      throw new ImagePreparationValidationError('Ruta de borrado no permitida.');
    }
    try {
      await this.assertSafePath(dir);
      const info = await this.lstatIfExists(dir);
      if (!info) return;
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new ImagePreparationStorageError(
          'No se elimina un destino que no sea un directorio real.',
        );
      }
      await this.assertTreeHasNoSymlinks(dir);
      await this.fileSystem.rm(dir, { recursive: true, force: false });
      await this.fileSystem.syncDirectory(this.rootDir);
    } catch (error) {
      throw toStorageError(error, 'No se pudo eliminar la preparación');
    }
  }

  private async readRegularFileBytesSafe(filePath: string): Promise<Buffer> {
    try {
      await this.assertSafePath(filePath);
      const info = await this.lstatIfExists(filePath);
      if (!info) {
        throw new ImagePreparationStorageError(
          'El archivo de miniatura almacenado no existe.',
        );
      }
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new ImagePreparationStorageError(
          'El archivo de miniatura almacenado no es un archivo regular seguro.',
        );
      }
      return await this.fileSystem.readFile(filePath);
    } catch (error) {
      if (error instanceof ImagePreparationStorageError) throw error;
      throw toStorageError(error, 'No se pudo leer el archivo de miniatura almacenado');
    }
  }

  private async readVerifiedThumbnailBytes(
    dir: string,
    ref: ManagedImageFileRef,
  ): Promise<Buffer> {
    if (
      ref.mime !== PREVIEW_OUTPUT_MIME ||
      typeof ref.fileId !== 'string' ||
      !THUMBNAIL_FILE_ID_PATTERN.test(ref.fileId) ||
      typeof ref.sha256 !== 'string' ||
      !SHA256_HEX_PATTERN.test(ref.sha256) ||
      ref.fileId !== `thumb_${ref.sha256}` ||
      !Number.isInteger(ref.size) ||
      ref.size < 1 ||
      ref.size > MAX_PREVIEW_OUTPUT_BYTES
    ) {
      throw new ImagePreparationStorageError(
        'La referencia de miniatura almacenada no es verificable.',
      );
    }
    const filePath = joinSafePath(
      dir,
      'cache',
      'thumbs',
      `${ref.fileId}.webp`,
    );
    const bytes = await this.readRegularFileBytesSafe(filePath);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (bytes.length !== ref.size || sha256 !== ref.sha256) {
      throw new ImagePreparationStorageError(
        'La miniatura almacenada no supera la verificación de integridad.',
      );
    }
    return bytes;
  }

  private async cleanupOwnedThumbnailFile(
    id: string,
    filePath: string,
    expectedSize: number,
    expectedSha256: string,
  ): Promise<void> {
    await this.assertSafePath(filePath);
    const info = await this.lstatIfExists(filePath);
    if (!info || info.isSymbolicLink() || !info.isFile()) return;
    const bytes = await this.fileSystem.readFile(filePath);
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    if (bytes.length !== expectedSize || sha256 !== expectedSha256) return;
    try {
      const loaded = await this.loadManifestInternal(id, false);
      if (loaded.needsRecovery) return;
      if (referencedFileIds(loaded.manifest).has(`thumb_${expectedSha256}`)) {
        return;
      }
    } catch (error) {
      if (!(error instanceof ImagePreparationNotFoundError)) return;
    }
    await this.assertSafePath(filePath);
    await this.fileSystem.unlink(filePath);
    try {
      await this.fileSystem.syncDirectory(path.dirname(filePath));
    } catch {
      // Best-effort: la limpieza de un archivo propio no confirmó fsync.
    }
  }

  private async readTextIfExists(filePath: string): Promise<string | null> {
    try {
      await this.assertSafePath(filePath);
      const info = await this.lstatIfExists(filePath);
      if (!info) return null;
      if (info.isSymbolicLink() || !info.isFile()) {
        throw new ImagePreparationStorageError(
          `Se rechazó un archivo no regular o symlink: ${path.basename(filePath)}.`,
        );
      }
      const data = await this.fileSystem.readFile(filePath);
      return data.toString('utf8');
    } catch (error) {
      if (isErrno(error, 'ENOENT') || isErrno(error, 'ENOTDIR')) return null;
      throw toStorageError(error, `No se pudo leer ${path.basename(filePath)}`);
    }
  }

  private async readDirIfExists(dirPath: string): Promise<string[]> {
    try {
      await this.assertSafePath(dirPath);
      const info = await this.lstatIfExists(dirPath);
      if (!info) return [];
      if (info.isSymbolicLink() || !info.isDirectory()) {
        throw new ImagePreparationStorageError(
          `Se rechazó un directorio no seguro: ${path.basename(dirPath)}.`,
        );
      }
      return await this.fileSystem.readdir(dirPath);
    } catch (error) {
      if (isErrno(error, 'ENOENT') || isErrno(error, 'ENOTDIR')) return [];
      throw toStorageError(error, `No se pudo leer el directorio ${path.basename(dirPath)}`);
    }
  }

  private async pathExists(targetPath: string): Promise<boolean> {
    try {
      await this.assertSafePath(targetPath);
      return (await this.lstatIfExists(targetPath)) !== null;
    } catch (error) {
      if (isErrno(error, 'ENOENT') || isErrno(error, 'ENOTDIR')) return false;
      throw toStorageError(error, 'No se pudo comprobar la existencia de la preparación');
    }
  }

  private async lstatIfExists(targetPath: string): Promise<PreparationFileStat | null> {
    try {
      return await this.fileSystem.lstat(targetPath);
    } catch (error) {
      if (isErrno(error, 'ENOENT') || isErrno(error, 'ENOTDIR')) return null;
      throw toStorageError(error, `No se pudo inspeccionar ${path.basename(targetPath)}`);
    }
  }

  private async safeRealpath(targetPath: string): Promise<string> {
    try {
      return await this.fileSystem.realpath(targetPath);
    } catch (error) {
      throw toStorageError(error, `No se pudo resolver la ruta real de ${path.basename(targetPath)}`);
    }
  }

  /**
   * Rechaza componentes symlink y valida contención real bajo la raíz. La
   * comprobación es previa a cada operación; entre la comprobación y la
   * operación existe una ventana TOCTOU residual que Node.js no permite cerrar
   * por completo sin APIs de directorio (`openat`/`renameat`). Los archivos se
   * abren con O_NOFOLLOW cuando la plataforma lo soporta y las escrituras usan
   * archivos temporales únicos con O_CREAT|O_EXCL|O_NOFOLLOW.
   */
  private async assertSafePath(targetPath: string): Promise<void> {
    const resolvedRoot = path.resolve(this.rootDir);
    const resolvedTarget = path.resolve(targetPath);
    const relative = path.relative(resolvedRoot, resolvedTarget);
    if (
      relative === '..' ||
      relative.startsWith(`..${path.sep}`) ||
      path.isAbsolute(relative)
    ) {
      throw new ImagePreparationStorageError(
        'Ruta de almacenamiento fuera de la raíz autorizada.',
        null,
        'not_applicable',
        false,
        targetPath,
      );
    }
    const rootStat = await this.lstatIfExists(resolvedRoot);
    if (!rootStat) return;
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
      throw new ImagePreparationStorageError(
        'La raíz de almacenamiento no es un directorio real.',
        null,
        'not_applicable',
        false,
        targetPath,
      );
    }
    const realRoot = await this.safeRealpath(resolvedRoot);
    if (relative === '') return;
    const parts = relative.split(path.sep);
    let current = resolvedRoot;
    for (let index = 0; index < parts.length; index += 1) {
      const part = parts[index];
      if (!isSafeLeafName(part)) {
        throw new ImagePreparationStorageError(
          'Componente de ruta no seguro en almacenamiento.',
          null,
          'not_applicable',
          false,
          targetPath,
        );
      }
      current = path.join(current, part);
      const info = await this.lstatIfExists(current);
      if (!info) break;
      if (info.isSymbolicLink()) {
        throw new ImagePreparationStorageError(
          `Enlace simbólico rechazado en ruta de almacenamiento: ${part}.`,
          null,
          'not_applicable',
          false,
          targetPath,
        );
      }
      const realCurrent = await this.safeRealpath(current);
      if (
        realCurrent !== realRoot &&
        !realCurrent.startsWith(`${realRoot}${path.sep}`)
      ) {
        throw new ImagePreparationStorageError(
          'La ruta real del almacenamiento escapa de la raíz autorizada.',
          null,
          'not_applicable',
          false,
          targetPath,
        );
      }
      if (index < parts.length - 1 && !info.isDirectory()) {
        throw new ImagePreparationStorageError(
          'Un componente intermedio de la ruta no es un directorio.',
          null,
          'not_applicable',
          false,
          targetPath,
        );
      }
    }
  }

  private assertPreparationId(id: string): void {
    if (!isPreparationId(id)) {
      throw new ImagePreparationValidationError('Identificador de preparación inválido.');
    }
  }

  private async withLock<T>(id: string, task: () => Promise<T>): Promise<T> {
    const previous = this.locks.get(id) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = previous.then(() => gate);
    this.locks.set(id, tail);
    await previous;
    try {
      return await task();
    } finally {
      release();
      if (this.locks.get(id) === tail) {
        this.locks.delete(id);
      }
    }
  }
}

function isFiniteDate(value: string): boolean {
  return Number.isFinite(Date.parse(value));
}
