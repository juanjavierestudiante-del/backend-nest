import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EstadoGenerico,
  EstadoPedido,
  EstadoProducto,
  MetodoEntrega,
  Prisma,
  RolUsuario,
  TipoMovimiento,
  type PedidoDetalle,
} from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator.js';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
import { asegurarYBloquearCarrito } from '../../common/utils/carrito-lock.util.js';
import { validarCantidad, validarLineaCarrito } from '../../common/utils/carrito-linea.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { calcularTotalLinea } from './dinero.util.js';
import { CancelarPedidoDto } from './dto/cancelar-pedido.dto.js';
import { CrearPedidoDto } from './dto/crear-pedido.dto.js';
import { ListarPedidosAdminDto } from './dto/listar-pedidos.dto.js';
import {
  PedidoAdminResumenDto,
  PedidoDto,
  PedidoItemDto,
  PedidoResumenDto,
  PedidosAdminPaginadosDto,
  PedidosPaginadosDto,
} from './dto/pedido.dto.js';

const DEFAULT_TX_TIMEOUT_MS = 15_000;
const DEFAULT_TX_MAX_WAIT_MS = 10_000;

// Flat selects: PedidoDetalle already stores frozen snapshots, so reads never
// join the catalog.
const ITEM_SELECT = {
  idDetalle: true,
  idVariante: true,
  idPresentacion: true,
  idListaPrecio: true,
  cantidad: true,
  precioUnitario: true,
  precioComercial: true,
  unidadesReferencia: true,
  totalLinea: true,
  saltoUsado: true,
  minimoUsado: true,
  presentacionNombre: true,
  nombreProductoSnapshot: true,
  skuSnapshot: true,
  nombreAtributoPrincipalSnapshot: true,
  valorAtributoPrincipalSnapshot: true,
} satisfies Prisma.PedidoDetalleSelect;

const RESUMEN_SELECT = {
  idPedido: true,
  estado: true,
  total: true,
  metodoEntrega: true,
  fechaCreacion: true,
  fechaActualizacion: true,
  items: { select: ITEM_SELECT },
} satisfies Prisma.PedidoSelect;

const DETALLE_SELECT = {
  ...RESUMEN_SELECT,
  idUsuario: true,
  nombreContacto: true,
  telefonoContacto: true,
  direccionEntrega: true,
  puntoEntregaNombre: true,
  puntoEntregaReferencia: true,
  deliveryZona: true,
  deliveryDireccion: true,
  deliveryReferencia: true,
  notas: true,
  idUsuarioConfirmo: true,
  fechaConfirmacion: true,
  fechaEntrega: true,
  fechaCancelacion: true,
  motivoCancelacion: true,
} satisfies Prisma.PedidoSelect;

// Admin listing: flat scalar fields plus the summarized lines. No joins.
const ADMIN_SELECT = {
  idPedido: true,
  estado: true,
  total: true,
  fechaCreacion: true,
  idUsuario: true,
  nombreContacto: true,
  telefonoContacto: true,
  metodoEntrega: true,
  items: { select: ITEM_SELECT },
} satisfies Prisma.PedidoSelect;

type ItemRow = Prisma.PedidoDetalleGetPayload<{ select: typeof ITEM_SELECT }>;
type ResumenRow = Prisma.PedidoGetPayload<{ select: typeof RESUMEN_SELECT }>;
type DetalleRow = Prisma.PedidoGetPayload<{ select: typeof DETALLE_SELECT }>;
type AdminRow = Prisma.PedidoGetPayload<{ select: typeof ADMIN_SELECT }>;

/**
 * Flat row with everything `crearPedido` needs: cart line, catalog states,
 * active price and the snapshots. One statement replaces the nine queries the
 * nested Prisma include used to issue.
 */
interface FilaCarritoPedido {
  id_detalle: number;
  cantidad: number;
  id_variante: number;
  id_presentacion: number;
  id_lista_precio: number;
  sku: string;
  variante_estado: EstadoGenerico;
  variante_id_producto: number;
  lista_id_producto: number;
  lista_nombre: string;
  lista_estado: EstadoGenerico;
  presentacion_id_producto: number;
  presentacion_nombre: string;
  unidades_referencia: number;
  salto: number;
  minimo: number;
  presentacion_estado: EstadoGenerico;
  producto_id: number;
  producto_nombre: string;
  producto_estado: EstadoProducto;
  categoria_id: number;
  categoria_estado: EstadoGenerico;
  atributo_nombre: string | null;
  valor_atributo: string | null;
  precio_comercial: Prisma.Decimal | null;
  precio_unitario: Prisma.Decimal | null;
  precio_estado: EstadoGenerico | null;
}

