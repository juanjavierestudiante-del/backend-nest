# AGENTS.md

Guía para agentes de IA y colaboradores de este proyecto. Léela antes de tocar código.

## Proyecto
Backend **API REST** (`backend-nest`), parte de `web6.0`.

## Stack (decidido, no cambiar sin consultar)
- **Gestor de paquetes**: pnpm (nunca npm ni yarn)
- **Framework**: NestJS con TypeScript en modo estricto
- **Base de datos**: PostgreSQL en Neon (serverless), con rama separada para desarrollo
- **ORM**: Prisma
- **Auth**: JWT (access 15m + refresh 7d con rotación), Passport, Argon2
- **Docs**: Swagger en `/docs` (solo fuera de producción)
- **Logs**: nestjs-pino
- **Tests**: Jest + Supertest
- **Calidad**: ESLint + Prettier + Husky + lint-staged
- **Runtime**: Node 22+

## Estructura
```
src/
  common/{guards,decorators,filters,interceptors}
  config/
  modules/
    auth/
    users/
  prisma/
prisma/        # schema.prisma y migraciones
test/          # e2e
```
- Cada funcionalidad nueva va en su propio módulo dentro de `src/modules/`.
- Usar el Nest CLI (`nest g ...`) para generar módulos, controladores y servicios.
- Lógica de negocio en services; los controllers solo reciben, validan y delegan.

## Comandos
```bash
pnpm install              # instalar dependencias
pnpm start:dev            # desarrollo con hot reload
pnpm build                # compilar
pnpm test                 # tests unitarios
pnpm test:e2e             # tests e2e
pnpm lint                 # lint
pnpm exec prisma migrate dev --name <nombre>   # nueva migración
pnpm exec prisma generate                      # regenerar cliente
```

## Seguridad (obligatorio)
- Nunca commitear secretos. `.env` va en `.gitignore`; mantener `.env.example` sin valores reales.
- Validar variables de entorno al arrancar (`@nestjs/config`); fallar si falta alguna.
- `helmet`, CORS restringido por `CORS_ORIGIN` y rate limiting (`@nestjs/throttler`) siempre activos.
- `ValidationPipe` global con `whitelist`, `forbidNonWhitelisted` y `transform`.
- Contraseñas con **Argon2**; jamás guardarlas ni loguearlas en texto plano.
- **Access token**: header `Authorization: Bearer`, vida de 15 minutos.
- **Refresh token**: cookie `httpOnly` + `secure` + `sameSite`, guardado **hasheado** en BD, **rotado en cada uso** y revocable.
- Autorización por roles (RBAC) con guards. Todas las rutas son privadas por defecto; las públicas se marcan con `@Public()`.
- No exponer `passwordHash`, `tokenHash` ni datos internos en las respuestas (usar DTOs de salida).
- No loguear tokens, cookies ni contraseñas.

## Convenciones de código
- TypeScript estricto: prohibido `any` salvo justificación en comentario.
- DTOs con `class-validator` para toda entrada; documentarlos con decoradores de Swagger.
- Nombres de archivos en kebab-case (`create-user.dto.ts`); clases en PascalCase.
- Código y comentarios técnicos en inglés; mensajes de commit en inglés.
- Preferir funciones pequeñas y con una sola responsabilidad.
- Manejar errores con excepciones de Nest (`NotFoundException`, etc.) y un filtro global.

## Base de datos
- Todo cambio de esquema pasa por una migración de Prisma; nunca editar la BD a mano.
- Usar `DATABASE_URL` (pooled, host con `-pooler`) en runtime y `DIRECT_URL` (directa, sin `-pooler`) para migraciones.
- Las URLs deben incluir `sslmode=require`.
- Nunca ejecutar `migrate dev` ni `migrate reset` contra la rama de producción.
- No hay Postgres local: la base de datos vive en Neon.
- Modelos base: `Usuario` (`id_usuario`, `email`, `passwordHash` con Argon2, `rol` ADMIN/EMPLEADO/CLIENTE, `estado`, …) y `RefreshToken` (`idUsuario` FK Restrict, `tokenHash`, `expiresAt`, `revokedAt`, `createdAt`).
- El schema completo está en `prisma/schema.prisma`; la fuente de reglas en `docs/schema-final.prisma`.
- Nunca ejecutar `prisma migrate reset` sin confirmación.

