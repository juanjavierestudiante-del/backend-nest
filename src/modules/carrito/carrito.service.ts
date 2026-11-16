import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import {
  EstadoGenerico,
  EstadoProducto,
  Prisma,
} from '@prisma/client';
import { asegurarYBloquearCarrito } from '../../common/utils/carrito-lock.util.js';
import { validarLineaCarrito } from '../../common/utils/carrito-linea.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { calcularTotalLinea } from '../pedidos/dinero.util.js';
import { MAX_CANTIDAD_LINEA, MAX_LINEAS_CARRITO } from './carrito.constants.js';
import { ActualizarItemCarritoDto } from './dto/actualizar-item.dto.js';
import { AgregarItemCarritoDto } from './dto/agregar-item.dto.js';
import {
  CarritoCountDto,
  CarritoDto,
  CarritoItemDto,
} from './dto/carrito.dto.js';

/** Flat row returned by the single cart query (Q1). */
interface FilaCarrito {
  id_carrito: number;
  fecha_creacion: Date;
  id_detalle: number | null;
  cantidad: number | null;
  id_variante: number | null;
  id_presentacion: number | null;
  variante_id_producto: number | null;
  sku: string | null;
  variante_estado: EstadoGenerico | null;
  id_lista_precio: number | null;
  lista_id_producto: number | null;
  lista_nombre: string | null;
  lista_estado: EstadoGenerico | null;
  id_valor: number | null;
  color_valor: string | null;
  color_visual: string | null;
  presentacion_id_producto: number | null;
  presentacion_nombre: string | null;
  unidades_referencia: number | null;
  salto: number | null;
  minimo: number | null;
  presentacion_estado: EstadoGenerico | null;
  id_producto: number | null;
  producto_nombre: string | null;
  producto_slug: string | null;
  producto_estado: EstadoProducto | null;
  id_categoria: number | null;
  categoria_estado: EstadoGenerico | null;
  precio_unitario: Prisma.Decimal | null;
  precio_estado: EstadoGenerico | null;
  stock_actual: number | null;
}

interface FilaImagen {
  id_producto: number;
  id_imagen: number;
  url: string;
}

interface FilaConteo {
  lineas: number;
  unidades: number;
}

/** Variant plus its price list, as needed to validate a cart line. */
interface VarianteCatalogo {
  idVariante: number;
  idProducto: number;
  sku: string;
  idListaPrecio: number;
  estado: EstadoGenerico;
  listaPrecio: {
    idListaPrecio: number;
    idProducto: number;
    nombre: string;
    estado: EstadoGenerico;
  };
}

/** Presentation plus its product and category, as needed to validate a line. */
interface PresentacionCatalogo {
  idPresentacion: number;
  idProducto: number;
  nombre: string;
  salto: number;
  minimo: number;
  estado: EstadoGenerico;
  producto: {
    idProducto: number;
    nombre: string;
    estado: EstadoProducto;
    categoria: { idCategoria: number; estado: EstadoGenerico };
  };
}

interface PrecioCatalogo {
  precioUnitario: Prisma.Decimal;
  estado: EstadoGenerico;
}

interface ParCatalogo {
  variante: VarianteCatalogo;
  presentacion: PresentacionCatalogo;
}

function cantidadValida(cantidad: number, salto: number, minimo: number): boolean {
  return cantidad > 0 && cantidad % salto === 0 && cantidad >= minimo;
}

/**
 * Returns the first catalog reason that makes a line unusable, or null when it
 * is purchasable. Mirrors validarLineaCarrito so reads and writes agree.
 */
