import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  ImportadorAttachment,
  ImportadorDraft,
  ImportadorDraftSummary,
  ImportadorMessage,
  ImportadorProposal,
} from '../importador.types.js';

const DRAFT_ID_PATTERN = /^imp_[0-9a-f-]{36}$/;
const ATTACHMENT_ID_PATTERN = /^att_[0-9a-f-]{36}$/;

const EXTENSION_BY_MIME: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

export interface StoredAttachmentFile {
  filePath: string;
  attachment: ImportadorAttachment;
}

@Injectable()
export class ImportadorDraftStore implements OnModuleInit {
  private readonly rootDir: string;
  private readonly enabled: boolean;

  constructor(config: ConfigService) {
    const configured = config.get<string>('IMPORTADOR_DATA_DIR');
    this.enabled = config.get<boolean>('IMPORTADOR_ENABLED') === true;
    this.rootDir = path.resolve(
      configured && configured.trim()
        ? configured
        : path.join(process.cwd(), 'data', 'import-drafts'),
    );
  }

  async onModuleInit(): Promise<void> {
    if (!this.enabled) return;
    await mkdir(this.rootDir, { recursive: true, mode: 0o700 });
  }

  getRootDir(): string {
    return this.rootDir;
  }

  async create(name: string, initialMessage: string): Promise<ImportadorDraft> {
    const now = new Date().toISOString();
    const draft: ImportadorDraft = {
      id: `imp_${randomUUID()}`,
      name,
      initialMessage,
      status: 'idle',
      createdAt: now,
      updatedAt: now,
      revision: 0,
      sessionId: null,
      sessionAgent: '',
      sessionModel: '',
      sessionRebuilt: false,
      messages: [],
      attachments: [],
      proposals: [],
      structuredProposal: null,
      proposalMeta: {
        schemaVersion: '1.0',
        lastGeneratedAt: null,
        lastSourceMessageId: null,
        lastError: null,
        lastWarnings: [],
        attempts: 0,
      },
      activeRunId: null,
      lastError: null,
    };
    draft.sessionAgent = '';
    await mkdir(this.draftDir(draft.id), { recursive: true, mode: 0o700 });
    await mkdir(this.assetsDir(draft.id), { recursive: true, mode: 0o700 });
    await this.save(draft);
    return draft;
  }

  async list(): Promise<ImportadorDraftSummary[]> {
    let entries: string[] = [];
    try {
      entries = await readdir(this.rootDir);
    } catch {
      return [];
    }

    const drafts: ImportadorDraftSummary[] = [];
    for (const entry of entries) {
      if (!DRAFT_ID_PATTERN.test(entry)) continue;
      try {
        const draft = await this.read(entry);
        if (!draft) continue;
        drafts.push({
          id: draft.id,
          name: draft.name,
          status: draft.status,
          createdAt: draft.createdAt,
          updatedAt: draft.updatedAt,
          messageCount: draft.messages.length,
          attachmentCount: draft.attachments.length,
          hasSession: Boolean(draft.sessionId),
        });
      } catch {
        // A corrupt draft must not break the whole list.
      }
    }
    drafts.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return drafts;
  }

  async get(id: string): Promise<ImportadorDraft> {
    this.assertDraftId(id);
    const draft = await this.read(id);
    if (!draft) throw new NotFoundException('Borrador no encontrado.');
    return draft;
  }

  async update(
    id: string,
    patch: { name?: string; initialMessage?: string },
    expectedRevision: number,
  ): Promise<ImportadorDraft> {
    const draft = await this.get(id);
    if (draft.revision !== expectedRevision) {
      throw new ConflictException(
        `El borrador cambió (revisión ${draft.revision}); recarga antes de guardar.`,
      );
    }
    if (patch.name !== undefined) draft.name = patch.name;
    if (patch.initialMessage !== undefined) draft.initialMessage = patch.initialMessage;
    return this.touch(draft);
  }

  async mutate(id: string, mutator: (draft: ImportadorDraft) => void): Promise<ImportadorDraft> {
    const draft = await this.get(id);
    mutator(draft);
    return this.touch(draft);
  }

  async appendMessage(
    id: string,
    message: Omit<ImportadorMessage, 'id' | 'createdAt'> & {
      id?: string;
      createdAt?: string;
    },
  ): Promise<ImportadorMessage> {
    const created: ImportadorMessage = {
      id: message.id ?? `msg_${randomUUID()}`,
      role: message.role,
      text: message.text,
      createdAt: message.createdAt ?? new Date().toISOString(),
      attachmentIds: message.attachmentIds ?? [],
      ...(message.runId ? { runId: message.runId } : {}),
      ...(message.error ? { error: message.error } : {}),
    };
    await this.mutate(id, (draft) => {
      draft.messages.push(created);
      if (draft.messages.length > 1000) {
        draft.messages = draft.messages.slice(-1000);
      }
    });
    return created;
  }

