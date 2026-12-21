import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { hashCanonicalPayload } from './canonical-json.js';
import { ImportadorDraftStore } from '../drafts/importador-draft.store.js';
import {
  ImagePreparationCandidateAlreadyDiscardedError,
  ImagePreparationCandidateNotFoundError,
  ImagePreparationClosedError,
  ImagePreparationCorruptionError,
  ImagePreparationIdempotencyConflictError,
  ImagePreparationNotFoundError,
  ImagePreparationRevisionConflictError,
  ImagePreparationSearchNotFoundError,
  ImagePreparationStorageError,
  ImagePreparationValidationError,
} from './image-preparation.errors.js';
import type {
  ImageCandidatePreviewStatus,
  ImageCandidateStatus,
  ImageLicenseInfo,
  ImageMatchInfo,
  ImagePreparationCandidate,
  ImagePreparationLegacyMetadata,
  ImagePreparationSearch,
  ImageSearchCandidateOrigin,
  ManagedImageFileRef,
  RecordExploratorySearchWithCandidatesResult,
  TextMatchStrategy,
} from './image-preparation.types.js';
import { isSearchPotentiallyOutdated } from './image-preparation.state.js';
import { ImagePreparationStore } from './image-preparation.store.js';
import {
  ImageSearchCapabilityError,
  ImageSearchProvider,
  ImageSearchQueryError,
  IMAGE_SEARCH_PROVIDER,
} from './image-search.provider.js';
import { computeStructuredProposalFingerprint } from './ficha-fingerprint.js';
import { validatePreviewImageUrlSyntax } from './image-origin-url.js';

export interface ExploratoryImageSearchInput {
  text: string;
  textMatch?: TextMatchStrategy;
  maxResults?: number;
  idempotencyKey: string;
}

export interface ExploratoryImageSearchView {
  preparationId: string;
  search: ImagePreparationSearch;
  candidates: ImagePreparationCandidate[];
  currentFichaFingerprint: string | null;
  verifiable: boolean;
  outdated: boolean;
  replayed: boolean;
}

export interface ExploratorySearchPaginationInput {
  page?: number;
  limit?: number;
}

export type ExploratorySearchRepeatBlockedReason =
  | 'legacy_incomplete'
  | 'unsupported_mode'
  | 'invalid_text_contract'
  | null;

export interface ExploratorySearchSummaryView {
  id: string;
  purpose: ImagePreparationSearch['purpose'];
  mode: ImagePreparationSearch['mode'];
  recordOrigin: ImagePreparationSearch['recordOrigin'];
  interpretationStatus: ImagePreparationSearch['interpretationStatus'];
  provider: string | null;
  providers: string[];
  text: string | null;
  textMatch: TextMatchStrategy | null;
  visualSimilarity: ImagePreparationSearch['visualSimilarity'];
  combinedStrategy: ImagePreparationSearch['combinedStrategy'];
  executionMode: ImagePreparationSearch['executionMode'];
  legacy: ImagePreparationLegacyMetadata | null;
  repeatedFromSearchId: string | null;
  fichaFingerprint: string | null;
  createdAt: string;
  candidateCount: number;
  availableCount: number;
  discardedCount: number;
  repeatable: boolean;
  repeatBlockedReason: ExploratorySearchRepeatBlockedReason;
}

export interface ExploratoryImageSearchCandidateView {
  id: string;
  searchId: string;
  provider: string;
  status: ImageCandidateStatus;
  discardedAt: string | null;
  title: string | null;
  author: string | null;
  match: ImageMatchInfo;
  license: ImageLicenseInfo;
  origins: ImageSearchCandidateOrigin[];
  thumbnail: ManagedImageFileRef | null;
  previewStatus: ImageCandidatePreviewStatus;
  createdAt: string;
}

export interface ExploratorySearchListResult {
  data: ExploratorySearchSummaryView[];
  meta: { page: number; limit: number; total: number };
}

export interface ExploratorySearchDetailView {
  preparationRevision: number;
  search: ExploratorySearchSummaryView;
  candidates: ExploratoryImageSearchCandidateView[];
}

