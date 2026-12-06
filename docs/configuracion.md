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
| `PORT` | No | `3000` | Puerto TCP en el que escucha el servidor HTTP de NestJS. Si no se especifica, usa el puerto `3000`. |
| `NODE_ENV` | No | `development` | Entorno de ejecución (`development`, `production`, `test`). En `production` se deshabilita Swagger y se ajustan formatos de logs. |
| `JWT_EXPIRES_IN` | No | `15m` | Tiempo de expiración del Access Token (header `Authorization: Bearer`). Formato `15m`, `1h`, `30s`. Si no se define, el valor por defecto es `15m`. |
| `JWT_REFRESH_EXPIRES_IN` | No | `7d` | Tiempo de vida del Refresh Token (cookie httpOnly). Formato `7d`, `24h`. Si no se define, el valor por defecto es `7d`. |
| `COOKIE_SECURE` | No | `false` | Indica si la cookie de refresh token requiere flag `Secure` (HTTPS). Debe ser `false` en desarrollo local y `true` en producción. |
| `COOKIE_SAMESITE` | No | `lax` | Política `SameSite` para la cookie de refresco (`lax`, `strict`, `none`). Regla estricta: `none` requiere obligatoriamente `COOKIE_SECURE=true`. |
| `TRUST_PROXY` | No | `1` | Número de saltos de proxy inverso de confianza (útil en plataformas como Render o balanceadores). Permite a `ThrottlerGuard` y Express obtener la IP real del cliente desde `X-Forwarded-For`. |
| `AUTH_THROTTLE_LIMIT` | No | `10` | Límite máximo de peticiones por cliente en una ventana de 15 minutos para `/auth/login` y `/auth/refresh`. Si no se define, usa `10`. |
| `LOGIN_MAX_ATTEMPTS` | No | `3` | Cantidad de intentos fallidos que bloquean temporalmente la cuenta. Por defecto `3`. |
| `LOGIN_LOCK_MINUTES` | No | `15` | Minutos que dura el bloqueo de la cuenta. Por defecto `15`. |
| `CAPTCHA_ENABLED` | No | `false` | Activa la verificación de Cloudflare Turnstile en login y registro. En producción es obligatorio y se activa por defecto. |
| `TURNSTILE_SECRET_KEY` | Condicional | `0x...` | Secreto de Turnstile. Obligatorio si `CAPTCHA_ENABLED=true`. |
| `PASSWORD_RESET_TTL_MINUTES` | No | `30` | Vigencia del enlace de recuperación de contraseña. Por defecto `30`. |
| `RESEND_API_KEY` | No | `re_...` | API key de Resend para enviar el enlace de recuperación. Sin ella, el enlace se escribe en el log solo en desarrollo. |
| `MAIL_FROM` | No | `Trinity Party <no-reply@tudominio.com>` | Remitente verificado en Resend. |
| `PRISMA_TX_TIMEOUT_MS` | No | `15000` | Tiempo máximo de espera en milisegundos para una transacción interactiva de Prisma antes de abortar por timeout. Por defecto `15000` (15 segundos). |
| `PRISMA_TX_MAX_WAIT_MS` | No | `10000` | Tiempo máximo en milisegundos que Prisma esperará para adquirir una conexión del pool para una transacción. Por defecto `10000` (10 segundos). |
| `PRISMA_LOG_QUERIES` | No | `true` | Habilita el log detallado de consultas SQL de Prisma en stdout. En desarrollo está activo por defecto. *(Nota: se lee directamente en `src/prisma/prisma.service.ts` y no pasa por la validación de `class-validator` en `src/config/env.validation.ts`)*. |
| `ADMIN_EMAIL` | No | `admin@example.com` | Email del usuario administrador inicial para el script de seed (`prisma/seed.ts`). Opcional; si falta, el seed no crea usuario. |
| `ADMIN_PASSWORD` | No | `SuperSecurePassword123!` | Contraseña del usuario administrador inicial para el script de seed (`prisma/seed.ts`). Se hashea con Argon2. |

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

La cookie que almacena el `refreshToken` tiene configuraciones recomendadas según la arquitectura de despliegue:

- **Desarrollo local** (Frontend en `localhost:5173`, Backend en `localhost:3000`):
  ```env
  COOKIE_SECURE=false
  COOKIE_SAMESITE=lax
  ```
- **Producción con dominios compartidos** (ej. `app.midominio.com` y `api.midominio.com`):
  ```env
  COOKIE_SECURE=true
  COOKIE_SAMESITE=lax
  ```
- **Producción con dominios cruzados / distintos** (ej. Frontend en Vercel/Netlify y Backend en `*.onrender.com`):
  ```env
  COOKIE_SECURE=true
  COOKIE_SAMESITE=none
  ```

> La función `validateEnv` lanzará un error crítico al inicio si detecta `COOKIE_SAMESITE=none` sin `COOKIE_SECURE=true`.

---

## Documentos Relacionados
- [Arquitectura del Sistema](arquitectura.md)
- [Guía de Desarrollo](desarrollo.md)
- [Políticas de Rate Limiting](rate-limiting.md)
