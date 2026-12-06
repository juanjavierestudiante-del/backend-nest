# Arquitectura del Sistema

Visión arquitectónica, patrones de diseño y flujo de datos del backend de Trinity Party (`backend-nest`).

---

## Visión General

El backend está construido con **NestJS 11** en **TypeScript** bajo modo estricto. Implementa una arquitectura modular donde cada dominio de negocio reside en un módulo aislado dentro de `src/modules/`. La persistencia y el modelado de datos se gestionan mediante **Prisma ORM 7** con adaptador serverless para **PostgreSQL en Neon**.

La lógica de negocio reside exclusivamente en los servicios (`*.service.ts`). Los controladores (`*.controller.ts`) reciben las peticiones HTTP, validan los datos mediante DTOs tipados (`class-validator`), delegan la ejecución al servicio correspondiente y devuelven la respuesta.

---

## Flujo General de Petición

El recorrido de cualquier petición HTTP en el backend sigue una secuencia estructurada de capas:

```mermaid
flowchart LR
    Cliente([Cliente HTTP / Frontend]) --> Middleware[Helmet / CORS / Pino Logger]
    Middleware --> ThrottlerGuard[ThrottlerGuard / Rate Limiting]
    ThrottlerGuard --> JwtAuthGuard[JwtAuthGuard / RBAC RolesGuard]
    JwtAuthGuard --> ValidationPipe[ValidationPipe (whitelist + transform)]
    ValidationPipe --> Controller[Controller (Rutas & Delegación)]
    Controller --> Service[Service (Lógica de Negocio)]
    Service --> PrismaService[Prisma Client (Driver Adapter Neon)]
    PrismaService --> NeonPostgres[(PostgreSQL en Neon - Triggers & Reglas)]
```

### Capas del Ciclo de Vida:
1. **Seguridad inicial**: `Helmet` configura cabeceras HTTP de protección y CORS restringe peticiones únicamente al origen `FRONTEND_URL`.
2. **Rate Limiting**: `ThrottlerGuard` evalúa el consumo por cliente (usando la IP real resuelta a través de `TRUST_PROXY`).
3. **Autenticación y Autorización**:
   - `JwtAuthGuard`: Protege todas las rutas por defecto; valida el token JWT Bearer. Rutas abiertas se marcan explícitamente con `@Public()`.
   - `RolesGuard`: Verifica si el rol del usuario autenticado (`ADMIN`, `EMPLEADO`, `CLIENTE`) coincide con los roles declarados en `@Roles(...)`.
4. **Validación de DTO**: `ValidationPipe` global con `whitelist: true`, `forbidNonWhitelisted: true` y `transform: true` sanitiza el payload antes de invocar el handler.
5. **Servicios y Transacciones**: Los servicios coordinan las operaciones y ejecutan transacciones interactivas (`prisma.$transaction`) cuando se requiere atomicidad.
6. **Base de Datos y Reglas SQL**: La base de datos en Neon cuenta con triggers PL/pgSQL que imponen reglas comerciales estrictas (integridad de listas de precio, unicidad de estados, SKU autogenerado, etc.).

---

## Flujo del Ciclo de Vida de Pedidos

El flujo de pedidos comprende la preparación desde el carrito de compras hasta su entrega final, asegurando la consistencia del inventario físico mediante bloqueos y estados inmutables.

```mermaid
sequenceDiagram
    autonumber
    actor Cliente
    actor Admin as Admin / Empleado
    participant Carrito as Módulo Carrito
    participant Pedidos as Módulo Pedidos
    participant Inventario as Inventario / Stock
    participant BD as Neon Postgres

    Note over Cliente,Carrito: Fase 1: Carrito de Compras
    Cliente->>Carrito: POST /carrito/items (agrega o suma cantidad)
    Carrito->>BD: SELECT ... FOR UPDATE (asegura y bloquea carrito)
    Carrito->>BD: Valida catálogo y existencias teóricas (sin reservar)
    Carrito->>BD: Guarda línea en carrito_detalle

    Note over Cliente,Pedidos: Fase 2: Creación de Pedido
    Cliente->>Pedidos: POST /pedidos (crear desde carrito)
    Pedidos->>BD: Transacción interactiva: Bloquea carrito del usuario
    Pedidos->>BD: Snapshot inmutable de nombres, SKUs y precios de catálogo
    Pedidos->>BD: Inserta Pedido (Estado: PENDIENTE) y PedidoDetalle
    Pedidos->>BD: Vacía carrito_detalle del usuario
    Pedidos-->>Cliente: Responde Pedido (PENDIENTE)

    Note over Admin,Inventario: Fase 3: Confirmación y Descuento de Stock
    Admin->>Pedidos: PATCH /pedidos/:id/confirmar
    Pedidos->>Inventario: Transacción con lockInventario (SELECT FOR UPDATE ordenado por id_variante)
    Inventario->>BD: Verifica que stockDisponible >= cantidad
    Inventario->>BD: Descuenta inventario físico y crea MovimientoInventario (Venta)
    Pedidos->>BD: Cambia estado de Pedido a CONFIRMADO (updateMany condicional)
    Pedidos-->>Admin: Pedido Confirmado

    Note over Admin,Pedidos: Fase 4: Entrega
    Admin->>Pedidos: PATCH /pedidos/:id/entregar
    Pedidos->>BD: Transición condicional a ENTREGADO con timestamp
    Pedidos-->>Admin: Pedido Entregado
```

