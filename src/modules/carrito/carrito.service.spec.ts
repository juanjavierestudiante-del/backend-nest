import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EstadoGenerico, EstadoProducto, Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { CarritoService } from './carrito.service.js';

interface FilaTest {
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

const FECHA = new Date('2026-01-01T00:00:00.000Z');

function fila(overrides: Partial<FilaTest> = {}): FilaTest {
  return {
    id_carrito: 1,
    fecha_creacion: FECHA,
    id_detalle: 10,
    cantidad: 3,
    id_variante: 20,
    id_presentacion: 30,
    variante_id_producto: 40,
    sku: 'P00040-001',
    variante_estado: EstadoGenerico.Activo,
    id_lista_precio: 50,
    lista_id_producto: 40,
    lista_nombre: 'Principal',
    lista_estado: EstadoGenerico.Activo,
    id_valor: 60,
    color_valor: 'Rojo',
    color_visual: '#ff0000',
    presentacion_id_producto: 40,
    presentacion_nombre: 'Unidad',
    unidades_referencia: 1,
    salto: 1,
    minimo: 1,
    presentacion_estado: EstadoGenerico.Activo,
    id_producto: 40,
    producto_nombre: 'Globos',
    producto_slug: 'globos',
    producto_estado: EstadoProducto.Activo,
    id_categoria: 70,
    categoria_estado: EstadoGenerico.Activo,
    precio_comercial: new Prisma.Decimal('10.0000'),
    precio_unitario: new Prisma.Decimal('10.0000'),
    precio_estado: EstadoGenerico.Activo,
    stock_actual: 10,
    imagen_principal_id: 1,
    imagen_principal_url: 'https://img/1.png',
    ...overrides,
  };
}

function setup() {
  const tx = {
    $executeRaw: jest.fn().mockResolvedValue(1),
    $queryRaw: jest.fn().mockResolvedValue([{ id_carrito: 1 }]),
    productoVariante: { findUnique: jest.fn() },
    presentacion: { findUnique: jest.fn() },
    precioPresentacion: { findUnique: jest.fn() },
    inventario: { findUnique: jest.fn() },
    carritoDetalle: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      count: jest.fn(),
      update: jest.fn(),
      create: jest.fn(),
      deleteMany: jest.fn(),
    },
    carrito: { delete: jest.fn(), deleteMany: jest.fn() },
  };
  const prisma = {
    $queryRaw: jest.fn(),
    $transaction: jest.fn((cb: (client: typeof tx) => unknown) => cb(tx)),
  };
  const service = new CarritoService(prisma as unknown as PrismaService);
  return { service, prisma, tx };
}

