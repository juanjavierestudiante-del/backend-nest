import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  GatewayTimeoutException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ImportadorDraftStore } from '../drafts/importador-draft.store.js';
import type { ImagePreparationCandidate } from './image-preparation.types.js';
import {
  ImagePreparationCandidateAlreadyDiscardedError,
  ImagePreparationCandidateNotFoundError,
  ImagePreparationClosedError,
  ImagePreparationCorruptionError,
  ImagePreparationDurabilityError,
  ImagePreparationIdempotencyConflictError,
  ImagePreparationNotFoundError,
  ImagePreparationRevisionConflictError,
  ImagePreparationSearchNotFoundError,
  ImagePreparationStorageError,
  ImagePreparationValidationError,
} from './image-preparation.errors.js';
import {
  candidateThumbnailOperationPayload,
  ImagePreparationStore,
  operationPayloadHash,
  type CachedCandidateThumbnailResult,
} from './image-preparation.store.js';
import {
  ImagePreviewContentError,
  ImagePreviewContentTooLargeError,
  ImagePreviewDecodeError,
  ImagePreviewError,
  ImagePreviewOperationConflictError,
  ImagePreviewOriginNotFoundError,
  ImagePreviewOutputTooLargeError,
  ImagePreviewRedirectError,
  ImagePreviewSourceInvalidError,
  ImagePreviewSourceUnavailableError,
  ImagePreviewSsrfError,
  ImagePreviewTimeoutError,
  ImagePreviewTransportError,
  ImagePreviewUnsupportedFormatError,
} from './image-preview.errors.js';
import {
  MAX_PREVIEW_INPUT_BYTES,
  MAX_PREVIEW_OUTPUT_BYTES,
  MAX_PREVIEW_REDIRECTS,
  MAX_PREVIEW_THUMBNAIL_HEIGHT,
  MAX_PREVIEW_THUMBNAIL_WIDTH,
  PREVIEW_FETCH_TIMEOUT_MS,
  PREVIEW_MAX_CONCURRENCY,
  PREVIEW_OUTPUT_MIME,
  THUMBNAIL_FILE_ID_PATTERN,
} from './image-preview.limits.js';
import { ImagePreviewProcessor } from './image-preview.processor.js';
import {
  IMAGE_PREVIEW_SOURCE_RESOLVER,
  ExplicitOriginPreviewSourceResolver,
  type ImagePreviewOriginSelection,
  type ImagePreviewSourceResolver,
} from './image-preview.source.js';
import {
  ImagePreviewSsrfPolicy,
  type ApprovedPreviewDestination,
} from './image-preview.ssrf-policy.js';
import {
  IMAGE_PREVIEW_TRANSPORT,
  type ImagePreviewTransport,
  type ImagePreviewTransportResponse,
} from './image-preview.transport.js';

export interface CandidatePreviewView {
  searchId: string;
  candidateId: string;
  previewStatus: 'cached';
  thumbnail: {
    fileId: string;
    mime: typeof PREVIEW_OUTPUT_MIME;
    size: number;
    sha256: string;
  };
  width: number;
  height: number;
  generatedAt: string;
  replayed: boolean;
}

export interface CandidatePreviewFile {
  bytes: Buffer;
  mime: typeof PREVIEW_OUTPUT_MIME;
  size: number;
  sha256: string;
  width: number;
  height: number;
}

const MAX_STORE_ATTEMPTS = 3;
const MAX_KEY_LENGTH = 200;

function normalizeIdempotencyKey(value: unknown): string {
  const key = typeof value === 'string' ? value.trim() : '';
  if (!key) throw new BadRequestException('idempotencyKey es obligatorio.');
  if (key.length > MAX_KEY_LENGTH) {
    throw new BadRequestException(
      `idempotencyKey no puede superar ${MAX_KEY_LENGTH} caracteres.`,
    );
  }
  return key;
}

function normalizeIdentifier(value: unknown, name: string): string {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!normalized) {
    if (name === 'searchId') throw new NotFoundException('Búsqueda exploratoria no encontrada.');
    if (name === 'candidateId') {
      throw new NotFoundException('Candidato de imágenes no encontrado.');
    }
    throw new BadRequestException(`${name} es obligatorio.`);
  }
  return normalized;
}

