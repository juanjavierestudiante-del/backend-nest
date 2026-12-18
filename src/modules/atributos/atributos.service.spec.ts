import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EstadoGenerico, TipoAtributo, TipoVisualizacionAtributo } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { AtributosService } from './atributos.service.js';

function makePrisma() {
  return {
    atributo: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    valorAtributo: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    $transaction: jest.fn(),
  };
}

function makeService(prisma: ReturnType<typeof makePrisma>) {
  return new AtributosService(prisma as unknown as PrismaService);
}

describe('AtributosService', () => {
  it('paginates the attribute list', async () => {
    const prisma = makePrisma();
    prisma.$transaction.mockImplementation((ops: Promise<unknown>[]) => Promise.all(ops));
    prisma.atributo.count.mockResolvedValue(7);
    prisma.atributo.findMany.mockResolvedValue([
      {
        idAtributo: 1,
        nombre: 'Color',
        tipo: TipoAtributo.TEXTO,
        unidad: null,
        tipoVisualizacion: TipoVisualizacionAtributo.text,
        estado: EstadoGenerico.Activo,
      },
    ]);
    const service = makeService(prisma);

    const resultado = await service.listar({ page: 2, limit: 5 });

    expect(prisma.atributo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ skip: 5, take: 5 }),
    );
    expect(resultado.meta).toEqual({ page: 2, limit: 5, total: 7 });
  });

  it('lists only active attributes when mostrarDesactivados is false', async () => {
    const prisma = makePrisma();
    prisma.$transaction.mockImplementation((ops: Promise<unknown>[]) => Promise.all(ops));
    prisma.atributo.count.mockResolvedValue(0);
    prisma.atributo.findMany.mockResolvedValue([]);
    const service = makeService(prisma);

    await service.listar({ page: 1, limit: 20, mostrarDesactivados: false });

    expect(prisma.atributo.count).toHaveBeenCalledWith({
      where: { estado: EstadoGenerico.Activo },
    });
    expect(prisma.atributo.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { estado: EstadoGenerico.Activo } }),
    );
  });

  it('lists only active values when mostrarDesactivados is false', async () => {
    const prisma = makePrisma();
    prisma.$transaction.mockImplementation((ops: Promise<unknown>[]) => Promise.all(ops));
    prisma.atributo.findUnique.mockResolvedValue({ idAtributo: 1 });
    prisma.valorAtributo.count.mockResolvedValue(0);
    prisma.valorAtributo.findMany.mockResolvedValue([]);
    const service = makeService(prisma);

    await service.listarValores(1, { page: 1, limit: 20, mostrarDesactivados: false });

    expect(prisma.valorAtributo.count).toHaveBeenCalledWith({
      where: { idAtributo: 1, estado: EstadoGenerico.Activo },
    });
  });

  it('creates a TEXTO attribute by default without unit', async () => {
    const prisma = makePrisma();
    prisma.atributo.findFirst.mockResolvedValue(null);
    prisma.atributo.create.mockResolvedValue({
      idAtributo: 1,
      nombre: 'Material',
      tipo: TipoAtributo.TEXTO,
      unidad: null,
      tipoVisualizacion: TipoVisualizacionAtributo.text,
      estado: EstadoGenerico.Activo,
    });
    const service = makeService(prisma);

    const atributo = await service.crear({ nombre: '  Material  ' });

    expect(prisma.atributo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          nombre: 'Material',
          tipo: TipoAtributo.TEXTO,
          unidad: null,
          tipoVisualizacion: TipoVisualizacionAtributo.text,
        },
      }),
    );
    expect(atributo.nombre).toBe('Material');
  });

  it('rejects a unit for a non-NUMERO attribute', async () => {
    const prisma = makePrisma();
    const service = makeService(prisma);

    await expect(service.crear({ nombre: 'Color', unidad: 'cm' })).rejects.toBeInstanceOf(
      BadRequestException,
    );
    expect(prisma.atributo.create).not.toHaveBeenCalled();
  });

  it('accepts a unit for a NUMERO attribute', async () => {
    const prisma = makePrisma();
    prisma.atributo.findFirst.mockResolvedValue(null);
    prisma.atributo.create.mockResolvedValue({
      idAtributo: 2,
      nombre: 'Peso',
      tipo: TipoAtributo.NUMERO,
      unidad: 'kg',
      tipoVisualizacion: TipoVisualizacionAtributo.text,
      estado: EstadoGenerico.Activo,
    });
    const service = makeService(prisma);

    await service.crear({ nombre: 'Peso', tipo: TipoAtributo.NUMERO, unidad: ' kg ' });

    expect(prisma.atributo.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ unidad: 'kg' }) }),
    );
  });

  it('clears the unit when the type stops being NUMERO', async () => {
    const prisma = makePrisma();
    prisma.atributo.findUnique.mockResolvedValue({
      idAtributo: 3,
      nombre: 'Peso',
      tipo: TipoAtributo.NUMERO,
      unidad: 'kg',
    });
    prisma.valorAtributo.count.mockResolvedValue(0);
    prisma.atributo.update.mockResolvedValue({
      idAtributo: 3,
      nombre: 'Peso',
      tipo: TipoAtributo.TEXTO,
      unidad: null,
      tipoVisualizacion: TipoVisualizacionAtributo.text,
      estado: EstadoGenerico.Activo,
    });
    const service = makeService(prisma);

    await service.actualizar(3, { tipo: TipoAtributo.TEXTO });

    expect(prisma.atributo.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: { tipo: TipoAtributo.TEXTO, unidad: null } }),
    );
  });

  it('rejects a type change when the attribute already has values', async () => {
    const prisma = makePrisma();
    prisma.atributo.findUnique.mockResolvedValue({
      idAtributo: 4,
      nombre: 'Color',
      tipo: TipoAtributo.TEXTO,
      unidad: null,
    });
    prisma.valorAtributo.count.mockResolvedValue(2);
    const service = makeService(prisma);

    await expect(service.actualizar(4, { tipo: TipoAtributo.NUMERO })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.atributo.update).not.toHaveBeenCalled();
  });

  it('rejects switching to color when a stored visual value is not hexadecimal', async () => {
    const prisma = makePrisma();
    prisma.atributo.findUnique.mockResolvedValue({
      idAtributo: 5,
      nombre: 'Acabado',
      tipo: TipoAtributo.TEXTO,
      unidad: null,
    });
    prisma.valorAtributo.findMany.mockResolvedValue([{ visualValue: 'rojo' }]);
    const service = makeService(prisma);

    await expect(
      service.actualizar(5, { tipoVisualizacion: TipoVisualizacionAtributo.color }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.atributo.update).not.toHaveBeenCalled();
  });

  it('creates a value with a valid hexadecimal visual value', async () => {
    const prisma = makePrisma();
    prisma.atributo.findUnique.mockResolvedValue({
      idAtributo: 6,
      tipoVisualizacion: TipoVisualizacionAtributo.color,
    });
    prisma.valorAtributo.findFirst.mockResolvedValue(null);
    prisma.valorAtributo.create.mockResolvedValue({
      idValor: 10,
      idAtributo: 6,
      valor: 'Rojo',
      visualValue: '#FF0000',
      estado: EstadoGenerico.Activo,
    });
    const service = makeService(prisma);

    await service.crearValor(6, { valor: 'Rojo', visualValue: '#FF0000' });

    expect(prisma.valorAtributo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { idAtributo: 6, valor: 'Rojo', visualValue: '#FF0000' },
      }),
    );
  });

  it('rejects an invalid hexadecimal visual value for color', async () => {
    const prisma = makePrisma();
    prisma.atributo.findUnique.mockResolvedValue({
      idAtributo: 7,
      tipoVisualizacion: TipoVisualizacionAtributo.color,
    });
    const service = makeService(prisma);

    await expect(
      service.crearValor(7, { valor: 'Rojo', visualValue: 'red' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.valorAtributo.create).not.toHaveBeenCalled();
  });

  it('allows a color attribute value without visualValue when the value is unset', async () => {
    const prisma = makePrisma();
    prisma.atributo.findUnique.mockResolvedValue({
      idAtributo: 7,
      tipoVisualizacion: TipoVisualizacionAtributo.color,
    });
    prisma.valorAtributo.findFirst.mockResolvedValue(null);
    prisma.valorAtributo.create.mockResolvedValue({
      idValor: 14,
      idAtributo: 7,
      valor: 'Rojo',
      visualValue: null,
      estado: EstadoGenerico.Activo,
    });
    const service = makeService(prisma);

    await expect(service.crearValor(7, { valor: 'Rojo' })).resolves.toMatchObject({
      idValor: 14,
      visualValue: null,
    });
    expect(prisma.valorAtributo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ visualValue: null }),
      }),
    );
  });

  it('rejects a value that belongs to another attribute', async () => {
    const prisma = makePrisma();
    prisma.atributo.findUnique.mockResolvedValue({
      idAtributo: 8,
      tipoVisualizacion: TipoVisualizacionAtributo.text,
    });
    prisma.valorAtributo.findUnique.mockResolvedValue({
      idValor: 11,
      idAtributo: 9,
      valor: 'Rojo',
      visualValue: null,
    });
    const service = makeService(prisma);

    await expect(service.actualizarValor(8, 11, { valor: 'Azul' })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.valorAtributo.update).not.toHaveBeenCalled();
  });

  it('rejects a duplicate value regardless of casing', async () => {
    const prisma = makePrisma();
    prisma.atributo.findUnique.mockResolvedValue({
      idAtributo: 10,
      tipoVisualizacion: TipoVisualizacionAtributo.text,
    });
    prisma.valorAtributo.findFirst.mockResolvedValue({ idValor: 12 });
    const service = makeService(prisma);

    await expect(service.crearValor(10, { valor: 'rojo' })).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.valorAtributo.create).not.toHaveBeenCalled();
  });

  it('rejects an empty value update body', async () => {
    const prisma = makePrisma();
    const service = makeService(prisma);

    await expect(service.actualizarValor(1, 2, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('maps P2002 on value creation to 409', async () => {
    const prisma = makePrisma();
    prisma.atributo.findUnique.mockResolvedValue({
      idAtributo: 11,
      tipoVisualizacion: TipoVisualizacionAtributo.text,
    });
    prisma.valorAtributo.findFirst.mockResolvedValue(null);
    prisma.valorAtributo.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
    );
    const service = makeService(prisma);

    await expect(service.crearValor(11, { valor: 'Rojo' })).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('lists values after verifying the attribute exists', async () => {
    const prisma = makePrisma();
    prisma.atributo.findUnique.mockResolvedValue({ idAtributo: 12 });
    prisma.$transaction.mockImplementation((ops: Promise<unknown>[]) => Promise.all(ops));
    prisma.valorAtributo.count.mockResolvedValue(3);
    prisma.valorAtributo.findMany.mockResolvedValue([]);
    const service = makeService(prisma);

    const resultado = await service.listarValores(12, { page: 1, limit: 2 });

    expect(prisma.valorAtributo.count).toHaveBeenCalledWith({ where: { idAtributo: 12 } });
    expect(resultado.meta).toEqual({ page: 1, limit: 2, total: 3 });
  });

  it('returns 404 when listing values of a missing attribute', async () => {
    const prisma = makePrisma();
    prisma.atributo.findUnique.mockResolvedValue(null);
    const service = makeService(prisma);

    await expect(service.listarValores(999, { page: 1, limit: 20 })).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});
