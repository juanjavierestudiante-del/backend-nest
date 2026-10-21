import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EstadoGenerico, Prisma } from '@prisma/client';
import { mapCatalogoError } from '../../common/utils/catalogo-error.util.js';
import { generarSlug } from '../../common/utils/slug.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ActualizarCategoriaDto } from './dto/actualizar-categoria.dto.js';
import { CrearCategoriaDto } from './dto/crear-categoria.dto.js';
import { CategoriaDto } from './dto/categoria.dto.js';

const CATEGORIA_SELECT = {
  idCategoria: true,
  idCategoriaPadre: true,
  nombre: true,
  slug: true,
  descripcion: true,
  imagenUrl: true,
  orden: true,
  estado: true,
} satisfies Prisma.CategoriaSelect;

type CategoriaRow = Prisma.CategoriaGetPayload<{ select: typeof CATEGORIA_SELECT }>;
type CategoriaNodo = CategoriaRow & { subcategorias: CategoriaNodo[] };

const ORDEN: Prisma.CategoriaOrderByWithRelationInput[] = [{ orden: 'asc' }, { nombre: 'asc' }];

/** Indexes flat rows by id and nests each node under its parent. */
export function construirArbol(filas: CategoriaRow[]): CategoriaNodo[] {
  const mapa = new Map<number, CategoriaNodo>();
  for (const fila of filas) mapa.set(fila.idCategoria, { ...fila, subcategorias: [] });

  for (const fila of filas) {
    if (fila.idCategoriaPadre === null) continue;
    const padre = mapa.get(fila.idCategoriaPadre);
    const nodo = mapa.get(fila.idCategoria);
    if (padre && nodo) padre.subcategorias.push(nodo);
  }

  const porOrden = (a: CategoriaNodo, b: CategoriaNodo): number =>
    a.orden - b.orden || a.nombre.localeCompare(b.nombre, 'es');

  for (const nodo of mapa.values()) nodo.subcategorias.sort(porOrden);

  return filas
    .filter((fila) => fila.idCategoriaPadre === null || !mapa.has(fila.idCategoriaPadre))
    .map((fila) => mapa.get(fila.idCategoria)!)
    .sort(porOrden);
}

function extraerSubarbol(filas: CategoriaRow[], idCategoria: number): CategoriaNodo | null {
  const arbol = construirArbol(filas);
  const pila = [...arbol];
  while (pila.length > 0) {
    const nodo = pila.pop()!;
    if (nodo.idCategoria === idCategoria) return nodo;
    pila.push(...nodo.subcategorias);
  }
  return null;
}

@Injectable()
export class CategoriasService {
  constructor(private readonly prisma: PrismaService) {}

  async listarPublicas(): Promise<CategoriaNodo[]> {
    const filas = await this.prisma.categoria.findMany({
      where: { estado: EstadoGenerico.Activo },
      orderBy: ORDEN,
      select: CATEGORIA_SELECT,
    });
    return construirArbol(filas);
  }

  async listarAdmin(): Promise<CategoriaNodo[]> {
    const filas = await this.prisma.categoria.findMany({
      orderBy: ORDEN,
      select: CATEGORIA_SELECT,
    });
    return construirArbol(filas);
  }

  async obtenerPublicaPorSlug(slug: string): Promise<CategoriaNodo> {
    const filas = await this.prisma.categoria.findMany({
      where: { estado: EstadoGenerico.Activo },
      orderBy: ORDEN,
      select: CATEGORIA_SELECT,
    });
    const fila = filas.find((categoria) => categoria.slug === slug);
    if (!fila) throw new NotFoundException('Categoría no encontrada.');
    return extraerSubarbol(filas, fila.idCategoria)!;
  }

  async obtenerAdminPorId(idCategoria: number): Promise<CategoriaNodo> {
    const filas = await this.prisma.categoria.findMany({
      orderBy: ORDEN,
      select: CATEGORIA_SELECT,
    });
    const nodo = extraerSubarbol(filas, idCategoria);
    if (!nodo) throw new NotFoundException('Categoría no encontrada.');
    return nodo;
  }

  async crear(dto: CrearCategoriaDto): Promise<CategoriaDto> {
    const nombre = dto.nombre.trim();
    const idCategoriaPadre = dto.idCategoriaPadre ?? null;
    const slug = this.slugPara(nombre);

    if (idCategoriaPadre !== null) await this.assertPadreExiste(idCategoriaPadre);
    await this.assertNombreDisponible(nombre, idCategoriaPadre);
    await this.assertSlugDisponible(slug);

    try {
      const creada = await this.prisma.categoria.create({
        data: {
          nombre,
          slug,
          idCategoriaPadre,
          descripcion: dto.descripcion ?? null,
          orden: dto.orden ?? 0,
        },
        select: CATEGORIA_SELECT,
      });
      return { ...creada, subcategorias: [] };
    } catch (error) {
      throw mapCatalogoError(
        error,
        'Ya existe una categoría con ese nombre o slug en esta ubicación.',
      );
    }
  }