function normalizeOriginSelection(
  value: unknown,
): ImagePreviewOriginSelection | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'object') {
    throw new BadRequestException('La selección de origen es inválida.');
  }
  const raw = value as Record<string, unknown>;
  const provider = typeof raw.provider === 'string' ? raw.provider.trim() : '';
  const providerResultId =
    typeof raw.providerResultId === 'string' ? raw.providerResultId.trim() : '';
  const modality = raw.modality;
  if (
    !provider ||
    !providerResultId ||
    (modality !== 'text' && modality !== 'visual' && modality !== 'combined')
  ) {
    throw new BadRequestException('La selección de origen es inválida.');
  }
  return { provider, providerResultId, modality };
}

function getSingleHeader(
  headers: ImagePreviewTransportResponse['headers'],
  name: string,
): string | null {
  const wanted = name.toLowerCase();
  const matches = Object.entries(headers).filter(
    ([key]) => key.toLowerCase() === wanted,
  );
  if (matches.length !== 1) return null;
  const value = matches[0][1];
  return typeof value === 'string' ? value : null;
}

function mapPreviewError(error: unknown): never {
  if (
    error instanceof BadRequestException ||
    error instanceof ConflictException ||
    error instanceof NotFoundException ||
    error instanceof ServiceUnavailableException ||
    error instanceof BadGatewayException ||
    error instanceof GatewayTimeoutException ||
    error instanceof UnprocessableEntityException
  ) {
    throw error;
  }
  if (
    error instanceof ImagePreviewUnsupportedFormatError ||
    error instanceof ImagePreviewOutputTooLargeError ||
    error instanceof ImagePreviewContentError ||
    error instanceof ImagePreviewDecodeError ||
    error instanceof ImagePreviewSsrfError ||
    error instanceof ImagePreviewRedirectError
  ) {
    throw new UnprocessableEntityException(
      error instanceof ImagePreviewSsrfError || error instanceof ImagePreviewRedirectError
        ? 'La fuente de la miniatura no cumple la política de seguridad.'
        : 'El contenido remoto no es una imagen permitida o no cumple los límites.',
    );
  }
  if (error instanceof ImagePreviewOriginNotFoundError) {
    throw new NotFoundException(
      'El origen seleccionado no existe en el candidato.',
    );
  }
  if (error instanceof ImagePreviewSourceInvalidError) {
    throw new UnprocessableEntityException(
      'La fuente explícita de previsualización no es una URL HTTPS válida.',
    );
  }
  if (error instanceof ImagePreviewSourceUnavailableError) {
    throw new ConflictException(
      'El candidato no dispone de una fuente explícita de previsualización.',
    );
  }
  if (error instanceof ImagePreviewTimeoutError) {
    throw new GatewayTimeoutException(
      'La obtención de la miniatura agotó el tiempo máximo permitido.',
    );
  }
  if (error instanceof ImagePreviewTransportError) {
    if (error.code === 'transport_disabled') {
      throw new ServiceUnavailableException(
        'El transporte remoto de miniaturas está deshabilitado en esta fase.',
      );
    }
    throw new BadGatewayException(
      'No se pudo obtener la fuente remota de la miniatura.',
    );
  }
  if (error instanceof ImagePreviewOperationConflictError) {
    throw new ConflictException(error.message);
  }
  if (error instanceof ImagePreviewError) {
    throw new UnprocessableEntityException(
      'No se pudo procesar la previsualización solicitada.',
    );
  }
  if (
    error instanceof ImagePreparationCandidateAlreadyDiscardedError ||
    error instanceof ImagePreparationRevisionConflictError ||
    error instanceof ImagePreparationIdempotencyConflictError ||
    error instanceof ImagePreparationClosedError
  ) {
    throw new ConflictException(error.message);
  }
  if (
    error instanceof ImagePreparationSearchNotFoundError ||
    error instanceof ImagePreparationCandidateNotFoundError ||
    error instanceof ImagePreparationNotFoundError
  ) {
    throw new NotFoundException('Previsualización no encontrada.');
  }
  if (error instanceof ImagePreparationValidationError) {
    throw new BadRequestException(error.message);
  }
  if (
    error instanceof ImagePreparationStorageError ||
    error instanceof ImagePreparationDurabilityError ||
    error instanceof ImagePreparationCorruptionError
  ) {
    throw new ServiceUnavailableException(
      'No se pudo acceder al almacenamiento local de miniaturas.',
    );
  }
  throw error;
}

