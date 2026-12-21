import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  AddImageCandidateInput,
  ImagePreparationManifest,
  ImageSearchCandidateOrigin,
} from './image-preparation.types.js';
import {
  ImagePreparationCorruptionError,
  ImagePreparationStorageError,
  ImagePreparationValidationError,
} from './image-preparation.errors.js';
import {
  nodePreparationFileSystem,
  type PreparationFileSystem,
} from './image-preparation.fs.js';
import {
  ImagePreparationStore,
  parseImagePreparationManifest,
} from './image-preparation.store.js';
import { validatePreviewImageUrlSyntax } from './image-origin-url.js';

const match = { quality: 'exact' as const, score: 0.9, labels: [] };
const license = {
  status: 'unknown' as const,
  name: null,
  url: null,
  attribution: null,
  verification: 'not_verified' as const,
};

function origin(
  providerResultId = 'r1',
  previewImageUrl: string | null = null,
  overrides: Partial<ImageSearchCandidateOrigin> = {},
): ImageSearchCandidateOrigin {
  return {
    provider: 'fixture',
    providerResultId,
    sourcePageUrl: `https://fixture.invalid/page/${providerResultId}`,
    originalImageUrl: `https://fixture.invalid/original/${providerResultId}.jpg`,
    previewImageUrl,
    modality: 'text',
    match,
    license,
    ...overrides,
  };
}

function candidateInput(origins: ImageSearchCandidateOrigin[]): AddImageCandidateInput {
  const first = origins[0];
  return {
    provider: first.provider,
    external: {
      provider: first.provider,
      providerResultId: first.providerResultId,
      sourcePageUrl: first.sourcePageUrl,
      originalImageUrl: first.originalImageUrl,
    },
    title: 'Candidato',
    author: 'Fixture',
    thumbnail: null,
    previewStatus: 'not_downloaded',
    match,
    license,
    origins,
  };
}