  async actualizar(idCategoria: number, dto: ActualizarCategoriaDto): Promise<CategoriaDto> {
    const actual = await this.prisma.categoria.findUnique({
      where: { idCategoria },
      select: { idCategoria: true, idCategoriaPadre: true, nombre: true },
    });
    if (!actual) throw new NotFoundException('Categoría no encontrada.');

    const cambiaPadre = Object.prototype.hasOwnProperty.call(dto, 'idCategoriaPadre');
    const idCategoriaPadre = cambiaPadre ? (dto.idCategoriaPadre ?? null) : actual.idCategoriaPadre;
    const cambiaNombre = dto.nombre !== undefined;
    const nombre = cambiaNombre ? dto.nombre!.trim() : actual.nombre;

    if (cambiaPadre && idCategoriaPadre !== null) {
      await this.assertPadreExiste(idCategoriaPadre);
      await this.assertSinCiclo(idCategoria, idCategoriaPadre);
    }
    if (cambiaNombre || cambiaPadre) {
      await this.assertNombreDisponible(nombre, idCategoriaPadre, idCategoria);
    }

    const data: Prisma.CategoriaUncheckedUpdateInput = {};
    if (cambiaNombre) {
      const slug = this.slugPara(nombre);
      await this.assertSlugDisponible(slug, idCategoria);
      data.nombre = nombre;
      data.slug = slug;
    }
    if (cambiaPadre) data.idCategoriaPadre = idCategoriaPadre;
    if (Object.prototype.hasOwnProperty.call(dto, 'descripcion')) {
      data.descripcion = dto.descripcion ?? null;
    }
    if (dto.orden !== undefined) data.orden = dto.orden;

    try {
      const actualizada = await this.prisma.categoria.update({
        where: { idCategoria },
        data,
        select: CATEGORIA_SELECT,
      });
      return { ...actualizada, subcategorias: [] };
    } catch (error) {
      throw mapCatalogoError(
        error,
        'Ya existe una categoría con ese nombre o slug en esta ubicación.',
      );
    }
  }

  async cambiarEstado(
    idCategoria: number,
    estado: EstadoGenerico,
  ): Promise<{ data: CategoriaDto; hijosInactivados: number }> {
    const actual = await this.prisma.categoria.findUnique({
      where: { idCategoria },
      select: { idCategoria: true, estado: true },
    });
    if (!actual) throw new NotFoundException('Categoría no encontrada.');

    if (actual.estado === estado) {
      const data = await this.obtenerAdminPorId(idCategoria);
      return { data, hijosInactivados: 0 };
    }

    try {
      if (estado === EstadoGenerico.Inactivo) {
        const hijosInactivados = await this.prisma.$transaction(async (tx) => {
          const activos = await tx.$queryRaw<{ total: number }[]>(Prisma.sql`
            WITH RECURSIVE descendientes AS (
              SELECT id_categoria, estado
                FROM categoria
               WHERE id_categoria_padre = ${idCategoria}
              UNION ALL
              SELECT c.id_categoria, c.estado
                FROM categoria c
                INNER JOIN descendientes d ON c.id_categoria_padre = d.id_categoria
            )
            SELECT COUNT(*)::int AS total
              FROM descendientes
             WHERE estado = 'Activo'
          `);
          await tx.categoria.update({
            where: { idCategoria },
            data: { estado: EstadoGenerico.Inactivo },
          });
          return activos[0]?.total ?? 0;
        });
        const data = await this.obtenerAdminPorId(idCategoria);
        return { data, hijosInactivados };
      }

      await this.prisma.categoria.update({
        where: { idCategoria },
        data: { estado: EstadoGenerico.Activo },
      });
      const data = await this.obtenerAdminPorId(idCategoria);
      return { data, hijosInactivados: 0 };
    } catch (error) {
      throw mapCatalogoError(error);
    }
  }

  private slugPara(nombre: string): string {
    const slug = generarSlug(nombre);
    if (!slug) {
      throw new BadRequestException('El nombre no permite generar un slug válido.');
    }
    return slug;
  }

  private async assertPadreExiste(idCategoriaPadre: number): Promise<void> {
    const padre = await this.prisma.categoria.findUnique({
      where: { idCategoria: idCategoriaPadre },
      select: { idCategoria: true },
    });
    if (!padre) throw new NotFoundException('Categoría padre no encontrada.');
  }

  private async assertNombreDisponible(
    nombre: string,
    idCategoriaPadre: number | null,
    excluirId?: number,
  ): Promise<void> {
    const repetida = await this.prisma.categoria.findFirst({
      where: {
        idCategoriaPadre,
        nombre: { equals: nombre, mode: 'insensitive' },
        ...(excluirId !== undefined ? { idCategoria: { not: excluirId } } : {}),
      },
      select: { idCategoria: true },
    });
    if (repetida) {
      throw new ConflictException('Ya existe una categoría con ese nombre en esta ubicación.');
    }
  }

  private async assertSlugDisponible(slug: string, excluirId?: number): Promise<void> {
    const repetido = await this.prisma.categoria.findFirst({
      where: {
        slug,
        ...(excluirId !== undefined ? { idCategoria: { not: excluirId } } : {}),
      },
      select: { idCategoria: true },
    });
    if (repetido) throw new ConflictException('Ya existe una categoría con ese nombre.');
  }

  /**
   * The schema has no SQL check for cycles, so the app walks the parent chain
   * with a parameterized recursive CTE before moving a category.
   */
  private async assertSinCiclo(idCategoria: number, idCategoriaPadre: number): Promise<void> {
    const ciclo = await this.prisma.$queryRaw<{ id_categoria: number }[]>(Prisma.sql`
      WITH RECURSIVE ancestros AS (
        SELECT id_categoria, id_categoria_padre
          FROM categoria
         WHERE id_categoria = ${idCategoriaPadre}
        UNION ALL
        SELECT c.id_categoria, c.id_categoria_padre
          FROM categoria c
          INNER JOIN ancestros a ON c.id_categoria = a.id_categoria_padre
      )
      SELECT id_categoria
        FROM ancestros
       WHERE id_categoria = ${idCategoria}
       LIMIT 1
    `);
    if (ciclo.length > 0) {
      throw new BadRequestException(
        'No se puede mover una categoría dentro de sí misma o de una subcategoría.',
      );
    }
  }
}
