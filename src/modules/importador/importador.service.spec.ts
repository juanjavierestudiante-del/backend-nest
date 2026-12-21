import type { ImportadorDraftStore } from './drafts/importador-draft.store.js';
import type { OpenCodeClient } from './opencode/opencode.client.js';
import { ImportadorService } from './importador.service.js';
import type { OpenCodeManagerService } from './opencode/opencode.manager.js';
import type { ImportadorDraft, ImportadorRun } from './importador.types.js';
import type { CatalogContextService, CatalogSnapshot } from './proposals/catalog-context.service.js';
import { ImportadorProposalService } from './proposals/importador-proposal.service.js';
import { ProposalMergeService } from './proposals/proposal-merge.service.js';
import { ProposalStateValidatorService } from './proposals/proposal-state-validator.service.js';
import { ProposalValidatorService } from './proposals/proposal-validator.service.js';

describe('ImportadorService bootstrap isolation', () => {
  const store = { recoverInterrupted: jest.fn(), mutate: jest.fn() };
  const manager = { isEnabled: jest.fn(), isStopping: jest.fn() };
  const client = {};
  const proposals = {};
  const fichaApproval = {
    getDraftView: jest.fn(async (draft: ImportadorDraft) => ({
      ...draft,
      fichaState: {},
    })),
    syncApprovalAfterChange: jest.fn(),
  };

  afterEach(() => jest.clearAllMocks());

  it('does not recover drafts when the manager is disabled', async () => {
    manager.isEnabled.mockReturnValue(false);
    const service = new ImportadorService(
      store as unknown as ImportadorDraftStore,
      manager as unknown as OpenCodeManagerService,
      client as OpenCodeClient,
      proposals as ImportadorProposalService,
      fichaApproval as never,
    );
    await service.onApplicationBootstrap();
    expect(store.recoverInterrupted).not.toHaveBeenCalled();
  });

  it('recovers drafts only when the manager is enabled', async () => {
    manager.isEnabled.mockReturnValue(true);
    store.recoverInterrupted.mockResolvedValue(0);
    const service = new ImportadorService(
      store as unknown as ImportadorDraftStore,
      manager as unknown as OpenCodeManagerService,
      client as OpenCodeClient,
      proposals as ImportadorProposalService,
      fichaApproval as never,
    );
    await service.onApplicationBootstrap();
    expect(store.recoverInterrupted).toHaveBeenCalledTimes(1);
  });

  it('marks active runs as interrupted during graceful shutdown', async () => {
    manager.isEnabled.mockReturnValue(true);
    const run = {
      id: 'run_1',
      draftId: 'imp_1',
      status: 'running' as const,
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
    };
    const service = new ImportadorService(
      store as unknown as ImportadorDraftStore,
      manager as unknown as OpenCodeManagerService,
      client as OpenCodeClient,
      proposals as ImportadorProposalService,
      fichaApproval as never,
    );
    (service as unknown as { runs: Map<string, typeof run> }).runs = new Map([[run.id, run]]);
    await service.onModuleDestroy();
    expect(run.status).toBe('error');
    expect(run.error).toContain('servidor local se está cerrando');
    expect(store.mutate).toHaveBeenCalled();
  });
});

function newDraft(): ImportadorDraft {
  const now = new Date().toISOString();
  return {
    id: 'imp_1',
    name: 'Producto',
    initialMessage: 'Inicio',
    workMode: 'new',
    referenceProduct: null,
    originalProduct: null,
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
    fichaApproval: {
      status: 'not_approved',
      currentSnapshotId: null,
      approvedFingerprint: null,
      approvedAt: null,
      approvedBy: null,
    },
    approvedSnapshots: [],
    decisionHistory: [],
    activeRunId: null,
    lastError: null,
  };
}

