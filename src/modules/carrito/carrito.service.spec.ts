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
  precio_unitario: Prisma.Decimal | null;
  precio_estado: EstadoGenerico | null;
  stock_actual: number | null;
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
    precio_unitario: new Prisma.Decimal('10.0000'),
    precio_estado: EstadoGenerico.Activo,
    stock_actual: 10,
    ...overrides,
  };
}

function setup() {
  const prisma = { $queryRaw: jest.fn() };
  const service = new CarritoService(prisma as unknown as PrismaService);
  return { service, prisma };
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

    it('devuelve las líneas válidas con precio, total y stock', async () => {
      const { service, prisma } = setup();
      prisma.$queryRaw
        .mockResolvedValueOnce([fila()])
        .mockResolvedValueOnce([{ id_producto: 40, id_imagen: 1, url: 'https://img/1.png' }]);

      const carrito = await service.obtener(1);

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
      prisma.$queryRaw
        .mockResolvedValueOnce([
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
          }),
        ])
        .mockResolvedValueOnce([
          { id_producto: 40, id_imagen: 1, url: 'https://img/1.png' },
          { id_producto: 41, id_imagen: 2, url: 'https://img/2.png' },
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
      prisma.$queryRaw
        .mockResolvedValueOnce([fila({ stock_actual: 1 })])
        .mockResolvedValueOnce([]);

      const carrito = await service.obtener(1);

      expect(carrito.items[0]).toMatchObject({
        disponible: true,
        stockSuficiente: false,
        motivo: 'Stock insuficiente: disponible 1.',
      });
      // Catalog-valid lines add to the total even when stock is short.
      expect(carrito.total).toBe('30.00');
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
});
