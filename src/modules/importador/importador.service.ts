import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImportadorDraftStore, StoredAttachmentFile } from './drafts/importador-draft.store.js';
import { OpenCodeClient, OpenCodeRunError } from './opencode/opencode.client.js';
import { OpenCodeManagerService } from './opencode/opencode.manager.js';
import {
  ImportadorDraft,
  ImportadorDraftSummary,
  ImportadorRun,
  OpenCodeStatus,
} from './importador.types.js';
import { EnviarMensajeDto } from './dto/enviar-mensaje.dto.js';
import { ImportadorProposalService } from './proposals/importador-proposal.service.js';
import type {
  ProposalCreateVariantInput,
  ProposalUpdateAttributeInput,
  ProposalUpdatePresentationInput,
  ProposalUpdateProductInput,
  ProposalUpdateVariantInput,
} from './proposals/importador-proposal.service.js';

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
  ) {}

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
    return this.manager.start();
  }

  async stopOpenCode(): Promise<OpenCodeStatus> {
    this.assertEnabled();
    return this.manager.stop();
  }

  async restartOpenCode(): Promise<OpenCodeStatus> {
    this.assertEnabled();
    return this.manager.restart();
  }

  async createDraft(name: string, initialMessage: string): Promise<ImportadorDraft> {
    this.assertEnabled();
    return this.store.create(name, initialMessage);
  }

  async listDrafts(): Promise<ImportadorDraftSummary[]> {
    this.assertEnabled();
    return this.store.list();
  }

  async getDraft(id: string): Promise<ImportadorDraft> {
    this.assertEnabled();
    return this.store.get(id);
  }

  async updateDraft(
    id: string,
    patch: { name?: string; initialMessage?: string },
    revision: number,
  ): Promise<ImportadorDraft> {
    this.assertEnabled();
    return this.store.update(id, patch, revision);
  }

  async deleteDraft(id: string): Promise<void> {
    this.assertEnabled();
    await this.store.delete(id);
  }

  async addAttachment(id: string, file: Express.Multer.File): Promise<ImportadorDraft> {
    this.assertEnabled();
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
    return this.store.get(id);
  }

  async removeAttachment(id: string, attachmentId: string): Promise<ImportadorDraft> {
    this.assertEnabled();
    await this.store.removeAttachment(id, attachmentId);
    return this.store.get(id);
  }

  async getAttachment(id: string, attachmentId: string): Promise<StoredAttachmentFile> {
    this.assertEnabled();
    return this.store.getAttachment(id, attachmentId);
  }

  async ensureSession(id: string): Promise<{ sessionId: string; rebuilt: boolean }> {
    this.assertEnabled();
    await this.ensureReady();
    return this.ensureSessionInternal(id);
  }

  async sendMessage(
    id: string,
    dto: EnviarMensajeDto,
  ): Promise<{ runId: string; draft: ImportadorDraft }> {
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
  ): Promise<{ runId: string; draft: ImportadorDraft }> {
    const draft = await this.store.get(id);
    const ids =
      attachmentIds && attachmentIds.length > 0
        ? attachmentIds
        : draft.attachments.slice(-6).map((attachment) => attachment.id);
    const prompt = await this.proposals.buildGenerationPrompt(draft, mode);
    return this.startRun({
      draftId: id,
      promptText: prompt,
      displayText:
        mode === 'retry'
          ? 'Solicitud de corrección de la propuesta estructurada.'
          : 'Solicitud de propuesta estructurada.',
      role: 'system',
      attachmentIds: ids,
    });
  }

  async updateProposalProduct(
    id: string,
    input: ProposalUpdateProductInput,
  ): Promise<ImportadorDraft> {
    this.assertEnabled();
    return this.proposals.updateProduct(id, input);
  }

  async updateProposalAttribute(
    id: string,
    attributeId: string,
    input: ProposalUpdateAttributeInput,
  ): Promise<ImportadorDraft> {
    this.assertEnabled();
    return this.proposals.updateAttribute(id, attributeId, input);
  }

  async updateProposalVariant(
    id: string,
    variantId: string,
    input: ProposalUpdateVariantInput,
  ): Promise<ImportadorDraft> {
    this.assertEnabled();
    return this.proposals.updateVariant(id, variantId, input);
  }

  async createProposalVariant(
    id: string,
    input: ProposalCreateVariantInput,
  ): Promise<ImportadorDraft> {
    this.assertEnabled();
    return this.proposals.createVariant(id, input);
  }

  async updateProposalPresentation(
    id: string,
    presentationId: string,
    input: ProposalUpdatePresentationInput,
  ): Promise<ImportadorDraft> {
    this.assertEnabled();
    return this.proposals.updatePresentation(id, presentationId, input);
  }

  private async startRun(input: {
    draftId: string;
    promptText: string;
    displayText: string;
    role: 'user' | 'system';
    attachmentIds: string[];
  }): Promise<{ runId: string; draft: ImportadorDraft }> {
    this.assertEnabled();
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
    if (input.role === 'user' && (session.created || current.sessionRebuilt)) {
      const catalogContext = await this.proposals.buildCatalogContext();
      promptText = current.sessionRebuilt
        ? this.withRecoveredContext(current, input.promptText, catalogContext)
        : this.withCatalogContext(catalogContext, input.promptText);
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
    });

    return { runId, draft: updated };
  }

  async cancel(id: string): Promise<{ status: 'cancelled' }> {
    this.assertEnabled();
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
      const draftBefore = await this.store.get(input.draftId);
      const ingest = await this.proposals.ingest(draftBefore, reply.text, messageId);

      input.run.status = 'done';
      input.run.finishedAt = new Date().toISOString();
      await this.store.mutate(input.draftId, (draft) => {
        if (draft.activeRunId !== input.run.id) return;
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
        }

        draft.status = 'idle';
        draft.activeRunId = null;
        draft.lastError = null;
        draft.sessionRebuilt = false;
      });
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

  private withCatalogContext(context: string, nextText: string): string {
    return [
      '[CONTEXTO DE CATÁLOGO (solo lectura)]',
      context,
      '',
      '[MENSAJE DEL USUARIO]',
      nextText,
    ].join('\n');
  }

  private withRecoveredContext(
    draft: ImportadorDraft,
    nextText: string,
    catalogContext: string,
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