  async addProposal(id: string, proposal: Omit<ImportadorProposal, 'id' | 'createdAt'>): Promise<void> {
    await this.mutate(id, (draft) => {
      draft.proposals.push({
        id: `prop_${randomUUID()}`,
        text: proposal.text,
        createdAt: new Date().toISOString(),
      });
      if (draft.proposals.length > 50) {
        draft.proposals = draft.proposals.slice(-50);
      }
    });
  }

  async setSession(
    id: string,
    sessionId: string,
    rebuilt: boolean,
    agent?: string,
    model?: string,
  ): Promise<ImportadorDraft> {
    return this.mutate(id, (draft) => {
      draft.sessionId = sessionId;
      draft.sessionRebuilt = rebuilt;
      if (agent !== undefined) draft.sessionAgent = agent;
      if (model !== undefined) draft.sessionModel = model;
    });
  }

  async setStructuredProposal(
    id: string,
    proposal: ImportadorDraft['structuredProposal'],
    sourceMessageId: string,
  ): Promise<ImportadorDraft> {
    return this.mutate(id, (draft) => {
      draft.structuredProposal = proposal;
      if (proposal) {
        draft.proposalMeta = {
          schemaVersion: proposal.schemaVersion,
          lastGeneratedAt: proposal.generatedAt,
          lastSourceMessageId: sourceMessageId,
          lastError: null,
          lastWarnings: proposal.validation.warnings,
          attempts: 0,
        };
      }
    });
  }

  async setProposalError(
    id: string,
    error: string,
    warnings: string[] = [],
  ): Promise<ImportadorDraft> {
    return this.mutate(id, (draft) => {
      draft.proposalMeta = {
        ...draft.proposalMeta,
        lastError: error.slice(0, 2000),
        lastWarnings: warnings.slice(0, 20),
        attempts: draft.proposalMeta.attempts + 1,
      };
    });
  }

  async updateStructuredProposal(
    id: string,
    mutator: (proposal: NonNullable<ImportadorDraft['structuredProposal']>) => void,
  ): Promise<ImportadorDraft> {
    return this.mutate(id, (draft) => {
      if (!draft.structuredProposal) {
        throw new NotFoundException('El borrador no tiene una propuesta estructurada.');
      }
      mutator(draft.structuredProposal);
      draft.proposalMeta.lastWarnings = draft.structuredProposal.validation.warnings;
    });
  }

  async clearSession(id: string): Promise<ImportadorDraft> {
    return this.mutate(id, (draft) => {
      draft.sessionId = null;
      draft.sessionRebuilt = false;
    });
  }

  async detachSession(id: string): Promise<ImportadorDraft> {
    return this.mutate(id, (draft) => {
      draft.sessionId = null;
      draft.sessionRebuilt = true;
    });
  }

  async setStatus(
    id: string,
    status: ImportadorDraft['status'],
    activeRunId: string | null,
    lastError: string | null,
  ): Promise<ImportadorDraft> {
    return this.mutate(id, (draft) => {
      draft.status = status;
      draft.activeRunId = activeRunId;
      draft.lastError = lastError;
    });
  }

  async addAttachment(
    id: string,
    input: {
      originalName: string;
      mime: string;
      size: number;
      buffer: Buffer;
    },
  ): Promise<ImportadorAttachment> {
    const extension = EXTENSION_BY_MIME[input.mime];
    if (!extension) {
      throw new BadRequestException('Formato de imagen no permitido. Usa JPEG, PNG o WebP.');
    }

    const attachment: ImportadorAttachment = {
      id: `att_${randomUUID()}`,
      originalName: input.originalName,
      mime: input.mime,
      size: input.size,
      storedName: `att_${randomUUID()}.${extension}`,
      createdAt: new Date().toISOString(),
    };

    const dir = this.assetsDir(id);
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await writeFile(path.join(dir, attachment.storedName), input.buffer, { mode: 0o600 });
    await this.mutate(id, (draft) => {
      draft.attachments.push(attachment);
    });
    return attachment;
  }

  async removeAttachment(id: string, attachmentId: string): Promise<void> {
    this.assertAttachmentId(attachmentId);
    const draft = await this.get(id);
    const attachment = draft.attachments.find((item) => item.id === attachmentId);
    if (!attachment) throw new NotFoundException('Adjunto no encontrado.');
    await rm(path.join(this.assetsDir(id), attachment.storedName), { force: true });
    await this.mutate(id, (current) => {
      current.attachments = current.attachments.filter((item) => item.id !== attachmentId);
      current.messages = current.messages.map((message) => ({
        ...message,
        attachmentIds: message.attachmentIds.filter((item) => item !== attachmentId),
      }));
    });
  }