@Injectable()
export class ImagePreviewService {
  private readonly inFlight = new Map<
    string,
    { payloadHash: string; promise: Promise<CandidatePreviewView> }
  >();
  private activeProcessing = 0;
  private readonly processingWaiters: Array<() => void> = [];

  constructor(
    private readonly drafts: ImportadorDraftStore,
    private readonly imagePreparations: ImagePreparationStore,
    private readonly processor: ImagePreviewProcessor,
    private readonly policy: ImagePreviewSsrfPolicy,
    @Optional()
    @Inject(IMAGE_PREVIEW_TRANSPORT)
    private readonly transport?: ImagePreviewTransport,
    @Optional()
    @Inject(IMAGE_PREVIEW_SOURCE_RESOLVER)
    private readonly sourceResolver?: ImagePreviewSourceResolver,
  ) {}

  async requestPreview(
    draftId: string,
    searchId: string,
    candidateId: string,
    rawInput: {
      idempotencyKey: string;
      origin?: ImagePreviewOriginSelection | null;
    },
  ): Promise<CandidatePreviewView> {
    try {
      const idempotencyKey = normalizeIdempotencyKey(rawInput.idempotencyKey);
      const originSelection = normalizeOriginSelection(rawInput.origin);
      const normalizedDraftId = normalizeIdentifier(draftId, 'draftId');
      const normalizedSearchId = normalizeIdentifier(searchId, 'searchId');
      const normalizedCandidateId = normalizeIdentifier(candidateId, 'candidateId');
      await this.drafts.get(normalizedDraftId);
      const manifest = await this.imagePreparations.readDraftPreparation(
        normalizedDraftId,
      );
      if (!manifest) {
        throw new NotFoundException('Búsqueda exploratoria no encontrada.');
      }
      const search = manifest.searches.find(
        (item) =>
          item.id === normalizedSearchId && item.purpose === 'exploratory',
      );
      if (!search) {
        throw new NotFoundException('Búsqueda exploratoria no encontrada.');
      }
      const candidate = manifest.candidates.find(
        (item) =>
          item.id === normalizedCandidateId && item.searchId === search.id,
      );
      if (!candidate) {
        throw new NotFoundException('Candidato de imágenes no encontrado.');
      }
      const payload = candidateThumbnailOperationPayload(
        normalizedDraftId,
        search.id,
        candidate.id,
        originSelection,
      );
      const payloadHash = operationPayloadHash(payload);
      const inFlightKey = `${manifest.id}:${idempotencyKey}`;

      // La idempotencia se consulta antes de cualquier resolución, transporte o
      // procesamiento. Un replay seguro no requiere fuente ni transporte.
      const existing = await this.imagePreparations.findOperation(
        manifest.id,
        idempotencyKey,
      );
      if (existing) {
        return await this.replayExistingOperation(
          draftId,
          existing,
          payloadHash,
          search.id,
          candidate.id,
        );
      }

      if (candidate.status === 'discarded') {
        throw new ImagePreparationCandidateAlreadyDiscardedError(candidate.id);
      }

      const inFlight = this.inFlight.get(inFlightKey);
      if (inFlight) {
        if (inFlight.payloadHash !== payloadHash) {
          throw new ImagePreviewOperationConflictError(
            'La clave de idempotencia ya está en uso con un payload distinto.',
          );
        }
        const view = await inFlight.promise;
        return view.replayed ? view : { ...view, replayed: true };
      }

      if (candidate.previewStatus === 'cached' && candidate.thumbnail) {
        const promise = this.reuseCachedThumbnail(
          normalizedDraftId,
          manifest.id,
          manifest.revision,
          search.id,
          candidate,
          idempotencyKey,
          payloadHash,
          originSelection,
        );
        this.inFlight.set(inFlightKey, { payloadHash, promise });
        try {
          return await promise;
        } finally {
          if (this.inFlight.get(inFlightKey)?.promise === promise) {
            this.inFlight.delete(inFlightKey);
          }
        }
      }

      const promise = this.generateAndPersist(
        normalizedDraftId,
        manifest.id,
        manifest.revision,
        search.id,
        candidate,
        idempotencyKey,
        payloadHash,
        originSelection,
      );
      this.inFlight.set(inFlightKey, { payloadHash, promise });
      try {
        return await promise;
      } finally {
        if (this.inFlight.get(inFlightKey)?.promise === promise) {
          this.inFlight.delete(inFlightKey);
        }
      }
    } catch (error) {
      return mapPreviewError(error);
    }
  }