interface FilaPedidoCreado {
  id_pedido: number;
  estado: EstadoPedido;
  total: Prisma.Decimal;
  metodo_entrega: MetodoEntrega | null;
  fecha_creacion: Date;
  fecha_actualizacion: Date;
  id_usuario: number;
  nombre_contacto: string;
  telefono_contacto: string;
  direccion_entrega: string | null;
  punto_entrega_nombre: string | null;
  punto_entrega_referencia: string | null;
  delivery_zona: string | null;
  delivery_direccion: string | null;
  delivery_referencia: string | null;
  notas: string | null;
  id_usuario_confirmo: number | null;
  fecha_confirmacion: Date | null;
  fecha_entrega: Date | null;
  fecha_cancelacion: Date | null;
  motivo_cancelacion: string | null;
}

interface FilaDetalleCreado {
  id_detalle: number;
}

interface FilaEstadoCatalogo {
  tipo: 'presentacion' | 'variante' | 'precio';
  id: number;
  id_lista_precio: number | null;
  estado: EstadoGenerico;
}

interface FilaClaimConfirmacion {
  estado: EstadoPedido;
  fecha_confirmacion: Date;
  fecha_actualizacion: Date;
}

interface FilaClaimCancelacion {
  fecha_cancelacion: Date;
  fecha_actualizacion: Date;
}

function mapearItem(item: ItemRow): PedidoItemDto {
  return {
    idDetalle: item.idDetalle,
    idVariante: item.idVariante,
    idPresentacion: item.idPresentacion,
    idListaPrecio: item.idListaPrecio,
    cantidad: item.cantidad,
    precioUnitario: item.precioUnitario.toString(),
    precioComercial: item.precioComercial?.toString() ?? null,
    unidadesReferencia: item.unidadesReferencia ?? null,
    totalLinea: item.totalLinea.toString(),
    saltoUsado: item.saltoUsado,
    minimoUsado: item.minimoUsado,
    presentacionNombre: item.presentacionNombre,
    nombreProductoSnapshot: item.nombreProductoSnapshot,
    skuSnapshot: item.skuSnapshot,
    nombreAtributoPrincipalSnapshot: item.nombreAtributoPrincipalSnapshot,
    valorAtributoPrincipalSnapshot: item.valorAtributoPrincipalSnapshot,
  };
}

function mapearResumen(pedido: ResumenRow): PedidoResumenDto {
  return {
    idPedido: pedido.idPedido,
    estado: pedido.estado,
    total: pedido.total.toString(),
    metodoEntrega: pedido.metodoEntrega,
    fechaCreacion: pedido.fechaCreacion,
    fechaActualizacion: pedido.fechaActualizacion,
    items: pedido.items.map(mapearItem),
  };
}

function mapearAdminResumen(pedido: AdminRow): PedidoAdminResumenDto {
  return {
    idPedido: pedido.idPedido,
    estado: pedido.estado,
    total: pedido.total.toString(),
    fechaCreacion: pedido.fechaCreacion,
    idUsuario: pedido.idUsuario,
    nombreContacto: pedido.nombreContacto,
    telefonoContacto: pedido.telefonoContacto,
    metodoEntrega: pedido.metodoEntrega,
    items: pedido.items.map(mapearItem),
  };
}

/** `ocultarConfirmacion` strips the confirming user for CLIENTE callers. */
function mapearDetalle(pedido: DetalleRow, ocultarConfirmacion: boolean): PedidoDto {
  return {
    ...mapearResumen(pedido),
    idUsuario: pedido.idUsuario,
    nombreContacto: pedido.nombreContacto,
    telefonoContacto: pedido.telefonoContacto,
    direccionEntrega: pedido.direccionEntrega,
    puntoEntregaNombre: pedido.puntoEntregaNombre,
    puntoEntregaReferencia: pedido.puntoEntregaReferencia,
    deliveryZona: pedido.deliveryZona,
    deliveryDireccion: pedido.deliveryDireccion,
    deliveryReferencia: pedido.deliveryReferencia,
    notas: pedido.notas,
    idUsuarioConfirmo: ocultarConfirmacion ? null : pedido.idUsuarioConfirmo,
    fechaConfirmacion: pedido.fechaConfirmacion,
    fechaEntrega: pedido.fechaEntrega,
    fechaCancelacion: pedido.fechaCancelacion,
    motivoCancelacion: pedido.motivoCancelacion,
  };
}

