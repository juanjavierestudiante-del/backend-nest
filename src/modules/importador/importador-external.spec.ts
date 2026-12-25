import { BadRequestException, ConflictException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { FichaApprovalService } from './approval/ficha-approval.service.js';
import { ImportadorDraftStore } from './drafts/importador-draft.store.js';
import { ImportadorService } from './importador.service.js';
import type { OpenCodeClient } from './opencode/opencode.client.js';
import type { OpenCodeManagerService } from './opencode/opencode.manager.js';
import type { CatalogContextService, CatalogSnapshot } from './proposals/catalog-context.service.js';
import { ImportadorProposalService } from './proposals/importador-proposal.service.js';
import { ProposalMergeService } from './proposals/proposal-merge.service.js';
import { ProposalStateValidatorService } from './proposals/proposal-state-validator.service.js';
import { ProposalValidatorService } from './proposals/proposal-validator.service.js';

const snapshot: CatalogSnapshot = {
  generatedAt: new Date().toISOString(),
  attributes: [
    {
      id: 1,
      name: 'Color',
      type: 'TEXTO',
      unit: null,
      visualType: 'text',
      active: true,
      values: [{ id: 11, value: 'Rojo', active: true }],
    },
  ],
  categories: [
    {
      id: 22,
      name: 'Globos',
      slug: 'globos',
      path: 'Globos',
      active: true,
      leaf: true,
    },
  ],
};

const catalogStub = {
  getSnapshot: async () => snapshot,
  getFreshSnapshot: async () => snapshot,
  findAttribute: (snap: CatalogSnapshot, name: string) =>
    snap.attributes.find((a) => a.name.toLowerCase() === name.toLowerCase()) ?? null,
  findValue: (attr: CatalogSnapshot['attributes'][number] | null, value: string | number | boolean) =>
    attr?.values.find((v) => v.value.toLowerCase() === String(value).toLowerCase()) ?? null,
  findLeafCategory: (snap: CatalogSnapshot, name: string | null, slug: string | null) =>
    snap.categories.find(
      (c) => (slug && c.slug === slug) || (name && c.name.toLowerCase() === name.toLowerCase()),
    ) ?? null,
} as unknown as CatalogContextService;

const validRaw = {
  version: '1.0',
  product: {
    name: 'Globo Rojo',
    shortDescription: 'Globo rojo.',
    category: { name: 'Globos', reason: 'Catálogo' },
    reason: 'Dato del usuario',
  },
  variantAxis: { attributeName: 'Color', reason: 'Eje' },
  attributes: [
    {
      name: 'Material',
      value: 'Látex',
      type: 'TEXTO',
      status: 'proposed',
      confidence: 'high',
      source: 'user_input',
      reason: 'Dato del usuario',
    },
  ],
  variants: [
    {
      name: 'Rojo',
      differentiators: [{ attribute: 'Color', value: 'Rojo' }],
      reason: 'Variante',
      status: 'proposed',
    },
  ],
  presentations: [
    {
      name: 'Unidad',
      unitsReference: 1,
      minimum: 1,
      step: 1,
      principal: true,
      reason: 'Unidad',
      status: 'proposed',
    },
  ],
  unknowns: [],
};

describe('ImportadorService modo externo', () => {
  let root: string;
  let store: ImportadorDraftStore;
  let service: ImportadorService;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'trinity-ext-'));
    store = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await store.onModuleInit();
    const proposals = new ImportadorProposalService(
      store,
      catalogStub,
      new ProposalValidatorService(catalogStub),
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
    );
    const approval = new FichaApprovalService(store, catalogStub);
    const manager = {
      isEnabled: () => true,
      isExternalMode: () => true,
      getStatus: () => ({ enabled: false, managed: false, connected: false }),
    } as unknown as OpenCodeManagerService;
    service = new ImportadorService(
      store,
      manager,
      {} as OpenCodeClient,
      proposals,
      approval,
    );
  });

  afterEach(async () => {
    await store.onModuleDestroy().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  });

  it('ingiere una propuesta externa v1.0 y actualiza el borrador', async () => {
    const draft = await service.createDraft('Globo Rojo', 'Crear globo');
    const result = await service.ingestExternalProposal(draft.id, {
      text: '```json\n' + JSON.stringify(validRaw) + '\n```',
      expectedRevision: draft.revision,
      instruction: 'Crear globo rojo',
    });
    expect(result.draft.structuredProposal?.product.name).toBe('Globo Rojo');
    expect(result.draft.structuredProposal?.attributes[0].name).toBe('Material');
    expect(result.draft.messages.at(-1)?.role).toBe('assistant');
    expect(result.draft.decisionHistory.some((e) => e.action === 'proposal_external_ingested')).toBe(true);
    expect(result.warnings.length).toBeGreaterThan(0);
  });

  it('rechaza una revisión desactualizada sin modificar el borrador', async () => {
    const draft = await service.createDraft('Globo Rojo', 'Crear globo');
    await expect(
      service.ingestExternalProposal(draft.id, {
        text: JSON.stringify(validRaw),
        expectedRevision: 999,
      }),
    ).rejects.toThrow(ConflictException);
    const actual = await service.getDraft(draft.id);
    expect(actual.structuredProposal).toBeNull();
  });

  it('rechaza una propuesta inválida con detalle de error', async () => {
    const draft = await service.createDraft('Globo Rojo', 'Crear globo');
    await expect(
      service.ingestExternalProposal(draft.id, {
        text: '```json\n{"version":"9.0"}\n```',
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('bloquea adjuntos de imágenes en modo externo', async () => {
    const draft = await service.createDraft('Globo Rojo', 'Crear globo');
    await expect(
      service.addAttachment(draft.id, {
        buffer: Buffer.from([0xff, 0xd8, 0xff]),
        originalname: 'foto.jpg',
        size: 3,
      } as Express.Multer.File),
    ).rejects.toThrow(/no gestiona imágenes/i);
  });
});
