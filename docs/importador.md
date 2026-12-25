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

### Locks, recuperación y durabilidad

- `.importador.lock` es el lock de instancia única por `IMPORTADOR_DATA_DIR`.
  Contiene JSON con `pid`, `token` y `startedAt`. Se publica siempre escribiendo
  un temporal completo con `fsync` y publicándolo con `link()` exclusivo; nunca
  se sustituye un lock existente con `rename()`.
- `.importador.lock.reap` es el lock auxiliar efímero que serializa la
  recuperación de un `.importador.lock` huérfano. Si un proceso muere mientras
  lo posee, un proceso posterior puede recuperarlo automáticamente solo si el
  archivo es válido, su PID está confirmado como muerto (`ESRCH`; `EPERM` se
  considera proceso vivo) y una relectura bajo una reserva exclusiva confirma
  que PID y token no cambiaron. Un `.reap` ilegible o incompleto nunca se
  elimina automáticamente.
- Las reservas de recuperación se publican como
  `.importador.lock.reap.claim.N` (generación creciente). Un claim huérfano de
  un proceso muerto no bloquea: el siguiente recuperador usa la generación
  siguiente. Los claims antiguos no se borran automáticamente.
- Los archivos `*.tmp` son temporales de escritura, no locks. Pueden quedar
  tras una terminación abrupta; no se usan para decidir la exclusión.
- `syncDirectory()` es best-effort: algunos sistemas de archivos no permiten
  `fsync` sobre directorios y sus errores se ignoran. El `rename` es atómico,
  pero la durabilidad absoluta de la entrada de directorio ante un corte de
  energía no está garantizada en esos casos.

#### Limpieza manual segura de un lock

Antes de retirar cualquier lock, confirmar que el proceso propietario está
muerto y que el token inspeccionado corresponde exactamente al archivo que se va
a eliminar. No usar comodines ni borrar varios archivos a la vez.

1. Detener todos los procesos del importador que puedan usar ese
   `IMPORTADOR_DATA_DIR` y verificar que no queda ninguno activo.
2. Inspeccionar el contenido completo del archivo (por ejemplo
   `.importador.lock`, `.importador.lock.reap` o un `.reap.claim.N`). Debe ser
   JSON válido con `pid`, `token` y `startedAt`; si está vacío, truncado o es
   ilegible, no se puede atribuir con certeza y no debe eliminarse
   automáticamente.
3. Comprobar que el `pid` ya no existe (`kill -0 <pid>` debe devolver `ESRCH`
   o equivalente; `EPERM` indica que el proceso existe o no se puede descartar,
   por lo que no se considera muerto). Anotar el `token` del mismo archivo
   inspeccionado.
4. Solo entonces eliminar ese archivo exacto, confirmando de nuevo que su
   contenido y token siguen siendo los inspeccionados. No borrar borradores,
   `draft.json` ni archivos `.bak`.
5. Si el archivo está ilegible y no puede recuperarse automáticamente, después
   de confirmar que no hay ningún proceso del importador activo sobre ese
   directorio puede retirarse manualmente ese único archivo, dejando constancia
   de lo inspeccionado.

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

### Búsquedas exploratorias de imágenes (B.1 / B.2)

Base: `/admin/importador`. Todos requieren JWT y rol `ADMIN`.

| Método y ruta | Uso | Respuestas relevantes |
|---|---|---|
| `POST /drafts/:id/image-searches` | Crear búsqueda textual exploratoria con `FixtureImageSearchProvider` | `201` con búsqueda y candidatos; replay idempotente con `replayed: true`; `400` DTO/capacidad; `404` borrador; `409` conflicto de clave; `503` almacenamiento/proveedor |
| `GET /drafts/:id/image-searches` | Listar solo búsquedas `purpose: exploratory` con paginación | `200` con `{ data, meta }` (`page` 1, `limit` 20 máximo 50); borrador sin preparación devuelve lista vacía sin crear archivos |
| `GET /drafts/:id/image-searches/:searchId` | Detalle de una búsqueda exploratoria y solo los candidatos de esa búsqueda | `200` con `preparationRevision`, `search` y `candidates`; `404` búsqueda inexistente, de otro borrador o definitiva |
| `POST /drafts/:id/image-searches/:searchId/repeat` | Repetir explícitamente una búsqueda textual actual | `201` con búsqueda nueva, candidatos nuevos, `sourceSearchId`, `repeatedFromSearchId` y `replayed`; `400` DTO/campos desconocidos; `404` borrador/búsqueda; `409` legacy/modalidad/contrato/proveedor incompatible/capacidad/clave; `503` proveedor ausente o almacenamiento |
| `POST /drafts/:id/image-searches/:searchId/candidates/:candidateId/discard` | Descartar de forma irreversible en B.2 un candidato exploratorio | `200` con candidato actualizado y `preparationRevision`; replay mismo `idempotencyKey` devuelve `replayed: true`; `400` DTO; `404` pertenencia inválida; `409` revisión/clave/estado ya descartado |

