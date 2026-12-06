# Trinity Party REST API (`backend-nest`)

API REST para la plataforma comercial de Trinity Party, desarrollada con **NestJS 11**, **TypeScript** (modo estricto) y **Prisma ORM 7** sobre **PostgreSQL en Neon**.

---

## Características Principales

- **Arquitectura Modular**: Módulos desacoplados para catálogo, productos, variantes, atributos, marcas, categorías, carrito, pedidos, inventario, entrega, usuarios y autenticación.
- **Seguridad Rigurosa**:
  - Autenticación JWT: Access Token (15 min) vía header `Authorization: Bearer` y Refresh Token rotativo (7 días) transmitido por cookie segura `httpOnly`.
  - Contraseñas hasheadas con **Argon2id**.
  - Control de acceso por roles (**RBAC**): `ADMIN`, `EMPLEADO`, `CLIENTE`.
  - Protección de cabeceras con **Helmet**, CORS estricto y **Rate Limiting** granular con `@nestjs/throttler`.
- **Integridad y Concurrencia**:
  - Bloqueos ordenados a nivel de fila (`SELECT ... FOR UPDATE`) para evitar condiciones de carrera en inventario y carritos concurrentes.
  - Snapshot inmutable de nombres, SKUs y precios al crear pedidos.
  - Más de 20 reglas comerciales validadas por triggers y funciones PL/pgSQL directamente en base de datos.
- **Base de Datos Serverless**: PostgreSQL alojado en [Neon](https://neon.tech) con pooling para runtime y conexiones directas para migraciones.
- **Reportes**: Estadísticas de ventas por día y estado, más reporte PDF de pedidos por rango de fechas.
- **Documentación Swagger**: Documentación interactiva autogenerada en `/docs` (disponible en desarrollo).

---

## Requisitos

- **Node.js**: Versión 22 o superior.
- **Gestor de paquetes**: `pnpm` (no usar npm ni yarn).
- **Base de datos**: Proyecto y rama configurados en [Neon](https://neon.tech).

---

## Instalación y Uso Rápido

1. **Clonar e instalar dependencias**:
   ```bash
   pnpm install
   ```

2. **Configurar el entorno**:
   Copia el archivo base y ajusta las variables en `.env`:
   ```bash
   cp .env.example .env
   ```
   *Para detalles de cada variable y modo de cookies, consulta [docs/configuracion.md](docs/configuracion.md).*

3. **Conexión a Neon**:
   Obtén las dos cadenas de conexión desde la consola de Neon y colócalas en tu `.env`:
   - `DATABASE_URL`: Cadena **pooled** (host con `-pooler`) para el runtime de la API.
   - `DIRECT_URL`: Cadena **directa** (host sin `-pooler`) para Prisma Migrate.
   *Ambas cadenas deben incluir `sslmode=require`.*

4. **Aplicar migraciones y generar el cliente**:
   ```bash
   pnpm exec prisma migrate deploy
   pnpm prisma:generate
   ```

5. **Iniciar en modo desarrollo**:
   ```bash
   pnpm start:dev
   ```
   La API estará disponible en `http://localhost:3000` y la documentación interactiva en `http://localhost:3000/docs`.

---

## Estructura del Proyecto

```text
.
├── prisma/                    # Schema de Prisma, migraciones SQL y seeds
│   ├── migrations/            # Historial de migraciones DDL y triggers PL/pgSQL
│   └── schema.prisma          # Definición de modelos de base de datos
├── src/
│   ├── common/                # Decoradores, DTOs compartidos, filtros, guards y utilidades
│   │   ├── decorators/        # @Roles, @Public, @CurrentUser
│   │   ├── guards/            # JwtAuthGuard, RolesGuard
│   │   └── utils/             # Bloqueos de carrito/stock y utilidades de moneda
│   ├── config/                # Validación estricta de entorno (env.validation.ts) y logger
│   ├── modules/               # Módulos de dominio comercial
│   │   ├── atributos/         # Atributos globales y valores tipados
│   │   ├── auth/              # Registro, login, refresh tokens y roles
│   │   ├── carrito/           # Carrito persistente y líneas de compra
│   │   ├── catalogo/          # Lectura y búsqueda pública de productos
│   │   ├── categorias/        # Árbol de categorías y reglas de categoría hoja
│   │   ├── entrega/           # Puntos de entrega y configuración de envíos
│   │   ├── inventario/        # Movimientos de stock y bitácora
│   │   ├── marcas/            # Marcas comerciales
│   │   ├── pedidos/           # Ciclo de pedidos (crear, confirmar, cancelar, entregar)
│   │   ├── productos/         # Variantes, presentaciones y listas de precios
│   │   └── users/             # Gestión de perfiles y usuarios
│   ├── prisma/                # PrismaService con adaptador serverless de Neon
│   ├── app.module.ts          # Módulo raíz de la aplicación
│   ├── app.setup.ts           # Configuración global (Pipes, Helmet, Throttler, Swagger)
│   └── main.ts                # Punto de entrada HTTP
├── test/                      # Pruebas e2e y suites de integración
├── docs/                      # Documentación técnica detallada
└── package.json               # Dependencias y scripts
```

---

## Scripts Principales

| Script | Descripción |
| --- | --- |
| `pnpm start:dev` | Inicia el servidor con recarga en caliente (*watch mode*). |
| `pnpm build` | Compila el código TypeScript a la carpeta `dist/`. |
| `pnpm start:prod` | Ejecuta la aplicación compilada en modo producción. |
| `pnpm test` | Ejecuta la suite de pruebas unitarias con Jest. |
| `pnpm test:e2e` | Ejecuta las pruebas de integración e2e contra base de datos. |
| `pnpm lint` | Analiza el código con ESLint. |
| `pnpm format` | Formatea el código con Prettier. |
| `pnpm prisma:migrate` | Ejecuta migraciones en entorno de desarrollo (`prisma migrate dev`). |
| `pnpm prisma:studio` | Abre la consola gráfica web de Prisma Studio. |

> La lista y explicación completa de todos los scripts disponibles está en [docs/desarrollo.md](docs/desarrollo.md).

---

## Índice de Documentación

Para profundizar en la arquitectura, configuración o consumo de la API, consulte los siguientes documentos:

- 🏛️ **[Arquitectura del Sistema](docs/arquitectura.md)**: Flujo de peticiones, diseño de capas, ciclo de vida de pedidos y concurrencia.
- ⚙️ **[Configuración y Variables de Entorno](docs/configuracion.md)**: Guía de `.env`, pooling de Neon y modos de cookies.
- 📡 **[Catálogo de Endpoints de la API](docs/api.md)**: Lista completa de rutas, métodos, roles requeridos y descripciones.
- 🚦 **[Políticas de Rate Limiting](docs/rate-limiting.md)**: Límites de peticiones por endpoint, ventanas de tiempo y consideraciones de proxy.
- 🛍️ **[Notas del Catálogo Público](docs/catalogo-publico.md)**: Detalles sobre joins y disponibilidad de pares lista × presentación.
- 🛠️ **[Guía de Desarrollo y Pruebas](docs/desarrollo.md)**: Requisitos, ramas efímeras de base de datos para pruebas y convenciones.
- 📜 **[Historial de Cambios (CHANGELOG)](CHANGELOG.md)**: Historial cronológico de cambios organizado por fases y commits.
- 📋 **[Informe Histórico de la Fase 1](docs/informe-fase-1.md)**: Memoria técnica del port del schema y primeras pruebas de integración.
