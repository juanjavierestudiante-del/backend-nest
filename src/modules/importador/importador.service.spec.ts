import type { ImportadorDraftStore } from './drafts/importador-draft.store.js';
import type { OpenCodeClient } from './opencode/opencode.client.js';
import type { ImportadorProposalService } from './proposals/importador-proposal.service.js';
import { ImportadorService } from './importador.service.js';
import type { OpenCodeManagerService } from './opencode/opencode.manager.js';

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