interface FilaContextoTest {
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

/** Row returned by the single write-context query. */
function contexto(overrides: Partial<FilaContextoTest> = {}): FilaContextoTest {
  return {
    variante_id: 20,
    variante_id_producto: 40,
    sku: 'P00040-001',
    id_lista_precio: 50,
    variante_estado: EstadoGenerico.Activo,
    lista_id_producto: 40,
    lista_nombre: 'Principal',
    lista_estado: EstadoGenerico.Activo,
    id_presentacion: 30,
    presentacion_id_producto: 40,
    presentacion_nombre: 'Unidad',
    unidades_referencia: 1,
    salto: 1,
    minimo: 1,
    presentacion_estado: EstadoGenerico.Activo,
    producto_id: 40,
    producto_nombre: 'Globos',
    producto_estado: EstadoProducto.Activo,
    categoria_id: 70,
    categoria_estado: EstadoGenerico.Activo,
    precio_comercial: new Prisma.Decimal('10.0000'),
    precio_unitario: new Prisma.Decimal('10.0000'),
    precio_estado: EstadoGenerico.Activo,
    stock_actual: 100,
    id_detalle: null,
    cantidad_existente: null,
    lineas: 0,
    ...overrides,
  };
}

describe('CarritoService', () => {
  describe('obtener', () => {
    it('devuelve un carrito vacío con idCarrito null si el usuario no tiene carrito', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([]);

      const carrito = await service.obtener(1);

      expect(carrito).toEqual({
        idCarrito: null,
        fechaCreacion: null,
        items: [],
        total: '0.00',
        lineas: 0,
        unidades: 0,
      });
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    });

    it('calcula el total del PACK desde el precio comercial', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([
        fila({
          cantidad: 12,
          presentacion_nombre: 'docena',
          unidades_referencia: 12,
          salto: 12,
          minimo: 12,
          precio_comercial: new Prisma.Decimal('8.0000'),
          precio_unitario: new Prisma.Decimal('0.6667'),
        }),
      ]);

      const carrito = await service.obtener(1);

      expect(carrito.total).toBe('8.00');
      expect(carrito.items[0]).toMatchObject({
        cantidad: 12,
        precioComercial: '8',
        precioUnitario: '0.6667',
        totalLinea: '8.00',
      });
    });

    it('devuelve las líneas válidas con precio, total y stock', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([fila()]);

      const carrito = await service.obtener(1);

      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(carrito.idCarrito).toBe(1);
      expect(carrito.lineas).toBe(1);
      expect(carrito.unidades).toBe(3);
      expect(carrito.total).toBe('30.00');
      expect(carrito.items[0]).toMatchObject({
        idDetalle: 10,
        cantidad: 3,
        precioUnitario: '10',
        totalLinea: '30.00',
        stockActual: 10,
        disponible: true,
        stockSuficiente: true,
        motivo: null,
        producto: {
          idProducto: 40,
          nombre: 'Globos',
          slug: 'globos',
          imagenPrincipal: { idImagen: 1, url: 'https://img/1.png' },
        },
        variante: {
          idVariante: 20,
          sku: 'P00040-001',
          color: { idValor: 60, valor: 'Rojo', visualValue: '#ff0000' },
        },
      });
    });

    it('marca las líneas inválidas y no las suma al total', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([
        fila(),
        fila({
          id_detalle: 11,
          id_variante: 21,
          id_presentacion: 31,
          id_producto: 41,
          variante_id_producto: 41,
          presentacion_id_producto: 41,
          lista_id_producto: 41,
          producto_estado: EstadoProducto.Inactivo,
          cantidad: 1,
          imagen_principal_id: 2,
          imagen_principal_url: 'https://img/2.png',
        }),
      ]);

      const carrito = await service.obtener(1);

      expect(carrito.lineas).toBe(2);
      expect(carrito.unidades).toBe(4);
      expect(carrito.total).toBe('30.00');
      expect(carrito.items[1]).toMatchObject({
        idDetalle: 11,
        disponible: false,
        totalLinea: null,
        motivo: 'El producto Globos no está activo.',
      });
    });

