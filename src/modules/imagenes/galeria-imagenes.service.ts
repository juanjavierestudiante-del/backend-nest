import { Injectable } from '@nestjs/common';
import { EstadoGenerico, EstadoProducto, Prisma } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  FiltroGaleriaImagenes,
  GaleriaImagenesRespuestaDto,
  GaleriaImagenesResumenDto,
  GaleriaProductoDto,
  ListarGaleriaImagenesDto,
} from './dto/galeria-imagenes.dto.js';

const GALERIA_PRODUCTO_SELECT = {
  idProducto: true,
  nombre: true,
  slug: true,
  estado: true,
  categoria: {
    select: {
      idCategoria: true,
      nombre: true,
      slug: true,
    },
  },
  imagenes: {
    where: { estado: EstadoGenerico.Activo },
    select: {
      idImagen: true,
      idProducto: true,
      url: true,
      principal: true,
      ordenImagen: true,
    },
    orderBy: [{ principal: 'desc' }, { ordenImagen: 'asc' }, { idImagen: 'asc' }],
  },
  variantes: {
    select: {
      idVariante: true,
      sku: true,
      estado: true,
      valor: {
        select: {
          valor: true,
          visualValue: true,
        },
      },
      imagenes: {
        where: { estado: EstadoGenerico.Activo },
        select: {
          idImagen: true,
          idVariante: true,
          url: true,
          principal: true,
          ordenImagen: true,
        },
        orderBy: [{ principal: 'desc' }, { ordenImagen: 'asc' }, { idImagen: 'asc' }],
      },
    },
    orderBy: [{ idVariante: 'asc' }],
  },
} satisfies Prisma.ProductoSelect;

type GaleriaProductoRow = Prisma.ProductoGetPayload<{ select: typeof GALERIA_PRODUCTO_SELECT }>;

interface FilaResumenGaleria {
  productosTotal: number;
  productosConImagen: number;
  productosSinImagen: number;
  variantesTotal: number;
  variantesConImagen: number;
}

function whereCobertura(filtro: FiltroGaleriaImagenes): Prisma.ProductoWhereInput | null {
  switch (filtro) {
    case FiltroGaleriaImagenes.FALTANTES:
      return {
        OR: [
          { imagenes: { none: { estado: EstadoGenerico.Activo } } },
          {
            variantes: {
              some: { imagenes: { none: { estado: EstadoGenerico.Activo } } },
            },
          },
        ],
      };
    case FiltroGaleriaImagenes.PRODUCTO_SIN_IMAGEN:
      return { imagenes: { none: { estado: EstadoGenerico.Activo } } };
    case FiltroGaleriaImagenes.VARIANTES_SIN_IMAGEN:
      return {
        variantes: {
          some: { imagenes: { none: { estado: EstadoGenerico.Activo } } },
        },
      };
    case FiltroGaleriaImagenes.COMPLETOS:
      return {
        imagenes: { some: { estado: EstadoGenerico.Activo } },
        variantes: {
          none: { imagenes: { none: { estado: EstadoGenerico.Activo } } },
        },
      };
    case FiltroGaleriaImagenes.TODOS:
      return null;
  }
}

export function construirFiltroBaseGaleria(
  filtros: ListarGaleriaImagenesDto,
): Prisma.ProductoWhereInput {
  const where: Prisma.ProductoWhereInput = {};
  if (filtros.idCategoria !== undefined) where.idCategoria = filtros.idCategoria;
  if (filtros.estado !== undefined) {
    where.estado = filtros.estado;
  } else if (filtros.mostrarDesactivados === false) {
    where.estado = { notIn: [EstadoProducto.Inactivo, EstadoProducto.Descontinuado] };
  }
  const term = filtros.busqueda?.trim();
  if (term) {
    where.OR = [
      { nombre: { contains: term, mode: 'insensitive' } },
      { slug: { contains: term, mode: 'insensitive' } },
      { variantes: { some: { sku: { contains: term, mode: 'insensitive' } } } },
    ];
  }
  return where;
}

export function construirWhereGaleria(
  filtros: ListarGaleriaImagenesDto,
): Prisma.ProductoWhereInput {
  const base = construirFiltroBaseGaleria(filtros);
  const cobertura = whereCobertura(filtros.filtro);
  if (!cobertura) return base;
  return Object.keys(base).length > 0 ? { AND: [base, cobertura] } : cobertura;
}

