# Catálogo de Endpoints de la API

Referencia completa de los endpoints REST expuestos por los controladores del backend de Trinity Party.

Para inspeccionar esquemas detallados de solicitud (*Request Body*), parámetros de consulta (*Query Params*) y esquemas de respuesta (*Response DTOs*), consulte la interfaz interactiva de **Swagger** disponible en:
> **URL local de Swagger**: [http://localhost:3000/docs](http://localhost:3000/docs) (habilitada únicamente fuera del entorno de producción).

Para las cuotas de peticiones permitidas por minuto o ventana de tiempo en cada endpoint, consulte [docs/rate-limiting.md](rate-limiting.md).

---

## Módulo: Autenticación (`/auth`)

Controlador: `src/modules/auth/auth.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `POST /auth/register` | Público | Registra una cuenta nueva con rol `CLIENTE`, valida la fuerza de la contraseña, genera un carrito inicial y emite tokens. |
| `POST /auth/login` | Público | Autentica con email, contraseña y token de Turnstile; bloquea la cuenta tras 3 intentos fallidos. Entrega access token y setea cookie de refresh token. |
| `POST /auth/forgot-password` | Público | Envía un enlace de recuperación si el correo existe. Siempre responde `204` para no revelar cuentas. |
| `POST /auth/reset-password` | Público | Valida un token de un solo uso y actualiza la contraseña. Revoca los refresh tokens del usuario. |
| `POST /auth/refresh` | Público | Rota el refresh token recibido vía cookie httpOnly y emite un nuevo access token. |
| `POST /auth/logout` | Público | Revoca el refresh token activo, registra la salida y limpia la cookie del navegador. |
| `GET /auth/me` | Autenticado (Cualquier rol) | Retorna los datos básicos y rol del usuario de la sesión actual. |

---

## Módulo: Auditoría de accesos (`/admin/accesos`)

Controlador: `src/modules/auditoria/access-log-admin.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /admin/accesos` | `ADMIN` | Lista los eventos `INGRESO`, `SALIDA`, `INTENTO_FALLIDO` y `BLOQUEO` con usuario, IP, navegador y fecha. Filtros: `page`, `limit`, `idUsuario`, `evento`, `desde`, `hasta`. |

---

## Módulo: Usuarios (`/users`)

Controlador: `src/modules/users/users.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /users/health` | Público | Endpoint de comprobación de salud del módulo de usuarios. |
| `GET /users/me` | Autenticado (Cualquier rol) | Obtiene el perfil completo del usuario autenticado. |

---

## Módulo: Catálogo Público (`/productos`)

Controlador: `src/modules/catalogo/catalogo.controller.ts`  
*Notas técnicas adicionales sobre joins en [docs/catalogo-publico.md](catalogo-publico.md).*

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /productos` | Público | Lista productos activos con paginación, filtros de búsqueda, marca y categoría. |
| `GET /productos/:slug` | Público | Obtiene el detalle público de un producto por su slug, incluyendo variantes, listas y presentaciones. |

---

## Módulo: Categorías (`/categorias` y `/admin/categorias`)

Controladores: `src/modules/categorias/categorias-public.controller.ts` y `src/modules/categorias/categorias-admin.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /categorias` | Público | Devuelve el árbol jerárquico público de categorías activas. |
| `GET /categorias/:slug` | Público | Obtiene el detalle de una categoría por slug. |
| `GET /admin/categorias` | `ADMIN`, `EMPLEADO` | Lista el árbol completo de categorías con estados y metadatos de administración. |
| `GET /admin/categorias/:id` | `ADMIN`, `EMPLEADO` | Obtiene el detalle administrativo de una categoría por su ID. |
| `POST /admin/categorias` | `ADMIN` | Crea una nueva categoría (con validación de jerarquía y slugs únicos). |
| `PATCH /admin/categorias/:id` | `ADMIN` | Actualiza nombre, slug, descripción o categoría padre. |
| `PATCH /admin/categorias/:id/estado` | `ADMIN` | Activa o desactiva una categoría y gestiona la cascada a subcategorías. |

---

## Módulo: Marcas (`/marcas` y `/admin/marcas`)

Controladores: `src/modules/marcas/marcas-public.controller.ts` y `src/modules/marcas/marcas-admin.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /marcas` | Público | Lista las marcas activas disponibles en el catálogo. |
| `GET /admin/marcas` | `ADMIN`, `EMPLEADO` | Lista todas las marcas con paginación y estado. |
| `POST /admin/marcas` | `ADMIN` | Da de alta una nueva marca con slug autogenerado o provisto. |
| `PATCH /admin/marcas/:id` | `ADMIN` | Modifica el nombre o datos de una marca existente. |
| `PATCH /admin/marcas/:id/estado` | `ADMIN` | Cambia el estado (activo/inactivo) de una marca. |

---

## Módulo: Atributos (`/admin/atributos`)

Controlador: `src/modules/atributos/atributos-admin.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /admin/atributos` | `ADMIN`, `EMPLEADO` | Lista los tipos de atributos configurados (ej. color, tamaño, material). |
| `GET /admin/atributos/:id/valores` | `ADMIN`, `EMPLEADO` | Lista los valores predefinidos asignados a un atributo específico. |
| `POST /admin/atributos` | `ADMIN` | Crea un nuevo atributo global indicando si es de tipo color o texto. |
| `POST /admin/atributos/:id/valores` | `ADMIN` | Añade un nuevo valor al catálogo del atributo (ej. código hexadecimal para color). |
| `PATCH /admin/atributos/:id` | `ADMIN` | Actualiza la definición o nombre del atributo. |
| `PATCH /admin/atributos/:id/estado` | `ADMIN` | Modifica el estado activo/inactivo del atributo. |
| `PATCH /admin/atributos/:id/valores/:idValor` | `ADMIN` | Modifica el nombre o valor visual (`visualValue`) de una opción de atributo. |
| `PATCH /admin/atributos/:id/valores/:idValor/estado` | `ADMIN` | Activa o desactiva un valor concreto de un atributo. |

---

## Módulo: Administración de Productos (`/admin/productos`)

Controladores en `src/modules/productos/`:
- `productos-admin.controller.ts`
- `productos-variantes-admin.controller.ts`
- `productos-presentaciones-admin.controller.ts`
- `productos-listas-precio-admin.controller.ts`
- `productos-atributos-admin.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /admin/productos` | `ADMIN`, `EMPLEADO` | Lista productos para administración con paginación y filtros de estado. |
| `GET /admin/productos/:id` | `ADMIN`, `EMPLEADO` | Obtiene el detalle de un producto por su ID incluyendo relaciones. |
| `POST /admin/productos` | `ADMIN` | Crea un producto base asignando categoría hoja y atributo principal. |
| `PATCH /admin/productos/:id` | `ADMIN` | Modifica atributos generales, marcas o categoría de un producto. |
| `PATCH /admin/productos/:id/estado` | `ADMIN` | Activa, desactiva o reactiva un producto y sus elementos dependientes. |
| `GET /admin/productos/:id/variantes` | `ADMIN`, `EMPLEADO` | Lista las variantes de stock y SKU asociadas al producto. |
| `POST /admin/productos/:id/variantes` | `ADMIN` | Crea una variante (el SKU se autogenera con formato `P00009-001`). |
| `PATCH /admin/productos/:id/variantes/:idVariante` | `ADMIN` | Actualiza propiedades o imágenes de una variante. |
| `PATCH /admin/productos/:id/variantes/:idVariante/estado` | `ADMIN` | Cambia el estado de una variante. |
| `GET /admin/productos/:id/presentaciones` | `ADMIN`, `EMPLEADO` | Lista las presentaciones comerciales (ej. unidad, docena, display). |
| `POST /admin/productos/:id/presentaciones` | `ADMIN` | Registra una nueva presentación con su factor multiplicador. |
| `PATCH /admin/productos/:id/presentaciones/:idPresentacion` | `ADMIN` | Modifica la presentación o cambia la presentación principal (valida regla 409). |
| `PATCH /admin/productos/:id/presentaciones/:idPresentacion/estado` | `ADMIN` | Activa o desactiva una presentación. |
| `GET /admin/productos/:id/listas-precio` | `ADMIN`, `EMPLEADO` | Lista las listas de precio asociadas al producto. |
| `POST /admin/productos/:id/listas-precio` | `ADMIN` | Crea una lista de precio secundaria. |
| `PATCH /admin/productos/:id/listas-precio/:idListaPrecio` | `ADMIN` | Modifica orden o metadatos de una lista de precios. |
| `PATCH /admin/productos/:id/listas-precio/:idListaPrecio/estado` | `ADMIN` | Cambia el estado de una lista de precios secundaria. |
| `GET /admin/productos/:id/listas-precio/:idListaPrecio/precios` | `ADMIN`, `EMPLEADO` | Lista los precios asignados por presentación en la lista indicada. |
| `POST /admin/productos/:id/listas-precio/:idListaPrecio/precios` | `ADMIN` | Fija el precio para una presentación en la lista. |
| `PATCH /admin/productos/:id/listas-precio/:idListaPrecio/precios/:idPrecio` | `ADMIN` | Actualiza un precio existente. |
| `PATCH /admin/productos/:id/listas-precio/:idListaPrecio/precios/:idPrecio/estado` | `ADMIN` | Habilita o deshabilita un precio por presentación. |
| `GET /admin/productos/:id/atributos` | `ADMIN`, `EMPLEADO` | Lista los atributos secundarios configurados para el producto. |
| `POST /admin/productos/:id/atributos` | `ADMIN` | Asocia un atributo secundario al producto. |
| `PATCH /admin/productos/:id/atributos/:idAtributo` | `ADMIN` | Modifica la configuración del atributo secundario. |
| `PATCH /admin/productos/:id/atributos/:idAtributo/estado` | `ADMIN` | Activa o desactiva un atributo secundario en el producto. |

---

## Módulo: Carrito (`/carrito`)

Controlador: `src/modules/carrito/carrito.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /carrito` | `CLIENTE` | Obtiene el carrito del usuario, validando disponibilidad de catálogo y stock. |
| `GET /carrito/count` | `CLIENTE` | Retorna el número de líneas o conteo rápido de productos en el carrito. |
| `POST /carrito/items` | `CLIENTE` | Agrega o suma unidades a una línea del carrito (par variante + presentación). |
| `PATCH /carrito/items/:idDetalle` | `CLIENTE` | Ajusta una cantidad absoluta sobre una línea existente. |
| `DELETE /carrito/items/:idDetalle` | `CLIENTE` | Elimina una línea específica del carrito del usuario. |
| `DELETE /carrito` | `CLIENTE` | Vacía por completo todas las líneas de detalle del carrito (idempotente). |

---

## Módulo: Pedidos (`/pedidos`)

Controlador: `src/modules/pedidos/pedidos.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `POST /pedidos` | `CLIENTE` | Crea un pedido en estado `PENDIENTE` a partir de las líneas del carrito. |
| `GET /pedidos` | `ADMIN`, `EMPLEADO` | Listado administrativo global de pedidos con filtros por estado y cliente. |
| `GET /pedidos/mios` | Autenticado (Cualquier rol) | Lista los pedidos pertenecientes exclusivamente al usuario autenticado. |
| `GET /pedidos/:id` | Autenticado (Cualquier rol) | Obtiene el detalle de un pedido (el cliente solo puede ver sus propios pedidos). |
| `PATCH /pedidos/:id/cancelar` | Autenticado (Cualquier rol) | Cancela el pedido. Cualquier rol autenticado puede invocar la ruta, pero el servicio restringe la operación: `CLIENTE` solo puede cancelar pedidos en estado `PENDIENTE`; `ADMIN` y `EMPLEADO` pueden cancelar en estado `PENDIENTE` o `CONFIRMADO` (revirtiendo inventario en este último). |
| `PATCH /pedidos/:id/confirmar` | `ADMIN`, `EMPLEADO` | Confirma el pedido, descuenta stock físico bajo bloqueo y registra movimientos. |
| `PATCH /pedidos/:id/entregar` | `ADMIN`, `EMPLEADO` | Marca el pedido confirmado como `ENTREGADO`. |

---

## Módulo: Inventario (`/inventario`)

Controlador: `src/modules/inventario/inventario.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /inventario/stock` | `ADMIN`, `EMPLEADO` | Lista el stock consolidado de todas las variantes del catálogo. |
| `GET /inventario/stock/:idVariante` | `ADMIN`, `EMPLEADO` | Consulta el nivel de inventario y stock disponible de una variante particular. |
| `GET /inventario/movimientos` | `ADMIN`, `EMPLEADO` | Consulta la bitácora histórica de movimientos de stock con filtros. |
| `POST /inventario/movimientos` | `ADMIN`, `EMPLEADO` | Registra un movimiento manual de inventario (`Ajuste`, `Merma`, etc.) con bloqueo transaccional. |

### Vista enriquecida del panel (`/admin/inventario`)

Controlador: `src/modules/inventario/inventario-admin.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /admin/inventario` | `ADMIN`, `EMPLEADO` | Lista variantes con producto, marca, atributo principal, stock y presentaciones disponibles. |
| `GET /admin/inventario/alertas` | `ADMIN`, `EMPLEADO` | Variantes sin registro o con stock en/bajo el mínimo. |
| `GET /admin/inventario/:idVariante/historial` | `ADMIN`, `EMPLEADO` | Últimos movimientos de la variante con usuario y motivo. |
| `PUT /admin/inventario/:idVariante` | `ADMIN` | Fija stock actual/mínimo/máximo y registra un `Ajuste` si cambia el stock. |
| `PATCH /admin/inventario/:idVariante/ajustar` | `ADMIN` | Suma o resta un delta firmado en unidades físicas. |

---

## Módulo: Reportes y estadísticas (`/admin`)

Controladores: `src/modules/reportes/estadisticas-admin.controller.ts` y `src/modules/reportes/reporte-pdf-admin.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /admin/estadisticas/ventas` | `ADMIN`, `EMPLEADO` | Serie diaria, ventas totales, ticket promedio y pedidos por estado. Acepta `dias` o `desde`/`hasta`. |
| `GET /admin/reportes/pedidos.pdf` | `ADMIN`, `EMPLEADO` | Descarga un PDF con el resumen y la tabla de pedidos del rango. |

---

## Módulo: Métodos y Configuración de Entrega (`/entrega` y `/admin`)

Controladores: `src/modules/entrega/entrega-public.controller.ts` y `src/modules/entrega/entrega-admin.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /entrega/puntos` | Público | Lista los puntos físicos de entrega y recojo habilitados. |
| `GET /entrega/configuracion` | Público | Obtiene los costos generales y condiciones de despacho activo. |
| `GET /admin/puntos-entrega` | `ADMIN`, `EMPLEADO` | Lista puntos de entrega con estado administrativo. |
| `POST /admin/puntos-entrega` | `ADMIN` | Da de alta un nuevo punto de recojo/entrega. |
| `PATCH /admin/puntos-entrega/:id` | `ADMIN` | Modifica dirección o detalles de un punto de entrega. |
| `PATCH /admin/puntos-entrega/:id/estado` | `ADMIN` | Habilita o deshabilita un punto de entrega (garantiza regla de recojo activo). |
| `GET /admin/configuracion-entrega` | `ADMIN`, `EMPLEADO` | Consulta la configuración interna y umbrales de entrega. |
| `PATCH /admin/configuracion-entrega` | `ADMIN` | Actualiza costos de envío, zonas o reglas de despacho. |

---

## Documentos Relacionados
- [Arquitectura del Sistema](arquitectura.md)
- [Políticas de Rate Limiting](rate-limiting.md)
- [Detalle del Catálogo Público](catalogo-publico.md)
- [Variables de Configuración](configuracion.md)
