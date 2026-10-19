import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EstadoPedido,
  MetodoEntrega,
  Prisma,
  RolUsuario,
  TipoMovimiento,
  type PedidoDetalle,
} from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator.js';
import { PaginacionDto } from '../../common/dto/paginacion.dto.js';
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

function mapearItem(item: ItemRow): PedidoItemDto {
  return {
    idDetalle: item.idDetalle,
    idVariante: item.idVariante,
    idPresentacion: item.idPresentacion,
    idListaPrecio: item.idListaPrecio,
    cantidad: item.cantidad,
    precioUnitario: item.precioUnitario.toString(),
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

/**
 * A line quantity must be positive, a multiple of the presentation step and
 * never below its minimum. Shared by order creation and confirmation so both
 * paths reject the same invalid quantities.
 */
function validarCantidad(
  cantidad: number,
  salto: number,
  minimo: number,
  etiqueta: string,
): void {
  if (cantidad <= 0 || cantidad % salto !== 0 || cantidad < minimo) {
    throw new BadRequestException(
      `La cantidad de ${etiqueta} debe ser múltiplo de ${salto} y al menos ${minimo}.`,
    );
  }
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
  ): Promise<void> {
    const ids = [...new Set(idVariantes)].sort((a, b) => a - b);
    if (ids.length === 0) return;
    await tx.$queryRaw(Prisma.sql`
      SELECT id_variante FROM inventario
      WHERE id_variante IN (${Prisma.join(ids)})
      ORDER BY id_variante
      FOR UPDATE
    `);
  }

  /**
   * Locks the user's cart row for the rest of the transaction. Two concurrent
   * checkouts would otherwise both read a non-empty cart and create two
   * orders; the second now waits for the first to empty it and then fails with
   * "empty cart".
   */
  private async lockCarrito(
    tx: Prisma.TransactionClient,
    idUsuario: number,
  ): Promise<void> {
    await tx.$queryRaw(Prisma.sql`
      SELECT id_carrito FROM carrito
      WHERE id_usuario = ${idUsuario}
      FOR UPDATE
    `);
  }

  /**
   * Creates a PENDIENTE order from the user's cart. Stock is NOT touched here
   * (it is discounted on confirmation). Snapshots every price/name/sku so a
   * later catalog change does not alter the order.
   */
  async crearPedido(idUsuario: number, dto: CrearPedidoDto) {
    return this.prisma.$transaction(async (tx) => {
      await this.lockCarrito(tx, idUsuario);

      const carrito = await tx.carrito.findUnique({
        where: { idUsuario },
        include: {
          items: {
            include: {
              presentacion: { include: { producto: { include: { atributoPrincipal: true } } } },
              variante: { include: { listaPrecio: true, valor: true } },
            },
          },
        },
      });
      if (!carrito || carrito.items.length === 0) {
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

      // One query for every (lista, presentacion) pair instead of one per line.
      const precios = await tx.precioPresentacion.findMany({
        where: {
          OR: carrito.items.map((item) => ({
            idListaPrecio: item.variante.idListaPrecio,
            idPresentacion: item.presentacion.idPresentacion,
          })),
        },
        select: {
          idListaPrecio: true,
          idPresentacion: true,
          precioUnitario: true,
          estado: true,
        },
      });
      const precioPor = new Map(
        precios.map((p) => [`${p.idListaPrecio}:${p.idPresentacion}`, p]),
      );

      const lineas: Omit<Prisma.PedidoDetalleCreateManyInput, 'idPedido'>[] = [];
      let total = new Prisma.Decimal(0);

      for (const item of carrito.items) {
        const { presentacion, variante } = item;
        const producto = presentacion.producto;

        validarCantidad(
          item.cantidad,
          presentacion.salto,
          presentacion.minimo,
          presentacion.nombre,
        );
        if (presentacion.estado !== 'Activo') {
          throw new BadRequestException(`La presentación ${presentacion.nombre} no está activa.`);
        }
        if (variante.estado !== 'Activo') {
          throw new BadRequestException(`La variante ${variante.sku} no está activa.`);
        }
        if (variante.listaPrecio.estado !== 'Activo') {
          throw new BadRequestException(`La lista ${variante.listaPrecio.nombre} no está activa.`);
        }

        const precio = precioPor.get(
          `${variante.idListaPrecio}:${presentacion.idPresentacion}`,
        );
        if (!precio || precio.estado !== 'Activo') {
          throw new BadRequestException(`No disponible para este color: ${presentacion.nombre}.`);
        }

        const totalLinea = calcularTotalLinea(item.cantidad, precio.precioUnitario);
        total = total.plus(totalLinea);

        lineas.push({
          idVariante: variante.idVariante,
          idPresentacion: presentacion.idPresentacion,
          idListaPrecio: variante.idListaPrecio,
          cantidad: item.cantidad,
          precioUnitario: precio.precioUnitario,
          totalLinea,
          saltoUsado: presentacion.salto,
          minimoUsado: presentacion.minimo,
          presentacionNombre: presentacion.nombre,
          listaPrecioNombre: variante.listaPrecio.nombre,
          nombreProductoSnapshot: producto.nombre,
          skuSnapshot: variante.sku,
          nombreAtributoPrincipalSnapshot: producto.atributoPrincipal?.nombre ?? null,
          valorAtributoPrincipalSnapshot: variante.valor?.valor ?? null,
        });
      }

      const pedido = await tx.pedido.create({
        data: {
          idUsuario,
          total,
          nombreContacto: dto.nombreContacto,
          telefonoContacto: dto.telefonoContacto,
          direccionEntrega: dto.direccionEntrega ?? null,
          metodoEntrega: dto.metodoEntrega ?? null,
          idPuntoEntrega: dto.idPuntoEntrega ?? null,
          puntoEntregaNombre: puntoNombre,
          puntoEntregaReferencia: puntoReferencia,
          deliveryZona: dto.deliveryZona ?? null,
          deliveryDireccion: dto.deliveryDireccion ?? null,
          deliveryReferencia: dto.deliveryReferencia ?? null,
          notas: dto.notas ?? null,
        },
      });

      await tx.pedidoDetalle.createMany({
        data: lineas.map((linea) => ({ ...linea, idPedido: pedido.idPedido })),
      });

      // The cart is the only place where hard delete is allowed.
      await tx.carritoDetalle.deleteMany({ where: { idCarrito: carrito.idCarrito } });

      const creado = await tx.pedido.findUniqueOrThrow({
        where: { idPedido: pedido.idPedido },
        include: { items: true },
      });
      // The creator is the CLIENTE ownering the cart; hide the (null) confirmer
      // so the shape matches the read endpoints.
      return mapearDetalle(creado, true);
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
      const pedido = await tx.pedido.findUnique({
        where: { idPedido },
        include: { items: true },
      });
      if (!pedido) throw new NotFoundException('Pedido no encontrado.');

      const claimed = await tx.pedido.updateMany({
        where: { idPedido, estado: EstadoPedido.PENDIENTE },
        data: {
          estado: EstadoPedido.CONFIRMADO,
          idUsuarioConfirmo,
          fechaConfirmacion: new Date(),
        },
      });
      if (claimed.count !== 1) {
        throw new ConflictException(
          `El pedido está en estado ${pedido.estado} y no puede confirmarse.`,
        );
      }
      if (pedido.items.length === 0) {
        throw new BadRequestException('El pedido no tiene líneas.');
      }

      const idVariantes = [...new Set(pedido.items.map((linea) => linea.idVariante))];
      const idPresentaciones = [...new Set(pedido.items.map((linea) => linea.idPresentacion))];

      const [presentaciones, variantes, precios] = await Promise.all([
        tx.presentacion.findMany({
          where: { idPresentacion: { in: idPresentaciones } },
          select: { idPresentacion: true, estado: true },
        }),
        tx.productoVariante.findMany({
          where: { idVariante: { in: idVariantes } },
          select: { idVariante: true, estado: true },
        }),
        tx.precioPresentacion.findMany({
          where: {
            OR: pedido.items.map((linea) => ({
              idListaPrecio: linea.idListaPrecio,
              idPresentacion: linea.idPresentacion,
            })),
          },
          select: { idListaPrecio: true, idPresentacion: true, estado: true },
        }),
      ]);
      const presentacionPor = new Map(presentaciones.map((p) => [p.idPresentacion, p.estado]));
      const variantePor = new Map(variantes.map((v) => [v.idVariante, v.estado]));
      const precioActivo = new Set(
        precios
          .filter((p) => p.estado === 'Activo')
          .map((p) => `${p.idListaPrecio}:${p.idPresentacion}`),
      );

      const grupos = new Map<number, { cantidad: number; lineas: PedidoDetalle[] }>();
      for (const linea of pedido.items) {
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
      await this.lockInventario(tx, idVariantes);

      const inventarios = await tx.inventario.findMany({
        where: { idVariante: { in: idVariantes } },
      });
      const inventarioPor = new Map(inventarios.map((i) => [i.idVariante, i.stockActual]));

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

      await tx.movimientoInventario.createMany({ data: movimientos });
      for (const [idVariante, stock] of stockFinalPor) {
        await tx.inventario.update({ where: { idVariante }, data: { stockActual: stock } });
      }

      const confirmado = await tx.pedido.findUniqueOrThrow({
        where: { idPedido },
        select: DETALLE_SELECT,
      });
      // ADMIN/EMPLEADO see the confirming user.
      return mapearDetalle(confirmado, false);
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
      const pedido = await tx.pedido.findUnique({
        where: { idPedido },
        include: { items: true },
      });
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

      const cancelData = {
        estado: EstadoPedido.CANCELADO,
        fechaCancelacion: new Date(),
        motivoCancelacion: dto.motivo ?? null,
      };

      // The conditional transition decides the path: PENDIENTE (no stock to
      // revert) or, for ADMIN/EMPLEADO only, CONFIRMADO (revert).
      const desdePendiente = await tx.pedido.updateMany({
        where: { idPedido, estado: EstadoPedido.PENDIENTE },
        data: cancelData,
      });

      let revertirStock = false;
      if (desdePendiente.count === 0) {
        if (soloPendiente) {
          // The client's order is no longer PENDIENTE; never try the
          // CONFIRMADO path for a client.
          throw new ConflictException(
            'Solo puedes cancelar pedidos pendientes; este pedido ya no está pendiente.',
          );
        }
        const desdeConfirmado = await tx.pedido.updateMany({
          where: { idPedido, estado: EstadoPedido.CONFIRMADO },
          data: cancelData,
        });
        if (desdeConfirmado.count === 0) {
          throw new ConflictException('El pedido cambió de estado y ya no puede cancelarse.');
        }
        revertirStock = true;
      }

      if (revertirStock) {
        const idVariantes = [...new Set(pedido.items.map((linea) => linea.idVariante))];
        await this.lockInventario(tx, idVariantes);

        const inventarios = await tx.inventario.findMany({
          where: { idVariante: { in: idVariantes } },
        });
        const inventarioPor = new Map(inventarios.map((i) => [i.idVariante, i.stockActual]));

        const grupos = new Map<number, PedidoDetalle[]>();
        for (const linea of pedido.items) {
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

        await tx.movimientoInventario.createMany({ data: movimientos });
        for (const [idVariante, stock] of stockFinalPor) {
          await tx.inventario.update({ where: { idVariante }, data: { stockActual: stock } });
        }
      }

      const cancelado = await tx.pedido.findUniqueOrThrow({
        where: { idPedido },
        select: DETALLE_SELECT,
      });
      return mapearDetalle(cancelado, soloPendiente);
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