describe('ImportadorService catalog context', () => {
  it('incluye el contexto de catálogo en el primer mensaje de una sesión nueva', async () => {
    let current = newDraft();
    const store = {
      get: jest.fn(async () => current),
      setSession: jest.fn(async (_id: string, sessionId: string) => {
        current = { ...current, sessionId, sessionRebuilt: false };
        return current;
      }),
      clearSession: jest.fn(async () => current),
      appendMessage: jest.fn(async () => current),
      setStatus: jest.fn(async () => current),
      mutate: jest.fn(
        async (
          _id: string,
          mutator: (draft: ImportadorDraft) => void,
        ): Promise<ImportadorDraft> => {
          mutator(current);
          return current;
        },
      ),
    };
    const manager = {
      isEnabled: () => true,
      isStopping: () => false,
      getStatus: () => ({
        enabled: true,
        managed: true,
        connected: true,
        starting: false,
        version: '1',
        agent: 'catalog-manager',
        model: 'provider/model',
        modelAvailable: true,
        vision: true,
        workspaceName: 'catalog-agent',
        lastError: null,
      }),
      getWorkspace: () => '/tmp/catalog-agent',
      getAgent: () => 'catalog-manager',
      getModel: () => 'provider/model',
    };
    const promptAndWait = jest.fn(
      async (_input: { sessionId: string; text: string; timeoutMs: number }) => ({
        text: 'ok',
        message: { type: 'assistant' },
      }),
    );
    const client = {
      getSession: jest.fn(),
      createSession: jest.fn(async () => ({ id: 'ses_1' })),
      promptAndWait,
    };
    const proposals = {
      buildCatalogContext: jest.fn(async () => 'PRODUCTOS ACTIVOS DE PRUEBA'),
      buildUserMessageContext: jest.fn(() => 'MODO Y FICHA ACTUAL DE PRUEBA'),
      prepareProposalResponse: jest.fn(async () => ({
        detected: false,
        displayText: 'ok',
        error: null,
        warnings: [],
        incoming: null,
        scope: 'all',
        catalogSnapshot: null,
      })),
      mergePreparedProposal: jest.fn((draft: ImportadorDraft) => ({
        detected: false,
        displayText: 'ok',
        proposal: draft.structuredProposal,
        error: null,
        warnings: [],
      })),
      ingest: jest.fn(async () => ({
        detected: false,
        displayText: 'ok',
        proposal: null,
        error: null,
        warnings: [],
      })),
      appendDecisionHistory: jest.fn(),
    };
    const fichaApproval = {
      getDraftView: jest.fn(async (draft: ImportadorDraft) => ({
        ...draft,
        fichaState: {},
      })),
      syncApprovalAfterChange: jest.fn(),
    };
    const service = new ImportadorService(
      store as unknown as ImportadorDraftStore,
      manager as unknown as OpenCodeManagerService,
      client as unknown as OpenCodeClient,
      proposals as unknown as ImportadorProposalService,
      fichaApproval as never,
    );

    await service.sendMessage('imp_1', { text: 'Hola agente' });
    for (let i = 0; i < 20 && promptAndWait.mock.calls.length === 0; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    expect(proposals.buildCatalogContext).toHaveBeenCalledTimes(1);
    const prompt = promptAndWait.mock.calls[0]?.[0];
    expect(prompt?.text).toContain('[CONTEXTO DE CATÁLOGO (solo lectura)]');
    expect(prompt?.text).toContain('PRODUCTOS ACTIVOS DE PRUEBA');
    expect(prompt?.text).toContain('MODO Y FICHA ACTUAL DE PRUEBA');
    expect(prompt?.text).toContain('[MENSAJE DEL USUARIO]\nHola agente');
  });
});

const runtimeSnapshot: CatalogSnapshot = {
  generatedAt: '2026-01-01T00:00:00.000Z',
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

const runtimeCatalogStub = {
  getSnapshot: async () => runtimeSnapshot,
  getFreshSnapshot: async () => runtimeSnapshot,
  buildPromptContext: async () => 'CATÁLOGO',
  findAttribute: (snap: CatalogSnapshot, name: string) =>
    snap.attributes.find((attribute) => attribute.name.toLowerCase() === name.toLowerCase()) ??
    null,
  findValue: () => null,
  findLeafCategory: (snap: CatalogSnapshot, name: string | null, slug: string | null) =>
    snap.categories.find(
      (category) => (slug && category.slug === slug) || (name && category.name === name),
    ) ?? null,
} as unknown as CatalogContextService;

function runtimeRaw(overrides: Record<string, unknown> = {}) {
  return {
    version: '1.0',
    product: {
      name: 'Globo original',
      shortDescription: null,
      category: null,
      reason: 'Prueba.',
    },
    variantAxis: { attributeName: 'Color', reason: 'Color.' },
    attributes: [],
    variants: [],
    presentations: [],
    unknowns: [],
    ...overrides,
  };
}

function baseRuntimeProposal() {
  const validator = new ProposalValidatorService(runtimeCatalogStub);
  const result = validator.validateWithSnapshot(runtimeRaw(), runtimeSnapshot);
  if (!result.ok || !result.proposal) throw new Error('propuesta base inválida');
  const proposal = result.proposal;
  proposal.product.status = 'edited';
  proposal.product.editedName = 'Globo humano';
  return proposal;
}

function createRuntimeStore(initial: ImportadorDraft) {
  const current = initial;
  const store = {
    get: jest.fn(async () => current),
    mutate: jest.fn(async (_id: string, mutator: (draft: ImportadorDraft) => void) => {
      mutator(current);
      current.revision += 1;
      current.updatedAt = new Date().toISOString();
      return current;
    }),
    appendDecisionHistory: jest.fn(
      (
        draft: ImportadorDraft,
        entry: {
          action: string;
          section: string;
          entityId?: string | null;
          status?: string | null;
          detail?: string | null;
        },
      ) => {
        draft.decisionHistory.push({
          id: `hist_${draft.decisionHistory.length + 1}`,
          at: new Date().toISOString(),
          ...entry,
        });
      },
    ),
  };
  return { store, current };
}

function fakeRun(draftId: string): ImportadorRun {
  return {
    id: 'run_1',
    draftId,
    status: 'running',
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
  };
}

function serviceForRun(input: {
  store: unknown;
  client: unknown;
  proposals: unknown;
  fichaApproval?: unknown;
}) {
  return new ImportadorService(
    input.store as ImportadorDraftStore,
    { isStopping: () => false } as unknown as OpenCodeManagerService,
    input.client as OpenCodeClient,
    input.proposals as ImportadorProposalService,
    (input.fichaApproval ?? {
      getDraftView: jest.fn(),
      syncApprovalAfterChange: jest.fn(),
    }) as never,
  );
}

function callExecuteRun(
  service: ImportadorService,
  draftId: string,
  run: ImportadorRun,
): Promise<void> {
  return (
    service as unknown as {
      executeRun: (input: {
        draftId: string;
        run: ImportadorRun;
        sessionId: string;
        promptText: string;
        files: Array<{ uri: string; name: string }>;
      }) => Promise<void>;
    }
  ).executeRun({
    draftId,
    run,
    sessionId: 'ses_1',
    promptText: 'prompt',
    files: [],
  });
}

describe('ImportadorService modos de creación y contexto seleccionado', () => {
  const snapshot = {
    idProducto: 42,
    nombre: 'Cortina Metálica 2m x 1m',
    slug: 'cortina-metalica-2m-x-1m',
    estado: 'Activo',
    descripcionCorta: 'Cortina brillante',
    descripcion: null,
    destacado: false,
    rating: null,
    metaTitulo: null,
    metaDescripcion: null,
    categoria: {
      idCategoria: 22,
      nombre: 'Cortinas Metálicas',
      slug: 'cortinas-metalicas',
      estado: 'Activo',
    },
    atributoPrincipal: {
      idAtributo: 1,
      nombre: 'Color',
      tipo: 'TEXTO' as const,
      unidad: null,
      tipoVisualizacion: 'color',
      estado: 'Activo',
    },
    atributos: [],
    variantes: [],
    presentaciones: [],
    listasPrecio: [],
    imagenes: [],
    capturadoEn: new Date().toISOString(),
  };

  function buildService(options: {
    storeCreate?: jest.Mock;
    getSnapshot?: jest.Mock;
    buildSeedProposal?: jest.Mock;
    current?: ImportadorDraft;
  }) {
    const current = options.current ?? newDraft();
    const store = {
      create:
        options.storeCreate ??
        jest.fn(async (name: string, initialMessage: string, opts: Record<string, unknown> = {}) => ({
          ...newDraft(),
          id: 'imp_created',
          name,
          initialMessage,
          ...opts,
        })),
      get: jest.fn(async () => current),
      setSession: jest.fn(async () => current),
      clearSession: jest.fn(async () => current),
      appendMessage: jest.fn(async () => current),
      setStatus: jest.fn(async () => current),
      mutate: jest.fn(async () => current),
    };
    const manager = {
      isEnabled: () => true,
      isStopping: () => false,
      getStatus: () => ({
        enabled: true,
        managed: true,
        connected: true,
        starting: false,
        version: '1',
        agent: 'catalog-manager',
        model: 'provider/model',
        modelAvailable: true,
        vision: true,
        workspaceName: 'catalog-agent',
        lastError: null,
      }),
      getWorkspace: () => '/tmp/catalog-agent',
      getAgent: () => 'catalog-manager',
      getModel: () => 'provider/model',
    };
    const productContext = {
      getActiveProductSnapshot:
        options.getSnapshot ?? jest.fn(async () => snapshot),
      buildSeedProposal:
        options.buildSeedProposal ??
        jest.fn(async () => baseRuntimeProposal()),
      searchActiveProducts: jest.fn(async () => [
        {
          idProducto: 42,
          nombre: snapshot.nombre,
          slug: snapshot.slug,
          categoria: snapshot.categoria,
          atributoPrincipal: 'Color',
        },
      ]),
    };
    const fichaApproval = {
      getDraftView: jest.fn(async (draft: ImportadorDraft) => ({
        ...draft,
        fichaState: {},
      })),
      syncApprovalAfterChange: jest.fn(),
    };
    const client = {
      getSession: jest.fn(),
      createSession: jest.fn(async () => ({ id: 'ses_1' })),
      promptAndWait: jest.fn(
        async (_input: { sessionId: string; text: string; timeoutMs: number }) => ({
          text: 'ok',
          message: { type: 'assistant' as const },
        }),
      ),
    };
    const proposals = {
      buildCatalogContext: jest.fn(async () => 'CATÁLOGO'),
      buildUserMessageContext: jest.fn(() => 'FICHA ACTUAL PERSISTIDA'),
      prepareProposalResponse: jest.fn(async () => ({
        detected: false,
        displayText: 'ok',
        error: null,
        warnings: [],
        incoming: null,
        scope: 'all',
        catalogSnapshot: null,
      })),
      mergePreparedProposal: jest.fn((draft: ImportadorDraft) => ({
        detected: false,
        displayText: 'ok',
        proposal: draft.structuredProposal,
        error: null,
        warnings: [],
      })),
    };
    const service = new ImportadorService(
      store as unknown as ImportadorDraftStore,
      manager as unknown as OpenCodeManagerService,
      client as unknown as OpenCodeClient,
      proposals as unknown as ImportadorProposalService,
      fichaApproval as never,
      undefined,
      undefined,
      productContext as never,
    );
    return { service, store, productContext, client, proposals, current };
  }

  it('crea un borrador en modo new sin consultar productos ni sembrar propuesta', async () => {
    const { service, store, productContext } = buildService({});
    const draft = await service.createDraft('Producto nuevo', 'Crea un producto');
    expect(draft.workMode).toBe('new');
    expect(productContext.getActiveProductSnapshot).not.toHaveBeenCalled();
    expect(store.create).toHaveBeenCalledWith('Producto nuevo', 'Crea un producto', {
      workMode: 'new',
    });
  });

  it('crea un borrador reference con snapshot persistido y sin sembrar propuesta', async () => {
    const { service, store, productContext } = buildService({});
    const draft = await service.createDraft('Inspirado', 'Usa como referencia', {
      mode: 'reference',
      productId: 42,
    });
    expect(draft.workMode).toBe('reference');
    expect(draft.referenceProduct).toEqual(snapshot);
    expect(draft.structuredProposal).toBeNull();
    expect(productContext.getActiveProductSnapshot).toHaveBeenCalledWith(42);
    expect(productContext.buildSeedProposal).not.toHaveBeenCalled();
    expect(store.create).toHaveBeenCalledWith('Inspirado', 'Usa como referencia', {
      workMode: 'reference',
      referenceProduct: snapshot,
      decisionHistory: [
        expect.objectContaining({
          action: 'draft_created_with_reference',
          entityId: '42',
        }),
      ],
    });
  });

  it('crea un borrador existing-copy con snapshot original y propuesta semilla', async () => {
    const seed = baseRuntimeProposal();
    const { service, store, productContext } = buildService({
      buildSeedProposal: jest.fn(async () => seed),
    });
    const draft = await service.createDraft('Copia', 'Edita la descripción', {
      mode: 'existing-copy',
      productId: 42,
    });
    expect(draft.workMode).toBe('existing-copy');
    expect(draft.originalProduct).toEqual(snapshot);
    expect(draft.structuredProposal).toBe(seed);
    expect(productContext.buildSeedProposal).toHaveBeenCalledWith(snapshot);
    expect(store.create).toHaveBeenCalledWith('Copia', 'Edita la descripción', {
      workMode: 'existing-copy',
      originalProduct: snapshot,
      structuredProposal: seed,
      decisionHistory: [
        expect.objectContaining({
          action: 'draft_created_from_existing_copy',
          entityId: '42',
        }),
      ],
    });
  });

  it('valida combinaciones de modo y productId', async () => {
    const { service } = buildService({});
    await expect(
      service.createDraft('Nuevo', '', { mode: 'new', productId: 42 }),
    ).rejects.toThrow(/no acepta un producto/);
    await expect(
      service.createDraft('Ref', '', { mode: 'reference' }),
    ).rejects.toThrow(/Selecciona un producto activo/);
    await expect(
      service.createDraft('Copia', '', { mode: 'existing-copy' }),
    ).rejects.toThrow(/Selecciona un producto activo/);
  });

  it('consulta productos activos mediante el servicio de contexto', async () => {
    const { service, productContext } = buildService({});
    const products = await service.searchProducts('cortina', 10);
    expect(productContext.searchActiveProducts).toHaveBeenCalledWith('cortina', 10);
    expect(products[0].idProducto).toBe(42);
  });

  it('incluye la ficha actual en mensajes posteriores de una sesión existente', async () => {
    const current = newDraft();
    current.id = 'imp_1';
    current.sessionId = 'ses_1';
    const { service, client, proposals } = buildService({ current });
    client.getSession.mockResolvedValue({
      id: 'ses_1',
      location: { directory: '/tmp/catalog-agent' },
    });
    await service.sendMessage('imp_1', { text: 'Ahora cambia solo la descripción' });
    for (let i = 0; i < 20 && client.promptAndWait.mock.calls.length === 0; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }
    const prompt = client.promptAndWait.mock.calls[0]?.[0];
    expect(proposals.buildUserMessageContext).toHaveBeenCalled();
    expect(prompt?.text).toContain('[CONTEXTO DE CATÁLOGO (solo lectura)]');
    expect(prompt?.text).toContain('CATÁLOGO');
    expect(prompt?.text).toContain('[MODO Y ESTADO ACTUAL DEL BORRADOR');
    expect(prompt?.text).toContain('FICHA ACTUAL PERSISTIDA');
    expect(prompt?.text).toContain('Ahora cambia solo la descripción');
    expect(proposals.buildCatalogContext).toHaveBeenCalledTimes(1);
  });
});

describe('ImportadorService executeRun concurrency and persistence failures', () => {
  it('re-fusiona la respuesta IA sobre ediciones humanas concurrentes dentro del lock', async () => {
    const initial = newDraft();
    initial.id = 'imp_1';
    initial.status = 'thinking';
    initial.activeRunId = 'run_1';
    initial.revision = 5;
    initial.structuredProposal = baseRuntimeProposal();
    const { store, current } = createRuntimeStore(initial);
    const proposals = new ImportadorProposalService(
      store as unknown as ImportadorDraftStore,
      runtimeCatalogStub,
      new ProposalValidatorService(runtimeCatalogStub),
      new ProposalMergeService(),
      new ProposalStateValidatorService(runtimeCatalogStub),
    );
    const originalPrepare = proposals.prepareProposalResponse.bind(proposals);
    let markStarted!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    jest
      .spyOn(proposals, 'prepareProposalResponse')
      .mockImplementation(async (text, messageId, scope) => {
        markStarted();
        await gate;
        return originalPrepare(text, messageId, scope);
      });
    const fichaApproval = {
      getDraftView: jest.fn(),
      syncApprovalAfterChange: jest.fn(),
    };
    const client = {
      promptAndWait: jest.fn(async () => ({
        text: `\`\`\`json\n${JSON.stringify(
          runtimeRaw({
            product: {
              name: 'Globo propuesto por IA',
              shortDescription: null,
              category: null,
              reason: 'IA.',
            },
          }),
        )}\n\`\`\``,
        message: { type: 'assistant' },
      })),
    };
    const service = serviceForRun({ store, client, proposals, fichaApproval });
    const run = fakeRun('imp_1');
    const execution = callExecuteRun(service, 'imp_1', run);
    await started;
    // Edición humana mientras la respuesta IA se está preparando/validando.
    current.structuredProposal!.product.editedName = 'Globo editado por humano';
    current.structuredProposal!.product.status = 'edited';
    current.revision += 1;
    release();
    await execution;
    expect(run.status).toBe('done');
    expect(current.structuredProposal?.product.editedName).toBe('Globo editado por humano');
    expect(current.structuredProposal?.product.status).toBe('edited');
    expect(current.structuredProposal?.product.pendingSuggestion?.name).toBe(
      'Globo propuesto por IA',
    );
    expect(current.status).toBe('idle');
    expect(current.activeRunId).toBeNull();
    expect(fichaApproval.syncApprovalAfterChange).toHaveBeenCalled();
  });

  it.each(['writeFile EIO: disco lleno', 'rename EACCES: permiso denegado'])(
    'propaga y persiste estado de error si falla la escritura final (%s)',
    async (failureMessage) => {
      const initial = newDraft();
      initial.id = 'imp_1';
      initial.status = 'thinking';
      initial.activeRunId = 'run_1';
      const { store, current } = createRuntimeStore(initial);
      let mutations = 0;
      store.mutate.mockImplementation(
        async (_id: string, mutator: (draft: ImportadorDraft) => void) => {
          mutations += 1;
          if (mutations === 1) {
            throw new Error(failureMessage);
          }
          mutator(current);
          current.revision += 1;
          return current;
        },
      );
      const proposals = {
        prepareProposalResponse: jest.fn(async () => ({
          detected: false,
          displayText: 'ok',
          error: null,
          warnings: [],
          incoming: null,
          scope: 'all',
          catalogSnapshot: null,
        })),
        mergePreparedProposal: jest.fn(() => ({
          detected: false,
          displayText: 'ok',
          proposal: initial.structuredProposal,
          error: null,
          warnings: [],
        })),
      };
      const client = {
        promptAndWait: jest.fn(async () => ({
          text: 'ok',
          message: { type: 'assistant' },
        })),
      };
      const service = serviceForRun({ store, client, proposals });
      const run = fakeRun('imp_1');
      await callExecuteRun(service, 'imp_1', run);
      expect(run.status).toBe('error');
      expect(run.error).toContain(failureMessage.split(':')[0]);
      expect(run.finishedAt).not.toBeNull();
      expect(mutations).toBe(2);
      expect(current.status).toBe('error');
      expect(current.activeRunId).toBeNull();
      expect(current.lastError).toContain(failureMessage.split(':')[0]);
      expect(
        current.messages.some(
          (message) =>
            message.role === 'system' && message.error?.includes(failureMessage.split(':')[0]),
        ),
      ).toBe(true);
    },
  );
});
