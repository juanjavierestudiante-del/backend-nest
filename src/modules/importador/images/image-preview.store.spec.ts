import { ConfigService } from '@nestjs/config';
import { lstat, mkdtemp, readFile, rm, stat, symlink, unlink, utimes, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import type { AddImageCandidateInput } from './image-preparation.types.js';
import {
  ImagePreparationCandidateAlreadyDiscardedError,
  ImagePreparationCandidateNotFoundError,
  ImagePreparationIdempotencyConflictError,
  ImagePreparationNotFoundError,
  ImagePreparationSearchNotFoundError,
  ImagePreparationStorageError,
} from './image-preparation.errors.js';
import { nodePreparationFileSystem, type PreparationFileSystem } from './image-preparation.fs.js';
import { ImagePreparationStore } from './image-preparation.store.js';
import { ImagePreviewProcessor } from './image-preview.processor.js';
import { MAX_PREVIEW_OUTPUT_BYTES } from './image-preview.limits.js';

function candidateInput(providerResultId: string): AddImageCandidateInput {
  return {
    provider: 'fixture',
    external: {
      provider: 'fixture',
      providerResultId,
      sourcePageUrl: `https://fixture.invalid/products/${providerResultId}`,
      originalImageUrl: `https://fixture.invalid/images/${providerResultId}.jpg`,
    },
    title: 'Candidato',
    author: 'Fixture',
    thumbnail: null,
    previewStatus: 'not_downloaded',
    match: { quality: 'exact', score: 0.9, labels: [] },
    license: {
      status: 'unknown',
      name: null,
      url: null,
      attribution: null,
      verification: 'not_verified',
    },
    origins: [
      {
        provider: 'fixture',
        providerResultId,
        sourcePageUrl: `https://fixture.invalid/products/${providerResultId}`,
        originalImageUrl: `https://fixture.invalid/images/${providerResultId}.jpg`,
        previewImageUrl: null,
        modality: 'text',
        match: { quality: 'exact', score: 0.9, labels: [] },
        license: {
          status: 'unknown',
          name: null,
          url: null,
          attribution: null,
          verification: 'not_verified',
        },
      },
    ],
  };
}

describe('ImagePreparationStore — miniaturas B.3', () => {
  let root: string;
  let store: ImagePreparationStore;
  let processor: ImagePreviewProcessor;
  let thumbnailBytes: Buffer;
  let thumbnailSha: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'importador-preview-store-'));
    store = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
    );
    processor = new ImagePreviewProcessor();
    const source = await sharp({
      create: {
        width: 48,
        height: 32,
        channels: 3,
        background: { r: 20, g: 120, b: 220 },
      },
    })
      .png()
      .toBuffer();
    const generated = await processor.generateThumbnail(source);
    thumbnailBytes = generated.bytes;
    thumbnailSha = generated.sha256;
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  interface SeedData {
    draftId: string;
    preparationId: string;
    searchId: string;
    candidateId: string;
    otherCandidateId: string;
    revision: number;
  }

  async function seed(draftId = 'imp_preview_store'): Promise<SeedData> {
    const prep = await store.getOrCreateDraftPreparation(draftId);
    const search = await store.recordSearch(
      prep.id,
      {
        purpose: 'exploratory',
        mode: 'text',
        textMatch: 'all_terms',
        text: 'globo',
        provider: 'fixture',
        executionMode: 'text_only',
        fichaFingerprint: null,
      },
      { expectedRevision: prep.revision, idempotencyKey: `${draftId}-search` },
    );
    const candidates = await store.recordCandidates(
      prep.id,
      search.result.id,
      [candidateInput('r1'), candidateInput('r2')],
      {
        expectedRevision: search.manifest.revision,
        idempotencyKey: `${draftId}-candidates`,
      },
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

  async function cache(
    seedData: SeedData,
    options: {
      key?: string;
      expectedRevision?: number;
      candidateId?: string;
      searchId?: string;
      bytes?: Buffer;
    } = {},
  ) {
    return store.cacheCandidateThumbnail(
      seedData.draftId,
      options.searchId ?? seedData.searchId,
      options.candidateId ?? seedData.candidateId,
      {
        bytes: options.bytes ?? thumbnailBytes,
        mime: 'image/webp',
        width: 48,
        height: 32,
      },
      {
        expectedRevision: options.expectedRevision ?? seedData.revision,
        idempotencyKey: options.key ?? 'preview-key-1',
      },
    );
  }

  it('almacena la miniatura atómicamente, con permisos 0600, hash íntegro y sin mutar búsqueda ni otros candidatos', async () => {
    const seedData = await seed();
    const before = await store.getPreparation(seedData.preparationId);
    const result = await cache(seedData);
    expect(result.replayed).toBe(false);
    expect(result.result).toMatchObject({
      searchId: seedData.searchId,
      candidateId: seedData.candidateId,
      previewStatus: 'cached',
      width: 48,
      height: 32,
      cachedExisting: false,
    });
    const expectedFileId = `thumb_${thumbnailSha}`;
    expect(result.result.thumbnail).toEqual({
      fileId: expectedFileId,
      mime: 'image/webp',
      size: thumbnailBytes.length,
      sha256: thumbnailSha,
    });
    const filePath = path.join(
      root,
      seedData.preparationId,
      'cache',
      'thumbs',
      `${expectedFileId}.webp`,
    );
    expect(await readFile(filePath)).toEqual(thumbnailBytes);
    expect((await stat(filePath)).mode & 0o777).toBe(0o600);
    const after = await store.getPreparation(seedData.preparationId);
    expect(after.revision).toBe(seedData.revision + 1);
    expect(after.searches).toEqual(before.searches);
    expect(after.selections).toEqual([]);
    expect(after.candidates.find((c) => c.id === seedData.candidateId)).toMatchObject({
      previewStatus: 'cached',
      thumbnail: result.result.thumbnail,
      status: 'available',
    });
    expect(after.candidates.find((c) => c.id === seedData.otherCandidateId)).toMatchObject({
      previewStatus: 'not_downloaded',
      thumbnail: null,
    });
    expect(after.operations[after.operations.length - 1].action).toBe(
      'cache_candidate_thumbnail',
    );
    const stored = await store.readCandidateThumbnail(
      seedData.draftId,
      seedData.searchId,
      seedData.candidateId,
    );
    expect(stored?.bytes).toEqual(thumbnailBytes);
    expect(stored?.thumbnail).toEqual(result.result.thumbnail);
    const afterRead = await store.getPreparation(seedData.preparationId);
    expect(afterRead.revision).toBe(after.revision);
    expect(afterRead.operations).toHaveLength(after.operations.length);
  });

  it('replay con la misma clave y payload devuelve resultado histórico aun con revisión antigua sin reescribir', async () => {
    const seedData = await seed();
    const first = await cache(seedData);
    const filePath = path.join(
      root,
      seedData.preparationId,
      'cache',
      'thumbs',
      `${first.result.thumbnail.fileId}.webp`,
    );
    const fileBefore = await readFile(filePath);
    const mtimeBefore = (await stat(filePath)).mtimeMs;
    const manifestBefore = await store.getPreparation(seedData.preparationId);
    const replay = await cache(seedData, {
      key: 'preview-key-1',
      expectedRevision: seedData.revision,
    });
    expect(replay.replayed).toBe(true);
    expect(replay.result).toEqual(first.result);
    expect(replay.manifest.revision).toBe(manifestBefore.revision);
    expect(replay.manifest.operations).toHaveLength(manifestBefore.operations.length);
    expect(await readFile(filePath)).toEqual(fileBefore);
    expect((await stat(filePath)).mtimeMs).toBe(mtimeBefore);
  });

  it('clave reutilizada con otro candidato da conflicto y una clave nueva reutiliza la miniatura íntegra sin sobrescribir', async () => {
    const seedData = await seed();
    const first = await cache(seedData);
    await expect(
      cache(seedData, {
        key: 'preview-key-1',
        expectedRevision: seedData.revision,
        candidateId: seedData.otherCandidateId,
      }),
    ).rejects.toBeInstanceOf(ImagePreparationIdempotencyConflictError);
    const filePath = path.join(
      root,
      seedData.preparationId,
      'cache',
      'thumbs',
      `${first.result.thumbnail.fileId}.webp`,
    );
    const mtimeBefore = (await stat(filePath)).mtimeMs;
    const second = await cache(seedData, {
      key: 'preview-key-2',
      expectedRevision: first.manifest.revision,
    });
    expect(second.replayed).toBe(false);
    expect(second.result.cachedExisting).toBe(true);
    expect(second.result.thumbnail).toEqual(first.result.thumbnail);
    expect((await stat(filePath)).mtimeMs).toBe(mtimeBefore);
    expect(second.manifest.revision).toBe(first.manifest.revision + 1);
  });

  it('rechaza miniaturas existentes corruptas, referencias no verificables y archivos ausentes sin sobrescribir', async () => {
    const seedData = await seed();
    const first = await cache(seedData);
    const filePath = path.join(
      root,
      seedData.preparationId,
      'cache',
      'thumbs',
      `${first.result.thumbnail.fileId}.webp`,
    );
    await writeFile(filePath, Buffer.from('corrupto'), { mode: 0o600 });
    await expect(
      store.readCandidateThumbnail(
        seedData.draftId,
        seedData.searchId,
        seedData.candidateId,
      ),
    ).rejects.toBeInstanceOf(ImagePreparationStorageError);
    await expect(
      cache(seedData, {
        key: 'preview-key-corrupt',
        expectedRevision: first.manifest.revision,
      }),
    ).rejects.toBeInstanceOf(ImagePreparationStorageError);
    expect(await readFile(filePath)).toEqual(Buffer.from('corrupto'));
    const after = await store.getPreparation(seedData.preparationId);
    expect(after.revision).toBe(first.manifest.revision);

    await unlink(filePath);
    await expect(
      store.readCandidateThumbnail(
        seedData.draftId,
        seedData.searchId,
        seedData.candidateId,
      ),
    ).rejects.toBeInstanceOf(ImagePreparationStorageError);

    const legacySeed = await seed('imp_preview_legacy_ref');
    await store.mutatePreparation(
      legacySeed.preparationId,
      { expectedRevision: legacySeed.revision },
      (draft) => {
        const candidate = draft.candidates.find((c) => c.id === legacySeed.candidateId);
        if (!candidate) throw new Error('missing');
        candidate.previewStatus = 'cached';
        candidate.thumbnail = {
          fileId: 'thumb_no_verificable',
          mime: 'image/jpeg',
          size: 10,
          sha256: null,
        };
      },
    );
    await expect(
      store.readCandidateThumbnail(
        legacySeed.draftId,
        legacySeed.searchId,
        legacySeed.candidateId,
      ),
    ).rejects.toBeInstanceOf(ImagePreparationStorageError);
  });

  it('no sobrescribe un destino existente incoherente ni sigue symlinks', async () => {
    const seedData = await seed();
    const targetPath = path.join(
      root,
      seedData.preparationId,
      'cache',
      'thumbs',
      `thumb_${thumbnailSha}.webp`,
    );
    await writeFile(targetPath, Buffer.from('archivo previo distinto'), {
      mode: 0o600,
    });
    await expect(cache(seedData)).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
    expect(await readFile(targetPath)).toEqual(Buffer.from('archivo previo distinto'));
    const stillNotDownloaded = await store.getPreparation(seedData.preparationId);
    expect(stillNotDownloaded.revision).toBe(seedData.revision);
    expect(
      stillNotDownloaded.candidates.find((c) => c.id === seedData.candidateId)
        ?.previewStatus,
    ).toBe('not_downloaded');

    await unlink(targetPath);
    const externalPath = path.join(root, 'externo.txt');
    await writeFile(externalPath, 'no tocar', 'utf8');
    await symlink(externalPath, targetPath);
    await expect(cache(seedData)).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
    expect(await readFile(externalPath, 'utf8')).toBe('no tocar');
    expect(
      (
        await store.getPreparation(seedData.preparationId)
      ).revision,
    ).toBe(seedData.revision);
  });

  it('rechaza búsqueda definitiva, candidato de otra búsqueda, candidato descartado y borrador ajeno', async () => {
    const seedData = await seed();
    const current = await store.getPreparation(seedData.preparationId);
    const definitive = await store.recordSearch(
      seedData.preparationId,
      {
        purpose: 'definitive',
        mode: 'text',
        textMatch: 'all_terms',
        text: 'globo',
        provider: 'fixture',
        executionMode: 'text_only',
        fichaFingerprint: null,
      },
      { expectedRevision: current.revision, idempotencyKey: 'preview-definitive' },
    );
    await expect(
      cache(seedData, {
        searchId: definitive.result.id,
        expectedRevision: definitive.manifest.revision,
      }),
    ).rejects.toBeInstanceOf(ImagePreparationSearchNotFoundError);

    const secondSearch = await store.recordSearch(
      seedData.preparationId,
      {
        purpose: 'exploratory',
        mode: 'text',
        textMatch: 'all_terms',
        text: 'globo',
        provider: 'fixture',
        executionMode: 'text_only',
        fichaFingerprint: null,
      },
      {
        expectedRevision: definitive.manifest.revision,
        idempotencyKey: 'preview-second-search',
      },
    );
    await expect(
      cache(seedData, {
        searchId: secondSearch.result.id,
        candidateId: seedData.candidateId,
        expectedRevision: secondSearch.manifest.revision,
        key: 'preview-candidate-other-search',
      }),
    ).rejects.toBeInstanceOf(ImagePreparationCandidateNotFoundError);
    await expect(
      cache(seedData, {
        candidateId: seedData.otherCandidateId,
        expectedRevision: secondSearch.manifest.revision,
        key: 'preview-wrong-candidate',
      }),
    ).resolves.toMatchObject({ replayed: false });
    // Se descarta el segundo candidato y se verifica el rechazo de generación.
    const discarded = await store.discardExploratoryCandidate(
      seedData.draftId,
      seedData.searchId,
      seedData.otherCandidateId,
      {
        expectedRevision: (await store.getPreparation(seedData.preparationId)).revision,
        idempotencyKey: 'preview-discard-other',
      },
    );
    await expect(
      cache(seedData, {
        candidateId: seedData.otherCandidateId,
        expectedRevision: discarded.manifest.revision,
        key: 'preview-discarded',
      }),
    ).rejects.toBeInstanceOf(ImagePreparationCandidateAlreadyDiscardedError);
    await expect(
      store.readCandidateThumbnail(
        seedData.draftId,
        seedData.searchId,
        'cand_inexistente',
      ),
    ).rejects.toBeInstanceOf(ImagePreparationCandidateNotFoundError);
    await expect(
      store.readCandidateThumbnail('imp_otro', seedData.searchId, seedData.candidateId),
    ).resolves.toBeNull();
    await expect(
      cache(
        { ...seedData, draftId: 'imp_otro' },
        { key: 'preview-other-draft', expectedRevision: 0 },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationNotFoundError);
  });

  it('un fallo de escritura antes de publicar no deja archivo, operación ni candidato cached', async () => {
    const seedData = await seed();
    const manifestBefore = await readFile(
      path.join(root, seedData.preparationId, 'manifest.json'),
      'utf8',
    );
    const faultyFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      writeFile: async (filePath, data, options) => {
        if (filePath.includes(`${path.sep}cache${path.sep}thumbs${path.sep}`) && filePath.endsWith('.tmp')) {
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
      faultyStore.cacheCandidateThumbnail(
        seedData.draftId,
        seedData.searchId,
        seedData.candidateId,
        { bytes: thumbnailBytes, mime: 'image/webp', width: 48, height: 32 },
        { expectedRevision: seedData.revision, idempotencyKey: 'preview-fail-write' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationStorageError);
    expect(
      await readFile(
        path.join(root, seedData.preparationId, 'manifest.json'),
        'utf8',
      ),
    ).toBe(manifestBefore);
    const persisted = await store.getPreparation(seedData.preparationId);
    expect(persisted.revision).toBe(seedData.revision);
    expect(persisted.operations).toHaveLength(2);
    expect(
      persisted.candidates.find((c) => c.id === seedData.candidateId)?.previewStatus,
    ).toBe('not_downloaded');
  });

  it('un fallo al publicar el manifiesto limpia la miniatura recién escrita y no deja estado parcial', async () => {
    const seedData = await seed();
    const manifestPath = path.join(root, seedData.preparationId, 'manifest.json');
    const manifestBefore = await readFile(manifestPath, 'utf8');
    const faultyFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      writeFile: async (filePath, data, options) => {
        if (filePath.includes(seedData.preparationId) && filePath.endsWith('.tmp') && path.basename(filePath).startsWith('manifest.json')) {
          throw Object.assign(new Error('EIO'), { code: 'EIO' });
        }
        return nodePreparationFileSystem.writeFile(filePath, data, options);
      },
    };
    const faultyStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      faultyFs,
    );
    await expect(
      faultyStore.cacheCandidateThumbnail(
        seedData.draftId,
        seedData.searchId,
        seedData.candidateId,
        { bytes: thumbnailBytes, mime: 'image/webp', width: 48, height: 32 },
        { expectedRevision: seedData.revision, idempotencyKey: 'preview-fail-manifest' },
      ),
    ).rejects.toBeInstanceOf(ImagePreparationStorageError);
    expect(await readFile(manifestPath, 'utf8')).toBe(manifestBefore);
    const persisted = await store.getPreparation(seedData.preparationId);
    expect(persisted.revision).toBe(seedData.revision);
    expect(
      persisted.candidates.find((c) => c.id === seedData.candidateId)?.previewStatus,
    ).toBe('not_downloaded');
    const thumbs = await nodePreparationFileSystem.readdir(
      path.join(root, seedData.preparationId, 'cache', 'thumbs'),
    );
    expect(thumbs).toEqual([]);
  });

  it('limpieza conserva miniaturas activas, elimina huérfanas tras TTL, no sigue symlinks y es idempotente', async () => {
    const seedData = await seed();
    const cached = await cache(seedData);
    const prepDir = path.join(root, seedData.preparationId);
    const thumbsDir = path.join(prepDir, 'cache', 'thumbs');
    const activePath = path.join(thumbsDir, `${cached.result.thumbnail.fileId}.webp`);
    const orphanName = `thumb_${'a'.repeat(64)}.webp`;
    const orphanPath = path.join(thumbsDir, orphanName);
    await writeFile(orphanPath, Buffer.from('huérfana'), { mode: 0o600 });
    const old = new Date('2020-01-01T00:00:00.000Z');
    await utimes(orphanPath, old, old);
    const externalPath = path.join(root, 'external-preview.txt');
    await writeFile(externalPath, 'externo', 'utf8');
    const linkName = `thumb_${'b'.repeat(64)}.webp`;
    const linkPath = path.join(thumbsDir, linkName);
    await symlink(externalPath, linkPath);
    await utimes(externalPath, old, old);

    const dry = await store.cleanup({ dryRun: true, thumbnailTtlMs: 0 });
    expect(dry.dryRun).toBe(true);
    expect(dry.deletedPaths).toContain(orphanPath);
    expect(await readFile(activePath)).toEqual(thumbnailBytes);
    expect(await readFile(orphanPath, 'utf8')).toBe('huérfana');

    const real = await store.cleanup({
      thumbnailTtlMs: 0,
      deleteOrphanedTemporaryFiles: false,
    });
    expect(real.errors).toHaveLength(1);
    expect(real.errors[0].message).toMatch(/simbólico|symlink/i);
    expect(real.deletedPaths).toContain(orphanPath);
    await expect(stat(orphanPath)).rejects.toMatchObject({ code: 'ENOENT' });
    expect(await readFile(activePath)).toEqual(thumbnailBytes);
    expect(await readFile(externalPath, 'utf8')).toBe('externo');
    expect((await lstat(linkPath)).isSymbolicLink()).toBe(true);
    const persisted = await store.getPreparation(seedData.preparationId);
    expect(persisted.candidates.find((c) => c.id === seedData.candidateId)?.previewStatus).toBe('cached');

    const repeat = await store.cleanup({
      thumbnailTtlMs: 0,
      deleteOrphanedTemporaryFiles: false,
    });
    expect(repeat.errors).toHaveLength(1);
    expect(repeat.errors[0].message).toMatch(/simbólico|symlink/i);
    expect(repeat.deletedPaths).not.toContain(orphanPath);
    expect(await readFile(activePath)).toEqual(thumbnailBytes);
  });

  it('valida el contrato de entrada de la miniatura antes de tocar disco', async () => {
    const seedData = await seed();
    await expect(
      store.cacheCandidateThumbnail(
        seedData.draftId,
        seedData.searchId,
        seedData.candidateId,
        {
          bytes: Buffer.alloc(MAX_PREVIEW_OUTPUT_BYTES + 1),
          mime: 'image/webp',
          width: 48,
          height: 32,
        },
        { expectedRevision: seedData.revision, idempotencyKey: 'preview-too-large' },
      ),
    ).rejects.toThrow(/contrato WebP normalizado/i);
    const persisted = await store.getPreparation(seedData.preparationId);
    expect(persisted.revision).toBe(seedData.revision);
  });
});