  async getPreviewFile(
    draftId: string,
    searchId: string,
    candidateId: string,
  ): Promise<CandidatePreviewFile> {
    try {
      const normalizedDraftId = normalizeIdentifier(draftId, 'draftId');
      const normalizedSearchId = normalizeIdentifier(searchId, 'searchId');
      const normalizedCandidateId = normalizeIdentifier(candidateId, 'candidateId');
      await this.drafts.get(normalizedDraftId);
      const stored = await this.imagePreparations.readCandidateThumbnail(
        normalizedDraftId,
        normalizedSearchId,
        normalizedCandidateId,
      );
      if (!stored) {
        throw new NotFoundException('Miniatura no encontrada para el candidato.');
      }
      const metadata = await this.processor.validateStoredThumbnail(stored.bytes);
      if (
        metadata.mime !== stored.thumbnail.mime ||
        metadata.size !== stored.thumbnail.size ||
        metadata.sha256 !== stored.thumbnail.sha256
      ) {
        throw new ImagePreparationStorageError(
          'La miniatura almacenada no coincide con su referencia.',
        );
      }
      return {
        bytes: stored.bytes,
        mime: metadata.mime,
        size: metadata.size,
        sha256: metadata.sha256,
        width: metadata.width,
        height: metadata.height,
      };
    } catch (error) {
      return mapPreviewError(error);
    }
  }

  private async reuseCachedThumbnail(
    draftId: string,
    preparationId: string,
    preparationRevision: number,
    searchId: string,
    candidate: ImagePreparationCandidate,
    idempotencyKey: string,
    payloadHash: string,
    originSelection: ImagePreviewOriginSelection | null,
  ): Promise<CandidatePreviewView> {
    if (!candidate.thumbnail) {
      throw new ImagePreparationStorageError(
        'La miniatura almacenada no tiene referencia válida.',
      );
    }
    const stored = await this.imagePreparations.readCandidateThumbnail(
      draftId,
      searchId,
      candidate.id,
    );
    if (!stored) {
      throw new ImagePreparationStorageError(
        'La miniatura almacenada no pudo leerse.',
      );
    }
    const validated = await this.processor.validateStoredThumbnail(stored.bytes);
    if (
      validated.sha256 !== stored.thumbnail.sha256 ||
      validated.size !== stored.thumbnail.size ||
      validated.mime !== stored.thumbnail.mime
    ) {
      throw new ImagePreparationStorageError(
        'La miniatura almacenada no supera la verificación de integridad.',
      );
    }
    return this.persistWithRetry(
      draftId,
      preparationId,
      preparationRevision,
      searchId,
      candidate.id,
      stored.bytes,
      validated.width,
      validated.height,
      idempotencyKey,
      payloadHash,
      originSelection,
    );
  }

  private async generateAndPersist(
    draftId: string,
    preparationId: string,
    preparationRevision: number,
    searchId: string,
    candidate: ImagePreparationCandidate,
    idempotencyKey: string,
    payloadHash: string,
    originSelection: ImagePreviewOriginSelection | null,
  ): Promise<CandidatePreviewView> {
    const resolver =
      this.sourceResolver ?? new ExplicitOriginPreviewSourceResolver();
    const source = await resolver.resolve(candidate, originSelection);
    if (!source || typeof source.url !== 'string' || source.url.trim().length === 0) {
      throw new ImagePreviewSourceUnavailableError(
        'El candidato no dispone de una fuente explícita de previsualización.',
      );
    }
    if (!this.transport) {
      throw new ImagePreviewTransportError(
        'El transporte remoto de miniaturas está deshabilitado en esta fase.',
        'transport_disabled',
      );
    }
    const transport = this.transport;
    const generated = await this.runBounded(async () => {
      const sourceBytes = await this.fetchValidatedBytes(source.url, transport);
      return this.processor.generateThumbnail(sourceBytes);
    });
    // Persistencia con revisión optimista; un conflicto reintenta solo la
    // persistencia y nunca repite transporte ni procesamiento.
    return this.persistWithRetry(
      draftId,
      preparationId,
      preparationRevision,
      searchId,
      candidate.id,
      generated.bytes,
      generated.width,
      generated.height,
      idempotencyKey,
      payloadHash,
      originSelection,
    );
  }