Reglas de contrato:

- El listado conserva el orden de creación persistido en `manifest.searches` y no
  mezcla búsquedas definitivas. Cada resumen incluye estado de interpretación,
  proveedor, modalidad, texto, `textMatch`, `legacy`, `repeatedFromSearchId`,
  contadores de candidatos y `repeatable`/`repeatBlockedReason`.
- El detalle no mezcla candidatos de otras búsquedas y expone solo metadatos
  acotados: `thumbnail` es un `ManagedImageFileRef` o `null` explícito,
  `previewStatus` se conserva (`not_downloaded` o `cached`), `license.verification`
  se preserva (`not_verified` o `provider_reported`) y las URLs externas solo
  aparecen como procedencia en `origins`, nunca como thumbnails renderizables ni
  paths del filesystem.
- La repetición usa una clave nueva; el `requestHash` tiene dominio separado del
  endpoint de creación e incluye `draftId`, `preparationId`, `sourceSearchId`,
  `provider`, `mode`, `text`, `textMatch` y `maxResults` efectivo. El `maxResults`
  del DTO es opcional (1–50, default 10) porque el manifiesto previo no conservaba
  el límite original. La nueva búsqueda guarda `repeatedFromSearchId` y nunca
  modifica la original; `fichaFingerprint` se recalcula en backend desde el borrador
  actual y no forma parte del hash. Replay de la misma repetición devuelve la
  búsqueda nueva sin llamar al proveedor. Legacy incompleto, visual y combined se
  rechazan con `409` sin reinterpretación ni proveedor.
- El descarte solo aplica la transición `available -> discarded`, actualiza
  `discardedAt`, revisión y `operations`, y preserva búsqueda, otros candidatos,
  orígenes, licencia, thumbnail y demás metadatos. No existe restauración en B.2.
  En una operación con el mismo `idempotencyKey` y payload se devuelve replay antes
  de validar `expectedRevision`; una clave nueva sobre un candidato ya descartado
  responde `409`.
- Los registros `legacy_migrated` / `incomplete_legacy` se muestran con su bloque
  `legacy` original y los campos semánticos nuevos en `null`, sin convertir
  `combined_merged` en `combined_fused` ni inventar estrategias. No se ejecutan
  backfills ni migraciones adicionales en B.2.
- B.2 introdujo schema v4 con `repeatedFromSearchId: string | null`. La
  migración v1 → v2 → v3 → v4, v2 → v3 → v4 y v3 → v4 se realiza en memoria y
  solo se persiste la versión final; se preservan byte a byte el principal anterior
  en `manifest.json.bak` y los backups previos mediante `manifest.pre-migration.*.json`.
  El schema vigente es v5 desde B.4 (ver sección siguiente).
  Una lectura GET nunca persiste migraciones, no crea preparaciones/directorios, no
  incrementa revisión u operaciones, no repara manifiestos corruptos y responde
  `503` si no puede leer de forma segura.
- Los GET usan el mismo lock local que las mutaciones para obtener una copia
  coherente, pero el almacenamiento mantiene el supuesto de **un único proceso Node
  y una única instancia del store por raíz**. Las mutaciones conservan la ventana
  de las últimas 200 operaciones para idempotencia; claves fuera de la ventana
  pueden reutilizarse. No se usan Neon, Cloudinary, OpenCode real, proveedores
  externos, descargas de miniaturas ni proxy de imágenes en B.1/B.2.

