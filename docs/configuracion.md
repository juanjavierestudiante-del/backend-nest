# Configuración del Sistema

Guía completa de configuración de variables de entorno y opciones de runtime para el backend de Trinity Party (`backend-nest`).

El backend utiliza `@nestjs/config` con validación estricta al iniciar mediante `class-validator` y `class-transformer` (implementado en `src/config/env.validation.ts`). Si alguna variable obligatoria falta o no cumple el formato esperado, la aplicación no arrancará.

---

## Variables de Entorno

A continuación se listan todas las variables reconocidas por el sistema, obtenidas de `.env.example` y `src/config/env.validation.ts`.

| Variable | Obligatoria | Valor de ejemplo | Descripción |
| --- | --- | --- | --- |
| `DATABASE_URL` | Sí | `postgresql://USER:PASS@ep-xxxx-pooler.REGION.aws.neon.tech/neondb?sslmode=require&connect_timeout=15` | Cadena de conexión pooled (host con `-pooler`) utilizada en runtime por `PrismaService` mediante `@prisma/adapter-neon`. Debe incluir `sslmode=require`. |
| `DIRECT_URL` | Sí | `postgresql://USER:PASS@ep-xxxx.REGION.aws.neon.tech/neondb?sslmode=require` | Cadena de conexión directa (host sin `-pooler`) requerida por Prisma Migrate (`prisma migrate deploy` o `prisma migrate dev`). Debe incluir `sslmode=require`. |
| `FRONTEND_URL` | Sí | `http://localhost:5173` | Origen exacto del frontend (con protocolo y sin comodines ni barra final) utilizado para configurar CORS y la confianza de cookies. |
| `JWT_SECRET` | Sí | `super-secret-key-min-32-chars` | Secreto criptográfico utilizado para firmar y verificar tokens JWT de acceso y de refresco. |
| `GOOGLE_CLIENT_ID` | No | `your-google-oauth-web-client-id.apps.googleusercontent.com` | Client ID OAuth Web de Google. Debe coincidir con `VITE_GOOGLE_CLIENT_ID`. Si falta, `POST /auth/google` responde `503`. |
| `PORT` | No | `3000` | Puerto TCP en el que escucha el servidor HTTP de NestJS. Si no se especifica, usa el puerto `3000`. |
| `NODE_ENV` | No | `development` | Entorno de ejecución (`development`, `production`, `test`). En `production` se deshabilita Swagger y se ajustan formatos de logs. |
| `JWT_EXPIRES_IN` | No | `15m` | Tiempo de expiración del Access Token (header `Authorization: Bearer`). Formato `15m`, `1h`, `30s`. Si no se define, el valor por defecto es `15m`. |
| `JWT_REFRESH_EXPIRES_IN` | No | `7d` | Tiempo de vida del Refresh Token (cookie httpOnly). Formato `7d`, `24h`. Si no se define, el valor por defecto es `7d`. |
| `COOKIE_SECURE` | No | `false` | Indica si la cookie de refresh token requiere flag `Secure` (HTTPS). Debe ser `false` en desarrollo local y `true` en producción. |
| `COOKIE_SAMESITE` | No | `lax` | Política `SameSite` para la cookie de refresco (`lax`, `strict`, `none`). Regla estricta: `none` requiere obligatoriamente `COOKIE_SECURE=true`. |
| `COOKIE_PATH` | No | `/auth` | Path de la cookie de refresh. Debe empezar por `/`. En producción con Rewrite `/api/*` usar `/api/auth`; con llamadas directas a la API, `/auth`. |
| `TRUST_PROXY` | No | `1` | Número de saltos de proxy inverso de confianza (útil en plataformas como Render o balanceadores). Permite a `ThrottlerGuard` y Express obtener la IP real del cliente desde `X-Forwarded-For`. |
| `AUTH_THROTTLE_LIMIT` | No | `10` | Límite máximo de peticiones por cliente en una ventana de 15 minutos para `/auth/login` y `/auth/refresh`. Si no se define, usa `10`. |
| `PRISMA_TX_TIMEOUT_MS` | No | `5000` | Tiempo máximo de espera en milisegundos para una transacción interactiva de Prisma antes de abortar por timeout. Si no se define, usa `5000` (5 segundos). |
| `PRISMA_TX_MAX_WAIT_MS` | No | `2000` | Tiempo máximo en milisegundos que Prisma esperará para adquirir una conexión del pool para una transacción. Si no se define, usa `2000` (2 segundos). |
| `PRISMA_LOG_QUERIES` | No | `true` fuera de producción | Habilita el log detallado de consultas SQL de Prisma en stdout. Fuera de producción está activo; en producción está apagado salvo que se defina `PRISMA_LOG_QUERIES=true`. *(Nota: se lee directamente en `src/prisma/prisma.service.ts` y no pasa por la validación de `class-validator` en `src/config/env.validation.ts`)*. |
| `ADMIN_EMAIL` | No | — | Email del usuario administrador inicial para el script de seed (`prisma/seed.ts`). Si falta, el seed no crea usuario. Solo se usa en el seed, no en runtime. |
| `ADMIN_PASSWORD` | No | — | Contraseña del usuario administrador inicial para el script de seed (`prisma/seed.ts`). Se define en el entorno del seed y se hashea con Argon2; nunca se versiona. |
| `CLOUDINARY_CLOUD_NAME` | No | — | Cloud name de Cloudinary para el módulo de imágenes. Si falta, la subida de imágenes no está configurada. |
| `CLOUDINARY_API_KEY` | No | — | API key de Cloudinary. No versionar el valor real. |
| `CLOUDINARY_API_SECRET` | No | — | API secret de Cloudinary. No versionar el valor real. |

