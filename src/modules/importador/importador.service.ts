import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { AuthUser } from '../../common/decorators/current-user.decorator.js';
import { FichaApprovalService, type ApproveFichaInput } from './approval/ficha-approval.service.js';
import { ImportadorDraftStore, type StoredAttachmentFile } from './drafts/importador-draft.store.js';
import { OpenCodeClient, OpenCodeRunError } from './opencode/opencode.client.js';
import { OpenCodeManagerService } from './opencode/opencode.manager.js';
import {
  FichaSnapshot,
  ImportadorDraft,
  ImportadorDraftSummary,
  ImportadorDraftView,
  ImportadorProductOption,
  ImportadorRun,
  ImportadorWorkMode,
  OpenCodeStatus,
  ProposalRegenerationScope,
} from './importador.types.js';
import { EnviarMensajeDto } from './dto/enviar-mensaje.dto.js';
import { ImportadorProductContextService } from './products/importador-product-context.service.js';
import {
  ImportadorPublishService,
  type PublicarProductoResult,
} from './publication/importador-publish.service.js';
import { PublicarProductoDto } from './dto/publicar-producto.dto.js';
import { ImportadorProposalService } from './proposals/importador-proposal.service.js';
import {
  ExploratoryImageSearchService,
  type ExploratoryImageSearchInput,
  type ExploratoryImageSearchView,
  type ExploratorySearchDetailView,
  type ExploratorySearchDiscardView,
  type ExploratorySearchListResult,
  type ExploratorySearchPaginationInput,
  type ExploratorySearchRepeatView,
} from './images/exploratory-image-search.service.js';
import type {
  ImportadorAttributeOption,
  ImportadorCategoryOption,
  ProposalCreateAttributeInput,
  ProposalCreateCustomAttributeInput,
  ProposalCreatePresentationInput,
  ProposalCreateVariantInput,
  ProposalUpdateAttributeInput,
  ProposalUpdateCategoryInput,
  ProposalUpdatePresentationInput,
  ProposalUpdateProductInput,
  ProposalUpdateVariantAxisInput,
  ProposalUpdateVariantInput,
} from './proposals/importador-proposal.service.js';
import {
  ImagePreviewService,
  type CandidatePreviewFile,
  type CandidatePreviewView,
} from './images/image-preview.service.js';

const MAX_TOTAL_ATTACHMENT_BYTES = 12 * 1024 * 1024;
const SHUTDOWN_MESSAGE =
  'La operación se interrumpió porque el servidor local se está cerrando. Puedes volver a intentarlo.';