### Previsualización segura de miniaturas (B.3)

Se incorporó `sharp@0.35.6` como dependencia exacta de runtime (`package.json`,
`pnpm-lock.yaml`). La verificación local fue en Linux x64 glibc (Ubuntu, glibc
2.39) con Node 22.23.1, pnpm 12.15.0 y sharp 0.35.6/libvips 8.18.8; el lockfile
conserva los binarios opcionales multiplataforma. **Render no fue probado ni
modificado**: la compatibilidad real con su imagen/runtime queda pendiente de
verificación en un despliegue autorizado.

Arquitectura:

- **Fuente explícita:** en B.3 el manifiesto v4 no contenía un campo independiente
  de fuente de miniatura por candidato/origen; B.4 introduce schema v5 con
  `previewImageUrl` por origen y el resolver productivo
  (`ExplicitOriginPreviewSourceResolver`) lee exclusivamente ese campo. Nunca se
  usa como fallback `sourcePageUrl`, `originalImageUrl` ni `origins`. Los
  candidatos Fixture tienen `previewImageUrl: null` y responden `409` controlado
  al solicitar generación. La infraestructura completa se prueba con resolver,
  DNS y transporte simulados inyectados.
- **SSRF centralizada:** solo `https://`, puerto 443, sin credenciales,
  controles, barras invertidas, punto final, hosts de una sola etiqueta ni
  sufijos locales/internos/reservados (`.localhost`, `.local`, `.internal`,
  `.home.arpa`, `.arpa`, `.invalid`, `.test`, `.example`). Se rechazan IPv4/IPv6
  privadas, loopback, link-local, ULA, multicast, documentación, reservadas y
  IPv4-mapped. La resolución DNS es inyectable y simulada; si cualquier
  dirección devuelta no es pública se rechaza el host completo. El resolver por
  defecto está deshabilitado y B.3 no hace resoluciones DNS reales.
- **Redirecciones y transporte:** no se siguen redirecciones automáticamente;
  cada salto se valida de nuevo y se limita a 3, sin reenviar cabeceras. El
  transporte real no está implementado: por defecto
  `DisabledImagePreviewTransport` falla con `503`; los tests usan un transporte
  falso. La validación DNS previa **no demuestra por sí sola protección contra
  DNS rebinding**: un transporte real futuro deberá conectar al destino
  efectivo validado; B.3 no afirma esa garantía.
- **Contenido y normalización:** solo JPEG, PNG y WebP reales por firma de
  bytes, contraste con `sharp.metadata()` y rechazo de SVG/HTML/XML/GIF/TIFF,
  APNG/WebP animados, multipágina, vacíos, truncados, corruptos y falsos MIME.
  Límites centralizados: 10 MiB de entrada, 8.000 × 8.000 px, 20 MP, 4 canales,
  miniatura máxima 512 × 512 y salida máxima 500 KiB. `sharp` se configura con
  `failOn: 'warning'`, `limitInputPixels`, `limitInputChannels`, `pages: 1` y
  lectura secuencial. Se aplica orientación EXIF (`rotate()`), se conserva
  transparencia, no se amplían imágenes pequeñas, se eliminan metadatos y se
  genera WebP nuevo con calidad acotada (80/65/50/35); la salida se vuelve a
  inspeccionar y decodificar, y se calcula su SHA-256. El procesamiento remoto
  y `sharp` comparten un límite local de 2 tareas concurrentes por proceso.
- **Almacenamiento:** miniatura WebP normalizada en
  `<preparación>/cache/thumbs/thumb_<sha256>.webp`, nombre derivado del hash,
  permisos `0600`, escritura atómica con temporal + `rename` y verificación de
  tamaño/SHA-256 al leer. No se sobrescribe un archivo existente incoherente;
  se rechazan symlinks, traversal y rutas fuera de `IMPORTADOR_IMAGES_DIR`. No
  se exponen paths, nombres de archivo internos, IPs ni cabeceras por HTTP. Las
  referencias legacy `cached` sin SHA-256 verificable no se sirven (`503`).
