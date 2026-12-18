import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { EstadoGenerico, Prisma } from '@prisma/client';
import { ListarAdminQueryDto } from '../../common/dto/listar-admin.dto.js';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import { mapCatalogoError } from '../../common/utils/catalogo-error.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ActualizarMarcaDto } from './dto/actualizar-marca.dto.js';
import { CrearMarcaDto } from './dto/crear-marca.dto.js';
import { MarcaDto, MarcasPaginadasDto } from './dto/marca.dto.js';

const MARCA_SELECT = {
  idMarca: true,
  nombre: true,
  estado: true,
} satisfies Prisma.MarcaSelect;

/**
 * Row of the public listing. The `LEFT JOIN LATERAL` always returns one row
 * (the count), so the page columns are null only when the page is empty.
 */
interface FilaMarcaPublica {
  id_marca: number | null;
  nombre: string | null;
  estado: EstadoGenerico | null;
  total: number;
}

function esMarcaDePagina(
  fila: FilaMarcaPublica,
): fila is FilaMarcaPublica & {
  id_marca: number;
  nombre: string;
  estado: EstadoGenerico;
} {
  return fila.id_marca !== null && fila.nombre !== null && fila.estado !== null;
}

@Injectable()
export class MarcasService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(paginacion: PaginacionDto, estado?: EstadoGenerico): Promise<MarcasPaginadasDto> {
    const where: Prisma.MarcaWhereInput = estado ? { estado } : {};
    const [total, filas] = await this.prisma.$transaction([
      this.prisma.marca.count({ where }),
      this.prisma.marca.findMany({
        where,
        orderBy: { nombre: 'asc' },
        skip: (paginacion.page - 1) * paginacion.limit,
        take: paginacion.limit,
        select: MARCA_SELECT,
      }),
    ]);

    return {
      data: filas,
      meta: { page: paginacion.page, limit: paginacion.limit, total },
    };
  }

  listarPublicas(paginacion: PaginacionDto): Promise<MarcasPaginadasDto> {
    return this.listarActivas(paginacion);
  }

  listarAdmin(paginacion: ListarAdminQueryDto): Promise<MarcasPaginadasDto> {
    return this.listar(
      paginacion,
      paginacion.mostrarDesactivados === false ? EstadoGenerico.Activo : undefined,
    );
  }

  /**
   * Public, active-only listing in a single statement: the windowed page and
   * `meta.total` travel together, so no `BEGIN`/`COMMIT` and no second COUNT.
   * The empty page still returns `total`, because the count row survives the
   * LEFT JOIN LATERAL.
   */
  private async listarActivas(paginacion: PaginacionDto): Promise<MarcasPaginadasDto> {
    const { page, limit } = paginacion;

    const filas = await this.prisma.$queryRaw<FilaMarcaPublica[]>(Prisma.sql`
      WITH filtrados AS (
        SELECT id_marca, nombre, estado
          FROM marca
         WHERE estado = ${EstadoGenerico.Activo}::"EstadoGenerico"
      )
      SELECT f.id_marca, f.nombre, f.estado, t.total
        FROM (SELECT count(*)::int AS total FROM filtrados) t
        LEFT JOIN LATERAL (
          SELECT id_marca, nombre, estado
            FROM filtrados
           ORDER BY nombre ASC
           LIMIT ${limit} OFFSET ${(page - 1) * limit}
        ) f ON true
    `);

    return {
      data: filas.filter(esMarcaDePagina).map((fila) => ({
        idMarca: fila.id_marca,
        nombre: fila.nombre,
        estado: fila.estado,
      })),
      meta: { page, limit, total: filas[0]?.total ?? 0 },
    };
  }

  async crear(dto: CrearMarcaDto): Promise<MarcaDto> {
    const nombre = dto.nombre.trim();
    await this.assertNombreDisponible(nombre);

    try {
      return await this.prisma.marca.create({
        data: { nombre },
        select: MARCA_SELECT,
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe una marca con ese nombre.');
    }
  }

  async actualizar(idMarca: number, dto: ActualizarMarcaDto): Promise<MarcaDto> {
    if (dto.nombre === undefined) {
      throw new BadRequestException('Debe indicar el nombre de la marca.');
    }

    const nombre = dto.nombre.trim();
    await this.assertNombreDisponible(nombre, idMarca);

    try {
      return await this.prisma.marca.update({
        where: { idMarca },
        data: { nombre },
        select: MARCA_SELECT,
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe una marca con ese nombre.');
    }
  }

  async cambiarEstado(idMarca: number, estado: EstadoGenerico): Promise<MarcaDto> {
    try {
      return await this.prisma.marca.update({
        where: { idMarca },
        data: { estado },
        select: MARCA_SELECT,
      });
    } catch (error) {
      throw mapCatalogoError(error);
    }
  }

  private async assertNombreDisponible(nombre: string, excluirId?: number): Promise<void> {
    const repetida = await this.prisma.marca.findFirst({
      where: {
        nombre: { equals: nombre, mode: 'insensitive' },
        ...(excluirId !== undefined ? { idMarca: { not: excluirId } } : {}),
      },
      select: { idMarca: true },
    });
    if (repetida) throw new ConflictException('Ya existe una marca con ese nombre.');
  }
}
