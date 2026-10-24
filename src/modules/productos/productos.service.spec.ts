import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EstadoGenerico, EstadoProducto } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { ProductosService } from './productos.service.js';

function makePrisma() {
  const tx = {
    producto: {
      create: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
    $queryRaw: jest.fn(),
  };

  return {
    producto: {
      count: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    categoria: {
      findUnique: jest.fn(),
    },
    atributo: {
      findUnique: jest.fn(),
    },
    $transaction: jest.fn((cb: (client: typeof tx) => Promise<unknown>) => cb(tx)),
    tx,
  };
}

function makeService(prisma: ReturnType<typeof makePrisma>) {
  return new ProductosService(prisma as unknown as PrismaService);
}

describe('ProductosService', () => {
  it('lists admin products with pagination and filters', async () => {
    const prisma = makePrisma();
    prisma.producto.count.mockResolvedValue(1);
    prisma.producto.findMany.mockResolvedValue([
      {
        idProducto: 1,
        idCategoria: 2,
        idAtributoPrincipal: null,
        idListaPrincipal: 10,
        nombre: 'Globo Azul',
        slug: 'globo-azul',
        descripcionCorta: null,
        descripcion: null,
        destacado: false,
        rating: null,
        metaTitulo: null,
        metaDescripcion: null,
        estado: EstadoProducto.Borrador,
        motivoDesactivacion: null,
        idUsuarioDesactivo: null,
        fechaDesactivacion: null,
        fechaRegistro: new Date(),
        fechaActualizacion: new Date(),
        fechaPublicacion: null,
        categoria: { idCategoria: 2, nombre: 'Látex', slug: 'latex' },
        atributoPrincipal: null,
      },
    ]);

    const service = makeService(prisma);
    const result = await service.listarAdmin({ page: 1, limit: 10, busqueda: 'azul' });

    expect(prisma.producto.count).toHaveBeenCalled();
    expect(prisma.producto.findMany).toHaveBeenCalled();
    expect(result.data).toHaveLength(1);
    expect(result.data[0].slug).toBe('globo-azul');
    expect(result.meta).toEqual({ page: 1, limit: 10, total: 1 });
  });

  it('throws NotFoundException if product does not exist in obtenerAdminPorId', async () => {
    const prisma = makePrisma();
    prisma.producto.findUnique.mockResolvedValue(null);

    const service = makeService(prisma);
    await expect(service.obtenerAdminPorId(999)).rejects.toThrow(NotFoundException);
  });

  it('rejects creating a product in a non-leaf category with ConflictException', async () => {
    const prisma = makePrisma();
    prisma.categoria.findUnique.mockResolvedValue({
      idCategoria: 1,
      subcategorias: [{ idCategoria: 2 }],
    });

    const service = makeService(prisma);
    await expect(
      service.crear({ idCategoria: 1, nombre: 'Globo Prueba' }),
    ).rejects.toThrow(ConflictException);
  });

  it('rejects creating a product with an inactive or non-existent principal attribute', async () => {
    const prisma = makePrisma();
    prisma.categoria.findUnique.mockResolvedValue({
      idCategoria: 2,
      subcategorias: [],
    });
    prisma.atributo.findUnique.mockResolvedValue({
      idAtributo: 5,
      estado: EstadoGenerico.Inactivo,
    });

    const service = makeService(prisma);
    await expect(
      service.crear({ idCategoria: 2, idAtributoPrincipal: 5, nombre: 'Globo Prueba' }),
    ).rejects.toThrow(BadRequestException);

    prisma.atributo.findUnique.mockResolvedValue(null);
    await expect(
      service.crear({ idCategoria: 2, idAtributoPrincipal: 999, nombre: 'Globo Prueba 2' }),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects changing category of an inactive product with ConflictException', async () => {
    const prisma = makePrisma();
    prisma.producto.findUnique.mockResolvedValue({
      idProducto: 10,
      idCategoria: 2,
      nombre: 'Globo Inactivo',
      estado: EstadoProducto.Inactivo,
    });

    const service = makeService(prisma);
    await expect(service.actualizar(10, { idCategoria: 3 })).rejects.toThrow(ConflictException);
  });

  it('creates product in Borrador and re-reads row in transaction', async () => {
    const prisma = makePrisma();
    prisma.categoria.findUnique.mockResolvedValue({
      idCategoria: 2,
      subcategorias: [],
    });
    prisma.tx.producto.create.mockResolvedValue({ idProducto: 100 });
    prisma.tx.producto.findUniqueOrThrow.mockResolvedValue({
      idProducto: 100,
      idCategoria: 2,
      idAtributoPrincipal: null,
      idListaPrincipal: 50,
      nombre: 'Globo Test',
      slug: 'globo-test',
      descripcionCorta: null,
      descripcion: null,
      destacado: false,
      rating: null,
      metaTitulo: null,
      metaDescripcion: null,
      estado: EstadoProducto.Borrador,
      motivoDesactivacion: null,
      idUsuarioDesactivo: null,
      fechaDesactivacion: null,
      fechaRegistro: new Date(),
      fechaActualizacion: new Date(),
      fechaPublicacion: null,
      categoria: { idCategoria: 2, nombre: 'Látex', slug: 'latex' },
      atributoPrincipal: null,
    });

    const service = makeService(prisma);
    const resultado = await service.crear({ idCategoria: 2, nombre: 'Globo Test' });

    expect(prisma.$transaction).toHaveBeenCalled();
    expect(prisma.tx.producto.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          estado: EstadoProducto.Borrador,
          slug: 'globo-test',
        }),
      }),
    );
    expect(resultado.idListaPrincipal).toBe(50);
    expect(resultado.estado).toBe(EstadoProducto.Borrador);
  });

  it('rejects invalid names that cannot produce a slug', async () => {
    const prisma = makePrisma();
    const service = makeService(prisma);

    await expect(service.crear({ idCategoria: 2, nombre: '---' })).rejects.toThrow(
      BadRequestException,
    );
  });
});
