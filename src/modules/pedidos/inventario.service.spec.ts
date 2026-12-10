import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { TipoMovimiento } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { InventarioService } from './inventario.service.js';

function makeInventario(overrides: Record<string, unknown> = {}) {
  return {
    idInventario: 1,
    idVariante: 1,
    stockActual: 10,
    stockMinimo: 2,
    stockMaximo: 20,
    ...overrides,
  };
}

function makeMovimiento(overrides: Record<string, unknown> = {}) {
  return {
    idMovimiento: 5,
    idVariante: 1,
    idPedidoDetalle: null,
    idUsuario: 2,
    tipo: TipoMovimiento.Ajuste,
    cantidad: 5,
    stockAnterior: 10,
    stockNuevo: 15,
    motivo: 'Ajuste de stock desde Admin',
    fecha: new Date('2026-01-01T00:00:00.000Z'),
    usuario: { nombre: 'Ana', apellido: 'Perez' },
    ...overrides,
  };
}

function setup() {
  const tx = {
    $queryRaw: jest.fn().mockResolvedValue([{ id_variante: 1 }]),
    inventario: {
      findUniqueOrThrow: jest.fn().mockResolvedValue(makeInventario()),
      update: jest.fn().mockResolvedValue({}),
    },
    movimientoInventario: {
      create: jest.fn().mockResolvedValue({ idMovimiento: 5 }),
      findUniqueOrThrow: jest.fn().mockResolvedValue(makeMovimiento()),
    },
  };

  const prisma = {
    $transaction: jest.fn((callback: (transaction: typeof tx) => unknown) => callback(tx)),
  };

  const config = {
    get: jest.fn((_key: string, defaultValue?: string) => defaultValue),
  };

  const service = new InventarioService(
    prisma as unknown as PrismaService,
    config as unknown as ConfigService,
  );

  return { service, prisma, tx };
}

describe('InventarioService', () => {
  describe('fijarStock', () => {
    it('locks the row, writes the absolute stock and records the delta movement', async () => {
      const { service, tx } = setup();

      const resultado = await service.fijarStock(2, {
        idVariante: 1,
        stockActual: 15,
        stockMinimo: 3,
        stockMaximo: 25,
      });

      expect(resultado).toEqual({
        idVariante: 1,
        stockActual: 15,
        stockMinimo: 3,
        stockMaximo: 25,
      });
      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.movimientoInventario.create).toHaveBeenCalledWith({
        data: {
          idVariante: 1,
          idUsuario: 2,
          tipo: TipoMovimiento.Ajuste,
          cantidad: 5,
          stockAnterior: 10,
          stockNuevo: 15,
          motivo: 'Ajuste de stock desde Admin',
        },
      });
      expect(tx.inventario.update).toHaveBeenCalledWith({
        where: { idVariante: 1 },
        data: { stockActual: 15, stockMinimo: 3, stockMaximo: 25 },
      });
    });

    it('records a negative delta when the absolute stock decreases', async () => {
      const { service, tx } = setup();

      await service.fijarStock(2, { idVariante: 1, stockActual: 7 });

      expect(tx.movimientoInventario.create).toHaveBeenCalledWith({
        data: {
          idVariante: 1,
          idUsuario: 2,
          tipo: TipoMovimiento.Ajuste,
          cantidad: -3,
          stockAnterior: 10,
          stockNuevo: 7,
          motivo: 'Ajuste de stock desde Admin',
        },
      });
      expect(tx.inventario.update).toHaveBeenCalledWith({
        where: { idVariante: 1 },
        data: { stockActual: 7, stockMinimo: 2, stockMaximo: 20 },
      });
    });

    it('does not create a movement when only the limits change', async () => {
      const { service, tx } = setup();

      await service.fijarStock(2, {
        idVariante: 1,
        stockActual: 10,
        stockMinimo: 4,
        stockMaximo: 20,
      });

      expect(tx.movimientoInventario.create).not.toHaveBeenCalled();
      expect(tx.inventario.update).toHaveBeenCalledWith({
        where: { idVariante: 1 },
        data: { stockActual: 10, stockMinimo: 4, stockMaximo: 20 },
      });
    });

    it('accepts a null maximum and keeps it in the update', async () => {
      const { service, tx } = setup();

      const resultado = await service.fijarStock(2, {
        idVariante: 1,
        stockMaximo: null,
      });

      expect(resultado.stockMaximo).toBeNull();
      expect(tx.inventario.update).toHaveBeenCalledWith({
        where: { idVariante: 1 },
        data: { stockActual: 10, stockMinimo: 2, stockMaximo: null },
      });
    });

    it('rejects negative absolute stock before writing', async () => {
      const { service, tx } = setup();

      await expect(
        service.fijarStock(2, { idVariante: 1, stockActual: -1 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.inventario.update).not.toHaveBeenCalled();
      expect(tx.movimientoInventario.create).not.toHaveBeenCalled();
    });

    it('rejects a maximum lower than the minimum', async () => {
      const { service, tx } = setup();

      await expect(
        service.fijarStock(2, { idVariante: 1, stockMinimo: 30, stockMaximo: 20 }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.inventario.update).not.toHaveBeenCalled();
    });

    it('returns 404 when the variant has no inventory row and does not create one', async () => {
      const { service, tx } = setup();
      tx.$queryRaw.mockResolvedValueOnce([]);

      await expect(
        service.fijarStock(2, { idVariante: 99, stockActual: 5 }),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(tx.inventario.findUniqueOrThrow).not.toHaveBeenCalled();
      expect(tx.inventario.update).not.toHaveBeenCalled();
    });

    it('locks the row before reading stock or writing the movement', async () => {
      const { service, tx } = setup();

      await service.fijarStock(2, { idVariante: 1, stockActual: 15 });

      const lockOrder = tx.$queryRaw.mock.invocationCallOrder[0];
      const readOrder = tx.inventario.findUniqueOrThrow.mock.invocationCallOrder[0];
      const writeOrder = tx.movimientoInventario.create.mock.invocationCallOrder[0];
      expect(lockOrder).toBeLessThan(readOrder);
      expect(readOrder).toBeLessThan(writeOrder);
    });
  });

  describe('registrarMovimientoManual', () => {
    it('keeps the legacy 400 when the variant has no inventory row', async () => {
      const { service, tx } = setup();
      tx.$queryRaw.mockResolvedValueOnce([]);

      await expect(
        service.registrarMovimientoManual(2, {
          idVariante: 99,
          tipo: TipoMovimiento.Compra,
          cantidad: 1,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.inventario.update).not.toHaveBeenCalled();
    });

    it('locks the row and returns the mapped movement', async () => {
      const { service, tx } = setup();

      const movimiento = await service.registrarMovimientoManual(2, {
        idVariante: 1,
        tipo: TipoMovimiento.Compra,
        cantidad: 5,
        motivo: 'Compra',
      });

      expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(tx.movimientoInventario.create).toHaveBeenCalledWith({
        data: {
          idVariante: 1,
          idUsuario: 2,
          tipo: TipoMovimiento.Compra,
          cantidad: 5,
          stockAnterior: 10,
          stockNuevo: 15,
          motivo: 'Compra',
        },
      });
      expect(movimiento.nombreUsuario).toBe('Ana Perez');
    });

    it('rejects a movement that would leave negative stock', async () => {
      const { service, tx } = setup();

      await expect(
        service.registrarMovimientoManual(2, {
          idVariante: 1,
          tipo: TipoMovimiento.Merma,
          cantidad: -20,
          motivo: 'Rotura',
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(tx.inventario.update).not.toHaveBeenCalled();
    });
  });
});
