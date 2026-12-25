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
| `POST /auth/register` | Público | Registra una cuenta nueva con rol `CLIENTE`, genera un carrito inicial y emite tokens. |
| `POST /auth/login` | Público | Autentica con email y contraseña (Argon2); entrega access token y setea cookie de refresh token. |
| `POST /auth/google` | Público | Valida un ID token de Google, vincula o crea la cuenta y emite la sesión. |
| `POST /auth/refresh` | Público | Rota el refresh token recibido vía cookie httpOnly y emite un nuevo access token. |
| `POST /auth/logout` | Público | Revoca el refresh token activo y limpia la cookie del navegador. |
| `GET /auth/me` | Autenticado (Cualquier rol) | Retorna los datos públicos del usuario de la sesión actual. |
| `PATCH /auth/profile` | Autenticado (Cualquier rol) | Actualiza nombre, apellido y/o teléfono; emite un access token nuevo. |

### Contrato de sesión

`POST /auth/register`, `POST /auth/login`, `POST /auth/google` y `POST /auth/refresh` responden:

```json
{
  "usuario": {
    "id_usuario": 12,
    "nombre": "Ana",
    "apellido": "Pérez",
    "email": "ana@example.com",
    "telefono": "+59171234567",
    "rol": "CLIENTE",
    "estado": "Activo",
    "emailVerificado": true,
    "telefonoVerificado": false,
    "fechaRegistro": "2026-01-01T00:00:00.000Z"
  },
  "accessToken": "<jwt>"
}
```

`UsuarioPublicoDto` no incluye `passwordHash`, tokens ni datos internos. Tampoco
expone `avatarUrl` en el contrato actual.

La cookie de refresh se llama `refresh_token`, es `HttpOnly`, usa el path
definido por `COOKIE_PATH` (por defecto `/auth`; con el Rewrite `/api/*` de
Render debe ser `/api/auth`) y los atributos `Secure`/`SameSite` definidos por
`COOKIE_SECURE` y `COOKIE_SAMESITE`. El body nunca transporta el refresh token.
Las respuestas de `/auth/*` incluyen `Cache-Control: no-store`.

### `POST /auth/register`

Body:

```json
{
  "nombre": "Ana",
  "apellido": "Pérez",
  "email": "ana@example.com",
  "telefono": "71234567",
  "password": "ClaveSegura123"
}
```

- `nombre`: obligatorio, 1–150 caracteres.
- `apellido`: opcional, máximo 150.
- `email`: obligatorio, se normaliza a minúsculas.
- `telefono`: obligatorio; acepta 8 dígitos, `591XXXXXXXX` o `+591XXXXXXXX`; se normaliza a `+591XXXXXXXX`.
- `password`: 8–72 caracteres, al menos una letra y un dígito.
- El rol siempre se fuerza a `CLIENTE`; el body no puede imponer otro rol.

Errores: `400` validación, `409` email/teléfono duplicado, `429` rate limit.

### `POST /auth/login`

Body:

```json
{ "email": "ana@example.com", "password": "ClaveSegura123" }
```

Errores: `400` validación, `401` credenciales inválidas o cuenta inactiva, `429` rate limit.

### `POST /auth/google`

Body:

```json
{ "credential": "<google-id-token>" }
```

- Requiere `GOOGLE_CLIENT_ID` configurado (mismo client ID que `VITE_GOOGLE_CLIENT_ID` del frontend).
- El backend verifica la firma y audiencia del ID token con `google-auth-library`.
- Si existe una `AuthAccount` con `provider=GOOGLE` y ese `sub`, inicia sesión con ese usuario.
- Si el email ya pertenece a una cuenta local, solo vincula la cuenta Google cuando el token indica `email_verified=true`; marca `emailVerificado=true`. Si Google no verificó el correo responde `403`.
- Si el email no existe, crea un usuario `CLIENTE` sin contraseña, su `AuthAccount GOOGLE` y su carrito en una transacción.
- Las cuentas Google nuevas no tienen teléfono y el frontend las redirige a `/completar-cuenta`, que usa `PATCH /auth/profile`.

Errores: `400` validación, `401` token inválido o cuenta inactiva, `403` correo no verificado por Google, `429` rate limit, `503` `GOOGLE_CLIENT_ID` no configurado.

### `POST /auth/refresh`

Sin body. Requiere la cookie `refresh_token`. Rota el token, revoca el anterior
y responde con el mismo contrato de sesión. Si el token falta, es inválido,
está expirado o fue revocado: `401`. Rate limit: `429`.

### `POST /auth/logout`

Sin body. Es idempotente: revoca el refresh token si es válido, limpia la cookie
y responde `204`. No falla si el token ya no existe o ya estaba revocado.

### `GET /auth/me`

Requiere `Authorization: Bearer <accessToken>`. Devuelve el objeto
`UsuarioPublicoDto` de forma plana (sin sobre `data`). Errores: `401`.

### `PATCH /auth/profile`

Requiere `Authorization: Bearer <accessToken>`.

Body (al menos un campo):

```json
{ "nombre": "Ana María", "apellido": "López", "telefono": "71234568" }
```

- `nombre`: opcional, 1–150 caracteres.
- `apellido`: opcional, máximo 150; admite `null`.
- `telefono`: opcional; se normaliza a `+591XXXXXXXX`. Si cambia, el backend marca `telefonoVerificado=false`.
- No admite email, password, rol, estado ni identificadores; `forbidNonWhitelisted` responde `400`.

Respuesta:

```json
{
  "usuario": { "id_usuario": 12, "nombre": "Ana María", "apellido": "López", "telefono": "+59171234568" },
  "accessToken": "<jwt-nuevo>"
}
```

Errores: `400` sin campos o validación, `401` no autenticado/inactivo, `409` teléfono duplicado.

