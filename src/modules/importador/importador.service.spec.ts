import type { ImportadorDraftStore } from './drafts/importador-draft.store.js';
import type { OpenCodeClient } from './opencode/opencode.client.js';
import type { ImportadorProposalService } from './proposals/importador-proposal.service.js';
import { ImportadorService } from './importador.service.js';
import type { OpenCodeManagerService } from './opencode/opencode.manager.js';
import type { ImportadorDraft } from './importador.types.js';

describe('ImportadorService bootstrap isolation', () => {
  const store = { recoverInterrupted: jest.fn(), mutate: jest.fn() };
  const manager = { isEnabled: jest.fn(), isStopping: jest.fn() };
  const client = {};
  const proposals = {};

  afterEach(() => jest.clearAllMocks());

  it('does not recover drafts when the manager is disabled', async () => {
    manager.isEnabled.mockReturnValue(false);
    const service = new ImportadorService(
      store as unknown as ImportadorDraftStore,
      manager as unknown as OpenCodeManagerService,
      client as OpenCodeClient,
      proposals as ImportadorProposalService,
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
      ingest: jest.fn(async () => ({
        detected: false,
        displayText: 'ok',
        proposal: null,
        error: null,
        warnings: [],
      })),
    };
    const service = new ImportadorService(
      store as unknown as ImportadorDraftStore,
      manager as unknown as OpenCodeManagerService,
      client as unknown as OpenCodeClient,
      proposals as unknown as ImportadorProposalService,
    );

    await service.sendMessage('imp_1', { text: 'Hola agente' });
    for (let i = 0; i < 20 && promptAndWait.mock.calls.length === 0; i += 1) {
      await new Promise((resolve) => setImmediate(resolve));
    }

    expect(proposals.buildCatalogContext).toHaveBeenCalledTimes(1);
    const prompt = promptAndWait.mock.calls[0]?.[0];
    expect(prompt?.text).toContain('[CONTEXTO DE CATÁLOGO (solo lectura)]');
    expect(prompt?.text).toContain('PRODUCTOS ACTIVOS DE PRUEBA');
    expect(prompt?.text).toContain('[MENSAJE DEL USUARIO]\nHola agente');
  });
});
