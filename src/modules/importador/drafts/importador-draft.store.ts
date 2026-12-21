import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import {
  copyFile,
  link,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  writeFile,
  type FileHandle,
} from 'node:fs/promises';
import path from 'node:path';
import {
  FichaApprovalState,
  ImportadorAttachment,
  ImportadorDraft,
  ImportadorDraftSummary,
  ImportadorMessage,
  ImportadorProductSnapshot,
  ImportadorProposal,
  ImportadorWorkMode,
  ProposalDecisionHistoryEntry,
  StructuredProposal,
} from '../importador.types.js';
import { isFichaSnapshotIntegrityValid } from '../approval/ficha-snapshot-integrity.js';

export interface CreateImportadorDraftOptions {
  workMode?: ImportadorWorkMode;
  referenceProduct?: ImportadorProductSnapshot | null;
  originalProduct?: ImportadorProductSnapshot | null;
  structuredProposal?: StructuredProposal | null;
  decisionHistory?: Array<Omit<ProposalDecisionHistoryEntry, 'id' | 'at'>>;
}

function isWorkMode(value: unknown): value is ImportadorWorkMode {
  return value === 'new' || value === 'reference' || value === 'existing-copy';
}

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

export interface ImportadorDraftFileSystem {
  mkdir(dirPath: string, options?: { recursive?: boolean; mode?: number }): Promise<unknown>;
  readFile(filePath: string, encoding: 'utf8'): Promise<string>;
  writeFile(
    filePath: string,
    data: Buffer | string,
    options?: { mode?: number },
  ): Promise<void>;
  copyFile(source: string, destination: string): Promise<void>;
  rm(targetPath: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
  readdir(dirPath: string): Promise<string[]>;
  rename(oldPath: string, newPath: string): Promise<void>;
  link(existingPath: string, newPath: string): Promise<void>;
  open(filePath: string, flags: string, mode?: number): Promise<FileHandle>;
}

export const nodeDraftFileSystem: ImportadorDraftFileSystem = {
  mkdir: (dirPath, options) => mkdir(dirPath, options),
  readFile: (filePath, encoding) => readFile(filePath, encoding),
  writeFile: (filePath, data, options) => writeFile(filePath, data, options),
  copyFile: (source, destination) => copyFile(source, destination),
  rm: (targetPath, options) => rm(targetPath, options),
  readdir: (dirPath) => readdir(dirPath),
  rename: (oldPath, newPath) => rename(oldPath, newPath),
  link: (existingPath, newPath) => link(existingPath, newPath),
  open: (filePath, flags, mode) => open(filePath, flags, mode),
};

export function initialFichaApprovalState(): FichaApprovalState {
  return {
    status: 'not_approved',
    currentSnapshotId: null,
    approvedFingerprint: null,
    approvedAt: null,
    approvedBy: null,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumberInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value);
}

interface DraftLockOwner {
  pid: number;
  token: string;
  startedAt: string;
}

interface RecoveryClaim {
  file: string;
  token: string;
}

type ProcessLiveness = 'alive' | 'dead' | 'unknown';

function snapshotsIntegrityValid(draft: ImportadorDraft): boolean {
  if (!Array.isArray(draft.approvedSnapshots)) return true;
  return draft.approvedSnapshots.every(
    (snapshot) =>
      isFichaSnapshotIntegrityValid(snapshot) &&
      snapshot.preparationId === draft.id,
  );
}

function parseLockOwner(raw: string): DraftLockOwner | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return null;
    if (!isNumberInteger(parsed.pid) || parsed.pid <= 0) return null;
    if (typeof parsed.token !== 'string' || parsed.token.trim().length === 0) return null;
    if (typeof parsed.startedAt !== 'string' || parsed.startedAt.trim().length === 0) {
      return null;
    }
    return { pid: parsed.pid, token: parsed.token, startedAt: parsed.startedAt };
  } catch {
    return null;
  }
}

function processLiveness(pid: number): ProcessLiveness {
  if (!isNumberInteger(pid) || pid <= 0) return 'unknown';
  try {
    process.kill(pid, 0);
    return 'alive';
  } catch (error) {
    const code = isRecord(error) ? error.code : undefined;
    if (code === 'ESRCH') return 'dead';
    if (code === 'EPERM') return 'alive';
    return 'unknown';
  }
}