export interface ExploratorySearchRepeatView {
  sourceSearchId: string;
  repeatedFromSearchId: string;
  search: ExploratorySearchSummaryView;
  candidates: ExploratoryImageSearchCandidateView[];
  currentFichaFingerprint: string | null;
  verifiable: boolean;
  outdated: boolean;
  replayed: boolean;
}

export interface ExploratorySearchDiscardView {
  searchId: string;
  candidate: ExploratoryImageSearchCandidateView;
  preparationRevision: number;
  replayed: boolean;
}

interface SearchExecutionOutcome {
  preparationId: string;
  search: ImagePreparationSearch;
  candidates: ImagePreparationCandidate[];
  currentFichaFingerprint: string | null;
  replayed: boolean;
}

const MAX_SEARCH_ATTEMPTS = 3;
const REQUEST_HASH_DOMAIN = 'exploratory-image-search-request-v1';
const REPEAT_REQUEST_HASH_DOMAIN = 'exploratory-image-search-repeat-request-v1';
const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;
const DEFAULT_MAX_RESULTS = 10;
const MAX_TEXT_LENGTH = 500;
const MAX_KEY_LENGTH = 200;

function normalizeIdempotencyKey(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : '';
  if (!key) {
    throw new BadRequestException('idempotencyKey es obligatorio.');
  }
  if (key.length > MAX_KEY_LENGTH) {
    throw new BadRequestException(
      `idempotencyKey no puede superar ${MAX_KEY_LENGTH} caracteres.`,
    );
  }
  return key;
}

function normalizeMaxResults(value: number | undefined): number {
  const maxResults = value ?? DEFAULT_MAX_RESULTS;
  if (!Number.isInteger(maxResults) || maxResults < 1 || maxResults > 50) {
    throw new BadRequestException('maxResults debe ser un entero entre 1 y 50.');
  }
  return maxResults;
}

function normalizeRequest(input: ExploratoryImageSearchInput): {
  text: string;
  textMatch: TextMatchStrategy;
  maxResults: number;
  idempotencyKey: string;
} {
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  if (!text) throw new BadRequestException('text es obligatorio.');
  if (text.length > MAX_TEXT_LENGTH) {
    throw new BadRequestException(
      `text no puede superar ${MAX_TEXT_LENGTH} caracteres.`,
    );
  }
  const textMatch = input.textMatch ?? 'all_terms';
  if (textMatch !== 'all_terms' && textMatch !== 'any_terms') {
    throw new BadRequestException('textMatch inválido.');
  }
  const maxResults = normalizeMaxResults(input.maxResults);
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  return { text, textMatch, maxResults, idempotencyKey };
}

function normalizeRepeatRequest(input: {
  idempotencyKey: string;
  maxResults?: number;
}): { maxResults: number; idempotencyKey: string } {
  const maxResults = normalizeMaxResults(input.maxResults);
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  return { maxResults, idempotencyKey };
}

function normalizePagination(input: ExploratorySearchPaginationInput): {
  page: number;
  limit: number;
} {
  const page = input.page ?? DEFAULT_PAGE;
  const limit = input.limit ?? DEFAULT_LIMIT;
  if (!Number.isInteger(page) || page < 1) {
    throw new BadRequestException('page debe ser un entero >= 1.');
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    throw new BadRequestException(
      `limit debe ser un entero entre 1 y ${MAX_LIMIT}.`,
    );
  }
  return { page, limit };
}

function cloneMatch(match: ImageMatchInfo): ImageMatchInfo {
  return {
    quality: match.quality,
    score: match.score,
    labels: [...match.labels],
  };
}

function cloneLicense(license: ImageLicenseInfo): ImageLicenseInfo {
  return { ...license };
}

function cloneOrigin(origin: ImageSearchCandidateOrigin): ImageSearchCandidateOrigin {
  return {
    ...origin,
    match: cloneMatch(origin.match),
    license: cloneLicense(origin.license),
  };
}