function motivoCatalogo(fila: FilaCarrito): string | null {
  if (fila.variante_id_producto !== fila.presentacion_id_producto) {
    return 'Variante y presentación no pertenecen al mismo producto.';
  }
  if (fila.id_producto !== fila.presentacion_id_producto) {
    return 'La presentación no pertenece al producto.';
  }
  if (fila.lista_id_producto !== fila.id_producto) {
    return 'La lista de precios no pertenece al producto.';
  }
  if (fila.presentacion_estado !== EstadoGenerico.Activo) {
    return `La presentación ${fila.presentacion_nombre} no está activa.`;
  }
  if (fila.variante_estado !== EstadoGenerico.Activo) {
    return `La variante ${fila.sku} no está activa.`;
  }
  if (fila.producto_estado !== EstadoProducto.Activo) {
    return `El producto ${fila.producto_nombre} no está activo.`;
  }
  if (fila.categoria_estado !== EstadoGenerico.Activo) {
    return `La categoría del producto ${fila.producto_nombre} no está activa.`;
  }
  if (fila.lista_estado !== EstadoGenerico.Activo) {
    return `La lista ${fila.lista_nombre} no está activa.`;
  }
  if (fila.precio_unitario === null || fila.precio_estado !== EstadoGenerico.Activo) {
    return `No disponible para este color: ${fila.presentacion_nombre}.`;
  }
  if (
    fila.cantidad === null ||
    fila.salto === null ||
    fila.minimo === null ||
    !cantidadValida(fila.cantidad, fila.salto, fila.minimo)
  ) {
    return `La cantidad debe ser múltiplo de ${fila.salto} y al menos ${fila.minimo}.`;
  }
  return null;
}

