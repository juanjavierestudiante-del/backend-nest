# Rate limiting de `/auth`, `/carrito` y `/pedidos`

## Límites de autenticación

| Endpoint | Límite | Ventana | Definido en |
| --- | --- | --- | --- |
| `POST /auth/login` | 10 | 15 min (`900_000`) | `@Throttle` en `auth.controller.ts` |
| `POST /auth/refresh` | 10 | 15 min (`900_000`) | `@Throttle` en `auth.controller.ts` |
| `POST /auth/register` | 10 | 1 h (`3_600_000`) | `@Throttle` en `auth.controller.ts` |
| `POST /auth/forgot-password` | 5 | 1 h (`3_600_000`) | `@Throttle` en `auth.controller.ts` |
| `POST /auth/reset-password` | 10 | 1 h (`3_600_000`) | `@Throttle` en `auth.controller.ts` |

## Bloqueo de cuenta

Además del límite por IP, `/auth/login` cuenta los fallos por cuenta. Al llegar a
`LOGIN_MAX_ATTEMPTS` (3 por defecto), la cuenta queda bloqueada durante
`LOGIN_LOCK_MINUTES` (15 por defecto) y responde `423 Locked` con `retryAfter`.
Un login correcto reinicia el contador. El CAPTCHA de Turnstile se valida antes de
tocar la base de datos y es obligatorio en producción (`CAPTCHA_ENABLED=true`).

## Límites del carrito y pedidos

| Endpoint | Límite | Ventana | Definido en |
| --- | --- | --- | --- |
| `GET /carrito` | 60 | 60 s (`60_000`) | `@Throttle` en `carrito.controller.ts` |
| `GET /carrito/count` | 120 | 60 s (`60_000`) | `@Throttle` en `carrito.controller.ts` |
| `POST /carrito/items` | 30 | 60 s (`60_000`) | `@Throttle` en `carrito.controller.ts` |
| `PATCH /carrito/items/:idDetalle` | 60 | 60 s (`60_000`) | `@Throttle` en `carrito.controller.ts` |
| `DELETE /carrito/items/:idDetalle` | 60 | 60 s (`60_000`) | `@Throttle` en `carrito.controller.ts` |
| `DELETE /carrito` | 10 | 60 s (`60_000`) | `@Throttle` en `carrito.controller.ts` |
| `POST /pedidos` | 20 | 1 h (`3_600_000`) | `@Throttle` en `pedidos.controller.ts` |

## Límite global

| Ámbito | Límite | Ventana | Definido en |
| --- | --- | --- | --- |
| (global, resto de rutas) | 100 | 60 s | `ThrottlerModule.forRoot` en `app.module.ts` |

El límite por ruta se aplica además del global, con clave por IP real + handler: dos rutas
distintas no comparten bucket aunque usen la misma IP. `DELETE /carrito` es el más restrictivo
porque vaciar el carrito es una operación poco frecuente y no debe usarse para sondear el
estado del servidor.

## IP real detrás de un proxy

`configureApp` hace `app.set('trust proxy', TRUST_PROXY)` (por defecto `1`), de modo que
`ThrottlerGuard` usa `req.ips[0]` / `req.ip` con la IP del cliente y no la del proxy. Si el
app queda detrás de varios saltos, ajustar `TRUST_PROXY` al número de proxies de confianza.

## Aviso: CGNAT móvil

Las operadoras móviles suelen usar **CGNAT**: muchos dispositivos comparten una única IP
pública. Con un límite **por IP**, un usuario legítimo puede recibir `429` porque otros
usuarios de su misma IP agotaron la cuota (por ejemplo, varios reintentos de login desde una
red corporativa o móvil).

Mitigaciones si aparece en producción:

- Subir el `limit` de `login`/`refresh` (p. ej. 20–30) manteniendo la ventana.
- Contar por `email` + IP, no solo por IP, en el handler de login.
- Backend de almacenamiento compartido (Redis) para que el límite sea consistente entre
  instancias; hoy el storage del throttler es en memoria por proceso.
- En caso de abuso dirigido, complementar con un captcha tras N fallos.

No es un bug: es el compromiso entre protección anti-fuerza-bruta y falsos positivos por IP
compartida.
