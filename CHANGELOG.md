# Historial de Cambios (CHANGELOG)

Registro cronológico de cambios, mejoras y correcciones realizadas en el repositorio de `backend-nest`, estructurado a partir del historial real de Git.

---

## [Sin versionar]

### Rendimiento: arquitectura híbrida Prisma + SQL nativo (2026-12-05)

Diagnóstico: con `EXPLAIN ANALYZE` las consultas ejecutan en 0,05–0,18 ms, pero cada
round trip local → Neon (`us-west-2`) cuesta ~180 ms. El cuello de botella eran las
sentencias encadenadas (round trips), no el SQL. Se mantiene Prisma para CRUD y se
pasó a SQL nativo (`Prisma.sql`) donde reduce sentencias.

| Endpoint | Antes | Después |
|---|---|---|
| `GET /entrega/configuracion` | 0,91–1,42 s (upsert) | 0,19–0,29 s (1 SELECT) |
| `GET /marcas` | 0,71–0,90 s (4 RTT) | 0,20–0,32 s (1 SQL) |
| `GET /entrega/puntos` | 0,70–0,83 s (4 RTT) | 0,18–0,19 s (1 SQL) |
| `GET /carrito` | ~413 ms (2 SQL) | ~180 ms (1 SQL) |
| `POST /carrito/items` | ~15 sentencias, ~2,7 s (est.) | 7 RTT, ~1,37 s |
| `PATCH /carrito/items/:id` | ~13 sentencias (est.) | 7 RTT, ~1,29 s |
| `POST /pedidos` | ~20 sentencias, ~3,6 s (est.) | 8 RTT, ~1,44 s |
| `PATCH /pedidos/:id/confirmar` | 13 + N variantes (est.) | 8 RTT, ~1,47 s, sin depender de N |
| `PATCH /pedidos/:id/cancelar` (CONFIRMADO) | 13 + N (est.) | 8 RTT, ~1,50 s |
| `PATCH /pedidos/:id/cancelar` (PENDIENTE) | ~11 (est.) | 5 RTT, ~0,99 s |
| `GET /productos/:slug` | 4 sentencias, ~0,54 s | 1 SQL, ~0,20–0,29 s |

- `perf(entrega)`: configuración sin `upsert` en el GET; puntos públicos en una sentencia con `LEFT JOIN LATERAL` y `meta.total`.
- `perf(marcas)`: listado público activo en una sola sentencia; se conserva Prisma para el CRUD.
- `perf(carrito)`: `GET /carrito` con imagen principal en la misma consulta; contexto de escritura (catálogo, precio, stock, línea y conteo) en una sola SQL.
- `perf(pedidos)`: carga del carrito en una SQL, `INSERT ... RETURNING` para pedido y detalle, DTO sin relectura; confirmar/cancelar con lock que devuelve el stock y movimientos + stock en una sola sentencia (`WITH ... UPDATE ... FROM (VALUES ...)`).
- `perf(catalogo)`: detalle público con variantes, imágenes y grilla lista × presentación × precio como JSON en una sola consulta.
- Validación: 258 pruebas unitarias, e2e de carrito, pedidos (incluye concurrencia, stock insuficiente, variantes duplicadas y regla 22) y catálogo ejecutadas contra una rama Neon desechable.

---

### Fase 6: Carrito de Compras y Rate Limiting (2026-11-14 a 2026-11-15)
- **Documentación y Seguridad**:
  - `docs(carrito)`: Registro de políticas de rate limits, configuración de Swagger y notas operativas (`7756c54`).
- **Testing**:
  - `test(carrito)`: Suite completa de pruebas e2e de integración con pedidos, concurrencia y validación de condiciones de carrera (`f916af1`).
- **Funcionalidades del Carrito**:
  - `feat(carrito)`: Endpoints de eliminación `DELETE /carrito/items/:idDetalle` y vaciado completo `DELETE /carrito` (`f36b99d`).
  - `feat(carrito)`: Ajuste de cantidad absoluta en líneas con `PATCH /carrito/items/:idDetalle` (`07276f2`).
  - `feat(carrito)`: Adición y suma de cantidades sobre líneas de catálogo con `POST /carrito/items` (`2d5880c`).
  - `feat(carrito)`: Creación del módulo de carrito, DTOs y endpoints de lectura `GET /carrito` y `GET /carrito/count` (`b12d7d8`).
  - `feat(auth)`: Creación automática del carrito al registrar un nuevo usuario con rol `CLIENTE` (`0622110`).
  - `refactor(carrito)`: Utilidades compartidas de bloqueo transaccional (`asegurarYBloquearCarrito`) y validación de disponibilidad de líneas (`1ef2573`).

---