/**
 * Single-instance local draft store.
 *
 * The lock table is in-memory and the JSON files live on the local filesystem;
 * this store is intentionally designed for ONE Node process per
 * IMPORTADOR_DATA_DIR. A PID lock file prevents two live processes from
 * sharing the same directory. Multi-process deployments are not supported.
 */
@Injectable()
export class ImportadorDraftStore implements OnModuleInit, OnModuleDestroy {
  private readonly rootDir: string;
  private readonly enabled: boolean;
  private readonly locks = new Map<string, Promise<void>>();
  private lockToken: string | null = null;
  private lockFilePath: string | null = null;

  constructor(
    config: ConfigService,
    @Optional()
    private readonly fileSystem: ImportadorDraftFileSystem = nodeDraftFileSystem,
  ) {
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
    await this.fileSystem.mkdir(this.rootDir, { recursive: true, mode: 0o700 });
    await this.acquireInstanceLock();
  }

  async onModuleDestroy(): Promise<void> {
    await this.releaseInstanceLock();
  }

  private async readLockOwner(
    file: string,
  ): Promise<
    | { status: 'missing' }
    | { status: 'invalid' }
    | { status: 'valid'; owner: DraftLockOwner }
  > {
    let raw: string;
    try {
      raw = await this.fileSystem.readFile(file, 'utf8');
    } catch (error) {
      const code = isRecord(error) ? error.code : undefined;
      return code === 'ENOENT' ? { status: 'missing' } : { status: 'invalid' };
    }
    const owner = parseLockOwner(raw);
    return owner ? { status: 'valid', owner } : { status: 'invalid' };
  }