function mapCandidateDetail(
  candidate: ImagePreparationCandidate,
): ExploratoryImageSearchCandidateView {
  return {
    id: candidate.id,
    searchId: candidate.searchId,
    provider: candidate.provider,
    status: candidate.status,
    discardedAt: candidate.discardedAt,
    title: candidate.title,
    author: candidate.author,
    match: cloneMatch(candidate.match),
    license: cloneLicense(candidate.license),
    origins: candidate.origins.map(cloneOrigin),
    thumbnail: candidate.thumbnail ? { ...candidate.thumbnail } : null,
    previewStatus: candidate.previewStatus,
    createdAt: candidate.createdAt,
  };
}

function repeatabilityOf(search: ImagePreparationSearch): {
  repeatable: boolean;
  repeatBlockedReason: ExploratorySearchRepeatBlockedReason;
} {
  if (search.recordOrigin !== 'current' || search.interpretationStatus !== 'complete') {
    return { repeatable: false, repeatBlockedReason: 'legacy_incomplete' };
  }
  if (search.mode !== 'text') {
    return { repeatable: false, repeatBlockedReason: 'unsupported_mode' };
  }
  if (
    typeof search.text !== 'string' ||
    search.text.trim().length === 0 ||
    (search.textMatch !== 'all_terms' && search.textMatch !== 'any_terms') ||
    search.executionMode !== 'text_only' ||
    typeof search.provider !== 'string' ||
    search.provider.trim().length === 0 ||
    search.providers.length !== 1 ||
    search.providers[0] !== search.provider ||
    search.visualSimilarity !== null ||
    search.combinedStrategy !== null ||
    search.referenceId !== null
  ) {
    return { repeatable: false, repeatBlockedReason: 'invalid_text_contract' };
  }
  return { repeatable: true, repeatBlockedReason: null };
}

function mapSearchSummary(
  search: ImagePreparationSearch,
  candidates: readonly ImagePreparationCandidate[],
): ExploratorySearchSummaryView {
  const related = candidates.filter((candidate) => candidate.searchId === search.id);
  const availableCount = related.filter((candidate) => candidate.status === 'available').length;
  const discardedCount = related.filter((candidate) => candidate.status === 'discarded').length;
  const { repeatable, repeatBlockedReason } = repeatabilityOf(search);
  return {
    id: search.id,
    purpose: search.purpose,
    mode: search.mode,
    recordOrigin: search.recordOrigin,
    interpretationStatus: search.interpretationStatus,
    provider: search.provider,
    providers: [...search.providers],
    text: search.text,
    textMatch: search.textMatch,
    visualSimilarity: search.visualSimilarity,
    combinedStrategy: search.combinedStrategy,
    executionMode: search.executionMode,
    legacy: search.legacy
      ? {
          schemaVersion: search.legacy.schemaVersion,
          similarity: search.legacy.similarity,
          executionMode: search.legacy.executionMode,
        }
      : null,
    repeatedFromSearchId: search.repeatedFromSearchId ?? null,
    fichaFingerprint: search.fichaFingerprint,
    createdAt: search.createdAt,
    candidateCount: related.length,
    availableCount,
    discardedCount,
    repeatable,
    repeatBlockedReason,
  };
}

