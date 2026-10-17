import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaClient } from '@prisma/client';
import { PrismaNeon } from '@prisma/adapter-neon';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor(config: ConfigService) {
    const url = config.get<string>('DATABASE_URL');
    if (!url) throw new Error('DATABASE_URL is not set');

    // Neon via @prisma/adapter-neon. It builds its own WebSocket pool from the
    // config. connectionTimeoutMillis is generous so cold starts (Neon
    // scale-to-zero) don't fail on the first query.
    const adapter = new PrismaNeon({
      connectionString: url,
      connectionTimeoutMillis: 15_000,
      idleTimeoutMillis: 30_000,
      max: 5,
    });

    super({ adapter });
  }

  async onModuleInit(): Promise<void> {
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
