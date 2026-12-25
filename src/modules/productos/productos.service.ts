import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EstadoGenerico,
  EstadoProducto,
  Prisma,
  TipoAtributo,
  TipoVisualizacionAtributo,
} from '@prisma/client';
import { mapCatalogoError } from '../../common/utils/catalogo-error.util.js';
import {
  esPresentacionPack,
  precioUnitarioReferencia,
  type PresentacionComercial,
} from '../../common/utils/presentacion-comercial.util.js';
import { generarSlug } from '../../common/utils/slug.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ActualizarListaPrecioDto } from './dto/actualizar-lista-precio.dto.js';
import { ActualizarPresentacionDto } from './dto/actualizar-presentacion.dto.js';
import { ActualizarPrecioPresentacionDto } from './dto/actualizar-precio-presentacion.dto.js';
import { ActualizarProductoAtributoDto } from './dto/actualizar-producto-atributo.dto.js';
import { ActualizarProductoDto } from './dto/actualizar-producto.dto.js';
import { ActualizarVarianteDto } from './dto/actualizar-variante.dto.js';
import { CambiarEstadoListaPrecioDto } from './dto/cambiar-estado-lista-precio.dto.js';
import { CambiarEstadoProductoDto } from './dto/cambiar-estado-producto.dto.js';
import { CambiarEstadoPresentacionDto } from './dto/cambiar-estado-presentacion.dto.js';
import { CambiarEstadoPrecioPresentacionDto } from './dto/cambiar-estado-precio-presentacion.dto.js';
import { CambiarEstadoVarianteDto } from './dto/cambiar-estado-variante.dto.js';
import { CrearListaPrecioDto } from './dto/crear-lista-precio.dto.js';
import { CrearPresentacionDto, DECIMAL_POSITIVO_12_4 } from './dto/crear-presentacion.dto.js';
import { CrearPrecioPresentacionDto } from './dto/crear-precio-presentacion.dto.js';
import { CrearProductoAtributoDto } from './dto/crear-producto-atributo.dto.js';
import { CrearProductoDto } from './dto/crear-producto.dto.js';
import { CrearVarianteDto, DECIMAL_POSITIVO_10_2 } from './dto/crear-variante.dto.js';
import { ListaPrecioAdminDto } from './dto/lista-precio.dto.js';
import { ListarProductosAdminDto } from './dto/listar-productos-admin.dto.js';
import { PresentacionAdminDto } from './dto/presentacion.dto.js';
import { PrecioPresentacionAdminDto } from './dto/precio-presentacion.dto.js';
import { ProductoAtributoDto } from './dto/producto-atributo.dto.js';
import { ProductoAdminDto, ProductoAdminListadoDto } from './dto/producto.dto.js';
import { VarianteAdminDto } from './dto/variante.dto.js';

const IMAGEN_PRODUCTO_ADMIN_SELECT = {
  idImagen: true,
  idProducto: true,
  url: true,
  principal: true,
  ordenImagen: true,
} satisfies Prisma.ImagenProductoSelect;

