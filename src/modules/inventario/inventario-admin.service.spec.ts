import { NotFoundException } from '@nestjs/common';
import { EstadoGenerico, TipoMovimiento } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { InventarioService } from '../pedidos/inventario.service.js';
import { InventarioAdminService } from './inventario-admin.service.js';

function makeVarianteRow(overrides: Record<string, unknown> = {}) {
  return {
    idVariante: 7,
    idProducto: 3,
    sku: 'P00003-001',
    estado: EstadoGenerico.Activo,
    producto: {
      idProducto: 3,
      nombre: 'Globo Rojo',
      atributoPrincipal: { nombre: 'Color' },
      presentaciones: [
        {
          idPresentacion: 11,
          nombre: 'Docena',
          unidadesReferencia: 12,
          principal: true,
          orden: 1,
        },
      ],
    },
    valor: { valor: 'Rojo' },
    marca: { nombre: 'Acme' },
    inventario: { stockActual: 24, stockMinimo: 12, stockMaximo: 100 },
    ...overrides,
  };
}

function makeMovimientoRow(overrides: Record<string, unknown> = {}) {
  return {
    idMovimiento: 5,
    tipo: TipoMovimiento.Ajuste,
    cantidad: 6,
    stockAnterior: 18,
    stockNuevo: 24,
    motivo: 'Reposición',
    fecha: new Date('2026-01-01T00:00:00.000Z'),
    usuario: { nombre: 'Ana', apellido: 'Perez' },
    ...overrides,
  };
}

function setup() {
  const prisma = {
    productoVariante: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    movimientoInventario: { findMany: jest.fn() },
    inventario: { findUnique: jest.fn() },
    $transaction: jest.fn((operations: Promise<unknown>[]) => Promise.all(operations)),
  };

  const inventarioService = {
    fijarStock: jest.fn(),
    registrarMovimientoManual: jest.fn(),
  };

  const service = new InventarioAdminService(
    prisma as unknown as PrismaService,
    inventarioService as unknown as InventarioService,
  );

  return { service, prisma, inventarioService };
}