## Decisiones de API
- `PATCH /admin/productos/:id/presentaciones/:idPresentacion` con `principal: true` cuando ya existe otra presentación principal activa responde `409`: no desmarca la anterior ni la reemplaza.
- La lista de precio principal no se renombra ni se desactiva: solo se puede cambiar su `orden`. Renombrarla responde `409` y desactivarla responde `409` mientras el producto no esté Inactivo.
- El `PATCH` de una lista secundaria solo modifica esa lista; nunca altera la principal.
- No se puede quitar (desactivar) el precio de la lista principal de una presentación activa: el servicio lo prevalida y responde `409` con un mensaje claro; el trigger diferido queda como red de seguridad.
- Única excepción a "sin borrados físicos": `DELETE /carrito/items/:idDetalle` y `DELETE /carrito` solo borran filas de `carrito_detalle`; nunca la fila `carrito` ni datos de catálogo. Vaciar es idempotente y responde `200` con el carrito vacío aunque ya lo estuviera.

## Precio comercial de presentaciones
- **Fuente de verdad:** `precio_presentacion.precio_comercial DECIMAL(12,4)`. En presentaciones `PACK` es el precio por paquete; en `UNIT`/`TIER` es el precio por unidad. Nunca reconstruir el precio comercial multiplicando un precio unitario redondeado.
- `precio_presentacion.precio_unitario DECIMAL(12,4)` se conserva como referencia derivada: para `PACK` es `precio_comercial / unidades_referencia` redondeado `HALF_UP` a 4 decimales; para el resto es igual al comercial. Se recalcula al escribir el precio y al cambiar la geometría de una presentación existente.
- Clasificación `PACK` compartida (backend en `src/common/utils/presentacion-comercial.util.ts`, frontend en `presentacionVenta.ts`): `unidadesReferencia > 1` y `salto` y `minimo` múltiplos de `unidadesReferencia`.
- Totales (`src/modules/pedidos/dinero.util.ts` y `frontend/src/utils/dinero.ts`): `PACK = ceil((cantidad / unidadesReferencia) × precioComercial, 0.10)`; resto `ceil(cantidad × precioComercial, 0.10)`. Un solo redondeo por línea. Nunca usar aritmética binaria para dinero.
- La API admin recibe `precioComercial` (nuevo) y mantiene `precioPrincipal`/`precioUnitario` legacy por transición: en `PACK`, el legacy se interpreta como precio unitario y se deriva `precioComercial = precioUnitario × unidadesReferencia`; para el resto ambos coinciden. Las respuestas exponen `precioComercial`/`precioComercialPrincipal` además de la referencia unitaria.
- **Pedidos:** `pedido_detalle` tiene `precio_comercial` y `unidades_referencia` nullable para instantáneas nuevas; los pedidos históricos conservan esos campos en `NULL` y no se modifican. `crearPedido` guarda el comercial y `calcularTotalLinea` lo usa; `confirmarPedido` no recalcula precios.
- **Catálogo público:** `PrecioListaPublicoDto.precioComercial` y `precioReferencia` salen del comercial; `precioUnitario` queda como referencia. El listado expone `precioComercialDesde` como el menor importe mínimo de compra activo de la lista principal (precio del paquete en `PACK`; precio comercial × mínimo en `UNIT`/`TIER`). `precioUnitarioDesde` se conserva como compatibilidad con el menor precio unitario de referencia; la tienda muestra `precioComercialDesde`.
- Migración aplicada: `20261221000000_precio_comercial_presentacion` (agrega columnas, backfill de `precio_comercial` preservando precios, checks `> 0`). Detalle en `docs/precio-comercial.md`.
- El frontend ya no rechaza precios como `Bs. 8.00` por 12 unidades; `obtenerPrecioUnitarioEquivalente` solo calcula la referencia de 4 decimales. No reintroducir validaciones de representación exacta.