  private async persistWithRetry(
    draftId: string,
    preparationId: string,
    initialRevision: number,
    searchId: string,
    candidateId: string,
    bytes: Buffer,
    width: number,
    height: number,
    idempotencyKey: string,
    payloadHash: string,
    originSelection: ImagePreviewOriginSelection | null,
  ): Promise<CandidatePreviewView> {
    let expectedRevision = initialRevision;
    for (let attempt = 0; attempt < MAX_STORE_ATTEMPTS; attempt += 1) {
      try {
        const result = await this.imagePreparations.cacheCandidateThumbnail(
          draftId,
          searchId,
          candidateId,
          {
            bytes,
            mime: PREVIEW_OUTPUT_MIME,
            width,
            height,
            originSelection,
          },
          {
            expectedRevision,
            idempotencyKey,
          },
        );
        return this.viewFromResult(result.result, result.replayed);
      } catch (error) {
        if (error instanceof ImagePreparationRevisionConflictError) {
          const refreshed = await this.imagePreparations.readDraftPreparation(draftId);
          if (!refreshed) {
            throw new NotFoundException('Preparación de imágenes no encontrada.');
          }
          expectedRevision = refreshed.revision;
          continue;
        }
        if (error instanceof ImagePreparationIdempotencyConflictError) {
          const existing = await this.imagePreparations.findOperation(
            preparationId,
            idempotencyKey,
          );
          if (existing) {
            return await this.replayExistingOperation(
              draftId,
              existing,
              payloadHash,
              searchId,
              candidateId,
            );
          }
        }
        throw error;
      }
    }
    throw new ConflictException(
      'No se pudo persistir la miniatura por conflictos concurrentes de revisión.',
    );
  }

  private viewFromResult(
    result: CachedCandidateThumbnailResult,
    replayed: boolean,
  ): CandidatePreviewView {
    return {
      searchId: result.searchId,
      candidateId: result.candidateId,
      previewStatus: 'cached',
      thumbnail: {
        fileId: result.thumbnail.fileId,
        mime: PREVIEW_OUTPUT_MIME,
        size: result.thumbnail.size,
        sha256: result.thumbnail.sha256 as string,
      },
      width: result.width,
      height: result.height,
      generatedAt: result.generatedAt,
      replayed,
    };
  }

