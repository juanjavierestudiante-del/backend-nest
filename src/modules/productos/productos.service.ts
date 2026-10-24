import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EstadoGenerico, EstadoProducto, Prisma, TipoAtributo } from '@prisma/client';
import { mapCatalogoError } from '../../common/utils/catalogo-error.util.js';
import { generarSlug } from '../../common/utils/slug.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ActualizarProductoAtributoDto } from './dto/actualizar-producto-atributo.dto.js';
import { ActualizarProductoDto } from './dto/actualizar-producto.dto.js';
import { CrearProductoAtributoDto } from './dto/crear-producto-atributo.dto.js';
import { CrearProductoDto } from './dto/crear-producto.dto.js';
import { ListarProductosAdminDto } from './dto/listar-productos-admin.dto.js';
import { ProductoAtributoDto } from './dto/producto-atributo.dto.js';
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

export const PRODUCTO_ATRIBUTO_SELECT = {
  idProducto: true,
  idAtributo: true,
  valorTexto: true,
  valorNumero: true,
  valorBooleano: true,
  orden: true,
  estado: true,
  atributo: {
    select: {
      idAtributo: true,
      nombre: true,
      tipo: true,
      unidad: true,
      tipoVisualizacion: true,
    },
  },
} satisfies Prisma.ProductoAtributoSelect;

type ProductoAtributoRow = Prisma.ProductoAtributoGetPayload<{
  select: typeof PRODUCTO_ATRIBUTO_SELECT;
}>;

type ProductoBloqueado = {
  id_producto: number;
  id_atributo_principal: number | null;
  estado: EstadoProducto;
};

type CampoValor = 'valorTexto' | 'valorNumero' | 'valorBooleano';

type ValoresAtributo = {
  valorTexto?: string | null;
  valorNumero?: string | null;
  valorBooleano?: boolean | null;
};

type ValorTipado = {
  valorTexto: string | null;
  valorNumero: Prisma.Decimal | null;
  valorBooleano: boolean | null;
};

