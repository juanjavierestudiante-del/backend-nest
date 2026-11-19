# Guía de Desarrollo

Manual de configuración, ejecución, testing y convenciones para desarrolladores y colaboradores de `backend-nest`.

---

## Requisitos Previos

- **Runtime**: Node.js versión 22 o superior (`node -v`).
- **Gestor de paquetes**: `pnpm` (no usar `npm` ni `yarn`).
- **Base de Datos**: Cuenta y proyecto activo en [Neon](https://neon.tech) (PostgreSQL serverless con ramas para desarrollo/pruebas).

---

## Preparación del Entorno Local

1. **Instalar dependencias del proyecto**:
   ```bash
   pnpm install
   ```

2. **Configurar variables de entorno**:
   Copia el archivo base y ajusta las credenciales de tu rama de desarrollo en Neon:
   ```bash
   cp .env.example .env
   ```
   *Revisa la tabla completa de variables en [docs/configuracion.md](configuracion.md).*

3. **Generar el cliente de Prisma**:
   ```bash
   pnpm prisma:generate
   ```

4. **Aplicar migraciones pendientes**:
   ```bash
   pnpm exec prisma migrate deploy
   ```

5. **(Opcional) Poblar base de datos inicial con Admin**:
   Si configuraste `ADMIN_EMAIL` y `ADMIN_PASSWORD` en `.env`:
   ```bash
   pnpm exec tsx prisma/seed.ts
   ```

---

## Scripts Disponibles

Todos los scripts definidos en `package.json` verificados:

| Comando | Acción |
| --- | --- |
| `pnpm start:dev` | Inicia el servidor de desarrollo en NestJS con recarga en caliente (*watch mode*). |
| `pnpm build` | Compila la aplicación TypeScript a JavaScript en la carpeta `dist/`. |
| `pnpm start:prod` | Ejecuta el bundle compilado de producción (`node dist/main.js`). |
| `pnpm lint` | Ejecuta ESLint en todo el proyecto para validar estándares de código. |
| `pnpm format` | Formatea los archivos TypeScript en `src/` y `test/` usando Prettier. |
| `pnpm test` | Ejecuta la suite de pruebas unitarias con Jest. |
| `pnpm test:e2e` | Ejecuta las pruebas de integración y e2e contra una base de datos real en serie (`--runInBand`). |
| `pnpm prisma:generate` | Regenera los tipos y clases del cliente `@prisma/client`. |
| `pnpm prisma:migrate` | Crea o aplica nuevas migraciones en desarrollo (`prisma migrate dev`). |
| `pnpm prisma:studio` | Abre la interfaz web gráfica de Prisma Studio para inspeccionar datos. |
| `pnpm prepare` | Inicializa los hooks de Git con Husky. |

---

## Estrategia de Pruebas

El proyecto cuenta con dos suites de pruebas diferenciadas:

### 1. Pruebas Unitarias
Cubren la lógica aislada de los servicios, validaciones de DTOs, cálculo de moneda (`dinero.util.ts`) y utilidades de bloqueo:
```bash
pnpm test
```

### 2. Pruebas de Integración y End-to-End (e2e)
Ubicadas en la carpeta `test/`. Dado que la base de datos cuenta con más de 20 triggers y restricciones estrictas que impiden borrados físicos arbitrarios, las pruebas de integración deben ejecutarse **siempre contra una rama efímera/desechable de Neon**:
```bash
# 1. Crear una rama temporal en Neon (vía CLI o consola web)
# 2. Configurar temporalmente DIRECT_URL y DATABASE_URL apuntando a la rama temporal
# 3. Aplicar migraciones en la rama temporal:
pnpm exec prisma migrate deploy

# 4. Correr la suite e2e:
pnpm test:e2e

# 5. Destruir la rama temporal en Neon al finalizar
```

---

## Flujo de Trabajo con Prisma y Base de Datos

- **Nunca editar la base de datos manualmente**: Cualquier cambio estructural debe realizarse a través de archivos de migración de Prisma.
- **Ramas en Neon**:
  - `DATABASE_URL` (pooled) se utiliza en runtime vía `@prisma/adapter-neon`.
  - `DIRECT_URL` (directa) se utiliza únicamente para ejecutar migraciones con `prisma migrate`.
- **Nuevas migraciones**:
  ```bash
  pnpm exec prisma migrate dev --name <descripcion_del_cambio>
  ```
- **Atención de Seguridad**: Nunca ejecutar `prisma migrate reset` sin autorización explícita ni contra ramas de producción.

---

## Calidad de Código y Convenciones Git

- **Commits Convencionales**: Cada commit debe representar un cambio lógico y seguir el formato:
  - `feat:` Nuevas funcionalidades.
  - `fix:` Corrección de errores.
  - `chore:` Tareas de mantenimiento, dependencias o tooling.
  - `docs:` Actualización de documentación.
  - `test:` Nuevos tests o corrección de suites existentes.
  - `refactor:` Refactorización de código sin alterar comportamiento externo.
- **Pre-commit**: Husky y `lint-staged` ejecutan automáticamente ESLint y Prettier en los archivos modificados antes de cada commit.
- **Checklist de Calidad**: Antes de dar por finalizada cualquier tarea o pull request, deben pasar con éxito:
  ```bash
  pnpm lint
  pnpm build
  pnpm test
  ```

---

## Documentos Relacionados
- [Arquitectura del Sistema](arquitectura.md)
- [Variables de Configuración](configuracion.md)
- [Catálogo de la API](api.md)
- [Informe Histórico de la Fase 1](informe-fase-1.md)
