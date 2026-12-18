import type { CatalogContextService, CatalogSnapshot } from './catalog-context.service.js';
import type { ImportadorDraft } from '../importador.types.js';
import type { ImportadorDraftStore } from '../drafts/importador-draft.store.js';
import { ImportadorProposalService } from './importador-proposal.service.js';
import { summarizeDecisions } from './importador-proposal.service.js';
import { ProposalMergeService } from './proposal-merge.service.js';
import { ProposalStateValidatorService } from './proposal-state-validator.service.js';
import { ProposalValidatorService } from './proposal-validator.service.js';

const snapshot: CatalogSnapshot = {
  generatedAt: new Date().toISOString(),
  attributes: [
    {
      id: 1,
      name: 'Color',
      type: 'TEXTO',
      unit: null,
      visualType: 'color',
      active: true,
      values: [{ id: 11, value: 'Rojo', active: true }],
    },
    {
      id: 3,
      name: 'Material',
      type: 'TEXTO',
      unit: null,
      visualType: 'text',
      active: true,
      values: [{ id: 31, value: 'Látex', active: true }],
    },
  ],
  categories: [
    {
      id: 22,
      name: 'Látex Estándar',
      slug: 'latex-estandar',
      path: 'Globos > Látex Estándar',
      active: true,
      leaf: true,
    },
  ],
};

const catalogStub = {
  getSnapshot: async () => snapshot,
  buildPromptContext: async () => 'CATÁLOGO Y PRODUCTOS EXISTENTES',
  findAttribute: (snap: CatalogSnapshot, name: string) =>
    snap.attributes.find((attribute) => attribute.name.toLowerCase() === name.toLowerCase()) ??
    null,
  findValue: (
    attribute: CatalogSnapshot['attributes'][number] | null,
    value: string | number | boolean,
  ) =>
    attribute?.values.find(
      (item) => String(item.value).toLowerCase() === String(value).toLowerCase(),
    ) ?? null,
  findLeafCategory: (snap: CatalogSnapshot, name: string | null, slug: string | null) =>
    snap.categories.find(
      (category) =>
        (slug && category.slug === slug) || (name && category.name === name),
    ) ?? null,
} as unknown as CatalogContextService;

