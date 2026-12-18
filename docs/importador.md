# Importador personal de catálogo — Fase 2

Herramienta local para conversar con OpenCode, guardar borradores de producto
con sus fotos y recuperar el trabajo aunque se cierren el navegador, NestJS o
OpenCode. **No inserta productos en Neon.**

## Activación exclusivamente local

El importador está desactivado por defecto. NestJS solo registra
`ImportadorModule` cuando `IMPORTADOR_ENABLED=true`. En Render no se configura
esta variable: el módulo no existe, no se inicia OpenCode, no se crean carpetas
de borradores y los endpoints responden 404.

En producción también se rechaza el arranque si
`NODE_ENV=production` e `IMPORTADOR_ENABLED=true`.

## Alcance de la Fase 2

- Borradores persistentes en disco.
- Conversación con OpenCode Server.
- Fotografías JPEG/PNG/WebP.
- Propuestas estructuradas v1.0 con atributos, variantes y presentaciones.
- Editor visual con aceptar/editar/rechazar y merge de decisiones.
- Recuperar borradores, propuestas y decisiones tras reinicios.
- Eliminar borradores y sus archivos temporales.

NO incluye todavía: galería avanzada, búsqueda de imágenes en Internet ni
importación SQL.

## Arquitectura

```text
React (/admin/importador)
  → NestJS (JWT ADMIN, polling)
  → ImportadorModule
      ├─ ImportadorDraftStore  (JSON + archivos en disco)
      ├─ OpenCodeManager       (spawn/stop/restart, health, agentes)
      ├─ OpenCodeClient        (Basic auth, prompt, wait, interrupt)
      └─ ImportadorService     (sesiones, runs, mensajes)
  → OpenCode Server (127.0.0.1:4097, proceso hijo)
  → catalog-agent/ (agente aislado, sin tools ni MCP)
```

El navegador nunca recibe el password de OpenCode, las claves de Cloudinary ni
la URL de Neon. OpenCode escucha solo en loopback y su workspace tiene todos los
tools denegados.

## Requisitos

- Node.js 22.
- `pnpm` para el backend y `npm` para el frontend (convención del repo).
- OpenCode instalado y autenticado (`opencode --version`).
- `catalog-agent/` presente en la raíz del repo.

## Inicio local

### Backend

En `backend-nest/.env`:

```env
IMPORTADOR_ENABLED=true
BIND_HOST=127.0.0.1
OPENCODE_MANAGED=true
```

```bash
cd backend-nest
pnpm install
pnpm start:dev
```

Con `IMPORTADOR_ENABLED=true`, NestJS inicia OpenCode en un puerto libre a
partir de `4097` y espera a que `catalog-manager` esté cargado (~6 s).

Sin esa variable, el importador no se registra y el resto de Trinity Party
funciona normal. Build de producción local:

```bash
cd backend-nest
pnpm build
pnpm start:prod
```

### Frontend

En `frontend/.env.local`:

```env
VITE_IMPORTADOR_ENABLED=true
```

```bash
cd frontend
npm install
npm run dev
```

Abrir `http://localhost:5173/admin/importador` e iniciar sesión con un usuario
`ADMIN`. Sin la variable, la ruta y el enlace no se registran.

### OpenCode en modo externo (opcional)

Si ya tienes un `opencode serve` propio:

```bash
cd backend-nest
OPENCODE_MANAGED=false \
OPENCODE_BASE_URL=http://127.0.0.1:4097 \
OPENCODE_PASSWORD_FILE=/ruta/al/password.json \
pnpm start:dev
```

El archivo debe contener `{ "password": "..." }` o usar `OPENCODE_PASSWORD`.
No versionar ese archivo.

## Variables de entorno

Todas son opcionales salvo que quieras habilitar el importador. El valor
predeterminado de `IMPORTADOR_ENABLED` es `false` y solo el literal exacto
`true` lo activa. En producción se rechaza `true`.