### Clasificación por uso

- **Runtime obligatorias:** `DATABASE_URL`, `DIRECT_URL`, `FRONTEND_URL`, `JWT_SECRET`. `DIRECT_URL` es obligatoria para arrancar (la valida `validateEnv`) y para el build (`prisma.config.ts` la lee en `prisma generate`), aunque las migraciones también la usen.
- **Runtime opcionales:** `PORT`, `NODE_ENV`, `JWT_EXPIRES_IN`, `JWT_REFRESH_EXPIRES_IN`, `GOOGLE_CLIENT_ID`, `COOKIE_SECURE`, `COOKIE_SAMESITE`, `COOKIE_PATH`, `TRUST_PROXY`, `AUTH_THROTTLE_LIMIT`, `PRISMA_TX_TIMEOUT_MS`, `PRISMA_TX_MAX_WAIT_MS`, `PRISMA_LOG_QUERIES`, `CLOUDINARY_*`.
- **Solo migraciones/CLI (además de runtime):** `DIRECT_URL`.
- **Solo seed:** `ADMIN_EMAIL`, `ADMIN_PASSWORD`.
- **Sin consumidor actual:** `REDIS_URL` no se usa en el código; puede eliminarse de los `.env` locales cuando se confirme que no hay otra herramienta que la lea.

---

## Configuración de Base de Datos en Neon

El proyecto no utiliza un PostgreSQL local: la base de datos se aloja en **Neon (PostgreSQL serverless)**.

### Pasos para configurar la conexión:
1. Crear una cuenta y proyecto en [neon.tech](https://neon.tech).
2. Crear una **rama de desarrollo** independiente (ej. `dev` o una rama por feature). **Nunca** conectar entornos locales directamente a la rama de producción.
3. En la sección **Connect** de la consola de Neon, copiar las dos cadenas de conexión:
   - **Pooled connection** (el host contiene `-pooler`): asígnala a `DATABASE_URL`.
   - **Direct connection** (el host no contiene `-pooler`): asígnala a `DIRECT_URL`.
4. Asegurar que ambas cadenas tengan el parámetro `sslmode=require` y, en `DATABASE_URL`, un tiempo de espera recomendado como `connect_timeout=15`.

> **Importante**:
> - `DATABASE_URL` utiliza `pg` / `@neondatabase/serverless` a través del adaptador `@prisma/adapter-neon` para soportar pooling y scale-to-zero.
> - `DIRECT_URL` es necesaria porque las migraciones de Prisma (`prisma migrate`) requieren conexiones TCP directas sin multiplexión de transacciones de poolers pgbouncer.

---

## Modos de Cookies por Entorno

La cookie que almacena el `refreshToken` se emite con `HttpOnly`, el `path`
definido por `COOKIE_PATH` (por defecto `/auth`) y `maxAge` derivado de
`JWT_REFRESH_EXPIRES_IN`. `Secure` y `SameSite` se configuran por entorno:

| Escenario | `COOKIE_SECURE` | `COOKIE_SAMESITE` | Requisito |
| --- | --- | --- | --- |
| Desarrollo local (`localhost:5173` → `localhost:3000`) | `false` | `lax` | Mismo sitio; no requiere HTTPS. |
| Producción con mismo sitio registrable (`app.dominio.com` + `api.dominio.com`) | `true` | `lax` | Ambos hosts comparten el dominio registrable; CORS exacto con credenciales. |
| Producción cross-site (`frontend.onrender.com` + `backend.onrender.com`) | `true` | `none` | Son sitios distintos; el navegador exige `Secure` y puede bloquear cookies de terceros. |
| Frontend y API en dominios completamente distintos | `true` | `none` | Verificar restricciones de cookies de terceros (Safari/iOS, modo incógnito). |

> `validateEnv` lanza un error al arrancar si `COOKIE_SAMESITE=none` no va
> acompañado de `COOKIE_SECURE=true`. En producción también exige `Secure=true`,
> `SameSite` explícito, `JWT_SECRET` de al menos 32 caracteres y un
> `FRONTEND_URL` que no sea localhost.

`COOKIE_PATH` debe coincidir con el path público por el que el navegador envía
la petición:

- Llamadas directas a la API: `/auth`.
- Rewrite `/api/*` del Static Site de Render hacia el backend: `/api/auth`.
  En ese caso el frontend usa `VITE_API_URL=/api`, todo queda en el mismo origen
  y `COOKIE_SAMESITE=lax` es suficiente.

`COOKIE_PATH` solo admite rutas absolutas de hasta 100 caracteres con segmentos
`[A-Za-z0-9._~-]`. Se rechazan `;`, `?`, `#`, `\`, `//`, los segmentos `.` y
`..`, los espacios y los caracteres de control.

En `*.onrender.com` cada subdominio es un sitio distinto a efectos de cookies,
porque `onrender.com` está en la Public Suffix List. Por eso la opción
recomendada es el Rewrite same-origin; la alternativa cross-site
`SameSite=None; Secure` depende de cookies de terceros y puede fallar en
Safari/iOS.

---

## Documentos Relacionados
- [Arquitectura del Sistema](arquitectura.md)
- [Guía de Desarrollo](desarrollo.md)
- [Políticas de Rate Limiting](rate-limiting.md)
- [Despliegue en Render](render.md)
