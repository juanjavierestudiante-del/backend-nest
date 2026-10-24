import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EstadoGenerico, EstadoProducto, TipoAtributo } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { ProductosService } from './productos.service.js';

function makePrisma() {
  const tx = {
    producto: {
      create: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      update: jest.fn(),
    },
    productoAtributo: {
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
    },
    atributo: {
      findUnique: jest.fn(),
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
    productoAtributo: {
      findMany: jest.fn(),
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

  describe('secondary attributes', () => {
    const filaAtributo = {
      idProducto: 10,
      idAtributo: 2,
      valorTexto: 'Rojo',
      valorNumero: null,
      valorBooleano: null,
      orden: 1,
      estado: EstadoGenerico.Activo,
      atributo: {
        idAtributo: 2,
        nombre: 'Material',
        tipo: TipoAtributo.TEXTO,
        unidad: null,
        tipoVisualizacion: 'text' as const,
      },
    };

    function bloquear(
      prisma: ReturnType<typeof makePrisma>,
      estado: EstadoProducto = EstadoProducto.Borrador,
    ) {
      prisma.tx.$queryRaw.mockResolvedValue([
        { id_producto: 10, id_atributo_principal: 1, estado },
      ]);
    }

    it('locks the product first and creates a typed TEXTO value', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.atributo.findUnique.mockResolvedValue({
        idAtributo: 2,
        tipo: TipoAtributo.TEXTO,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.productoAtributo.findUnique.mockResolvedValue(null);
      prisma.tx.productoAtributo.create.mockResolvedValue(filaAtributo);

      const service = makeService(prisma);
      const resultado = await service.crearAtributo(10, { idAtributo: 2, valorTexto: 'Rojo' });

      expect(prisma.tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.tx.productoAtributo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            idProducto: 10,
            idAtributo: 2,
            valorTexto: 'Rojo',
            valorNumero: null,
            valorBooleano: null,
          }),
        }),
      );
      expect(resultado.valorTexto).toBe('Rojo');
      expect(resultado.valorNumero).toBeNull();
    });

    it('rejects a value that does not match the attribute type before hitting the CHECK', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.atributo.findUnique.mockResolvedValue({
        idAtributo: 2,
        tipo: TipoAtributo.TEXTO,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.productoAtributo.findUnique.mockResolvedValue(null);

      const service = makeService(prisma);
      await expect(
        service.crearAtributo(10, { idAtributo: 2, valorNumero: '12.5' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.tx.productoAtributo.create).not.toHaveBeenCalled();
    });

    it('rejects the principal attribute as a secondary one with 409', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.atributo.findUnique.mockResolvedValue({
        idAtributo: 1,
        tipo: TipoAtributo.TEXTO,
        estado: EstadoGenerico.Activo,
      });

      const service = makeService(prisma);
      await expect(
        service.crearAtributo(10, { idAtributo: 1, valorTexto: 'Rojo' }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects editing attributes of an inactive product with 409', async () => {
      const prisma = makePrisma();
      bloquear(prisma, EstadoProducto.Inactivo);

      const service = makeService(prisma);
      await expect(
        service.crearAtributo(10, { idAtributo: 2, valorTexto: 'Rojo' }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects a duplicate (product, attribute) pair with 409', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.atributo.findUnique.mockResolvedValue({
        idAtributo: 2,
        tipo: TipoAtributo.TEXTO,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.productoAtributo.findUnique.mockResolvedValue({ idProducto: 10 });

      const service = makeService(prisma);
      await expect(
        service.crearAtributo(10, { idAtributo: 2, valorTexto: 'Rojo' }),
      ).rejects.toThrow(ConflictException);
    });

    it('updates only the order when no value field is sent', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.productoAtributo.findUnique.mockResolvedValue({
        idProducto: 10,
        atributo: { tipo: TipoAtributo.TEXTO, estado: EstadoGenerico.Activo },
      });
      prisma.tx.productoAtributo.update.mockResolvedValue({ ...filaAtributo, orden: 3 });

      const service = makeService(prisma);
      const resultado = await service.actualizarAtributo(10, 2, { orden: 3 });

      expect(prisma.tx.productoAtributo.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { orden: 3 } }),
      );
      expect(resultado.orden).toBe(3);
    });

    it('changes the state of an existing product attribute', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.productoAtributo.findUnique.mockResolvedValue({ idProducto: 10 });
      prisma.tx.productoAtributo.update.mockResolvedValue({
        ...filaAtributo,
        estado: EstadoGenerico.Inactivo,
      });

      const service = makeService(prisma);
      const resultado = await service.cambiarEstadoAtributo(10, 2, EstadoGenerico.Inactivo);

      expect(prisma.tx.productoAtributo.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { estado: EstadoGenerico.Inactivo } }),
      );
      expect(resultado.estado).toBe(EstadoGenerico.Inactivo);
    });

    it('returns 404 when the product does not exist', async () => {
      const prisma = makePrisma();
      prisma.tx.$queryRaw.mockResolvedValue([]);

      const service = makeService(prisma);
      await expect(service.listarAtributos(999)).rejects.toThrow(NotFoundException);
      await expect(
        service.crearAtributo(999, { idAtributo: 2, valorTexto: 'Rojo' }),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