  /**
   * Publishes the lock atomically: the complete owner payload is written and
   * fsynced in a private temp file, then hard-linked to the final name.
   * `link()` never replaces an existing destination, so readers can only see a
   * complete lock file or EEXIST; there is no empty publication window.
   */
  private async publishExclusive(
    destination: string,
    temp: string,
    payload: { pid: number; token: string; startedAt: string },
  ): Promise<{ linked: true } | { linked: false; error: unknown }> {
    let linkError: unknown = null;
    try {
      const handle = await this.fileSystem.open(temp, 'wx', 0o600);
      try {
        await handle.writeFile(JSON.stringify(payload), 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      try {
        await this.fileSystem.link(temp, destination);
      } catch (error) {
        linkError = error;
      }
    } finally {
      await this.fileSystem.rm(temp, { force: true }).catch(() => undefined);
    }
    return linkError ? { linked: false, error: linkError } : { linked: true };
  }

  private async removeIfOwned(file: string, token: string): Promise<void> {
    const owner = await this.readLockOwner(file);
    if (owner.status === 'valid' && owner.owner.token === token) {
      await this.fileSystem.rm(file, { force: true }).catch(() => undefined);
    }
  }

  /**
   * Recovery of `.reap` is serialized by an exclusive, generation-numbered
   * claim file. A claim is published with the same complete-temp + hard-link
   * primitive as the locks, so a crash only leaves a dead-PID claim that a
   * later recoverer supersedes with the next generation. Old claims are never
   * deleted, which prevents a delayed contender from reusing a lower
   * generation and running recovery concurrently with a newer owner.
   */
  private async acquireRecoveryClaim(reapFile: string): Promise<RecoveryClaim | 'busy'> {
    const claimPrefix = `${path.basename(reapFile)}.claim.`;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      let entries: string[];
      try {
        entries = await this.fileSystem.readdir(this.rootDir);
      } catch {
        throw new UnprocessableEntityException(
          'No se pudo revisar el directorio de borradores para recuperar el lock auxiliar.',
        );
      }
      let maxGeneration = -1;
      for (const entry of entries) {
        if (!entry.startsWith(claimPrefix)) continue;
        const suffix = entry.slice(claimPrefix.length);
        if (!/^\d+$/.test(suffix)) continue;
        const generation = Number(suffix);
        if (Number.isSafeInteger(generation) && generation > maxGeneration) {
          maxGeneration = generation;
        }
      }
      if (maxGeneration >= 0) {
        const latestFile = path.join(this.rootDir, `${claimPrefix}${maxGeneration}`);
        const latest = await this.readLockOwner(latestFile);
        if (latest.status === 'missing') continue;
        if (latest.status === 'invalid') {
          throw new UnprocessableEntityException(
            'La reserva de recuperación del lock auxiliar existe pero es ilegible; ' +
              'no se elimina automáticamente.',
          );
        }
        const liveness = processLiveness(latest.owner.pid);
        if (liveness === 'alive') return 'busy';
        if (liveness === 'unknown') {
          throw new UnprocessableEntityException(
            `No se pudo verificar si el proceso ${latest.owner.pid} de la reserva ` +
              'de recuperación sigue activo; no se elimina automáticamente.',
          );
        }
      }
      const claimFile = path.join(this.rootDir, `${claimPrefix}${maxGeneration + 1}`);
      const claimToken = randomUUID();
      const claimTemp = `${claimFile}.${process.pid}.${claimToken}.tmp`;
      const published = await this.publishExclusive(claimFile, claimTemp, {
        pid: process.pid,
        token: claimToken,
        startedAt: new Date().toISOString(),
      });
      if (published.linked) return { file: claimFile, token: claimToken };
      const code = isRecord(published.error) ? published.error.code : undefined;
      if (code !== 'EEXIST') throw published.error;
    }
    throw new UnprocessableEntityException(
      'No se pudo reservar la recuperación del lock auxiliar del directorio de borradores.',
    );
  }

  private async recoverStaleReap(
    reapFile: string,
    stale: DraftLockOwner,
  ): Promise<'recovered' | 'changed' | 'busy'> {
    const claim = await this.acquireRecoveryClaim(reapFile);
    if (claim === 'busy') return 'busy';
    try {
      const current = await this.readLockOwner(reapFile);
      if (current.status === 'missing') return 'changed';
      if (current.status === 'invalid') {
        throw new UnprocessableEntityException(
          'El lock auxiliar de recuperación existe pero es ilegible; ' +
            'no se elimina automáticamente.',
        );
      }
      if (current.owner.pid !== stale.pid || current.owner.token !== stale.token) {
        return 'changed';
      }
      const liveness = processLiveness(current.owner.pid);
      if (liveness === 'alive') return 'busy';
      if (liveness === 'unknown') {
        throw new UnprocessableEntityException(
          `No se pudo verificar si el proceso ${current.owner.pid} que posee el lock ` +
            'auxiliar sigue activo; no se elimina automáticamente.',
        );
      }
      await this.fileSystem.rm(reapFile, { force: true });
      return 'recovered';
    } finally {
      await this.removeIfOwned(claim.file, claim.token);
    }
  }

  /**
   * Stale-lock removal is serialized by a short-lived reap lock so two
   * starters cannot both delete the old lock while one has already published
   * a fresh one. If the reap lock is busy or its owner cannot be proven dead,
   * startup fails safely instead. An orphan `.reap` with a dead PID is
   * recovered under a recovery claim that verifies the same PID and token
   * again before the file is removed.
   */
  private async reapStaleLock(
    file: string,
    stale: DraftLockOwner,
  ): Promise<'done' | 'busy'> {
    const reapFile = `${file}.reap`;
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const reapToken = randomUUID();
      const reapTemp = `${reapFile}.${process.pid}.${reapToken}.${attempt}.tmp`;
      const published = await this.publishExclusive(reapFile, reapTemp, {
        pid: process.pid,
        token: reapToken,
        startedAt: new Date().toISOString(),
      });
      if (published.linked) {
        try {
          const confirmed = await this.readLockOwner(file);
          if (
            confirmed.status !== 'valid' ||
            confirmed.owner.pid !== stale.pid ||
            confirmed.owner.token !== stale.token
          ) {
            return 'done';
          }
          const liveness = processLiveness(confirmed.owner.pid);
          if (liveness === 'alive') return 'done';
          if (liveness === 'unknown') {
            throw new UnprocessableEntityException(
              `No se pudo verificar si el proceso ${confirmed.owner.pid} que posee el ` +
                'lock del directorio de borradores sigue activo; no se elimina automáticamente.',
            );
          }
          await this.fileSystem.rm(file, { force: true });
          return 'done';
        } finally {
          await this.removeIfOwned(reapFile, reapToken);
        }
      }
      const code = isRecord(published.error) ? published.error.code : undefined;
      if (code !== 'EEXIST') throw published.error;

      const existing = await this.readLockOwner(reapFile);
      if (existing.status === 'missing') continue;
      if (existing.status === 'invalid') {
        throw new UnprocessableEntityException(
          'El lock auxiliar de recuperación existe pero es ilegible; ' +
            'no se elimina automáticamente.',
        );
      }
      const liveness = processLiveness(existing.owner.pid);
      if (liveness === 'alive') return 'busy';
      if (liveness === 'unknown') {
        throw new UnprocessableEntityException(
          `No se pudo verificar si el proceso ${existing.owner.pid} que posee el lock ` +
            'auxiliar sigue activo; no se elimina automáticamente.',
        );
      }
      const recovery = await this.recoverStaleReap(reapFile, existing.owner);
      if (recovery === 'busy') return 'busy';
    }
    throw new UnprocessableEntityException(
      'No se pudo recuperar el lock auxiliar de recuperación del directorio de borradores.',
    );
  }