- **Estados:** B.3 mantiene los estados `not_downloaded` sin miniatura y
  `cached` con referencia íntegra; no se añadieron `failed` ni `processing` (tampoco
  en B.4).
  Los errores de transporte, SSRF, contenido, almacenamiento o corrupción no
  eliminan el candidato ni cambian `available`/`discarded`, ficha, aprobación,
  snapshots o selecciones.
- **Endpoints ADMIN:**
  - `POST /admin/importador/drafts/:id/image-searches/:searchId/candidates/:candidateId/preview`
    con body estricto `{ idempotencyKey, origin? }`; `origin` permite seleccionar
    explícitamente un origen por `provider`, `providerResultId` y `modality`
    cuando hay varias fuentes explícitas. Valida pertenencia borrador →
    búsqueda exploratoria → candidato y devuelve metadatos `cached` (sin URL ni
    path). Candidato descartado o sin fuente explícita: `409`; origen
    seleccionado inexistente, búsqueda definitiva/ajena o inexistente: `404`;
    DTO con URL/path/campos internos: `400`; transporte/SSRF/contenido:
    `422`/`502`/`504`/`503` según el caso.
  - `GET /admin/importador/drafts/:id/image-searches/:searchId/candidates/:candidateId/preview`
    sirve únicamente el WebP local validado con `Content-Type: image/webp`,
    `Content-Disposition: inline; filename="miniatura.webp"`, `Cache-Control:
    private, no-store` y `X-Content-Type-Options: nosniff`. Ausente/no cacheada:
    `404`; miniatura corrupta o no verificable: `503`; nunca acepta paths.
- **Idempotencia:** acción `cache_candidate_thumbnail` en el registro común
  `operations`; payload normalizado `{ draftId, searchId, candidateId }`, más
  `originSelection` cuando el cliente selecciona explícitamente un origen. Misma
  clave y payload devuelve replay sin transporte, decodificación ni escritura;
  clave reutilizada con otro payload/acción devuelve `409`; una clave nueva
  sobre una miniatura ya `cached` e íntegra reutiliza el archivo sin
  sobrescribirlo. Se conserva la ventana de 200 operaciones y el supuesto de un
  único proceso Node por raíz de almacenamiento; no hay locks multiproceso.
- **Retención y limpieza:** no hay scheduler/cron en B.3. La operación interna
  existente `cleanup()` conserva miniaturas referenciadas por candidatos,
  elimina archivos huérfanos no referenciados tras su TTL (24 h por defecto,
  configurable), no sigue symlinks, no borra directorios de preparación y es
  segura ante repeticiones/fallos; los symlinks rechazados se reportan como
  error sin tocarse.
- **Alcance:** no se descargan imágenes originales, no se usa Cloudinary ni
  Neon/Prisma para imágenes, no se activan proveedores externos y no se realiza
  tráfico real a Internet en B.3. La miniatura temporal normalizada no es la
  imagen original ni una autorización de licencia (`commercial`/`not_verified`
  siguen sin implicar permiso verificado).

### Contrato de fuentes de previsualización (B.4)

El manifiesto vigente es **schema v5**. Cada `ImageSearchCandidateOrigin` conserva
de forma independiente y obligatoria:

- `provider`, `providerResultId`;
- `sourcePageUrl` (página de procedencia);
- `originalImageUrl` (recurso original);
- `previewImageUrl: string | null` (fuente raster de previsualización proporcionada
  explícitamente por ese origen);
- `modality` (`text | visual | combined`), `match` y `license` con su
  `verification` actual.

Los tres tipos de URL no se sustituyen entre sí: `previewImageUrl` nunca se copia
de `sourcePageUrl`, `originalImageUrl`, `external` ni de otro origen. `null`
significa que ese origen no ofrece fuente de miniatura. La fuente queda asociada
al origen concreto, no únicamente al candidato. La presencia de una URL no
implica seguridad, accesibilidad, validez de imagen ni licencia comercial; B.3
sigue aplicando SSRF, transporte simulado/deshabilitado, validación con `sharp` y
normalización antes de cualquier uso futuro.