export function toProductoAtributoDto(row: ProductoAtributoRow): ProductoAtributoDto {
  return {
    ...row,
    valorNumero: row.valorNumero !== null ? row.valorNumero.toString() : null,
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

  async listarAtributos(idProducto: number): Promise<ProductoAtributoDto[]> {
    const producto = await this.prisma.producto.findUnique({
      where: { idProducto },
      select: { idProducto: true },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado.');

    const filas = await this.prisma.productoAtributo.findMany({
      where: { idProducto },
      orderBy: [{ orden: 'asc' }, { idAtributo: 'asc' }],
      select: PRODUCTO_ATRIBUTO_SELECT,
    });
    return filas.map(toProductoAtributoDto);
  }

  async crearAtributo(
    idProducto: number,
    dto: CrearProductoAtributoDto,
  ): Promise<ProductoAtributoDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado);

        const atributo = await tx.atributo.findUnique({
          where: { idAtributo: dto.idAtributo },
          select: { idAtributo: true, tipo: true, estado: true },
        });
        if (!atributo) throw new NotFoundException('Atributo no encontrado.');
        if (atributo.estado !== EstadoGenerico.Activo) {
          throw new ConflictException('El atributo no está activo.');
        }
        if (producto.id_atributo_principal === atributo.idAtributo) {
          throw new ConflictException(
            'El atributo principal del producto no puede repetirse como secundario.',
          );
        }

        const existente = await tx.productoAtributo.findUnique({
          where: { idProducto_idAtributo: { idProducto, idAtributo: dto.idAtributo } },
          select: { idProducto: true },
        });
        if (existente) {
          throw new ConflictException('El producto ya tiene ese atributo secundario.');
        }

        const valor = this.resolverValorCreacion(atributo.tipo, dto);
        const creado = await tx.productoAtributo.create({
          data: {
            idProducto,
            idAtributo: dto.idAtributo,
            ...valor,
            orden: dto.orden ?? 0,
          },
          select: PRODUCTO_ATRIBUTO_SELECT,
        });
        return toProductoAtributoDto(creado);
      });
    } catch (error) {
      throw mapCatalogoError(error, 'El producto ya tiene ese atributo secundario.');
    }
  }

  async actualizarAtributo(
    idProducto: number,
    idAtributo: number,
    dto: ActualizarProductoAtributoDto,
  ): Promise<ProductoAtributoDto> {
    if (Object.keys(dto).length === 0) {
      throw new BadRequestException('Debe indicar al menos un campo para actualizar.');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado);

        const actual = await tx.productoAtributo.findUnique({
          where: { idProducto_idAtributo: { idProducto, idAtributo } },
          select: {
            idProducto: true,
            atributo: { select: { tipo: true, estado: true } },
          },
        });
        if (!actual) throw new NotFoundException('Atributo del producto no encontrado.');
        if (actual.atributo.estado !== EstadoGenerico.Activo) {
          throw new ConflictException('El atributo no está activo.');
        }

        const valor = this.resolverValorActualizacion(actual.atributo.tipo, dto);
        const actualizado = await tx.productoAtributo.update({
          where: { idProducto_idAtributo: { idProducto, idAtributo } },
          data: {
            ...(valor ?? {}),
            ...(dto.orden !== undefined ? { orden: dto.orden } : {}),
          },
          select: PRODUCTO_ATRIBUTO_SELECT,
        });
        return toProductoAtributoDto(actualizado);
      });
    } catch (error) {
      throw mapCatalogoError(error);
    }
  }

  async cambiarEstadoAtributo(
    idProducto: number,
    idAtributo: number,
    estado: EstadoGenerico,
  ): Promise<ProductoAtributoDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado);

        const actual = await tx.productoAtributo.findUnique({
          where: { idProducto_idAtributo: { idProducto, idAtributo } },
          select: { idProducto: true },
        });
        if (!actual) throw new NotFoundException('Atributo del producto no encontrado.');

        const actualizado = await tx.productoAtributo.update({
          where: { idProducto_idAtributo: { idProducto, idAtributo } },
          data: { estado },
          select: PRODUCTO_ATRIBUTO_SELECT,
        });
        return toProductoAtributoDto(actualizado);
      });
    } catch (error) {
      throw mapCatalogoError(error);
    }
  }

  /**
   * Locks the product row as the first statement of every child mutation.
   * This serializes concurrent writes (including the SKU COUNT+1 generation
   * used by variants) and prevents lost updates.
   */
  private async bloquearProducto(
    tx: Prisma.TransactionClient,
    idProducto: number,
  ): Promise<ProductoBloqueado | null> {
    const filas = await tx.$queryRaw<ProductoBloqueado[]>(Prisma.sql`
      SELECT id_producto, id_atributo_principal, estado
        FROM producto
       WHERE id_producto = ${idProducto}
       FOR UPDATE
    `);
    return filas[0] ?? null;
  }

  private assertProductoEditable(estado: EstadoProducto): void {
    if (estado === EstadoProducto.Inactivo || estado === EstadoProducto.Descontinuado) {
      throw new ConflictException(
        'No se pueden editar los atributos de un producto inactivo o descontinuado.',
      );
    }
  }

  private camposValor(dto: ValoresAtributo): CampoValor[] {
    const campos: CampoValor[] = [];
    if (dto.valorTexto !== undefined && dto.valorTexto !== null) campos.push('valorTexto');
    if (dto.valorNumero !== undefined && dto.valorNumero !== null) campos.push('valorNumero');
    if (dto.valorBooleano !== undefined && dto.valorBooleano !== null) campos.push('valorBooleano');
    return campos;
  }

  private resolverValorCreacion(tipo: TipoAtributo, dto: ValoresAtributo): ValorTipado {
    const campos = this.camposValor(dto);
    if (campos.length !== 1) {
      throw new BadRequestException(
        'Envía exactamente un valor: valorTexto, valorNumero o valorBooleano.',
      );
    }
    return this.construirValor(tipo, campos[0], dto);
  }

  private resolverValorActualizacion(
    tipo: TipoAtributo,
    dto: ValoresAtributo & { orden?: number },
  ): ValorTipado | null {
    const campos = this.camposValor(dto);
    if (campos.length === 0) {
      if (dto.orden === undefined) {
        throw new BadRequestException('Debe indicar al menos un campo para actualizar.');
      }
      return null;
    }
    if (campos.length > 1) {
      throw new BadRequestException(
        'Envía exactamente un valor: valorTexto, valorNumero o valorBooleano.',
      );
    }
    return this.construirValor(tipo, campos[0], dto);
  }

  private construirValor(
    tipo: TipoAtributo,
    campo: CampoValor,
    dto: ValoresAtributo,
  ): ValorTipado {
    const campoEsperado: Record<TipoAtributo, CampoValor> = {
      [TipoAtributo.TEXTO]: 'valorTexto',
      [TipoAtributo.NUMERO]: 'valorNumero',
      [TipoAtributo.BOOLEANO]: 'valorBooleano',
    };
    if (campo !== campoEsperado[tipo]) {
      throw new BadRequestException(
        `El atributo es de tipo ${tipo}: envía ${campoEsperado[tipo]}.`,
      );
    }

    switch (campo) {
      case 'valorTexto': {
        const texto = dto.valorTexto ?? '';
        if (texto === '') throw new BadRequestException('valorTexto no puede estar vacío.');
        return { valorTexto: texto, valorNumero: null, valorBooleano: null };
      }
      case 'valorNumero': {
        if (dto.valorNumero === undefined || dto.valorNumero === null) {
          throw new BadRequestException('valorNumero es obligatorio para atributos NUMERO.');
        }
        return {
          valorTexto: null,
          valorNumero: new Prisma.Decimal(dto.valorNumero),
          valorBooleano: null,
        };
      }
      case 'valorBooleano': {
        if (dto.valorBooleano === undefined || dto.valorBooleano === null) {
          throw new BadRequestException('valorBooleano es obligatorio para atributos BOOLEANO.');
        }
        return { valorTexto: null, valorNumero: null, valorBooleano: dto.valorBooleano };
      }
      default:
        throw new BadRequestException('Valor de atributo inválido.');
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
