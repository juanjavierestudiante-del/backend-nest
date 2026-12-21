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

/** Flat row returned by the single cart query. */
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
  precio_comercial: Prisma.Decimal | null;
  precio_unitario: Prisma.Decimal | null;
  precio_estado: EstadoGenerico | null;
  stock_actual: number | null;
  imagen_principal_id: number | null;
  imagen_principal_url: string | null;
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
  precioComercial: Prisma.Decimal;
  precioUnitario: Prisma.Decimal;
  estado: EstadoGenerico;
}

interface ParCatalogo {
  variante: VarianteCatalogo;
  presentacion: PresentacionCatalogo;
}

/**
 * Flat row with everything a cart write needs: catalog states, active price,
 * stock, the existing line (if any) and the cart's line count. One statement
 * replaces the nested Prisma loads and the four follow-up checks.
 */
interface FilaContextoCarrito {
  variante_id: number | null;
  variante_id_producto: number | null;
  sku: string | null;
  id_lista_precio: number | null;
  variante_estado: EstadoGenerico | null;
  lista_id_producto: number | null;
  lista_nombre: string | null;
  lista_estado: EstadoGenerico | null;
  id_presentacion: number | null;
  presentacion_id_producto: number | null;
  presentacion_nombre: string | null;
  unidades_referencia: number | null;
  salto: number | null;
  minimo: number | null;
  presentacion_estado: EstadoGenerico | null;
  producto_id: number | null;
  producto_nombre: string | null;
  producto_estado: EstadoProducto | null;
  categoria_id: number | null;
  categoria_estado: EstadoGenerico | null;
  precio_comercial: Prisma.Decimal | null;
  precio_unitario: Prisma.Decimal | null;
  precio_estado: EstadoGenerico | null;
  stock_actual: number | null;
  id_detalle: number | null;
  cantidad_existente: number | null;
  lineas: number;
}

interface ContextoCarrito {
  par: ParCatalogo;
  precio: PrecioCatalogo | null;
  stockActual: number;
  existente: { idDetalle: number; cantidad: number } | null;
  lineas: number;
}

