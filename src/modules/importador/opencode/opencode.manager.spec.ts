import { ConfigService } from '@nestjs/config';
import type { OpenCodeClient } from './opencode.client.js';
import { OpenCodeManagerService } from './opencode.manager.js';

describe('OpenCodeManagerService activation', () => {
  it('does not activate in development when IMPORTADOR_ENABLED is absent', () => {
    const client = { setEndpoint: jest.fn() };
    const manager = new OpenCodeManagerService(
      new ConfigService({ NODE_ENV: 'development' }),
      client as unknown as OpenCodeClient,
    );

    expect(manager.isEnabled()).toBe(false);
    expect(manager.getStatus().connected).toBe(false);
    expect(client.setEndpoint).not.toHaveBeenCalled();
  });

  it('does not activate with false even in development', () => {
    const client = { setEndpoint: jest.fn() };
    const manager = new OpenCodeManagerService(
      new ConfigService({ NODE_ENV: 'development', IMPORTADOR_ENABLED: false }),
      client as unknown as OpenCodeClient,
    );
    manager.onApplicationBootstrap();
    expect(manager.isEnabled()).toBe(false);
    expect(client.setEndpoint).not.toHaveBeenCalled();
  });

  it('marks shutdown state before stopping', async () => {
    const client = { setEndpoint: jest.fn(), clearEndpoint: jest.fn() };
    const manager = new OpenCodeManagerService(
      new ConfigService({ NODE_ENV: 'development', IMPORTADOR_ENABLED: false }),
      client as unknown as OpenCodeClient,
    );
    await manager.onModuleDestroy();
    expect(manager.isStopping()).toBe(true);
    expect(manager.getStatus().connected).toBe(false);
  });
});