  private async acquireInstanceLock(): Promise<void> {
    const file = path.join(this.rootDir, '.importador.lock');
    const token = randomUUID();
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const temp = `${file}.${process.pid}.${token}.${attempt}.tmp`;
      const published = await this.publishExclusive(file, temp, {
        pid: process.pid,
        token,
        startedAt: new Date().toISOString(),
      });
      if (published.linked) {
        this.lockToken = token;
        this.lockFilePath = file;
        return;
      }
      const code = isRecord(published.error) ? published.error.code : undefined;
      if (code !== 'EEXIST') throw published.error;

      const existing = await this.readLockOwner(file);
      if (existing.status === 'missing') continue;
      if (existing.status === 'invalid') {
        throw new UnprocessableEntityException(
          'El lock del directorio de borradores existe pero es ilegible; ' +
            'no se elimina automáticamente para no afectar a otro proceso.',
        );
      }
      const liveness = processLiveness(existing.owner.pid);
      if (liveness === 'alive') {
        throw new UnprocessableEntityException(
          `El directorio de borradores ya está en uso por el proceso ${existing.owner.pid}. ` +
            'El importador local solo admite una instancia Node por IMPORTADOR_DATA_DIR.',
        );
      }
      if (liveness === 'unknown') {
        throw new UnprocessableEntityException(
          `No se pudo verificar si el proceso ${existing.owner.pid} que posee el lock del ` +
            'directorio de borradores sigue activo; no se elimina automáticamente.',
        );
      }
      // Evidencia suficiente de lock huérfano: propietario válido con PID muerto.
      const reaped = await this.reapStaleLock(file, existing.owner);
      if (reaped === 'busy') {
        throw new UnprocessableEntityException(
          'El lock huérfano del directorio de borradores está siendo recuperado por otro proceso.',
        );
      }
    }
    throw new UnprocessableEntityException(
      'No se pudo adquirir el lock de instancia única del directorio de borradores.',
    );
  }

  private async releaseInstanceLock(): Promise<void> {
    const file = this.lockFilePath;
    const token = this.lockToken;
    this.lockFilePath = null;
    this.lockToken = null;
    if (!file || !token) return;
    await this.removeIfOwned(file, token);
  }

  getRootDir(): string {
    return this.rootDir;
  }

  async create(
    name: string,
    initialMessage: string,
    options: CreateImportadorDraftOptions = {},
  ): Promise<ImportadorDraft> {
    const now = new Date().toISOString();
    const workMode = options.workMode ?? 'new';
    if (!isWorkMode(workMode)) {
      throw new BadRequestException('Modo de trabajo del borrador inválido.');
    }
    const decisionHistory: ProposalDecisionHistoryEntry[] = (
      options.decisionHistory ?? []
    ).map((entry) => ({
      id: `hist_${randomUUID()}`,
      at: now,
      ...entry,
    }));
    const structuredProposal = options.structuredProposal ?? null;
    const draft: ImportadorDraft = {
      id: `imp_${randomUUID()}`,
      name,
      initialMessage,
      workMode,
      referenceProduct: options.referenceProduct ?? null,
      originalProduct: options.originalProduct ?? null,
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
      structuredProposal,
      proposalMeta: {
        schemaVersion: structuredProposal?.schemaVersion ?? '1.0',
        lastGeneratedAt: structuredProposal?.generatedAt ?? null,
        lastSourceMessageId: structuredProposal?.sourceMessageId ?? null,
        lastError: null,
        lastWarnings: structuredProposal?.validation.warnings ?? [],
        attempts: 0,
      },
      fichaApproval: initialFichaApprovalState(),
      approvedSnapshots: [],
      decisionHistory,
      activeRunId: null,
      lastError: null,
      publishedProductId: null,
      publishedAt: null,
      publishedBy: null,
    };
    draft.sessionAgent = '';
    await this.fileSystem.mkdir(this.draftDir(draft.id), { recursive: true, mode: 0o700 });
    await this.fileSystem.mkdir(this.assetsDir(draft.id), { recursive: true, mode: 0o700 });
    await this.save(draft);
    return draft;
  }

  async list(): Promise<ImportadorDraftSummary[]> {
    let entries: string[] = [];
    try {
      entries = await this.fileSystem.readdir(this.rootDir);
    } catch {
      return [];
    }

    const drafts: ImportadorDraftSummary[] = [];
    for (const entry of entries) {
      if (!DRAFT_ID_PATTERN.test(entry)) continue;
      try {
        const draft = await this.read(entry);
        if (!draft) continue;
        const selectedProduct =
          draft.referenceProduct ?? draft.originalProduct ?? null;
        drafts.push({
          id: draft.id,
          name: draft.name,
          status: draft.status,
          workMode: draft.workMode,
          selectedProductName: selectedProduct?.nombre ?? null,
          publishedProductId:
            typeof draft.publishedProductId === 'number' ? draft.publishedProductId : null,
          createdAt: draft.createdAt,
          updatedAt: draft.updatedAt,
          messageCount: draft.messages.length,
          attachmentCount: draft.attachments.length,
          hasSession: Boolean(draft.sessionId),
          approvalStatus: draft.fichaApproval?.status ?? 'not_approved',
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
    return this.withLock(id, () => this.getUnlocked(id));
  }

  /**
   * Internal cross-store coordination hook.
   *
   * Holds the per-draft mutex while `task` runs. The callback receives the
   * draft read under that lock and MUST NOT call back into this store (locks
   * are not re-entrant). It is intended for the draft -> image-preparation
   * lock order used by DefinitiveSelectionService.
   */
  async runWithLock<T>(
    id: string,
    task: (draft: ImportadorDraft) => Promise<T>,
  ): Promise<T> {
    this.assertDraftId(id);
    return this.withLock(id, async () => {
      const draft = await this.getUnlocked(id);
      return task(draft);
    });
  }

  private async getUnlocked(id: string): Promise<ImportadorDraft> {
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
    this.assertDraftId(id);
    return this.withLock(id, async () => {
      const draft = await this.getUnlocked(id);
      if (draft.revision !== expectedRevision) {
        throw new ConflictException(
          `El borrador cambió (revisión ${draft.revision}); recarga antes de guardar.`,
        );
      }
      if (patch.name !== undefined) draft.name = patch.name;
      if (patch.initialMessage !== undefined) draft.initialMessage = patch.initialMessage;
      return this.touch(draft);
    });
  }

  async mutate(id: string, mutator: (draft: ImportadorDraft) => void): Promise<ImportadorDraft> {
    this.assertDraftId(id);
    return this.withLock(id, async () => {
      const draft = await this.getUnlocked(id);
      mutator(draft);
      return this.touch(draft);
    });
  }

  /**
   * Async mutation under the draft mutex. The mutator may await external
   * critical reads (for example a fresh catalog snapshot) while no other
   * draft mutation can interleave. Persists only when `changed` is true.
   */
  async mutateAsync<T>(
    id: string,
    mutator: (draft: ImportadorDraft) => Promise<{ changed: boolean; result: T }>,
  ): Promise<{ draft: ImportadorDraft; result: T }> {
    this.assertDraftId(id);
    return this.withLock(id, async () => {
      const draft = await this.getUnlocked(id);
      const outcome = await mutator(draft);
      if (outcome.changed) {
        await this.touch(draft);
      }
      return { draft, result: outcome.result };
    });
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
    mutator: (
      proposal: NonNullable<ImportadorDraft['structuredProposal']>,
      draft: ImportadorDraft,
    ) => void,
  ): Promise<ImportadorDraft> {
    return this.mutate(id, (draft) => {
      if (!draft.structuredProposal) {
        throw new NotFoundException('El borrador no tiene una propuesta estructurada.');
      }
      mutator(draft.structuredProposal, draft);
      draft.proposalMeta.lastWarnings = draft.structuredProposal.validation.warnings;
    });
  }

  appendDecisionHistory(draft: ImportadorDraft, entry: Omit<ProposalDecisionHistoryEntry, 'id' | 'at'>): void {
    const record: ProposalDecisionHistoryEntry = {
      id: `hist_${randomUUID()}`,
      at: new Date().toISOString(),
      ...entry,
    };
    draft.decisionHistory.push(record);
    if (draft.decisionHistory.length > 200) {
      draft.decisionHistory = draft.decisionHistory.slice(-200);
    }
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
    await this.fileSystem.mkdir(dir, { recursive: true, mode: 0o700 });
    await this.fileSystem.writeFile(path.join(dir, attachment.storedName), input.buffer, {
      mode: 0o600,
    });
    await this.mutate(id, (draft) => {
      draft.attachments.push(attachment);
    });
    return attachment;
  }

  async removeAttachment(id: string, attachmentId: string): Promise<void> {
    this.assertAttachmentId(attachmentId);
    this.assertDraftId(id);
    await this.withLock(id, async () => {
      const draft = await this.getUnlocked(id);
      const attachment = draft.attachments.find((item) => item.id === attachmentId);
      if (!attachment) throw new NotFoundException('Adjunto no encontrado.');
      await this.fileSystem.rm(path.join(this.assetsDir(id), attachment.storedName), {
        force: true,
      });
      draft.attachments = draft.attachments.filter((item) => item.id !== attachmentId);
      draft.messages = draft.messages.map((message) => ({
        ...message,
        attachmentIds: message.attachmentIds.filter((item) => item !== attachmentId),
      }));
      await this.touch(draft);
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
    await this.withLock(id, async () => {
      const draft = await this.read(id);
      if (!draft) throw new NotFoundException('Borrador no encontrado.');
      if (draft.status === 'thinking') {
        throw new ConflictException('Cancela la operación en curso antes de eliminar el borrador.');
      }
      await this.fileSystem.rm(this.draftDir(id), { recursive: true, force: true });
    });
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
    const main = await this.readCandidate(this.draftFile(id), id);
    if (main.status === 'valid') return main.draft;
    const backup = await this.readCandidate(`${this.draftFile(id)}.bak`, id);
    if (backup.status === 'valid') return backup.draft;
    if (main.status === 'missing' && backup.status === 'missing') return null;
    const reason = main.status === 'invalid'
      ? `draft.json: ${main.reason}`
      : backup.status === 'invalid'
        ? `draft.json.bak: ${backup.reason}`
        : 'archivos de borrador inválidos';
    throw new UnprocessableEntityException(
      `El borrador ${id} está corrupto y no pudo recuperarse del backup (${reason}).`,
    );
  }

  private async readCandidate(
    file: string,
    expectedId: string,
  ): Promise<
    | { status: 'missing' }
    | { status: 'valid'; draft: ImportadorDraft }
    | { status: 'invalid'; reason: string }
  > {
    let raw: string;
    try {
      raw = await this.fileSystem.readFile(file, 'utf8');
    } catch (error) {
      const code = isRecord(error) ? error.code : undefined;
      if (code === 'ENOENT') return { status: 'missing' };
      return { status: 'invalid', reason: 'no se pudo leer el archivo' };
    }
    try {
      const parsed = JSON.parse(raw) as unknown;
      const error = validateStoredDraftShape(parsed, expectedId);
      if (error) return { status: 'invalid', reason: error };
      return { status: 'valid', draft: this.normalizeDraft(parsed as ImportadorDraft) };
    } catch (error) {
      return {
        status: 'invalid',
        reason: error instanceof Error ? error.message : 'JSON inválido',
      };
    }
  }

  private normalizeDraft(draft: ImportadorDraft): ImportadorDraft {
    draft.workMode = isWorkMode(draft.workMode) ? draft.workMode : 'new';
    draft.referenceProduct = draft.referenceProduct ?? null;
    draft.originalProduct = draft.originalProduct ?? null;
    draft.publishedProductId =
      typeof draft.publishedProductId === 'number' ? draft.publishedProductId : null;
    draft.publishedAt = draft.publishedAt ?? null;
    draft.publishedBy = draft.publishedBy ?? null;
    draft.proposals = Array.isArray(draft.proposals) ? draft.proposals : [];
    draft.messages = Array.isArray(draft.messages) ? draft.messages : [];
    draft.attachments = Array.isArray(draft.attachments) ? draft.attachments : [];
    draft.structuredProposal = draft.structuredProposal ?? null;
    if (draft.structuredProposal) {
      const proposal = draft.structuredProposal;
      proposal.product.category.dependency = proposal.product.category.dependency ?? null;
      proposal.product.category.pendingSuggestion =
        proposal.product.category.pendingSuggestion ?? null;
      if (proposal.product.brand === undefined) proposal.product.brand = null;
      if (proposal.product.editedBrand === undefined) proposal.product.editedBrand = null;
      if (proposal.product.description === undefined) proposal.product.description = null;
      if (proposal.product.editedDescription === undefined) {
        proposal.product.editedDescription = null;
      }
      if (proposal.variantAxis.noVariantsConfirmed === undefined) {
        proposal.variantAxis.noVariantsConfirmed = false;
      }
      proposal.variantAxis.pendingSuggestion =
        proposal.variantAxis.pendingSuggestion ?? null;
      proposal.attributes = Array.isArray(proposal.attributes) ? proposal.attributes : [];
      proposal.variants = Array.isArray(proposal.variants) ? proposal.variants : [];
      proposal.presentations = Array.isArray(proposal.presentations) ? proposal.presentations : [];
      proposal.unknowns = Array.isArray(proposal.unknowns) ? proposal.unknowns : [];
      for (const attribute of proposal.attributes) {
        attribute.pendingSuggestion = attribute.pendingSuggestion ?? null;
      }
      proposal.variants.forEach((variant, index) => {
        variant.pendingSuggestion = variant.pendingSuggestion ?? null;
        if (variant.order === undefined) variant.order = index + 1;
      });
      proposal.presentations.forEach((presentation, index) => {
        if (presentation.order === undefined) presentation.order = index + 1;
        if (presentation.principal === undefined) presentation.principal = false;
        presentation.pendingSuggestion = presentation.pendingSuggestion ?? null;
      });
      for (const unknown of proposal.unknowns) {
        unknown.relatedFields = Array.isArray(unknown.relatedFields)
          ? unknown.relatedFields
          : [];
      }
    }
    draft.fichaApproval = {
      status:
        draft.fichaApproval?.status === 'approved' ||
        draft.fichaApproval?.status === 'outdated'
          ? draft.fichaApproval.status
          : 'not_approved',
      currentSnapshotId: draft.fichaApproval?.currentSnapshotId ?? null,
      approvedFingerprint: draft.fichaApproval?.approvedFingerprint ?? null,
      approvedAt: draft.fichaApproval?.approvedAt ?? null,
      approvedBy: draft.fichaApproval?.approvedBy ?? null,
    };
    draft.approvedSnapshots = Array.isArray(draft.approvedSnapshots)
      ? draft.approvedSnapshots
      : [];
    draft.decisionHistory = Array.isArray(draft.decisionHistory)
      ? draft.decisionHistory
      : [];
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

  private async syncDirectory(dirPath: string): Promise<void> {
    try {
      const handle = await this.fileSystem.open(dirPath, 'r');
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch {
      // Some filesystems do not support fsync on directories.
    }
  }

  /**
   * Only a structurally valid current main may be rotated into `.bak`.
   * The backup replacement itself is temp + fsync + atomic rename so the
   * previous valid backup is never truncated or replaced by corrupt content.
   */
  private async rotateValidMainToBackup(draftId: string): Promise<void> {
    const file = this.draftFile(draftId);
    const backup = `${file}.bak`;
    const main = await this.readCandidate(file, draftId);
    if (main.status !== 'valid' || !snapshotsIntegrityValid(main.draft)) return;
    const temp = `${backup}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`;
    try {
      await this.fileSystem.copyFile(file, temp);
      const handle = await this.fileSystem.open(temp, 'r+');
      try {
        await handle.sync();
      } finally {
        await handle.close();
      }
      await this.fileSystem.rename(temp, backup);
      await this.syncDirectory(this.draftDir(draftId));
    } catch {
      // Preserve the previous backup if rotating the new one fails.
    } finally {
      await this.fileSystem.rm(temp, { force: true }).catch(() => undefined);
    }
  }

  private async save(draft: ImportadorDraft): Promise<void> {
    const file = this.draftFile(draft.id);
    const temp = `${file}.${process.pid}.${Date.now()}.${randomUUID().slice(0, 8)}.tmp`;
    await this.rotateValidMainToBackup(draft.id);
    const serialized = JSON.stringify(draft, null, 2);
    try {
      const handle = await this.fileSystem.open(temp, 'w', 0o600);
      try {
        await handle.writeFile(serialized, 'utf8');
        await handle.sync();
      } finally {
        await handle.close();
      }
      await this.fileSystem.rename(temp, file);
      await this.syncDirectory(this.draftDir(draft.id));
    } catch (error) {
      await this.fileSystem.rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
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

function validateStoredDraftShape(value: unknown, expectedId: string): string | null {
  if (!isRecord(value)) return 'el contenido no es un objeto';
  if (typeof value.id !== 'string' || value.id !== expectedId) {
    return 'el id del borrador no coincide con el directorio';
  }
  if (typeof value.name !== 'string' || typeof value.initialMessage !== 'string') {
    return 'faltan name o initialMessage';
  }
  if (value.status !== 'idle' && value.status !== 'thinking' && value.status !== 'error') {
    return 'status inválido';
  }
  if (
    typeof value.createdAt !== 'string' ||
    typeof value.updatedAt !== 'string' ||
    !isNumberInteger(value.revision) ||
    value.revision < 0
  ) {
    return 'metadatos de borrador inválidos';
  }
  if (
    !Array.isArray(value.messages) ||
    !Array.isArray(value.attachments) ||
    !Array.isArray(value.proposals)
  ) {
    return 'colecciones base inválidas';
  }
  if (!isRecord(value.proposalMeta)) return 'proposalMeta inválido';
  if (value.structuredProposal !== null && value.structuredProposal !== undefined) {
    if (!isRecord(value.structuredProposal)) return 'structuredProposal inválido';
    const proposal = value.structuredProposal;
    if (
      !isRecord(proposal.product) ||
      !isRecord(proposal.product.category) ||
      !isRecord(proposal.variantAxis) ||
      !Array.isArray(proposal.attributes) ||
      !Array.isArray(proposal.variants) ||
      !Array.isArray(proposal.presentations)
    ) {
      return 'estructura de propuesta inválida';
    }
  }
  if (value.fichaApproval !== undefined && !isRecord(value.fichaApproval)) {
    return 'fichaApproval inválido';
  }
  if (value.approvedSnapshots !== undefined && !Array.isArray(value.approvedSnapshots)) {
    return 'approvedSnapshots inválido';
  }
  if (value.decisionHistory !== undefined && !Array.isArray(value.decisionHistory)) {
    return 'decisionHistory inválido';
  }
  if (value.workMode !== undefined && !isWorkMode(value.workMode)) {
    return 'workMode inválido';
  }
  if (
    value.referenceProduct !== undefined &&
    value.referenceProduct !== null &&
    !isRecord(value.referenceProduct)
  ) {
    return 'referenceProduct inválido';
  }
  if (
    value.originalProduct !== undefined &&
    value.originalProduct !== null &&
    !isRecord(value.originalProduct)
  ) {
    return 'originalProduct inválido';
  }
  if (
    value.publishedProductId !== undefined &&
    value.publishedProductId !== null &&
    (!isNumberInteger(value.publishedProductId) || value.publishedProductId < 1)
  ) {
    return 'publishedProductId inválido';
  }
  if (
    value.publishedAt !== undefined &&
    value.publishedAt !== null &&
    typeof value.publishedAt !== 'string'
  ) {
    return 'publishedAt inválido';
  }
  if (
    value.publishedBy !== undefined &&
    value.publishedBy !== null &&
    typeof value.publishedBy !== 'string'
  ) {
    return 'publishedBy inválido';
  }
  return null;
}