  private async replayExistingOperation(
    draftId: string,
    operation: {
      action: string;
      payloadHash: string;
      createdAt: string;
      result: unknown;
    },
    payloadHash: string,
    searchId: string,
    candidateId: string,
  ): Promise<CandidatePreviewView> {
    if (
      operation.action !== 'cache_candidate_thumbnail' ||
      operation.payloadHash !== payloadHash
    ) {
      throw new ImagePreviewOperationConflictError(
        'La clave de idempotencia ya fue usada con otra operación o payload distinto.',
      );
    }
    const result = operation.result as Partial<CachedCandidateThumbnailResult> | null;
    if (
      !result ||
      result.searchId !== searchId ||
      result.candidateId !== candidateId ||
      result.previewStatus !== 'cached' ||
      !result.thumbnail ||
      typeof result.thumbnail.fileId !== 'string' ||
      !THUMBNAIL_FILE_ID_PATTERN.test(result.thumbnail.fileId) ||
      result.thumbnail.mime !== PREVIEW_OUTPUT_MIME ||
      typeof result.thumbnail.sha256 !== 'string' ||
      result.thumbnail.fileId !== `thumb_${result.thumbnail.sha256}` ||
      !Number.isInteger(result.thumbnail.size) ||
      result.thumbnail.size < 1 ||
      result.thumbnail.size > MAX_PREVIEW_OUTPUT_BYTES ||
      !Number.isInteger(result.width) ||
      !Number.isInteger(result.height) ||
      (result.width as number) < 1 ||
      (result.width as number) > MAX_PREVIEW_THUMBNAIL_WIDTH ||
      (result.height as number) < 1 ||
      (result.height as number) > MAX_PREVIEW_THUMBNAIL_HEIGHT
    ) {
      throw new ImagePreviewOperationConflictError(
        'La operación idempotente existente no permite un replay seguro.',
      );
    }
    // El replay no vuelve a descargar ni a decodificar, pero exige que el
    // archivo local referenciado siga existiendo y coincidiendo con su hash.
    const stored = await this.imagePreparations.readCandidateThumbnail(
      draftId,
      searchId,
      candidateId,
    );
    if (
      !stored ||
      stored.thumbnail.fileId !== result.thumbnail.fileId ||
      stored.thumbnail.sha256 !== result.thumbnail.sha256 ||
      stored.thumbnail.size !== result.thumbnail.size ||
      stored.thumbnail.mime !== PREVIEW_OUTPUT_MIME
    ) {
      throw new ImagePreparationStorageError(
        'La miniatura almacenada no coincide con la operación idempotente.',
      );
    }
    return {
      searchId,
      candidateId,
      previewStatus: 'cached',
      thumbnail: {
        fileId: result.thumbnail.fileId,
        mime: PREVIEW_OUTPUT_MIME,
        size: result.thumbnail.size,
        sha256: result.thumbnail.sha256,
      },
      width: result.width as number,
      height: result.height as number,
      generatedAt:
        typeof result.generatedAt === 'string'
          ? result.generatedAt
          : operation.createdAt,
      replayed: true,
    };
  }

  private async fetchValidatedBytes(
    sourceUrl: string,
    transport: ImagePreviewTransport,
  ): Promise<Buffer> {
    let destination: ApprovedPreviewDestination =
      await this.policy.validateDestination(sourceUrl);
    let redirects = 0;
    while (true) {
      let response: ImagePreviewTransportResponse;
      try {
        response = await transport.fetchThumbnail({
          url: destination.url.href,
          hostname: destination.hostname,
          port: 443,
          resolvedAddresses: destination.addresses,
          maxBytes: MAX_PREVIEW_INPUT_BYTES,
          timeoutMs: PREVIEW_FETCH_TIMEOUT_MS,
        });
      } catch (error) {
        if (
          error instanceof ImagePreviewTransportError ||
          error instanceof ImagePreviewTimeoutError
        ) {
          throw error;
        }
        throw new ImagePreviewTransportError(
          'Fallo controlado del transporte de miniaturas.',
          'transport_error',
        );
      }
      if (
        !response ||
        !Number.isInteger(response.status) ||
        response.status < 100 ||
        response.status > 599 ||
        !Buffer.isBuffer(response.body)
      ) {
        throw new ImagePreviewTransportError(
          'El transporte devolvió una respuesta inválida.',
          'invalid_response',
        );
      }
      if (response.body.length > MAX_PREVIEW_INPUT_BYTES) {
        throw new ImagePreviewContentTooLargeError(
          'La respuesta remota supera el tamaño máximo permitido.',
        );
      }
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        if (redirects >= MAX_PREVIEW_REDIRECTS) {
          throw new ImagePreviewRedirectError(
            'La fuente superó el número máximo de redirecciones permitido.',
          );
        }
        destination = await this.policy.validateRedirect(
          destination,
          getSingleHeader(response.headers, 'location'),
          redirects,
        );
        redirects += 1;
        continue;
      }
      if (response.status !== 200) {
        throw new ImagePreviewTransportError(
          `La fuente respondió con estado HTTP ${response.status}.`,
          'upstream_http_error',
        );
      }
      return response.body;
    }
  }

  private async runBounded<T>(task: () => Promise<T>): Promise<T> {
    if (this.activeProcessing >= PREVIEW_MAX_CONCURRENCY) {
      await new Promise<void>((resolve) => {
        this.processingWaiters.push(resolve);
      });
    }
    this.activeProcessing += 1;
    try {
      return await task();
    } finally {
      this.activeProcessing -= 1;
      const next = this.processingWaiters.shift();
      if (next) next();
    }
  }
}