## Carrito
- `POST /carrito/items` **suma** unidades sobre la línea existente del par (variante, presentación) y valida la cantidad resultante, no solo el delta. `PATCH /carrito/items/:idDetalle` fija una cantidad **absoluta**.
- El stock se comprueba sin reservarlo: si la cantidad resultante supera el stock, `409`. La verdad final sigue siendo la confirmación del pedido.
- Topes: 50 líneas por carrito (`409` al crear una línea nueva) y 10 000 unidades por línea (`409`, aplicado en el servicio; los DTO no lo duplican).
- `GET /carrito` suma al total solo las líneas con `disponible=true`; las líneas con catálogo inválido o stock corto se devuelven marcadas (`disponible`, `stockSuficiente`, `motivo`) y **no se borran** automáticamente.
- El stock corto con catálogo válido sigue contando al total; solo las líneas inválidas quedan fuera.
- Carrito creado al registrar un CLIENTE y `ensure` perezoso para usuarios anteriores: la primera escritura hace `INSERT ... ON CONFLICT DO NOTHING` + `SELECT ... FOR UPDATE` (misma fila que serializa todas las mutaciones).

## Decisiones de base de datos
- SKU de variante con formato `P00009-001`, generado por trigger; la app envía `""`.
- Regla 22: una variante inactiva solo admite movimientos `Ajuste`, `Merma` y `ReversionCancelacion`.
- Tras `INSERT` en `producto`, el `RETURNING` no trae `id_lista_principal` (lo asigna un trigger `AFTER INSERT`): releer la fila.
- El stock lo escribe la aplicación (no hay trigger); `movimiento_inventario` es la bitácora. Siempre dentro de una transacción.
- Concurrencia de stock: antes de leer/escribir `inventario` en confirmar/cancelar/registrarMovimiento, el servicio bloquea las filas con `SELECT … FOR UPDATE` ordenado por `id_variante` (`$queryRaw` + `Prisma.sql`). Evita actualizaciones perdidas frente a dos peticiones simultáneas. Las transiciones de estado usan `updateMany` condicional por estado y exigen `count === 1`.
- Consultas: preferir `select` sobre `include` profundo, paginar las listas, evitar consultas dentro de bucles, y usar SQL crudo (`Prisma.sql`, nunca concatenando strings) solo con justificación (correctitud o mediciones).
- Los tests de integración exigen branch desechable (los triggers impiden borrar datos).
- Aplicar migraciones con `prisma migrate deploy`; nunca aceptar un reset en la base principal.
- Atributo color: un valor puede no tener `visualValue` (`null`); el frontend debe mostrarlo neutro.

## Rendimiento y SQL nativo
- La latencia dominante es el round trip a Neon (~180 ms desde local); el SQL ejecuta en <0,2 ms. Cada sentencia cuenta: `Promise.all` no paraleliza con `@prisma/adapter-neon`.
- Prisma para CRUD y consultas simples; `Prisma.sql` parametrizado cuando reduzca sentencias (lecturas de carrito/pedidos, confirmar/cancelar, listados públicos). Nunca `$queryRawUnsafe`.
- `GET /entrega/configuracion` es solo lectura (`findUnique`, defaults si falta); el `upsert` queda en el `PATCH` admin.
- Los listados públicos `GET /marcas` y `GET /entrega/puntos` usan una sola sentencia con `LEFT JOIN LATERAL` y `COUNT(*)` para devolver `meta.total` incluso con página vacía.
- `POST /pedidos` carga el carrito en una SQL y escribe pedido/detalle con `INSERT ... RETURNING`; no volver a introducir includes profundos ni relecturas.
- Confirmar/cancelar: el lock de inventario devuelve `stock_actual` (`SELECT ... FOR UPDATE`) y los movimientos + stock se aplican en una sola sentencia con `WITH ... UPDATE ... FROM (VALUES ...)`. No volver a hacer `inventario.update` por variante.
- `GET /carrito` y `GET /productos/:slug` resuelven en una sola consulta (imágenes y agregados JSON incluidos).
- Las mediciones se hacen con el log de queries de Prisma y reloj de pared; no confundir tiempo SQL con tiempo HTTP. Las pruebas de integración requieren rama desechable.

