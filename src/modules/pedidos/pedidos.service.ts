import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { MetodoEntrega, Prisma, TipoMovimiento, type PedidoDetalle } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import { calcularTotalLinea } from './dinero.util.js';
import { CancelarPedidoDto } from './dto/cancelar-pedido.dto.js';
import { CrearPedidoDto } from './dto/crear-pedido.dto.js';

type LineaPedido = Prisma.PedidoDetalleGetPayload<{
  include: { variante: true; presentacion: true };
}>;

interface GrupoVariante {
  cantidad: number;
  lineas: LineaPedido[];
}

@Injectable()
export class PedidosService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Creates a PENDIENTE order from the user's cart. Stock is NOT touched here
   * (it is discounted on confirmation). Snapshots every price/name/sku so a
   * later catalog change does not alter the order.
   */
  async crearPedido(idUsuario: number, dto: CrearPedidoDto) {
    return this.prisma.$transaction(async (tx) => {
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

      const lineas: Omit<Prisma.PedidoDetalleCreateManyInput, 'idPedido'>[] = [];
      let total = new Prisma.Decimal(0);

      for (const item of carrito.items) {
        const { presentacion, variante } = item;
        const producto = presentacion.producto;

        if (item.cantidad <= 0) {
          throw new BadRequestException(`Cantidad inválida en ${presentacion.nombre}.`);
        }
        if (presentacion.estado !== 'Activo') {
          throw new BadRequestException(`La presentación ${presentacion.nombre} no está activa.`);
        }
        if (variante.estado !== 'Activo') {
          throw new BadRequestException(`La variante ${variante.sku} no está activa.`);
        }
        if (variante.listaPrecio.estado !== 'Activo') {
          throw new BadRequestException(`La lista ${variante.listaPrecio.nombre} no está activa.`);
        }

        const precio = await tx.precioPresentacion.findUnique({
          where: {
            idListaPrecio_idPresentacion: {
              idListaPrecio: variante.idListaPrecio,
              idPresentacion: presentacion.idPresentacion,
            },
          },
        });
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

      return tx.pedido.findUniqueOrThrow({
        where: { idPedido: pedido.idPedido },
        include: { items: true },
      });
    });
  }

  /**
   * Confirms a PENDIENTE order: revalidates availability, minimum, step and
   * total stock per variant, then writes Venta movements and discounts stock
   * inside a single transaction (rule 20).
   */
  async confirmarPedido(idPedido: number, idUsuarioConfirmo: number) {
    return this.prisma.$transaction(async (tx) => {
      const pedido = await tx.pedido.findUnique({
        where: { idPedido },
        include: { items: { include: { variante: true, presentacion: true } } },
      });
      if (!pedido) throw new NotFoundException('Pedido no encontrado.');
      if (pedido.estado !== 'PENDIENTE') {
        throw new ConflictException(
          `El pedido está en estado ${pedido.estado} y no puede confirmarse.`,
        );
      }
      if (pedido.items.length === 0) {
        throw new BadRequestException('El pedido no tiene líneas.');
      }

      const grupos = new Map<number, GrupoVariante>();

      for (const linea of pedido.items) {
        if (linea.presentacion.estado !== 'Activo') {
          throw new BadRequestException(
            `La presentación ${linea.presentacionNombre} no está activa.`,
          );
        }
        if (linea.variante.estado !== 'Activo') {
          throw new BadRequestException(
            `La variante ${linea.skuSnapshot} no está activa; actívala antes de confirmar.`,
          );
        }
        if (
          linea.cantidad <= 0 ||
          linea.cantidad % linea.saltoUsado !== 0 ||
          linea.cantidad < linea.minimoUsado
        ) {
          throw new BadRequestException(
            `La cantidad de ${linea.presentacionNombre} debe ser múltiplo de ` +
              `${linea.saltoUsado} y al menos ${linea.minimoUsado}.`,
          );
        }

        const precio = await tx.precioPresentacion.findUnique({
          where: {
            idListaPrecio_idPresentacion: {
              idListaPrecio: linea.idListaPrecio,
              idPresentacion: linea.idPresentacion,
            },
          },
        });
        if (!precio || precio.estado !== 'Activo') {
          throw new BadRequestException(
            `La presentación ${linea.presentacionNombre} ya no está disponible en la lista ${linea.listaPrecioNombre}.`,
          );
        }

        const grupo = grupos.get(linea.idVariante) ?? { cantidad: 0, lineas: [] };
        grupo.cantidad += linea.cantidad;
        grupo.lineas.push(linea);
        grupos.set(linea.idVariante, grupo);
      }

      for (const [idVariante, grupo] of grupos) {
        const inventario = await tx.inventario.findUnique({ where: { idVariante } });
        if (!inventario) {
          throw new BadRequestException(
            `La variante ${grupo.lineas[0].skuSnapshot} no tiene inventario.`,
          );
        }
        if (grupo.cantidad > inventario.stockActual) {
          throw new BadRequestException(
            `Stock insuficiente para ${grupo.lineas[0].skuSnapshot}: disponible ` +
              `${inventario.stockActual}, requerido ${grupo.cantidad}.`,
          );
        }

        let stock = inventario.stockActual;
        for (const linea of grupo.lineas) {
          const anterior = stock;
          stock -= linea.cantidad;
          await tx.movimientoInventario.create({
            data: {
              idVariante,
              idPedidoDetalle: linea.idDetalle,
              idUsuario: idUsuarioConfirmo,
              tipo: TipoMovimiento.Venta,
              cantidad: -linea.cantidad,
              stockAnterior: anterior,
              stockNuevo: stock,
              motivo: `Venta pedido #${idPedido}`,
            },
          });
        }
        await tx.inventario.update({ where: { idVariante }, data: { stockActual: stock } });
      }

      return tx.pedido.update({
        where: { idPedido },
        data: {
          estado: 'CONFIRMADO',
          idUsuarioConfirmo,
          fechaConfirmacion: new Date(),
        },
        include: { items: true },
      });
    });
  }

  /**
   * Cancels a PENDIENTE or CONFIRMADO order. A CONFIRMADO order returns its
   * stock with ReversionCancelacion movements. An ENTREGADO order cannot be
   * cancelled (rule 20).
   */
  async cancelarPedido(idPedido: number, dto: CancelarPedidoDto) {
    return this.prisma.$transaction(async (tx) => {
      const pedido = await tx.pedido.findUnique({
        where: { idPedido },
        include: { items: true },
      });
      if (!pedido) throw new NotFoundException('Pedido no encontrado.');
      if (pedido.estado === 'ENTREGADO') {
        throw new ConflictException('Un pedido entregado no puede cancelarse.');
      }
      if (pedido.estado === 'CANCELADO') {
        throw new ConflictException('El pedido ya está cancelado.');
      }

      if (pedido.estado === 'CONFIRMADO') {
        const grupos = new Map<number, PedidoDetalle[]>();
        for (const linea of pedido.items) {
          const lista = grupos.get(linea.idVariante) ?? [];
          lista.push(linea);
          grupos.set(linea.idVariante, lista);
        }

        for (const [idVariante, lineas] of grupos) {
          const inventario = await tx.inventario.findUnique({ where: { idVariante } });
          if (!inventario) {
            throw new BadRequestException(`La variante ${lineas[0].skuSnapshot} no tiene inventario.`);
          }

          let stock = inventario.stockActual;
          for (const linea of lineas) {
            const anterior = stock;
            stock += linea.cantidad;
            await tx.movimientoInventario.create({
              data: {
                idVariante,
                idPedidoDetalle: linea.idDetalle,
                idUsuario: pedido.idUsuario,
                tipo: TipoMovimiento.ReversionCancelacion,
                cantidad: linea.cantidad,
                stockAnterior: anterior,
                stockNuevo: stock,
                motivo: `Cancelación pedido #${idPedido}`,
              },
            });
          }
          await tx.inventario.update({ where: { idVariante }, data: { stockActual: stock } });
        }
      }

      return tx.pedido.update({
        where: { idPedido },
        data: {
          estado: 'CANCELADO',
          fechaCancelacion: new Date(),
          motivoCancelacion: dto.motivo ?? null,
        },
        include: { items: true },
      });
    });
  }

  /** Marks a CONFIRMADO order as ENTREGADO. */
  async entregarPedido(idPedido: number) {
    const pedido = await this.prisma.pedido.findUnique({ where: { idPedido } });
    if (!pedido) throw new NotFoundException('Pedido no encontrado.');
    if (pedido.estado !== 'CONFIRMADO') {
      throw new ConflictException(
        `Solo un pedido confirmado puede entregarse (estado actual: ${pedido.estado}).`,
      );
    }
    return this.prisma.pedido.update({
      where: { idPedido },
      data: { estado: 'ENTREGADO', fechaEntrega: new Date() },
      include: { items: true },
    });
  }
}