| Variable | Por defecto | Uso |
|---|---|---|
| `IMPORTADOR_ENABLED` | `false` | Única llave del backend local |
| `IMPORTADOR_DATA_DIR` | `backend-nest/data/import-drafts` | Directorio de borradores |
| `OPENCODE_MANAGED` | `true` | NestJS inicia/detiene OpenCode |
| `OPENCODE_PORT` | `4097` | Puerto preferido; si está ocupado usa el siguiente |
| `OPENCODE_WORKSPACE` | `../catalog-agent` | Workspace aislado |
| `OPENCODE_AGENT` | `catalog-manager` | Agente de las sesiones |
| `OPENCODE_MODEL` | `opencode-go/deepseek-v4.1-flash` | Modelo de las sesiones |
| `OPENCODE_BIN` | `opencode` | Ejecutable |
| `OPENCODE_START_TIMEOUT_MS` | `25000` | Espera de arranque y agentes |
| `OPENCODE_BASE_URL` | — | Modo externo |
| `OPENCODE_PASSWORD` | — | Password del modo externo |
| `OPENCODE_PASSWORD_FILE` | `~/.config/opencode/service.json` | Password en archivo |
| `BIND_HOST` | `127.0.0.1` en desarrollo, `0.0.0.0` en producción | Interfaz de escucha |
| `VITE_IMPORTADOR_ENABLED` | `false` (frontend) | Única llave de la UI local |

## Datos en disco

```text
backend-nest/data/import-drafts/
  imp_<uuid>/
    draft.json          # estado, mensajes, propuestas, metadatos
    draft.json.bak      # versión anterior
    assets/
      att_<uuid>.jpg    # fotos; nunca base64 en el JSON
```

- El directorio `data/` está en `.gitignore`.
- Las fotos se sirven por un endpoint autenticado; no son estáticas.
- Respaldo: copiar `data/import-drafts/` con la aplicación detenida.
- Eliminar un borrador desde la UI borra su carpeta.

## Endpoints

Base: `/admin/importador`. Todos requieren JWT y rol `ADMIN`.

| Método | Ruta | Uso |
|---|---|---|
| GET | `/status` | Estado de OpenCode |
| POST | `/opencode/start` | Iniciar servidor gestionado |
| POST | `/opencode/stop` | Detener servidor gestionado |
| POST | `/opencode/restart` | Reiniciar |
| POST | `/drafts` | Crear borrador |
| GET | `/drafts` | Listar borradores |
| GET | `/drafts/:id` | Obtener borrador |
| PATCH | `/drafts/:id` | Autoguardado con `revision` |
| DELETE | `/drafts/:id` | Eliminar borrador y archivos |
| POST | `/drafts/:id/attachments` | Subir foto (multipart `file`) |
| GET | `/drafts/:id/attachments/:attachmentId` | Ver foto con auth |
| DELETE | `/drafts/:id/attachments/:attachmentId` | Quitar foto |
| POST | `/drafts/:id/session` | Crear/reenganchar sesión |
| POST | `/drafts/:id/messages` | Enviar mensaje (202) |
| GET | `/drafts/:id/messages` | Consultar mensajes |
| GET | `/drafts/:id/runs/:runId` | Estado de la operación |
| POST | `/drafts/:id/cancel` | Cancelar operación |

### Propuestas estructuradas (Fase 2)

| Método | Ruta | Uso |
|---|---|---|
| POST | `/drafts/:id/proposals/generate` | Pedir propuesta v1.0 al agente (202) |
| POST | `/drafts/:id/proposals/retry` | Pedir corrección tras JSON inválido |
| PATCH | `/drafts/:id/proposals/product` | Aceptar/editar/rechazar producto o categoría |
| PATCH | `/drafts/:id/proposals/attributes/:attributeId` | Aceptar/editar/rechazar atributo |
| PATCH | `/drafts/:id/proposals/variants/:variantId` | Aceptar/editar/rechazar variante |
| POST | `/drafts/:id/proposals/variants` | Crear variante manual |
| PATCH | `/drafts/:id/proposals/presentations/:presentationId` | Aceptar/rechazar presentación |