## Pendientes
- **Reducir sentencias en `registrarMovimientoManual`**: que el `SELECT … FOR UPDATE` devuelva el stock (evita relectura de `inventario`) y no releer el `movimiento` ni el `usuario` recién escritos.
- **Mover `InventarioService` a `src/modules/inventario/`**: hoy vive en `pedidos/` por ser compartido con el flujo de pedidos; separarlo cuando el módulo de inventario deje de depender de `PedidosModule`.
- **Filtro global de excepciones**: mapear errores de Prisma y `P0001` (triggers) a respuestas HTTP consistentes.
- **DTOs de salida para Swagger**: completar los `@ApiResponse` de todos los endpoints con sus DTOs de salida.
- **Índices por medición**: añadir índices solo tras medir con `EXPLAIN ANALYZE` (p. ej. `pedido(estado, fecha_creacion)`); no crearlos a ciegas.
- **Backfill de carritos para usuarios existentes**: script fuera del repo para crear la fila de `Carrito` de los CLIENTE registrados antes de la Fase 6; ejecutarlo primero en `dev2` y solo con OK explícito.
- **Carritos abandonados**: definir política de retención/limpieza de carritos sin actividad y su job programado (solo se pueden borrar líneas; la fila `carrito` no).
- **Fallback de imagen de variante**: cuando el producto no tenga imagen principal, usar la imagen de la variante; hoy `GET /carrito` devuelve `null`.
- **Job de limpieza de refresh tokens expirados**: añadir una tarea programada que borre (o marque) filas de `RefreshToken` con `expiresAt` en el pasado y `revokedAt` no nulo, para evitar crecimiento indefinido de la tabla.
- **Endpoint de cambio de contraseña**: exponer `POST /auth/password` (autenticado) que verifique la contraseña actual, aplique Argon2 a la nueva y revoque todos los refresh tokens del usuario.
- **Opciones de marcas**: `GET /admin/marcas/opciones` sin paginar (`idMarca`, `nombre`, solo activas) para selectores del frontend.
- **Atributos embebidos en producto**: incluir los atributos y sus valores en las respuestas de producto; no exponer un `GET /atributos` público.
- **Endpoint público de categorías con productos (Fase 5)**: exponer el listado/árbol público de categorías incluyendo sus productos.
- **Probar la cookie `SameSite=None` en Safari antes de lanzar**: validar el flujo de refresh en Safari/iOS cuando frontend y backend están en dominios separados (`COOKIE_SAMESITE=none` + `COOKIE_SECURE=true`); Safari puede bloquear cookies httpOnly cross-site.
- **Marketplace con precio comercial:** `useMarketplaceProducto.ts` envía `precioComercial`, `precioUnitario`, `minimo` y `salto`; el agente elige la presentación activa más mínima y publica su importe mínimo de compra (precio del paquete en `PACK`, total mínimo en `TIER`), nunca el unitario de referencia.
- **Cobertura e2e pendiente de la Fase 5**: `trg_producto_categoria_hoja` (insertar producto en categoría no hoja), cascada completa producto → variantes/listas/presentaciones/precios/atributos, y reglas 11, 12, 13, 14, 18, 21 y 22.
- **Cobertura pendiente de atributos**: `trg_producto_atributo_tipo`, `trg_producto_atributo_hijo_activo` y la pertenencia del valor al atributo principal de la variante.

## Git
- Commits pequeños con formato convencional: `feat:`, `fix:`, `chore:`, `docs:`, `test:`, `refactor:`.
- Un commit por cambio lógico.
- No reescribir el historial ni hacer `push --force`.
- No ejecutar `git init` (el repo ya existe).

## Tests
- Toda funcionalidad nueva incluye tests unitarios; los endpoints críticos (auth) incluyen e2e.
- Antes de dar una tarea por terminada deben pasar: `pnpm lint`, `pnpm build` y `pnpm test`.

## Reglas para el agente
- Lee este archivo al empezar cada sesión.
- No borres ni sobrescribas archivos existentes sin avisar.
- No instales dependencias fuera de las listadas sin explicar por qué.
- Ante una decisión ambigua, elige la opción más segura y explícala al final.
- Al terminar una tarea, informa qué comandos ejecutaste y cuáles pasaron o fallaron.