function assertRepeatableSource(search: ImagePreparationSearch): {
  text: string;
  textMatch: TextMatchStrategy;
  provider: string;
} {
  if (
    search.recordOrigin !== 'current' ||
    search.interpretationStatus !== 'complete'
  ) {
    throw new ConflictException(
      'No se puede repetir: el registro legacy está incompleto y no tiene una consulta interpretable.',
    );
  }
  if (search.mode !== 'text') {
    throw new ConflictException(
      `No se puede repetir: la modalidad ${search.mode} no está soportada por el proveedor textual de B.2.`,
    );
  }
  const text = typeof search.text === 'string' ? search.text.trim() : '';
  if (!text) {
    throw new ConflictException(
      'No se puede repetir: la búsqueda textual no contiene texto válido.',
    );
  }
  if (search.textMatch !== 'all_terms' && search.textMatch !== 'any_terms') {
    throw new ConflictException(
      'No se puede repetir: la estrategia textMatch del registro es inválida.',
    );
  }
  if (
    search.executionMode !== 'text_only' ||
    search.visualSimilarity !== null ||
    search.combinedStrategy !== null ||
    search.referenceId !== null
  ) {
    throw new ConflictException(
      'No se puede repetir: el contrato textual del registro es incoherente.',
    );
  }
  if (
    typeof search.provider !== 'string' ||
    search.provider.trim().length === 0 ||
    search.providers.length !== 1 ||
    search.providers[0] !== search.provider
  ) {
    throw new ConflictException(
      'No se puede repetir: el proveedor del registro es incoherente.',
    );
  }
  return {
    text,
    textMatch: search.textMatch,
    provider: search.provider.trim(),
  };
}

function mapDomainError(error: unknown): never {
  if (
    error instanceof BadRequestException ||
    error instanceof ConflictException ||
    error instanceof NotFoundException ||
    error instanceof ServiceUnavailableException
  ) {
    throw error;
  }
  if (error instanceof ImageSearchCapabilityError || error instanceof ImageSearchQueryError) {
    throw new BadRequestException(error.message);
  }
  if (error instanceof ImagePreparationSearchNotFoundError) {
    throw new NotFoundException(error.message);
  }
  if (error instanceof ImagePreparationCandidateNotFoundError) {
    throw new NotFoundException(error.message);
  }
  if (error instanceof ImagePreparationCandidateAlreadyDiscardedError) {
    throw new ConflictException(error.message);
  }
  if (error instanceof ImagePreparationValidationError) {
    throw new BadRequestException(error.message);
  }
  if (error instanceof ImagePreparationNotFoundError) {
    throw new NotFoundException(error.message);
  }
  if (
    error instanceof ImagePreparationRevisionConflictError ||
    error instanceof ImagePreparationIdempotencyConflictError ||
    error instanceof ImagePreparationClosedError
  ) {
    throw new ConflictException(error.message);
  }
  if (
    error instanceof ImagePreparationStorageError ||
    error instanceof ImagePreparationCorruptionError
  ) {
    throw new ServiceUnavailableException(
      'No se pudo acceder al almacenamiento local de imágenes.',
    );
  }
  throw error;
}

@Injectable()
export class ExploratoryImageSearchService {
  private readonly inFlight = new Map<
    string,
    { requestHash: string; promise: Promise<SearchExecutionOutcome> }
  >();

  constructor(
    private readonly drafts: ImportadorDraftStore,
    private readonly imagePreparations: ImagePreparationStore,
    @Optional()
    @Inject(IMAGE_SEARCH_PROVIDER)
    private readonly provider?: ImageSearchProvider,
  ) {}

  async listSearches(
    draftId: string,
    rawPagination: ExploratorySearchPaginationInput = {},
  ): Promise<ExploratorySearchListResult> {
    try {
      const { page, limit } = normalizePagination(rawPagination);
      await this.drafts.get(draftId);
      const manifest = await this.imagePreparations.readDraftPreparation(draftId);
      if (!manifest) {
        return {
          data: [],
          meta: { page, limit, total: 0 },
        };
      }
      const exploratory = manifest.searches.filter(
        (search) => search.purpose === 'exploratory',
      );
      const start = (page - 1) * limit;
      const pageItems = exploratory.slice(start, start + limit);
      return {
        data: pageItems.map((search) =>
          mapSearchSummary(search, manifest.candidates),
        ),
        meta: { page, limit, total: exploratory.length },
      };
    } catch (error) {
      return mapDomainError(error);
    }
  }