@Injectable()
export class CarritoService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Adds physical units to the cart. The cart row is locked first, so two
   * concurrent POSTs for the same pair serialize: the second waits, sees the
   * existing line and sums instead of tripping the unique constraint.
   *
   * The quantity is validated over the RESULTING line (existing + delta), and
   * stock is checked without reserving it: the final check happens when the
   * order is confirmed.
   */
  async agregarItem(idUsuario: number, dto: AgregarItemCarritoDto): Promise<CarritoDto> {
    await this.prisma.$transaction(async (tx) => {
      const idCarrito = await asegurarYBloquearCarrito(tx, idUsuario);

      const par = await this.cargarParCatalogo(tx, dto.idVariante, dto.idPresentacion);

      const [precio, inventario, existente, lineas] = await Promise.all([
        tx.precioPresentacion.findUnique({
          where: {
            idListaPrecio_idPresentacion: {
              idListaPrecio: par.variante.idListaPrecio,
              idPresentacion: par.presentacion.idPresentacion,
            },
          },
          select: { precioUnitario: true, estado: true },
        }),
        tx.inventario.findUnique({
          where: { idVariante: par.variante.idVariante },
          select: { stockActual: true },
        }),
        tx.carritoDetalle.findUnique({
          where: {
            idCarrito_idVariante_idPresentacion: {
              idCarrito,
              idVariante: dto.idVariante,
              idPresentacion: dto.idPresentacion,
            },
          },
          select: { idDetalle: true, cantidad: true },
        }),
        tx.carritoDetalle.count({ where: { idCarrito } }),
      ]);

      const cantidadResultante = (existente?.cantidad ?? 0) + dto.cantidad;

      // Shared with crearPedido: same catalog states, price and quantity rules.
      this.validarLinea(cantidadResultante, par, precio);
      this.validarStockYTope(cantidadResultante, inventario?.stockActual ?? 0);

      if (!existente && lineas >= MAX_LINEAS_CARRITO) {
        throw new ConflictException(
          `El carrito no puede tener más de ${MAX_LINEAS_CARRITO} líneas.`,
        );
      }

      if (existente) {
        await tx.carritoDetalle.update({
          where: { idDetalle: existente.idDetalle },
          data: { cantidad: cantidadResultante },
        });
      } else {
        await tx.carritoDetalle.create({
          data: {
            idCarrito,
            idVariante: dto.idVariante,
            idPresentacion: dto.idPresentacion,
            cantidad: cantidadResultante,
          },
        });
      }
    });

    return this.obtener(idUsuario);
  }

  /**
   * Replaces the quantity of one line with an absolute value; it never adds.
   * The cart row is locked first, so two concurrent PATCHes serialize and the
   * final quantity is one of the two instead of an interleaved read/write.
   *
   * The line must belong to the caller's cart. Another user's line is reported
   * as 404 so the endpoint does not disclose that it exists.
   */
  async actualizarCantidad(
    idUsuario: number,
    idDetalle: number,
    dto: ActualizarItemCarritoDto,
  ): Promise<CarritoDto> {
    await this.prisma.$transaction(async (tx) => {
      const idCarrito = await asegurarYBloquearCarrito(tx, idUsuario);

      const linea = await tx.carritoDetalle.findFirst({
        where: { idDetalle, idCarrito },
        select: { idDetalle: true, idVariante: true, idPresentacion: true },
      });
      if (!linea) {
        throw new NotFoundException('Línea del carrito no encontrada.');
      }

      const par = await this.cargarParCatalogo(tx, linea.idVariante, linea.idPresentacion);

      const [precio, inventario] = await Promise.all([
        tx.precioPresentacion.findUnique({
          where: {
            idListaPrecio_idPresentacion: {
              idListaPrecio: par.variante.idListaPrecio,
              idPresentacion: linea.idPresentacion,
            },
          },
          select: { precioUnitario: true, estado: true },
        }),
        tx.inventario.findUnique({
          where: { idVariante: linea.idVariante },
          select: { stockActual: true },
        }),
      ]);

      this.validarLinea(dto.cantidad, par, precio);
      this.validarStockYTope(dto.cantidad, inventario?.stockActual ?? 0);

      await tx.carritoDetalle.update({
        where: { idDetalle: linea.idDetalle },
        data: { cantidad: dto.cantidad },
      });
    });

    return this.obtener(idUsuario);
  }

  /**
   * Deletes one cart line, scoped to the caller's cart. Only carrito_detalle is
   * touched: the carrito row survives and keeps the same id. Another user's
   * line is 404, exactly like a missing one.
   */
  async eliminarItem(idUsuario: number, idDetalle: number): Promise<CarritoDto> {
    await this.prisma.$transaction(async (tx) => {
      const idCarrito = await asegurarYBloquearCarrito(tx, idUsuario);

      const { count } = await tx.carritoDetalle.deleteMany({
        where: { idDetalle, idCarrito },
      });
      if (count === 0) {
        throw new NotFoundException('Línea del carrito no encontrada.');
      }
    });

    return this.obtener(idUsuario);
  }

  /**
   * Empties the caller's cart. Idempotent: an already empty cart still returns
   * 200 with the empty cart. The carrito row is never deleted.
   */
  async vaciar(idUsuario: number): Promise<CarritoDto> {
    await this.prisma.$transaction(async (tx) => {
      const idCarrito = await asegurarYBloquearCarrito(tx, idUsuario);
      await tx.carritoDetalle.deleteMany({ where: { idCarrito } });
    });

    return this.obtener(idUsuario);
  }

  /**
   * Reads the user's cart in two flat queries: cart lines (Q1) and the main
   * product image (Q2). A missing cart returns an empty payload with a null
   * id; reads never create or mutate rows.
   */
  async obtener(idUsuario: number): Promise<CarritoDto> {
    const filas = await this.prisma.$queryRaw<FilaCarrito[]>(Prisma.sql`
      SELECT c.id_carrito,
             c.fecha_creacion,
             d.id_detalle,
             d.cantidad,
             d.id_variante,
             d.id_presentacion,
             v.id_producto AS variante_id_producto,
             v.sku,
             v.estado AS variante_estado,
             v.id_lista_precio,
             lp.id_producto AS lista_id_producto,
             lp.nombre AS lista_nombre,
             lp.estado AS lista_estado,
             va.id_valor,
             va.valor AS color_valor,
             va.visual_value AS color_visual,
             p.id_producto AS presentacion_id_producto,
             p.nombre AS presentacion_nombre,
             p.unidades_referencia,
             p.salto,
             p.minimo,
             p.estado AS presentacion_estado,
             prod.id_producto,
             prod.nombre AS producto_nombre,
             prod.slug AS producto_slug,
             prod.estado AS producto_estado,
             cat.id_categoria,
             cat.estado AS categoria_estado,
             pp.precio_unitario,
             pp.estado AS precio_estado,
             inv.stock_actual
        FROM carrito c
        LEFT JOIN carrito_detalle d ON d.id_carrito = c.id_carrito
        LEFT JOIN producto_variante v ON v.id_variante = d.id_variante
        LEFT JOIN presentacion p ON p.id_presentacion = d.id_presentacion
        LEFT JOIN producto prod ON prod.id_producto = p.id_producto
        LEFT JOIN categoria cat ON cat.id_categoria = prod.id_categoria
        LEFT JOIN lista_precio lp ON lp.id_lista_precio = v.id_lista_precio
        LEFT JOIN valor_atributo va ON va.id_valor = v.id_valor
        LEFT JOIN precio_presentacion pp
               ON pp.id_lista_precio = v.id_lista_precio
              AND pp.id_presentacion = p.id_presentacion
        LEFT JOIN inventario inv ON inv.id_variante = v.id_variante
       WHERE c.id_usuario = ${idUsuario}
       ORDER BY d.id_detalle ASC
    `);

    const primera = filas[0];
    if (!primera) {
      return this.vacio(null);
    }

    const conLineas = filas.filter((fila) => fila.id_detalle !== null);
    if (conLineas.length === 0) {
      return this.vacio(primera.id_carrito, primera.fecha_creacion);
    }

    const idsProducto = [
      ...new Set(
        conLineas
          .map((fila) => fila.id_producto)
          .filter((id): id is number => id !== null),
      ),
    ];
    const imagenPorProducto = await this.imagenesPrincipales(idsProducto);

    let total = new Prisma.Decimal(0);
    let unidades = 0;
    const items: CarritoItemDto[] = conLineas.map((fila) => {
      const cantidad = fila.cantidad as number;
      const stockActual = fila.stock_actual ?? 0;
      const motivo = motivoCatalogo(fila);
      const disponible = motivo === null;
      const stockSuficiente = stockActual >= cantidad;
      const precioUnitario = fila.precio_unitario;
      const totalLinea =
        disponible && precioUnitario !== null
          ? calcularTotalLinea(cantidad, precioUnitario)
          : null;

      unidades += cantidad;
      if (totalLinea !== null) {
        total = total.plus(totalLinea);
      }

      return {
        idDetalle: fila.id_detalle as number,
        cantidad,
        precioUnitario: precioUnitario ? precioUnitario.toString() : null,
        totalLinea: totalLinea ? totalLinea.toFixed(2) : null,
        stockActual,
        disponible,
        stockSuficiente,
        motivo:
          motivo ??
          (stockSuficiente ? null : `Stock insuficiente: disponible ${stockActual}.`),
        producto: {
          idProducto: fila.id_producto as number,
          nombre: fila.producto_nombre as string,
          slug: fila.producto_slug as string,
          imagenPrincipal: imagenPorProducto.get(fila.id_producto as number) ?? null,
        },
        variante: {
          idVariante: fila.id_variante as number,
          sku: fila.sku as string,
          color:
            fila.id_valor !== null
              ? {
                  idValor: fila.id_valor,
                  valor: fila.color_valor as string,
                  visualValue: fila.color_visual,
                }
              : null,
        },
        presentacion: {
          idPresentacion: fila.id_presentacion as number,
          nombre: fila.presentacion_nombre as string,
          unidadesReferencia: fila.unidades_referencia as number,
          salto: fila.salto as number,
          minimo: fila.minimo as number,
        },
      };
    });

    return {
      idCarrito: primera.id_carrito,
      fechaCreacion: primera.fecha_creacion,
      items,
      total: total.toFixed(2),
      lineas: items.length,
      unidades,
    };
  }

  /**
   * Lightweight badge data: line count (including unavailable lines) and total
   * physical units. Missing cart => zeroes.
   */
  async contar(idUsuario: number): Promise<CarritoCountDto> {
    const filas = await this.prisma.$queryRaw<FilaConteo[]>(Prisma.sql`
      SELECT COUNT(d.id_detalle)::int AS lineas,
             COALESCE(SUM(d.cantidad), 0)::int AS unidades
        FROM carrito c
        LEFT JOIN carrito_detalle d ON d.id_carrito = c.id_carrito
       WHERE c.id_usuario = ${idUsuario}
    `);
    const fila = filas[0];
    return { count: fila?.lineas ?? 0, unidades: fila?.unidades ?? 0 };
  }

  /**
   * Loads the variant and presentation a cart write needs. Both rows must
   * exist: the ids come from the client, so a miss is 404.
   */
  private async cargarParCatalogo(
    tx: Prisma.TransactionClient,
    idVariante: number,
    idPresentacion: number,
  ): Promise<ParCatalogo> {
    const [variante, presentacion] = await Promise.all([
      tx.productoVariante.findUnique({
        where: { idVariante },
        select: {
          idVariante: true,
          idProducto: true,
          sku: true,
          idListaPrecio: true,
          estado: true,
          listaPrecio: {
            select: {
              idListaPrecio: true,
              idProducto: true,
              nombre: true,
              estado: true,
            },
          },
        },
      }),
      tx.presentacion.findUnique({
        where: { idPresentacion },
        select: {
          idPresentacion: true,
          idProducto: true,
          nombre: true,
          salto: true,
          minimo: true,
          estado: true,
          producto: {
            select: {
              idProducto: true,
              nombre: true,
              estado: true,
              categoria: { select: { idCategoria: true, estado: true } },
            },
          },
        },
      }),
    ]);

    if (!variante) {
      throw new NotFoundException('Variante no encontrada.');
    }
    if (!presentacion) {
      throw new NotFoundException('Presentación no encontrada.');
    }

    return { variante, presentacion };
  }

  /** Runs the validator shared with crearPedido over a loaded catalog pair. */
  private validarLinea(
    cantidad: number,
    par: ParCatalogo,
    precio: PrecioCatalogo | null,
  ): void {
    validarLineaCarrito({
      cantidad,
      presentacion: par.presentacion,
      variante: par.variante,
      producto: par.presentacion.producto,
      categoria: par.presentacion.producto.categoria,
      listaPrecio: par.variante.listaPrecio,
      precio,
    });
  }

  /** Per-line hard cap and stock check; neither reserves stock. */
  private validarStockYTope(cantidad: number, stockActual: number): void {
    if (cantidad > MAX_CANTIDAD_LINEA) {
      throw new ConflictException(
        `La cantidad de una línea no puede superar ${MAX_CANTIDAD_LINEA} unidades.`,
      );
    }
    if (cantidad > stockActual) {
      throw new ConflictException(
        `Stock insuficiente: disponible ${stockActual}, solicitado ${cantidad}.`,
      );
    }
  }

  private async imagenesPrincipales(
    idsProducto: number[],
  ): Promise<Map<number, { idImagen: number; url: string }>> {
    if (idsProducto.length === 0) return new Map();

    const filas = await this.prisma.$queryRaw<FilaImagen[]>(Prisma.sql`
      SELECT DISTINCT ON (i.id_producto)
             i.id_producto,
             i.id_imagen,
             i.url
        FROM imagen_producto i
       WHERE i.id_producto IN (${Prisma.join(idsProducto)})
         AND i.estado = 'Activo'
       ORDER BY i.id_producto ASC,
                i.principal DESC,
                i.orden_imagen ASC,
                i.id_imagen ASC
    `);

    return new Map(filas.map((fila) => [fila.id_producto, { idImagen: fila.id_imagen, url: fila.url }]));
  }

  private vacio(idCarrito: number | null, fechaCreacion: Date | null = null): CarritoDto {
    return {
      idCarrito,
      fechaCreacion,
      items: [],
      total: new Prisma.Decimal(0).toFixed(2),
      lineas: 0,
      unidades: 0,
    };
  }
}
