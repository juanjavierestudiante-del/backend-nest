import { ConfigService } from '@nestjs/config';
import {
  DEFAULT_TX_MAX_WAIT_MS,
  DEFAULT_TX_TIMEOUT_MS,
  resolverOpcionesTransaccion,
} from './prisma.service.js';

function config(valores: Record<string, unknown> = {}): ConfigService {
  return new ConfigService({ DATABASE_URL: 'postgresql://user:pass@host/db', ...valores });
}

describe('resolverOpcionesTransaccion', () => {
  const claves = ['PRISMA_TX_TIMEOUT_MS', 'PRISMA_TX_MAX_WAIT_MS'];
  const respaldo: Record<string, string | undefined> = {};

  beforeAll(() => {
    for (const clave of claves) {
      respaldo[clave] = process.env[clave];
      delete process.env[clave];
    }
  });

  afterAll(() => {
    for (const clave of claves) {
      if (respaldo[clave] === undefined) delete process.env[clave];
      else process.env[clave] = respaldo[clave];
    }
  });

  it('uses Prisma defaults (5 s / 2 s) when the variables are absent', () => {
    expect(resolverOpcionesTransaccion(config())).toEqual({ timeout: 5_000, maxWait: 2_000 });
    expect(DEFAULT_TX_TIMEOUT_MS).toBe(5_000);
    expect(DEFAULT_TX_MAX_WAIT_MS).toBe(2_000);
  });

  it('honours the configured values', () => {
    const opciones = resolverOpcionesTransaccion(
      config({ PRISMA_TX_TIMEOUT_MS: '30000', PRISMA_TX_MAX_WAIT_MS: '10000' }),
    );
    expect(opciones).toEqual({ timeout: 30_000, maxWait: 10_000 });
  });

  it('accepts the numeric values produced by the environment validation', () => {
    const opciones = resolverOpcionesTransaccion(
      config({ PRISMA_TX_TIMEOUT_MS: 30_000, PRISMA_TX_MAX_WAIT_MS: 10_000 }),
    );
    expect(opciones).toEqual({ timeout: 30_000, maxWait: 10_000 });
  });

  it.each(['', '   ', 'abc', '0', '-1', 'Infinity'])(
    'falls back to the defaults for an invalid value (%p)',
    (valor) => {
      const opciones = resolverOpcionesTransaccion(
        config({ PRISMA_TX_TIMEOUT_MS: valor, PRISMA_TX_MAX_WAIT_MS: valor }),
      );
      expect(opciones).toEqual({ timeout: 5_000, maxWait: 2_000 });
    },
  );
});