  async getSearchDetail(
    draftId: string,
    searchId: string,
  ): Promise<ExploratorySearchDetailView> {
    try {
      await this.drafts.get(draftId);
      const manifest = await this.imagePreparations.readDraftPreparation(draftId);
      if (!manifest) {
        throw new NotFoundException('Búsqueda exploratoria no encontrada.');
      }
      const normalizedSearchId = typeof searchId === 'string' ? searchId.trim() : '';
      const search = manifest.searches.find(
        (item) => item.id === normalizedSearchId && item.purpose === 'exploratory',
      );
      if (!search) {
        throw new NotFoundException('Búsqueda exploratoria no encontrada.');
      }
      const candidates = manifest.candidates
        .filter((candidate) => candidate.searchId === search.id)
        .map(mapCandidateDetail);
      return {
        preparationRevision: manifest.revision,
        search: mapSearchSummary(search, manifest.candidates),
        candidates,
      };
    } catch (error) {
      return mapDomainError(error);
    }
  }

  async repeatSearch(
    draftId: string,
    sourceSearchId: string,
    rawInput: { idempotencyKey: string; maxResults?: number },
  ): Promise<ExploratorySearchRepeatView> {
    try {
      const input = normalizeRepeatRequest(rawInput);
      const draft = await this.drafts.get(draftId);
      const currentFichaFingerprint = draft.structuredProposal
        ? computeStructuredProposalFingerprint(draft.structuredProposal)
        : null;
      const manifest = await this.imagePreparations.readDraftPreparation(draftId);
      if (!manifest) {
        throw new NotFoundException('Búsqueda exploratoria no encontrada.');
      }
      const normalizedSourceSearchId =
        typeof sourceSearchId === 'string' ? sourceSearchId.trim() : '';
      const sourceSearch = manifest.searches.find(
        (item) =>
          item.id === normalizedSourceSearchId && item.purpose === 'exploratory',
      );
      if (!sourceSearch) {
        throw new NotFoundException('Búsqueda exploratoria no encontrada.');
      }
      const query = assertRepeatableSource(sourceSearch);
      const requestHash = hashCanonicalPayload(REPEAT_REQUEST_HASH_DOMAIN, {
        draftId,
        preparationId: manifest.id,
        sourceSearchId: sourceSearch.id,
        provider: query.provider,
        mode: 'text',
        text: query.text,
        textMatch: query.textMatch,
        maxResults: input.maxResults,
      });
      const inFlightKey = `${manifest.id}:${input.idempotencyKey}`;

      const existing = await this.imagePreparations.findOperation(
        manifest.id,
        input.idempotencyKey,
      );
      if (existing) {
        const outcome = this.replayExisting(
          existing,
          requestHash,
          manifest.id,
          currentFichaFingerprint,
        );
        return this.buildRepeatView(sourceSearch.id, outcome);
      }

      const provider = this.provider;
      if (!provider) {
        throw new ServiceUnavailableException(
          'No hay proveedor de búsqueda configurado.',
        );
      }
      if (provider.id !== query.provider) {
        throw new ConflictException(
          'El proveedor activo no coincide con el proveedor de la búsqueda original.',
        );
      }
      const capabilities = provider.getCapabilities();
      if (
        !capabilities.text ||
        !capabilities.textMatch[
          query.textMatch === 'all_terms' ? 'allTerms' : 'anyTerms'
        ]
      ) {
        throw new ConflictException(
          `El proveedor ${provider.id} no soporta la búsqueda textual solicitada.`,
        );
      }

      const inFlight = this.inFlight.get(inFlightKey);
      if (inFlight) {
        if (inFlight.requestHash !== requestHash) {
          throw new ConflictException(
            'La clave de idempotencia ya está en uso con un payload distinto.',
          );
        }
        const outcome = await inFlight.promise;
        return this.buildRepeatView(
          sourceSearch.id,
          outcome.replayed ? outcome : { ...outcome, replayed: true },
        );
      }

      const promise = Promise.resolve().then(() =>
        this.executeAndPersist({
          draftId,
          preparationId: manifest.id,
          preparationRevision: manifest.revision,
          input: {
            text: query.text,
            textMatch: query.textMatch,
            maxResults: input.maxResults,
            idempotencyKey: input.idempotencyKey,
          },
          requestHash,
          provider,
          currentFichaFingerprint,
          repeatedFromSearchId: sourceSearch.id,
          capabilityAsConflict: true,
        }),
      );
      this.inFlight.set(inFlightKey, { requestHash, promise });
      try {
        return this.buildRepeatView(sourceSearch.id, await promise);
      } finally {
        if (this.inFlight.get(inFlightKey)?.promise === promise) {
          this.inFlight.delete(inFlightKey);
        }
      }
    } catch (error) {
      return mapDomainError(error);
    }
  }

