import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EstadoGenerico, EstadoProducto, Prisma } from '@prisma/client';
import { mapCatalogoError } from '../../common/utils/catalogo-error.util.js';
import { generarSlug } from '../../common/utils/slug.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ActualizarProductoDto } from './dto/actualizar-producto.dto.js';
import { CrearProductoDto } from './dto/crear-producto.dto.js';
import { ListarProductosAdminDto } from './dto/listar-productos-admin.dto.js';
import { ProductoAdminDto, ProductoAdminListadoDto } from './dto/producto.dto.js';

export const PRODUCTO_ADMIN_SELECT = {
  idProducto: true,
  idCategoria: true,
  idAtributoPrincipal: true,
  idListaPrincipal: true,
  nombre: true,
  slug: true,
  descripcionCorta: true,
  descripcion: true,
  destacado: true,
  rating: true,
  metaTitulo: true,
  metaDescripcion: true,
  estado: true,
  motivoDesactivacion: true,
  idUsuarioDesactivo: true,
  fechaDesactivacion: true,
  fechaRegistro: true,
  fechaActualizacion: true,
  fechaPublicacion: true,
  categoria: {
    select: {
      idCategoria: true,
      nombre: true,
      slug: true,
    },
  },
  atributoPrincipal: {
    select: {
      idAtributo: true,
      nombre: true,
      tipo: true,
      tipoVisualizacion: true,
    },
  },
} satisfies Prisma.ProductoSelect;

type ProductoAdminRow = Prisma.ProductoGetPayload<{ select: typeof PRODUCTO_ADMIN_SELECT }>;

export function toProductoAdminDto(row: ProductoAdminRow): ProductoAdminDto {
  return {
    ...row,
    rating: row.rating !== null ? row.rating.toString() : null,
  };
}

@Injectable()
export class ProductosService {
  constructor(private readonly prisma: PrismaService) {}

  async listarAdmin(paginacion: ListarProductosAdminDto): Promise<ProductoAdminListadoDto> {
    const where: Prisma.ProductoWhereInput = {};
    if (paginacion.idCategoria !== undefined) where.idCategoria = paginacion.idCategoria;
    if (paginacion.estado !== undefined) where.estado = paginacion.estado;
    if (paginacion.busqueda) {
      const term = paginacion.busqueda.trim();
      where.OR = [
        { nombre: { contains: term, mode: 'insensitive' } },
        { slug: { contains: term, mode: 'insensitive' } },
      ];
    }

    const [total, filas] = await Promise.all([
      this.prisma.producto.count({ where }),
      this.prisma.producto.findMany({
        where,
        orderBy: [{ fechaRegistro: 'desc' }, { idProducto: 'desc' }],
        skip: (paginacion.page - 1) * paginacion.limit,
        take: paginacion.limit,
        select: PRODUCTO_ADMIN_SELECT,
      }),
    ]);

    return {
      data: filas.map(toProductoAdminDto),
      meta: {
        page: paginacion.page,
        limit: paginacion.limit,
        total,
      },
    };
  }

  async obtenerAdminPorId(idProducto: number): Promise<ProductoAdminDto> {
    const fila = await this.prisma.producto.findUnique({
      where: { idProducto },
      select: PRODUCTO_ADMIN_SELECT,
    });
    if (!fila) throw new NotFoundException('Producto no encontrado.');
    return toProductoAdminDto(fila);
  }