describe('Contrato de orígenes v5 y migraciones', () => {
  let root: string;
  let store: ImagePreparationStore;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'importador-origin-contract-'));
    store = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
    );
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function seedSearch(draftId = 'imp_origin_contract') {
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
    return { prepId: prep.id, searchId: search.result.id, revision: search.manifest.revision };
  }

  it('valida sintácticamente previewImageUrl sin DNS ni red', () => {
    expect(validatePreviewImageUrlSyntax(null)).toEqual({ ok: true, reason: null });
    expect(
      validatePreviewImageUrlSyntax('https://images.example.com/thumb.webp?x=1'),
    ).toEqual({ ok: true, reason: null });
    expect(validatePreviewImageUrlSyntax('https://93.184.216.34/thumb.webp').ok).toBe(true);
    expect(validatePreviewImageUrlSyntax('https://[2606:4700:4700::1111]/t.webp').ok).toBe(true);

    const invalid = [
      undefined,
      123,
      {},
      '',
      'http://images.example.com/thumb.webp',
      'ftp://images.example.com/thumb.webp',
      '/relative/thumb.webp',
      'https://user:pass@images.example.com/thumb.webp',
      'https://images.example.com/thumb.webp\n',
      'https://images.example.com/thumb.webp ',
      'https://images.example.com\\@127.0.0.1/thumb.webp',
      'https:///sin-host',
      'https://-bad.example.com/thumb.webp',
      'https://bad_label.example.com/thumb.webp',
      'https://images..example.com/thumb.webp',
      'https://images.example.com./thumb.webp',
      `https://images.example.com/${'a'.repeat(2_100)}`,
    ];
    for (const value of invalid) {
      expect(validatePreviewImageUrlSyntax(value).ok).toBe(false);
    }
  });

  it('persiste previewImageUrl explícita por origen y rechaza valores inválidos o campos desconocidos', async () => {
    const seed = await seedSearch();
    const first = origin('r1', 'https://images.example.com/a.webp');
    const second = origin('r2', 'https://images.example.com/b.webp');
    const added = await store.recordCandidates(
      seed.prepId,
      seed.searchId,
      [candidateInput([first, second])],
      { expectedRevision: seed.revision, idempotencyKey: 'origin-valid' },
    );
    const manifest = await store.getPreparation(seed.prepId);
    const stored = manifest.candidates[0];
    expect(stored.origins).toEqual([
      { ...first, previewImageUrl: 'https://images.example.com/a.webp' },
      { ...second, previewImageUrl: 'https://images.example.com/b.webp' },
    ]);
    expect(added.result.addedIds).toHaveLength(1);

    const invalidOrigins: unknown[] = [
      origin('bad-http', 'http://images.example.com/a.webp'),
      origin('bad-creds', 'https://user:pass@images.example.com/a.webp'),
      origin('bad-host', 'https://-bad.example.com/a.webp'),
      origin('bad-control', 'https://images.example.com/a.webp\n'),
      origin('bad-type', 123 as unknown as string),
      origin('bad-length', `https://images.example.com/${'a'.repeat(2_100)}`),
      { ...origin('bad-unknown', null), extra: 'no-permitido' },
      {
        provider: 'fixture',
        providerResultId: 'missing-preview',
        sourcePageUrl: 'https://fixture.invalid/page/x',
        originalImageUrl: 'https://fixture.invalid/original/x.jpg',
        modality: 'text',
        match,
        license,
      },
    ];
    let revision = manifest.revision;
    for (const [index, badOrigin] of invalidOrigins.entries()) {
      const candidate = candidateInput([
        badOrigin as ImageSearchCandidateOrigin,
      ]);
      await expect(
        store.recordCandidates(seed.prepId, seed.searchId, [candidate], {
          expectedRevision: revision,
          idempotencyKey: `origin-invalid-${index}`,
        }),
      ).rejects.toBeInstanceOf(ImagePreparationValidationError);
      revision = (await store.getPreparation(seed.prepId)).revision;
    }
  });

  it('conserva orígenes múltiples con fuentes distintas y la deduplicación no reemplaza los existentes', async () => {
    const seed = await seedSearch('imp_origin_multi');
    const origins = [
      origin('r1', 'https://images.example.com/first.webp'),
      origin('r1', 'https://images.example.com/visual.webp', {
        modality: 'combined',
      }),
      origin('r3', null),
    ];
    const candidate = candidateInput([origins[0], origins[1], origins[2]]);
    // Orden determinista existente: provider, providerResultId, modalidad text < combined.
    await store.recordCandidates(seed.prepId, seed.searchId, [candidate], {
      expectedRevision: seed.revision,
      idempotencyKey: 'multi-origin-valid',
    });
    const manifest = await store.getPreparation(seed.prepId);
    expect(manifest.candidates).toHaveLength(1);
    expect(manifest.candidates[0].origins.map((o) => [o.providerResultId, o.modality, o.previewImageUrl])).toEqual([
      ['r1', 'text', 'https://images.example.com/first.webp'],
      ['r1', 'combined', 'https://images.example.com/visual.webp'],
      ['r3', 'text', null],
    ]);
    const duplicate = await store.recordCandidates(
      seed.prepId,
      seed.searchId,
      [{ ...candidate, origins: [origin('r1', 'https://images.example.com/otra.webp')] }],
      {
        expectedRevision: manifest.revision,
        idempotencyKey: 'multi-origin-dedupe',
      },
    );
    expect(duplicate.result.skippedIds).toHaveLength(1);
    expect(duplicate.result.addedIds).toEqual([]);
    const after = await store.getPreparation(seed.prepId);
    expect(after.candidates).toHaveLength(1);
    expect(after.candidates[0].origins).toEqual(manifest.candidates[0].origins);
  });

  async function prepareManifestForDraft(
    draftId: string,
    deterministicDraftPreparation = false,
  ) {
    const prep = deterministicDraftPreparation
      ? await store.getOrCreateDraftPreparation(draftId)
      : await store.createPreparation({
          target: { kind: 'draft', draftId },
          fichaFingerprint: null,
        });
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
      {
        expectedRevision: prep.revision,
        idempotencyKey: `${draftId}-search`,
      },
    );
    await store.recordCandidates(
      prep.id,
      search.result.id,
      [
        candidateInput([
          origin('r1', 'https://images.example.com/explicit.webp'),
        ]),
      ],
      { expectedRevision: search.manifest.revision, idempotencyKey: `${draftId}-candidate` },
    );
    return { prepId: prep.id, manifest: await store.getPreparation(prep.id) };
  }

  function toV4(manifest: ImagePreparationManifest): Record<string, unknown> {
    const copy = JSON.parse(JSON.stringify(manifest)) as Record<string, unknown>;
    return {
      ...copy,
      schemaVersion: 4,
      candidates: (copy.candidates as Array<Record<string, unknown>>).map((candidate) => ({
        ...candidate,
        origins: (candidate.origins as Array<Record<string, unknown>>).map((item) => {
          const migrated = { ...item };
          delete migrated.previewImageUrl;
          return migrated;
        }),
      })),
    };
  }

  function toV3(manifest: ImagePreparationManifest): Record<string, unknown> {
    const v4 = toV4(manifest);
    return {
      ...v4,
      schemaVersion: 3,
      searches: (v4.searches as Array<Record<string, unknown>>).map((search) => {
        const migrated = { ...search };
        delete migrated.repeatedFromSearchId;
        return migrated;
      }),
    };
  }

  it('migra v4 -> v5 preservando bytes originales en backup y dejando previewImageUrl null sin inferir URLs', async () => {
    const { prepId, manifest } = await prepareManifestForDraft('imp_v4_origin');
    const dir = path.join(root, prepId);
    await rm(path.join(dir, 'manifest.json.bak'), { force: true });
    const v4Raw = JSON.stringify(toV4(manifest), null, 2);
    const rawHash = createHash('sha256').update(Buffer.from(v4Raw, 'utf8')).digest('hex');
    await writeFile(path.join(dir, 'manifest.json'), v4Raw, 'utf8');

    const migrated = await store.getPreparation(prepId);
    expect(migrated.schemaVersion).toBe(5);
    const migratedCandidate = migrated.candidates[0];
    expect(migratedCandidate.origins[0].previewImageUrl).toBeNull();
    expect(migratedCandidate.origins[0].sourcePageUrl).toBe('https://fixture.invalid/page/r1');
    expect(migratedCandidate.origins[0].originalImageUrl).toBe('https://fixture.invalid/original/r1.jpg');
    expect(migratedCandidate.external).toEqual(manifest.candidates[0].external);
    expect(migratedCandidate.title).toBe(manifest.candidates[0].title);
    expect(migrated.searches[0].repeatedFromSearchId).toBeNull();
    const backupRaw = await readFile(path.join(dir, 'manifest.json.bak'));
    expect(createHash('sha256').update(backupRaw).digest('hex')).toBe(rawHash);
    expect(JSON.parse(backupRaw.toString('utf8')).schemaVersion).toBe(4);

    const parsed = parseImagePreparationManifest(v4Raw, prepId);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.migratedFromVersion).toBe(4);
      expect(parsed.manifest.schemaVersion).toBe(5);
      expect(parsed.manifest.candidates[0].origins[0].previewImageUrl).toBeNull();
    }
  });

  it('v4 -> v5 con fallo de escritura conserva main/backup y reintenta', async () => {
    const { prepId, manifest } = await prepareManifestForDraft('imp_v4_failure');
    const dir = path.join(root, prepId);
    await rm(path.join(dir, 'manifest.json.bak'), { force: true });
    const v4Raw = JSON.stringify(toV4(manifest), null, 2);
    const rawHash = createHash('sha256').update(Buffer.from(v4Raw, 'utf8')).digest('hex');
    await writeFile(path.join(dir, 'manifest.json'), v4Raw, 'utf8');
    let failMain = true;
    const faultyFs: PreparationFileSystem = {
      ...nodePreparationFileSystem,
      kind: 'test',
      writeFile: async (filePath, data, options) => {
        const isMain = filePath.includes(prepId) && filePath.endsWith('.tmp') && path.basename(filePath).startsWith('manifest.json.');
        const isBackup = filePath.includes('manifest.json.bak');
        if (failMain && isMain && !isBackup) {
          throw Object.assign(new Error('EIO'), { code: 'EIO' });
        }
        return nodePreparationFileSystem.writeFile(filePath, data, options);
      },
    };
    const faultyStore = new ImagePreparationStore(
      new ConfigService({ IMPORTADOR_IMAGES_DIR: root }),
      faultyFs,
    );
    await expect(faultyStore.getPreparation(prepId)).rejects.toBeInstanceOf(
      ImagePreparationStorageError,
    );
    expect(await readFile(path.join(dir, 'manifest.json'), 'utf8')).toBe(v4Raw);
    expect(createHash('sha256').update(await readFile(path.join(dir, 'manifest.json.bak'))).digest('hex')).toBe(rawHash);
    failMain = false;
    const migrated = await store.getPreparation(prepId);
    expect(migrated.schemaVersion).toBe(5);
    expect(migrated.candidates[0].origins[0].previewImageUrl).toBeNull();
    expect(createHash('sha256').update(await readFile(path.join(dir, 'manifest.json.bak'))).digest('hex')).toBe(rawHash);
  });

  it('dryRun no muta un manifiesto v4 pendiente de migración', async () => {
    const { prepId, manifest } = await prepareManifestForDraft('imp_v4_dry');
    const dir = path.join(root, prepId);
    await rm(path.join(dir, 'manifest.json.bak'), { force: true });
    const v4Raw = JSON.stringify(toV4(manifest), null, 2);
    await writeFile(path.join(dir, 'manifest.json'), v4Raw, 'utf8');
    const before = {
      main: await readFile(path.join(dir, 'manifest.json')),
      files: await nodePreparationFileSystem.readdir(dir),
    };
    const report = await store.cleanup({ dryRun: true });
    expect(report.needsMigrationPreparations).toContain(prepId);
    expect(await readFile(path.join(dir, 'manifest.json'))).toEqual(before.main);
    expect(await nodePreparationFileSystem.readdir(dir)).toEqual(before.files);
  });

  it('migra v3 -> v5 y conserva backup v3 con repeatedFromSearchId y previewImageUrl en null', async () => {
    const { prepId, manifest } = await prepareManifestForDraft('imp_v3_origin');
    const dir = path.join(root, prepId);
    await rm(path.join(dir, 'manifest.json.bak'), { force: true });
    const v3Raw = JSON.stringify(toV3(manifest), null, 2);
    const rawHash = createHash('sha256').update(Buffer.from(v3Raw, 'utf8')).digest('hex');
    await writeFile(path.join(dir, 'manifest.json'), v3Raw, 'utf8');
    const migrated = await store.getPreparation(prepId);
    expect(migrated.schemaVersion).toBe(5);
    expect(migrated.searches[0].repeatedFromSearchId).toBeNull();
    expect(migrated.candidates[0].origins[0].previewImageUrl).toBeNull();
    const backupRaw = await readFile(path.join(dir, 'manifest.json.bak'));
    expect(createHash('sha256').update(backupRaw).digest('hex')).toBe(rawHash);
    expect(JSON.parse(backupRaw.toString('utf8')).schemaVersion).toBe(3);
  });

  it('parsea v1, v2 y v3 a v5 sin inventar fuentes de previsualización', async () => {
    const fixturePath = path.resolve(
      process.cwd(),
      'src/modules/importador/images/__fixtures__/manifest-v1.json',
    );
    const fixtureRaw = await readFile(fixturePath, 'utf8');
    const fixture = JSON.parse(fixtureRaw) as Record<string, unknown>;
    const v1 = parseImagePreparationManifest(fixtureRaw, fixture.id as string);
    expect(v1.ok).toBe(true);
    if (v1.ok) {
      expect(v1.migratedFromVersion).toBe(1);
      expect(v1.manifest.schemaVersion).toBe(5);
      expect(v1.manifest.candidates[0].origins[0].previewImageUrl).toBeNull();
    }
    const v2Fixture = {
      ...fixture,
      schemaVersion: 2,
      creationIdempotency: null,
      operations: (fixture.operations as Array<Record<string, unknown>>).map(
        (operation) => ({ ...operation, payloadHash: 'b'.repeat(64) }),
      ),
    };
    const v2 = parseImagePreparationManifest(
      JSON.stringify(v2Fixture),
      fixture.id as string,
    );
    expect(v2.ok).toBe(true);
    if (v2.ok) {
      expect(v2.migratedFromVersion).toBe(2);
      expect(v2.manifest.candidates[0].origins[0].previewImageUrl).toBeNull();
    }
    const parsedV3 = parseImagePreparationManifest(
      JSON.stringify(toV3(await (async () => {
        const prepared = await prepareManifestForDraft('imp_parse_v3');
        return prepared.manifest;
      })())),
    );
    expect(parsedV3.ok).toBe(true);
    if (parsedV3.ok) {
      expect(parsedV3.migratedFromVersion).toBe(3);
      expect(parsedV3.manifest.candidates[0].origins[0].previewImageUrl).toBeNull();
    }
  });

  it('rechaza un v4 con previewImageUrl intrusiva y un v5 con origen incompleto o desconocido', async () => {
    const { manifest } = await prepareManifestForDraft('imp_v4_invalid');
    const v4WithPreview = toV4(manifest) as {
      candidates: Array<{ origins: Array<Record<string, unknown>> }>;
    };
    const v4Raw = JSON.stringify({
      ...v4WithPreview,
      candidates: [
        {
          ...(v4WithPreview.candidates[0] as Record<string, unknown>),
          origins: [
            {
              ...v4WithPreview.candidates[0].origins[0],
              previewImageUrl: 'https://images.example.com/injected.webp',
            },
          ],
        },
      ],
    });
    expect(parseImagePreparationManifest(v4Raw).ok).toBe(false);

    const v5 = JSON.parse(JSON.stringify(manifest)) as ImagePreparationManifest;
    (v5.candidates[0].origins[0] as unknown as Record<string, unknown>).extra = 'x';
    expect(parseImagePreparationManifest(JSON.stringify(v5)).ok).toBe(false);
    const missing = JSON.parse(JSON.stringify(manifest)) as unknown as {
      candidates: Array<{ origins: Array<Record<string, unknown>> }>;
    };
    delete missing.candidates[0].origins[0].previewImageUrl;
    expect(parseImagePreparationManifest(JSON.stringify(missing)).ok).toBe(false);
  });

  it('un manifest corrupto principal con backup v4 válido no se repara en lectura read-only', async () => {
    const { prepId, manifest } = await prepareManifestForDraft('imp_v4_corrupt', true);
    const dir = path.join(root, prepId);
    await writeFile(path.join(dir, 'manifest.json'), '{ corrupto', 'utf8');
    await writeFile(
      path.join(dir, 'manifest.json.bak'),
      JSON.stringify(toV4(manifest), null, 2),
      'utf8',
    );
    await expect(store.readDraftPreparation('imp_v4_corrupt')).rejects.toBeInstanceOf(
      ImagePreparationCorruptionError,
    );
    expect(await readFile(path.join(dir, 'manifest.json'), 'utf8')).toBe('{ corrupto');
    expect(
      (await nodePreparationFileSystem.readdir(dir)).some((name) =>
        name.startsWith('manifest.corrupt.'),
      ),
    ).toBe(false);
  });
});