const draft: ImportadorDraft = {
  id: 'imp_test',
  name: 'Producto',
  initialMessage: 'Inicio',
  status: 'idle',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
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

const validRaw = {
  version: '1.0',
  product: { name: 'Producto', shortDescription: null, category: null, reason: 'Prueba' },
  variantAxis: { attributeName: 'Color', reason: 'Eje' },
  attributes: [
    {
      name: 'Color',
      value: 'Rojo',
      type: 'TEXTO',
      status: 'proposed',
      confidence: 'high',
      source: 'user_input',
      reason: 'Confirmado por el usuario',
    },
  ],
  variants: [],
  presentations: [],
  unknowns: [],
};

describe('ImportadorProposalService.ingest', () => {
  const service = new ImportadorProposalService(
    {} as ImportadorDraftStore,
    catalogStub,
    new ProposalValidatorService(catalogStub),
    new ProposalMergeService(),
    new ProposalStateValidatorService(catalogStub),
  );

  it('extrae y valida una propuesta estructurada de un bloque fenced', async () => {
    const result = await service.ingest(
      draft,
      `Propuesta:\n\`\`\`json\n${JSON.stringify(validRaw)}\n\`\`\``,
      'msg_1',
    );
    expect(result.detected).toBe(true);
    expect(result.error).toBeNull();
    expect(result.proposal?.attributes[0].name).toBe('Color');
    expect(result.displayText).toBe('Propuesta:');
  });

  it('rechaza un JSON que no cumple el contrato y devuelve un texto seguro', async () => {
    const result = await service.ingest(
      draft,
      '```json\n{"version":"9.0","attributes":[]}\n```',
      'msg_2',
    );
    expect(result.detected).toBe(true);
    expect(result.error).toContain('Versión');
    expect(result.proposal).toBeNull();
    expect(result.displayText).not.toContain('"version"');
  });

  it('rechaza un bloque con JSON inválido', async () => {
    const result = await service.ingest(draft, '```json\n{no-json}\n```', 'msg_3');
    expect(result.detected).toBe(true);
    expect(result.error).toContain('no es JSON válido');
    expect(result.proposal).toBeNull();
  });

  it('ignora texto normal sin bloque de propuesta', async () => {
    const result = await service.ingest(draft, 'Hola, ¿qué medidas tiene?', 'msg_4');
    expect(result.detected).toBe(false);
    expect(result.error).toBeNull();
    expect(result.displayText).toBe('Hola, ¿qué medidas tiene?');
  });

  it('incluye presentaciones aceptadas, rechazadas y pendientes en el resumen', () => {
    const now = new Date().toISOString();
    const summary = summarizeDecisions({
      schemaVersion: '1.0',
      generatedAt: now,
      sourceMessageId: null,
      product: {
        name: 'Globos',
        shortDescription: null,
        editedName: null,
        editedShortDescription: null,
        category: {
          name: null,
          slug: null,
          idCategoria: null,
          exists: false,
          status: 'needs_confirmation',
          mergeStatus: 'new',
          reason: null,
          dependency: null,
        },
        reason: 'Prueba',
        status: 'proposed',
        mergeStatus: 'new',
        pendingSuggestion: null,
      },
      variantAxis: {
        attributeName: null,
        attributeExists: false,
        catalogAttributeId: null,
        reason: '',
        status: 'needs_confirmation',
        mergeStatus: 'new',
      },
      attributes: [],
      variants: [],
      presentations: [
        {
          id: 'p1',
          name: '10 unidades',
          unitsReference: 10,
          minimum: 10,
          step: 10,
          reason: '',
          status: 'accepted',
          mergeStatus: 'unchanged',
          complete: true,
          missing: [],
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'p2',
          name: '50 unidades',
          unitsReference: 50,
          minimum: 50,
          step: 50,
          reason: '',
          status: 'rejected',
          mergeStatus: 'unchanged',
          complete: true,
          missing: [],
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'p3',
          name: 'Presentación pendiente',
          unitsReference: null,
          minimum: null,
          step: null,
          reason: '',
          status: 'needs_confirmation',
          mergeStatus: 'new',
          complete: false,
          missing: ['unidades de referencia'],
          createdAt: now,
          updatedAt: now,
        },
      ],
      unknowns: [],
      validation: { valid: true, errors: [], warnings: [], checkedAt: now },
    });
    expect(summary).toContain('Presentación accepted: 10 unidades');
    expect(summary).toContain('Presentación rejected: 50 unidades');
    expect(summary).toContain('Presentación needs_confirmation: Presentación pendiente');
    expect(summary).toContain('unidades=10');
  });

  it('no permite aceptar una categoría dependiente de Material sin confirmarlo', async () => {
    const validator = new ProposalValidatorService(catalogStub);
    const validation = validator.validateWithSnapshot(
      {
        version: '1.0',
        product: {
          name: 'Globos',
          shortDescription: null,
          category: {
            name: 'Látex Estándar',
            slug: 'latex-estandar',
            reason: 'Categoría hoja.',
          },
          reason: 'Prueba.',
        },
        variantAxis: { attributeName: 'Material', reason: 'Eje.' },
        attributes: [
          {
            name: 'Material',
            value: null,
            type: 'TEXTO',
            status: 'needs_confirmation',
            confidence: 'low',
            source: 'agent_inference',
            reason: 'Falta.',
          },
        ],
        variants: [],
        presentations: [],
        unknowns: [],
      },
      snapshot,
    );
    expect(validation.ok).toBe(true);
    const state = new ProposalStateValidatorService(catalogStub);
    state.recalculate(validation.proposal!, snapshot);
    const current: ImportadorDraft = {
      ...draft,
      id: 'imp_decision',
      structuredProposal: validation.proposal,
    };
    const fakeStore = {
      get: async () => current,
      updateStructuredProposal: async (
        _id: string,
        mutator: (proposal: NonNullable<ImportadorDraft['structuredProposal']>) => void,
      ) => {
        mutator(current.structuredProposal!);
        return current;
      },
    };
    const decisionService = new ImportadorProposalService(
      fakeStore as unknown as ImportadorDraftStore,
      catalogStub,
      validator,
      new ProposalMergeService(),
      state,
    );

    await expect(
      decisionService.updateProduct('imp_decision', { categoryStatus: 'accepted' }),
    ).rejects.toThrow(/Material = Látex/);

    const material = current.structuredProposal!.attributes[0];
    material.value = 'Látex';
    material.status = 'accepted';
    material.valueExists = true;
    material.catalogValueId = 31;
    state.recalculate(current.structuredProposal!, snapshot);

    await expect(
      decisionService.updateProduct('imp_decision', { categoryStatus: 'accepted' }),
    ).resolves.toBeDefined();
    expect(current.structuredProposal?.product.category.status).toBe('accepted');
  });
});

describe('ImportadorProposalService.buildGenerationPrompt', () => {
  it('incluye el catálogo y los productos existentes en el prompt del agente', async () => {
    const service = new ImportadorProposalService(
      {} as ImportadorDraftStore,
      catalogStub,
      new ProposalValidatorService(catalogStub),
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
    );

    const prompt = await service.buildGenerationPrompt(draft, 'generate');

    expect(prompt).toContain('CATÁLOGO Y PRODUCTOS EXISTENTES');
    expect(prompt).toContain('CONTRATO JSON v1.0');
    expect(prompt).toContain('Nombre provisional: Producto');
  });
});
