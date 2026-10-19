import { NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EstadoPedido, MetodoEntrega, RolUsuario } from '@prisma/client';
import type { AuthUser } from '../../common/decorators/current-user.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { PedidosService } from './pedidos.service.js';

const ITEM_ROW = {
  idDetalle: 1,
  idVariante: 10,
  idPresentacion: 20,
  idListaPrecio: 30,
  cantidad: 3,
  precioUnitario: '0.3300',
  totalLinea: '1.00',
  saltoUsado: 1,
  minimoUsado: 1,
  presentacionNombre: 'Unidad',
  nombreProductoSnapshot: 'Globos burbuja',
  skuSnapshot: 'P00001-001',
  nombreAtributoPrincipalSnapshot: 'Color',
  valorAtributoPrincipalSnapshot: 'Rojo',
};

const RESUMEN_ROW = {
  idPedido: 100,
  estado: EstadoPedido.PENDIENTE,
  total: '3001.00',
  metodoEntrega: MetodoEntrega.RECOJO_TIENDA,
  fechaCreacion: new Date('2026-01-01T00:00:00Z'),
  fechaActualizacion: new Date('2026-01-02T00:00:00Z'),
  items: [ITEM_ROW],
};

const DETALLE_ROW = {
  ...RESUMEN_ROW,
  idUsuario: 7,
  nombreContacto: 'Cliente',
  telefonoContacto: '70000000',
  direccionEntrega: null,
  puntoEntregaNombre: 'Punto',
  puntoEntregaReferencia: null,
  deliveryZona: null,
  deliveryDireccion: null,
  deliveryReferencia: null,
  notas: null,
  idUsuarioConfirmo: 42,
  fechaConfirmacion: null,
  fechaEntrega: null,
  fechaCancelacion: null,
  motivoCancelacion: null,
};

function authUser(sub: number, role: RolUsuario): AuthUser {
  return { sub, email: `u${sub}@example.com`, role };
}

describe('PedidosService — lecturas con propiedad', () => {
  const prisma = {
    pedido: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
  };
  let service: PedidosService;

  beforeEach(() => {
    jest.clearAllMocks();
    service = new PedidosService(
      prisma as unknown as PrismaService,
      { get: (_clave: string, porDefecto: unknown) => porDefecto } as unknown as ConfigService,
    );
  });

  it('lista solo los pedidos del usuario con skip/take y meta', async () => {
    prisma.pedido.count.mockResolvedValue(42);
    prisma.pedido.findMany.mockResolvedValue([]);

    const res = await service.listarPedidosDeUsuario(7, { page: 3, limit: 20 });

    expect(prisma.pedido.count).toHaveBeenCalledWith({ where: { idUsuario: 7 } });
    expect(prisma.pedido.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { idUsuario: 7 },
        orderBy: { fechaCreacion: 'desc' },
        skip: 40,
        take: 20,
      }),
    );
    expect(res.meta).toEqual({ page: 3, limit: 20, total: 42 });
    expect(res.data).toEqual([]);
  });

  it('serializa el dinero como string y aplana los items', async () => {
    prisma.pedido.count.mockResolvedValue(1);
    prisma.pedido.findMany.mockResolvedValue([RESUMEN_ROW]);

    const res = await service.listarPedidosDeUsuario(7, { page: 1, limit: 20 });

    expect(res.data[0].total).toBe('3001.00');
    expect(res.data[0].items[0]).toMatchObject({
      idDetalle: 1,
      precioUnitario: '0.3300',
      totalLinea: '1.00',
      skuSnapshot: 'P00001-001',
    });
  });

  it('un CLIENTE dueño ve su pedido pero no idUsuarioConfirmo', async () => {
    prisma.pedido.findUnique.mockResolvedValue(DETALLE_ROW);

    const res = await service.obtenerPedido(100, authUser(7, RolUsuario.CLIENTE));

    expect(res.idUsuarioConfirmo).toBeNull();
    expect(res.idUsuario).toBe(7);
    expect(res.items).toHaveLength(1);
  });

  it('un CLIENTE recibe 404 por un pedido ajeno', async () => {
    prisma.pedido.findUnique.mockResolvedValue(DETALLE_ROW);

    await expect(service.obtenerPedido(100, authUser(999, RolUsuario.CLIENTE))).rejects.toThrow(
      NotFoundException,
    );
  });

  it('ADMIN ve un pedido ajeno con idUsuarioConfirmo', async () => {
    prisma.pedido.findUnique.mockResolvedValue(DETALLE_ROW);

    const res = await service.obtenerPedido(100, authUser(1, RolUsuario.ADMIN));

    expect(res.idUsuarioConfirmo).toBe(42);
  });

  it('404 si el pedido no existe', async () => {
    prisma.pedido.findUnique.mockResolvedValue(null);

    await expect(service.obtenerPedido(404, authUser(1, RolUsuario.ADMIN))).rejects.toThrow(
      NotFoundException,
    );
  });
});