---

## Módulo: Usuarios y salud (`/users`, `/health`)

Controladores: `src/modules/users/users.controller.ts` y `src/modules/health/health.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /health` | Público | Liveness canónico para Render. No consulta la base de datos. |
| `GET /users/health` | Público | Liveness de compatibilidad. No consulta la base de datos. |
| `GET /users/health/ready` | Público | Readiness con `SELECT 1` y timeout de 2,5 s. |
| `GET /users/me` | Autenticado (Cualquier rol) | Devuelve `id_usuario`, `email`, `rol`, `fechaRegistro` y `fechaActualizacion`. No es el perfil completo. |

### Healthchecks

- `GET /health` → `200 { "status": "ok" }`. Es la ruta recomendada para el healthcheck de Render.
- `GET /users/health` → `200 { "status": "ok" }`. Se conserva por compatibilidad.
- `GET /users/health/ready`:
  - `200 { "status": "ok", "database": "up" }` si la base responde.
  - `503 { "status": "error", "database": "down" }` si falla o vence el timeout.
  - No expone detalles internos del error.

La distinción es intencional: liveness no debe depender de Neon; readiness sí
verifica la base para retirar la instancia de tráfico si no está lista.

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

### Inventario administrativo (`/admin/inventario`)

Controlador: `src/modules/inventario/inventario-admin.controller.ts`

| Método y Ruta | Rol Requerido | Descripción |
| --- | --- | --- |
| `GET /admin/inventario` | `ADMIN`, `EMPLEADO` | Listado paginado de variantes con su stock. |
| `GET /admin/inventario/alertas` | `ADMIN`, `EMPLEADO` | Variantes sin registro o con `stockActual <= stockMinimo`. |
| `GET /admin/inventario/:idVariante/historial` | `ADMIN`, `EMPLEADO` | Últimos 100 movimientos de la variante. |
| `PUT /admin/inventario/:idVariante` | `ADMIN` | Fija stock y límites de forma absoluta. |
| `PATCH /admin/inventario/:idVariante/ajustar` | `ADMIN` | Registra un delta firmado. |

#### Listado

`GET /admin/inventario?page=1&limit=20`

Query: `page` (entero ≥1, por defecto 1), `limit` (entero 1–50, por defecto 20).

Respuesta:

```json
{
  "items": [
    {
      "idProducto": 3,
      "producto": "Globo Cromado",
      "idVariante": 7,
      "sku": "GLO-0007-0001",
      "marca": "Trinity",
      "unidad": null,
      "estado": "Activo",
      "stockActual": 24,
      "stockMinimo": 12,
      "stockMaximo": 100,
      "tieneRegistro": true,
      "productoInfo": { "idProducto": 3, "nombre": "Globo Cromado" },
      "atributoPrincipal": { "nombre": "Color", "valor": "Dorado" },
      "inventario": { "stockActual": 24, "stockMinimo": 12, "stockMaximo": 100 },
      "presentaciones": [
        { "idPresentacion": 11, "nombre": "Docena", "cantidadBase": 12, "principal": true, "disponible": 2 }
      ]
    }
  ],
  "total": 1,
  "page": 1,
  "limit": 20,
  "totalPages": 1
}
```

`tieneRegistro=false` indica que no existe fila en `inventario`; el stock se
muestra como 0. El backend no crea la fila automáticamente.

#### Alertas

`GET /admin/inventario/alertas` devuelve un array de filas con la misma forma
que `items`, incluyendo variantes sin registro.

#### Historial

`GET /admin/inventario/:idVariante/historial` devuelve un array (máximo 100,
más reciente primero):

```json
[
  {
    "idMovimiento": 5,
    "tipo": "Ajuste",
    "cantidad": 6,
    "stockAnterior": 18,
    "stockNuevo": 24,
    "motivo": "Reposición",
    "usuario": "Ana Pérez",
    "fecha": "2026-01-01T00:00:00.000Z"
  }
]
```

Errores: `404` si la variante no existe.

#### Actualización absoluta

`PUT /admin/inventario/:idVariante` (solo `ADMIN`)

Body:

```json
{
  "stockActual": 30,
  "stockMinimo": 10,
  "stockMaximo": 200,
  "motivo": "Conteo físico"
}
```

Todos los campos son opcionales; `stockMaximo` admite `null`. El servicio bloquea
la fila con `SELECT … FOR UPDATE`, calcula el delta contra el stock actual y
registra un movimiento `Ajuste` cuando el delta no es cero. Respuesta:

```json
{ "idVariante": 7, "stockActual": 30, "stockMinimo": 10, "stockMaximo": 200 }
```

Errores: `400` stock negativo, máximo menor al mínimo o datos inválidos;
`404` variante sin registro de inventario. No crea la fila automáticamente.

#### Ajuste relativo

`PATCH /admin/inventario/:idVariante/ajustar` (solo `ADMIN`)

Body:

```json
{ "cantidad": -5, "motivo": "Retiro de unidades" }
```

`cantidad` debe ser entero distinto de cero; puede ser negativa. Respuesta: DTO
de movimiento (`idMovimiento`, `tipo`, `cantidad`, `stockAnterior`, `stockNuevo`,
`motivo`, `fecha`, etc.). Errores: `400` cantidad cero o stock resultante
negativo; `404` variante sin inventario; `403` si el actor no es `ADMIN`.

#### Nota sobre movimientos legacy

`POST /inventario/movimientos` conserva el comportamiento previo: `ADMIN` puede
registrar todos los tipos manuales; `EMPLEADO` puede registrar `Compra`,
`IngresoInicial` y `Merma`, pero `Ajuste` y `Conteo` responden `403`. Esa
decisión de permisos sigue pendiente y no se modificó en esta fase.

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
