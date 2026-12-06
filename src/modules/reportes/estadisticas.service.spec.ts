import { EstadoPedido } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { EstadisticasService } from './estadisticas.service.js';

function makePrisma(pedidos: unknown[]): PrismaService {
  return {
    pedido: {
      findMany: jest.fn().mockResolvedValue(pedidos),
    },
  } as unknown as PrismaService;
}

describe('EstadisticasService', () => {
  it('agrupa pedidos por día y calcula el resumen sin cancelados', async () => {
    const service = new EstadisticasService(
      makePrisma([
        {
          total: '100.00',
          estado: EstadoPedido.CONFIRMADO,
          fechaCreacion: new Date(2026, 11, 1, 10, 0, 0),
        },
        {
          total: '50.00',
          estado: EstadoPedido.CANCELADO,
          fechaCreacion: new Date(2026, 11, 1, 12, 0, 0),
        },
        {
          total: '30.00',
          estado: EstadoPedido.PENDIENTE,
          fechaCreacion: new Date(2026, 11, 2, 9, 0, 0),
        },
      ]),
    );

    const resultado = await service.obtenerVentas({
      desde: '2026-12-01T00:00:00',
      hasta: '2026-12-02T23:59:59',
    });

    expect(resultado.serie).toEqual([
      { fecha: '2026-12-01', pedidos: 2, total: 100 },
      { fecha: '2026-12-02', pedidos: 1, total: 30 },
    ]);
    expect(resultado.resumen).toEqual({
      totalPedidos: 3,
      pedidosValidos: 2,
      pedidosCancelados: 1,
      ventasTotales: 130,
      ticketPromedio: 65,
    });
    expect(resultado.porEstado.find((item) => item.estado === EstadoPedido.CANCELADO)).toEqual({
      estado: EstadoPedido.CANCELADO,
      pedidos: 1,
      total: 50,
    });
  });

  it('rechaza un rango invertido', async () => {
    const service = new EstadisticasService(makePrisma([]));

    await expect(
      service.obtenerVentas({
        desde: '2026-12-10T00:00:00',
        hasta: '2026-12-01T00:00:00',
      }),
    ).rejects.toThrow('La fecha inicial no puede ser posterior a la final');
  });
});