  async discardCandidate(
    draftId: string,
    searchId: string,
    candidateId: string,
    rawInput: { expectedRevision: number; idempotencyKey: string },
  ): Promise<ExploratorySearchDiscardView> {
    try {
      const idempotencyKey = normalizeIdempotencyKey(rawInput.idempotencyKey);
      if (
        !Number.isInteger(rawInput.expectedRevision) ||
        rawInput.expectedRevision < 0
      ) {
        throw new BadRequestException(
          'expectedRevision debe ser un entero >= 0.',
        );
      }
      await this.drafts.get(draftId);
      const normalizedSearchId = typeof searchId === 'string' ? searchId.trim() : '';
      const normalizedCandidateId =
        typeof candidateId === 'string' ? candidateId.trim() : '';
      if (!normalizedSearchId) {
        throw new NotFoundException('Búsqueda exploratoria no encontrada.');
      }
      if (!normalizedCandidateId) {
        throw new NotFoundException('Candidato de imágenes no encontrado.');
      }
      const result = await this.imagePreparations.discardExploratoryCandidate(
        draftId,
        normalizedSearchId,
        normalizedCandidateId,
        {
          expectedRevision: rawInput.expectedRevision,
          idempotencyKey,
        },
      );
      return {
        searchId: normalizedSearchId,
        candidate: mapCandidateDetail(result.result),
        preparationRevision: result.manifest.revision,
        replayed: result.replayed,
      };
    } catch (error) {
      return mapDomainError(error);
    }
  }

  async search(
    draftId: string,
    rawInput: ExploratoryImageSearchInput,
  ): Promise<ExploratoryImageSearchView> {
    try {
      const input = normalizeRequest(rawInput);
      const provider = this.provider;
      if (!provider) {
        throw new ServiceUnavailableException('No hay proveedor de búsqueda configurado.');
      }
      const draft = await this.drafts.get(draftId);
      const currentFichaFingerprint = draft.structuredProposal
        ? computeStructuredProposalFingerprint(draft.structuredProposal)
        : null;
      const preparation = await this.imagePreparations.getOrCreateDraftPreparation(draftId);
      const requestHash = hashCanonicalPayload(REQUEST_HASH_DOMAIN, {
        draftId,
        preparationId: preparation.id,
        provider: provider.id,
        mode: 'text',
        text: input.text,
        textMatch: input.textMatch,
        maxResults: input.maxResults,
      });
      const inFlightKey = `${preparation.id}:${input.idempotencyKey}`;

      const existing = await this.imagePreparations.findOperation(
        preparation.id,
        input.idempotencyKey,
      );
      if (existing) {
        return this.buildSearchView(
          this.replayExisting(
            existing,
            requestHash,
            preparation.id,
            currentFichaFingerprint,
          ),
        );
      }

      const inFlight = this.inFlight.get(inFlightKey);
      if (inFlight) {
        if (inFlight.requestHash !== requestHash) {
          throw new ConflictException(
            'La clave de idempotencia ya está en uso con un payload distinto.',
          );
        }
        const outcome = await inFlight.promise;
        return this.buildSearchView(
          outcome.replayed ? outcome : { ...outcome, replayed: true },
        );
      }

      const promise = Promise.resolve().then(() =>
        this.executeAndPersist({
          draftId,
          preparationId: preparation.id,
          preparationRevision: preparation.revision,
          input,
          requestHash,
          provider,
          currentFichaFingerprint,
          repeatedFromSearchId: null,
          capabilityAsConflict: false,
        }),
      );
      this.inFlight.set(inFlightKey, { requestHash, promise });
      try {
        return this.buildSearchView(await promise);
      } finally {
        if (this.inFlight.get(inFlightKey)?.promise === promise) {
          this.inFlight.delete(inFlightKey);
        }
      }
    } catch (error) {
      return mapDomainError(error);
    }
  }

