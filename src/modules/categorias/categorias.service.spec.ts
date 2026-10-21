import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EstadoGenerico } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { CategoriasService, construirArbol } from './categorias.service.js';

type Row = {
  idCategoria: number;
  idCategoriaPadre: number | null;
  nombre: string;
  slug: string;
  descripcion: string | null;
  imagenUrl: string | null;
  orden: number;
  estado: EstadoGenerico;
};

function fila(overrides: Partial<Row> = {}): Row {
  return {
    idCategoria: 1,
    idCategoriaPadre: null,
    nombre: 'Globos',
    slug: 'globos',
    descripcion: null,
    imagenUrl: null,
    orden: 0,
    estado: EstadoGenerico.Activo,
    ...overrides,
  };
}

function makePrisma() {
  return {
    categoria: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  };
}

function makeService(prisma: ReturnType<typeof makePrisma>) {
  return new CategoriasService(prisma as unknown as PrismaService);
}

describe('construirArbol', () => {
  it('nests children and sorts by orden then nombre', () => {
    const arbol = construirArbol([
      fila({ idCategoria: 1, nombre: 'Raíz B', slug: 'raiz-b', orden: 2 }),
      fila({ idCategoria: 2, nombre: 'Raíz A', slug: 'raiz-a', orden: 1 }),
      fila({ idCategoria: 3, idCategoriaPadre: 1, nombre: 'Hijo B', slug: 'hijo-b', orden: 2 }),
      fila({ idCategoria: 4, idCategoriaPadre: 1, nombre: 'Hijo A', slug: 'hijo-a', orden: 1 }),
      fila({ idCategoria: 5, idCategoriaPadre: 3, nombre: 'Nieto', slug: 'nieto' }),
    ]);

    expect(arbol.map((nodo) => nodo.nombre)).toEqual(['Raíz A', 'Raíz B']);
    expect(arbol[1].subcategorias.map((nodo) => nodo.nombre)).toEqual(['Hijo A', 'Hijo B']);
    expect(arbol[1].subcategorias[1].subcategorias[0].nombre).toBe('Nieto');
  });

  it('treats a node whose parent is outside the result set as a root', () => {
    const arbol = construirArbol([
      fila({ idCategoria: 2, idCategoriaPadre: 99, nombre: 'Huérfana', slug: 'huerfana' }),
    ]);
    expect(arbol).toHaveLength(1);
    expect(arbol[0].nombre).toBe('Huérfana');
  });
});

describe('CategoriasService', () => {
  it('creates a category with a generated slug and trimmed name', async () => {
    const prisma = makePrisma();
    prisma.categoria.findFirst.mockResolvedValue(null);
    prisma.categoria.create.mockResolvedValue(
      fila({ nombre: 'Globos Metalizados', slug: 'globos-metalizados' }),
    );
    const service = makeService(prisma);

    const resultado = await service.crear({ nombre: '  Globos Metalizados  ' });

    expect(prisma.categoria.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          nombre: 'Globos Metalizados',
          slug: 'globos-metalizados',
          idCategoriaPadre: null,
        }),
      }),
    );
    expect(resultado.slug).toBe('globos-metalizados');
  });

  it('rejects a case-insensitive duplicate name under the same parent', async () => {
    const prisma = makePrisma();
    prisma.categoria.findFirst.mockResolvedValueOnce({ idCategoria: 2 });
    const service = makeService(prisma);

    await expect(service.crear({ nombre: 'globos' })).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.categoria.create).not.toHaveBeenCalled();
  });

  it('rejects a slug collision with 409', async () => {
    const prisma = makePrisma();
    prisma.categoria.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ idCategoria: 2 });
    const service = makeService(prisma);

    await expect(service.crear({ nombre: 'Globos' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns 404 when the parent does not exist', async () => {
    const prisma = makePrisma();
    prisma.categoria.findUnique.mockResolvedValue(null);
    const service = makeService(prisma);

    await expect(service.crear({ nombre: 'Globos', idCategoriaPadre: 9 })).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects moving a category under one of its descendants', async () => {
    const prisma = makePrisma();
    prisma.categoria.findUnique
      .mockResolvedValueOnce({ idCategoria: 1, idCategoriaPadre: null, nombre: 'A' })
      .mockResolvedValueOnce({ idCategoria: 2 });
    prisma.$queryRaw.mockResolvedValue([{ id_categoria: 1 }]);
    const service = makeService(prisma);

    await expect(service.actualizar(1, { idCategoriaPadre: 2 })).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('deactivates descendants and reports how many were active', async () => {
    const prisma = makePrisma();
    prisma.categoria.findUnique.mockResolvedValue({
      idCategoria: 1,
      estado: EstadoGenerico.Activo,
    });
    prisma.$transaction.mockImplementation(async (cb: (tx: typeof prisma) => unknown) =>
      cb(prisma),
    );
    prisma.$queryRaw.mockResolvedValue([{ total: 3 }]);
    prisma.categoria.update.mockResolvedValue(fila({ estado: EstadoGenerico.Inactivo }));
    prisma.categoria.findMany.mockResolvedValue([fila({ estado: EstadoGenerico.Inactivo })]);
    const service = makeService(prisma);

    const resultado = await service.cambiarEstado(1, EstadoGenerico.Inactivo);

    expect(resultado.hijosInactivados).toBe(3);
    expect(prisma.categoria.update).toHaveBeenCalledWith({
      where: { idCategoria: 1 },
      data: { estado: EstadoGenerico.Inactivo },
    });
  });

  it('maps the inactive-parent trigger to 409 on reactivation', async () => {
    const prisma = makePrisma();
    prisma.categoria.findUnique.mockResolvedValue({
      idCategoria: 1,
      estado: EstadoGenerico.Inactivo,
    });
    prisma.categoria.update.mockRejectedValue(
      new Error('No se puede activar una categoría bajo una categoría inactiva.'),
    );
    const service = makeService(prisma);

    await expect(service.cambiarEstado(1, EstadoGenerico.Activo)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('maps unique violations to 409', async () => {
    const prisma = makePrisma();
    prisma.categoria.findFirst.mockResolvedValue(null);
    prisma.categoria.create.mockRejectedValue(
      Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }),
    );
    const service = makeService(prisma);

    await expect(service.crear({ nombre: 'Globos' })).rejects.toBeInstanceOf(ConflictException);
  });
});