@Injectable()
export class PedidosService {
  private readonly txTimeoutMs: number;
  private readonly txMaxWaitMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService,
  ) {
    this.txTimeoutMs = Number(
      config.get<string>('PRISMA_TX_TIMEOUT_MS', String(DEFAULT_TX_TIMEOUT_MS)),
    );
    this.txMaxWaitMs = Number(
      config.get<string>('PRISMA_TX_MAX_WAIT_MS', String(DEFAULT_TX_MAX_WAIT_MS)),
    );
  }

  private get txOptions(): { timeout: number; maxWait: number } {
    return { timeout: this.txTimeoutMs, maxWait: this.txMaxWaitMs };
  }

  /**
   * Locks the inventory rows of the given variants inside the current
   * transaction, ordered by id_variante. This serializes concurrent stock
   * writers so a read-then-write cannot lose an update, and the stable order
   * keeps two transactions from deadlocking each other.
   */
  private async lockInventario(
    tx: Prisma.TransactionClient,
    idVariantes: number[],
  ): Promise<Map<number, number>> {
    const ids = [...new Set(idVariantes)].sort((a, b) => a - b);
    if (ids.length === 0) return new Map();
    // The lock read also returns the stock, so callers do not re-read it.
    const filas = await tx.$queryRaw<{ id_variante: number; stock_actual: number }[]>(Prisma.sql`
      SELECT id_variante, stock_actual FROM inventario
      WHERE id_variante IN (${Prisma.join(ids)})
      ORDER BY id_variante
      FOR UPDATE
    `);
    return new Map(filas.map((fila) => [fila.id_variante, fila.stock_actual]));
  }

  /**
   * Inserts every inventory movement and applies the final stock per variant
   * in a single statement. The inventory rows are already locked by the caller,
   * so the VALUES pairs cannot race.
   */
  private async aplicarMovimientosYStock(
    tx: Prisma.TransactionClient,
    movimientos: Prisma.MovimientoInventarioCreateManyInput[],
    stockFinalPor: Map<number, number>,
  ): Promise<void> {
    if (movimientos.length === 0) return;

    const valoresMovimientos = movimientos.map(
      (movimiento) => Prisma.sql`(
        ${movimiento.idVariante}::int, ${movimiento.idPedidoDetalle ?? null}::int,
        ${movimiento.idUsuario}::int, ${movimiento.tipo}::"TipoMovimiento",
        ${movimiento.cantidad}::int, ${movimiento.stockAnterior}::int,
        ${movimiento.stockNuevo}::int, ${movimiento.motivo ?? null}::text
      )`,
    );
    const valoresStock = [...stockFinalPor].map(
      ([idVariante, stock]) => Prisma.sql`(${idVariante}::int, ${stock}::int)`,
    );

    await tx.$executeRaw(Prisma.sql`
      WITH movimientos AS (
        INSERT INTO movimiento_inventario (
          id_variante, id_pedido_detalle, id_usuario, tipo,
          cantidad, stock_anterior, stock_nuevo, motivo
        )
        SELECT v.id_variante, v.id_pedido_detalle, v.id_usuario, v.tipo,
               v.cantidad, v.stock_anterior, v.stock_nuevo, v.motivo
          FROM (VALUES ${Prisma.join(valoresMovimientos)}) AS v(
            id_variante, id_pedido_detalle, id_usuario, tipo,
            cantidad, stock_anterior, stock_nuevo, motivo
          )
      )
      UPDATE inventario i
         SET stock_actual = v.stock_nuevo
        FROM (VALUES ${Prisma.join(valoresStock)}) AS v(id_variante, stock_nuevo)
       WHERE i.id_variante = v.id_variante
    `);
  }

  /**
   * Creates a PENDIENTE order from the user's cart. Stock is NOT touched here
   * (it is discounted on confirmation). Snapshots every price/name/sku so a
   * later catalog change does not alter the order.
   */
  async crearPedido(idUsuario: number, dto: CrearPedidoDto): Promise<PedidoDto> {
    return this.prisma.$transaction(async (tx) => {
      const idCarrito = await asegurarYBloquearCarrito(tx, idUsuario);

      const filas = await tx.$queryRaw<FilaCarritoPedido[]>(Prisma.sql`
        SELECT d.id_detalle,
               d.cantidad,
               v.id_variante,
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
               cat.id_categoria,
               cat.estado AS categoria_estado,
               ap.nombre AS atributo_nombre,
               va.valor AS valor_atributo,
               pp.precio_comercial,
               pp.precio_unitario,
               pp.estado AS precio_estado
          FROM carrito_detalle d
          JOIN producto_variante v ON v.id_variante = d.id_variante
          JOIN presentacion p ON p.id_presentacion = d.id_presentacion
          JOIN producto prod ON prod.id_producto = p.id_producto
          JOIN categoria cat ON cat.id_categoria = prod.id_categoria
          JOIN lista_precio lp ON lp.id_lista_precio = v.id_lista_precio
          LEFT JOIN atributo ap ON ap.id_atributo = prod.id_atributo_principal
          LEFT JOIN valor_atributo va ON va.id_valor = v.id_valor
          LEFT JOIN precio_presentacion pp
                 ON pp.id_lista_precio = v.id_lista_precio
                AND pp.id_presentacion = p.id_presentacion
         WHERE d.id_carrito = ${idCarrito}
         ORDER BY d.id_detalle ASC
      `);
      if (filas.length === 0) {
        throw new BadRequestException('El carrito está vacío.');
      }

      let puntoNombre: string | null = null;
      let puntoReferencia: string | null = null;
      if (
        dto.metodoEntrega === MetodoEntrega.PUNTO_ENTREGA ||
        dto.metodoEntrega === MetodoEntrega.RECOJO_TIENDA
      ) {
        if (!dto.idPuntoEntrega) {
          throw new BadRequestException('Debes indicar el punto de entrega.');
        }
        const punto = await tx.puntoEntrega.findUnique({
          where: { idPuntoEntrega: dto.idPuntoEntrega },
        });
        if (!punto || punto.estado !== 'Activo') {
          throw new BadRequestException('El punto de entrega no está disponible.');
        }
        puntoNombre = punto.nombre;
        puntoReferencia = punto.referencia;
      } else if (dto.metodoEntrega === MetodoEntrega.DELIVERY && !dto.deliveryDireccion) {
        throw new BadRequestException('Debes indicar la dirección de delivery.');
      }

      const lineas: Omit<Prisma.PedidoDetalleCreateManyInput, 'idPedido'>[] = [];
      let total = new Prisma.Decimal(0);

      for (const fila of filas) {
        const precioUnitario = validarLineaCarrito({
          cantidad: fila.cantidad,
          presentacion: {
            idPresentacion: fila.id_presentacion,
            idProducto: fila.presentacion_id_producto,
            nombre: fila.presentacion_nombre,
            salto: fila.salto,
            minimo: fila.minimo,
            estado: fila.presentacion_estado,
          },
          variante: {
            idVariante: fila.id_variante,
            idProducto: fila.variante_id_producto,
            sku: fila.sku,
            idListaPrecio: fila.id_lista_precio,
            estado: fila.variante_estado,
          },
          producto: {
            idProducto: fila.producto_id,
            nombre: fila.producto_nombre,
            estado: fila.producto_estado,
          },
          categoria: {
            idCategoria: fila.categoria_id,
            estado: fila.categoria_estado,
          },
          listaPrecio: {
            idListaPrecio: fila.id_lista_precio,
            idProducto: fila.lista_id_producto,
            nombre: fila.lista_nombre,
            estado: fila.lista_estado,
          },
          precio:
            fila.precio_comercial !== null &&
            fila.precio_unitario !== null &&
            fila.precio_estado !== null
              ? {
                  precioComercial: fila.precio_comercial,
                  precioUnitario: fila.precio_unitario,
                  estado: fila.precio_estado,
                }
              : null,
        });

        if (fila.precio_comercial === null) {
          throw new Error('La línea validada no tiene precio comercial.');
        }
        const totalLinea = calcularTotalLinea(fila.cantidad, fila.precio_comercial, {
          unidadesReferencia: fila.unidades_referencia,
          salto: fila.salto,
          minimo: fila.minimo,
        });
        total = total.plus(totalLinea);

        lineas.push({
          idVariante: fila.id_variante,
          idPresentacion: fila.id_presentacion,
          idListaPrecio: fila.id_lista_precio,
          cantidad: fila.cantidad,
          precioComercial: fila.precio_comercial,
          unidadesReferencia: fila.unidades_referencia,
          precioUnitario,
          totalLinea,
          saltoUsado: fila.salto,
          minimoUsado: fila.minimo,
          presentacionNombre: fila.presentacion_nombre,
          listaPrecioNombre: fila.lista_nombre,
          nombreProductoSnapshot: fila.producto_nombre,
          skuSnapshot: fila.sku,
          nombreAtributoPrincipalSnapshot: fila.atributo_nombre,
          valorAtributoPrincipalSnapshot: fila.valor_atributo,
        });
      }

      const [pedido] = await tx.$queryRaw<FilaPedidoCreado[]>(Prisma.sql`
        INSERT INTO pedido (
          id_usuario, total, nombre_contacto, telefono_contacto, direccion_entrega,
          metodo_entrega, id_punto_entrega, punto_entrega_nombre, punto_entrega_referencia,
          delivery_zona, delivery_direccion, delivery_referencia, notas
        ) VALUES (
          ${idUsuario}, ${total}, ${dto.nombreContacto}, ${dto.telefonoContacto},
          ${dto.direccionEntrega ?? null},
          ${dto.metodoEntrega ?? null}::"MetodoEntrega", ${dto.idPuntoEntrega ?? null},
          ${puntoNombre}, ${puntoReferencia},
          ${dto.deliveryZona ?? null}, ${dto.deliveryDireccion ?? null},
          ${dto.deliveryReferencia ?? null}, ${dto.notas ?? null}
        )
        RETURNING id_pedido, estado, total, metodo_entrega, fecha_creacion, fecha_actualizacion,
                  id_usuario, nombre_contacto, telefono_contacto, direccion_entrega,
                  punto_entrega_nombre, punto_entrega_referencia, delivery_zona,
                  delivery_direccion, delivery_referencia, notas, id_usuario_confirmo,
                  fecha_confirmacion, fecha_entrega, fecha_cancelacion, motivo_cancelacion
      `);
      if (!pedido) throw new Error('No se pudo crear el pedido.');

      const valores = lineas.map(
        (linea) => Prisma.sql`(
          ${pedido.id_pedido}, ${linea.idVariante}, ${linea.idPresentacion},
          ${linea.idListaPrecio}, ${linea.cantidad}, ${linea.precioComercial},
          ${linea.unidadesReferencia}, ${linea.precioUnitario},
          ${linea.totalLinea}, ${linea.saltoUsado}, ${linea.minimoUsado},
          ${linea.presentacionNombre}, ${linea.listaPrecioNombre},
          ${linea.nombreProductoSnapshot}, ${linea.skuSnapshot},
          ${linea.nombreAtributoPrincipalSnapshot}, ${linea.valorAtributoPrincipalSnapshot}
        )`,
      );
      const creados = await tx.$queryRaw<FilaDetalleCreado[]>(Prisma.sql`
        INSERT INTO pedido_detalle (
          id_pedido, id_variante, id_presentacion, id_lista_precio, cantidad,
          precio_comercial, unidades_referencia, precio_unitario, total_linea,
          salto_usado, minimo_usado,
          presentacion_nombre, lista_precio_nombre, nombre_producto_snapshot, sku_snapshot,
          nombre_atributo_principal_snapshot, valor_atributo_principal_snapshot
        ) VALUES ${Prisma.join(valores)}
        RETURNING id_detalle
      `);

      // The cart is the only place where hard delete is allowed.
      await tx.carritoDetalle.deleteMany({ where: { idCarrito } });

      // The creator is the CLIENTE ownering the cart; hide the (null) confirmer
      // so the shape matches the read endpoints.
      const items: PedidoItemDto[] = creados.map((creado, indice) => {
        const linea = lineas[indice];
        return {
          idDetalle: creado.id_detalle,
          idVariante: linea.idVariante,
          idPresentacion: linea.idPresentacion,
          idListaPrecio: linea.idListaPrecio,
          cantidad: linea.cantidad,
          precioUnitario: linea.precioUnitario.toString(),
          precioComercial: linea.precioComercial?.toString() ?? null,
          unidadesReferencia: linea.unidadesReferencia ?? null,
          totalLinea: linea.totalLinea.toString(),
          saltoUsado: linea.saltoUsado,
          minimoUsado: linea.minimoUsado,
          presentacionNombre: linea.presentacionNombre,
          nombreProductoSnapshot: linea.nombreProductoSnapshot,
          skuSnapshot: linea.skuSnapshot,
          nombreAtributoPrincipalSnapshot: linea.nombreAtributoPrincipalSnapshot ?? null,
          valorAtributoPrincipalSnapshot: linea.valorAtributoPrincipalSnapshot ?? null,
        };
      });

      return {
        idPedido: pedido.id_pedido,
        estado: pedido.estado,
        total: pedido.total.toString(),
        metodoEntrega: pedido.metodo_entrega,
        fechaCreacion: pedido.fecha_creacion,
        fechaActualizacion: pedido.fecha_actualizacion,
        items,
        idUsuario: pedido.id_usuario,
        nombreContacto: pedido.nombre_contacto,
        telefonoContacto: pedido.telefono_contacto,
        direccionEntrega: pedido.direccion_entrega,
        puntoEntregaNombre: pedido.punto_entrega_nombre,
        puntoEntregaReferencia: pedido.punto_entrega_referencia,
        deliveryZona: pedido.delivery_zona,
        deliveryDireccion: pedido.delivery_direccion,
        deliveryReferencia: pedido.delivery_referencia,
        notas: pedido.notas,
        idUsuarioConfirmo: null,
        fechaConfirmacion: pedido.fecha_confirmacion,
        fechaEntrega: pedido.fecha_entrega,
        fechaCancelacion: pedido.fecha_cancelacion,
        motivoCancelacion: pedido.motivo_cancelacion,
      };
    }, this.txOptions);
  }

  /**
   * Confirms a PENDIENTE order: revalidates availability, minimum, step and
   * total stock per variant, then writes Venta movements and discounts stock
   * inside a single transaction (rule 20). The state transition is a
   * conditional update, so only one concurrent confirmation can win.
   */
  async confirmarPedido(idPedido: number, idUsuarioConfirmo: number): Promise<PedidoDto> {
    return this.prisma.$transaction(async (tx) => {
      const pedido = await tx.pedido.findUnique({ where: { idPedido } });
      if (!pedido) throw new NotFoundException('Pedido no encontrado.');

      // Conditional claim: only one concurrent confirmation can win. RETURNING
      // avoids a second read to build the response.
      const [claimed] = await tx.$queryRaw<FilaClaimConfirmacion[]>(Prisma.sql`
        UPDATE pedido
           SET estado = ${EstadoPedido.CONFIRMADO}::"EstadoPedido",
               id_usuario_confirmo = ${idUsuarioConfirmo},
               fecha_confirmacion = now()
         WHERE id_pedido = ${idPedido}
           AND estado = ${EstadoPedido.PENDIENTE}::"EstadoPedido"
        RETURNING estado, fecha_confirmacion, fecha_actualizacion
      `);
      if (!claimed) {
        throw new ConflictException(
          `El pedido está en estado ${pedido.estado} y no puede confirmarse.`,
        );
      }

      const items = await tx.pedidoDetalle.findMany({
        where: { idPedido },
        orderBy: { idDetalle: 'asc' },
      });
      if (items.length === 0) {
        throw new BadRequestException('El pedido no tiene líneas.');
      }

      const idVariantes = [...new Set(items.map((linea) => linea.idVariante))];
      const idPresentaciones = [...new Set(items.map((linea) => linea.idPresentacion))];
      const pares = items.map(
        (linea) => Prisma.sql`(${linea.idListaPrecio}::int, ${linea.idPresentacion}::int)`,
      );

      // One statement instead of three catalog findMany calls.
      const estados = await tx.$queryRaw<FilaEstadoCatalogo[]>(Prisma.sql`
        SELECT 'presentacion'::text AS tipo,
               p.id_presentacion AS id,
               NULL::int AS id_lista_precio,
               p.estado::text AS estado
          FROM presentacion p
         WHERE p.id_presentacion IN (${Prisma.join(idPresentaciones)})
        UNION ALL
        SELECT 'variante'::text, v.id_variante, NULL::int, v.estado::text
          FROM producto_variante v
         WHERE v.id_variante IN (${Prisma.join(idVariantes)})
        UNION ALL
        SELECT 'precio'::text, pp.id_presentacion, pp.id_lista_precio, pp.estado::text
          FROM precio_presentacion pp
         WHERE (pp.id_lista_precio, pp.id_presentacion) IN (${Prisma.join(pares)})
      `);

      const presentacionPor = new Map<number, EstadoGenerico>();
      const variantePor = new Map<number, EstadoGenerico>();
      const precioActivo = new Set<string>();
      for (const fila of estados) {
        if (fila.tipo === 'presentacion') {
          presentacionPor.set(fila.id, fila.estado);
        } else if (fila.tipo === 'variante') {
          variantePor.set(fila.id, fila.estado);
        } else if (fila.id_lista_precio !== null && fila.estado === EstadoGenerico.Activo) {
          precioActivo.add(`${fila.id_lista_precio}:${fila.id}`);
        }
      }

      const grupos = new Map<number, { cantidad: number; lineas: PedidoDetalle[] }>();
      for (const linea of items) {
        if (presentacionPor.get(linea.idPresentacion) !== 'Activo') {
          throw new BadRequestException(
            `La presentación ${linea.presentacionNombre} no está activa.`,
          );
        }
        if (variantePor.get(linea.idVariante) !== 'Activo') {
          throw new BadRequestException(
            `La variante ${linea.skuSnapshot} no está activa; actívala antes de confirmar.`,
          );
        }
        validarCantidad(
          linea.cantidad,
          linea.saltoUsado,
          linea.minimoUsado,
          linea.presentacionNombre,
        );
        if (!precioActivo.has(`${linea.idListaPrecio}:${linea.idPresentacion}`)) {
          throw new BadRequestException(
            `La presentación ${linea.presentacionNombre} ya no está disponible en la lista ${linea.listaPrecioNombre}.`,
          );
        }

        const grupo = grupos.get(linea.idVariante) ?? { cantidad: 0, lineas: [] };
        grupo.cantidad += linea.cantidad;
        grupo.lineas.push(linea);
        grupos.set(linea.idVariante, grupo);
      }

      // Lock before reading stock so concurrent confirmations serialize.
      const inventarioPor = await this.lockInventario(tx, idVariantes);

      const movimientos: Prisma.MovimientoInventarioCreateManyInput[] = [];
      const stockFinalPor = new Map<number, number>();

      for (const [idVariante, grupo] of grupos) {
        const stockActual = inventarioPor.get(idVariante);
        if (stockActual === undefined) {
          throw new BadRequestException(
            `La variante ${grupo.lineas[0].skuSnapshot} no tiene inventario.`,
          );
        }
        if (grupo.cantidad > stockActual) {
          throw new BadRequestException(
            `Stock insuficiente para ${grupo.lineas[0].skuSnapshot}: disponible ` +
              `${stockActual}, requerido ${grupo.cantidad}.`,
          );
        }

        let stock = stockActual;
        for (const linea of grupo.lineas) {
          const anterior = stock;
          stock -= linea.cantidad;
          movimientos.push({
            idVariante,
            idPedidoDetalle: linea.idDetalle,
            idUsuario: idUsuarioConfirmo,
            tipo: TipoMovimiento.Venta,
            cantidad: -linea.cantidad,
            stockAnterior: anterior,
            stockNuevo: stock,
            motivo: `Venta pedido #${idPedido}`,
          });
        }
        stockFinalPor.set(idVariante, stock);
      }

      await this.aplicarMovimientosYStock(tx, movimientos, stockFinalPor);

      // ADMIN/EMPLEADO see the confirming user.
      return mapearDetalle(
        {
          ...pedido,
          estado: claimed.estado,
          idUsuarioConfirmo,
          fechaConfirmacion: claimed.fecha_confirmacion,
          fechaActualizacion: claimed.fecha_actualizacion,
          items,
        },
        false,
      );
    }, this.txOptions);
  }

  /**
   * Cancels an order. A CONFIRMADO order returns its stock with
   * ReversionCancelacion movements charged to the actor. An ENTREGADO order
   * cannot be cancelled (rule 20).
   *
   * Role rules live here, not in @Roles: CLIENTE (soloPendiente) may only
   * cancel their own order while PENDIENTE, and that restriction is enforced
   * INSIDE the conditional update rather than as a prior check, so a
   * concurrent confirmation cannot be cancelled twice. ADMIN/EMPLEADO may
   * cancel any PENDIENTE or CONFIRMADO order.
   */
  async cancelarPedido(
    idPedido: number,
    idActor: number,
    dto: CancelarPedidoDto,
    opciones: { soloPendiente?: boolean } = {},
  ): Promise<PedidoDto> {
    const soloPendiente = opciones.soloPendiente ?? false;

    return this.prisma.$transaction(async (tx) => {
      const pedido = await tx.pedido.findUnique({ where: { idPedido } });
      if (!pedido) throw new NotFoundException('Pedido no encontrado.');

      if (soloPendiente && pedido.idUsuario !== idActor) {
        // A foreign id is reported as 404 so the endpoint does not leak which
        // orders exist.
        throw new NotFoundException('Pedido no encontrado.');
      }
      if (!soloPendiente) {
        if (pedido.estado === EstadoPedido.ENTREGADO) {
          throw new ConflictException('Un pedido entregado no puede cancelarse.');
        }
        if (pedido.estado === EstadoPedido.CANCELADO) {
          throw new ConflictException('El pedido ya está cancelado.');
        }
      }

      const items = await tx.pedidoDetalle.findMany({
        where: { idPedido },
        orderBy: { idDetalle: 'asc' },
      });
      const motivo = dto.motivo ?? null;

      // The conditional transition decides the path: PENDIENTE (no stock to
      // revert) or, for ADMIN/EMPLEADO only, CONFIRMADO (revert). RETURNING
      // avoids a second read to build the response.
      const reclamar = (estado: EstadoPedido) =>
        tx.$queryRaw<FilaClaimCancelacion[]>(Prisma.sql`
          UPDATE pedido
             SET estado = ${EstadoPedido.CANCELADO}::"EstadoPedido",
                 fecha_cancelacion = now(),
                 motivo_cancelacion = ${motivo}
           WHERE id_pedido = ${idPedido}
             AND estado = ${estado}::"EstadoPedido"
          RETURNING fecha_cancelacion, fecha_actualizacion
        `);

      let claim = (await reclamar(EstadoPedido.PENDIENTE))[0];
      let revertirStock = false;

      if (!claim) {
        if (soloPendiente) {
          // The client's order is no longer PENDIENTE; never try the
          // CONFIRMADO path for a client.
          throw new ConflictException(
            'Solo puedes cancelar pedidos pendientes; este pedido ya no está pendiente.',
          );
        }
        claim = (await reclamar(EstadoPedido.CONFIRMADO))[0];
        if (!claim) {
          throw new ConflictException('El pedido cambió de estado y ya no puede cancelarse.');
        }
        revertirStock = true;
      }

      if (revertirStock) {
        const idVariantes = [...new Set(items.map((linea) => linea.idVariante))];
        const inventarioPor = await this.lockInventario(tx, idVariantes);

        const grupos = new Map<number, PedidoDetalle[]>();
        for (const linea of items) {
          const lista = grupos.get(linea.idVariante) ?? [];
          lista.push(linea);
          grupos.set(linea.idVariante, lista);
        }

        const movimientos: Prisma.MovimientoInventarioCreateManyInput[] = [];
        const stockFinalPor = new Map<number, number>();

        for (const [idVariante, lineas] of grupos) {
          const stockActual = inventarioPor.get(idVariante);
          if (stockActual === undefined) {
            throw new BadRequestException(
              `La variante ${lineas[0].skuSnapshot} no tiene inventario.`,
            );
          }

          let stock = stockActual;
          for (const linea of lineas) {
            const anterior = stock;
            stock += linea.cantidad;
            movimientos.push({
              idVariante,
              idPedidoDetalle: linea.idDetalle,
              idUsuario: idActor,
              tipo: TipoMovimiento.ReversionCancelacion,
              cantidad: linea.cantidad,
              stockAnterior: anterior,
              stockNuevo: stock,
              motivo: `Cancelación pedido #${idPedido}`,
            });
          }
          stockFinalPor.set(idVariante, stock);
        }

        await this.aplicarMovimientosYStock(tx, movimientos, stockFinalPor);
      }

      return mapearDetalle(
        {
          ...pedido,
          estado: EstadoPedido.CANCELADO,
          fechaCancelacion: claim.fecha_cancelacion,
          fechaActualizacion: claim.fecha_actualizacion,
          motivoCancelacion: motivo,
          items,
        },
        soloPendiente,
      );
    }, this.txOptions);
  }

  /** Marks a CONFIRMADO order as ENTREGADO (conditional transition). */
  async entregarPedido(idPedido: number): Promise<PedidoDto> {
    return this.prisma.$transaction(async (tx) => {
      const pedido = await tx.pedido.findUnique({ where: { idPedido } });
      if (!pedido) throw new NotFoundException('Pedido no encontrado.');

      const claimed = await tx.pedido.updateMany({
        where: { idPedido, estado: EstadoPedido.CONFIRMADO },
        data: { estado: EstadoPedido.ENTREGADO, fechaEntrega: new Date() },
      });
      if (claimed.count !== 1) {
        throw new ConflictException(
          `Solo un pedido confirmado puede entregarse (estado actual: ${pedido.estado}).`,
        );
      }

      const entregado = await tx.pedido.findUniqueOrThrow({
        where: { idPedido },
        select: DETALLE_SELECT,
      });
      return mapearDetalle(entregado, false);
    }, this.txOptions);
  }

  /**
   * Lists the orders owned by the given user, newest first. Every role is
   * scoped to its own orders here; the admin-wide listing is a separate
   * endpoint (PASO 4).
   */
  async listarPedidosDeUsuario(
    idUsuario: number,
    paginacion: PaginacionDto,
  ): Promise<PedidosPaginadosDto> {
    const { page, limit } = paginacion;
    const where: Prisma.PedidoWhereInput = { idUsuario };

    const [total, pedidos] = await Promise.all([
      this.prisma.pedido.count({ where }),
      this.prisma.pedido.findMany({
        where,
        orderBy: { fechaCreacion: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: RESUMEN_SELECT,
      }),
    ]);

    return { data: pedidos.map(mapearResumen), meta: { page, limit, total } };
  }

  /**
   * Admin-wide order listing: every order, newest first, with an optional
   * state filter. Flat select (no catalog joins) since lines are snapshots.
   */
  async listarPedidosAdmin(filtro: ListarPedidosAdminDto): Promise<PedidosAdminPaginadosDto> {
    const { page, limit, estado } = filtro;
    const where: Prisma.PedidoWhereInput = estado ? { estado } : {};

    const [total, pedidos] = await Promise.all([
      this.prisma.pedido.count({ where }),
      this.prisma.pedido.findMany({
        where,
        orderBy: { fechaCreacion: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: ADMIN_SELECT,
      }),
    ]);

    return { data: pedidos.map(mapearAdminResumen), meta: { page, limit, total } };
  }

  /**
   * Returns one order. A CLIENTE can only read their own orders: a foreign id
   * is reported as 404 so the endpoint does not leak which orders exist.
   * ADMIN/EMPLEADO see any order, including who confirmed it.
   */
  async obtenerPedido(idPedido: number, actor: AuthUser): Promise<PedidoDto> {
    const pedido = await this.prisma.pedido.findUnique({
      where: { idPedido },
      select: DETALLE_SELECT,
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado.');

    const esCliente = actor.role === RolUsuario.CLIENTE;
    if (esCliente && pedido.idUsuario !== actor.sub) {
      throw new NotFoundException('Pedido no encontrado.');
    }

    return mapearDetalle(pedido, esCliente);
  }
}