    it('mantiene disponible=true pero stockSuficiente=false sin stock', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([fila({ stock_actual: 1 })]);

      const carrito = await service.obtener(1);

      expect(carrito.items[0]).toMatchObject({
        disponible: true,
        stockSuficiente: false,
        motivo: 'Stock insuficiente: disponible 1.',
      });
      // Catalog-valid lines add to the total even when stock is short.
      expect(carrito.total).toBe('30.00');
    });

    it('deja imagenPrincipal null cuando el producto no tiene imagen activa', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([
        fila({ imagen_principal_id: null, imagen_principal_url: null }),
      ]);

      const carrito = await service.obtener(1);

      expect(carrito.items[0].producto.imagenPrincipal).toBeNull();
    });

    it('devuelve idCarrito sin líneas cuando el carrito existe pero está vacío', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([
        fila({
          id_detalle: null,
          cantidad: null,
          id_variante: null,
          id_presentacion: null,
          id_producto: null,
        }),
      ]);

      const carrito = await service.obtener(1);

      expect(carrito.idCarrito).toBe(1);
      expect(carrito.items).toEqual([]);
      expect(carrito.total).toBe('0.00');
    });
  });

  describe('contar', () => {
    it('devuelve líneas y unidades', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([{ lineas: 2, unidades: 5 }]);

      await expect(service.contar(1)).resolves.toEqual({ count: 2, unidades: 5 });
    });

    it('devuelve ceros si no hay carrito', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw.mockResolvedValueOnce([]);

      await expect(service.contar(1)).resolves.toEqual({ count: 0, unidades: 0 });
    });
  });

  describe('agregarItem', () => {
    const dto = { idVariante: 20, idPresentacion: 30, cantidad: 3 };
    const carritoVacio = {
      idCarrito: 1,
      fechaCreacion: FECHA,
      items: [],
      total: '0.00',
      lineas: 0,
      unidades: 0,
    };

    function preparar(
      overrides: { contexto?: Partial<FilaContextoTest>; sinContexto?: boolean } = {},
    ) {
      const ctx = setup();
      ctx.tx.$queryRaw
        .mockResolvedValueOnce([{ id_carrito: 1 }])
        .mockResolvedValueOnce(overrides.sinContexto ? [] : [contexto(overrides.contexto)]);
      jest.spyOn(ctx.service, 'obtener').mockResolvedValue(carritoVacio);
      return ctx;
    }

    it('bloquea el carrito antes de leer el contexto y crea la línea nueva', async () => {
      const { service, tx } = preparar();

      await service.agregarItem(1, dto);

      // Index 1 of $queryRaw is the write-context read (index 0 is the lock).
      expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.$queryRaw.mock.invocationCallOrder[1],
      );
      expect(tx.carritoDetalle.create).toHaveBeenCalledWith({
        data: { idCarrito: 1, idVariante: 20, idPresentacion: 30, cantidad: 3 },
      });
      expect(tx.carritoDetalle.update).not.toHaveBeenCalled();
    });

    it('suma sobre la línea existente y valida la cantidad resultante', async () => {
      const { service, tx } = preparar({
        contexto: { id_detalle: 10, cantidad_existente: 2 },
      });

      await service.agregarItem(1, dto);

      expect(tx.carritoDetalle.update).toHaveBeenCalledWith({
        where: { idDetalle: 10 },
        data: { cantidad: 5 },
      });
      expect(tx.carritoDetalle.create).not.toHaveBeenCalled();
    });

    it('rechaza con 400 una cantidad resultante que rompe el salto', async () => {
      const { service } = preparar({
        contexto: { salto: 2, minimo: 2, id_detalle: 10, cantidad_existente: 2 },
      });

      await expect(service.agregarItem(1, { ...dto, cantidad: 1 })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('rechaza con 404 una variante inexistente', async () => {
      const { service } = preparar({ sinContexto: true });

      await expect(service.agregarItem(1, dto)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rechaza con 404 una presentación inexistente', async () => {
      const { service } = preparar({ contexto: { id_presentacion: null } });

      await expect(service.agregarItem(1, dto)).rejects.toBeInstanceOf(NotFoundException);
    });

    it('rechaza con 409 un producto inactivo', async () => {
      const { service } = preparar({ contexto: { producto_estado: EstadoProducto.Inactivo } });

      await expect(service.agregarItem(1, dto)).rejects.toBeInstanceOf(ConflictException);
    });

    it('rechaza con 409 stock insuficiente para la cantidad resultante', async () => {
      const { service } = preparar({ contexto: { stock_actual: 2 } });

      await expect(service.agregarItem(1, dto)).rejects.toBeInstanceOf(ConflictException);
    });

    it('rechaza con 409 el tope de 10000 unidades', async () => {
      const { service } = preparar({ contexto: { stock_actual: 20_000 } });

      await expect(
        service.agregarItem(1, { ...dto, cantidad: 10_001 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('rechaza con 409 el tope de 50 líneas', async () => {
      const { service } = preparar({ contexto: { lineas: 50 } });

      await expect(service.agregarItem(1, dto)).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('actualizarCantidad', () => {
    const dto = { cantidad: 4 };
    const carritoVacio = {
      idCarrito: 1,
      fechaCreacion: FECHA,
      items: [],
      total: '0.00',
      lineas: 0,
      unidades: 0,
    };

    function preparar(
      overrides: { contexto?: Partial<FilaContextoTest>; sinContexto?: boolean } = {},
    ) {
      const ctx = setup();
      ctx.tx.$queryRaw
        .mockResolvedValueOnce([{ id_carrito: 1 }])
        .mockResolvedValueOnce(
          overrides.sinContexto
            ? []
            : [contexto({ id_detalle: 10, cantidad_existente: 3, ...overrides.contexto })],
        );
      jest.spyOn(ctx.service, 'obtener').mockResolvedValue(carritoVacio);
      return ctx;
    }

    it('bloquea el carrito antes de leer la línea y guarda la cantidad absoluta', async () => {
      const { service, tx } = preparar();

      await service.actualizarCantidad(1, 10, dto);

      // Index 1 of $queryRaw is the write-context read (index 0 is the lock).
      expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.$queryRaw.mock.invocationCallOrder[1],
      );
      expect(tx.carritoDetalle.update).toHaveBeenCalledWith({
        where: { idDetalle: 10 },
        data: { cantidad: 4 },
      });
      expect(tx.carritoDetalle.create).not.toHaveBeenCalled();
    });

    it('no suma: reemplaza aunque la cantidad nueva sea menor', async () => {
      const { service, tx } = preparar();

      await service.actualizarCantidad(1, 10, { cantidad: 2 });

      expect(tx.carritoDetalle.update).toHaveBeenCalledWith({
        where: { idDetalle: 10 },
        data: { cantidad: 2 },
      });
    });

    it('devuelve el carrito completo tras actualizar', async () => {
      const { service } = preparar();

      await expect(service.actualizarCantidad(1, 10, dto)).resolves.toBe(carritoVacio);
    });

    it('rechaza con 404 una línea que no pertenece al carrito del usuario', async () => {
      const { service, tx } = preparar({ sinContexto: true });

      await expect(service.actualizarCantidad(1, 10, dto)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(tx.carritoDetalle.update).not.toHaveBeenCalled();
    });

    it('rechaza con 400 una cantidad que rompe el salto', async () => {
      const { service } = preparar({ contexto: { salto: 2, minimo: 2 } });

      await expect(service.actualizarCantidad(1, 10, { cantidad: 3 })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    });

    it('rechaza con 409 un producto inactivo', async () => {
      const { service } = preparar({ contexto: { producto_estado: EstadoProducto.Inactivo } });

      await expect(service.actualizarCantidad(1, 10, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('rechaza con 409 una línea sin precio activo', async () => {
      const { service } = preparar({
        contexto: { precio_unitario: null, precio_estado: null },
      });

      await expect(service.actualizarCantidad(1, 10, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('rechaza con 409 stock insuficiente para la cantidad nueva', async () => {
      const { service } = preparar({ contexto: { stock_actual: 3 } });

      await expect(service.actualizarCantidad(1, 10, dto)).rejects.toBeInstanceOf(
        ConflictException,
      );
    });

    it('rechaza con 409 el tope de 10000 unidades', async () => {
      const { service } = preparar({ contexto: { stock_actual: 20_000 } });

      await expect(
        service.actualizarCantidad(1, 10, { cantidad: 10_001 }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });

  describe('eliminarItem', () => {
    const carritoVacio = {
      idCarrito: 1,
      fechaCreacion: FECHA,
      items: [],
      total: '0.00',
      lineas: 0,
      unidades: 0,
    };

    it('bloquea el carrito antes de borrar solo la línea indicada', async () => {
      const { service, tx } = setup();
      tx.carritoDetalle.deleteMany.mockResolvedValue({ count: 1 });
      jest.spyOn(service, 'obtener').mockResolvedValue(carritoVacio);

      await expect(service.eliminarItem(1, 10)).resolves.toBe(carritoVacio);

      expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.carritoDetalle.deleteMany.mock.invocationCallOrder[0],
      );
      expect(tx.carritoDetalle.deleteMany).toHaveBeenCalledWith({
        where: { idDetalle: 10, idCarrito: 1 },
      });
      // The cart row is never deleted by cart line removals.
      expect(tx.carrito.delete).not.toHaveBeenCalled();
      expect(tx.carrito.deleteMany).not.toHaveBeenCalled();
    });

    it('rechaza con 404 una línea inexistente o de otro carrito', async () => {
      const { service, tx } = setup();
      tx.carritoDetalle.deleteMany.mockResolvedValue({ count: 0 });

      await expect(service.eliminarItem(1, 10)).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.carrito.delete).not.toHaveBeenCalled();
    });
  });

  describe('vaciar', () => {
    const carritoVacio = {
      idCarrito: 1,
      fechaCreacion: FECHA,
      items: [],
      total: '0.00',
      lineas: 0,
      unidades: 0,
    };

    it('bloquea el carrito y borra todas sus líneas, sin borrar la fila carrito', async () => {
      const { service, tx } = setup();
      tx.carritoDetalle.deleteMany.mockResolvedValue({ count: 3 });
      jest.spyOn(service, 'obtener').mockResolvedValue(carritoVacio);

      await expect(service.vaciar(1)).resolves.toBe(carritoVacio);

      expect(tx.$executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
        tx.carritoDetalle.deleteMany.mock.invocationCallOrder[0],
      );
      expect(tx.carritoDetalle.deleteMany).toHaveBeenCalledWith({ where: { idCarrito: 1 } });
      expect(tx.carrito.delete).not.toHaveBeenCalled();
      expect(tx.carrito.deleteMany).not.toHaveBeenCalled();
    });

    it('es idempotente cuando el carrito ya está vacío', async () => {
      const { service, tx } = setup();
      tx.carritoDetalle.deleteMany.mockResolvedValue({ count: 0 });
      jest.spyOn(service, 'obtener').mockResolvedValue(carritoVacio);

      await expect(service.vaciar(1)).resolves.toBe(carritoVacio);
    });
  });
});