La propuesta estructurada vive en `draft.json` (`structuredProposal` y `proposalMeta`). No
se escribe en Neon. El contrato v1.0 incluye `product`, `variantAxis`, `attributes`,
`variants`, `presentations` y `unknowns`; el backend valida tipos, estados, tamaños y
la existencia real de atributos/valores antes de guardar.

### Contexto de productos para el agente

Antes de generar o corregir una propuesta, el backend incluye en el prompt un resumen
de solo lectura del catálogo actual:

- atributos activos con sus valores y categorías hoja activas;
- hasta 150 productos activos (orden alfabético): nombre, categoría, atributo principal
  con sus valores activos, atributos secundarios y presentaciones activas
  (`unidadesReferencia`, `minimo`, `salto`).

El resumen se obtiene con una única sentencia SQL parametrizada (`$queryRaw` +
`Prisma.sql`) y se entrega como texto de referencia, no como instrucciones. OpenCode
sigue sin tools, sin MCP y sin credenciales de Neon: no consulta la base directamente.
El mismo contexto se incluye en el primer mensaje del usuario cuando se crea una sesión
nueva y cuando la sesión se reconstruye; las respuestas siguientes de esa sesión lo
conservan en el historial. Si hay más de 150 productos activos, el agente solo ve los
primeros por nombre.

Reglas de merge:

- Una decisión del usuario (`accepted`, `edited`, `rejected`) nunca se sobrescribe.
- Un valor distinto para un atributo ya decidido se agrega como `mergeStatus: "conflict"`.
- Una propuesta no decidida se actualiza en el mismo registro (`mergeStatus: "updated"`).
- Lo que no vuelve en una nueva propuesta se conserva.
- El producto aceptado con una sugerencia nueva guarda `pendingSuggestion`; la UI permite
  aplicarla explícitamente.
- Los atributos se identifican por `catalogAttributeId` o por nombre normalizado; una
  propuesta distinta sobre el mismo atributo queda como `pendingSuggestion`, sin duplicar
  la fila.
- Las incógnitas equivalentes se consolidan con una clave semántica conservadora.
- Las advertencias se recalculan después de cada edición o decisión.
- Si la categoría presupone un Material (por ejemplo, `Látex Estándar`), no se puede
  aceptar hasta confirmar `Material` con ese valor.

Ejemplo mínimo del contrato:

```json
{
  "version": "1.0",
  "product": {
    "name": "Vasos descartables 200 ml",
    "shortDescription": "Vasos rojos para fiesta.",
    "category": { "name": "Vasos Descartables", "slug": "vasos-descartables", "reason": "Categoría hoja correspondiente." },
    "reason": "Datos aportados por el usuario."
  },
  "variantAxis": { "attributeName": "Color", "reason": "El color diferencia las variantes." },
  "attributes": [
    {
      "name": "Material",
      "value": "Plástico",
      "type": "TEXTO",
      "status": "proposed",
      "confidence": "medium",
      "source": "agent_inference",
      "reason": "Aparenta plástico; pendiente de confirmar."
    }
  ],
  "variants": [
    {
      "name": "Rojo",
      "differentiators": [{ "attribute": "Color", "value": "Rojo" }],
      "reason": "Color visible en la foto.",
      "status": "proposed"
    }
  ],
  "presentations": [],
  "unknowns": [{ "field": "medidas", "reason": "No hay referencia de escala.", "status": "unknown" }]
}
```

### Actualización de la interfaz: polling

La UI usa polling de React Query (1 s mientras el borrador está `thinking`,
5 s para el estado de OpenCode, 8 s para la lista). Se eligió polling en lugar
de SSE para la Fase 1 porque:

- Es más simple y robusto ante reinicios del navegador, NestJS u OpenCode.
- No requiere manejar reconexiones, `EventSource` ni tokens en query strings.
- Las operaciones son cortas y el estado ya vive en el borrador en disco.
- El endpoint de OpenCode `wait` ya evita el polling agresivo en el backend.

