import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  AddImageCandidateInput,
  ImagePreparationManifest,
  ImagePreparationSearch,
} from './image-preparation.types.js';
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
  type PreparationFileSystem,
} from './image-preparation.fs.js';
import {
  parseImagePreparationManifest,
  ImagePreparationStore,
} from './image-preparation.store.js';

function fingerprint(label: string): string {
  return `sha256:${createHash('sha256').update(label).digest('hex')}`;
}

function candidateInput(providerResultId = 'r1', fileId = 'thumb_1', thumbnail: AddImageCandidateInput['thumbnail'] = {
  fileId,
  mime: 'image/jpeg',
  size: 100,
  sha256: 'a'.repeat(64),
}): AddImageCandidateInput {
  const external = {
    provider: 'fixture',
    providerResultId,
    sourcePageUrl: `https://fixture.invalid/products/${providerResultId}`,
    originalImageUrl: `https://fixture.invalid/images/${providerResultId}.jpg`,
  };
  const match = { quality: 'exact' as const, score: 0.9, labels: [] };
  const license = {
    status: 'unknown' as const,
    name: null,
    url: null,
    attribution: null,
    verification: 'not_verified' as const,
  };
  return {
    provider: 'fixture',
    external,
    title: `Producto ${providerResultId}`,
    author: 'Fixture',
    thumbnail,
    previewStatus: thumbnail === null ? 'not_downloaded' : 'cached',
    match,
    license,
    origins: [
      {
        provider: 'fixture',
        providerResultId,
        sourcePageUrl: external.sourcePageUrl,
        originalImageUrl: external.originalImageUrl,
        previewImageUrl: null,
        modality: 'text',
        match: { ...match, labels: [] },
        license: { ...license },
      },
    ],
  };
}

function searchInput(
  purpose: ImagePreparationSearch['purpose'],
): Parameters<ImagePreparationStore['recordSearch']>[1] {
  return {
    purpose,
    mode: 'text',
    textMatch: 'all_terms',
    text: 'globo',
    fichaFingerprint: fingerprint('ficha-1'),
    provider: 'fixture',
    executionMode: 'text_only',
  };
}

function approvedContext(approved = fingerprint('ficha-1')) {
  return {
    approval: {
      status: 'approved' as const,
      approvedFingerprint: approved,
      approvedAt: '2026-01-01T00:00:00.000Z',
    },
    currentFichaFingerprint: approved,
  };
}