const IMAGEN_VARIANTE_ADMIN_SELECT = {
  idImagen: true,
  idVariante: true,
  url: true,
  principal: true,
  ordenImagen: true,
} satisfies Prisma.ImagenVarianteSelect;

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
  imagenes: {
    where: { estado: EstadoGenerico.Activo },
    select: IMAGEN_PRODUCTO_ADMIN_SELECT,
    orderBy: [{ principal: 'desc' }, { ordenImagen: 'asc' }, { idImagen: 'asc' }],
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
  id_categoria: number;
  id_atributo_principal: number | null;
  id_lista_principal: number | null;
  estado: EstadoProducto;
  fecha_publicacion: Date | null;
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

const presentacionSelect = (idListaPrincipal: number) =>
  ({
    idPresentacion: true,
    idProducto: true,
    nombre: true,
    unidadesReferencia: true,
    salto: true,
    minimo: true,
    principal: true,
    orden: true,
    estado: true,
    fechaCreacion: true,
    fechaActualizacion: true,
    precios: {
      where: { idListaPrecio: idListaPrincipal },
      select: { idPrecio: true, precioComercial: true, precioUnitario: true, estado: true },
      take: 1,
    },
  }) satisfies Prisma.PresentacionSelect;

type PresentacionRow = Prisma.PresentacionGetPayload<{
  select: ReturnType<typeof presentacionSelect>;
}>;

export function toPresentacionAdminDto(row: PresentacionRow): PresentacionAdminDto {
  const precio = row.precios[0] ?? null;
  return {
    idPresentacion: row.idPresentacion,
    idProducto: row.idProducto,
    nombre: row.nombre,
    unidadesReferencia: row.unidadesReferencia,
    salto: row.salto,
    minimo: row.minimo,
    principal: row.principal,
    orden: row.orden,
    estado: row.estado,
    fechaCreacion: row.fechaCreacion,
    fechaActualizacion: row.fechaActualizacion,
    idPrecioPrincipal: precio?.idPrecio ?? null,
    precioPrincipal: precio ? precio.precioUnitario.toString() : null,
    precioComercialPrincipal: precio
      ? (precio.precioComercial ?? precio.precioUnitario)?.toString() ?? null
      : null,
    estadoPrecioPrincipal: precio?.estado ?? null,
  };
}

const LISTA_PRECIO_SELECT = {
  idListaPrecio: true,
  idProducto: true,
  nombre: true,
  orden: true,
  estado: true,
  fechaCreacion: true,
  fechaActualizacion: true,
} satisfies Prisma.ListaPrecioSelect;

type ListaPrecioRow = Prisma.ListaPrecioGetPayload<{ select: typeof LISTA_PRECIO_SELECT }>;

export function toListaPrecioAdminDto(
  row: ListaPrecioRow,
  esPrincipal: boolean,
): ListaPrecioAdminDto {
  return {
    idListaPrecio: row.idListaPrecio,
    idProducto: row.idProducto,
    nombre: row.nombre,
    orden: row.orden,
    estado: row.estado,
    esPrincipal,
    fechaCreacion: row.fechaCreacion,
    fechaActualizacion: row.fechaActualizacion,
  };
}

const PRECIO_PRESENTACION_SELECT = {
  idPrecio: true,
  idListaPrecio: true,
  idPresentacion: true,
  precioComercial: true,
  precioUnitario: true,
  estado: true,
  presentacion: { select: { nombre: true } },
} satisfies Prisma.PrecioPresentacionSelect;

type PrecioPresentacionRow = Prisma.PrecioPresentacionGetPayload<{
  select: typeof PRECIO_PRESENTACION_SELECT;
}>;

export function toPrecioPresentacionAdminDto(
  row: PrecioPresentacionRow,
): PrecioPresentacionAdminDto {
  return {
    idPrecio: row.idPrecio,
    idListaPrecio: row.idListaPrecio,
    idPresentacion: row.idPresentacion,
    presentacionNombre: row.presentacion.nombre,
    precioComercial: (row.precioComercial ?? row.precioUnitario).toString(),
    precioUnitario: row.precioUnitario.toString(),
    estado: row.estado,
  };
}

const VARIANTE_SELECT = {
  idVariante: true,
  idProducto: true,
  idValor: true,
  idListaPrecio: true,
  idMarca: true,
  sku: true,
  codigoBarras: true,
  peso: true,
  estado: true,
  valor: { select: { valor: true } },
  listaPrecio: { select: { nombre: true } },
  marca: { select: { nombre: true } },
  imagenes: {
    where: { estado: EstadoGenerico.Activo },
    select: IMAGEN_VARIANTE_ADMIN_SELECT,
    orderBy: [{ principal: 'desc' }, { ordenImagen: 'asc' }, { idImagen: 'asc' }],
  },
} satisfies Prisma.ProductoVarianteSelect;

type VarianteRow = Prisma.ProductoVarianteGetPayload<{ select: typeof VARIANTE_SELECT }>;

export function toVarianteAdminDto(row: VarianteRow): VarianteAdminDto {
  return {
    idVariante: row.idVariante,
    idProducto: row.idProducto,
    idValor: row.idValor,
    valor: row.valor?.valor ?? null,
    idListaPrecio: row.idListaPrecio,
    listaPrecioNombre: row.listaPrecio.nombre,
    idMarca: row.idMarca,
    marcaNombre: row.marca?.nombre ?? null,
    sku: row.sku,
    codigoBarras: row.codigoBarras,
    peso: row.peso?.toString() ?? null,
    estado: row.estado,
    imagenes: row.imagenes,
  };
}

export interface CrearProductoCompletoAtributo {
  idAtributo?: number | null;
  nombre?: string;
  tipo?: 'TEXTO' | 'NUMERO' | 'BOOLEANO';
  unidad?: string | null;
  tipoVisualizacion?: 'text' | 'color';
  valorTexto?: string | null;
  valorNumero?: string | null;
  valorBooleano?: boolean | null;
  orden?: number;
}

export interface CrearProductoCompletoVariante {
  idValor?: number | null;
  valor?: string;
  idMarca?: number | null;
  codigoBarras?: string | null;
  peso?: string | null;
}

export interface CrearProductoCompletoAtributoPrincipalNuevo {
  nombre: string;
  tipo: 'TEXTO' | 'NUMERO' | 'BOOLEANO';
  unidad?: string | null;
  tipoVisualizacion?: 'text' | 'color';
}

export interface CrearProductoCompletoPresentacion {
  nombre: string;
  unidadesReferencia: number;
  salto: number;
  minimo: number;
  principal?: boolean;
  orden?: number;
  precioComercial?: string;
  precioPrincipal?: string;
}

export interface CrearProductoCompletoCategoriaNueva {
  nombre: string;
  slug?: string;
  idCategoriaPadre?: number | null;
  descripcion?: string | null;
  orden?: number;
}

export interface CrearProductoCompletoDto {
  idCategoria?: number | null;
  categoriaNueva?: CrearProductoCompletoCategoriaNueva | null;
  idAtributoPrincipal?: number | null;
  atributoPrincipalNuevo?: CrearProductoCompletoAtributoPrincipalNuevo | null;
  nombre: string;
  descripcionCorta?: string | null;
  descripcion?: string | null;
  destacado?: boolean;
  metaTitulo?: string | null;
  metaDescripcion?: string | null;
  atributos: CrearProductoCompletoAtributo[];
  variantes: CrearProductoCompletoVariante[];
  presentaciones: CrearProductoCompletoPresentacion[];
}

@Injectable()
export class ProductosService {
  constructor(private readonly prisma: PrismaService) {}

  async listarAdmin(paginacion: ListarProductosAdminDto): Promise<ProductoAdminListadoDto> {
    const where: Prisma.ProductoWhereInput = {};
    if (paginacion.idCategoria !== undefined) where.idCategoria = paginacion.idCategoria;
    if (paginacion.estado !== undefined) {
      where.estado = paginacion.estado;
    } else if (paginacion.mostrarDesactivados === false) {
      where.estado = { notIn: [EstadoProducto.Inactivo, EstadoProducto.Descontinuado] };
    }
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

  /**
   * Publica una ficha completa en una sola transacción: crea el producto en
   * Borrador (el trigger asigna su lista principal), añade atributos, variantes
   * y presentaciones con precio, y finalmente lo activa cuando ya cumple los
   * requisitos de la regla 18. Reutiliza las mismas validaciones que los
   * métodos individuales del servicio.
   */
  async crearProductoCompleto(dto: CrearProductoCompletoDto): Promise<ProductoAdminDto> {
    const nombre = dto.nombre.trim();
    const slug = generarSlug(nombre);
    if (!slug) {
      throw new BadRequestException('El nombre no permite generar un slug válido.');
    }
    if (dto.presentaciones.length === 0) {
      throw new BadRequestException(
        'Para publicar un producto activo se requiere al menos una presentación con precio.',
      );
    }

    try {
      // La publicación puede crear categoria, atributos, valores de eje,
      // variantes, presentaciones y precio con decenas de consultas sobre
      // Neon; el limite interactivo por defecto de 5 s resulta insuficiente.
      return await this.prisma.$transaction(
        async (tx) => {
        let idCategoria = dto.idCategoria ?? null;
        if (idCategoria === null && dto.categoriaNueva) {
          const nueva = dto.categoriaNueva;
          const nombreCategoria = nueva.nombre.trim();
          if (!nombreCategoria) {
            throw new BadRequestException('La categoría nueva necesita un nombre.');
          }
          if (nombreCategoria.length > 100) {
            throw new BadRequestException(
              'El nombre de la categoría supera 100 caracteres.',
            );
          }
          const slugCategoria = nueva.slug?.trim() || generarSlug(nombreCategoria);
          if (!slugCategoria) {
            throw new BadRequestException(
              'El nombre de la categoría no permite generar un slug válido.',
            );
          }
          const idPadre = nueva.idCategoriaPadre ?? null;
          if (idPadre !== null) {
            const padre = await tx.categoria.findUnique({
              where: { idCategoria: idPadre },
              select: { idCategoria: true, estado: true },
            });
            if (!padre) throw new NotFoundException('Categoría padre no encontrada.');
            if (padre.estado !== EstadoGenerico.Activo) {
              throw new ConflictException('La categoría padre no está activa.');
            }
          }
          const duplicada = await tx.categoria.findFirst({
            where: {
              OR: [
                { slug: slugCategoria },
                {
                  nombre: { equals: nombreCategoria, mode: 'insensitive' },
                  idCategoriaPadre: idPadre,
                },
              ],
            },
            select: { idCategoria: true },
          });
          if (duplicada) {
            throw new ConflictException(
              'Ya existe una categoría con ese nombre o slug en esa ubicación.',
            );
          }
          const categoriaCreada = await tx.categoria.create({
            data: {
              nombre: nombreCategoria,
              slug: slugCategoria,
              idCategoriaPadre: idPadre,
              descripcion: nueva.descripcion ?? null,
              orden: nueva.orden ?? 0,
            },
            select: { idCategoria: true },
          });
          idCategoria = categoriaCreada.idCategoria;
        }
        if (idCategoria === null) {
          throw new BadRequestException(
            'Debes indicar una categoría existente o una categoría nueva.',
          );
        }
        const categoria = await tx.categoria.findUnique({
          where: { idCategoria },
          include: { subcategorias: { select: { idCategoria: true } } },
        });
        if (!categoria) throw new NotFoundException('Categoría no encontrada.');
        if (categoria.subcategorias.length > 0) {
          throw new ConflictException(
            'Los productos solo pueden colgar de categorías hoja (sin subcategorías).',
          );
        }
        if (categoria.estado !== EstadoGenerico.Activo) {
          throw new ConflictException('La categoría no está activa.');
        }

        let idAtributoPrincipal = dto.idAtributoPrincipal ?? null;
        if (idAtributoPrincipal === null && dto.atributoPrincipalNuevo) {
          const resuelto = await this.resolverOCrearAtributoCatalogo(
            tx,
            dto.atributoPrincipalNuevo,
          );
          idAtributoPrincipal = resuelto.idAtributo;
        }
        if (idAtributoPrincipal !== null) {
          const principal = await tx.atributo.findUnique({
            where: { idAtributo: idAtributoPrincipal },
            select: { idAtributo: true, estado: true },
          });
          if (!principal || principal.estado !== EstadoGenerico.Activo) {
            throw new BadRequestException(
              'El atributo principal no existe o no está activo.',
            );
          }
        }

        const nuevo = await tx.producto.create({
          data: {
            idCategoria,
            idAtributoPrincipal,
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
        const producto = await tx.producto.findUniqueOrThrow({
          where: { idProducto: nuevo.idProducto },
          select: {
            idProducto: true,
            idAtributoPrincipal: true,
            idListaPrincipal: true,
          },
        });
        const idListaPrincipal = this.requerirListaPrincipal(producto.idListaPrincipal);

        const vistosAtributos = new Set<number>();
        for (let index = 0; index < dto.atributos.length; index += 1) {
          const item = dto.atributos[index];
          let atributo: { idAtributo: number; tipo: TipoAtributo; estado: EstadoGenerico };
          if (item.idAtributo !== undefined && item.idAtributo !== null) {
            const existente = await tx.atributo.findUnique({
              where: { idAtributo: item.idAtributo },
              select: { idAtributo: true, tipo: true, estado: true },
            });
            if (!existente) throw new NotFoundException('Atributo no encontrado.');
            if (existente.estado !== EstadoGenerico.Activo) {
              throw new ConflictException('El atributo no está activo.');
            }
            atributo = existente;
          } else {
            if (!item.nombre || !item.tipo) {
              throw new BadRequestException(
                'Un atributo nuevo necesita nombre y tipo (TEXTO, NUMERO o BOOLEANO).',
              );
            }
            const resuelto = await this.resolverOCrearAtributoCatalogo(tx, {
              nombre: item.nombre,
              tipo: item.tipo,
              unidad: item.unidad,
              tipoVisualizacion: item.tipoVisualizacion,
            });
            atributo = {
              idAtributo: resuelto.idAtributo,
              tipo: resuelto.tipo,
              estado: EstadoGenerico.Activo,
            };
          }
          if (vistosAtributos.has(atributo.idAtributo)) {
            throw new ConflictException('El producto ya tiene ese atributo secundario.');
          }
          vistosAtributos.add(atributo.idAtributo);
          if (producto.idAtributoPrincipal === atributo.idAtributo) {
            throw new ConflictException(
              'El atributo principal del producto no puede repetirse como secundario.',
            );
          }
          const valor = this.resolverValorCreacion(atributo.tipo, item);
          await tx.productoAtributo.create({
            data: {
              idProducto: producto.idProducto,
              idAtributo: atributo.idAtributo,
              ...valor,
              orden: item.orden ?? index,
            },
          });
        }

        if (producto.idAtributoPrincipal === null) {
          if (dto.variantes.length > 0) {
            throw new ConflictException(
              'El producto sin atributo principal solo admite la variante única creada automáticamente.',
            );
          }
        } else {
          if (dto.variantes.length === 0) {
            throw new BadRequestException(
              'El producto necesita al menos una variante activa para publicarse.',
            );
          }
          const valoresVistos = new Set<number>();
          for (const item of dto.variantes) {
            let idValor = item.idValor ?? null;
            if (idValor === null) {
              const valorTexto = item.valor === undefined || item.valor === null
                ? ''
                : String(item.valor).trim();
              if (!valorTexto) {
                throw new BadRequestException(
                  'Cada variante necesita un valor nuevo o un idValor para un producto con atributo principal.',
                );
              }
              idValor = await this.resolverOCrearValorCatalogo(
                tx,
                producto.idAtributoPrincipal,
                valorTexto,
              );
            }
            if (valoresVistos.has(idValor)) {
              throw new ConflictException('El producto ya tiene una variante con ese valor.');
            }
            valoresVistos.add(idValor);
            await this.assertValorPrincipalActivo(
              tx,
              producto.idAtributoPrincipal,
              idValor,
            );
            const idListaPrecio = idListaPrincipal;
            await this.assertListaActivaDelProducto(
              tx,
              producto.idProducto,
              idListaPrecio,
            );
            if (item.idMarca !== undefined && item.idMarca !== null) {
              await this.assertMarcaActiva(tx, item.idMarca);
            }
            const codigoBarras = this.normalizarCodigoBarras(item.codigoBarras) ?? null;
            if (codigoBarras !== null) {
              await this.assertCodigoBarrasDisponible(tx, codigoBarras);
            }
            const peso =
              item.peso === undefined || item.peso === null
                ? null
                : this.parsearPeso(item.peso);
            await tx.productoVariante.create({
              data: {
                idProducto: producto.idProducto,
                idValor,
                idListaPrecio,
                idMarca: item.idMarca ?? null,
                sku: '',
                codigoBarras,
                peso,
                estado: EstadoGenerico.Activo,
              },
            });
          }
        }

        const nombresPresentacion = new Set<string>();
        let tienePrincipal = false;
        for (let index = 0; index < dto.presentaciones.length; index += 1) {
          const item = dto.presentaciones[index];
          const nombrePresentacion = item.nombre.trim();
          if (!nombrePresentacion) {
            throw new BadRequestException(
              'El nombre de la presentación no puede estar vacío.',
            );
          }
          const key = nombrePresentacion.toLowerCase();
          if (nombresPresentacion.has(key)) {
            throw new ConflictException('Ya existe una presentación con ese nombre.');
          }
          nombresPresentacion.add(key);
          this.validarReglasPresentacion(item);
          const precio = this.resolverPrecio(
            { precioComercial: item.precioComercial, precioLegacy: item.precioPrincipal },
            item,
          );
          const principal = item.principal === true;
          if (principal) {
            if (tienePrincipal) {
              throw new ConflictException(
                'El producto ya tiene una presentación principal activa.',
              );
            }
            tienePrincipal = true;
          }
          const creada = await tx.presentacion.create({
            data: {
              idProducto: producto.idProducto,
              nombre: nombrePresentacion,
              unidadesReferencia: item.unidadesReferencia,
              salto: item.salto,
              minimo: item.minimo,
              principal,
              orden: item.orden ?? index,
              estado: EstadoGenerico.Activo,
            },
            select: { idPresentacion: true },
          });
          await tx.precioPresentacion.create({
            data: {
              idListaPrecio: idListaPrincipal,
              idPresentacion: creada.idPresentacion,
              precioComercial: precio.precioComercial,
              precioUnitario: precio.precioUnitario,
              estado: EstadoGenerico.Activo,
            },
          });
        }

        const activado = await tx.producto.update({
          where: { idProducto: producto.idProducto },
          data: {
            estado: EstadoProducto.Activo,
            fechaPublicacion: new Date(),
          },
          select: PRODUCTO_ADMIN_SELECT,
        });
        return toProductoAdminDto(activado);
        },
        { timeout: 30_000, maxWait: 10_000 },
      );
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
            ...(dto.descripcionCorta !== undefined
              ? { descripcionCorta: dto.descripcionCorta }
              : {}),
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

  /**
   * Product lifecycle:
   * - Borrador -> Activo requires an active category, an active principal list,
   *   at least one active variant and one active presentation with an active
   *   price in the principal list.
   * - Activo/Borrador -> Inactivo|Descontinuado stores the audit fields; the
   *   database trigger cascades the deactivation to the product's children.
   * - Inactivo/Descontinuado -> Borrador is the only reverse transition; the
   *   children are NOT reactivated automatically.
   * - Repeating the current state is idempotent (200) so concurrent
   *   activations serialize to 200 + 200 instead of a spurious 409.
   */
  async cambiarEstadoProducto(
    idProducto: number,
    dto: CambiarEstadoProductoDto,
    idUsuario: number,
  ): Promise<ProductoAdminDto> {
    const desactiva =
      dto.estado === EstadoProducto.Inactivo || dto.estado === EstadoProducto.Descontinuado;
    if (!desactiva && dto.motivo !== undefined && dto.motivo !== null) {
      throw new BadRequestException('motivo solo aplica al desactivar el producto.');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');

        if (producto.estado === dto.estado) {
          const actual = await tx.producto.findUniqueOrThrow({
            where: { idProducto },
            select: PRODUCTO_ADMIN_SELECT,
          });
          return toProductoAdminDto(actual);
        }

        if (dto.estado === EstadoProducto.Activo) {
          if (producto.estado !== EstadoProducto.Borrador) {
            throw new ConflictException(
              'Desde Inactivo o Descontinuado solo se puede pasar a Borrador.',
            );
          }
          await this.assertProductoActivable(tx, producto);

          const actualizado = await tx.producto.update({
            where: { idProducto },
            data: {
              estado: EstadoProducto.Activo,
              // Preserve the first publication date across reactivations.
              fechaPublicacion: producto.fecha_publicacion ?? new Date(),
              motivoDesactivacion: null,
              idUsuarioDesactivo: null,
              fechaDesactivacion: null,
            },
            select: PRODUCTO_ADMIN_SELECT,
          });
          return toProductoAdminDto(actualizado);
        }

        if (dto.estado === EstadoProducto.Borrador) {
          if (
            producto.estado !== EstadoProducto.Inactivo &&
            producto.estado !== EstadoProducto.Descontinuado
          ) {
            throw new ConflictException(
              'Solo un producto Inactivo o Descontinuado puede volver a Borrador.',
            );
          }

          const actualizado = await tx.producto.update({
            where: { idProducto },
            data: { estado: EstadoProducto.Borrador },
            select: PRODUCTO_ADMIN_SELECT,
          });
          return toProductoAdminDto(actualizado);
        }

        if (
          producto.estado !== EstadoProducto.Borrador &&
          producto.estado !== EstadoProducto.Activo
        ) {
          throw new ConflictException(
            'Desde Inactivo o Descontinuado solo se puede pasar a Borrador.',
          );
        }

        const datosDesactivacion = {
          motivoDesactivacion: dto.motivo ?? null,
          idUsuarioDesactivo: idUsuario,
          fechaDesactivacion: new Date(),
        };

        // The cascade trigger only reacts to the transition into Inactivo, so a
        // Descontinuado product goes through Inactivo first to deactivate its
        // children as well.
        if (dto.estado === EstadoProducto.Descontinuado) {
          await tx.producto.update({
            where: { idProducto },
            data: { ...datosDesactivacion, estado: EstadoProducto.Inactivo },
            select: { idProducto: true },
          });
          const descontinuado = await tx.producto.update({
            where: { idProducto },
            data: { estado: EstadoProducto.Descontinuado },
            select: PRODUCTO_ADMIN_SELECT,
          });
          return toProductoAdminDto(descontinuado);
        }

        const actualizado = await tx.producto.update({
          where: { idProducto },
          data: { ...datosDesactivacion, estado: dto.estado },
          select: PRODUCTO_ADMIN_SELECT,
        });
        return toProductoAdminDto(actualizado);
      });
    } catch (error) {
      throw mapCatalogoError(error);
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

  async listarPresentaciones(idProducto: number): Promise<PresentacionAdminDto[]> {
    const producto = await this.prisma.producto.findUnique({
      where: { idProducto },
      select: { idProducto: true, idListaPrincipal: true },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado.');

    const idListaPrincipal = this.requerirListaPrincipal(producto.idListaPrincipal);
    const filas = await this.prisma.presentacion.findMany({
      where: { idProducto },
      orderBy: [{ orden: 'asc' }, { idPresentacion: 'asc' }],
      select: presentacionSelect(idListaPrincipal),
    });
    return filas.map(toPresentacionAdminDto);
  }

  async crearPresentacion(
    idProducto: number,
    dto: CrearPresentacionDto,
  ): Promise<PresentacionAdminDto> {
    const nombre = dto.nombre.trim();
    if (!nombre) {
      throw new BadRequestException('El nombre de la presentación no puede estar vacío.');
    }
    this.validarReglasPresentacion(dto);
    const precio = this.resolverPrecio(
      { precioComercial: dto.precioComercial, precioLegacy: dto.precioPrincipal },
      dto,
    );

    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado, 'presentaciones');
        const idListaPrincipal = this.requerirListaPrincipal(producto.id_lista_principal);

        const principal = dto.principal ?? false;
        if (principal) {
          await this.assertSinPresentacionPrincipalActiva(tx, idProducto);
        }

        const creada = await tx.presentacion.create({
          data: {
            idProducto,
            nombre,
            unidadesReferencia: dto.unidadesReferencia,
            salto: dto.salto,
            minimo: dto.minimo,
            principal,
            orden: dto.orden ?? 0,
            estado: EstadoGenerico.Activo,
          },
          select: { idPresentacion: true },
        });

        await tx.precioPresentacion.create({
          data: {
            idListaPrecio: idListaPrincipal,
            idPresentacion: creada.idPresentacion,
            precioComercial: precio.precioComercial,
            precioUnitario: precio.precioUnitario,
            estado: EstadoGenerico.Activo,
          },
          select: { idPrecio: true },
        });

        return this.obtenerPresentacion(tx, idProducto, creada.idPresentacion, idListaPrincipal);
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe una presentación con ese nombre.');
    }
  }

  async actualizarPresentacion(
    idProducto: number,
    idPresentacion: number,
    dto: ActualizarPresentacionDto,
  ): Promise<PresentacionAdminDto> {
    if (Object.keys(dto).length === 0) {
      throw new BadRequestException('Debe indicar al menos un campo para actualizar.');
    }
    const nombre = dto.nombre !== undefined ? dto.nombre.trim() : undefined;
    if (nombre !== undefined && !nombre) {
      throw new BadRequestException('El nombre de la presentación no puede estar vacío.');
    }
    const hayPrecio = dto.precioComercial !== undefined || dto.precioPrincipal !== undefined;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado, 'presentaciones');
        const idListaPrincipal = this.requerirListaPrincipal(producto.id_lista_principal);

        const actual = await tx.presentacion.findFirst({
          where: { idPresentacion, idProducto },
          select: {
            idPresentacion: true,
            unidadesReferencia: true,
            salto: true,
            minimo: true,
            principal: true,
            estado: true,
          },
        });
        if (!actual) throw new NotFoundException('Presentación no encontrada.');

        this.validarReglasPresentacion(dto, actual);
        const presentacionFinal: PresentacionComercial = {
          unidadesReferencia: dto.unidadesReferencia ?? actual.unidadesReferencia,
          salto: dto.salto ?? actual.salto,
          minimo: dto.minimo ?? actual.minimo,
        };
        const precio = hayPrecio
          ? this.resolverPrecio(
              { precioComercial: dto.precioComercial, precioLegacy: dto.precioPrincipal },
              presentacionFinal,
            )
          : undefined;
        const cambiaGeometria =
          dto.unidadesReferencia !== undefined ||
          dto.salto !== undefined ||
          dto.minimo !== undefined;

        const principalFinal = dto.principal ?? actual.principal;
        if (principalFinal && actual.estado === EstadoGenerico.Activo) {
          await this.assertSinPresentacionPrincipalActiva(tx, idProducto, idPresentacion);
        }

        await tx.presentacion.update({
          where: { idPresentacion },
          data: {
            ...(nombre !== undefined ? { nombre } : {}),
            ...(dto.unidadesReferencia !== undefined
              ? { unidadesReferencia: dto.unidadesReferencia }
              : {}),
            ...(dto.salto !== undefined ? { salto: dto.salto } : {}),
            ...(dto.minimo !== undefined ? { minimo: dto.minimo } : {}),
            ...(dto.principal !== undefined ? { principal: dto.principal } : {}),
            ...(dto.orden !== undefined ? { orden: dto.orden } : {}),
          },
          select: { idPresentacion: true },
        });

        if (precio !== undefined) {
          await this.upsertPrecioPrincipal(
            tx,
            idListaPrincipal,
            idPresentacion,
            precio,
            actual.estado === EstadoGenerico.Activo,
          );
        } else if (cambiaGeometria) {
          const existente = await tx.precioPresentacion.findUnique({
            where: {
              idListaPrecio_idPresentacion: { idListaPrecio: idListaPrincipal, idPresentacion },
            },
            select: { idPrecio: true, precioComercial: true },
          });
          if (existente) {
            await tx.precioPresentacion.update({
              where: { idPrecio: existente.idPrecio },
              data: {
                precioUnitario: precioUnitarioReferencia(
                  existente.precioComercial,
                  presentacionFinal,
                ),
              },
              select: { idPrecio: true },
            });
          }
        }

        return this.obtenerPresentacion(tx, idProducto, idPresentacion, idListaPrincipal);
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe una presentación con ese nombre.');
    }
  }

  async cambiarEstadoPresentacion(
    idProducto: number,
    idPresentacion: number,
    dto: CambiarEstadoPresentacionDto,
  ): Promise<PresentacionAdminDto> {
    if (
      dto.estado !== EstadoGenerico.Activo &&
      (dto.precioPrincipal !== undefined || dto.precioComercial !== undefined)
    ) {
      throw new BadRequestException(
        'precioComercial solo aplica al activar la presentación.',
      );
    }
    const hayPrecio = dto.precioComercial !== undefined || dto.precioPrincipal !== undefined;

    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado, 'presentaciones');
        const idListaPrincipal = this.requerirListaPrincipal(producto.id_lista_principal);

        const actual = await tx.presentacion.findFirst({
          where: { idPresentacion, idProducto },
          select: {
            idPresentacion: true,
            unidadesReferencia: true,
            salto: true,
            minimo: true,
            principal: true,
            estado: true,
          },
        });
        if (!actual) throw new NotFoundException('Presentación no encontrada.');
        const precio = hayPrecio
          ? this.resolverPrecio(
              { precioComercial: dto.precioComercial, precioLegacy: dto.precioPrincipal },
              actual,
            )
          : undefined;

        if (dto.estado === EstadoGenerico.Activo) {
          if (actual.principal) {
            await this.assertSinPresentacionPrincipalActiva(tx, idProducto, idPresentacion);
          }

          // Reactivate the presentation first: the price trigger requires an
          // active presentation, and both rows commit in the same transaction.
          if (actual.estado !== EstadoGenerico.Activo) {
            await tx.presentacion.update({
              where: { idPresentacion },
              data: { estado: EstadoGenerico.Activo },
              select: { idPresentacion: true },
            });
          }

          const precioActual = await tx.precioPresentacion.findUnique({
            where: {
              idListaPrecio_idPresentacion: { idListaPrecio: idListaPrincipal, idPresentacion },
            },
            select: { idPrecio: true, estado: true },
          });

          if (precioActual) {
            const data: Prisma.PrecioPresentacionUpdateInput = {
              ...(precio !== undefined
                ? {
                    precioComercial: precio.precioComercial,
                    precioUnitario: precio.precioUnitario,
                  }
                : {}),
              ...(precioActual.estado !== EstadoGenerico.Activo
                ? { estado: EstadoGenerico.Activo }
                : {}),
            };
            if (Object.keys(data).length > 0) {
              await tx.precioPresentacion.update({
                where: { idPrecio: precioActual.idPrecio },
                data,
                select: { idPrecio: true },
              });
            }
          } else {
            if (precio === undefined) {
              throw new ConflictException(
                'La presentación no tiene precio en la lista principal: envía precioComercial para activarla.',
              );
            }
            await tx.precioPresentacion.create({
              data: {
                idListaPrecio: idListaPrincipal,
                idPresentacion,
                precioComercial: precio.precioComercial,
                precioUnitario: precio.precioUnitario,
                estado: EstadoGenerico.Activo,
              },
              select: { idPrecio: true },
            });
          }
        } else if (actual.estado !== EstadoGenerico.Inactivo) {
          // The database cascade deactivates every price of the presentation.
          await tx.presentacion.update({
            where: { idPresentacion },
            data: { estado: EstadoGenerico.Inactivo },
            select: { idPresentacion: true },
          });
        }

        return this.obtenerPresentacion(tx, idProducto, idPresentacion, idListaPrincipal);
      });
    } catch (error) {
      throw mapCatalogoError(error);
    }
  }

  async listarListasPrecio(idProducto: number): Promise<ListaPrecioAdminDto[]> {
    const producto = await this.prisma.producto.findUnique({
      where: { idProducto },
      select: { idProducto: true, idListaPrincipal: true },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado.');

    const idListaPrincipal = this.requerirListaPrincipal(producto.idListaPrincipal);
    const filas = await this.prisma.listaPrecio.findMany({
      where: { idProducto },
      orderBy: [{ orden: 'asc' }, { idListaPrecio: 'asc' }],
      select: LISTA_PRECIO_SELECT,
    });
    return filas.map((fila) =>
      toListaPrecioAdminDto(fila, fila.idListaPrecio === idListaPrincipal),
    );
  }

  async crearListaPrecio(
    idProducto: number,
    dto: CrearListaPrecioDto,
  ): Promise<ListaPrecioAdminDto> {
    const nombre = dto.nombre.trim();
    if (!nombre) {
      throw new BadRequestException('El nombre de la lista no puede estar vacío.');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado, 'listas de precio');
        const idListaPrincipal = this.requerirListaPrincipal(producto.id_lista_principal);

        await this.assertNombreListaDisponible(tx, idProducto, nombre);

        const creada = await tx.listaPrecio.create({
          data: {
            idProducto,
            nombre,
            orden: dto.orden ?? 0,
            estado: EstadoGenerico.Activo,
          },
          select: LISTA_PRECIO_SELECT,
        });
        return toListaPrecioAdminDto(creada, creada.idListaPrecio === idListaPrincipal);
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe una lista de precio con ese nombre.');
    }
  }

  async actualizarListaPrecio(
    idProducto: number,
    idListaPrecio: number,
    dto: ActualizarListaPrecioDto,
  ): Promise<ListaPrecioAdminDto> {
    if (Object.keys(dto).length === 0) {
      throw new BadRequestException('Debe indicar al menos un campo para actualizar.');
    }
    const nombre = dto.nombre !== undefined ? dto.nombre.trim() : undefined;
    if (nombre !== undefined && !nombre) {
      throw new BadRequestException('El nombre de la lista no puede estar vacío.');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado, 'listas de precio');
        const idListaPrincipal = this.requerirListaPrincipal(producto.id_lista_principal);

        const actual = await tx.listaPrecio.findFirst({
          where: { idListaPrecio, idProducto },
          select: { idListaPrecio: true, nombre: true },
        });
        if (!actual) throw new NotFoundException('Lista de precio no encontrada.');

        const esPrincipal = idListaPrecio === idListaPrincipal;
        if (esPrincipal && nombre !== undefined && nombre !== actual.nombre) {
          throw new ConflictException(
            'La lista principal no se puede renombrar; solo se puede cambiar su orden.',
          );
        }

        if (nombre !== undefined && !esPrincipal) {
          await this.assertNombreListaDisponible(tx, idProducto, nombre, idListaPrecio);
        }

        const actualizada = await tx.listaPrecio.update({
          where: { idListaPrecio },
          data: {
            ...(nombre !== undefined && !esPrincipal ? { nombre } : {}),
            ...(dto.orden !== undefined ? { orden: dto.orden } : {}),
          },
          select: LISTA_PRECIO_SELECT,
        });
        return toListaPrecioAdminDto(
          actualizada,
          actualizada.idListaPrecio === idListaPrincipal,
        );
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe una lista de precio con ese nombre.');
    }
  }

  async cambiarEstadoListaPrecio(
    idProducto: number,
    idListaPrecio: number,
    dto: CambiarEstadoListaPrecioDto,
  ): Promise<ListaPrecioAdminDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado, 'listas de precio');
        const idListaPrincipal = this.requerirListaPrincipal(producto.id_lista_principal);

        const actual = await tx.listaPrecio.findFirst({
          where: { idListaPrecio, idProducto },
          select: { idListaPrecio: true },
        });
        if (!actual) throw new NotFoundException('Lista de precio no encontrada.');

        if (
          dto.estado === EstadoGenerico.Inactivo &&
          idListaPrecio === idListaPrincipal
        ) {
          throw new ConflictException(
            'La lista principal no se puede desactivar mientras el producto no esté Inactivo.',
          );
        }

        if (dto.estado === EstadoGenerico.Activo && idListaPrecio === idListaPrincipal) {
          if (producto.estado !== EstadoProducto.Borrador) {
            throw new ConflictException(
              'La lista principal solo se puede reactivar con el producto en Borrador.',
            );
          }
        }

        const actualizada = await tx.listaPrecio.update({
          where: { idListaPrecio },
          data: { estado: dto.estado },
          select: LISTA_PRECIO_SELECT,
        });
        return toListaPrecioAdminDto(
          actualizada,
          actualizada.idListaPrecio === idListaPrincipal,
        );
      });
    } catch (error) {
      throw mapCatalogoError(error);
    }
  }

  async listarPreciosPresentacion(
    idProducto: number,
    idListaPrecio: number,
  ): Promise<PrecioPresentacionAdminDto[]> {
    const producto = await this.prisma.producto.findUnique({
      where: { idProducto },
      select: { idProducto: true },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado.');

    const lista = await this.prisma.listaPrecio.findFirst({
      where: { idListaPrecio, idProducto },
      select: { idListaPrecio: true },
    });
    if (!lista) throw new NotFoundException('Lista de precio no encontrada.');

    const filas = await this.prisma.precioPresentacion.findMany({
      where: { idListaPrecio },
      orderBy: [{ presentacion: { orden: 'asc' } }, { idPresentacion: 'asc' }],
      select: PRECIO_PRESENTACION_SELECT,
    });
    return filas.map(toPrecioPresentacionAdminDto);
  }

  async crearPrecioPresentacion(
    idProducto: number,
    idListaPrecio: number,
    dto: CrearPrecioPresentacionDto,
  ): Promise<PrecioPresentacionAdminDto> {
    if (dto.precioComercial !== undefined) {
      this.parsearPrecioComercial(dto.precioComercial);
    } else if (dto.precioUnitario !== undefined) {
      this.parsearPrecioUnitario(dto.precioUnitario);
    } else {
      throw new BadRequestException('precioComercial es obligatorio.');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado, 'precios');

        const lista = await tx.listaPrecio.findFirst({
          where: { idListaPrecio, idProducto },
          select: { idListaPrecio: true, estado: true },
        });
        if (!lista) throw new NotFoundException('Lista de precio no encontrada.');

        const presentacion = await tx.presentacion.findFirst({
          where: { idPresentacion: dto.idPresentacion, idProducto },
          select: {
            idPresentacion: true,
            estado: true,
            unidadesReferencia: true,
            salto: true,
            minimo: true,
          },
        });
        if (!presentacion) throw new NotFoundException('Presentación no encontrada.');
        const precio = this.resolverPrecio(
          { precioComercial: dto.precioComercial, precioLegacy: dto.precioUnitario },
          presentacion,
        );

        if (
          lista.estado !== EstadoGenerico.Activo ||
          presentacion.estado !== EstadoGenerico.Activo
        ) {
          throw new ConflictException(
            'La lista y la presentación deben estar activas para crear un precio activo.',
          );
        }

        const existente = await tx.precioPresentacion.findUnique({
          where: {
            idListaPrecio_idPresentacion: {
              idListaPrecio,
              idPresentacion: dto.idPresentacion,
            },
          },
          select: { idPrecio: true },
        });
        if (existente) {
          throw new ConflictException('La presentación ya tiene un precio en esa lista.');
        }

        const creado = await tx.precioPresentacion.create({
          data: {
            idListaPrecio,
            idPresentacion: dto.idPresentacion,
            precioComercial: precio.precioComercial,
            precioUnitario: precio.precioUnitario,
            estado: EstadoGenerico.Activo,
          },
          select: PRECIO_PRESENTACION_SELECT,
        });
        return toPrecioPresentacionAdminDto(creado);
      });
    } catch (error) {
      throw mapCatalogoError(error, 'La presentación ya tiene un precio en esa lista.');
    }
  }

  async actualizarPrecioPresentacion(
    idProducto: number,
    idListaPrecio: number,
    idPrecio: number,
    dto: ActualizarPrecioPresentacionDto,
  ): Promise<PrecioPresentacionAdminDto> {
    if (dto.precioComercial !== undefined) {
      this.parsearPrecioComercial(dto.precioComercial);
    } else if (dto.precioUnitario !== undefined) {
      this.parsearPrecioUnitario(dto.precioUnitario);
    } else {
      throw new BadRequestException('precioComercial es obligatorio.');
    }

    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado, 'precios');

        const lista = await tx.listaPrecio.findFirst({
          where: { idListaPrecio, idProducto },
          select: { idListaPrecio: true },
        });
        if (!lista) throw new NotFoundException('Lista de precio no encontrada.');

        const actual = await tx.precioPresentacion.findFirst({
          where: { idPrecio, idListaPrecio },
          select: {
            idPrecio: true,
            presentacion: {
              select: { unidadesReferencia: true, salto: true, minimo: true },
            },
          },
        });
        if (!actual) throw new NotFoundException('Precio no encontrado.');
        const precio = this.resolverPrecio(
          { precioComercial: dto.precioComercial, precioLegacy: dto.precioUnitario },
          actual.presentacion,
        );

        const actualizado = await tx.precioPresentacion.update({
          where: { idPrecio },
          data: {
            precioComercial: precio.precioComercial,
            precioUnitario: precio.precioUnitario,
          },
          select: PRECIO_PRESENTACION_SELECT,
        });
        return toPrecioPresentacionAdminDto(actualizado);
      });
    } catch (error) {
      throw mapCatalogoError(error);
    }
  }

  async cambiarEstadoPrecioPresentacion(
    idProducto: number,
    idListaPrecio: number,
    idPrecio: number,
    dto: CambiarEstadoPrecioPresentacionDto,
  ): Promise<PrecioPresentacionAdminDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado, 'precios');
        const idListaPrincipal = this.requerirListaPrincipal(producto.id_lista_principal);

        const lista = await tx.listaPrecio.findFirst({
          where: { idListaPrecio, idProducto },
          select: { idListaPrecio: true, estado: true },
        });
        if (!lista) throw new NotFoundException('Lista de precio no encontrada.');

        const actual = await tx.precioPresentacion.findFirst({
          where: { idPrecio, idListaPrecio },
          select: {
            idPrecio: true,
            presentacion: { select: { estado: true } },
          },
        });
        if (!actual) throw new NotFoundException('Precio no encontrado.');

        if (dto.estado === EstadoGenerico.Activo) {
          if (
            lista.estado !== EstadoGenerico.Activo ||
            actual.presentacion.estado !== EstadoGenerico.Activo
          ) {
            throw new ConflictException(
              'No se puede activar un precio bajo una lista o presentación inactiva.',
            );
          }
        } else if (
          idListaPrecio === idListaPrincipal &&
          actual.presentacion.estado === EstadoGenerico.Activo
        ) {
          throw new ConflictException(
            'No se puede quitar el precio de la lista principal de una presentación activa.',
          );
        }

        const actualizado = await tx.precioPresentacion.update({
          where: { idPrecio },
          data: { estado: dto.estado },
          select: PRECIO_PRESENTACION_SELECT,
        });
        return toPrecioPresentacionAdminDto(actualizado);
      });
    } catch (error) {
      throw mapCatalogoError(error);
    }
  }

  async listarVariantes(idProducto: number): Promise<VarianteAdminDto[]> {
    const producto = await this.prisma.producto.findUnique({
      where: { idProducto },
      select: { idProducto: true },
    });
    if (!producto) throw new NotFoundException('Producto no encontrado.');

    const filas = await this.prisma.productoVariante.findMany({
      where: { idProducto },
      orderBy: { idVariante: 'asc' },
      select: VARIANTE_SELECT,
    });
    return filas.map(toVarianteAdminDto);
  }

  async crearVariante(
    idProducto: number,
    dto: CrearVarianteDto,
  ): Promise<VarianteAdminDto> {
    if (dto.sku !== undefined && dto.sku !== '') {
      throw new BadRequestException('sku debe enviarse vacío; el SKU lo genera el sistema.');
    }
    const codigoBarras = this.normalizarCodigoBarras(dto.codigoBarras) ?? null;
    const peso =
      dto.peso === undefined || dto.peso === null ? null : this.parsearPeso(dto.peso);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado, 'variantes');

        if (producto.id_atributo_principal === null) {
          throw new ConflictException(
            'El producto sin atributo principal solo admite la variante única creada automáticamente.',
          );
        }
        if (dto.idValor === undefined) {
          throw new BadRequestException(
            'idValor es obligatorio para un producto con atributo principal.',
          );
        }

        await this.assertValorPrincipalActivo(
          tx,
          producto.id_atributo_principal,
          dto.idValor,
        );

        const repetida = await tx.productoVariante.findUnique({
          where: {
            idProducto_idValor: { idProducto, idValor: dto.idValor },
          },
          select: { idVariante: true },
        });
        if (repetida) {
          throw new ConflictException('El producto ya tiene una variante con ese valor.');
        }

        const idListaPrincipal = this.requerirListaPrincipal(producto.id_lista_principal);
        const idListaPrecio = dto.idListaPrecio ?? idListaPrincipal;
        await this.assertListaActivaDelProducto(tx, idProducto, idListaPrecio);

        const idMarca = dto.idMarca ?? null;
        if (idMarca !== null) await this.assertMarcaActiva(tx, idMarca);
        if (codigoBarras !== null) {
          await this.assertCodigoBarrasDisponible(tx, codigoBarras);
        }

        const creada = await tx.productoVariante.create({
          data: {
            idProducto,
            idValor: dto.idValor,
            idListaPrecio,
            idMarca,
            sku: '',
            codigoBarras,
            peso,
            estado: EstadoGenerico.Activo,
          },
          select: VARIANTE_SELECT,
        });
        return toVarianteAdminDto(creada);
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe una variante con ese código de barras.');
    }
  }

  async actualizarVariante(
    idProducto: number,
    idVariante: number,
    dto: ActualizarVarianteDto,
  ): Promise<VarianteAdminDto> {
    if (Object.keys(dto).length === 0) {
      throw new BadRequestException('Debe indicar al menos un campo para actualizar.');
    }
    if (dto.idValor !== undefined) {
      throw new BadRequestException(
        'idValor no se puede editar; crea otra variante para ese valor.',
      );
    }
    if (dto.sku !== undefined) {
      throw new BadRequestException('El SKU no se puede editar; lo genera el sistema.');
    }

    const codigoBarras = this.normalizarCodigoBarras(dto.codigoBarras);
    const peso =
      dto.peso === undefined
        ? undefined
        : dto.peso === null
          ? null
          : this.parsearPeso(dto.peso);

    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado, 'variantes');

        const actual = await tx.productoVariante.findFirst({
          where: { idVariante, idProducto },
          select: { idVariante: true },
        });
        if (!actual) throw new NotFoundException('Variante no encontrada.');

        if (dto.idListaPrecio !== undefined) {
          await this.assertListaActivaDelProducto(tx, idProducto, dto.idListaPrecio);
        }
        if (dto.idMarca !== undefined && dto.idMarca !== null) {
          await this.assertMarcaActiva(tx, dto.idMarca);
        }
        if (codigoBarras !== undefined && codigoBarras !== null) {
          await this.assertCodigoBarrasDisponible(tx, codigoBarras, idVariante);
        }

        const actualizada = await tx.productoVariante.update({
          where: { idVariante },
          data: {
            ...(dto.idListaPrecio !== undefined ? { idListaPrecio: dto.idListaPrecio } : {}),
            ...(dto.idMarca !== undefined ? { idMarca: dto.idMarca } : {}),
            ...(codigoBarras !== undefined ? { codigoBarras } : {}),
            ...(peso !== undefined ? { peso } : {}),
          },
          select: VARIANTE_SELECT,
        });
        return toVarianteAdminDto(actualizada);
      });
    } catch (error) {
      throw mapCatalogoError(error, 'Ya existe una variante con ese código de barras.');
    }
  }

  async cambiarEstadoVariante(
    idProducto: number,
    idVariante: number,
    dto: CambiarEstadoVarianteDto,
  ): Promise<VarianteAdminDto> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const producto = await this.bloquearProducto(tx, idProducto);
        if (!producto) throw new NotFoundException('Producto no encontrado.');
        this.assertProductoEditable(producto.estado, 'variantes');

        const actual = await tx.productoVariante.findFirst({
          where: { idVariante, idProducto },
          select: {
            idVariante: true,
            idValor: true,
            idListaPrecio: true,
            idMarca: true,
          },
        });
        if (!actual) throw new NotFoundException('Variante no encontrada.');

        if (dto.estado === EstadoGenerico.Activo) {
          await this.assertVarianteActivable(tx, producto, actual);
        }

        const actualizada = await tx.productoVariante.update({
          where: { idVariante },
          data: { estado: dto.estado },
          select: VARIANTE_SELECT,
        });
        return toVarianteAdminDto(actualizada);
      });
    } catch (error) {
      throw mapCatalogoError(error);
    }
  }

  private async obtenerPresentacion(
    tx: Prisma.TransactionClient,
    idProducto: number,
    idPresentacion: number,
    idListaPrincipal: number,
  ): Promise<PresentacionAdminDto> {
    const fila = await tx.presentacion.findFirst({
      where: { idPresentacion, idProducto },
      select: presentacionSelect(idListaPrincipal),
    });
    if (!fila) throw new NotFoundException('Presentación no encontrada.');
    return toPresentacionAdminDto(fila);
  }

  private async upsertPrecioPrincipal(
    tx: Prisma.TransactionClient,
    idListaPrecio: number,
    idPresentacion: number,
    precio: { precioComercial: Prisma.Decimal; precioUnitario: Prisma.Decimal },
    presentacionActiva: boolean,
  ): Promise<void> {
    const existente = await tx.precioPresentacion.findUnique({
      where: { idListaPrecio_idPresentacion: { idListaPrecio, idPresentacion } },
      select: { idPrecio: true },
    });

    if (existente) {
      await tx.precioPresentacion.update({
        where: { idPrecio: existente.idPrecio },
        data: {
          precioComercial: precio.precioComercial,
          precioUnitario: precio.precioUnitario,
          ...(presentacionActiva ? { estado: EstadoGenerico.Activo } : {}),
        },
        select: { idPrecio: true },
      });
      return;
    }

    await tx.precioPresentacion.create({
      data: {
        idListaPrecio,
        idPresentacion,
        precioComercial: precio.precioComercial,
        precioUnitario: precio.precioUnitario,
        estado: presentacionActiva ? EstadoGenerico.Activo : EstadoGenerico.Inactivo,
      },
      select: { idPrecio: true },
    });
  }

  private async assertSinPresentacionPrincipalActiva(
    tx: Prisma.TransactionClient,
    idProducto: number,
    excluirIdPresentacion?: number,
  ): Promise<void> {
    const existente = await tx.presentacion.findFirst({
      where: {
        idProducto,
        principal: true,
        estado: EstadoGenerico.Activo,
        ...(excluirIdPresentacion !== undefined
          ? { idPresentacion: { not: excluirIdPresentacion } }
          : {}),
      },
      select: { idPresentacion: true },
    });
    if (existente) {
      throw new ConflictException('El producto ya tiene una presentación principal activa.');
    }
  }

  private requerirListaPrincipal(idListaPrincipal: number | null): number {
    if (idListaPrincipal === null) {
      throw new ConflictException('El producto no tiene lista principal.');
    }
    return idListaPrincipal;
  }

  /**
   * Busca un atributo del catálogo por nombre (sin distinguir mayúsculas) o lo
   * crea dentro de la misma transacción de publicación. No reactiva atributos
   * inactivos ni cambia el tipo de uno existente.
   */
  private async resolverOCrearAtributoCatalogo(
    tx: Prisma.TransactionClient,
    input: {
      nombre: string;
      tipo: 'TEXTO' | 'NUMERO' | 'BOOLEANO';
      unidad?: string | null;
      tipoVisualizacion?: 'text' | 'color';
    },
  ): Promise<{ idAtributo: number; tipo: TipoAtributo }> {
    const nombre = input.nombre.trim();
    if (!nombre) throw new BadRequestException('El atributo nuevo necesita un nombre.');
    if (nombre.length > 100) {
      throw new BadRequestException('El nombre del atributo supera 100 caracteres.');
    }
    if (!['TEXTO', 'NUMERO', 'BOOLEANO'].includes(input.tipo)) {
      throw new BadRequestException(
        'El atributo nuevo necesita un tipo confirmado (TEXTO, NUMERO o BOOLEANO).',
      );
    }
    const tipo = input.tipo as TipoAtributo;
    const unidadTexto = input.unidad == null ? '' : input.unidad.trim();
    const unidad = unidadTexto === '' ? null : unidadTexto;
    if (tipo !== TipoAtributo.NUMERO && unidad !== null) {
      throw new BadRequestException('La unidad solo se permite para atributos NUMERO.');
    }
    if (unidad !== null && unidad.length > 20) {
      throw new BadRequestException('La unidad del atributo supera 20 caracteres.');
    }

    const existente = await tx.atributo.findFirst({
      where: { nombre: { equals: nombre, mode: 'insensitive' } },
      select: { idAtributo: true, nombre: true, tipo: true, estado: true },
    });
    if (existente) {
      if (existente.estado !== EstadoGenerico.Activo) {
        throw new ConflictException(
          `El atributo "${existente.nombre}" está inactivo en el catálogo.`,
        );
      }
      if (existente.tipo !== tipo) {
        throw new ConflictException(
          `El atributo "${existente.nombre}" ya existe con tipo ${existente.tipo}.`,
        );
      }
      return { idAtributo: existente.idAtributo, tipo: existente.tipo };
    }

    const creado = await tx.atributo.create({
      data: {
        nombre,
        tipo,
        unidad,
        tipoVisualizacion:
          input.tipoVisualizacion === 'color'
            ? TipoVisualizacionAtributo.color
            : TipoVisualizacionAtributo.text,
      },
      select: { idAtributo: true, tipo: true },
    });
    return creado;
  }

  /**
   * Busca o crea un valor del atributo principal dentro de la transacción de
   * publicación. Solo se usa para valores de variante (eje principal).
   */
  private async resolverOCrearValorCatalogo(
    tx: Prisma.TransactionClient,
    idAtributo: number,
    valor: string,
  ): Promise<number> {
    const texto = valor.trim();
    if (!texto) throw new BadRequestException('El valor de variante no puede estar vacío.');
    if (texto.length > 100) {
      throw new BadRequestException('El valor de variante supera 100 caracteres.');
    }
    const existente = await tx.valorAtributo.findFirst({
      where: {
        idAtributo,
        valor: { equals: texto, mode: 'insensitive' },
      },
      select: { idValor: true, estado: true },
    });
    if (existente) {
      if (existente.estado !== EstadoGenerico.Activo) {
        throw new ConflictException(`El valor "${texto}" está inactivo en el catálogo.`);
      }
      return existente.idValor;
    }
    const creado = await tx.valorAtributo.create({
      data: { idAtributo, valor: texto },
      select: { idValor: true },
    });
    return creado.idValor;
  }

  private validarReglasPresentacion(
    dto: { unidadesReferencia?: number; salto?: number; minimo?: number },
    actual?: { unidadesReferencia: number; salto: number; minimo: number },
  ): void {
    const unidadesReferencia = dto.unidadesReferencia ?? actual?.unidadesReferencia;
    const salto = dto.salto ?? actual?.salto;
    const minimo = dto.minimo ?? actual?.minimo;

    if (unidadesReferencia === undefined || unidadesReferencia <= 0) {
      throw new BadRequestException('unidadesReferencia debe ser mayor que cero.');
    }
    if (salto === undefined || salto <= 0) {
      throw new BadRequestException('salto debe ser mayor que cero.');
    }
    if (minimo === undefined || minimo <= 0) {
      throw new BadRequestException('minimo debe ser mayor que cero.');
    }
    if (minimo % salto !== 0) {
      throw new BadRequestException('minimo debe ser múltiplo de salto.');
    }
  }

  private resolverPrecio(
    entrada: { precioComercial?: string; precioLegacy?: string },
    presentacion: PresentacionComercial,
  ): { precioComercial: Prisma.Decimal; precioUnitario: Prisma.Decimal } {
    if (entrada.precioComercial !== undefined) {
      const precioComercial = this.parsearPrecioComercial(entrada.precioComercial);
      return {
        precioComercial,
        precioUnitario: precioUnitarioReferencia(precioComercial, presentacion),
      };
    }
    if (entrada.precioLegacy !== undefined) {
      const precioUnitario = this.parsearPrecioUnitario(entrada.precioLegacy);
      const precioComercial = esPresentacionPack(presentacion)
        ? precioUnitario.times(presentacion.unidadesReferencia)
        : precioUnitario;
      return { precioComercial, precioUnitario };
    }
    throw new BadRequestException('precioComercial es obligatorio.');
  }

  private parsearPrecioComercial(valor: string): Prisma.Decimal {
    const texto = valor.trim();
    if (!DECIMAL_POSITIVO_12_4.test(texto)) {
      throw new BadRequestException(
        'precioComercial debe ser un decimal positivo con hasta 8 enteros y 4 decimales.',
      );
    }
    const precio = new Prisma.Decimal(texto);
    if (precio.lte(0)) {
      throw new BadRequestException('precioComercial debe ser mayor que cero.');
    }
    return precio;
  }

  private parsearPrecioUnitario(valor: string): Prisma.Decimal {
    const texto = valor.trim();
    if (!DECIMAL_POSITIVO_12_4.test(texto)) {
      throw new BadRequestException(
        'precioUnitario debe ser un decimal positivo con hasta 8 enteros y 4 decimales.',
      );
    }
    const precio = new Prisma.Decimal(texto);
    if (precio.lte(0)) {
      throw new BadRequestException('precioUnitario debe ser mayor que cero.');
    }
    return precio;
  }

  private parsearPeso(valor: string): Prisma.Decimal {
    const texto = valor.trim();
    if (!DECIMAL_POSITIVO_10_2.test(texto)) {
      throw new BadRequestException(
        'peso debe ser un decimal positivo con hasta 8 enteros y 2 decimales.',
      );
    }
    const peso = new Prisma.Decimal(texto);
    if (peso.lte(0)) {
      throw new BadRequestException('peso debe ser mayor que cero.');
    }
    return peso;
  }

  private normalizarCodigoBarras(
    valor: string | null | undefined,
  ): string | null | undefined {
    if (valor === undefined) return undefined;
    if (valor === null) return null;
    const texto = valor.trim();
    return texto ? texto : null;
  }

  private async assertValorPrincipalActivo(
    tx: Prisma.TransactionClient,
    idAtributoPrincipal: number,
    idValor: number,
  ): Promise<void> {
    const valor = await tx.valorAtributo.findUnique({
      where: { idValor },
      select: { idAtributo: true, estado: true },
    });
    if (!valor) throw new NotFoundException('Valor de atributo no encontrado.');
    if (valor.idAtributo !== idAtributoPrincipal) {
      throw new ConflictException(
        'El valor de la variante no pertenece al atributo principal del producto.',
      );
    }
    if (valor.estado !== EstadoGenerico.Activo) {
      throw new ConflictException('El valor de la variante está inactivo.');
    }
  }

  private async assertListaActivaDelProducto(
    tx: Prisma.TransactionClient,
    idProducto: number,
    idListaPrecio: number,
  ): Promise<void> {
    const lista = await tx.listaPrecio.findFirst({
      where: { idListaPrecio, idProducto },
      select: { estado: true },
    });
    if (!lista) throw new NotFoundException('Lista de precio no encontrada.');
    if (lista.estado !== EstadoGenerico.Activo) {
      throw new ConflictException('La lista de precio está inactiva.');
    }
  }

  private async assertMarcaActiva(
    tx: Prisma.TransactionClient,
    idMarca: number,
  ): Promise<void> {
    const marca = await tx.marca.findUnique({
      where: { idMarca },
      select: { estado: true },
    });
    if (!marca) throw new NotFoundException('Marca no encontrada.');
    if (marca.estado !== EstadoGenerico.Activo) {
      throw new ConflictException('La marca está inactiva.');
    }
  }

  private async assertCodigoBarrasDisponible(
    tx: Prisma.TransactionClient,
    codigoBarras: string,
    excluirIdVariante?: number,
  ): Promise<void> {
    const existente = await tx.productoVariante.findFirst({
      where: {
        codigoBarras,
        ...(excluirIdVariante !== undefined
          ? { idVariante: { not: excluirIdVariante } }
          : {}),
      },
      select: { idVariante: true },
    });
    if (existente) {
      throw new ConflictException('Ya existe una variante con ese código de barras.');
    }
  }

  private async assertVarianteActivable(
    tx: Prisma.TransactionClient,
    producto: ProductoBloqueado,
    variante: {
      idValor: number | null;
      idListaPrecio: number;
      idMarca: number | null;
    },
  ): Promise<void> {
    await this.assertListaActivaDelProducto(
      tx,
      producto.id_producto,
      variante.idListaPrecio,
    );

    if (producto.id_atributo_principal !== null) {
      if (variante.idValor === null) {
        throw new ConflictException(
          'Producto con atributo principal: la variante requiere id_valor.',
        );
      }
      await this.assertValorPrincipalActivo(
        tx,
        producto.id_atributo_principal,
        variante.idValor,
      );
    }

    if (variante.idMarca !== null) {
      await this.assertMarcaActiva(tx, variante.idMarca);
    }
  }

  /**
   * Case-insensitive uniqueness under the product lock. The database unique
   * index is case-sensitive, so the lock serializes same-case and mixed-case
   * concurrent creations alike.
   */
  private async assertNombreListaDisponible(
    tx: Prisma.TransactionClient,
    idProducto: number,
    nombre: string,
    excluirIdListaPrecio?: number,
  ): Promise<void> {
    const existente = await tx.listaPrecio.findFirst({
      where: {
        idProducto,
        nombre: { equals: nombre, mode: 'insensitive' },
        ...(excluirIdListaPrecio !== undefined
          ? { idListaPrecio: { not: excluirIdListaPrecio } }
          : {}),
      },
      select: { idListaPrecio: true },
    });
    if (existente) {
      throw new ConflictException('Ya existe una lista de precio con ese nombre.');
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
      SELECT id_producto, id_categoria, id_atributo_principal, id_lista_principal,
             estado, fecha_publicacion
        FROM producto
       WHERE id_producto = ${idProducto}
       FOR UPDATE
    `);
    return filas[0] ?? null;
  }

  private async assertProductoActivable(
    tx: Prisma.TransactionClient,
    producto: ProductoBloqueado,
  ): Promise<void> {
    const categoria = await tx.categoria.findUnique({
      where: { idCategoria: producto.id_categoria },
      select: { estado: true },
    });
    if (!categoria) throw new NotFoundException('Categoría no encontrada.');
    if (categoria.estado !== EstadoGenerico.Activo) {
      throw new ConflictException('No se puede activar un producto en una categoría inactiva.');
    }

    const idListaPrincipal = this.requerirListaPrincipal(producto.id_lista_principal);
    const lista = await tx.listaPrecio.findFirst({
      where: { idListaPrecio: idListaPrincipal, idProducto: producto.id_producto },
      select: { estado: true },
    });
    if (!lista) throw new ConflictException('El producto no tiene lista principal.');
    if (lista.estado !== EstadoGenerico.Activo) {
      throw new ConflictException(
        'La lista de precio principal debe estar activa para activar el producto.',
      );
    }

    const variantesActivas = await tx.productoVariante.count({
      where: { idProducto: producto.id_producto, estado: EstadoGenerico.Activo },
    });
    if (variantesActivas === 0) {
      throw new ConflictException(
        'El producto necesita al menos una variante activa para activarse.',
      );
    }

    const presentacionesActivas = await tx.presentacion.count({
      where: {
        idProducto: producto.id_producto,
        estado: EstadoGenerico.Activo,
        precios: {
          some: { idListaPrecio: idListaPrincipal, estado: EstadoGenerico.Activo },
        },
      },
    });
    if (presentacionesActivas === 0) {
      throw new ConflictException(
        'El producto necesita al menos una presentación activa con precio activo en la lista principal.',
      );
    }
  }

  private assertProductoEditable(estado: EstadoProducto, recurso = 'atributos'): void {
    if (estado === EstadoProducto.Inactivo || estado === EstadoProducto.Descontinuado) {
      throw new ConflictException(
        `No se pueden editar los ${recurso} de un producto inactivo o descontinuado.`,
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

  private construirValor(tipo: TipoAtributo, campo: CampoValor, dto: ValoresAtributo): ValorTipado {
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