### Fase 5: Catálogo Público, Productos, Variantes y Precios (2026-10-23 a 2026-10-31)
- **Catálogo Público**:
  - `feat(catalogo)`: Visualización de variante con listas de precios, asignación de SKU e imágenes (`ee82d33`).
  - `docs`: Documentación técnica de joins del catálogo público en `docs/catalogo-publico.md` (`47a3f03`).
  - `test`: Ampliación de cobertura de pruebas para reglas comerciales pendientes (`edf65b7`).
  - `feat(catalogo)`: Endpoints públicos de lectura y búsqueda de productos por slug (`cd9754c`).
- **Administración de Productos y Ciclo de Vida**:
  - `feat(productos)`: Activación, desactivación y reactivación en cascada de productos (`d8ba8cf`).
  - `chore(prisma)`: Soporte para timeouts y límites configurables en transacciones interactivas (`06e936e`).
  - `feat(variantes)`: CRUD, edición y ciclo de vida de variantes de producto (`d6d7d64`).
  - `docs`: Definición de reglas para listas y precios (`6740583`).
  - `feat(precios)`: Gestión de listas de precios y tarifas por presentación comercial (`61134c0`).
  - `feat(presentaciones)`: CRUD de presentaciones comerciales y regla de presentación principal (`07c737e`, `6ceebc0`).
  - `feat(productos)`: Gestión de atributos secundarios y validación del atributo principal (`ecd0e28`, `5d5db77`).
  - `feat(productos)`: CRUD administrativo de productos y reglas base (`f83d7b0`).
- **Entregas, Categorías, Marcas y Atributos**:
  - `feat(entrega)`: Unicidad case-insensitive y garantía de punto de recojo activo (`8455fce`).
  - `feat(atributos)`: CRUD de atributos globales y valores tipados (color/texto) (`e97114c`, `c76f4a4`).
  - `feat(marcas)`: Módulo de marcas, CRUD administrativo y listados públicos (`d131e43`).
  - `feat(categorias)`: Árbol jerárquico de categorías y validación de categorías hoja (`e84b963`).
  - `chore`: Retiro de servicios y contenedores en desuso (Redis, docker-compose) (`8367a42`, `fee5748`).

---

### Fase 2 a 4: Autenticación, Pedidos e Inventario (2026-10-18 a 2026-10-19)
- **Inventario**:
  - `feat(inventario)`: Registro de movimientos manuales (ajuste, merma), consulta de stock y bitácora histórica (`a40dd6f`).
- **Pedidos**:
  - `feat(pedidos)`: Flujo administrativo de confirmación con descuento de inventario y entrega (`407a79e`).
  - `feat(pedidos)`: Listado administrativo global de pedidos (`d3d4e54`).
  - `feat(pedidos)`: Cancelación de pedidos con reversión de inventario para confirmados (`72d48d3`).
  - `fix(pedidos)`: Prevención de doble envío y validación de múltiplos/mínimos (`3a87b6c`).
  - `feat(pedidos)`: Creación de pedidos a partir de las líneas del carrito (`69dc3c8`).
  - `feat(pedidos)`: Lectura de pedidos propios con validación de propiedad de cliente (`913a8d4`).
  - `fix(pedidos)`: Concurrencia de stock con `SELECT ... FOR UPDATE` ordenado y transiciones de estado condicionales (`c4c7e89`).
- **Autenticación y Seguridad**:
  - `feat(auth)`: Configuración dinámica de límite de rate limiting (`AUTH_THROTTLE_LIMIT`) (`2268d68`).
  - `feat(auth)`: Seed para creación de administrador inicial (`8f26cae`).
  - `feat(auth)`: Rate limiting en login, refresh y register (`0475af2`).
  - `fix(auth)`: Revocación de tokens de refresco al desactivar usuarios (`b3d0a33`).
  - `feat(auth)`: Refresh token rotado en cookie httpOnly, revocación y detección de reuso (`3d1e98d`).
  - `feat(auth)`: Control de acceso basado en roles (RBAC) con guardias y decorador `@Roles` (`fd87836`).
  - `feat(auth)`: Registro y autenticación local con Argon2 (`d83a0f7`).

---

### Fase 1: Port del Schema Comercial y Reglas de Base de Datos (2026-10-17)
- **Base de Datos y Reglas SQL**:
  - `feat(prisma)`: Port del schema comercial final con 23 tablas en Neon (`810ee50`).
  - `feat(db)`: Migración de reglas de negocio con triggers PL/pgSQL y SKU autogenerado (`38d9448`).
  - `fix(db)`: Permitir reversión de cancelación sobre variantes inactivas (`50efc77`).
- **Servicios Iniciales**:
  - `feat(pedidos)`: Lógica inicial de creación, confirmación y cálculo de dinero (`01d19c8`).
  - `test(pedidos)`: Pruebas de integración del flujo de pedidos contra bases efímeras en Neon (`4e51f30`).
  - `docs`: Documentación de reglas iniciales y port en `docs/informe-fase-1.md` (`e17b714`).
