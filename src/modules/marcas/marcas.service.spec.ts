import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EstadoGenerico } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { MarcasService } from './marcas.service.js';

function makePrisma() {
  return {
    marca: {
      count: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  };
}

function makeService(prisma: ReturnType<typeof makePrisma>) {
  return new MarcasService(prisma as unknown as PrismaService);
}

describe('MarcasService', () => {
  it('lists active brands in a single statement and paginates in SQL', async () => {
    const prisma = makePrisma();
    prisma.$queryRaw.mockResolvedValue([
      { id_marca: 1, nombre: 'Acme', estado: EstadoGenerico.Activo, total: 9 },
    ]);
    const service = makeService(prisma);

    const resultado = await service.listarPublicas({ page: 2, limit: 5 });

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.marca.count).not.toHaveBeenCalled();
    expect(prisma.marca.findMany).not.toHaveBeenCalled();
    expect(resultado).toEqual({
      data: [{ idMarca: 1, nombre: 'Acme', estado: EstadoGenerico.Activo }],
      meta: { page: 2, limit: 5, total: 9 },
    });
  });

  it('risks no injection: the filters travel as SQL parameters', async () => {
    const prisma = makePrisma();
    prisma.$queryRaw.mockResolvedValue([]);
    const service = makeService(prisma);

    await service.listarPublicas({ page: 3, limit: 10 });

    const sql = prisma.$queryRaw.mock.calls[0][0] as {
      strings: readonly string[];
      values: unknown[];
    };
    expect(sql.strings.join('')).not.toContain(EstadoGenerico.Activo);
    expect(sql.values).toEqual([EstadoGenerico.Activo, 10, 20]);
  });

  it('returns the total even when the page is empty', async () => {
    const prisma = makePrisma();
    // LEFT JOIN LATERAL keeps one row with the count and null page columns.
    prisma.$queryRaw.mockResolvedValue([
      {
        id_marca: null,
        nombre: null,
        estado: null,
        total: 0,
      },
    ]);
    const service = makeService(prisma);

    const resultado = await service.listarPublicas({ page: 2, limit: 20 });

    expect(resultado.data).toEqual([]);
    expect(resultado.meta).toEqual({ page: 2, limit: 20, total: 0 });
  });

  it('lists only active brands in admin when mostrarDesactivados is false', async () => {
    const prisma = makePrisma();
    prisma.marca.count.mockResolvedValue(0);
    prisma.marca.findMany.mockResolvedValue([]);
    prisma.$transaction.mockResolvedValue([0, []]);
    const service = makeService(prisma);

    await service.listarAdmin({ page: 1, limit: 20, mostrarDesactivados: false });

    expect(prisma.marca.count).toHaveBeenCalledWith({
      where: { estado: EstadoGenerico.Activo },
    });
    expect(prisma.marca.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { estado: EstadoGenerico.Activo } }),
    );
  });

  it('creates a brand with a trimmed name', async () => {
    const prisma = makePrisma();
    prisma.marca.findFirst.mockResolvedValue(null);
    prisma.marca.create.mockResolvedValue({
      idMarca: 1,
      nombre: 'Acme',
      estado: EstadoGenerico.Activo,
    });
    const service = makeService(prisma);

    const marca = await service.crear({ nombre: '  Acme  ' });

    expect(prisma.marca.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: { nombre: 'Acme' } }),
    );
    expect(marca.nombre).toBe('Acme');
  });

  it('rejects a duplicate name regardless of casing', async () => {
    const prisma = makePrisma();
    prisma.marca.findFirst.mockResolvedValue({ idMarca: 2 });
    const service = makeService(prisma);

    await expect(service.crear({ nombre: 'acme' })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.marca.create).not.toHaveBeenCalled();
  });

  it('rejects an empty update body', async () => {
    const prisma = makePrisma();
    const service = makeService(prisma);

    await expect(service.actualizar(1, {})).rejects.toBeInstanceOf(BadRequestException);
  });

  it('maps P2002 on create to 409', async () => {
    const prisma = makePrisma();
    prisma.marca.findFirst.mockResolvedValue(null);
    prisma.marca.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
    );
    const service = makeService(prisma);

    await expect(service.crear({ nombre: 'Acme' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('maps P2025 when the brand does not exist', async () => {
    const prisma = makePrisma();
    prisma.marca.update.mockRejectedValue(
      Object.assign(new Error('Record to update not found'), { code: 'P2025' }),
    );
    const service = makeService(prisma);

    await expect(service.cambiarEstado(999, EstadoGenerico.Inactivo)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