**Validación sintáctica:** `previewImageUrl` debe ser `null` o una URL absoluta
HTTPS de máximo 2.048 caracteres, sin credenciales, controles, espacios, barras
invertidas, host vacío/malformado ni punto final. Esta validación es únicamente
sintáctica: no resuelve DNS, no hace peticiones HTTP y no reemplaza la política
SSRF. En v5 se rechazan campos desconocidos en el origen. Los DTOs de detalle de
B.2 exponen `previewImageUrl` solo como metadato de procedencia; no es una miniatura
local ni un path.

**Migraciones conservadoras:** se mantienen las cadenas v1 → v2 → v3 → v4 → v5,
v2 → v3 → v4 → v5, v3 → v4 → v5 y v4 → v5, sin persistir versiones intermedias.
Todos los orígenes migrados desde versiones anteriores reciben
`previewImageUrl: null`; no se infiere desde ninguna URL histórica. Se preservan
todos los campos, backups byte a byte (`manifest.json.bak` y
`manifest.pre-migration.*.json`), recuperación ante corrupción, fallos de
escritura con reintento y `dryRun` no mutante. Un v4 con `previewImageUrl` intrusiva
se rechaza en lugar de aceptarse silenciosamente.

**Múltiples orígenes y resolver B.3:** el orden determinista existente
(`provider`, `providerResultId`, `modality`) se conserva; no se reemplaza una
fuente por otra. `ExplicitOriginPreviewSourceResolver`:
- ignora `sourcePageUrl` y `originalImageUrl`;
- devuelve la fuente si existe exactamente una `previewImageUrl` no nula;
- devuelve `null` si no hay ninguna o si hay varias fuentes explícitas sin
  selección explícita (no elige la primera ni aplica heurísticas);
- acepta una selección explícita `{ provider, providerResultId, modality }` por
  body DTO `origin` y devuelve solo la fuente de ese origen; un origen inexistente
  responde `404`, una fuente malformada se rechaza de forma controlada y un
  candidato descartado no obtiene fuente;
- no consulta DNS ni transporte por sí mismo.

El proveedor interno entrega `previewImageUrl` explícita en sus candidatos; el
Fixture actual la entrega en `null`, por lo que los candidatos Fixture conservan
`not_downloaded` y responden `409` al solicitar previsualización. B.4 no activa
proveedores, no realiza búsquedas, no descarga imágenes ni miniaturas, no usa
Cloudinary/Neon/Prisma para imágenes y no añade rutas de previsualización nuevas.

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
| GET | `/attributes` | Opciones de atributos activos y valores activos del catálogo (solo lectura) |
| POST | `/drafts/:id/proposals/attributes` | Agregar atributo manual desde el catálogo (`idAtributo`, `idValor`, `reason?`) |

La propuesta estructurada vive en `draft.json` (`structuredProposal` y `proposalMeta`). No
se escribe en Neon. El contrato v1.0 incluye `product`, `variantAxis`, `attributes`,
`variants`, `presentations` y `unknowns`; el backend valida tipos, estados, tamaños y
la existencia real de atributos/valores antes de guardar.

El atributo manual solo puede elegir un atributo existente y activo del catálogo y
un valor existente, activo y perteneciente a ese atributo. El backend revalida todo
contra un catálogo fresco, rechaza duplicados, guarda `source: "user_input"` y
`status: "edited"`, recalcula dependencias de categoría, registra historial e
invalida una aprobación previa si cambia el fingerprint. No crea atributos ni valores
en el catálogo global; una regeneración posterior protege la decisión humana.

### Aprobación de ficha y snapshots

Base: `/admin/importador`. Todos estos endpoints requieren JWT y rol `ADMIN`.

| Método y ruta | Uso | Respuestas relevantes |
|---|---|---|
| `POST /drafts/:id/approve` | Aprobar la ficha estructurada del borrador | `200` con la vista del borrador y `fichaState`; `400` si no hay ficha o está incompleta; `403` si el actor no es ADMIN; `404` si el borrador no existe; `409` si `expectedFingerprint` o `expectedRevision` no coinciden |
| `GET /drafts/:id/snapshots` | Listar los snapshots históricos válidos del borrador | `200` con el arreglo de snapshots; `404` si el borrador no existe; `409` si un snapshot del borrador está corrupto; los snapshots de otro `preparationId` se omiten |
| `GET /drafts/:id/snapshots/:snapshotId` | Obtener un snapshot histórico del borrador | `200` con el snapshot; `404` si no existe para ese borrador; `409` si está corrupto |

