import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaNeon } from '@prisma/adapter-neon';

export const DEFAULT_TX_TIMEOUT_MS = 5_000;
export const DEFAULT_TX_MAX_WAIT_MS = 2_000;

export type OpcionesTransaccion = { timeout: number; maxWait: number };

function leerEnteroPositivo(valor: unknown, porDefecto: number): number {
  if (valor === undefined || valor === null) return porDefecto;
  if (typeof valor === 'string' && valor.trim() === '') return porDefecto;
  const numero = typeof valor === 'number' ? valor : Number(valor);
  return Number.isFinite(numero) && numero > 0 ? numero : porDefecto;
}

/**
 * Interactive-transaction limits for this Prisma client. The defaults match
 * Prisma's own (5 s timeout / 2 s maxWait); the e2e environment raises them
 * because a hosted Neon branch can add noticeable latency to every query.
 */
export function resolverOpcionesTransaccion(config: ConfigService): OpcionesTransaccion {
  return {
    timeout: leerEnteroPositivo(
      config.get<unknown>('PRISMA_TX_TIMEOUT_MS'),
      DEFAULT_TX_TIMEOUT_MS,
    ),
    maxWait: leerEnteroPositivo(
      config.get<unknown>('PRISMA_TX_MAX_WAIT_MS'),
      DEFAULT_TX_MAX_WAIT_MS,
    ),
  };
}

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);
  private readonly logQueries: boolean;

  constructor(config: ConfigService) {
    const url = config.get<string>('DATABASE_URL');
    if (!url) throw new Error('DATABASE_URL is not set');

    // Query logging is on outside production, or when explicitly requested via
    // PRISMA_LOG_QUERIES=true (handy to profile a production-like boot).
    const logQueries =
      config.get<string>('NODE_ENV') !== 'production' ||
      config.get<string>('PRISMA_LOG_QUERIES') === 'true';

    // Neon via @prisma/adapter-neon. It builds its own WebSocket pool from the
    // config. connectionTimeoutMillis is generous so cold starts (Neon
    // scale-to-zero) don't fail on the first query.
    const adapter = new PrismaNeon({
      connectionString: url,
      connectionTimeoutMillis: 15_000,
      idleTimeoutMillis: 30_000,
      max: 5,
    });

    super({
      adapter,
      transactionOptions: resolverOpcionesTransaccion(config),
      log: logQueries
        ? [{ emit: 'event', level: 'query' }, 'warn', 'error']
        : ['warn', 'error'],
    });

    this.logQueries = logQueries;
  }

  async onModuleInit(): Promise<void> {
    if (this.logQueries) {
      // The generated PrismaClient widens $on to `never` when `log` is a runtime
      // value instead of a literal, so narrow it back to the query event shape.
      const onQuery = this.$on as unknown as (
        event: 'query',
        callback: (event: Prisma.QueryEvent) => void,
      ) => unknown;
      onQuery.call(this, 'query', (event) => {
        this.logger.debug(`${event.duration}ms ${event.query}`);
      });
    }
    await this.connectWithRetry();
  }

  /** Simple retry to tolerate Neon cold starts on the first connection. */
  private async connectWithRetry(attempts = 3, delayMs = 1_500): Promise<void> {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        await this.$queryRaw`SELECT 1`;
        this.logger.log('PostgreSQL (Neon) connected');
        return;
      } catch (error) {
        if (attempt === attempts) {
          this.logger.error(`PostgreSQL (Neon) connection failed after ${attempts} attempts`, error);
          throw error;
        }
        this.logger.warn(
          `PostgreSQL (Neon) attempt ${attempt}/${attempts} failed, retrying in ${delayMs}ms…`,
        );
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect().catch(() => undefined);
  }
}