  async getAttachment(id: string, attachmentId: string): Promise<StoredAttachmentFile> {
    this.assertAttachmentId(attachmentId);
    const draft = await this.get(id);
    const attachment = draft.attachments.find((item) => item.id === attachmentId);
    if (!attachment) throw new NotFoundException('Adjunto no encontrado.');
    return {
      filePath: path.join(this.assetsDir(id), attachment.storedName),
      attachment,
    };
  }

  async delete(id: string): Promise<void> {
    this.assertDraftId(id);
    const draft = await this.read(id);
    if (!draft) throw new NotFoundException('Borrador no encontrado.');
    if (draft.status === 'thinking') {
      throw new ConflictException('Cancela la operación en curso antes de eliminar el borrador.');
    }
    await rm(this.draftDir(id), { recursive: true, force: true });
  }

  async recoverInterrupted(): Promise<number> {
    const summaries = await this.list();
    let recovered = 0;
    for (const summary of summaries) {
      if (summary.status !== 'thinking') continue;
      try {
        await this.mutate(summary.id, (draft) => {
          draft.status = 'error';
          draft.activeRunId = null;
          draft.lastError = 'La operación se interrumpió porque NestJS se reinició.';
          draft.messages.push({
            id: `msg_${randomUUID()}`,
            role: 'system',
            text: 'La operación anterior se interrumpió al reiniciar el servicio. Puedes volver a enviar el mensaje.',
            createdAt: new Date().toISOString(),
            attachmentIds: [],
          });
        });
        recovered += 1;
      } catch {
        // Ignore a corrupt draft during recovery.
      }
    }
    return recovered;
  }

  private async read(id: string): Promise<ImportadorDraft | null> {
    const parse = async (file: string): Promise<ImportadorDraft | null> => {
      try {
        const raw = await readFile(file, 'utf8');
        return this.normalizeDraft(JSON.parse(raw) as ImportadorDraft);
      } catch {
        return null;
      }
    };
    const main = await parse(this.draftFile(id));
    if (main) return main;
    return parse(`${this.draftFile(id)}.bak`);
  }

  private normalizeDraft(draft: ImportadorDraft): ImportadorDraft {
    draft.proposals = Array.isArray(draft.proposals) ? draft.proposals : [];
    draft.messages = Array.isArray(draft.messages) ? draft.messages : [];
    draft.attachments = Array.isArray(draft.attachments) ? draft.attachments : [];
    draft.structuredProposal = draft.structuredProposal ?? null;
    if (draft.structuredProposal) {
      const proposal = draft.structuredProposal;
      proposal.product.category.dependency = proposal.product.category.dependency ?? null;
      for (const attribute of proposal.attributes) {
        attribute.pendingSuggestion = attribute.pendingSuggestion ?? null;
      }
      for (const unknown of proposal.unknowns) {
        unknown.relatedFields = Array.isArray(unknown.relatedFields)
          ? unknown.relatedFields
          : [];
      }
    }
    draft.proposalMeta = {
      schemaVersion: draft.proposalMeta?.schemaVersion ?? '1.0',
      lastGeneratedAt: draft.proposalMeta?.lastGeneratedAt ?? null,
      lastSourceMessageId: draft.proposalMeta?.lastSourceMessageId ?? null,
      lastError: draft.proposalMeta?.lastError ?? null,
      lastWarnings: Array.isArray(draft.proposalMeta?.lastWarnings)
        ? draft.proposalMeta.lastWarnings
        : [],
      attempts: draft.proposalMeta?.attempts ?? 0,
    };
    return draft;
  }

  private async touch(draft: ImportadorDraft): Promise<ImportadorDraft> {
    draft.revision += 1;
    draft.updatedAt = new Date().toISOString();
    await this.save(draft);
    return draft;
  }

  private async save(draft: ImportadorDraft): Promise<void> {
    const file = this.draftFile(draft.id);
    const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
    try {
      await copyFile(file, `${file}.bak`);
    } catch {
      // The backup is best-effort.
    }
    await writeFile(temp, JSON.stringify(draft, null, 2), { mode: 0o600 });
    await rename(temp, file);
  }

  private draftDir(id: string): string {
    return path.join(this.rootDir, id);
  }

  private assetsDir(id: string): string {
    return path.join(this.draftDir(id), 'assets');
  }

  private draftFile(id: string): string {
    return path.join(this.draftDir(id), 'draft.json');
  }

  private assertDraftId(id: string): void {
    if (!DRAFT_ID_PATTERN.test(id)) {
      throw new BadRequestException('Identificador de borrador inválido.');
    }
  }

  private assertAttachmentId(id: string): void {
    if (!ATTACHMENT_ID_PATTERN.test(id)) {
      throw new BadRequestException('Identificador de adjunto inválido.');
    }
  }
}
