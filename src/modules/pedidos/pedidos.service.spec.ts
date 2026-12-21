import { BadRequestException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EstadoGenerico,
  EstadoPedido,
  EstadoProducto,
  MetodoEntrega,
  Prisma,
  RolUsuario,
} from '@prisma/client';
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

describe('PedidosService — crearPedido con SQL nativo', () => {
  const CART_ROW = {
    id_detalle: 10,
    cantidad: 2,
    id_variante: 20,
    id_presentacion: 30,
    id_lista_precio: 40,
    sku: 'P00020-001',
    variante_estado: EstadoGenerico.Activo,
    variante_id_producto: 50,
    lista_id_producto: 50,
    lista_nombre: 'Principal',
    lista_estado: EstadoGenerico.Activo,
    presentacion_id_producto: 50,
    presentacion_nombre: 'Unidad',
    salto: 1,
    minimo: 1,
    presentacion_estado: EstadoGenerico.Activo,
    producto_id: 50,
    producto_nombre: 'Globos',
    producto_estado: EstadoProducto.Activo,
    categoria_id: 60,
    categoria_estado: EstadoGenerico.Activo,
    atributo_nombre: 'Color',
    valor_atributo: 'Rojo',
    unidades_referencia: 1,
    precio_comercial: new Prisma.Decimal('10.0000'),
    precio_unitario: new Prisma.Decimal('10.0000'),
    precio_estado: EstadoGenerico.Activo,
  };

  const PEDIDO_CREADO = {
    id_pedido: 77,
    estado: EstadoPedido.PENDIENTE,
    total: new Prisma.Decimal('20.00'),
    metodo_entrega: MetodoEntrega.DELIVERY,
    fecha_creacion: new Date('2026-01-01T00:00:00Z'),
    fecha_actualizacion: new Date('2026-01-01T00:00:00Z'),
    id_usuario: 7,
    nombre_contacto: 'Cliente',
    telefono_contacto: '70000000',
    direccion_entrega: null,
    punto_entrega_nombre: null,
    punto_entrega_referencia: null,
    delivery_zona: null,
    delivery_direccion: 'Calle 1',
    delivery_referencia: null,
    notas: null,
    id_usuario_confirmo: null,
    fecha_confirmacion: null,
    fecha_entrega: null,
    fecha_cancelacion: null,
    motivo_cancelacion: null,
  };

  function makePrisma() {
    const tx = {
      $executeRaw: jest.fn().mockResolvedValue(1),
      $queryRaw: jest.fn(),
      puntoEntrega: { findUnique: jest.fn() },
      carritoDetalle: { deleteMany: jest.fn().mockResolvedValue({ count: 1 }) },
    };
    const prisma = {
      $transaction: jest.fn((callback: (client: typeof tx) => unknown) => callback(tx)),
    };
    return { prisma, tx };
  }

  function makeService(prisma: ReturnType<typeof makePrisma>['prisma']): PedidosService {
    return new PedidosService(
      prisma as unknown as PrismaService,
      { get: (_clave: string, porDefecto: unknown) => porDefecto } as unknown as ConfigService,
    );
  }

  beforeEach(() => jest.clearAllMocks());

  it('rechaza con 400 un carrito vacío sin escribir nada', async () => {
    const { prisma, tx } = makePrisma();
    tx.$queryRaw.mockResolvedValueOnce([{ id_carrito: 1 }]).mockResolvedValueOnce([]);

    await expect(
      makeService(prisma).crearPedido(7, {
        nombreContacto: 'Cliente',
        telefonoContacto: '70000000',
        metodoEntrega: MetodoEntrega.DELIVERY,
        deliveryDireccion: 'Calle 1',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tx.carritoDetalle.deleteMany).not.toHaveBeenCalled();
  });

  it('carga el carrito en una SQL y escribe pedido y detalle con RETURNING', async () => {
    const { prisma, tx } = makePrisma();
    tx.$queryRaw
      .mockResolvedValueOnce([{ id_carrito: 1 }])
      .mockResolvedValueOnce([CART_ROW])
      .mockResolvedValueOnce([PEDIDO_CREADO])
      .mockResolvedValueOnce([{ id_detalle: 55 }]);

    const resultado = await makeService(prisma).crearPedido(7, {
      nombreContacto: 'Cliente',
      telefonoContacto: '70000000',
      metodoEntrega: MetodoEntrega.DELIVERY,
      deliveryDireccion: 'Calle 1',
    });

    expect(tx.$queryRaw).toHaveBeenCalledTimes(4);
    expect(tx.carritoDetalle.deleteMany).toHaveBeenCalledWith({ where: { idCarrito: 1 } });
    expect(tx.puntoEntrega.findUnique).not.toHaveBeenCalled();
    expect(resultado).toMatchObject({
      idPedido: 77,
      estado: EstadoPedido.PENDIENTE,
      total: '20',
      metodoEntrega: MetodoEntrega.DELIVERY,
      idUsuario: 7,
      idUsuarioConfirmo: null,
      items: [
        {
          idDetalle: 55,
          idVariante: 20,
          idPresentacion: 30,
          cantidad: 2,
          totalLinea: '20',
          nombreAtributoPrincipalSnapshot: 'Color',
          valorAtributoPrincipalSnapshot: 'Rojo',
        },
      ],
    });
  });

  it('uses the commercial price for PACK lines and floors no extra rounding', async () => {
    const { prisma, tx } = makePrisma();
    const packRow = {
      ...CART_ROW,
      cantidad: 12,
      presentacion_nombre: 'docena',
      unidades_referencia: 12,
      salto: 12,
      minimo: 12,
      precio_comercial: new Prisma.Decimal('8.0000'),
      precio_unitario: new Prisma.Decimal('0.6667'),
    };
    tx.$queryRaw
      .mockResolvedValueOnce([{ id_carrito: 1 }])
      .mockResolvedValueOnce([packRow])
      .mockResolvedValueOnce([{ ...PEDIDO_CREADO, total: new Prisma.Decimal('8.00') }])
      .mockResolvedValueOnce([{ id_detalle: 55 }]);

    const resultado = await makeService(prisma).crearPedido(7, {
      nombreContacto: 'Cliente',
      telefonoContacto: '70000000',
      metodoEntrega: MetodoEntrega.DELIVERY,
      deliveryDireccion: 'Calle 1',
    });

    expect(resultado.total).toBe('8');
    expect(resultado.items[0]).toMatchObject({
      cantidad: 12,
      precioComercial: '8',
      precioUnitario: '0.6667',
      unidadesReferencia: 12,
      totalLinea: '8',
    });
  });

  it('parameterizes the detail snapshots instead of interpolating them', async () => {
    const { prisma, tx } = makePrisma();
    tx.$queryRaw
      .mockResolvedValueOnce([{ id_carrito: 1 }])
      .mockResolvedValueOnce([CART_ROW])
      .mockResolvedValueOnce([PEDIDO_CREADO])
      .mockResolvedValueOnce([{ id_detalle: 55 }]);

    await makeService(prisma).crearPedido(7, {
      nombreContacto: 'Cliente',
      telefonoContacto: '70000000',
      metodoEntrega: MetodoEntrega.DELIVERY,
      deliveryDireccion: 'Calle 1',
    });

    const insertDetalle = tx.$queryRaw.mock.calls[3][0] as {
      strings: readonly string[];
      values: unknown[];
    };
    expect(insertDetalle.strings.join('')).not.toContain('Globos');
    expect(insertDetalle.values).toContain('Globos');
  });
});
