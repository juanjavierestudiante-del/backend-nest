import { Injectable } from '@nestjs/common';
import { EstadoPedido } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  EstadisticasVentasDto,
  PuntoSerieVentasDto,
  VentasPorEstadoDto,
} from './dto/estadisticas.dto.js';
import { RangoFechasDto } from './dto/rango-fechas.dto.js';
import { claveDia, resolverRango } from './rango-fechas.util.js';

const redondear = (valor: number): number => Math.round(valor * 100) / 100;

@Injectable()
export class EstadisticasService {
  constructor(private readonly prisma: PrismaService) {}

  async obtenerVentas(query: RangoFechasDto): Promise<EstadisticasVentasDto> {
    const { desde, hasta } = resolverRango(query);

    const pedidos = await this.prisma.pedido.findMany({
      where: { fechaCreacion: { gte: desde, lte: hasta } },
      select: {
        total: true,
        estado: true,
        fechaCreacion: true,
      },
      orderBy: { fechaCreacion: 'asc' },
    });

    const porDia = new Map<string, { pedidos: number; total: number }>();
    const porEstado = new Map<EstadoPedido, { pedidos: number; total: number }>();
    for (const estado of Object.values(EstadoPedido)) {
      porEstado.set(estado, { pedidos: 0, total: 0 });
    }

    let ventasTotales = 0;
    let pedidosValidos = 0;
    let pedidosCancelados = 0;

    for (const pedido of pedidos) {
      const monto = Number(pedido.total);
      const dia = claveDia(pedido.fechaCreacion);
      const acumuladoDia = porDia.get(dia) ?? { pedidos: 0, total: 0 };
      acumuladoDia.pedidos += 1;

      const acumuladoEstado = porEstado.get(pedido.estado)!;
      acumuladoEstado.pedidos += 1;
      acumuladoEstado.total = redondear(acumuladoEstado.total + monto);

      if (pedido.estado === EstadoPedido.CANCELADO) {
        pedidosCancelados += 1;
      } else {
        pedidosValidos += 1;
        ventasTotales += monto;
        acumuladoDia.total = redondear(acumuladoDia.total + monto);
      }

      porDia.set(dia, acumuladoDia);
    }

    const serie: PuntoSerieVentasDto[] = [];
    const cursor = new Date(desde);
    while (cursor.getTime() <= hasta.getTime()) {
      const clave = claveDia(cursor);
      const datos = porDia.get(clave) ?? { pedidos: 0, total: 0 };
      serie.push({ fecha: clave, pedidos: datos.pedidos, total: datos.total });
      cursor.setDate(cursor.getDate() + 1);
    }

    const estados: VentasPorEstadoDto[] = Object.values(EstadoPedido).map((estado) => {
      const datos = porEstado.get(estado)!;
      return { estado, pedidos: datos.pedidos, total: datos.total };
    });

    return {
      rango: { desde: desde.toISOString(), hasta: hasta.toISOString() },
      resumen: {
        totalPedidos: pedidos.length,
        pedidosValidos,
        pedidosCancelados,
        ventasTotales: redondear(ventasTotales),
        ticketPromedio: pedidosValidos > 0 ? redondear(ventasTotales / pedidosValidos) : 0,
      },
      serie,
      porEstado: estados,
    };
  }
}