describe('InventarioAdminService', () => {
  describe('listar', () => {
    it('maps the enriched variant row expected by the admin panel', async () => {
      const { service, prisma } = setup();
      prisma.productoVariante.count.mockResolvedValue(1);
      prisma.productoVariante.findMany.mockResolvedValue([makeVarianteRow()]);

      const resultado = await service.listar({ page: 1, limit: 20 });

      expect(resultado.total).toBe(1);
      expect(resultado.totalPages).toBe(1);
      expect(resultado.items[0]).toMatchObject({
        idVariante: 7,
        producto: 'Globo Rojo',
        sku: 'P00003-001',
        marca: 'Acme',
        estado: EstadoGenerico.Activo,
        stockActual: 24,
        stockMinimo: 12,
        stockMaximo: 100,
        tieneRegistro: true,
        atributoPrincipal: { nombre: 'Color', valor: 'Rojo' },
        productoInfo: { idProducto: 3, nombre: 'Globo Rojo' },
      });
      expect(resultado.items[0].presentaciones[0]).toEqual({
        idPresentacion: 11,
        nombre: 'Docena',
        cantidadBase: 12,
        principal: true,
        disponible: 2,
      });
    });

    it('shows variants without an inventory row instead of hiding them', async () => {
      const { service, prisma } = setup();
      prisma.productoVariante.count.mockResolvedValue(1);
      prisma.productoVariante.findMany.mockResolvedValue([
        makeVarianteRow({
          inventario: null,
          valor: null,
          marca: null,
          producto: {
            idProducto: 3,
            nombre: 'Globo Rojo',
            atributoPrincipal: null,
            presentaciones: [],
          },
        }),
      ]);

      const resultado = await service.listar({ page: 1, limit: 20 });

      expect(resultado.items[0]).toMatchObject({
        idVariante: 7,
        stockActual: 0,
        stockMinimo: 0,
        stockMaximo: null,
        tieneRegistro: false,
        marca: null,
        atributoPrincipal: null,
      });
    });
  });

  describe('alertas', () => {
    it('returns variants without inventory and variants at or below the minimum', async () => {
      const { service, prisma } = setup();
      prisma.productoVariante.findMany.mockResolvedValue([
        makeVarianteRow({ idVariante: 1, inventario: { stockActual: 5, stockMinimo: 5, stockMaximo: null } }),
        makeVarianteRow({ idVariante: 2, inventario: null }),
        makeVarianteRow({ idVariante: 3, inventario: { stockActual: 6, stockMinimo: 5, stockMaximo: null } }),
      ]);

      const alertas = await service.alertas();

      expect(alertas.map((alerta) => alerta.idVariante)).toEqual([1, 2]);
    });
  });

  describe('historial', () => {
    it('maps the latest movements with the user full name', async () => {
      const { service, prisma } = setup();
      prisma.productoVariante.findUnique.mockResolvedValue({ idVariante: 7 });
      prisma.movimientoInventario.findMany.mockResolvedValue([makeMovimientoRow()]);

      const historial = await service.historial(7);

      expect(historial).toEqual([
        {
          idMovimiento: 5,
          tipo: TipoMovimiento.Ajuste,
          cantidad: 6,
          stockAnterior: 18,
          stockNuevo: 24,
          motivo: 'Reposición',
          usuario: 'Ana Perez',
          fecha: new Date('2026-01-01T00:00:00.000Z'),
        },
      ]);
    });

    it('returns 404 for an unknown variant', async () => {
      const { service, prisma } = setup();
      prisma.productoVariante.findUnique.mockResolvedValue(null);

      await expect(service.historial(999)).rejects.toBeInstanceOf(NotFoundException);
      expect(prisma.movimientoInventario.findMany).not.toHaveBeenCalled();
    });
  });

  describe('actualizar', () => {
    it('delegates the absolute update to InventarioService.fijarStock', async () => {
      const { service, inventarioService } = setup();
      inventarioService.fijarStock.mockResolvedValue({
        idVariante: 7,
        stockActual: 12,
        stockMinimo: 2,
        stockMaximo: 20,
      });

      await service.actualizar(7, 3, { stockActual: 12, motivo: 'Conteo' });

      expect(inventarioService.fijarStock).toHaveBeenCalledWith(3, {
        idVariante: 7,
        stockActual: 12,
        motivo: 'Conteo',
      });
    });
  });

  describe('ajustar', () => {
    it('returns 404 when the variant has no inventory row', async () => {
      const { service, prisma, inventarioService } = setup();
      prisma.inventario.findUnique.mockResolvedValue(null);

      await expect(
        service.ajustar(999, 3, { cantidad: 1 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(inventarioService.registrarMovimientoManual).not.toHaveBeenCalled();
    });

    it('delegates to the locked manual movement flow with an Ajuste and default motive', async () => {
      const { service, prisma, inventarioService } = setup();
      prisma.inventario.findUnique.mockResolvedValue({ idVariante: 7 });
      inventarioService.registrarMovimientoManual.mockResolvedValue({ idMovimiento: 5 });

      await service.ajustar(7, 3, { cantidad: -2 });

      expect(inventarioService.registrarMovimientoManual).toHaveBeenCalledWith(3, {
        idVariante: 7,
        tipo: TipoMovimiento.Ajuste,
        cantidad: -2,
        motivo: 'Ajuste de stock desde Admin',
      });
    });

    it('trims the supplied motive', async () => {
      const { service, prisma, inventarioService } = setup();
      prisma.inventario.findUnique.mockResolvedValue({ idVariante: 7 });
      inventarioService.registrarMovimientoManual.mockResolvedValue({ idMovimiento: 5 });

      await service.ajustar(7, 3, { cantidad: 2, motivo: '  Conteo físico  ' });

      expect(inventarioService.registrarMovimientoManual).toHaveBeenCalledWith(
        3,
        expect.objectContaining({ motivo: 'Conteo físico' }),
      );
    });
  });
});
