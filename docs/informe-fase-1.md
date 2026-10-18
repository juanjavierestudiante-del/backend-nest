# Informe Fase 1 — Backend de pedidos (Neon + Prisma 7 + NestJS)

Fecha: 2026-10-18
Autor: agente de IA (opencode)

## Objetivo
Llevar la Fase 1 del backend desde el schema comercial hasta los servicios de pedidos
probados contra una base real, avanzando por pasos con aprobación del usuario.

## Resumen de pasos

### PASO 0 — Port del schema
- `docs/schema-final.prisma` portado a `prisma/schema.prisma`.
- Migración `20261018004148_init_final_schema` (23 tablas) aplicada en Neon.
- Commit `810ee50`.

### PASO 1 — Migración de reglas de negocio
- `prisma/migrations/20261018005402_reglas_negocio/migration.sql` (~640 líneas, 6 bloques, 22 reglas).
- Dry-run con ROLLBACK vía psql: correcto, base intacta.
- Prueba de humo a–g: 8/8 con resultado esperado (branch desechable `test-reglas`, eliminada).

### PASO 2 — Suite SQL de reglas
- `prisma/tests/reglas_negocio.test.sql` con helpers `pg_temp.expect_fail`/`expect_ok`,
  `BEGIN ... ROLLBACK`, 10 casos.
- Resultado: 10/10 OK (branch `test-reglas-suite`, eliminada).
- Ejecución: `psql "$DIRECT_URL" -v ON_ERROR_STOP=1 -f prisma/tests/reglas_negocio.test.sql`.

### PASO 3 — Servicios NestJS
- Módulo `src/modules/pedidos/`:
  - `dinero.util.ts` — redondeo hacia arriba a 0.10 con `Prisma.Decimal` (sin float).
  - `dto/crear-pedido.dto.ts`, `dto/cancelar-pedido.dto.ts`, `dto/movimiento-manual.dto.ts`.
  - `pedidos.service.ts` — crear, confirmar, cancelar, entregar.
  - `inventario.service.ts` — movimiento manual de inventario.
  - `pedidos.module.ts`; registrado en `src/app.module.ts`.
- Alcance: solo services + DTOs (sin controllers), pedido se arma desde el carrito.
- Commit `01d19c8`.

### PASO 4 — Pruebas de integración real
- `test/jest-e2e.json`, `test/setup-e2e.ts`, `test/pedidos.integracion-spec.ts`.
- 11 escenarios Globos burbuja/foil contra branch desechable `test-pedidos`.
- Resultado: 11/11 OK. Commit `4e51f30`.

## Decisiones tomadas
- **SKU autogenerado**: formato `P00009-001` (`'P' || lpad(id,5) || '-' || lpad(ordinal,3)`);
  se rechaza el formato `GLO-0009-0001` del documento original.
- **Regla 16 vs 17**: la cascada de desactivación sí desactiva la lista principal;
  la regla 16 solo bloquea la desactivación manual.
- Todo se calcula en unidades físicas; nada se borra (salvo carrito).
- Stock solo se descuenta al **confirmar** el pedido.

## Hallazgos
- Tras `INSERT producto`, el `RETURNING` de Prisma devuelve `id_lista_principal = NULL`
  porque lo asigna un trigger `AFTER INSERT`; el servicio **debe releer** la fila.
- Limitación conocida: cancelar un pedido CONFIRMADO cuya variante luego quedó `Inactivo`
  falla (regla 22 no admite `ReversionCancelacion` sobre variante inactiva).

## Verificación
| Comando | Resultado |
|---|---|
| `pnpm lint` | OK |
| `pnpm build` | OK |
| `pnpm test` | 3/3 |
| `pnpm test:e2e` (contra branch) | 11/11 |

## Estado final
- Migración `20261018005402_reglas_negocio` aplicada en producción.
- Branch de pruebas `test-pedidos` eliminada.
- Commits: `810ee50`, `38d9448`, `01d19c8`, `4e51f30`.
- Sin commitear (artefactos de tooling, fuera de la fase):
  `skills-lock.json`, `.agents/skills/neon/`, `docs/`, `opencode.jsonc`.

## Pendiente / próximos pasos sugeridos
- Fase 2: controllers/endpoints HTTP para pedidos e inventario.
- Decidir si la suite de integración corre en CI con branch efímera automática.
