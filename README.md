# backend-nest

Trinity Party REST API — NestJS + Prisma + Redis.

## Base de datos (Neon)

Usamos **Neon (PostgreSQL serverless)** en lugar de un Postgres local en Docker.

1. Crea un proyecto en [neon.tech](https://neon.tech).
2. Crea una **rama separada para desarrollo** (no trabajes sobre `main`/producción).
3. En el botón **Connect** copia las **dos** cadenas:
   - **Pooled** (host con `-pooler`) → `DATABASE_URL` (runtime).
   - **Direct** (host sin `-pooler`) → `DIRECT_URL` (migraciones).

Pégalas en `.env` (ver `.env.example`). Ambas deben llevar `sslmode=require`.

Reglas:
- `DATABASE_URL` (pooled) se usa en runtime vía driver adapter.
- `DIRECT_URL` (directa) se usa solo para `prisma migrate`.
- Nunca ejecutar `migrate dev` ni `migrate reset` contra la rama de producción.

## Setup

```bash
pnpm install
docker compose up -d          # solo Redis
pnpm exec prisma migrate deploy
pnpm start:dev
```
