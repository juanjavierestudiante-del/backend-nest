# Despliegue en Render — Backend NestJS

Guía de preparación. No crea servicios, no modifica el panel de Render y no
contiene valores de producción.

## Servicio

| Campo | Valor |
| --- | --- |
| Tipo | Web Service (Node) |
| Repositorio | `backend-nest` |
| Rama | `master` |
| Región | Oregon |
| Root Directory | `.` (el repositorio backend es la raíz del servicio) |
| Runtime | Node 22 |
| Build Command | `corepack enable && corepack prepare pnpm@12.15.0 --activate && pnpm install --frozen-lockfile --prod=false && pnpm build` |
| Start Command | `node dist/main.js` (`pnpm start:prod` es equivalente) |
| Health Check Path | `/health` |

`pnpm build` ejecuta `prisma generate && nest build` y genera `dist/main.js`.
`start:prod` ejecuta `node dist/main.js`, que es el artefacto real verificado.

Si Render no expone `corepack`, usar como alternativa:

```bash
npm install -g pnpm@12.15.0 && pnpm install --frozen-lockfile && pnpm build
```

No hay `Dockerfile` en el backend; la estrategia prevista es el runtime Node
nativo de Render. Si más adelante se decide usar Docker, habrá que crear y
validar una imagen específica.

## Importador personal

No configurar `IMPORTADOR_ENABLED` en Render. Su valor predeterminado es
`false`; solo el literal `true` activa el importador y, además, el arranque se
rechaza si `NODE_ENV=production` e `IMPORTADOR_ENABLED=true`.

Sin la variable, `ImportadorModule` no se registra, no se inicia OpenCode, no se
crea `data/import-drafts` y `/admin/importador/*` responde 404. El build y el
start de Render no cambian.

## Variables de entorno

| Variable | Runtime | Producción | Notas |
| --- | --- | --- | --- |
| `NODE_ENV` | Sí | `production` | Deshabilita Swagger y activa validaciones de producción. |
| `PORT` | Sí | Inyectado por Render o `3000` | El proceso escucha en `0.0.0.0`. |
| `DATABASE_URL` | Sí | Cadena pooled de Neon | Debe incluir `sslmode=require`. |
| `DIRECT_URL` | Sí | Cadena directa de Neon | Prisma Migrate/CLI la usa para migrar, pero además `validateEnv` la exige para arrancar y `prisma.config.ts` la lee durante `prisma generate`: debe existir en build y runtime. |
| `JWT_SECRET` | Sí | Secreto de ≥32 caracteres | No versionar ni reutilizar el de desarrollo. |
| `FRONTEND_URL` | Sí | Origen exacto del frontend | Sin barra final ni comodines. |
| `COOKIE_SECURE` | Sí | `true` | Obligatorio en producción. |
| `COOKIE_SAMESITE` | Sí | `lax` o `none` según dominios | `none` exige `Secure=true`. |
| `COOKIE_PATH` | Sí si se usa Rewrite | `/api/auth` | Con el Rewrite `/api/*` del Static Site. Usar `/auth` solo si el navegador llama directamente a `https://<backend>.onrender.com/auth/*`. |
| `TRUST_PROXY` | Sí | `1` | Render está detrás de proxy. |
| `AUTH_THROTTLE_LIMIT` | No | `10` o el valor aprobado | Ventana de 15 minutos para login/refresh. |
| `PRISMA_TX_TIMEOUT_MS` | No | `5000` (default) o el valor aprobado | Límite de transacciones. |
| `PRISMA_TX_MAX_WAIT_MS` | No | `2000` (default) o el valor aprobado | Límite de adquisición de conexión. |
| `PRISMA_LOG_QUERIES` | No | `false` | Evitar logs SQL verbosos en producción. |
| `CLOUDINARY_CLOUD_NAME` | No | Según cuenta | Necesario para subir imágenes. |
| `CLOUDINARY_API_KEY` | No | Secreto | No versionar. |
| `CLOUDINARY_API_SECRET` | No | Secreto | No versionar. |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | No | Solo seed | No necesarios en runtime. |

`REDIS_URL` no tiene consumidor en el código actual. No debe añadirse a Render
salvo que otra herramienta lo requiera.

## Orden de despliegue

1. Confirmar que la rama `master` contiene los cambios consolidados.
2. Configurar las variables de entorno de runtime **y de build**: `DATABASE_URL`,
   `DIRECT_URL` y el resto de obligatorias deben existir también durante el build,
   porque `pnpm build` ejecuta `prisma generate` y `prisma.config.ts` lee
   `DIRECT_URL`.
3. Ejecutar las migraciones con `pnpm prisma:deploy` desde un entorno autorizado
   usando `DIRECT_URL`; no ejecutar migraciones automáticamente en cada arranque
   sin decisión explícita.
4. Desplegar y comprobar `/health`.
5. Comprobar `/users/health/ready`; debe responder `200` con `database: up`.
6. Probar login/refresh con el frontend real y verificar la cookie.

## Healthchecks

- `/health`: liveness canónico. No consulta Neon.
- `/users/health/ready`: readiness. Consulta la base con `SELECT 1` y timeout de
  2,5 s; responde `503` si no está lista.
- `/users/health`: liveness de compatibilidad.

Render debe usar `/health` como health check. La readiness no debe configurarse
como liveness si se quiere evitar que un fallo temporal de Neon reinicie el
servicio.

## CORS y cookies

El backend usa un origen exacto (`FRONTEND_URL`) con credenciales. No se debe
usar `*`.

### Esquema recomendado: mismo origen con Rewrite

Static Site:

| Source | Destination | Action |
| --- | --- | --- |
| `/api/*` | `https://<backend>.onrender.com/*` | Rewrite |
| `/*` | `/index.html` | Rewrite |

Frontend: `VITE_API_URL=/api`.

Backend:

```env
COOKIE_SECURE=true
COOKIE_SAMESITE=lax
COOKIE_PATH=/api/auth
```

Con este esquema el navegador considera la API same-origin, la cookie es
first-party y no depende de cookies de terceros.

`COOKIE_PATH=/auth` es solo para llamadas directas a la API
(`https://<backend>.onrender.com/auth/*`); no coincide con las rutas públicas
`/api/auth/*` del Rewrite.

No configurar `Domain` ni `Domain=.onrender.com`: `onrender.com` es un sufijo
público y la cookie debe ser host-only.

Ver `docs/configuracion.md` para la matriz completa.