  async crear(dto: CrearProductoDto): Promise<ProductoAdminDto> {
    const nombre = dto.nombre.trim();
    const slug = generarSlug(nombre);
    if (!slug) {
      throw new BadRequestException('El nombre no permite generar un slug válido.');
    }

    await this.assertCategoriaHoja(dto.idCategoria);
    if (dto.idAtributoPrincipal) {
      await this.assertAtributoPrincipalActivo(dto.idAtributoPrincipal);
    }

    // No SELECT ... FOR UPDATE is needed during creation because the product row does not exist yet.
    // Slug uniqueness is enforced by the database unique index ('producto_slug_key'),
    // and circular reference with lista_precio is resolved atomically inside this $transaction.
    try {
      const creado = await this.prisma.$transaction(async (tx) => {
        const nuevo = await tx.producto.create({
          data: {
            idCategoria: dto.idCategoria,
            idAtributoPrincipal: dto.idAtributoPrincipal ?? null,
            nombre,
            slug,
            descripcionCorta: dto.descripcionCorta ?? null,
            descripcion: dto.descripcion ?? null,
            destacado: dto.destacado ?? false,
            metaTitulo: dto.metaTitulo ?? null,
            metaDescripcion: dto.metaDescripcion ?? null,
            estado: EstadoProducto.Borrador,
          },
          select: { idProducto: true },
        });

        // id_lista_principal is assigned by the AFTER INSERT trigger: re-read the row
        return tx.producto.findUniqueOrThrow({
          where: { idProducto: nuevo.idProducto },
          select: PRODUCTO_ADMIN_SELECT,
        });
      });

      return toProductoAdminDto(creado);
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe un producto con ese nombre o slug.');
    }
  }

  async actualizar(idProducto: number, dto: ActualizarProductoDto): Promise<ProductoAdminDto> {
    const actual = await this.prisma.producto.findUnique({
      where: { idProducto },
      select: { idProducto: true, idCategoria: true, nombre: true, estado: true },
    });
    if (!actual) throw new NotFoundException('Producto no encontrado.');

    if (dto.idCategoria !== undefined && dto.idCategoria !== actual.idCategoria) {
      if (
        actual.estado === EstadoProducto.Inactivo ||
        actual.estado === EstadoProducto.Descontinuado
      ) {
        throw new ConflictException(
          'No se puede cambiar la categoría de un producto inactivo o descontinuado.',
        );
      }
      await this.assertCategoriaHoja(dto.idCategoria);
    }

    let slug: string | undefined;
    if (dto.nombre !== undefined) {
      slug = generarSlug(dto.nombre);
      if (!slug) {
        throw new BadRequestException('El nombre no permite generar un slug válido.');
      }
    }

    try {
      const actualizado = await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw(
          Prisma.sql`SELECT id_producto FROM producto WHERE id_producto = ${idProducto} FOR UPDATE`,
        );

        return tx.producto.update({
          where: { idProducto },
          data: {
            ...(dto.idCategoria !== undefined ? { idCategoria: dto.idCategoria } : {}),
            ...(dto.nombre !== undefined ? { nombre: dto.nombre, slug } : {}),
            ...(dto.descripcionCorta !== undefined ? { descripcionCorta: dto.descripcionCorta } : {}),
            ...(dto.descripcion !== undefined ? { descripcion: dto.descripcion } : {}),
            ...(dto.destacado !== undefined ? { destacado: dto.destacado } : {}),
            ...(dto.metaTitulo !== undefined ? { metaTitulo: dto.metaTitulo } : {}),
            ...(dto.metaDescripcion !== undefined ? { metaDescripcion: dto.metaDescripcion } : {}),
          },
          select: PRODUCTO_ADMIN_SELECT,
        });
      });

      return toProductoAdminDto(actualizado);
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe un producto con ese nombre o slug.');
    }
  }

  private async assertCategoriaHoja(idCategoria: number): Promise<void> {
    const categoria = await this.prisma.categoria.findUnique({
      where: { idCategoria },
      include: { subcategorias: { select: { idCategoria: true } } },
    });
    if (!categoria) {
      throw new NotFoundException('Categoría no encontrada.');
    }
    if (categoria.subcategorias.length > 0) {
      throw new ConflictException(
        'Los productos solo pueden colgar de categorías hoja (sin subcategorías).',
      );
    }
  }

  private async assertAtributoPrincipalActivo(idAtributo: number): Promise<void> {
    const atributo = await this.prisma.atributo.findUnique({
      where: { idAtributo },
      select: { idAtributo: true, estado: true },
    });
    if (!atributo || atributo.estado !== EstadoGenerico.Activo) {
      throw new BadRequestException('El atributo principal no existe o no está activo.');
    }
  }
}
