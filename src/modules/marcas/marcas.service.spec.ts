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
    $transaction: jest.fn(),
  };
}

function makeService(prisma: ReturnType<typeof makePrisma>) {
  return new MarcasService(prisma as unknown as PrismaService);
}

describe('MarcasService', () => {
  it('paginates the public list and filters active brands', async () => {
    const prisma = makePrisma();
    prisma.$transaction.mockImplementation((ops: Promise<unknown>[]) => Promise.all(ops));
    prisma.marca.count.mockResolvedValue(9);
    prisma.marca.findMany.mockResolvedValue([
      { idMarca: 1, nombre: 'Acme', estado: EstadoGenerico.Activo },
    ]);
    const service = makeService(prisma);

    const resultado = await service.listarPublicas({ page: 2, limit: 5 });

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.marca.count).toHaveBeenCalledWith({
      where: { estado: EstadoGenerico.Activo },
    });
    expect(prisma.marca.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { estado: EstadoGenerico.Activo },
        skip: 5,
        take: 5,
      }),
    );
    expect(resultado.meta).toEqual({ page: 2, limit: 5, total: 9 });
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