### Cancelación de Pedidos:
- Si un pedido está **PENDIENTE**, tanto el cliente como el personal pueden cancelarlo (`PATCH /pedidos/:id/cancelar`); no requiere movimiento de inventario porque el stock nunca se descontó.
- Si un pedido está **CONFIRMADO**, solo `ADMIN` o `EMPLEADO` pueden cancelarlo: se adquiere el bloqueo ordenado `FOR UPDATE` sobre `inventario` y se registra un movimiento de `ReversionCancelacion` devolviendo el stock antes de marcar el pedido como `CANCELADO`.

---

## Concurrencia y Transacciones en la Base de Datos

Para evitar condiciones de carrera, doble gasto o actualizaciones perdidas (*lost updates*), el sistema implementa patrones estrictos a nivel de aplicación y motor:

1. **Bloqueo Ordenado de Inventario (`lockInventario`)**:
   Antes de leer o mutar el stock en confirmaciones, cancelaciones o ajustes manuales, se ejecuta SQL directo:
   ```sql
   SELECT id_variante FROM inventario
   WHERE id_variante IN ($1, $2, ...)
   ORDER BY id_variante
   FOR UPDATE
   ```
   Ordenar los identificadores de manera determinista previene bloqueos mutuos (*deadlocks*) cuando múltiples transacciones intentan reservar variantes idénticas simultáneamente.

2. **Serialización del Carrito (`asegurarYBloquearCarrito`)**:
   Las mutaciones del carrito (`POST /carrito/items`, `PATCH /carrito/items/:id`, creación de pedido) realizan `INSERT ... ON CONFLICT DO NOTHING` seguido de un `SELECT id_carrito FROM carrito WHERE id_usuario = $1 FOR UPDATE`. Esto garantiza que un usuario no pueda enviar dos peticiones concurrentes de carrito que generen inconsistencias en los totales o duplicidad de líneas.

3. **Transiciones Atómicas de Estado**:
   Los cambios de estado de pedido (`PENDIENTE` → `CONFIRMADO` → `ENTREGADO`) se ejecutan con `updateMany` condicional:
   ```ts
   const { count } = await tx.pedido.updateMany({
     where: { idPedido, estado: EstadoPedido.PENDIENTE },
     data: { estado: EstadoPedido.CONFIRMADO, ... },
   });
   if (count !== 1) throw new ConflictException('Transición inválida o pedido ya procesado.');
   ```

4. **Triggers y Reglas de Negocio en Neon**:
   La capa de base de datos (`prisma/migrations/20261018005402_reglas_negocio`) respalda la lógica con más de 20 reglas implementadas en triggers de PostgreSQL. Esto asegura que ninguna operación pueda violar restricciones comerciales (por ejemplo, variantes inactivas no admiten ventas, listas de precio principales no pueden ser desactivadas arbitrariamente, y los SKUs siguen el formato estricto `P00009-001`).

---

## Autenticación y Seguridad

- **Tokens JWT**:
  - **Access Token**: Se envía mediante la cabecera `Authorization: Bearer <token>`, con tiempo de expiración corto (por defecto 15 minutos).
  - **Refresh Token**: Se transmite exclusivamente a través de una cookie `httpOnly` (`SameSite` y `Secure` según entorno). En la base de datos se almacena **únicamente el hash criptográfico** del token.
  - **Rotación y Detección de Reuso**: En cada llamada a `POST /auth/refresh`, el token actual se invalida y se emite uno nuevo. Si se detecta un intento de uso de un refresh token revocado o ya consumido, se revocan automáticamente todas las sesiones activas del usuario por sospecha de compromiso.
- **Hasheo de Contraseñas**: Todas las credenciales se procesan con **Argon2id**; jamás se manipulan ni persisten en texto plano. El registro y el reset exigen una contraseña al menos intermedia (`PasswordStrengthService`).
- **CAPTCHA**: Login y registro validan un token de **Cloudflare Turnstile** antes de consultar la base. En producción es obligatorio (`CAPTCHA_ENABLED=true`).
- **Bloqueo por intentos**: Tras `LOGIN_MAX_ATTEMPTS` fallos la cuenta se bloquea `LOGIN_LOCK_MINUTES` minutos y responde `423 Locked` con `retryAfter`. Un login correcto limpia el contador.
- **Recuperación de contraseña**: `PasswordResetToken` guarda solo el SHA-256 de un token de un solo uso, con vencimiento configurable. Al restablecer se revocan todos los refresh tokens del usuario.
- **Auditoría de accesos**: `RegistroAcceso` guarda `INGRESO`, `SALIDA`, `INTENTO_FALLIDO` y `BLOQUEO` con usuario, email, IP, navegador, user-agent y fecha. Solo `ADMIN` puede consultarlo en `GET /admin/accesos`.
- **Protección Throttler**: Los endpoints sensibles a fuerza bruta (`/auth/login`, `/auth/refresh`, `/auth/register`, recuperación) cuentan con límites independientes configurables.

---

## Documentos Relacionados
- [Configuración de Variables](configuracion.md)
- [Catálogo de Endpoints de la API](api.md)
- [Políticas de Rate Limiting](rate-limiting.md)
- [Guía de Desarrollo](desarrollo.md)