export function toGaleriaProductoDto(row: GaleriaProductoRow): GaleriaProductoDto {
  return {
    idProducto: row.idProducto,
    nombre: row.nombre,
    slug: row.slug,
    estado: row.estado,
    categoria: row.categoria,
    imagenes: row.imagenes,
    variantes: row.variantes.map((variante) => ({
      idVariante: variante.idVariante,
      sku: variante.sku,
      valor: variante.valor?.valor ?? null,
      visualValue: variante.valor?.visualValue ?? null,
      estado: variante.estado,
      imagenes: variante.imagenes,
    })),
  };
}

@Injectable()
export class GaleriaImagenesService {
  constructor(private readonly prisma: PrismaService) {}

  async listarGaleria(filtros: ListarGaleriaImagenesDto): Promise<GaleriaImagenesRespuestaDto> {
    const where = construirWhereGaleria(filtros);
    const { page, limit } = filtros;

    const [total, filas, resumen] = await Promise.all([
      this.prisma.producto.count({ where }),
      this.prisma.producto.findMany({
        where,
        orderBy: [{ nombre: 'asc' }, { idProducto: 'asc' }],
        skip: (page - 1) * limit,
        take: limit,
        select: GALERIA_PRODUCTO_SELECT,
      }),
      this.obtenerResumen(filtros),
    ]);

    return {
      data: filas.map(toGaleriaProductoDto),
      meta: { page, limit, total },
      resumen,
    };
  }

  private async obtenerResumen(
    filtros: ListarGaleriaImagenesDto,
  ): Promise<GaleriaImagenesResumenDto> {
    const idCategoria = filtros.idCategoria ?? null;
    const estado = filtros.estado ?? null;
    const busqueda = filtros.busqueda?.trim() || null;
    const mostrarDesactivados = filtros.mostrarDesactivados !== false;

    const filas = await this.prisma.$queryRaw<FilaResumenGaleria[]>(Prisma.sql`
      SELECT
        COUNT(*)::int AS "productosTotal",
        COUNT(*) FILTER (
          WHERE EXISTS (
            SELECT 1 FROM imagen_producto ip
             WHERE ip.id_producto = p.id_producto
               AND ip.estado = 'Activo'
          )
        )::int AS "productosConImagen",
        COUNT(*) FILTER (
          WHERE NOT EXISTS (
            SELECT 1 FROM imagen_producto ip
             WHERE ip.id_producto = p.id_producto
               AND ip.estado = 'Activo'
          )
        )::int AS "productosSinImagen",
        COALESCE(SUM((
          SELECT COUNT(*) FROM producto_variante pv WHERE pv.id_producto = p.id_producto
        )), 0)::int AS "variantesTotal",
        COALESCE(SUM((
          SELECT COUNT(*) FROM producto_variante pv
           WHERE pv.id_producto = p.id_producto
             AND EXISTS (
               SELECT 1 FROM imagen_variante iv
                WHERE iv.id_variante = pv.id_variante
                  AND iv.estado = 'Activo'
             )
        )), 0)::int AS "variantesConImagen"
      FROM producto p
      WHERE (${idCategoria}::int IS NULL OR p.id_categoria = ${idCategoria}::int)
        AND (
          (${estado}::text IS NOT NULL AND p.estado::text = ${estado}::text)
          OR (
            ${estado}::text IS NULL
            AND (
              ${mostrarDesactivados}::boolean
              OR p.estado::text NOT IN ('Inactivo', 'Descontinuado')
            )
          )
        )
        AND (
          ${busqueda}::text IS NULL
          OR POSITION(lower(${busqueda}::text) IN lower(p.nombre)) > 0
          OR POSITION(lower(${busqueda}::text) IN lower(p.slug)) > 0
          OR EXISTS (
            SELECT 1 FROM producto_variante pvs
             WHERE pvs.id_producto = p.id_producto
               AND POSITION(lower(${busqueda}::text) IN lower(pvs.sku)) > 0
          )
        )
    `);

    const fila = filas[0];
    const productosTotal = Number(fila?.productosTotal ?? 0);
    const productosConImagen = Number(fila?.productosConImagen ?? 0);
    const productosSinImagen = Number(fila?.productosSinImagen ?? 0);
    const variantesTotal = Number(fila?.variantesTotal ?? 0);
    const variantesConImagen = Number(fila?.variantesConImagen ?? 0);

    return {
      productosTotal,
      productosConImagen,
      productosSinImagen,
      variantesTotal,
      variantesConImagen,
      variantesSinImagen: Math.max(0, variantesTotal - variantesConImagen),
    };
  }
}