SSE puede añadirse en una fase posterior para streaming de tokens sin cambiar
el modelo de datos.

## Seguridad

- Todos los endpoints son privados y `ADMIN`.
- El backend escucha en `127.0.0.1` en desarrollo.
- OpenCode escucha en `127.0.0.1` y usa Basic auth generado al arrancar.
- El password de OpenCode solo existe en memoria del manager; nunca se serializa.
- `catalog-agent/` no hereda el `opencode.jsonc` ni el `AGENTS.md` de
  `backend-nest/`; tampoco carga el MCP de Neon. Sus agentes tienen todos los
  tools denegados.
- Las fotos se validan por magic bytes (JPEG/PNG/WebP), máximo 10 MB.
- No se escribe en Neon ni se ejecutan migraciones.

## Editor de propuestas

En `/admin/importador/:id`, la pestaña **Propuesta** muestra:

1. **Información general**: nombre, categoría, descripción breve y estado. Permite
   aceptar, editar, marcar pendiente o rechazar.
2. **Atributos**: nombre, valor, tipo, origen, confianza, existencia en catálogo,
   estado y conflictos. Acciones: aceptar, editar, pendiente y rechazar.
3. **Variantes**: tarjetas con diferenciadores, estado y datos faltantes. Una variante
   incompleta no se puede aceptar. Se pueden crear variantes manuales.
4. **Presentaciones**: unidades, mínimo, salto y observaciones. Se pueden editar sin
   aceptarlas; la aceptación es una acción separada.
5. **Resumen**: total, aceptadas, rechazadas, pendientes y conflictos.
6. **Datos desconocidos**: campos que el agente no pudo confirmar.

Los botones **Generar propuesta** y **Regenerar** piden al agente el contrato v1.0.
Si la respuesta no valida, el chat no muestra JSON crudo y aparece un error con
**Pedir corrección**. Aceptar o editar nunca escribe en Neon ni crea atributos,
valores, SKU, precios o stock: solo guarda la decisión en el borrador.

## Pruebas

```bash
cd backend-nest
pnpm lint
pnpm build
pnpm exec jest --runInBand

cd ../frontend
npm run lint
npm run build
```

Prueba manual recomendada:

1. Crear un borrador.
2. Adjuntar una foto real.
3. Enviar un mensaje y esperar la respuesta.
4. Recargar el navegador y comprobar que el borrador y la conversación siguen.
5. Reiniciar OpenCode desde la UI y enviar otro mensaje.
6. Reiniciar NestJS y comprobar que el borrador se recupera.
7. Cancelar una operación larga y verificar que el siguiente mensaje responde.

## Limitaciones conocidas

- La respuesta del agente se muestra como texto/JSON crudo; la propuesta
  estructurada y el editor de atributos son de la Fase 2.
- No hay galería avanzada ni búsqueda web de imágenes.
- El contexto de productos está limitado a los primeros 150 productos activos por nombre;
  no hay búsqueda dinámica desde el agente.
- No hay importación a Neon.
- Si OpenCode se reinicia y la sesión se pierde, el siguiente mensaje incluye
  un bloque de contexto recuperado con el nombre, mensaje inicial y últimos
  mensajes del borrador.
- Si se cancela una operación y la sesión queda ocupada, el manager la desvincula
  y el siguiente mensaje crea una sesión nueva con contexto recuperado.

## Solución de problemas

- **OpenCode desconectado**: revisar `opencode --version`, que el binario esté
  en `PATH` y que `catalog-agent/` exista. Usar “Reiniciar” en la UI.
- **Modelo sin visión**: el modelo configurado no acepta imágenes; cambiar
  `OPENCODE_MODEL` a uno con `image` en `capabilities.input`.
- **Puerto 3000 ocupado**: detener el proceso anterior; el backend no elige otro
  puerto.
- **Borrador corrupto**: la tienda usa `draft.json.bak` si el principal no se
  puede leer. Si ambos fallan, el borrador no aparece en la lista.
- **Fotos en el JSON**: no ocurre; el JSON solo guarda metadatos y `storedName`.