@Injectable()
export class ImportadorService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ImportadorService.name);
  private readonly runs = new Map<string, ImportadorRun>();
  private shuttingDown = false;

  constructor(
    private readonly store: ImportadorDraftStore,
    private readonly manager: OpenCodeManagerService,
    private readonly client: OpenCodeClient,
    private readonly proposals: ImportadorProposalService,
    private readonly fichaApproval: FichaApprovalService,
    @Optional()
    private readonly exploratoryImages?: ExploratoryImageSearchService,
    @Optional()
    private readonly imagePreviews?: ImagePreviewService,
    @Optional()
    private readonly productContext?: ImportadorProductContextService,
    @Optional()
    private readonly publisher?: ImportadorPublishService,
  ) {}

  private async withFichaState(draft: ImportadorDraft): Promise<ImportadorDraftView> {
    return this.fichaApproval.getDraftView(draft);
  }

  async onApplicationBootstrap(): Promise<void> {
    if (!this.manager.isEnabled()) return;
    const recovered = await this.store.recoverInterrupted();
    if (recovered > 0) {
      this.logger.warn(`Se recuperaron ${recovered} borrador(es) interrumpidos.`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.shuttingDown = true;
    const active = [...this.runs.values()].filter((run) => run.status === 'running');
    for (const run of active) {
      run.status = 'error';
      run.error = SHUTDOWN_MESSAGE;
      run.finishedAt = new Date().toISOString();
      try {
        await this.store.mutate(run.draftId, (draft) => {
          if (draft.activeRunId !== run.id) return;
          draft.status = 'error';
          draft.activeRunId = null;
          draft.lastError = SHUTDOWN_MESSAGE;
          draft.messages.push({
            id: `msg_${randomUUID()}`,
            role: 'system',
            text: SHUTDOWN_MESSAGE,
            createdAt: new Date().toISOString(),
            attachmentIds: [],
            error: SHUTDOWN_MESSAGE,
          });
        });
      } catch {
        // Shutdown must not fail because a draft could not be persisted.
      }
    }
  }

  getOpenCodeStatus(): OpenCodeStatus {
    return this.manager.getStatus();
  }

  async startOpenCode(): Promise<OpenCodeStatus> {
    this.assertEnabled();
    this.assertNotExternal();
    return this.manager.start();
  }

  async stopOpenCode(): Promise<OpenCodeStatus> {
    this.assertEnabled();
    this.assertNotExternal();
    return this.manager.stop();
  }

  async restartOpenCode(): Promise<OpenCodeStatus> {
    this.assertEnabled();
    this.assertNotExternal();
    return this.manager.restart();
  }

  async createDraft(
    name: string,
    initialMessage: string,
    options: { mode?: ImportadorWorkMode; productId?: number } = {},
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    const mode = options.mode ?? 'new';
    if (mode !== 'new' && mode !== 'reference' && mode !== 'existing-copy') {
      throw new BadRequestException('Modo de trabajo del borrador inválido.');
    }
    if (mode === 'new') {
      if (options.productId !== undefined) {
        throw new BadRequestException(
          'El modo producto nuevo no acepta un producto de referencia u original.',
        );
      }
      return this.withFichaState(
        await this.store.create(name, initialMessage, { workMode: 'new' }),
      );
    }
    if (!options.productId) {
      throw new BadRequestException(
        mode === 'reference'
          ? 'Selecciona un producto activo para usar como referencia.'
          : 'Selecciona un producto activo para crear una copia editable.',
      );
    }
    const productContext = this.requireProductContext();
    const snapshot = await productContext.getActiveProductSnapshot(options.productId);
    if (mode === 'reference') {
      const draft = await this.store.create(name, initialMessage, {
        workMode: 'reference',
        referenceProduct: snapshot,
        decisionHistory: [
          {
            action: 'draft_created_with_reference',
            section: 'product',
            entityId: String(snapshot.idProducto),
            status: 'draft',
            detail: `Producto de referencia: ${snapshot.nombre} (#${snapshot.idProducto}).`,
          },
        ],
      });
      return this.withFichaState(draft);
    }
    const seedProposal = await productContext.buildSeedProposal(snapshot);
    const draft = await this.store.create(name, initialMessage, {
      workMode: 'existing-copy',
      originalProduct: snapshot,
      structuredProposal: seedProposal,
      decisionHistory: [
        {
          action: 'draft_created_from_existing_copy',
          section: 'product',
          entityId: String(snapshot.idProducto),
          status: 'accepted',
          detail: `Copia editable de ${snapshot.nombre} (#${snapshot.idProducto}); el producto original no se modifica.`,
        },
      ],
    });
    return this.withFichaState(draft);
  }

  async searchProducts(
    search?: string,
    limit?: number,
  ): Promise<ImportadorProductOption[]> {
    this.assertEnabled();
    return this.requireProductContext().searchActiveProducts(search, limit);
  }

  private requireProductContext(): ImportadorProductContextService {
    if (!this.productContext) {
      throw new ServiceUnavailableException(
        'La selección de productos del catálogo no está disponible.',
      );
    }
    return this.productContext;
  }

  async listDrafts(): Promise<ImportadorDraftSummary[]> {
    this.assertEnabled();
    return this.store.list();
  }

  async getDraft(id: string): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(await this.store.get(id));
  }

  async updateDraft(
    id: string,
    patch: { name?: string; initialMessage?: string },
    revision: number,
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(await this.store.update(id, patch, revision));
  }

  async deleteDraft(id: string): Promise<void> {
    this.assertEnabled();
    await this.store.delete(id);
  }

  async addAttachment(id: string, file: Express.Multer.File): Promise<ImportadorDraftView> {
    this.assertEnabled();
    this.assertNoImagesInExternal();
    if (!file?.buffer?.length) {
      throw new BadRequestException('No se envió ninguna imagen.');
    }
    const mime = detectImageMime(file.buffer);
    if (!mime) {
      throw new BadRequestException('La imagen debe ser JPEG, PNG o WebP.');
    }
    await this.store.get(id);
    await this.store.addAttachment(id, {
      originalName: sanitizeOriginalName(file.originalname, mime),
      mime,
      size: file.size,
      buffer: file.buffer,
    });
    return this.withFichaState(await this.store.get(id));
  }

  async removeAttachment(id: string, attachmentId: string): Promise<ImportadorDraftView> {
    this.assertEnabled();
    this.assertNoImagesInExternal();
    await this.store.removeAttachment(id, attachmentId);
    return this.withFichaState(await this.store.get(id));
  }

  async getAttachment(id: string, attachmentId: string): Promise<StoredAttachmentFile> {
    this.assertEnabled();
    this.assertNoImagesInExternal();
    return this.store.getAttachment(id, attachmentId);
  }

  async ensureSession(id: string): Promise<{ sessionId: string; rebuilt: boolean }> {
    this.assertEnabled();
    this.assertNotExternal();
    await this.ensureReady();
    return this.ensureSessionInternal(id);
  }

  async sendMessage(
    id: string,
    dto: EnviarMensajeDto,
  ): Promise<{ runId: string; draft: ImportadorDraftView }> {
    return this.startRun({
      draftId: id,
      promptText: dto.text,
      displayText: dto.text,
      role: 'user',
      attachmentIds: dto.attachmentIds ?? [],
    });
  }

  async requestProposal(
    id: string,
    mode: 'generate' | 'retry',
    attachmentIds?: string[],
    options: { scope?: ProposalRegenerationScope; instruction?: string } = {},
  ): Promise<{ runId: string; draft: ImportadorDraftView }> {
    const draft = await this.store.get(id);
    const scope = options.scope ?? 'all';
    if (scope !== 'all' && !draft.structuredProposal) {
      throw new BadRequestException(
        'No hay una ficha existente para regenerar una sección.',
      );
    }
    const ids =
      attachmentIds && attachmentIds.length > 0
        ? attachmentIds
        : draft.attachments.slice(-6).map((attachment) => attachment.id);
    const prompt = await this.proposals.buildGenerationPrompt(draft, mode, options);
    return this.startRun({
      draftId: id,
      promptText: prompt,
      displayText:
        mode === 'retry'
          ? 'Solicitud de corrección de la propuesta estructurada.'
          : scope === 'all'
            ? 'Solicitud de propuesta estructurada.'
            : `Solicitud de regeneración de sección (${scope}).`,
      role: 'system',
      attachmentIds: ids,
      regenerationScope: scope,
      instruction: options.instruction,
    });
  }

  async searchExploratoryImages(
    draftId: string,
    input: ExploratoryImageSearchInput,
  ): Promise<ExploratoryImageSearchView> {
    this.assertEnabled();
    this.assertNoImagesInExternal();
    if (!this.exploratoryImages) {
      throw new ServiceUnavailableException(
        'La búsqueda exploratoria de imágenes no está disponible.',
      );
    }
    return this.exploratoryImages.search(draftId, input);
  }

  async listExploratoryImageSearches(
    draftId: string,
    pagination: ExploratorySearchPaginationInput,
  ): Promise<ExploratorySearchListResult> {
    this.assertEnabled();
    this.assertNoImagesInExternal();
    const service = this.requireExploratoryImages();
    return service.listSearches(draftId, pagination);
  }

  async getExploratoryImageSearch(
    draftId: string,
    searchId: string,
  ): Promise<ExploratorySearchDetailView> {
    this.assertEnabled();
    this.assertNoImagesInExternal();
    const service = this.requireExploratoryImages();
    return service.getSearchDetail(draftId, searchId);
  }

  async repeatExploratoryImageSearch(
    draftId: string,
    searchId: string,
    input: { idempotencyKey: string; maxResults?: number },
  ): Promise<ExploratorySearchRepeatView> {
    this.assertEnabled();
    this.assertNoImagesInExternal();
    const service = this.requireExploratoryImages();
    return service.repeatSearch(draftId, searchId, input);
  }

  async discardExploratoryImageCandidate(
    draftId: string,
    searchId: string,
    candidateId: string,
    input: { expectedRevision: number; idempotencyKey: string },
  ): Promise<ExploratorySearchDiscardView> {
    this.assertEnabled();
    this.assertNoImagesInExternal();
    const service = this.requireExploratoryImages();
    return service.discardCandidate(draftId, searchId, candidateId, input);
  }

  private requireExploratoryImages(): ExploratoryImageSearchService {
    if (!this.exploratoryImages) {
      throw new ServiceUnavailableException(
        'La búsqueda exploratoria de imágenes no está disponible.',
      );
    }
    return this.exploratoryImages;
  }

  async requestImageCandidatePreview(
    draftId: string,
    searchId: string,
    candidateId: string,
    input: {
      idempotencyKey: string;
      origin?: {
        provider: string;
        providerResultId: string;
        modality: 'text' | 'visual' | 'combined';
      } | null;
    },
  ): Promise<CandidatePreviewView> {
    this.assertEnabled();
    this.assertNoImagesInExternal();
    const service = this.requireImagePreviews();
    return service.requestPreview(draftId, searchId, candidateId, input);
  }

  async getImageCandidatePreview(
    draftId: string,
    searchId: string,
    candidateId: string,
  ): Promise<CandidatePreviewFile> {
    this.assertEnabled();
    this.assertNoImagesInExternal();
    const service = this.requireImagePreviews();
    return service.getPreviewFile(draftId, searchId, candidateId);
  }

  private requireImagePreviews(): ImagePreviewService {
    if (!this.imagePreviews) {
      throw new ServiceUnavailableException(
        'La previsualización de imágenes no está disponible.',
      );
    }
    return this.imagePreviews;
  }

  async listCategoryOptions(): Promise<ImportadorCategoryOption[]> {
    this.assertEnabled();
    return this.proposals.listCategoryOptions();
  }

  async listAttributeOptions(): Promise<ImportadorAttributeOption[]> {
    this.assertEnabled();
    return this.proposals.listAttributeOptions();
  }

  async createProposalAttribute(
    id: string,
    input: ProposalCreateAttributeInput,
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(await this.proposals.createAttribute(id, input));
  }

  async createCustomProposalAttribute(
    id: string,
    input: ProposalCreateCustomAttributeInput,
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(await this.proposals.createCustomAttribute(id, input));
  }

  async acceptAllProposal(id: string): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(await this.proposals.acceptAll(id));
  }

  /**
   * Ingresa una propuesta generada por un agente OpenCode externo (modo
   * IMPORTADOR_MODE=external). Reutiliza la misma validacion y merge que el
   * flujo embebido; no abre sesiones ni inicia OpenCode.
   */
  async ingestExternalProposal(
    id: string,
    input: {
      text: string;
      scope?: ProposalRegenerationScope;
      expectedRevision?: number;
      instruction?: string;
    },
  ): Promise<{ draft: ImportadorDraftView; warnings: string[]; messageId: string }> {
    this.assertEnabled();
    if (!this.isExternalMode()) {
      throw new ConflictException(
        'La ingesta de propuestas externas solo está disponible con IMPORTADOR_MODE=external.',
      );
    }
    const scope = input.scope ?? 'all';
    const messageId = `msg_${randomUUID()}`;
    const prepared = await this.proposals.prepareProposalResponse(
      input.text,
      messageId,
      scope,
    );
    if (!prepared.detected || prepared.error || !prepared.incoming) {
      throw new BadRequestException({
        message:
          prepared.error ??
          'La respuesta no contiene una propuesta estructurada válida del contrato v1.0.',
        warnings: prepared.warnings,
      });
    }

    const outcome = await this.store.mutateAsync(id, async (draft) => {
      if (typeof draft.publishedProductId === 'number' && draft.publishedProductId > 0) {
        throw new ConflictException('El borrador ya fue publicado; no acepta propuestas nuevas.');
      }
      if (
        input.expectedRevision !== undefined &&
        draft.revision !== input.expectedRevision
      ) {
        throw new ConflictException(
          `El borrador cambió (revisión ${draft.revision}); recarga antes de guardar.`,
        );
      }
      const ingest = this.proposals.mergePreparedProposal(draft, prepared);
      if (ingest.error || !ingest.detected) {
        throw new BadRequestException({
          message: ingest.error ?? 'No se pudo ingerir la propuesta externa.',
          warnings: ingest.warnings,
        });
      }
      if (ingest.proposal) {
        const now = new Date().toISOString();
        draft.structuredProposal = ingest.proposal;
        draft.proposalMeta = {
          schemaVersion: ingest.proposal.schemaVersion,
          lastGeneratedAt: ingest.proposal.generatedAt,
          lastSourceMessageId: messageId,
          lastError: null,
          lastWarnings: ingest.warnings.slice(0, 20),
          attempts: 0,
        };
        this.fichaApproval.syncApprovalAfterChange(draft);
        this.store.appendDecisionHistory(draft, {
          action: 'proposal_external_ingested',
          section: scope,
          status: 'proposed',
          detail: input.instruction?.trim()
            ? `Propuesta externa (${scope}): ${input.instruction.trim().slice(0, 300)}`
            : `Propuesta externa ingestada (${scope}).`,
        });
        draft.messages.push({
          id: messageId,
          role: 'assistant',
          text: ingest.displayText,
          createdAt: now,
          attachmentIds: [],
          runId: messageId,
        });
        draft.proposals.push({
          id: `prop_${randomUUID()}`,
          text: ingest.displayText,
          createdAt: now,
        });
        if (draft.proposals.length > 50) draft.proposals = draft.proposals.slice(-50);
        draft.status = 'idle';
        draft.activeRunId = null;
        draft.lastError = null;
        draft.sessionRebuilt = false;
      }
      return { changed: true, result: { warnings: ingest.warnings } };
    });

    return {
      draft: await this.withFichaState(outcome.draft),
      warnings: outcome.result.warnings,
      messageId,
    };
  }

  async updateProposalProduct(
    id: string,
    input: ProposalUpdateProductInput,
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(await this.proposals.updateProduct(id, input));
  }

  async updateProposalCategory(
    id: string,
    input: ProposalUpdateCategoryInput,
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(await this.proposals.updateCategory(id, input));
  }

  async updateProposalVariantAxis(
    id: string,
    input: ProposalUpdateVariantAxisInput,
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(await this.proposals.updateVariantAxis(id, input));
  }

  async updateProposalAttribute(
    id: string,
    attributeId: string,
    input: ProposalUpdateAttributeInput,
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(
      await this.proposals.updateAttribute(id, attributeId, input),
    );
  }

  async updateProposalVariant(
    id: string,
    variantId: string,
    input: ProposalUpdateVariantInput,
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(
      await this.proposals.updateVariant(id, variantId, input),
    );
  }

  async createProposalVariant(
    id: string,
    input: ProposalCreateVariantInput,
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(await this.proposals.createVariant(id, input));
  }

  async createProposalPresentation(
    id: string,
    input: ProposalCreatePresentationInput,
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(await this.proposals.createPresentation(id, input));
  }

  async updateProposalPresentation(
    id: string,
    presentationId: string,
    input: ProposalUpdatePresentationInput,
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.withFichaState(
      await this.proposals.updatePresentation(id, presentationId, input),
    );
  }

  async approveFicha(
    id: string,
    actor: AuthUser,
    input: ApproveFichaInput = {},
  ): Promise<ImportadorDraftView> {
    this.assertEnabled();
    return this.fichaApproval.approve(id, actor, input);
  }

  async listFichaSnapshots(id: string): Promise<FichaSnapshot[]> {
    this.assertEnabled();
    return this.fichaApproval.listSnapshots(id);
  }

  async getFichaSnapshot(id: string, snapshotId: string): Promise<FichaSnapshot> {
    this.assertEnabled();
    return this.fichaApproval.getSnapshot(id, snapshotId);
  }

  async publishProduct(
    id: string,
    actor: AuthUser,
    input: PublicarProductoDto,
  ): Promise<PublicarProductoResult> {
    this.assertEnabled();
    if (!this.publisher) {
      throw new ServiceUnavailableException(
        'La publicación de productos desde el importador no está disponible.',
      );
    }
    return this.publisher.publish(id, actor, input);
  }

  private async startRun(input: {
    draftId: string;
    promptText: string;
    displayText: string;
    role: 'user' | 'system';
    attachmentIds: string[];
    regenerationScope?: ProposalRegenerationScope;
    instruction?: string;
  }): Promise<{ runId: string; draft: ImportadorDraftView }> {
    this.assertEnabled();
    this.assertNotExternal();
    await this.ensureReady();

    const draft = await this.store.get(input.draftId);
    if (draft.status === 'thinking' || draft.activeRunId) {
      throw new ConflictException('Ya hay una operación en curso para este borrador.');
    }
    const status = this.manager.getStatus();
    if (!status.modelAvailable) {
      throw new ServiceUnavailableException(
        `El modelo ${status.model} no está disponible en OpenCode.`,
      );
    }

    const attachmentIds = input.attachmentIds;
    if (attachmentIds.length > 0 && !status.vision) {
      throw new BadRequestException(
        `El modelo ${status.model} no acepta imágenes. Elige un modelo con visión.`,
      );
    }
    const files = await this.readAttachments(draft, attachmentIds);

    const session = await this.ensureSessionInternal(input.draftId);
    const current = await this.store.get(input.draftId);
    let promptText = input.promptText;
    if (input.role === 'user') {
      const draftContext = this.proposals.buildUserMessageContext(current);
      const catalogContext = await this.proposals.buildCatalogContext();
      promptText = current.sessionRebuilt
        ? this.withRecoveredContext(current, input.promptText, catalogContext, draftContext)
        : this.withCatalogContext(catalogContext, input.promptText, draftContext);
    }

    const runId = `run_${randomUUID()}`;
    const run: ImportadorRun = {
      id: runId,
      draftId: input.draftId,
      status: 'running',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
    };
    this.runs.set(runId, run);

    await this.store.appendMessage(input.draftId, {
      role: input.role,
      text: input.displayText,
      attachmentIds,
      runId,
    });
    const updated = await this.store.setStatus(input.draftId, 'thinking', runId, null);

    void this.executeRun({
      draftId: input.draftId,
      run,
      sessionId: session.sessionId,
      promptText,
      files,
      regenerationScope: input.regenerationScope,
      instruction: input.instruction,
      baseRevision: draft.revision,
    });

    return { runId, draft: await this.withFichaState(updated) };
  }

  async cancel(id: string): Promise<{ status: 'cancelled' }> {
    this.assertEnabled();
    this.assertNotExternal();
    const draft = await this.store.get(id);
    const run = draft.activeRunId ? this.runs.get(draft.activeRunId) : null;
    if (!run || run.status !== 'running') {
      throw new ConflictException('No hay una operación en curso para cancelar.');
    }
    run.status = 'cancelled';
    run.finishedAt = new Date().toISOString();
    run.error = 'Cancelada por el usuario.';
    if (draft.sessionId) {
      await this.client.interrupt(draft.sessionId);
      const idle = await this.client
        .waitForIdle(draft.sessionId, 5000)
        .catch(() => 'timeout' as const);
      if (idle === 'timeout') {
        // A cancelled model can keep the old session busy and swallow the next
        // prompt. Detach it; the next message recreates the session with the
        // local conversation as recovered context.
        await this.store.detachSession(id);
      }
    }
    await this.store.mutate(id, (current) => {
      if (current.activeRunId === run.id) {
        current.activeRunId = null;
        current.status = 'idle';
        current.lastError = 'Operación cancelada.';
        current.messages.push({
          id: `msg_${randomUUID()}`,
          role: 'system',
          text: 'Operación cancelada por el usuario.',
          createdAt: new Date().toISOString(),
          attachmentIds: [],
        });
      }
    });
    return { status: 'cancelled' };
  }

  getRun(draftId: string, runId: string): ImportadorRun | { status: 'unknown' } {
    const run = this.runs.get(runId);
    if (!run || run.draftId !== draftId) return { status: 'unknown' };
    return run;
  }

  private async executeRun(input: {
    draftId: string;
    run: ImportadorRun;
    sessionId: string;
    promptText: string;
    files: Array<{ uri: string; name: string }>;
    regenerationScope?: ProposalRegenerationScope;
    instruction?: string;
    baseRevision?: number;
  }): Promise<void> {
    const timeoutMs = 180_000;
    try {
      const reply = await this.client.promptAndWait({
        sessionId: input.sessionId,
        text: input.promptText,
        files: input.files,
        timeoutMs,
      });

      if (input.run.status !== 'running') return;

      const messageId = `msg_${randomUUID()}`;
      const sourceRevision =
        input.baseRevision ?? (await this.store.get(input.draftId)).revision;
      const prepared = await this.proposals.prepareProposalResponse(
        reply.text,
        messageId,
        input.regenerationScope ?? 'all',
      );

      if (input.run.status !== 'running') return;

      let applied = false;
      await this.store.mutate(input.draftId, (draft) => {
        if (draft.activeRunId !== input.run.id) return;
        const ingest = this.proposals.mergePreparedProposal(draft, prepared);
        draft.messages.push({
          id: messageId,
          role: 'assistant',
          text: ingest.displayText,
          createdAt: new Date().toISOString(),
          attachmentIds: [],
          runId: input.run.id,
        });
        draft.proposals.push({
          id: `prop_${randomUUID()}`,
          text: ingest.displayText,
          createdAt: new Date().toISOString(),
        });
        if (draft.proposals.length > 50) draft.proposals = draft.proposals.slice(-50);

        if (ingest.detected && ingest.error) {
          draft.proposalMeta = {
            ...draft.proposalMeta,
            lastError: ingest.error.slice(0, 2000),
            lastWarnings: ingest.warnings.slice(0, 20),
            attempts: draft.proposalMeta.attempts + 1,
          };
        } else if (ingest.detected && ingest.proposal) {
          draft.structuredProposal = ingest.proposal;
          draft.proposalMeta = {
            schemaVersion: ingest.proposal.schemaVersion,
            lastGeneratedAt: ingest.proposal.generatedAt,
            lastSourceMessageId: messageId,
            lastError: null,
            lastWarnings: ingest.warnings,
            attempts: 0,
          };
          this.fichaApproval.syncApprovalAfterChange(draft);
          this.store.appendDecisionHistory(draft, {
            action:
              input.regenerationScope && input.regenerationScope !== 'all'
                ? 'proposal_section_regenerated'
                : 'proposal_generated',
            section: input.regenerationScope ?? 'all',
            status: 'proposed',
            detail:
              (input.instruction?.trim()
                ? `Instrucción: ${input.instruction.trim().slice(0, 300)}`
                : null) ??
              (draft.revision !== sourceRevision
                ? `Fusión aplicada sobre la revisión vigente (lectura inicial ${sourceRevision}).`
                : null),
          });
        }

        draft.status = 'idle';
        draft.activeRunId = null;
        draft.lastError = null;
        draft.sessionRebuilt = false;
        applied = true;
      });
      if (!applied) return;
      if (input.run.status === 'running') {
        input.run.status = 'done';
        input.run.finishedAt = new Date().toISOString();
      }
    } catch (error) {
      if (input.run.status !== 'running') return;
      const interrupted = this.shuttingDown || this.manager.isStopping();
      const message = interrupted ? SHUTDOWN_MESSAGE : this.friendlyError(error);
      input.run.status = 'error';
      input.run.error = message;
      input.run.finishedAt = new Date().toISOString();
      if (!interrupted) {
        this.logger.warn(`Fallo la operación ${input.run.id}: ${message}`);
      }
      try {
        await this.store.mutate(input.draftId, (draft) => {
          if (draft.activeRunId !== input.run.id) return;
          draft.status = 'error';
          draft.activeRunId = null;
          draft.lastError = message;
          draft.messages.push({
            id: `msg_${randomUUID()}`,
            role: 'system',
            text: interrupted
              ? SHUTDOWN_MESSAGE
              : `No se pudo completar la operación: ${message}`,
            createdAt: new Date().toISOString(),
            attachmentIds: [],
            error: message,
          });
        });
      } catch (cleanupError) {
        this.logger.error(
          `No se pudo persistir el estado de error del run ${input.run.id}: ${this.friendlyError(cleanupError)}`,
        );
      }
    }
  }

  private async ensureSessionInternal(
    id: string,
  ): Promise<{ sessionId: string; rebuilt: boolean; created: boolean }> {
    let draft = await this.store.get(id);
    const hadPreviousSession = Boolean(draft.sessionId) || draft.messages.length > 0;
    if (draft.sessionId) {
      const existing = await this.client.getSession(draft.sessionId);
      const sameWorkspace =
        !existing?.location?.directory ||
        path.resolve(existing.location.directory) === path.resolve(this.manager.getWorkspace());
      if (existing && sameWorkspace) {
        return { sessionId: existing.id, rebuilt: draft.sessionRebuilt, created: false };
      }
      draft = await this.store.clearSession(id);
    }

    const created = await this.client.createSession({
      title: `Importador — ${draft.name} — ${draft.id}`,
      location: this.manager.getWorkspace(),
      agent: this.manager.getAgent(),
      model: this.manager.getModel(),
    });
    const saved = await this.store.setSession(
      id,
      created.id,
      hadPreviousSession || draft.messages.length > 0,
      this.manager.getAgent(),
      this.manager.getModel(),
    );
    return { sessionId: created.id, rebuilt: saved.sessionRebuilt, created: true };
  }

  private async ensureReady(): Promise<void> {
    const status = this.manager.getStatus();
    if (status.connected) return;
    if (!status.enabled) {
      throw new ServiceUnavailableException('El importador está deshabilitado.');
    }
    await this.manager.ensureStarted();
    if (!this.manager.getStatus().connected) {
      throw new ServiceUnavailableException(
        this.manager.getStatus().lastError ?? 'OpenCode no está conectado.',
      );
    }
  }

  private async readAttachments(
    draft: ImportadorDraft,
    ids: string[],
  ): Promise<Array<{ uri: string; name: string }>> {
    if (ids.length === 0) return [];
    const unique = [...new Set(ids)];
    const attachments = unique.map((id) => {
      const attachment = draft.attachments.find((item) => item.id === id);
      if (!attachment) throw new NotFoundException(`Adjunto no encontrado: ${id}`);
      return attachment;
    });
    const total = attachments.reduce((sum, item) => sum + item.size, 0);
    if (total > MAX_TOTAL_ATTACHMENT_BYTES) {
      throw new BadRequestException('Los adjuntos superan el máximo de 12 MB por mensaje.');
    }
    const results: Array<{ uri: string; name: string }> = [];
    for (const attachment of attachments) {
      const file = await this.store.getAttachment(draft.id, attachment.id);
      const data = await readFile(file.filePath);
      results.push({
        uri: `data:${attachment.mime};base64,${data.toString('base64')}`,
        name: attachment.originalName,
      });
    }
    return results;
  }

  private withCatalogContext(
    context: string,
    nextText: string,
    draftContext: string,
  ): string {
    return [
      '[CONTEXTO DE CATÁLOGO (solo lectura)]',
      context,
      '',
      '[MODO Y ESTADO ACTUAL DEL BORRADOR (persistido; incluye decisiones humanas)]',
      draftContext,
      '',
      '[MENSAJE DEL USUARIO]',
      nextText,
    ].join('\n');
  }

  private withRecoveredContext(
    draft: ImportadorDraft,
    nextText: string,
    catalogContext: string,
    draftContext: string,
  ): string {
    const recent = draft.messages
      .slice(-8)
      .map((message) => `${message.role}: ${message.text}`)
      .join('\n')
      .slice(-4000);
    return [
      '[CONTEXTO RECUPERADO: la sesión anterior de OpenCode se perdió]',
      `Borrador: ${draft.name}`,
      `Mensaje inicial: ${draft.initialMessage || '(sin mensaje inicial)'}`,
      recent ? `Últimos mensajes:\n${recent}` : '',
      '',
      '[CONTEXTO DE CATÁLOGO (solo lectura)]',
      catalogContext,
      '',
      '[MODO Y ESTADO ACTUAL DEL BORRADOR (persistido; incluye decisiones humanas)]',
      draftContext,
      '',
      '[MENSAJE NUEVO]',
      nextText,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private friendlyError(error: unknown): string {
    if (error instanceof OpenCodeRunError) return error.message;
    if (error instanceof Error) return error.message;
    return 'Error desconocido al conversar con OpenCode.';
  }

  private assertEnabled(): void {
    if (!this.manager.isEnabled()) {
      throw new ServiceUnavailableException('El importador está deshabilitado.');
    }
  }

  private isExternalMode(): boolean {
    return (
      typeof this.manager.isExternalMode === 'function' &&
      this.manager.isExternalMode()
    );
  }

  private assertNotExternal(): void {
    if (this.isExternalMode()) {
      throw new ConflictException(
        'El importador está en modo externo: la conversación se realiza en OpenCode con importador-productos-plus.',
      );
    }
  }

  private assertNoImagesInExternal(): void {
    if (this.isExternalMode()) {
      throw new ConflictException(
        'El importador de productos en modo externo no gestiona imágenes. Usa el chat de OpenCode solo para observarlas y el importador de imágenes para publicarlas.',
      );
    }
  }
}

function detectImageMime(buffer: Buffer): string | null {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function sanitizeOriginalName(name: string, mime: string): string {
  const extension = mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : 'webp';
  const base = path.basename(name || `imagen.${extension}`).replace(/[^\w.\- ]+/g, '_');
  return base.slice(0, 120) || `imagen.${extension}`;
}
