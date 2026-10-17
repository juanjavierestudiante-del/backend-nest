import 'dotenv/config';
import { defineConfig, env } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'pnpm exec tsx prisma/seed.ts',
  },
  datasource: {
    // Direct (non-pooler) connection — only used by `prisma migrate` / CLI.
    url: env('DIRECT_URL'),
  },
});