function requerido<T>(valor: T | null, mensaje: string): T {
  if (valor === null) throw new Error(`Contexto de carrito incompleto: ${mensaje}.`);
  return valor;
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
  if (
    fila.precio_comercial === null ||
    fila.precio_unitario === null ||
    fila.precio_estado !== EstadoGenerico.Activo
  ) {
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

      const contexto = await this.cargarContextoPorPar(
        tx,
        idCarrito,
        dto.idVariante,
        dto.idPresentacion,
      );

      const cantidadResultante = (contexto.existente?.cantidad ?? 0) + dto.cantidad;

      // Shared with crearPedido: same catalog states, price and quantity rules.
      this.validarLinea(cantidadResultante, contexto.par, contexto.precio);
      this.validarStockYTope(cantidadResultante, contexto.stockActual);

      if (!contexto.existente && contexto.lineas >= MAX_LINEAS_CARRITO) {
        throw new ConflictException(
          `El carrito no puede tener más de ${MAX_LINEAS_CARRITO} líneas.`,
        );
      }

      if (contexto.existente) {
        await tx.carritoDetalle.update({
          where: { idDetalle: contexto.existente.idDetalle },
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

      const contexto = await this.cargarContextoPorDetalle(tx, idCarrito, idDetalle);

      this.validarLinea(dto.cantidad, contexto.par, contexto.precio);
      this.validarStockYTope(dto.cantidad, contexto.stockActual);

      await tx.carritoDetalle.update({
        where: { idDetalle },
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
   * Reads the user's cart in a single flat statement: lines, catalog state,
   * price, stock and the main product image. A missing cart returns an empty
   * payload with a null id; reads never create or mutate rows.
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
             pp.precio_comercial,
             pp.precio_unitario,
             pp.estado AS precio_estado,
             inv.stock_actual,
             img.id_imagen AS imagen_principal_id,
             img.url AS imagen_principal_url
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
        LEFT JOIN LATERAL (
          SELECT i.id_imagen, i.url
            FROM imagen_producto i
           WHERE i.id_producto = prod.id_producto
             AND i.estado = ${EstadoGenerico.Activo}::"EstadoGenerico"
           ORDER BY i.principal DESC, i.orden_imagen ASC, i.id_imagen ASC
           LIMIT 1
        ) img ON true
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

    let total = new Prisma.Decimal(0);
    let unidades = 0;
    const items: CarritoItemDto[] = conLineas.map((fila) => {
      const cantidad = fila.cantidad as number;
      const stockActual = fila.stock_actual ?? 0;
      const motivo = motivoCatalogo(fila);
      const disponible = motivo === null;
      const stockSuficiente = stockActual >= cantidad;
      const precioUnitario = fila.precio_unitario;
      const precioComercial = fila.precio_comercial;
      const totalLinea =
        disponible && precioComercial !== null && precioUnitario !== null
          ? calcularTotalLinea(cantidad, precioComercial, {
              unidadesReferencia: fila.unidades_referencia as number,
              salto: fila.salto as number,
              minimo: fila.minimo as number,
            })
          : null;

      unidades += cantidad;
      if (totalLinea !== null) {
        total = total.plus(totalLinea);
      }

      return {
        idDetalle: fila.id_detalle as number,
        cantidad,
        precioUnitario: precioUnitario ? precioUnitario.toString() : null,
        precioComercial: precioComercial ? precioComercial.toString() : null,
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
          imagenPrincipal:
            fila.imagen_principal_id !== null && fila.imagen_principal_url !== null
              ? { idImagen: fila.imagen_principal_id, url: fila.imagen_principal_url }
              : null,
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
   * Loads the whole write context for a (variant, presentation) pair in one
   * statement. A missing variant is 404; a missing presentation is 404 too.
   */
  private async cargarContextoPorPar(
    tx: Prisma.TransactionClient,
    idCarrito: number,
    idVariante: number,
    idPresentacion: number,
  ): Promise<ContextoCarrito> {
    const filas = await tx.$queryRaw<FilaContextoCarrito[]>(Prisma.sql`
      SELECT v.id_variante AS variante_id,
             v.id_producto AS variante_id_producto,
             v.sku,
             v.id_lista_precio,
             v.estado AS variante_estado,
             lp.id_producto AS lista_id_producto,
             lp.nombre AS lista_nombre,
             lp.estado AS lista_estado,
             p.id_presentacion,
             p.id_producto AS presentacion_id_producto,
             p.nombre AS presentacion_nombre,
             p.unidades_referencia,
             p.salto,
             p.minimo,
             p.estado AS presentacion_estado,
             prod.id_producto AS producto_id,
             prod.nombre AS producto_nombre,
             prod.estado AS producto_estado,
             cat.id_categoria AS categoria_id,
             cat.estado AS categoria_estado,
             pp.precio_comercial,
             pp.precio_unitario,
             pp.estado AS precio_estado,
             inv.stock_actual,
             d.id_detalle,
             d.cantidad AS cantidad_existente,
             (SELECT count(*)::int FROM carrito_detalle cd WHERE cd.id_carrito = ${idCarrito}) AS lineas
        FROM producto_variante v
        JOIN lista_precio lp ON lp.id_lista_precio = v.id_lista_precio
        LEFT JOIN presentacion p ON p.id_presentacion = ${idPresentacion}
        LEFT JOIN producto prod ON prod.id_producto = p.id_producto
        LEFT JOIN categoria cat ON cat.id_categoria = prod.id_categoria
        LEFT JOIN precio_presentacion pp
               ON pp.id_lista_precio = v.id_lista_precio
              AND pp.id_presentacion = p.id_presentacion
        LEFT JOIN inventario inv ON inv.id_variante = v.id_variante
        LEFT JOIN carrito_detalle d
               ON d.id_carrito = ${idCarrito}
              AND d.id_variante = v.id_variante
              AND d.id_presentacion = p.id_presentacion
       WHERE v.id_variante = ${idVariante}
    `);

    const fila = filas[0];
    if (!fila) throw new NotFoundException('Variante no encontrada.');
    if (fila.id_presentacion === null) throw new NotFoundException('Presentación no encontrada.');
    return this.mapearContexto(fila);
  }

  /**
   * Loads the same context starting from an existing cart line. A line that
   * does not belong to the caller's cart is reported as 404, exactly like a
   * missing one.
   */
  private async cargarContextoPorDetalle(
    tx: Prisma.TransactionClient,
    idCarrito: number,
    idDetalle: number,
  ): Promise<ContextoCarrito> {
    const filas = await tx.$queryRaw<FilaContextoCarrito[]>(Prisma.sql`
      SELECT v.id_variante AS variante_id,
             v.id_producto AS variante_id_producto,
             v.sku,
             v.id_lista_precio,
             v.estado AS variante_estado,
             lp.id_producto AS lista_id_producto,
             lp.nombre AS lista_nombre,
             lp.estado AS lista_estado,
             p.id_presentacion,
             p.id_producto AS presentacion_id_producto,
             p.nombre AS presentacion_nombre,
             p.unidades_referencia,
             p.salto,
             p.minimo,
             p.estado AS presentacion_estado,
             prod.id_producto AS producto_id,
             prod.nombre AS producto_nombre,
             prod.estado AS producto_estado,
             cat.id_categoria AS categoria_id,
             cat.estado AS categoria_estado,
             pp.precio_comercial,
             pp.precio_unitario,
             pp.estado AS precio_estado,
             inv.stock_actual,
             d.id_detalle,
             d.cantidad AS cantidad_existente,
             (SELECT count(*)::int FROM carrito_detalle cd WHERE cd.id_carrito = ${idCarrito}) AS lineas
        FROM carrito_detalle d
        JOIN producto_variante v ON v.id_variante = d.id_variante
        JOIN presentacion p ON p.id_presentacion = d.id_presentacion
        JOIN producto prod ON prod.id_producto = p.id_producto
        JOIN categoria cat ON cat.id_categoria = prod.id_categoria
        JOIN lista_precio lp ON lp.id_lista_precio = v.id_lista_precio
        LEFT JOIN precio_presentacion pp
               ON pp.id_lista_precio = v.id_lista_precio
              AND pp.id_presentacion = p.id_presentacion
        LEFT JOIN inventario inv ON inv.id_variante = v.id_variante
       WHERE d.id_detalle = ${idDetalle}
         AND d.id_carrito = ${idCarrito}
    `);

    const fila = filas[0];
    if (!fila) throw new NotFoundException('Línea del carrito no encontrada.');
    return this.mapearContexto(fila);
  }

  private mapearContexto(fila: FilaContextoCarrito): ContextoCarrito {
    const par: ParCatalogo = {
      variante: {
        idVariante: requerido(fila.variante_id, 'variante'),
        idProducto: requerido(fila.variante_id_producto, 'producto de la variante'),
        sku: requerido(fila.sku, 'sku'),
        idListaPrecio: requerido(fila.id_lista_precio, 'lista de la variante'),
        estado: requerido(fila.variante_estado, 'estado de la variante'),
        listaPrecio: {
          idListaPrecio: requerido(fila.id_lista_precio, 'lista'),
          idProducto: requerido(fila.lista_id_producto, 'producto de la lista'),
          nombre: requerido(fila.lista_nombre, 'nombre de la lista'),
          estado: requerido(fila.lista_estado, 'estado de la lista'),
        },
      },
      presentacion: {
        idPresentacion: requerido(fila.id_presentacion, 'presentación'),
        idProducto: requerido(fila.presentacion_id_producto, 'producto de la presentación'),
        nombre: requerido(fila.presentacion_nombre, 'nombre de la presentación'),
        salto: requerido(fila.salto, 'salto'),
        minimo: requerido(fila.minimo, 'mínimo'),
        estado: requerido(fila.presentacion_estado, 'estado de la presentación'),
        producto: {
          idProducto: requerido(fila.producto_id, 'producto'),
          nombre: requerido(fila.producto_nombre, 'nombre del producto'),
          estado: requerido(fila.producto_estado, 'estado del producto'),
          categoria: {
            idCategoria: requerido(fila.categoria_id, 'categoría'),
            estado: requerido(fila.categoria_estado, 'estado de la categoría'),
          },
        },
      },
    };

    const precio =
      fila.precio_comercial !== null &&
      fila.precio_unitario !== null &&
      fila.precio_estado !== null
        ? {
            precioComercial: fila.precio_comercial,
            precioUnitario: fila.precio_unitario,
            estado: fila.precio_estado,
          }
        : null;

    const existente =
      fila.id_detalle !== null && fila.cantidad_existente !== null
        ? { idDetalle: fila.id_detalle, cantidad: fila.cantidad_existente }
        : null;

    return { par, precio, stockActual: fila.stock_actual ?? 0, existente, lineas: fila.lineas };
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