`POST /drafts/:id/approve` acepta un cuerpo opcional con `expectedFingerprint`
(y `expectedRevision`) como comprobación optimista; el backend calcula siempre el
fingerprint vigente y no confía en el valor enviado. La operación se ejecuta bajo el
mutex del borrador y lee un catálogo fresco para evaluar la ficha antes de persistir.
Si la ficha ya estaba aprobada con el mismo fingerprint, snapshot vigente válido y
sin cambios de revisión/fingerprint esperados, la operación es idempotente y no crea
un snapshot nuevo. En caso contrario crea un `FichaSnapshot` con `preparationId`
igual al `draft.id`, versión siguiente, copia de la ficha, `fingerprint` canónico,
`canonicalData`, `approvedBy` del ADMIN y fecha, apunta `fichaApproval` al nuevo
snapshot y registra `ficha_approved` en el historial.

Estados de aprobación (`fichaApproval.status` y estado efectivo de `fichaState`):

- `not_approved`: todavía no se concedió aprobación humana (estado inicial). Una
  ficha completa puede estar `not_approved` con `canApprove: true`.
- `approved`: existe una aprobación humana ADMIN vigente; el snapshot actual es
  válido, pertenece al borrador, coincide con el fingerprint aprobado y la ficha
  mantiene la completitud requerida.
- `outdated`: la aprobación anterior quedó obsoleta aunque el snapshot histórico se
  conserve. `syncApprovalAfterChange()` la marca cuando un cambio relevante altera
  el fingerprint canónico de la ficha; además, la evaluación de lectura devuelve
  `outdated` si el snapshot actual falta, está corrupto, no pertenece al borrador,
  no coincide con el fingerprint vigente o la ficha deja de estar completa (por
  ejemplo, por un cambio de catálogo o de datos). Si la ficha vuelve a estar
  completa, puede aprobarse de nuevo creando una versión nueva sin borrar la
  evidencia histórica.

La **completitud** (`completeness`) responde si los datos críticos están completos y
confirmados (nombre de producto, categoría hoja activa y dependencia de Material,
eje de variantes y variantes, presentaciones válidas): puede ser `complete` o
`incomplete` con `missing` y `blockers`. La **calidad** (`quality`) resume la
procedencia y decisión de los datos (`inferred`, `suggested`, `accepted`, `edited`,
`rejected`) y es informativa. La **aprobación** humana es un acto separado de ADMIN;
`completeness: complete` no equivale a `approved`. La **preparación**
(`preparation.status`) se deriva de ambos estados para las etapas posteriores:
`draft` (sin ficha o incompleta sin aprobación efectiva),
`ready_for_approval` (completa pero no aprobada), `approved` (aprobación efectiva
vigente) u `outdated` (aprobación invalidada, incluso si la ficha quedó además
incompleta). Las
etapas posteriores de selección definitiva exigen una aprobación vigente con
fingerprint coincidente.

Los snapshots corruptos se conservan en `draft.json` como evidencia y nunca se
presentan como aprobaciones válidas: `getDraftView()` y la respuesta de `approve()`
filtran los snapshots inválidos o de otro borrador; `listSnapshots()` responde `409`
si encuentra corrupción en un snapshot del borrador y `getSnapshot()` responde `409`
si el snapshot solicitado está corrupto. Una aprobación posterior no borra los
snapshots históricos corruptos. Antes de rotar `draft.json` a `draft.json.bak`, el
almacenamiento exige que el main sea estructuralmente válido y que todos sus
snapshots superen la validación canónica de integridad y pertenezcan al mismo
`draft.id` (`preparationId === draft.id`); ante cualquier inconsistencia no se rota
el backup y se conserva el `.bak` anterior.

### Contexto de productos para el agente

Antes de generar o corregir una propuesta, el backend incluye en el prompt el catálogo
de solo lectura actual:

- categorías hoja activas (ruta, slug e id);
- atributos activos con tipo (`TEXTO`, `NUMERO`, `BOOLEANO`), unidad, tipo de
  visualización (`text`, `color`, `image`) y todos sus valores activos;