describe('ImagePreparationStore', () => {
  let root: string;
  let store: ImagePreparationStore;
  const extraDirs: string[] = [];

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'importador-images-'));
    store = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
    );
  });

  async function makeExternalDir(prefix: string): Promise<string> {
    const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
    extraDirs.push(dir);
    return dir;
  }

  async function createLegacyPreparationDir(manifest: unknown, id: string): Promise<string> {
    const dir = path.join(root, id);
    await mkdir(path.join(dir, 'cache', 'thumbs'), { recursive: true });
    await mkdir(path.join(dir, 'references'), { recursive: true });
    await mkdir(path.join(dir, 'selected'), { recursive: true });
    await mkdir(path.join(dir, 'searches'), { recursive: true });
    await writeFile(path.join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    return dir;
  }

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
    for (const dir of extraDirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });

  async function existingFiles(dir: string): Promise<string[]> {
    try {
      return await readdir(dir);
    } catch {
      return [];
    }
  }

  async function snapshotTree(dir: string): Promise<Record<string, string>> {
    const result: Record<string, string> = {};
    const walk = async (current: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(current, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        const fullPath = path.join(current, entry.name);
        const relative = path.relative(dir, fullPath);
        if (entry.isDirectory()) {
          result[`${relative}/`] = 'dir';
          await walk(fullPath);
        } else {
          const content = await readFile(fullPath);
          result[relative] = createHash('sha256').update(content).digest('hex');
        }
      }
    };
    await walk(dir);
    return result;
  }

  it('crea y recupera una preparación con revisión inicial y directorios aislados', async () => {
    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
      fichaFingerprint: fingerprint('ficha-1'),
    });
    expect(created.revision).toBe(0);
    expect(created.status).toBe('open');
    expect(created.searches).toEqual([]);
    expect(created.selections).toEqual([]);
    expect(await store.getPreparation(created.id)).toEqual(created);
    expect(
      (await stat(path.join(root, created.id, 'cache', 'thumbs'))).isDirectory(),
    ).toBe(true);
  });

  it('hace createPreparation idempotente con idempotencyKey estable', async () => {
    const first = await store.createPreparation(
      { target: { kind: 'draft', draftId: 'imp_1' } },
      { idempotencyKey: 'create-key-1' },
    );
    const second = await store.createPreparation(
      { target: { kind: 'draft', draftId: 'imp_1' } },
      { idempotencyKey: 'create-key-1' },
    );
    expect(second).toEqual(first);
    await expect(
      store.createPreparation(
        { target: { kind: 'draft', draftId: 'imp_2' } },
        { idempotencyKey: 'create-key-1' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationIdempotencyConflictError);
  });

  it('escribe de forma atómica, conserva backup y controla revisión optimista', async () => {
    const created = await store.createPreparation({ target: { kind: 'draft', draftId: 'imp_1' } });
    const first = await store.mutatePreparation(
      created.id,
      { expectedRevision: 0 },
      (draft) => {
        draft.fichaFingerprint = fingerprint('fp-1');
        return 'ok-1';
      },
    );
    expect(first.replayed).toBe(false);
    expect(first.result).toBe('ok-1');
    expect(first.manifest.revision).toBe(1);
    const manifestPath = path.join(root, created.id, 'manifest.json');
    const backupPath = `${manifestPath}.bak`;
    const main = JSON.parse(await readFile(manifestPath, 'utf8')) as ImagePreparationManifest;
    const backup = JSON.parse(await readFile(backupPath, 'utf8')) as ImagePreparationManifest;
    expect(main.revision).toBe(1);
    expect(backup.revision).toBe(0);

    await expect(
      store.mutatePreparation(created.id, { expectedRevision: 0 }, () => 'nope'),
    ).rejects.toBeInstanceOf(ImagePreparationRevisionConflictError);
    expect((await store.getPreparation(created.id)).revision).toBe(1);
  });

  it('serializa mutaciones concurrentes y solo una gana por revisión', async () => {
    const created = await store.createPreparation({ target: { kind: 'draft', draftId: 'imp_1' } });
    const results = await Promise.allSettled([
      store.mutatePreparation(created.id, { expectedRevision: 0 }, () => 'first'),
      store.mutatePreparation(created.id, { expectedRevision: 0 }, () => 'second'),
    ]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((result) => result.status === 'rejected')).toHaveLength(1);
    const rejected = results.find((result) => result.status === 'rejected');
    if (rejected?.status === 'rejected') {
      expect(rejected.reason).toBeInstanceOf(ImagePreparationRevisionConflictError);
    }
    expect((await store.getPreparation(created.id)).revision).toBe(1);
  });

  it('reproduce mutaciones idempotentes sin duplicar datos ni revisiones', async () => {
    const created = await store.createPreparation({ target: { kind: 'draft', draftId: 'imp_1' } });
    const options = {
      expectedRevision: 0,
      idempotencyKey: 'mut-1',
      action: 'set-fp',
      payload: { value: 123 },
    };
    let calls = 0;
    const first = await store.mutatePreparation(created.id, options, (draft) => {
      calls += 1;
      draft.fichaFingerprint = fingerprint('fp-1');
      return { value: 123 };
    });
    const replay = await store.mutatePreparation(created.id, options, (draft) => {
      calls += 1;
      draft.fichaFingerprint = fingerprint('fp-2');
      return { value: 999 };
    });
    expect(calls).toBe(1);
    expect(first.replayed).toBe(false);
    expect(replay.replayed).toBe(true);
    expect(replay.result).toEqual({ value: 123 });
    expect(replay.manifest.revision).toBe(1);
    expect((await store.getPreparation(created.id)).fichaFingerprint).toBe(fingerprint('fp-1'));
    await expect(
      store.mutatePreparation(
        created.id,
        {
          expectedRevision: 1,
          idempotencyKey: 'mut-1',
          action: 'different-action',
          payload: { value: 123 },
        },
        () => ({ value: 1 }),
      ),
    ).rejects.toBeInstanceOf(ImagePreparationIdempotencyConflictError);
  });

  it('reproduce de forma idempotente búsquedas concurrentes con la misma clave', async () => {
    const created = await store.createPreparation({ target: { kind: 'draft', draftId: 'imp_1' } });
    const options = { expectedRevision: 0, idempotencyKey: 'search-key' };
    const [a, b] = await Promise.all([
      store.recordSearch(created.id, searchInput('exploratory'), options),
      store.recordSearch(created.id, searchInput('exploratory'), options),
    ]);
    expect(a.result.id).toBe(b.result.id);
    expect([a.replayed, b.replayed].sort()).toEqual([false, true]);
    const manifest = await store.getPreparation(created.id);
    expect(manifest.searches).toHaveLength(1);
    expect(manifest.revision).toBe(1);
  });

  it('maneja fallos de escritura y disco lleno sin corromper el manifiesto previo', async () => {
    const created = await store.createPreparation({ target: { kind: 'draft', draftId: 'imp_1' } });
    const manifestPath = path.join(root, created.id, 'manifest.json');
    const before = await readFile(manifestPath, 'utf8');
    let failNextTempWrite = true;
    const faultyFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      writeFile: async (filePath, data, options) => {
        if (failNextTempWrite && filePath.includes(`${created.id}`) && filePath.endsWith('.tmp')) {
          failNextTempWrite = false;
          const error = Object.assign(new Error('ENOSPC: no space left on device'), {
            code: 'ENOSPC',
          });
          throw error;
        }
        return nodePreparationFileSystem.writeFile(filePath, data, options);
      },
    };
    const faultyStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      faultyFs,
    );
    await expect(
      faultyStore.mutatePreparation(
        created.id,
        { expectedRevision: 0 },
        (draft) => {
          draft.fichaFingerprint = fingerprint('should-not-persist');
          return 'no';
        },
      ),
    ).rejects.toMatchObject({
      name: 'ImagePreparationStorageError',
      causeCode: 'ENOSPC',
    });
    expect(await readFile(manifestPath, 'utf8')).toBe(before);
    expect((await store.getPreparation(created.id)).fichaFingerprint).toBeNull();
    expect((await existingFiles(path.join(root, created.id))).some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it('mantiene el manifiesto anterior si falla el rename atómico de reemplazo', async () => {
    const created = await store.createPreparation({ target: { kind: 'draft', draftId: 'imp_1' } });
    const manifestPath = path.join(root, created.id, 'manifest.json');
    const before = await readFile(manifestPath, 'utf8');
    let failReplacement = true;
    const faultyFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      rename: async (oldPath, newPath) => {
        if (failReplacement && newPath === manifestPath) {
          failReplacement = false;
          throw Object.assign(new Error('EIO: rename failure'), { code: 'EIO' });
        }
        return nodePreparationFileSystem.rename(oldPath, newPath);
      },
    };
    const faultyStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      faultyFs,
    );
    await expect(
      faultyStore.mutatePreparation(
        created.id,
        { expectedRevision: 0 },
        (draft) => {
          draft.fichaFingerprint = fingerprint('not-persisted');
          return 'no';
        },
      ),
    ).rejects.toMatchObject({
      name: 'ImagePreparationStorageError',
      causeCode: 'EIO',
    });
    expect(await readFile(manifestPath, 'utf8')).toBe(before);
    expect((await store.getPreparation(created.id)).revision).toBe(0);
    expect((await existingFiles(path.join(root, created.id))).some((name) => name.endsWith('.tmp'))).toBe(false);
  });

  it('limpia temporales y preparación fallida cuando createPreparation no puede escribir', async () => {
    const faultyFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      writeFile: async () => {
        throw Object.assign(new Error('ENOSPC: no space left on device'), {
          code: 'ENOSPC',
        });
      },
    };
    const faultyStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      faultyFs,
    );
    await expect(
      faultyStore.createPreparation({ target: { kind: 'draft', draftId: 'imp_fail' } }),
    ).rejects.toBeInstanceOf(ImagePreparationStorageError);
    expect(await existingFiles(root)).toEqual([]);
  });

  it('recupera el manifiesto desde backup y pone en cuarentena el principal corrupto', async () => {
    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
      fichaFingerprint: fingerprint('initial'),
    });
    await store.mutatePreparation(created.id, { expectedRevision: 0 }, (draft) => {
      draft.fichaFingerprint = fingerprint('revision-1');
      return 'ok';
    });
    const manifestPath = path.join(root, created.id, 'manifest.json');
    await writeFile(manifestPath, '{ esto no es json', 'utf8');
    const recovered = await store.getPreparation(created.id);
    expect(recovered.revision).toBe(0);
    expect(recovered.fichaFingerprint).toBe(fingerprint('initial'));
    const files = await existingFiles(path.join(root, created.id));
    expect(files.some((name) => name.startsWith('manifest.corrupt.'))).toBe(true);
    const restored = JSON.parse(await readFile(manifestPath, 'utf8')) as ImagePreparationManifest;
    expect(restored.revision).toBe(0);
  });

  it('informa corrupción cuando principal y backup son inválidos sin borrar evidencia', async () => {
    const created = await store.createPreparation({ target: { kind: 'draft', draftId: 'imp_1' } });
    const dir = path.join(root, created.id);
    await store.mutatePreparation(created.id, { expectedRevision: 0 }, () => 'ok');
    await writeFile(path.join(dir, 'manifest.json'), 'roto', 'utf8');
    await writeFile(path.join(dir, 'manifest.json.bak'), 'también roto', 'utf8');
    await expect(store.getPreparation(created.id)).rejects.toBeInstanceOf(
      ImagePreparationCorruptionError,
    );
    const report = await store.cleanup({ dryRun: true });
    expect(report.skippedCorruptPreparations).toContain(created.id);
    expect(await existingFiles(dir)).toEqual(
      expect.arrayContaining(['manifest.json', 'manifest.json.bak']),
    );
  });

  it('impide convertir resultados exploratorios en selecciones definitivas', async () => {
    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
      fichaFingerprint: fingerprint('ficha-1'),
    });
    const exploratory = await store.recordSearch(
      created.id,
      searchInput('exploratory'),
      { expectedRevision: 0 },
    );
    const candidates = await store.recordCandidates(
      created.id,
      exploratory.result.id,
      [candidateInput()],
      { expectedRevision: 1 },
    );
    await expect(
      store.createSelectionWithApproval(
        created.id,
        {
          candidateId: candidates.result.addedIds[0],
          target: { kind: 'gallery', variantId: null },
          order: 1,
          isPrimary: true,
        },
        { expectedRevision: 2 },
        async () => approvedContext(),
      ),
    ).rejects.toBeInstanceOf(ImagePreparationSelectionError);
    expect((await store.getPreparation(created.id)).revision).toBe(2);
    expect((await store.getPreparation(created.id)).selections).toHaveLength(0);
  });

  it('selecciona, descarta y conserva historial con IDs estables', async () => {
    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
      fichaFingerprint: fingerprint('ficha-1'),
    });
    const exploratory = await store.recordSearch(created.id, searchInput('definitive'), {
      expectedRevision: 0,
      idempotencyKey: 'search-def',
    });
    const searchId = exploratory.result.id;
    const added = await store.recordCandidates(
      created.id,
      searchId,
      [candidateInput('r1'), candidateInput('r2')],
      { expectedRevision: 1, idempotencyKey: 'add-cands' },
    );
    expect(added.result.addedIds).toHaveLength(2);
    const replay = await store.recordCandidates(
      created.id,
      searchId,
      [candidateInput('r1'), candidateInput('r2')],
      { expectedRevision: 1, idempotencyKey: 'add-cands' },
    );
    expect(replay.replayed).toBe(true);
    expect(replay.manifest.candidates).toHaveLength(2);

    const candidateId = added.result.addedIds[0];
    const selection = await store.createSelectionWithApproval(
      created.id,
      {
        candidateId,
        target: { kind: 'variant', variantId: 'var_rojo' },
        order: 1,
        isPrimary: true,
      },
      { expectedRevision: 2, idempotencyKey: 'select-1' },
      async () => approvedContext(),
    );
    expect(selection.result.status).toBe('active');
    expect(selection.result.original.originalImageUrl).toContain('fixture.invalid');
    expect(selection.result.storedFile).toBeNull();

    const discarded = await store.discardCandidate(
      created.id,
      added.result.addedIds[1],
      { expectedRevision: 3 },
    );
    expect(discarded.result.status).toBe('discarded');
    expect(discarded.result.discardedAt).not.toBeNull();
    const afterDiscard = await store.getPreparation(created.id);
    expect(afterDiscard.candidates).toHaveLength(2);
    await expect(
      store.createSelectionWithApproval(
        created.id,
        {
          candidateId: added.result.addedIds[1],
          target: { kind: 'gallery', variantId: null },
          order: 1,
          isPrimary: false,
        },
        { expectedRevision: 4 },
        async () => approvedContext(),
      ),
    ).rejects.toBeInstanceOf(ImagePreparationSelectionError);

    const removed = await store.removeSelection(
      created.id,
      selection.result.id,
      { expectedRevision: 4 },
    );
    expect(removed.result.status).toBe('removed');
    expect((await store.getPreparation(created.id)).selections[0].removedAt).not.toBeNull();
  });

  it('realiza limpieza segura, respeta referencias, dryRun y TTLS', async () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const oldDate = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    const created = await store.createPreparation(
      { target: { kind: 'draft', draftId: 'imp_1' } },
      { now: oldDate },
    );
    const dir = path.join(root, created.id);
    const thumbsDir = path.join(dir, 'cache', 'thumbs');
    await writeFile(path.join(thumbsDir, 'old.jpg'), 'old');
    await writeFile(path.join(thumbsDir, 'new.jpg'), 'new');
    await writeFile(path.join(thumbsDir, 'keep.jpg'), 'keep');
    await utimes(path.join(thumbsDir, 'old.jpg'), oldDate, oldDate);
    await utimes(path.join(thumbsDir, 'new.jpg'), now, now);
    await utimes(path.join(thumbsDir, 'keep.jpg'), oldDate, oldDate);

    const search = await store.recordSearch(
      created.id,
      searchInput('definitive'),
      { expectedRevision: 0, now },
    );
    const candidates = await store.recordCandidates(
      created.id,
      search.result.id,
      [candidateInput('r1', 'keep')],
      { expectedRevision: 1, now },
    );
    expect(candidates.result.addedIds).toHaveLength(1);
    await writeFile(path.join(dir, 'manifest.json.123.abc.tmp'), 'tmp');
    await utimes(path.join(dir, 'manifest.json.123.abc.tmp'), oldDate, oldDate);
    await writeFile(path.join(root, 'no-es-prep.txt'), 'outside');

    const dry = await store.cleanup({
      dryRun: true,
      now,
      thumbnailTtlMs: 60 * 60 * 1000,
      temporaryFileTtlMs: 60 * 60 * 1000,
    });
    expect(dry.deletedPaths).toEqual(
      expect.arrayContaining([
        path.join(thumbsDir, 'old.jpg'),
        path.join(dir, 'manifest.json.123.abc.tmp'),
      ]),
    );
    expect(dry.deletedPaths).not.toContain(path.join(thumbsDir, 'keep.jpg'));
    expect(dry.deletedPaths).not.toContain(path.join(thumbsDir, 'new.jpg'));
    expect(await existingFiles(thumbsDir)).toContain('old.jpg');

    const real = await store.cleanup({
      dryRun: false,
      now,
      thumbnailTtlMs: 60 * 60 * 1000,
      temporaryFileTtlMs: 60 * 60 * 1000,
    });
    expect(real.deletedPaths).toContain(path.join(thumbsDir, 'old.jpg'));
    const remaining = await existingFiles(thumbsDir);
    expect(remaining).toEqual(expect.arrayContaining(['keep.jpg', 'new.jpg']));
    expect(remaining).not.toContain('old.jpg');
    expect(await existingFiles(dir)).not.toContain('manifest.json.123.abc.tmp');
    expect((await existingFiles(dir)).some((name) => name.endsWith('.tmp'))).toBe(false);
    expect(await existingFiles(root)).toContain('no-es-prep.txt');
  });

  it('permite borrar preparaciones cerradas antiguas solo si está configurado', async () => {
    const old = new Date('2026-01-01T00:00:00.000Z');
    const created = await store.createPreparation(
      { target: { kind: 'draft', draftId: 'imp_1' } },
      { now: old },
    );
    await store.closePreparation(created.id, { expectedRevision: 0, now: old });
    const now = new Date('2026-02-01T00:00:00.000Z');
    const withoutOption = await store.cleanup({ now, closedPreparationRetentionMs: 1000 });
    expect(withoutOption.deletedPaths).toEqual([]);
    expect(await existingFiles(path.join(root, created.id))).toContain('manifest.json');
    const withOption = await store.cleanup({
      now,
      deleteClosedPreparations: true,
      closedPreparationRetentionMs: 1000,
    });
    expect(withOption.deletedPaths).toContain(path.join(root, created.id));
    expect(await existingFiles(root)).not.toContain(created.id);
  });

  it('borra una preparación de forma idempotente y respeta la revisión esperada', async () => {
    const created = await store.createPreparation({ target: { kind: 'draft', draftId: 'imp_1' } });
    await expect(
      store.deletePreparation(created.id, { expectedRevision: 9 }),
    ).rejects.toBeInstanceOf(ImagePreparationRevisionConflictError);
    expect(await store.deletePreparation(created.id, { expectedRevision: 0 })).toBe(true);
    expect(await store.deletePreparation(created.id, { expectedRevision: 0 })).toBe(false);
    expect(await existingFiles(root)).toEqual([]);
  });

  it('A1: vincula idempotencia al payload en búsquedas y creación', async () => {
    const created = await store.createPreparation(
      {
        target: { kind: 'draft', draftId: 'imp_1' },
        fichaFingerprint: fingerprint('ficha-1'),
      },
      { idempotencyKey: 'create-payload-key' },
    );
    await expect(
      store.createPreparation(
        {
          target: { kind: 'draft', draftId: 'imp_1' },
          fichaFingerprint: fingerprint('ficha-2'),
        },
        { idempotencyKey: 'create-payload-key' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationIdempotencyConflictError);

    const options = { expectedRevision: 0, idempotencyKey: 'search-payload-key' };
    const first = await store.recordSearch(created.id, searchInput('exploratory'), options);
    expect(first.replayed).toBe(false);
    const replay = await store.recordSearch(created.id, searchInput('exploratory'), options);
    expect(replay.replayed).toBe(true);
    expect(replay.result.id).toBe(first.result.id);
    await expect(
      store.recordSearch(
        created.id,
        { ...searchInput('exploratory'), text: 'pelota' },
        options,
      ),
    ).rejects.toBeInstanceOf(ImagePreparationIdempotencyConflictError);
    expect((await store.getPreparation(created.id)).searches).toHaveLength(1);

    const concurrentKey = 'search-concurrent-different';
    const results = await Promise.allSettled([
      store.recordSearch(
        created.id,
        { ...searchInput('exploratory'), text: 'rojo' },
        { expectedRevision: 1, idempotencyKey: concurrentKey },
      ),
      store.recordSearch(
        created.id,
        { ...searchInput('exploratory'), text: 'azul' },
        { expectedRevision: 1, idempotencyKey: concurrentKey },
      ),
    ]);
    expect(results.filter((item) => item.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((item) => item.status === 'rejected')).toHaveLength(1);
    const rejected = results.find((item) => item.status === 'rejected');
    if (rejected?.status === 'rejected') {
      expect(rejected.reason).toBeInstanceOf(ImagePreparationIdempotencyConflictError);
    }
  });

  it('A2: cleanup concurrente con mutación conserva archivos referenciados', async () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const oldDate = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    const created = await store.createPreparation(
      {
        target: { kind: 'draft', draftId: 'imp_1' },
        fichaFingerprint: fingerprint('ficha-1'),
      },
      { now: oldDate },
    );
    const dir = path.join(root, created.id);
    const thumbsDir = path.join(dir, 'cache', 'thumbs');
    const search = await store.recordSearch(created.id, searchInput('definitive'), {
      expectedRevision: 0,
      now,
    });
    await writeFile(path.join(thumbsDir, 'newref.jpg'), 'new-ref');
    await writeFile(path.join(thumbsDir, 'orphan.jpg'), 'orphan');
    await utimes(path.join(thumbsDir, 'newref.jpg'), oldDate, oldDate);
    await utimes(path.join(thumbsDir, 'orphan.jpg'), oldDate, oldDate);

    const mutation = store.recordCandidates(
      created.id,
      search.result.id,
      [candidateInput('r-new', 'newref')],
      { expectedRevision: 1, now },
    );
    const cleanup = store.cleanup({
      dryRun: false,
      now,
      thumbnailTtlMs: 60 * 60 * 1000,
      temporaryFileTtlMs: 60 * 60 * 1000,
    });
    await Promise.all([mutation, cleanup]);
    expect(await existingFiles(thumbsDir)).toContain('newref.jpg');
    expect(await existingFiles(thumbsDir)).not.toContain('orphan.jpg');
  });

  it('A2: cleanup concurrente con creación de selección no borra el archivo seleccionado', async () => {
    const now = new Date('2026-06-01T12:00:00.000Z');
    const oldDate = new Date(now.getTime() - 48 * 60 * 60 * 1000);
    const created = await store.createPreparation(
      {
        target: { kind: 'draft', draftId: 'imp_1' },
        fichaFingerprint: fingerprint('ficha-1'),
      },
      { now: oldDate },
    );
    const dir = path.join(root, created.id);
    const thumbsDir = path.join(dir, 'cache', 'thumbs');
    const search = await store.recordSearch(created.id, searchInput('definitive'), {
      expectedRevision: 0,
      now,
    });
    const candidates = await store.recordCandidates(
      created.id,
      search.result.id,
      [candidateInput('r-keep', 'keep')],
      { expectedRevision: 1, now },
    );
    await writeFile(path.join(thumbsDir, 'keep.jpg'), 'keep');
    await utimes(path.join(thumbsDir, 'keep.jpg'), oldDate, oldDate);
    const candidateId = candidates.result.addedIds[0];

    const selection = store.createSelectionWithApproval(
      created.id,
      {
        candidateId,
        target: { kind: 'gallery', variantId: null },
        order: 1,
        isPrimary: true,
      },
      { expectedRevision: 2, now },
      async () => approvedContext(),
    );
    const cleanup = store.cleanup({
      dryRun: false,
      now,
      thumbnailTtlMs: 60 * 60 * 1000,
      temporaryFileTtlMs: 60 * 60 * 1000,
    });
    const [selectionResult, cleanupResult] = await Promise.all([selection, cleanup]);
    expect(selectionResult.result.status).toBe('active');
    expect(cleanupResult.errors).toEqual([]);
    expect(await existingFiles(thumbsDir)).toContain('keep.jpg');
  });

  it('M1: rechaza todas las mutaciones sobre preparación cerrada y permite lectura', async () => {
    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
      fichaFingerprint: fingerprint('ficha-1'),
    });
    const search = await store.recordSearch(created.id, searchInput('definitive'), {
      expectedRevision: 0,
    });
    const candidates = await store.recordCandidates(
      created.id,
      search.result.id,
      [candidateInput('r1'), candidateInput('r2')],
      { expectedRevision: 1 },
    );
    const selection = await store.createSelectionWithApproval(
      created.id,
      {
        candidateId: candidates.result.addedIds[0],
        target: { kind: 'gallery', variantId: null },
        order: 1,
        isPrimary: true,
      },
      { expectedRevision: 2 },
      async () => approvedContext(),
    );
    const closed = await store.closePreparation(created.id, { expectedRevision: 3 });
    const revision = closed.manifest.revision;
    expect(revision).toBe(4);

    const attempts = [
      () =>
        store.mutatePreparation(created.id, { expectedRevision: revision }, () => 'x'),
      () =>
        store.recordSearch(created.id, searchInput('exploratory'), {
          expectedRevision: revision,
        }),
      () =>
        store.recordCandidates(
          created.id,
          search.result.id,
          [candidateInput('r3')],
          { expectedRevision: revision },
        ),
      () =>
        store.discardCandidate(created.id, candidates.result.addedIds[1], {
          expectedRevision: revision,
        }),
      () =>
        store.createSelectionWithApproval(
          created.id,
          {
            candidateId: candidates.result.addedIds[1],
            target: { kind: 'gallery', variantId: null },
            order: 1,
            isPrimary: false,
          },
          { expectedRevision: revision },
          async () => approvedContext(),
        ),
      () =>
        store.removeSelection(created.id, selection.result.id, {
          expectedRevision: revision,
        }),
      () =>
        store.closePreparation(created.id, {
          expectedRevision: revision,
          idempotencyKey: 'close-again',
        }),
    ];
    for (const attempt of attempts) {
      await expect(attempt()).rejects.toBeInstanceOf(ImagePreparationClosedError);
    }
    const read = await store.getPreparation(created.id);
    expect(read.status).toBe('closed');
    expect(read.revision).toBe(revision);
    expect(read.selections).toHaveLength(1);
  });

  it('M2: dryRun no modifica hashes, contenido, nombres ni estructura durante recuperación', async () => {
    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
      fichaFingerprint: fingerprint('initial'),
    });
    await store.mutatePreparation(created.id, { expectedRevision: 0 }, (draft) => {
      draft.fichaFingerprint = fingerprint('revision-1');
      return 'ok';
    });
    const dir = path.join(root, created.id);
    await writeFile(path.join(dir, 'manifest.json'), '{ principal corrupto', 'utf8');
    const before = await snapshotTree(root);
    const report = await store.cleanup({ dryRun: true });
    const after = await snapshotTree(root);
    expect(report.dryRun).toBe(true);
    expect(report.needsRecoveryPreparations).toContain(created.id);
    expect(after).toEqual(before);
    expect(await existingFiles(dir)).not.toEqual(
      expect.arrayContaining([expect.stringMatching(/^manifest\.corrupt\./)]),
    );
  });

  it('M6: fallo intermedio de mkdir limpia únicamente el directorio recién creado', async () => {
    const failingFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      mkdir: async (dirPath, options) => {
        if (dirPath.endsWith(`${path.sep}cache${path.sep}thumbs`)) {
          throw Object.assign(new Error('EACCES: permission denied'), {
            code: 'EACCES',
          });
        }
        return nodePreparationFileSystem.mkdir(dirPath, options);
      },
    };
    const failingStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      failingFs,
    );
    await expect(
      failingStore.createPreparation({ target: { kind: 'draft', draftId: 'imp_1' } }),
    ).rejects.toMatchObject({
      name: 'ImagePreparationStorageError',
      causeCode: 'EACCES',
    });
    expect(await existingFiles(root)).toEqual([]);
  });

  it('M7: JSON válido pero estructuralmente inválido recupera desde backup; ambos inválidos preservan evidencia', async () => {
    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
      fichaFingerprint: fingerprint('initial'),
    });
    await store.mutatePreparation(created.id, { expectedRevision: 0 }, (draft) => {
      draft.fichaFingerprint = fingerprint('revision-1');
      return 'ok';
    });
    const dir = path.join(root, created.id);
    const validMain = JSON.parse(
      await readFile(path.join(dir, 'manifest.json'), 'utf8'),
    ) as ImagePreparationManifest;
    const structurallyInvalid = {
      ...validMain,
      searches: [{}],
    };
    await writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify(structurallyInvalid, null, 2),
      'utf8',
    );
    const recovered = await store.getPreparation(created.id);
    expect(recovered.revision).toBe(0);
    expect(recovered.fichaFingerprint).toBe(fingerprint('initial'));
    expect((await existingFiles(dir)).some((name) => name.startsWith('manifest.corrupt.'))).toBe(true);

    const invalidBoth = {
      ...validMain,
      candidates: [{ ...(validMain.candidates[0] ?? {}), id: 'cand_invalid' }],
    };
    await writeFile(
      path.join(dir, 'manifest.json'),
      JSON.stringify(invalidBoth, null, 2),
      'utf8',
    );
    await writeFile(
      path.join(dir, 'manifest.json.bak'),
      JSON.stringify({ ...invalidBoth, target: { kind: 'unknown' } }, null, 2),
      'utf8',
    );
    await expect(store.getPreparation(created.id)).rejects.toBeInstanceOf(
      ImagePreparationCorruptionError,
    );
    expect(await existingFiles(dir)).toEqual(
      expect.arrayContaining(['manifest.json', 'manifest.json.bak']),
    );
  });

  it('M7: parseImagePreparationManifest valida relaciones e IDs internos', async () => {
    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
      fichaFingerprint: fingerprint('ficha-1'),
    });
    const search = await store.recordSearch(created.id, searchInput('definitive'), {
      expectedRevision: 0,
    });
    const candidates = await store.recordCandidates(
      created.id,
      search.result.id,
      [candidateInput('r1')],
      { expectedRevision: 1 },
    );
    expect(candidates.result.addedIds).toHaveLength(1);
    const manifest = await store.getPreparation(created.id);

    const mismatchedCandidate = {
      ...manifest,
      candidates: manifest.candidates.map((candidate) => ({
        ...candidate,
        fichaFingerprint: fingerprint('other'),
      })),
    };
    const parseMismatch = parseImagePreparationManifest(
      JSON.stringify(mismatchedCandidate),
      created.id,
    );
    expect(parseMismatch.ok).toBe(false);

    const missingSearchRef = {
      ...manifest,
      candidates: manifest.candidates.map((candidate) => ({
        ...candidate,
        id: 'cand_orphan',
        searchId: 'search_missing',
      })),
    };
    expect(
      parseImagePreparationManifest(JSON.stringify(missingSearchRef), created.id).ok,
    ).toBe(false);
  });

  it('B/M1: exige payload explícito con idempotencyKey y distingue null de omitido', async () => {
    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
      fichaFingerprint: fingerprint('ficha-1'),
    });
    await expect(
      store.mutatePreparation(
        created.id,
        { expectedRevision: 0, idempotencyKey: 'same-key' },
        () => 'no-payload',
      ),
    ).rejects.toBeInstanceOf(ImagePreparationIdempotencyPayloadRequiredError);
    await expect(
      store.mutatePreparation(
        created.id,
        { expectedRevision: 0, idempotencyKey: 'same-key', payload: undefined },
        () => 'undefined-payload',
      ),
    ).rejects.toBeInstanceOf(ImagePreparationIdempotencyPayloadRequiredError);

    const explicitNull = await store.mutatePreparation(
      created.id,
      { expectedRevision: 0, idempotencyKey: 'same-key', payload: null },
      (draft) => {
        draft.fichaFingerprint = fingerprint('revision-1');
        return 'null-payload-result';
      },
    );
    expect(explicitNull.replayed).toBe(false);
    expect(explicitNull.result).toBe('null-payload-result');

    const replay = await store.mutatePreparation(
      created.id,
      { expectedRevision: 0, idempotencyKey: 'same-key', payload: null },
      () => 'should-not-run',
    );
    expect(replay.replayed).toBe(true);
    expect(replay.result).toBe('null-payload-result');
    await expect(
      store.mutatePreparation(
        created.id,
        { expectedRevision: 1, idempotencyKey: 'same-key', payload: { value: 1 } },
        () => 'different-payload',
      ),
    ).rejects.toBeInstanceOf(ImagePreparationIdempotencyConflictError);

    const withoutKey = await store.mutatePreparation(
      created.id,
      { expectedRevision: 1 },
      (draft) => {
        draft.fichaFingerprint = fingerprint('fp-2');
        return 'no-key-ok';
      },
    );
    expect(withoutKey.replayed).toBe(false);
    expect(withoutKey.manifest.revision).toBe(2);
  });

  it('A/symlinks: cleanup y lectura rechazan symlinks sin tocar archivos externos', async () => {
    const external = await makeExternalDir('importador-external-');
    const victim = path.join(external, 'victim.txt');
    await writeFile(victim, 'victim-content', 'utf8');

    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
    });
    const dir = path.join(root, created.id);
    await rm(path.join(dir, 'cache', 'thumbs'), { recursive: true });
    await symlink(external, path.join(dir, 'cache', 'thumbs'));
    const report = await store.cleanup({
      dryRun: false,
      now: new Date(),
      thumbnailTtlMs: 0,
      temporaryFileTtlMs: 0,
    });
    expect(report.errors.length).toBeGreaterThan(0);
    expect(await readFile(victim, 'utf8')).toBe('victim-content');

    const fileLinkPrep = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_file_link' },
    });
    await symlink(
      victim,
      path.join(root, fileLinkPrep.id, 'cache', 'thumbs', 'linked.jpg'),
    );
    const fileLinkReport = await store.cleanup({
      dryRun: false,
      now: new Date(),
      thumbnailTtlMs: 0,
    });
    expect(fileLinkReport.errors.some((item) => item.path.includes(fileLinkPrep.id))).toBe(
      true,
    );
    expect(await readFile(victim, 'utf8')).toBe('victim-content');

    for (const subdir of ['references', 'selected'] as const) {
      const prep = await store.createPreparation({
        target: { kind: 'draft', draftId: `imp_${subdir}` },
      });
      const subPath = path.join(root, prep.id, subdir);
      await rm(subPath, { recursive: true });
      await symlink(external, subPath);
      const subReport = await store.cleanup({ dryRun: true });
      expect(subReport.errors.some((item) => item.path.includes(prep.id))).toBe(true);
      expect(await readFile(victim, 'utf8')).toBe('victim-content');
    }
  });

  it('A/symlinks: rechaza manifest, backup, preparación symlink y traversal sin escapar de la raíz', async () => {
    const external = await makeExternalDir('importador-external-');
    const externalFile = path.join(external, 'external.json');
    await writeFile(externalFile, '{"external":true}', 'utf8');

    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
      fichaFingerprint: fingerprint('ficha-1'),
    });
    const dir = path.join(root, created.id);
    const manifestPath = path.join(dir, 'manifest.json');
    await rm(manifestPath);
    await symlink(externalFile, manifestPath);
    await expect(store.getPreparation(created.id)).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
    await expect(
      store.mutatePreparation(created.id, { expectedRevision: 0 }, () => 'x'),
    ).rejects.toBeInstanceOf(ImagePreparationStorageError);
    await expect(store.deletePreparation(created.id)).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
    expect(await readFile(externalFile, 'utf8')).toBe('{"external":true}');

    const withBackup = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_backup' },
      fichaFingerprint: fingerprint('ficha-1'),
    });
    await store.mutatePreparation(withBackup.id, { expectedRevision: 0 }, (draft) => {
      draft.fichaFingerprint = fingerprint('revision-1');
      return 'ok';
    });
    const backupPath = path.join(root, withBackup.id, 'manifest.json.bak');
    await rm(backupPath);
    await symlink(externalFile, backupPath);
    await writeFile(
      path.join(root, withBackup.id, 'manifest.json'),
      '{ corrupto',
      'utf8',
    );
    await expect(store.getPreparation(withBackup.id)).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
    expect(await readFile(externalFile, 'utf8')).toBe('{"external":true}');

    const prepSymlinkId = 'prep_33333333-3333-4333-8333-333333333333';
    await symlink(external, joinSafePath(root, prepSymlinkId));
    await expect(store.getPreparation(prepSymlinkId)).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
    await expect(store.deletePreparation(prepSymlinkId)).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
    expect(await readFile(externalFile, 'utf8')).toBe('{"external":true}');

    await expect(store.getPreparation('../escape')).rejects.toThrow(
      /Identificador de preparación inválido/,
    );
    await expect(store.deletePreparation('../escape')).rejects.toThrow(
      /Identificador de preparación inválido/,
    );
    expect(() => joinSafePath(root, '..', 'escape')).toThrow();
  });

  it('M5/E: distingue error antes de rename, después de rename y fsync no soportado', async () => {
    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_1' },
      fichaFingerprint: fingerprint('initial'),
    });
    const manifestPath = path.join(root, created.id, 'manifest.json');

    const beforeRenameFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      rename: async (oldPath, newPath) => {
        if (newPath === manifestPath) {
          throw Object.assign(new Error('EIO: rename failure'), { code: 'EIO' });
        }
        return nodePreparationFileSystem.rename(oldPath, newPath);
      },
    };
    const beforeStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      beforeRenameFs,
    );
    const beforeMain = await readFile(manifestPath, 'utf8');
    const beforeError = await beforeStore
      .mutatePreparation(created.id, { expectedRevision: 0 }, (draft) => {
        draft.fichaFingerprint = fingerprint('should-not-persist');
        return 'no';
      })
      .catch((error: unknown) => error);
    expect(beforeError).toBeInstanceOf(ImagePreparationStorageError);
    expect(beforeError).not.toBeInstanceOf(ImagePreparationDurabilityError);
    expect(beforeError).toMatchObject({
      writeOutcome: 'failed_before_rename',
      renameCompleted: false,
      durabilityConfirmed: false,
      causeCode: 'EIO',
    });
    expect(await readFile(manifestPath, 'utf8')).toBe(beforeMain);
    expect((await store.getPreparation(created.id)).revision).toBe(0);

    let syncCalls = 0;
    const afterRenameFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      syncDirectory: async (dirPath) => {
        syncCalls += 1;
        if (syncCalls === 2) {
          throw Object.assign(new Error('EIO: directory fsync failure'), {
            code: 'EIO',
          });
        }
        return nodePreparationFileSystem.syncDirectory(dirPath);
      },
    };
    const afterStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      afterRenameFs,
    );
    const afterError = await afterStore
      .mutatePreparation(
        created.id,
        {
          expectedRevision: 0,
          idempotencyKey: 'after-rename-key',
          payload: null,
        },
        (draft) => {
          draft.fichaFingerprint = fingerprint('revision-1');
          return 'renamed';
        },
      )
      .catch((error: unknown) => error);
    expect(afterError).toBeInstanceOf(ImagePreparationDurabilityError);
    expect(afterError).toMatchObject({
      writeOutcome: 'durability_unconfirmed',
      renameCompleted: true,
      durabilityConfirmed: false,
      causeCode: 'EIO',
    });
    expect((await store.getPreparation(created.id)).fichaFingerprint).toBe(
      fingerprint('revision-1'),
    );
    const replay = await afterStore.mutatePreparation(
      created.id,
      {
        expectedRevision: 0,
        idempotencyKey: 'after-rename-key',
        payload: null,
      },
      () => 'should-replay',
    );
    expect(replay.replayed).toBe(true);
    expect(replay.result).toBe('renamed');

    const unsupportedFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      syncDirectory: async () => {
        throw Object.assign(new Error('fsync unsupported'), { code: 'EINVAL' });
      },
    };
    const unsupportedStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      unsupportedFs,
    );
    const unsupported = await unsupportedStore.mutatePreparation(
      created.id,
      { expectedRevision: 1 },
      (draft) => {
        draft.fichaFingerprint = fingerprint('fp-2');
        return 'ok';
      },
    );
    expect(unsupported.replayed).toBe(false);
    expect((await store.getPreparation(created.id)).fichaFingerprint).toBe(
      fingerprint('fp-2'),
    );
    expect(isUnsupportedDirectoryFsyncError({ code: 'EINVAL' })).toBe(true);
    expect(isUnsupportedDirectoryFsyncError({ code: 'EISDIR' })).toBe(true);
    expect(isUnsupportedDirectoryFsyncError({ code: 'EIO' })).toBe(false);
  });

  it('D: migra manifiestos históricos v1 de forma idempotente y preserva backup', async () => {
    const fixturePath = path.resolve(
      process.cwd(),
      'src/modules/importador/images/__fixtures__/manifest-v1.json',
    );
    const fixtureRaw = await readFile(fixturePath, 'utf8');
    const fixture = JSON.parse(fixtureRaw) as ImagePreparationManifest & {
      schemaVersion: number;
      creationIdempotency?: unknown;
    };
    const id = fixture.id;
    const dir = await createLegacyPreparationDir(fixture, id);

    const beforeDryRun = await snapshotTree(root);
    const dryReport = await store.cleanup({ dryRun: true });
    expect(dryReport.needsMigrationPreparations).toContain(id);
    expect(await snapshotTree(root)).toEqual(beforeDryRun);

    const migrated = await store.getPreparation(id);
    expect(migrated.schemaVersion).toBe(5);
    expect(migrated.creationIdempotency).toBeNull();
    expect(migrated.operations).toHaveLength(1);
    expect(migrated.operations[0].payloadHash).toMatch(/^[0-9a-f]{64}$/);
    expect(migrated.references).toHaveLength(1);
    expect(migrated.searches).toHaveLength(1);
    expect(migrated.candidates).toHaveLength(1);
    expect(migrated.candidates[0].origins[0].previewImageUrl).toBeNull();
    expect(migrated.selections).toHaveLength(1);
    const backup = JSON.parse(
      await readFile(path.join(dir, 'manifest.json.bak'), 'utf8'),
    ) as { schemaVersion: number; operations: unknown[] };
    expect(backup.schemaVersion).toBe(1);
    expect(backup.operations[0]).not.toHaveProperty('payloadHash');

    const afterFirstRead = await snapshotTree(root);
    const secondRead = await store.getPreparation(id);
    expect(secondRead).toEqual(migrated);
    expect(await snapshotTree(root)).toEqual(afterFirstRead);
  });

  it('D: recupera backup histórico v1 y preserva evidencia ante fallo de migración', async () => {
    const fixturePath = path.resolve(
      process.cwd(),
      'src/modules/importador/images/__fixtures__/manifest-v1.json',
    );
    const baseFixture = JSON.parse(await readFile(fixturePath, 'utf8')) as Record<
      string,
      unknown
    >;
    const backupId = 'prep_22222222-2222-4222-8222-222222222222';
    const backupFixture = { ...baseFixture, id: backupId };
    const backupDir = await createLegacyPreparationDir(
      { ...backupFixture, schemaVersion: 2 },
      backupId,
    );
    await writeFile(path.join(backupDir, 'manifest.json'), '{ corrupto', 'utf8');
    await writeFile(
      path.join(backupDir, 'manifest.json.bak'),
      JSON.stringify(backupFixture, null, 2),
      'utf8',
    );
    const recovered = await store.getPreparation(backupId);
    expect(recovered.schemaVersion).toBe(5);
    expect(recovered.searches).toHaveLength(1);
    expect(
      (await readFile(path.join(backupDir, 'manifest.json.bak'), 'utf8')).includes(
        '"schemaVersion": 1',
      ),
    ).toBe(true);
    expect(
      (await existingFiles(backupDir)).some((name) =>
        name.startsWith('manifest.corrupt.'),
      ),
    ).toBe(true);

    const failingId = 'prep_44444444-4444-4444-8444-444444444444';
    const failingFixture = { ...baseFixture, id: failingId };
    const failingDir = await createLegacyPreparationDir(failingFixture, failingId);
    const originalRaw = await readFile(path.join(failingDir, 'manifest.json'), 'utf8');
    const failingFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      writeFile: async (filePath, data, options) => {
        if (filePath.includes('manifest.json.bak.') && filePath.endsWith('.tmp')) {
          throw Object.assign(new Error('EACCES: permission denied'), {
            code: 'EACCES',
          });
        }
        return nodePreparationFileSystem.writeFile(filePath, data, options);
      },
    };
    const failingStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      failingFs,
    );
    await expect(failingStore.getPreparation(failingId)).rejects.toMatchObject({
      name: 'ImagePreparationStorageError',
      causeCode: 'EACCES',
    });
    expect(await readFile(path.join(failingDir, 'manifest.json'), 'utf8')).toBe(
      originalRaw,
    );
    expect(await existingFiles(failingDir)).not.toContain('manifest.json.bak');

    const invalidLegacyId = 'prep_55555555-5555-4555-8555-555555555555';
    const invalidLegacy = {
      ...baseFixture,
      id: invalidLegacyId,
      searches: [{ ...(baseFixture.searches as Array<Record<string, unknown>>)[0], purpose: 'invalido' }],
    };
    const invalidLegacyDir = await createLegacyPreparationDir(
      invalidLegacy,
      invalidLegacyId,
    );
    await writeFile(
      path.join(invalidLegacyDir, 'manifest.json.bak'),
      JSON.stringify(invalidLegacy, null, 2),
      'utf8',
    );
    const beforeInvalid = await snapshotTree(root);
    await expect(store.getPreparation(invalidLegacyId)).rejects.toBeInstanceOf(
      ImagePreparationCorruptionError,
    );
    expect(await snapshotTree(root)).toEqual(beforeInvalid);
  });

  it('F: valida formato de hashes SHA-256 y fingerprints estructuralmente', async () => {
    const created = await store.createPreparation(
      {
        target: { kind: 'draft', draftId: 'imp_1' },
        fichaFingerprint: fingerprint('ficha-1'),
      },
      { idempotencyKey: 'hash-create-key' },
    );
    await store.recordSearch(
      created.id,
      searchInput('definitive'),
      { expectedRevision: 0, idempotencyKey: 'hash-search-key' },
    );
    const manifest = await store.getPreparation(created.id);
    expect(parseImagePreparationManifest(JSON.stringify(manifest), created.id).ok).toBe(true);
    expect(manifest.creationIdempotency).not.toBeNull();
    expect(manifest.creationIdempotency?.payloadHash).toMatch(/^[0-9a-f]{64}$/);
    expect(manifest.creationIdempotency?.fichaFingerprint).toBe(fingerprint('ficha-1'));
    expect(manifest.operations[0].payloadHash).toMatch(/^[0-9a-f]{64}$/);

    const invalidPayloadHashes = [
      'a'.repeat(63),
      'g'.repeat(64),
      'A'.repeat(64),
      `sha256:${'a'.repeat(64)}`,
    ];
    for (const invalid of invalidPayloadHashes) {
      const modified = JSON.parse(JSON.stringify(manifest)) as ImagePreparationManifest;
      modified.operations[0].payloadHash = invalid;
      expect(parseImagePreparationManifest(JSON.stringify(modified), created.id).ok).toBe(
        false,
      );
    }

    const invalidFingerprints = [
      `sha1:${'a'.repeat(64)}`,
      `sha256:${'a'.repeat(63)}`,
      `sha256:${'g'.repeat(64)}`,
      'arbitrary',
    ];
    for (const invalid of invalidFingerprints) {
      const manifestBad = JSON.parse(JSON.stringify(manifest)) as ImagePreparationManifest;
      manifestBad.fichaFingerprint = invalid;
      expect(
        parseImagePreparationManifest(JSON.stringify(manifestBad), created.id).ok,
      ).toBe(false);
      const creationBad = JSON.parse(JSON.stringify(manifest)) as ImagePreparationManifest;
      if (creationBad.creationIdempotency) {
        creationBad.creationIdempotency.fichaFingerprint = invalid;
      }
      expect(
        parseImagePreparationManifest(JSON.stringify(creationBad), created.id).ok,
      ).toBe(false);
      const searchBad = JSON.parse(JSON.stringify(manifest)) as ImagePreparationManifest;
      searchBad.searches[0].fichaFingerprint = invalid;
      expect(
        parseImagePreparationManifest(JSON.stringify(searchBad), created.id).ok,
      ).toBe(false);
    }

    const thumbnailBad = JSON.parse(JSON.stringify(manifest)) as ImagePreparationManifest;
    thumbnailBad.searches[0].fichaFingerprint = fingerprint('ficha-1');
    const candidates = await store.recordCandidates(
      created.id,
      manifest.searches[0].id,
      [candidateInput('hash-candidate')],
      { expectedRevision: 1 },
    );
    expect(candidates.result.addedIds).toHaveLength(1);
    const withCandidate = await store.getPreparation(created.id);
    thumbnailBad.candidates = [
      {
        ...withCandidate.candidates[0],
        thumbnail: {
          ...(withCandidate.candidates[0].thumbnail ?? {
            fileId: 'thumb_1',
            mime: 'image/jpeg',
            size: 100,
            sha256: null,
          }),
          sha256: 'not-a-sha',
        },
      },
    ];
    expect(
      parseImagePreparationManifest(JSON.stringify(thumbnailBad), created.id).ok,
    ).toBe(false);
  });

  it('v1 -> v3 conserva SHA-256 del raw v1 en backup y marca legacy incompleto', async () => {
    const fixturePath = path.resolve(
      process.cwd(),
      'src/modules/importador/images/__fixtures__/manifest-v1.json',
    );
    const fixtureRaw = await readFile(fixturePath, 'utf8');
    const fixture = JSON.parse(fixtureRaw) as { id: string };
    const dir = await createLegacyPreparationDir(fixture, fixture.id);
    const originalMain = await readFile(path.join(dir, 'manifest.json'));
    const originalHash = createHash('sha256').update(originalMain).digest('hex');
    const migrated = await store.getPreparation(fixture.id);
    expect(migrated.schemaVersion).toBe(5);
    const backupRaw = await readFile(path.join(dir, 'manifest.json.bak'));
    expect(createHash('sha256').update(backupRaw).digest('hex')).toBe(originalHash);
    const backup = JSON.parse(backupRaw.toString('utf8')) as { schemaVersion: number };
    expect(backup.schemaVersion).toBe(1);
    const migratedSearch = migrated.searches[0] as unknown as Record<string, unknown>;
    expect(migratedSearch.recordOrigin).toBe('legacy_migrated');
    expect(migratedSearch.interpretationStatus).toBe('incomplete_legacy');
    expect(migratedSearch.legacy).toEqual({
      schemaVersion: 1,
      similarity: 'exact',
      executionMode: 'visual_only',
    });
    expect(migratedSearch.textMatch).toBeNull();
    expect(migratedSearch.visualSimilarity).toBeNull();
    expect(migratedSearch.combinedStrategy).toBeNull();
    expect(migratedSearch.executionMode).toBeNull();
    const candidate = migrated.candidates[0];
    expect(candidate.previewStatus).toBe('cached');
    expect(candidate.origins).toHaveLength(1);
    expect(candidate.origins[0].modality).toBe('visual');
    expect(candidate.origins[0].previewImageUrl).toBeNull();
    expect(candidate.origins[0].sourcePageUrl).toBe('https://fixture.invalid/products/legacy');
    expect(candidate.license.verification).toBe('not_verified');
    expect(migrated.selections[0].license.verification).toBe('not_verified');
  });

  it('v2 -> v3 conserva SHA-256 raw v2, no reinterpreta similarity y preserva backup previo', async () => {
    const fixturePath = path.resolve(
      process.cwd(),
      'src/modules/importador/images/__fixtures__/manifest-v1.json',
    );
    const fixtureRaw = await readFile(fixturePath, 'utf8');
    const base = JSON.parse(fixtureRaw) as Record<string, unknown>;
    const v2 = {
      ...base,
      id: 'prep_66666666-6666-4666-8666-666666666666',
      schemaVersion: 2,
      creationIdempotency: null,
      operations: (base.operations as Array<Record<string, unknown>>).map((operation) => ({
        ...operation,
        payloadHash: 'b'.repeat(64),
      })),
    };
    const v2Raw = JSON.stringify(v2, null, 2);
    const v2Hash = createHash('sha256').update(Buffer.from(v2Raw, 'utf8')).digest('hex');
    const id = v2.id as string;
    const dir = path.join(root, id);
    await mkdir(path.join(dir, 'cache', 'thumbs'), { recursive: true });
    await mkdir(path.join(dir, 'references'), { recursive: true });
    await mkdir(path.join(dir, 'selected'), { recursive: true });
    await mkdir(path.join(dir, 'searches'), { recursive: true });
    await writeFile(path.join(dir, 'manifest.json'), v2Raw, 'utf8');
    const previousBackup = fixtureRaw;
    await writeFile(path.join(dir, 'manifest.json.bak'), previousBackup, 'utf8');

    const migrated = await store.getPreparation(id);
    expect(migrated.schemaVersion).toBe(5);
    const backupRaw = await readFile(path.join(dir, 'manifest.json.bak'));
    expect(createHash('sha256').update(backupRaw).digest('hex')).toBe(v2Hash);
    expect(JSON.parse(backupRaw.toString('utf8')).schemaVersion).toBe(2);
    const preserved = (await readdir(dir)).filter((name) =>
      name.startsWith('manifest.pre-migration.'),
    );
    expect(preserved).toHaveLength(1);
    expect(await readFile(path.join(dir, preserved[0]), 'utf8')).toBe(previousBackup);
    expect(JSON.parse(previousBackup).schemaVersion).toBe(1);
    const search = migrated.searches[0] as unknown as Record<string, unknown>;
    expect(search.recordOrigin).toBe('legacy_migrated');
    expect(search.interpretationStatus).toBe('incomplete_legacy');
    expect(search.legacy).toEqual({
      schemaVersion: 2,
      similarity: 'exact',
      executionMode: 'visual_only',
    });
    expect(search.textMatch).toBeNull();
    expect(search.visualSimilarity).toBeNull();
    expect(search.combinedStrategy).toBeNull();
    expect(migrated.candidates[0].previewStatus).toBe('cached');
    expect(migrated.candidates[0].origins[0].previewImageUrl).toBeNull();
    expect(migrated.candidates[0].license.verification).toBe('not_verified');
  });

  it('migración falla sin perder main/backup y reintenta conservando SHA original', async () => {
    const fixturePath = path.resolve(
      process.cwd(),
      'src/modules/importador/images/__fixtures__/manifest-v1.json',
    );
    const fixtureRaw = await readFile(fixturePath, 'utf8');
    const base = JSON.parse(fixtureRaw) as Record<string, unknown>;
    const v2 = {
      ...base,
      id: 'prep_77777777-7777-4777-8777-777777777777',
      schemaVersion: 2,
      creationIdempotency: null,
      operations: (base.operations as Array<Record<string, unknown>>).map((operation) => ({
        ...operation,
        payloadHash: 'c'.repeat(64),
      })),
    };
    const originalRaw = JSON.stringify(v2, null, 2);
    const originalHash = createHash('sha256').update(Buffer.from(originalRaw, 'utf8')).digest('hex');
    const id = v2.id as string;
    const dir = path.join(root, id);
    await mkdir(path.join(dir, 'cache', 'thumbs'), { recursive: true });
    await mkdir(path.join(dir, 'references'), { recursive: true });
    await mkdir(path.join(dir, 'selected'), { recursive: true });
    await mkdir(path.join(dir, 'searches'), { recursive: true });
    await writeFile(path.join(dir, 'manifest.json'), originalRaw, 'utf8');

    let failMainWrite = true;
    const failingFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      writeFile: async (filePath, data, options) => {
        const isMainTemp =
          failMainWrite &&
          filePath.includes('manifest.json.') &&
          filePath.endsWith('.tmp') &&
          !filePath.includes('manifest.json.bak.');
        if (isMainTemp) {
          throw Object.assign(new Error('EIO main'), { code: 'EIO' });
        }
        return nodePreparationFileSystem.writeFile(filePath, data, options);
      },
    };
    const failingStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      failingFs,
    );
    await expect(failingStore.getPreparation(id)).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
    expect(await readFile(path.join(dir, 'manifest.json'), 'utf8')).toBe(originalRaw);
    const backupAfterFailure = await readFile(path.join(dir, 'manifest.json.bak'));
    expect(createHash('sha256').update(backupAfterFailure).digest('hex')).toBe(originalHash);
    expect(
      (await readdir(dir)).some((name) => name.endsWith('.tmp')),
    ).toBe(false);

    failMainWrite = false;
    const retriedRaw = await readFile(path.join(dir, 'manifest.json'), 'utf8');
    expect(retriedRaw).toBe(originalRaw);
    const restarted = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
    );
    const migrated = await restarted.getPreparation(id);
    expect(migrated.schemaVersion).toBe(5);
    expect(await readFile(path.join(dir, 'manifest.json.bak'))).toEqual(backupAfterFailure);
    expect(createHash('sha256').update(await readFile(path.join(dir, 'manifest.json.bak'))).digest('hex')).toBe(originalHash);
  });

  it('getOrCreateDraftPreparation es determinista, aislado y valida target', async () => {
    const first = await store.getOrCreateDraftPreparation('imp_uno');
    const second = await store.getOrCreateDraftPreparation('imp_uno');
    const other = await store.getOrCreateDraftPreparation('imp_dos');
    expect(second.id).toBe(first.id);
    expect(second.target).toEqual({ kind: 'draft', draftId: 'imp_uno' });
    expect(first.fichaFingerprint).toBeNull();
    expect(other.id).not.toBe(first.id);
    await store.mutatePreparation(first.id, { expectedRevision: 0 }, (draft) => {
      draft.target = { kind: 'draft', draftId: 'imp_otro' };
      return 'target-change';
    });
    await expect(store.getOrCreateDraftPreparation('imp_uno')).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
  });

  it('getOrCreateDraftPreparation es seguro con dos instancias concurrentes sobre la misma raíz', async () => {
    const secondStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
    );
    const [a, b] = await Promise.all([
      store.getOrCreateDraftPreparation('imp_concurrente'),
      secondStore.getOrCreateDraftPreparation('imp_concurrente'),
    ]);
    expect(a.id).toBe(b.id);
    expect(await readdir(root)).toContain(a.id);
    expect((await readdir(root)).filter((name) => name.startsWith('.creating-'))).toEqual([]);
    const persisted = await store.getPreparation(a.id);
    expect(persisted.target).toEqual({ kind: 'draft', draftId: 'imp_concurrente' });
  });

  it('getOrCreateDraftPreparation no deja temporal ni final parcial si falla', async () => {
    const failingFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      writeFile: async (filePath, data, options) => {
        if (filePath.includes('.creating-') && filePath.includes('manifest.json.')) {
          throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
        }
        return nodePreparationFileSystem.writeFile(filePath, data, options);
      },
    };
    const failingStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      failingFs,
    );
    await expect(failingStore.getOrCreateDraftPreparation('imp_fallo')).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
    expect(await readdir(root)).toEqual([]);
    const created = await store.getOrCreateDraftPreparation('imp_fallo');
    expect(created.target).toEqual({ kind: 'draft', draftId: 'imp_fallo' });
  });

  it('recordExploratorySearchWithCandidates persiste atómicamente, es idempotente y findOperation replaya', async () => {
    const prep = await store.getOrCreateDraftPreparation('imp_busqueda');
    const candidate = candidateInput('r1', 'thumb_1', null);
    const requestHash = createHash('sha256').update('request-1').digest('hex');
    const input = {
      mode: 'text' as const,
      text: 'globo dorado',
      textMatch: 'all_terms' as const,
      referenceId: null,
      visualSimilarity: null,
      combinedStrategy: null,
      target: null,
      provider: 'fixture',
      providers: ['fixture'],
      executionMode: 'text_only' as const,
      fichaFingerprint: null,
      candidates: [candidate],
    };
    const result = await store.recordExploratorySearchWithCandidates(prep.id, input, {
      expectedRevision: 0,
      idempotencyKey: 'search-key-1',
      requestHash,
    });
    expect(result.replayed).toBe(false);
    expect(result.result.search.purpose).toBe('exploratory');
    expect(result.result.search.recordOrigin).toBe('current');
    expect(result.result.search.mode).toBe('text');
    expect(result.result.search.textMatch).toBe('all_terms');
    expect(result.result.search.visualSimilarity).toBeNull();
    expect(result.result.search.combinedStrategy).toBeNull();
    expect(result.result.search.fichaFingerprint).toBeNull();
    expect(result.result.candidates).toHaveLength(1);
    expect(result.result.candidates[0].thumbnail).toBeNull();
    expect(result.result.candidates[0].previewStatus).toBe('not_downloaded');
    expect(result.result.candidates[0].license.verification).toBe('not_verified');
    expect(result.result.candidates[0].origins[0].modality).toBe('text');
    expect(result.manifest.revision).toBe(1);
    const operation = await store.findOperation(prep.id, 'search-key-1');
    expect(operation?.action).toBe('record_exploratory_search');
    expect(operation?.requestHash).toBe(requestHash);
    expect(operation?.payloadHash).toMatch(/^[0-9a-f]{64}$/);

    const replay = await store.recordExploratorySearchWithCandidates(prep.id, input, {
      expectedRevision: 0,
      idempotencyKey: 'search-key-1',
      requestHash,
    });
    expect(replay.replayed).toBe(true);
    expect(replay.manifest.revision).toBe(1);
    expect((await store.getPreparation(prep.id)).searches).toHaveLength(1);
    expect((await store.getPreparation(prep.id)).candidates).toHaveLength(1);

    await expect(
      store.recordExploratorySearchWithCandidates(
        prep.id,
        { ...input, text: 'otro texto' },
        {
          expectedRevision: 1,
          idempotencyKey: 'search-key-1',
          requestHash,
        },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationIdempotencyConflictError);
  });

  it('recordExploratorySearchWithCandidates no deja estado parcial si falla la escritura', async () => {
    const prep = await store.getOrCreateDraftPreparation('imp_fallo_atomico');
    let fail = true;
    const failingFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      writeFile: async (filePath, data, options) => {
        const isMainTemp =
          fail &&
          filePath.includes('manifest.json.') &&
          filePath.endsWith('.tmp') &&
          !filePath.includes('manifest.json.bak.');
        if (isMainTemp) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
        return nodePreparationFileSystem.writeFile(filePath, data, options);
      },
    };
    const failingStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      failingFs,
    );
    const candidate = candidateInput('r1', 'thumb_1', null);
    await expect(
      failingStore.recordExploratorySearchWithCandidates(
        prep.id,
        {
          mode: 'text',
          text: 'globo',
          textMatch: 'all_terms',
          referenceId: null,
          visualSimilarity: null,
          combinedStrategy: null,
          target: null,
          provider: 'fixture',
          providers: ['fixture'],
          executionMode: 'text_only',
          fichaFingerprint: null,
          candidates: [candidate],
        },
        {
          expectedRevision: 0,
          idempotencyKey: 'fail-key',
          requestHash: createHash('sha256').update('fail').digest('hex'),
        },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationStorageError);
    fail = false;
    const unchanged = await store.getPreparation(prep.id);
    expect(unchanged.revision).toBe(0);
    expect(unchanged.searches).toEqual([]);
    expect(unchanged.candidates).toEqual([]);
    expect(unchanged.operations).toEqual([]);
  });

  it('valida origins duplicados y conserva selecciones existentes', async () => {
    const prep = await store.getOrCreateDraftPreparation('imp_origins');
    const candidate = candidateInput('r1', 'thumb_1', null);
    await expect(
      store.recordExploratorySearchWithCandidates(
        prep.id,
        {
          mode: 'text',
          text: 'globo',
          textMatch: 'all_terms',
          referenceId: null,
          visualSimilarity: null,
          combinedStrategy: null,
          target: null,
          provider: 'fixture',
          providers: ['fixture'],
          executionMode: 'text_only',
          fichaFingerprint: null,
          candidates: [
            {
              ...candidate,
              origins: [candidate.origins[0], { ...candidate.origins[0] }],
            },
          ],
        },
        {
          expectedRevision: 0,
          idempotencyKey: 'dup-origin',
          requestHash: createHash('sha256').update('dup-origin').digest('hex'),
        },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationValidationError);
    expect((await store.getPreparation(prep.id)).revision).toBe(0);

    // Existing defensive selection stays intact through exploratory mutations.
    const selectionPrep = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_existing_selection' },
      fichaFingerprint: fingerprint('ficha-1'),
    });
    const definitive = await store.recordSearch(
      selectionPrep.id,
      searchInput('definitive'),
      { expectedRevision: 0 },
    );
    const candidates = await store.recordCandidates(
      selectionPrep.id,
      definitive.result.id,
      [candidate],
      { expectedRevision: 1 },
    );
    const selection = await store.createSelectionWithApproval(
      selectionPrep.id,
      {
        candidateId: candidates.result.addedIds[0],
        target: { kind: 'gallery', variantId: null },
        order: 1,
        isPrimary: true,
      },
      { expectedRevision: 2 },
      async () => approvedContext(),
    );
    const before = await store.getPreparation(selectionPrep.id);
    await store.recordExploratorySearchWithCandidates(
      selectionPrep.id,
      {
        mode: 'text',
        text: 'globo',
        textMatch: 'all_terms',
        referenceId: null,
        visualSimilarity: null,
        combinedStrategy: null,
        target: null,
        provider: 'fixture',
        providers: ['fixture'],
        executionMode: 'text_only',
        fichaFingerprint: null,
        candidates: [candidateInput('r-exp', 'thumb_exp', null)],
      },
      {
        expectedRevision: before.revision,
        idempotencyKey: 'exploratory-next-to-selection',
        requestHash: createHash('sha256').update('exploratory-next-to-selection').digest('hex'),
      },
    );
    const after = await store.getPreparation(selectionPrep.id);
    expect(after.selections).toEqual(before.selections);
    expect(after.selections[0]).toEqual(selection.result);
  });


  it('migración tolera fallo de rename y fsync sin perder main/backup originales y reintenta', async () => {
    const fixturePath = path.resolve(
      process.cwd(),
      'src/modules/importador/images/__fixtures__/manifest-v1.json',
    );
    const base = JSON.parse(await readFile(fixturePath, 'utf8')) as Record<string, unknown>;
    const makeV2 = (id: string, raw: boolean) => {
      const v2 = {
        ...base,
        id,
        schemaVersion: 2,
        creationIdempotency: null,
        operations: (base.operations as Array<Record<string, unknown>>).map((operation) => ({
          ...operation,
          payloadHash: 'd'.repeat(64),
        })),
      };
      return raw ? JSON.stringify(v2, null, 2) : v2;
    };
    const seed = async (id: string): Promise<{ dir: string; raw: string; hash: string }> => {
      const raw = makeV2(id, true) as string;
      const dir = path.join(root, id);
      await mkdir(path.join(dir, 'cache', 'thumbs'), { recursive: true });
      await mkdir(path.join(dir, 'references'), { recursive: true });
      await mkdir(path.join(dir, 'selected'), { recursive: true });
      await mkdir(path.join(dir, 'searches'), { recursive: true });
      await writeFile(path.join(dir, 'manifest.json'), raw, 'utf8');
      return {
        dir,
        raw,
        hash: createHash('sha256').update(Buffer.from(raw, 'utf8')).digest('hex'),
      };
    };

    const renameId = 'prep_88888888-8888-4888-8888-888888888888';
    const renameSeed = await seed(renameId);
    let failRename = true;
    const renameFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      rename: async (oldPath, newPath) => {
        if (failRename && newPath === path.join(renameSeed.dir, 'manifest.json')) {
          throw Object.assign(new Error('EIO rename'), { code: 'EIO' });
        }
        return nodePreparationFileSystem.rename(oldPath, newPath);
      },
    };
    const renameStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      renameFs,
    );
    await expect(renameStore.getPreparation(renameId)).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
    expect(await readFile(path.join(renameSeed.dir, 'manifest.json'), 'utf8')).toBe(
      renameSeed.raw,
    );
    expect(createHash('sha256').update(await readFile(path.join(renameSeed.dir, 'manifest.json.bak'))).digest('hex')).toBe(renameSeed.hash);
    failRename = false;
    const renameRetry = await renameStore.getPreparation(renameId);
    expect(renameRetry.schemaVersion).toBe(5);
    expect(createHash('sha256').update(await readFile(path.join(renameSeed.dir, 'manifest.json.bak'))).digest('hex')).toBe(renameSeed.hash);

    const fsyncId = 'prep_99999999-9999-4999-8999-999999999999';
    const fsyncSeed = await seed(fsyncId);
    const fsyncFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      syncDirectory: async () => {
        throw Object.assign(new Error('EIO fsync'), { code: 'EIO' });
      },
    };
    const fsyncStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      fsyncFs,
    );
    await expect(fsyncStore.getPreparation(fsyncId)).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
    expect(await readFile(path.join(fsyncSeed.dir, 'manifest.json'), 'utf8')).toBe(
      fsyncSeed.raw,
    );
    expect(createHash('sha256').update(await readFile(path.join(fsyncSeed.dir, 'manifest.json.bak'))).digest('hex')).toBe(fsyncSeed.hash);
    const retry = await store.getPreparation(fsyncId);
    expect(retry.schemaVersion).toBe(5);
    expect(createHash('sha256').update(await readFile(path.join(fsyncSeed.dir, 'manifest.json.bak'))).digest('hex')).toBe(fsyncSeed.hash);
  });

  it('valida current estricto, legacy explícito, visual/combined futuros y orígenes ordenados', async () => {
    const created = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_validation' },
      fichaFingerprint: null,
    });
    const search = await store.recordSearch(
      created.id,
      {
        purpose: 'exploratory',
        mode: 'text',
        textMatch: 'all_terms',
        text: 'globo',
        provider: 'fixture',
        executionMode: 'text_only',
        fichaFingerprint: null,
      },
      { expectedRevision: 0 },
    );
    await store.recordCandidates(
      created.id,
      search.result.id,
      [candidateInput('r1', 'thumb_1', null)],
      { expectedRevision: 1 },
    );
    const valid = await store.getPreparation(created.id);
    expect(parseImagePreparationManifest(JSON.stringify(valid), created.id).ok).toBe(true);

    const incomplete = JSON.parse(JSON.stringify(valid)) as ImagePreparationManifest;
    (incomplete.searches[0] as unknown as Record<string, unknown>).textMatch = null;
    expect(parseImagePreparationManifest(JSON.stringify(incomplete), created.id).ok).toBe(false);

    const legacyMixed = JSON.parse(JSON.stringify(valid)) as ImagePreparationManifest;
    Object.assign(legacyMixed.searches[0], {
      recordOrigin: 'legacy_migrated',
      interpretationStatus: 'incomplete_legacy',
      legacy: { schemaVersion: 2, similarity: 'exact', executionMode: 'text_only' },
    });
    expect(parseImagePreparationManifest(JSON.stringify(legacyMixed), created.id).ok).toBe(false);

    const legacyNoBlock = JSON.parse(JSON.stringify(valid)) as ImagePreparationManifest;
    Object.assign(legacyNoBlock.searches[0], {
      recordOrigin: 'legacy_migrated',
      interpretationStatus: 'incomplete_legacy',
      textMatch: null,
      executionMode: null,
    });
    expect(parseImagePreparationManifest(JSON.stringify(legacyNoBlock), created.id).ok).toBe(false);

    const reference = {
      id: 'ref_1',
      fileId: 'file_ref',
      originalName: 'ref.jpg',
      mime: 'image/jpeg',
      size: 10,
      sha256: null,
      sourceAttachmentId: null,
      createdAt: new Date().toISOString(),
    };
    const visual = JSON.parse(JSON.stringify(valid)) as ImagePreparationManifest;
    visual.references = [reference];
    Object.assign(visual.searches[0], {
      mode: 'visual',
      text: null,
      textMatch: null,
      visualSimilarity: 'exact',
      referenceId: 'ref_1',
      executionMode: 'visual_only',
    });
    (visual.candidates[0].origins[0] as unknown as Record<string, unknown>).modality = 'visual';
    expect(parseImagePreparationManifest(JSON.stringify(visual), created.id).ok).toBe(true);

    for (const [strategy, executionMode] of [
      ['native', 'combined_native'],
      ['fused', 'combined_fused'],
    ] as const) {
      const combined = JSON.parse(JSON.stringify(valid)) as ImagePreparationManifest;
      combined.references = [reference];
      Object.assign(combined.searches[0], {
        mode: 'combined',
        text: 'globo',
        textMatch: 'all_terms',
        visualSimilarity: 'broad',
        referenceId: 'ref_1',
        combinedStrategy: strategy,
        executionMode,
        provider: 'fixture',
        providers: ['fixture'],
      });
      expect(parseImagePreparationManifest(JSON.stringify(combined), created.id).ok).toBe(true);
    }

    const badThumb = JSON.parse(JSON.stringify(valid)) as ImagePreparationManifest;
    badThumb.candidates[0].previewStatus = 'cached';
    expect(parseImagePreparationManifest(JSON.stringify(badThumb), created.id).ok).toBe(false);

    const badPrimary = JSON.parse(JSON.stringify(valid)) as ImagePreparationManifest;
    badPrimary.candidates[0].external.providerResultId = 'other';
    expect(parseImagePreparationManifest(JSON.stringify(badPrimary), created.id).ok).toBe(false);
  });

  it('persiste múltiples orígenes ordenados sin perder procedencia y rechaza primario incoherente', async () => {
    const prep = await store.getOrCreateDraftPreparation('imp_multi_origin');
    const base = candidateInput('r1', 'thumb_1', null);
    const visualOrigin = {
      ...base.origins[0],
      modality: 'visual' as const,
      match: { ...base.match, labels: ['visual'] },
    };
    const candidate = {
      ...base,
      origins: [visualOrigin, base.origins[0]],
    };
    const result = await store.recordExploratorySearchWithCandidates(
      prep.id,
      {
        mode: 'text',
        text: 'globo',
        textMatch: 'all_terms',
        referenceId: null,
        visualSimilarity: null,
        combinedStrategy: null,
        target: null,
        provider: 'fixture',
        providers: ['fixture'],
        executionMode: 'text_only',
        fichaFingerprint: null,
        candidates: [candidate],
      },
      {
        expectedRevision: 0,
        idempotencyKey: 'multi-origin-key',
        requestHash: createHash('sha256').update('multi-origin').digest('hex'),
      },
    );
    expect(result.result.candidates[0].origins.map((o) => o.modality)).toEqual([
      'text',
      'visual',
    ]);
    expect(result.result.candidates[0].origins).toHaveLength(2);

    await expect(
      store.recordExploratorySearchWithCandidates(
        prep.id,
        {
          mode: 'text',
          text: 'globo',
          textMatch: 'all_terms',
          referenceId: null,
          visualSimilarity: null,
          combinedStrategy: null,
          target: null,
          provider: 'fixture',
          providers: ['fixture'],
          executionMode: 'text_only',
          fichaFingerprint: null,
          candidates: [
            {
              ...base,
              external: { ...base.external, providerResultId: 'other' },
              origins: [base.origins[0]],
            },
          ],
        },
        {
          expectedRevision: result.manifest.revision,
          idempotencyKey: 'bad-primary',
          requestHash: createHash('sha256').update('bad-primary').digest('hex'),
        },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationValidationError);
  });


  function draftPreparationId(draftId: string): string {
    const hex = createHash('sha256').update(`draft-preparation:${draftId}`).digest('hex');
    return `prep_${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(12, 15)}-8${hex.slice(15, 18)}-${hex.slice(18, 30)}`;
  }

  async function seedDiscardScenario(draftId = 'imp_discard') {
    const prep = await store.getOrCreateDraftPreparation(draftId);
    const search = await store.recordSearch(
      prep.id,
      searchInput('exploratory'),
      { expectedRevision: prep.revision, idempotencyKey: `${draftId}-search` },
    );
    const candidates = await store.recordCandidates(
      prep.id,
      search.result.id,
      [candidateInput('r1', 'thumb_1', null), candidateInput('r2', 'thumb_2', null)],
      { expectedRevision: search.manifest.revision, idempotencyKey: `${draftId}-candidates` },
    );
    return {
      draftId,
      preparationId: prep.id,
      searchId: search.result.id,
      candidateId: candidates.result.addedIds[0],
      otherCandidateId: candidates.result.addedIds[1],
      revision: candidates.manifest.revision,
    };
  }

  it('lectura por draftId devuelve null sin crear raíz, directorios ni manifiesto', async () => {
    const newRoot = await mkdtemp(path.join(os.tmpdir(), 'importador-readonly-empty-'));
    try {
      const readonlyStore = new ImagePreparationStore(
        new ConfigService({ IMPORTADOR_IMAGES_DIR: newRoot }),
      );
      const result = await readonlyStore.readDraftPreparation('imp_sin_preparacion');
      expect(result).toBeNull();
      await expect(stat(path.join(newRoot, draftPreparationId('imp_sin_preparacion')))).rejects.toMatchObject({
        code: 'ENOENT',
      });
      expect(await readdir(newRoot)).toEqual([]);
    } finally {
      await rm(newRoot, { recursive: true, force: true });
    }
  });

  it('lectura por draftId devuelve manifiesto aislado sin cambiar revisión, operaciones ni archivos', async () => {
    const prep = await store.getOrCreateDraftPreparation('imp_read');
    await store.recordSearch(
      prep.id,
      searchInput('exploratory'),
      { expectedRevision: 0, idempotencyKey: 'read-search' },
    );
    const beforeTree = await snapshotTree(root);
    const manifest = await store.readDraftPreparation('imp_read');
    expect(manifest?.id).toBe(prep.id);
    expect(manifest?.schemaVersion).toBe(5);
    expect(manifest?.revision).toBe(1);
    expect(manifest?.operations).toHaveLength(1);
    if (manifest) {
      manifest.revision = 999;
      manifest.searches.length = 0;
    }
    const second = await store.readDraftPreparation('imp_read');
    expect(second?.revision).toBe(1);
    expect(second?.searches).toHaveLength(1);
    expect(await snapshotTree(root)).toEqual(beforeTree);
  });

  it('lectura de manifiesto legacy v1 válido migra solo en memoria sin escribir ni crear backup', async () => {
    const fixturePath = path.resolve(
      process.cwd(),
      'src/modules/importador/images/__fixtures__/manifest-v1.json',
    );
    const fixtureRaw = await readFile(fixturePath, 'utf8');
    const fixture = JSON.parse(fixtureRaw) as Record<string, unknown>;
    const draftId = 'imp_legacy';
    const id = draftPreparationId(draftId);
    const legacyRaw = JSON.stringify(
      { ...fixture, id, target: { kind: 'draft', draftId } },
      null,
      2,
    );
    const dir = path.join(root, id);
    await mkdir(path.join(dir, 'cache', 'thumbs'), { recursive: true });
    await mkdir(path.join(dir, 'references'), { recursive: true });
    await mkdir(path.join(dir, 'selected'), { recursive: true });
    await mkdir(path.join(dir, 'searches'), { recursive: true });
    await writeFile(path.join(dir, 'manifest.json'), legacyRaw, 'utf8');
    const beforeRaw = await readFile(path.join(dir, 'manifest.json'));
    const beforeHash = createHash('sha256').update(beforeRaw).digest('hex');

    const manifest = await store.readDraftPreparation(draftId);
    expect(manifest?.schemaVersion).toBe(5);
    expect(manifest?.searches[0].recordOrigin).toBe('legacy_migrated');
    expect(manifest?.searches[0].repeatedFromSearchId).toBeNull();
    expect(await readFile(path.join(dir, 'manifest.json'))).toEqual(beforeRaw);
    expect(
      (await existingFiles(dir)).some((name) => name.startsWith('manifest.json.bak')),
    ).toBe(false);
    expect(
      createHash('sha256')
        .update(await readFile(path.join(dir, 'manifest.json')))
        .digest('hex'),
    ).toBe(beforeHash);
  });

  it('lectura de manifiesto v3 válido migra en memoria a v4 sin persistir ni escribir operaciones', async () => {
    const prep = await store.getOrCreateDraftPreparation('imp_read_v3');
    await store.recordSearch(
      prep.id,
      searchInput('exploratory'),
      { expectedRevision: 0, idempotencyKey: 'v3-read-search' },
    );
    const v4 = await store.getPreparation(prep.id);
    const dir = path.join(root, prep.id);
    await rm(path.join(dir, 'manifest.json.bak'), { force: true });
    const v3Raw = JSON.stringify(
      {
        ...v4,
        schemaVersion: 3,
        searches: v4.searches.map((search) => {
          const copy = { ...search } as Record<string, unknown>;
          delete copy.repeatedFromSearchId;
          return copy;
        }),
      },
      null,
      2,
    );
    await writeFile(path.join(dir, 'manifest.json'), v3Raw, 'utf8');
    const beforeTree = await snapshotTree(root);
    const manifest = await store.readDraftPreparation('imp_read_v3');
    expect(manifest?.schemaVersion).toBe(5);
    expect(manifest?.searches).toHaveLength(1);
    expect(manifest?.searches[0].repeatedFromSearchId).toBeNull();
    expect(await snapshotTree(root)).toEqual(beforeTree);
  });

  it('lectura corrupta devuelve error controlado sin reparar, cuarentenar ni escribir', async () => {
    const prep = await store.getOrCreateDraftPreparation('imp_read_corrupt');
    await store.recordSearch(
      prep.id,
      searchInput('exploratory'),
      { expectedRevision: 0, idempotencyKey: 'corrupt-read-search' },
    );
    const manifest = await store.getPreparation(prep.id);
    const dir = path.join(root, prep.id);
    await writeFile(path.join(dir, 'manifest.json'), '{ corrupto', 'utf8');
    await writeFile(
      path.join(dir, 'manifest.json.bak'),
      JSON.stringify(manifest, null, 2),
      'utf8',
    );
    const beforeTree = await snapshotTree(root);
    await expect(store.readDraftPreparation('imp_read_corrupt')).rejects.toBeInstanceOf(
      ImagePreparationCorruptionError,
    );
    expect(await snapshotTree(root)).toEqual(beforeTree);
    expect(
      (await existingFiles(dir)).some((name) => name.startsWith('manifest.corrupt.')),
    ).toBe(false);
  });

  it('migra v3 -> v4 a v4 conservando bytes originales en backup y repeatedFromSearchId null', async () => {
    const prep = await store.createPreparation({
      target: { kind: 'draft', draftId: 'imp_v3_migration' },
      fichaFingerprint: null,
    });
    const search = await store.recordSearch(
      prep.id,
      { ...searchInput('exploratory'), fichaFingerprint: null },
      { expectedRevision: 0, idempotencyKey: 'v3-migration-search' },
    );
    const current = await store.getPreparation(prep.id);
    const dir = path.join(root, prep.id);
    await rm(path.join(dir, 'manifest.json.bak'), { force: true });
    const v3Raw = JSON.stringify(
      {
        ...current,
        schemaVersion: 3,
        searches: [
          {
            ...current.searches[0],
            repeatedFromSearchId: undefined,
          },
        ],
      },
      null,
      2,
    );
    // JSON.stringify elimina la propiedad undefined del search: queda un v3 real sin el campo.
    expect(
      (JSON.parse(v3Raw) as { searches: Array<Record<string, unknown>> }).searches[0],
    ).not.toHaveProperty('repeatedFromSearchId');
    const rawHash = createHash('sha256').update(Buffer.from(v3Raw, 'utf8')).digest('hex');
    await writeFile(path.join(dir, 'manifest.json'), v3Raw, 'utf8');

    const migrated = await store.getPreparation(prep.id);
    expect(migrated.schemaVersion).toBe(5);
    expect(migrated.searches[0].id).toBe(search.result.id);
    expect(migrated.searches[0].repeatedFromSearchId).toBeNull();
    const backupRaw = await readFile(path.join(dir, 'manifest.json.bak'));
    expect(createHash('sha256').update(backupRaw).digest('hex')).toBe(rawHash);
    expect(JSON.parse(backupRaw.toString('utf8')).schemaVersion).toBe(3);
    expect(migrated.searches[0].recordOrigin).toBe('current');
  });

  it('v1/v2 -> v4 conservan bytes originales y repeatedFromSearchId null', async () => {
    const fixturePath = path.resolve(
      process.cwd(),
      'src/modules/importador/images/__fixtures__/manifest-v1.json',
    );
    const fixtureRaw = await readFile(fixturePath, 'utf8');
    const fixture = JSON.parse(fixtureRaw) as Record<string, unknown>;
    const id = 'prep_abababab-abab-4bab-8bab-abababababab';
    const dir = await createLegacyPreparationDir({ ...fixture, id }, id);
    const raw = await readFile(path.join(dir, 'manifest.json'));
    const hash = createHash('sha256').update(raw).digest('hex');
    const migrated = await store.getPreparation(id);
    expect(migrated.schemaVersion).toBe(5);
    expect(migrated.searches[0].repeatedFromSearchId).toBeNull();
    expect(
      createHash('sha256')
        .update(await readFile(path.join(dir, 'manifest.json.bak')))
        .digest('hex'),
    ).toBe(hash);
  });

  it('v4 valida repeatedFromSearchId: origen existente, exploratorio y sin autorreferencia', async () => {
    const prep = await store.getOrCreateDraftPreparation('imp_relation_validation');
    const first = await store.recordSearch(
      prep.id,
      searchInput('exploratory'),
      { expectedRevision: 0, idempotencyKey: 'relation-first' },
    );
    const second = await store.recordSearch(
      prep.id,
      searchInput('exploratory'),
      { expectedRevision: first.manifest.revision, idempotencyKey: 'relation-second' },
    );
    const definitive = await store.recordSearch(
      prep.id,
      searchInput('definitive'),
      { expectedRevision: second.manifest.revision, idempotencyKey: 'relation-definitive' },
    );
    const manifest = await store.getPreparation(prep.id);
    const valid = JSON.parse(JSON.stringify(manifest)) as ImagePreparationManifest;
    valid.searches[1].repeatedFromSearchId = valid.searches[0].id;
    expect(parseImagePreparationManifest(JSON.stringify(valid), prep.id).ok).toBe(true);

    const self = JSON.parse(JSON.stringify(manifest)) as ImagePreparationManifest;
    self.searches[1].repeatedFromSearchId = self.searches[1].id;
    expect(parseImagePreparationManifest(JSON.stringify(self), prep.id).ok).toBe(false);

    const missing = JSON.parse(JSON.stringify(manifest)) as ImagePreparationManifest;
    missing.searches[1].repeatedFromSearchId = 'search_no_existe';
    expect(parseImagePreparationManifest(JSON.stringify(missing), prep.id).ok).toBe(false);

    const definitiveOrigin = JSON.parse(JSON.stringify(manifest)) as ImagePreparationManifest;
    definitiveOrigin.searches[1].repeatedFromSearchId = definitive.result.id;
    expect(parseImagePreparationManifest(JSON.stringify(definitiveOrigin), prep.id).ok).toBe(false);

    const invalidType = JSON.parse(JSON.stringify(manifest)) as unknown as {
      searches: Array<Record<string, unknown>>;
      schemaVersion: number;
    };
    invalidType.searches[1].repeatedFromSearchId = 12;
    expect(parseImagePreparationManifest(JSON.stringify(invalidType), prep.id).ok).toBe(false);

    await expect(
      store.recordSearch(
        prep.id,
        {
          ...searchInput('exploratory'),
          repeatedFromSearchId: 'search_no_existe',
        },
        { expectedRevision: manifest.revision, idempotencyKey: 'relation-invalid-store' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationValidationError);
    await expect(
      store.recordSearch(
        prep.id,
        {
          ...searchInput('exploratory'),
          repeatedFromSearchId: definitive.result.id,
        },
        { expectedRevision: manifest.revision, idempotencyKey: 'relation-definitive-store' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationValidationError);
  });

  it('discardExploratoryCandidate descarta preservando búsqueda, otros candidatos y metadatos', async () => {
    const seed = await seedDiscardScenario();
    const before = await store.getPreparation(seed.preparationId);
    const originalCandidate = before.candidates.find((c) => c.id === seed.candidateId)!;
    const otherCandidate = before.candidates.find((c) => c.id === seed.otherCandidateId)!;
    const originalSearch = before.searches.find((s) => s.id === seed.searchId)!;
    const result = await store.discardExploratoryCandidate(
      seed.draftId,
      seed.searchId,
      seed.candidateId,
      { expectedRevision: seed.revision, idempotencyKey: 'discard-ok' },
    );
    expect(result.replayed).toBe(false);
    expect(result.result.status).toBe('discarded');
    expect(result.result.discardedAt).not.toBeNull();
    const after = await store.getPreparation(seed.preparationId);
    expect(after.revision).toBe(seed.revision + 1);
    expect(after.searches).toEqual(before.searches);
    expect(after.selections).toEqual(before.selections);
    expect(after.references).toEqual(before.references);
    expect(after.searches.find((s) => s.id === seed.searchId)).toEqual(originalSearch);
    const afterCandidate = after.candidates.find((c) => c.id === seed.candidateId)!;
    expect({ ...afterCandidate, status: originalCandidate.status, discardedAt: originalCandidate.discardedAt }).toEqual(
      originalCandidate,
    );
    expect(after.candidates.find((c) => c.id === seed.otherCandidateId)).toEqual(otherCandidate);
    const operation = after.operations[after.operations.length - 1];
    expect(operation.action).toBe('discard_exploratory_candidate');
  });

  it('discardExploratoryCandidate ordena idempotencia antes de revisión y rechaza conflictos', async () => {
    const seed = await seedDiscardScenario('imp_discard_idem');
    const first = await store.discardExploratoryCandidate(
      seed.draftId,
      seed.searchId,
      seed.candidateId,
      { expectedRevision: seed.revision, idempotencyKey: 'discard-idem' },
    );
    expect(first.replayed).toBe(false);
    const currentRevision = first.manifest.revision;
    const operationsBefore = first.manifest.operations.length;

    const replay = await store.discardExploratoryCandidate(
      seed.draftId,
      seed.searchId,
      seed.candidateId,
      { expectedRevision: seed.revision, idempotencyKey: 'discard-idem' },
    );
    expect(replay.replayed).toBe(true);
    expect(replay.manifest.revision).toBe(currentRevision);
    expect(replay.manifest.operations).toHaveLength(operationsBefore);
    expect(replay.result.discardedAt).toBe(first.result.discardedAt);

    await expect(
      store.discardExploratoryCandidate(
        seed.draftId,
        seed.searchId,
        seed.otherCandidateId,
        { expectedRevision: currentRevision, idempotencyKey: 'discard-idem' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationIdempotencyConflictError);

    await expect(
      store.discardExploratoryCandidate(
        seed.draftId,
        seed.searchId,
        seed.candidateId,
        { expectedRevision: currentRevision, idempotencyKey: 'discard-new-key' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationCandidateAlreadyDiscardedError);

    await expect(
      store.discardExploratoryCandidate(
        seed.draftId,
        seed.searchId,
        seed.otherCandidateId,
        { expectedRevision: currentRevision - 1, idempotencyKey: 'discard-stale' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationRevisionConflictError);

    const after = await store.getPreparation(seed.preparationId);
    expect(after.revision).toBe(currentRevision);
    expect(after.operations).toHaveLength(operationsBefore);
  });

  it('discardExploratoryCandidate rechaza búsqueda definitiva, candidato ajeno e inexistente sin mutar', async () => {
    const seed = await seedDiscardScenario('imp_discard_scope');
    const definitive = await store.recordSearch(
      seed.preparationId,
      searchInput('definitive'),
      { expectedRevision: seed.revision, idempotencyKey: 'scope-definitive' },
    );
    const before = await store.getPreparation(seed.preparationId);
    await expect(
      store.discardExploratoryCandidate(
        seed.draftId,
        definitive.result.id,
        seed.candidateId,
        { expectedRevision: definitive.manifest.revision, idempotencyKey: 'discard-definitive' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationSearchNotFoundError);
    await expect(
      store.discardExploratoryCandidate(
        seed.draftId,
        seed.searchId,
        'cand_no_existe',
        { expectedRevision: definitive.manifest.revision, idempotencyKey: 'discard-missing-candidate' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationCandidateNotFoundError);
    await expect(
      store.discardExploratoryCandidate(
        'imp_otro',
        seed.searchId,
        seed.candidateId,
        { expectedRevision: 0, idempotencyKey: 'discard-other-draft' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationNotFoundError);
    const after = await store.getPreparation(seed.preparationId);
    expect(after).toEqual(before);
  });

  it('discardExploratoryCandidate falla de escritura sin estado parcial', async () => {
    const seed = await seedDiscardScenario('imp_discard_fail');
    const manifestPath = path.join(root, seed.preparationId, 'manifest.json');
    const before = await readFile(manifestPath, 'utf8');
    let failWrite = true;
    const faultyFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      writeFile: async (filePath, data, options) => {
        if (failWrite && filePath.includes(seed.preparationId) && filePath.endsWith('.tmp')) {
          failWrite = false;
          throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
        }
        return nodePreparationFileSystem.writeFile(filePath, data, options);
      },
    };
    const faultyStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      faultyFs,
    );
    await expect(
      faultyStore.discardExploratoryCandidate(
        seed.draftId,
        seed.searchId,
        seed.candidateId,
        { expectedRevision: seed.revision, idempotencyKey: 'discard-fail' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationStorageError);
    expect(await readFile(manifestPath, 'utf8')).toBe(before);
    const persisted = await store.getPreparation(seed.preparationId);
    expect(persisted.revision).toBe(seed.revision);
    expect(persisted.candidates.find((c) => c.id === seed.candidateId)?.status).toBe('available');
  });

  it('descartes concurrentes: misma clave comparte replay y claves distintas no se pierden silenciosamente', async () => {
    const same = await seedDiscardScenario('imp_discard_concurrent_same');
    const results = await Promise.all([
      store.discardExploratoryCandidate(same.draftId, same.searchId, same.candidateId, {
        expectedRevision: same.revision,
        idempotencyKey: 'concurrent-same',
      }),
      store.discardExploratoryCandidate(same.draftId, same.searchId, same.candidateId, {
        expectedRevision: same.revision,
        idempotencyKey: 'concurrent-same',
      }),
    ]);
    expect([results[0].replayed, results[1].replayed].sort()).toEqual([false, true]);
    const sameAfter = await store.getPreparation(same.preparationId);
    expect(sameAfter.revision).toBe(same.revision + 1);

    const different = await seedDiscardScenario('imp_discard_concurrent_diff');
    const outcomes = await Promise.allSettled([
      store.discardExploratoryCandidate(different.draftId, different.searchId, different.candidateId, {
        expectedRevision: different.revision,
        idempotencyKey: 'concurrent-a',
      }),
      store.discardExploratoryCandidate(different.draftId, different.searchId, different.otherCandidateId, {
        expectedRevision: different.revision,
        idempotencyKey: 'concurrent-b',
      }),
    ]);
    expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = outcomes.find((r) => r.status === 'rejected');
    expect(rejected?.status).toBe('rejected');
    if (rejected?.status === 'rejected') {
      expect(rejected.reason).toBeInstanceOf(ImagePreparationRevisionConflictError);
    }
    const diffAfter = await store.getPreparation(different.preparationId);
    expect(diffAfter.revision).toBe(different.revision + 1);
  });

});
