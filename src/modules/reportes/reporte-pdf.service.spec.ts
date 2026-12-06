import { EstadoPedido } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { ReportePdfService } from './reporte-pdf.service.js';

describe('ReportePdfService', () => {
  it('genera un PDF válido con los pedidos del rango', async () => {
    const prisma = {
      pedido: {
        findMany: jest.fn().mockResolvedValue([
          {
            idPedido: 1,
            fechaCreacion: new Date(2026, 11, 1, 10, 0, 0),
            nombreContacto: 'Ana Pérez',
            estado: EstadoPedido.CONFIRMADO,
            total: '120.00',
          },
          {
            idPedido: 2,
            fechaCreacion: new Date(2026, 11, 2, 11, 0, 0),
            nombreContacto: 'Luis Gómez',
            estado: EstadoPedido.CANCELADO,
            total: '80.00',
          },
        ]),
      },
    } as unknown as PrismaService;

    const service = new ReportePdfService(prisma);
    const pdf = await service.generarPedidos({ dias: 30 });

    expect(Buffer.isBuffer(pdf)).toBe(true);
    expect(pdf.length).toBeGreaterThan(1_000);
    expect(pdf.subarray(0, 4).toString('latin1')).toBe('%PDF');
  });
});