  private replayExisting(
    operation: {
      action: string;
      requestHash?: string | null;
      result: unknown;
    },
    requestHash: string,
    preparationId: string,
    currentFichaFingerprint: string | null,
  ): SearchExecutionOutcome {
    if (
      operation.action !== 'record_exploratory_search' ||
      !operation.requestHash ||
      operation.requestHash !== requestHash
    ) {
      throw new ConflictException(
        'La clave de idempotencia ya fue usada con otra operación o payload distinto.',
      );
    }
    const result = operation.result as Partial<RecordExploratorySearchWithCandidatesResult> | null;
    if (!result || !result.search || !Array.isArray(result.candidates)) {
      throw new ConflictException(
        'La operación idempotente existente no permite replay seguro.',
      );
    }
    const search = {
      ...result.search,
      repeatedFromSearchId: result.search.repeatedFromSearchId ?? null,
    } as ImagePreparationSearch;
    return {
      preparationId,
      search,
      candidates: result.candidates,
      currentFichaFingerprint,
      replayed: true,
    };
  }

  private async executeAndPersist(args: {
    draftId: string;
    preparationId: string;
    preparationRevision: number;
    input: {
      text: string;
      textMatch: TextMatchStrategy;
      maxResults: number;
      idempotencyKey: string;
    };
    requestHash: string;
    provider: ImageSearchProvider;
    currentFichaFingerprint: string | null;
    repeatedFromSearchId: string | null;
    capabilityAsConflict: boolean;
  }): Promise<SearchExecutionOutcome> {
    const { provider, input } = args;
    const providerId = provider.id;
    const capabilities = provider.getCapabilities();
    if (
      !capabilities.text ||
      !capabilities.textMatch[
        input.textMatch === 'all_terms' ? 'allTerms' : 'anyTerms'
      ]
    ) {
      const message = `El proveedor ${providerId} no soporta la búsqueda textual solicitada.`;
      if (args.capabilityAsConflict) throw new ConflictException(message);
      throw new BadRequestException(message);
    }

    // Provider invocation happens outside all persistence/draft locks.
    const providerResult = await provider.search({
      mode: 'text',
      text: input.text,
      textMatch: input.textMatch,
      maxResults: input.maxResults,
    });
    if (providerResult.providerId !== providerId) {
      throw new ServiceUnavailableException(
        'El proveedor devolvió un identificador que no coincide con el registrado.',
      );
    }
    if (providerResult.executionMode !== 'text_only') {
      throw new ServiceUnavailableException(
        'El proveedor devolvió un modo de ejecución incompatible con la búsqueda textual.',
      );
    }

    const candidates = providerResult.candidates.map((candidate) => {
      const providerResultId = candidate.providerResultId.trim();
      const sourcePageUrl = candidate.sourcePageUrl.trim();
      const originalImageUrl = candidate.originalImageUrl.trim();
      const previewImageUrl = candidate.previewImageUrl ?? null;
      if (!providerResultId || !sourcePageUrl || !originalImageUrl) {
        throw new ServiceUnavailableException(
          'El proveedor devolvió un candidato con procedencia incompleta.',
        );
      }
      if (!validatePreviewImageUrlSyntax(previewImageUrl).ok) {
        throw new ServiceUnavailableException(
          'El proveedor devolvió una fuente de previsualización inválida.',
        );
      }
      const license = {
        status: candidate.license.status,
        name: candidate.license.name,
        url: candidate.license.url,
        attribution: candidate.license.attribution,
        verification: 'not_verified' as const,
      };
      const match = {
        quality: candidate.match.quality,
        score: candidate.match.score,
        labels: [...candidate.match.labels],
      };
      return {
        provider: providerId,
        external: {
          provider: providerId,
          providerResultId,
          sourcePageUrl,
          originalImageUrl,
        },
        title: candidate.title,
        author: candidate.author,
        thumbnail: null,
        previewStatus: 'not_downloaded' as const,
        match,
        license,
        origins: [
          {
            provider: providerId,
            providerResultId,
            sourcePageUrl,
            originalImageUrl,
            previewImageUrl,
            modality: 'text' as const,
            match: { ...match, labels: [...match.labels] },
            license: { ...license },
          },
        ],
      };
    });

    const draft = await this.drafts.get(args.draftId);
    const fichaFingerprint = draft.structuredProposal
      ? computeStructuredProposalFingerprint(draft.structuredProposal)
      : null;

    let expectedRevision = args.preparationRevision;
    let lastConflict: unknown = null;
    for (let attempt = 0; attempt < MAX_SEARCH_ATTEMPTS; attempt += 1) {
      try {
        const result = await this.imagePreparations.recordExploratorySearchWithCandidates(
          args.preparationId,
          {
            mode: 'text',
            text: input.text,
            textMatch: input.textMatch,
            referenceId: null,
            visualSimilarity: null,
            combinedStrategy: null,
            target: null,
            provider: providerId,
            providers: [providerId],
            executionMode: 'text_only',
            fichaFingerprint,
            repeatedFromSearchId: args.repeatedFromSearchId,
            candidates,
          },
          {
            expectedRevision,
            idempotencyKey: input.idempotencyKey,
            requestHash: args.requestHash,
          },
        );
        const outcome = result.result;
        const latestDraft = await this.drafts.get(args.draftId);
        const latestFingerprint = latestDraft.structuredProposal
          ? computeStructuredProposalFingerprint(latestDraft.structuredProposal)
          : null;
        return {
          preparationId: args.preparationId,
          search: outcome.search,
          candidates: outcome.candidates,
          currentFichaFingerprint: latestFingerprint,
          replayed: result.replayed,
        };
      } catch (error) {
        if (error instanceof ImagePreparationRevisionConflictError) {
          lastConflict = error;
          const refreshed = await this.imagePreparations.getPreparation(args.preparationId);
          expectedRevision = refreshed.revision;
          continue;
        }
        if (error instanceof ImagePreparationIdempotencyConflictError) {
          // Another same-key operation completed concurrently; reload for replay.
          const existing = await this.imagePreparations.findOperation(
            args.preparationId,
            input.idempotencyKey,
          );
          if (existing) {
            return this.replayExisting(
              existing,
              args.requestHash,
              args.preparationId,
              args.currentFichaFingerprint,
            );
          }
        }
        throw error;
      }
    }
    throw new ConflictException(
      lastConflict instanceof Error
        ? lastConflict.message
        : 'No se pudo persistir la búsqueda por conflictos concurrentes.',
    );
  }

  private buildSearchView(
    outcome: SearchExecutionOutcome,
  ): ExploratoryImageSearchView {
    return {
      preparationId: outcome.preparationId,
      search: outcome.search,
      candidates: outcome.candidates,
      currentFichaFingerprint: outcome.currentFichaFingerprint,
      verifiable: outcome.search.fichaFingerprint !== null,
      outdated: isSearchPotentiallyOutdated(
        outcome.search,
        outcome.currentFichaFingerprint,
      ),
      replayed: outcome.replayed,
    };
  }

  private buildRepeatView(
    sourceSearchId: string,
    outcome: SearchExecutionOutcome,
  ): ExploratorySearchRepeatView {
    return {
      sourceSearchId,
      repeatedFromSearchId:
        outcome.search.repeatedFromSearchId ?? sourceSearchId,
      search: mapSearchSummary(outcome.search, outcome.candidates),
      candidates: outcome.candidates.map(mapCandidateDetail),
      currentFichaFingerprint: outcome.currentFichaFingerprint,
      verifiable: outcome.search.fichaFingerprint !== null,
      outdated: isSearchPotentiallyOutdated(
        outcome.search,
        outcome.currentFichaFingerprint,
      ),
      replayed: outcome.replayed,
    };
  }
}
