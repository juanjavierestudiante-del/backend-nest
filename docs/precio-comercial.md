# Precio comercial de presentaciones

## Motivación

Antes `precio_presentacion` solo guardaba `precio_unitario DECIMAL(12,4)`. Para una presentación `PACK` de 12 unidades con precio comercial Bs. 8.00, el unitario `8 / 12 = 0.6667` producía `0.6667 × 12 = 8.0004`, que al redondearse hacia arriba a Bs. 0.10 daba Bs. 8.10. El frontend bloqueaba ese precio para evitar el desfase.

Desde la migración `20261221000000_precio_comercial_presentacion`, el precio comercial es la fuente de verdad y el unitario es una referencia derivada.

## Modelo de datos

### `precio_presentacion`

- `precio_comercial DECIMAL(12,4) NOT NULL`: precio por paquete en `PACK`; precio por unidad en `UNIT`/`TIER`.
- `precio_unitario DECIMAL(12,4) NOT NULL`: referencia calculada por backend.
  - `PACK`: `precio_comercial / unidades_referencia`, `HALF_UP` a 4 decimales.
  - `UNIT`/`TIER`: igual a `precio_comercial`.
- Check agregado: `precio_comercial > 0` (se conserva el check previo `precio_unitario > 0`).

### `pedido_detalle`

- `precio_comercial DECIMAL(12,4) NULL`.
- `unidades_referencia INT NULL`.

Son nullable para no modificar pedidos históricos. Los pedidos creados desde esta versión guardan ambos snapshots. La UI usa `precio_comercial` + `unidades_referencia` cuando existen y cae a `precio_unitario` si son `NULL`.

## Backfill de la migración

Para cada fila existente de `precio_presentacion`:

- Si la presentación cumple la regla `PACK` (`unidades_referencia > 1`, `salto` y `minimo` múltiplos de `unidades_referencia`):
  `precio_comercial = precio_unitario × unidades_referencia`.
- En caso contrario:
  `precio_comercial = precio_unitario`.

Los precios efectivos existentes no cambian. La migración no toca filas de `pedido_detalle`.

## Reglas de cálculo

- Clasificación `PACK` compartida:
  backend `src/common/utils/presentacion-comercial.util.ts`; frontend `src/utils/presentacionVenta.ts`.
- Backend: `src/modules/pedidos/dinero.util.ts` (`calcularTotalLinea`).
- Frontend: `src/utils/dinero.ts` (`calcularTotalLinea`).
- Fórmula:
  - `PACK`: `ceil((cantidad / unidades_referencia) × precio_comercial, 0.10)`.
  - Resto: `ceil(cantidad × precio_comercial, 0.10)`.
- Se aplica un solo redondeo por línea. `cantidad` sigue expresándose en unidades físicas.
- Todo cálculo monetario usa `Prisma.Decimal` en backend y `decimal.js` en frontend; nunca aritmética binaria.

Ejemplos:

| Presentación | Precio comercial | Unitario de referencia | Total 1 presentación | Total 2 | Total 3 |
|---|---:|---:|---:|---:|---:|
| 12 unidades | Bs. 8.00 | Bs. 0.6667 | Bs. 8.00 (12 u) | Bs. 16.00 (24 u) | Bs. 24.00 (36 u) |
| 50 unidades | Bs. 25.00 | Bs. 0.5000 | Bs. 25.00 | Bs. 50.00 | Bs. 75.00 |
| 100 unidades | Bs. 37.00 | Bs. 0.3700 | Bs. 37.00 | Bs. 74.00 | Bs. 111.00 |
| 3 unidades | Bs. 10.00 | Bs. 3.3333 | Bs. 10.00 | Bs. 20.00 | Bs. 30.00 |

## API y compatibilidad

- Entradas admin nuevas: `precioComercial`.
  - Presentaciones: `precioComercial` (y `precioComercialPrincipal` en respuestas).
  - Precios de lista: `precioComercial` en creación/edición y respuesta.
- Transición legacy: si un cliente envía `precioPrincipal` o `precioUnitario` sin `precioComercial`, el backend lo interpreta como precio unitario. En `PACK` deriva `precio_comercial = precio_unitario × unidades_referencia` (comportamiento anterior); en el resto ambos coinciden. No usar esta rama para flujos nuevos.
- Catálogo público:
  - `PrecioListaPublicoDto` agrega `precioComercial`.
  - `precioReferencia` se llena desde `precio_comercial`.
  - `precioUnitario` sigue siendo la referencia unitaria.
  - `precioComercialDesde` del listado es el menor importe mínimo de compra activo de la lista principal: precio del paquete en `PACK` y `precioComercial × minimo` en `UNIT`/`TIER`. La tarjeta de tienda usa este campo.
  - `precioUnitarioDesde` se conserva por compatibilidad como el menor precio unitario de referencia.
- Carrito: `CarritoItemDto` agrega `precioComercial`; `presentacion` ya incluye `unidadesReferencia`.
- Pedidos: DTO agrega `precioComercial` y `unidadesReferencia` opcionales/nullable.
- Al cambiar `unidadesReferencia`, `salto` o `minimo` de una presentación con precio y sin enviar precio nuevo, el backend recalcula `precio_unitario` desde el `precio_comercial` existente.

## Archivos clave

- `prisma/schema.prisma`
- `prisma/migrations/20261221000000_precio_comercial_presentacion/migration.sql`
- `docs/schema-final.prisma`
- `src/common/utils/presentacion-comercial.util.ts`
- `src/modules/pedidos/dinero.util.ts`
- `src/modules/productos/productos.service.ts`
- `src/modules/catalogo/catalogo.service.ts`
- `src/modules/carrito/carrito.service.ts`
- `src/modules/pedidos/pedidos.service.ts`
- `src/modules/importador/publication/importador-publish.service.ts`
- Frontend: `src/utils/presentacionVenta.ts`, `src/utils/dinero.ts`, `src/components/admin/PresentacionEditor.tsx`, `src/components/admin/PreciosListaEditor.tsx`, `src/components/admin/importador/EstadoFichaPanel.tsx`.

## Estado operativo

- Migración aplicada con `pnpm exec prisma migrate deploy` el 2026-12-21 sobre la base configurada en `DIRECT_URL`.
- Verificación posterior: `precio_presentacion` tenía 24 filas, 0 con `precio_comercial` nulo o no positivo; `pedido_detalle` tenía 10 filas históricas con `precio_comercial` y `unidades_referencia` en `NULL`.
- Nota: `prisma migrate status` reportó una migración presente en la BD (`20261206120000_fase1_seguridad_auth`) que no está en `prisma/migrations` local; no se tocó ni se creó un archivo para ella. Tenerlo en cuenta al comparar historiales.
- Marketplace: `useMarketplaceProducto.ts` envía precios comerciales y geometría de presentaciones (`minimo`, `salto`, `unidadesReferencia`); el agente publica el importe mínimo de compra de la presentación activa más mínima, no el precio unitario de referencia.