- relaciones detectadas entre categorías hoja y el atributo `Material` cuando el
  nombre/slug de la categoría coincide con un valor activo (orientativas y sujetas
  a confirmación humana; no existe una tabla de relación en el esquema);
- hasta 150 productos activos (orden alfabético): nombre, categoría, atributo principal
  con sus valores activos, atributos secundarios y presentaciones activas
  (`unidadesReferencia`, `minimo`, `salto`, `principal`, `orden`);
- reglas de negocio del catálogo (atributo principal inmutable, variantes, tipos,
  presentaciones, decisiones humanas) y prohibiciones de invención.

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
   estado y conflictos. Acciones: aceptar, editar, pendiente y rechazar. El botón
   **Agregar atributo** permite incorporar un atributo manual existente y activo del
   catálogo con uno de sus valores activos.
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

## Modo externo (`IMPORTADOR_MODE=external`)

Con `IMPORTADOR_MODE=external` el backend no inicia OpenCode propio y rechaza
el chat antiguo (`opencode/*`, `messages`, `proposals/generate|retry`, sesión y
cancelar), además de bloquear adjuntos y búsqueda/preview de imágenes del
importador. Los borradores, ediciones de propuesta, aprobación y publicación
siguen disponibles. La conversación se realiza en OpenCode con el workspace
hermano `importador-productos-plus/`, que usa:

- `POST /admin/importador/drafts/:id/proposals/external`: ingiere una propuesta
  v1.0 generada fuera del backend, reutilizando validación y merge existentes.
- `POST /admin/importador/drafts/:id/proposals/attributes/custom`: agrega un
  atributo secundario libre para revisión humana.
- `PATCH /admin/importador/drafts/:id/proposals/category` acepta también una
  categoría nueva (`name`, `idCategoriaPadre` opcional); queda como nueva y se
  crea al publicar tras la confirmación humana.
- `POST /admin/importador/drafts/:id/accept-all`: acepta en una operación las
  secciones y elementos válidos pendientes; conserva rechazados e incompletos.
- `POST /admin/importador/drafts/:id/publish`: además de lo existente, crea en
  la misma transacción la categoría nueva (validando padre, slug y unicidad),
  atributos principales/secundarios nuevos y valores de eje nuevos; los valores
  de atributos secundarios se guardan directos en `ProductoAtributo`. Los
  atributos, valores o categorías inactivos no se reactivan y un fallo revierte
  todo. No requiere migraciones de base de datos.

El servidor local de `importador-productos-plus` escucha en
`http://127.0.0.1:3211` y nunca expone las credenciales del backend al
navegador. Las imágenes de producto y variantes siguen siendo responsabilidad
de `importador-imagenes-plus`.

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

- La respuesta conversacional del agente se muestra en el chat; la propuesta
  estructurada, el editor de atributos y la aprobación con snapshots ya están
  implementados en el Importador actual.
- No hay galería avanzada ni búsqueda web de imágenes.
- El contexto de productos está limitado a los primeros 150 productos activos por nombre;
  no hay búsqueda dinámica desde el agente.
- No hay importación a Neon.
- Si OpenCode se reinicia y la sesión se pierde, el siguiente mensaje incluye
  un bloque de contexto recuperado con el nombre, mensaje inicial y últimos
  mensajes del borrador.
- Si se cancela una operación y la sesión queda ocupada, el manager la desvincula
  y el siguiente mensaje crea una sesión nueva con contexto recuperado.
- `syncDirectory()` es best-effort y no garantiza durabilidad absoluta de la
  entrada de directorio ante cortes de energía, aunque las sustituciones usan
  `rename` atómico y temporales con `fsync`.
- **Limitaciones de pruebas E2E actuales:** los E2E backend aislados de la fase
  base inyectan `req.user` por middleware; el E2E aislado de B.2 ejercita JWT y
  `RolesGuard` reales con secretos locales y almacenamiento temporal, sin Neon. En
  general no se ejecutan pruebas contra Neon, Cloudinary, OpenCode real ni
  proveedores externos. El E2E frontend mockea la API y no prueba la integración
  real con NestJS; no existe un arnés de tests unitarios de componentes/hooks React
  con DOM.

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
