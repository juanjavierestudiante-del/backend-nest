import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { EstadoGenerico, EstadoProducto, Prisma, TipoAtributo } from '@prisma/client';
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
    presentacion: {
      create: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    precioPresentacion: {
      create: jest.fn(),
      findUnique: jest.fn(),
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
    presentacion: {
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
    await expect(service.crear({ idCategoria: 1, nombre: 'Globo Prueba' })).rejects.toThrow(
      ConflictException,
    );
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

  describe('presentations', () => {
    function filaPresentacion(overrides: Record<string, unknown> = {}) {
      return {
        idPresentacion: 5,
        idProducto: 10,
        nombre: 'Bolsa x 100',
        unidadesReferencia: 100,
        salto: 10,
        minimo: 20,
        principal: true,
        orden: 0,
        estado: EstadoGenerico.Activo,
        fechaCreacion: new Date(),
        fechaActualizacion: new Date(),
        precios: [
          {
            idPrecio: 7,
            precioUnitario: new Prisma.Decimal('12.5000'),
            estado: EstadoGenerico.Activo,
          },
        ],
        ...overrides,
      };
    }

    function bloquear(
      prisma: ReturnType<typeof makePrisma>,
      estado: EstadoProducto = EstadoProducto.Borrador,
    ) {
      prisma.tx.$queryRaw.mockResolvedValue([
        { id_producto: 10, id_atributo_principal: null, id_lista_principal: 50, estado },
      ]);
    }

    it('creates a presentation and its principal price in one transaction', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.presentacion.create.mockResolvedValue({ idPresentacion: 5 });
      prisma.tx.precioPresentacion.create.mockResolvedValue({ idPrecio: 7 });
      prisma.tx.presentacion.findFirst.mockResolvedValue(filaPresentacion());

      const service = makeService(prisma);
      const resultado = await service.crearPresentacion(10, {
        nombre: '  Bolsa x 100  ',
        unidadesReferencia: 100,
        salto: 10,
        minimo: 20,
        precioPrincipal: '12.5000',
      });

      expect(prisma.tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.tx.presentacion.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            idProducto: 10,
            nombre: 'Bolsa x 100',
            estado: EstadoGenerico.Activo,
          }),
        }),
      );
      expect(prisma.tx.precioPresentacion.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            idListaPrecio: 50,
            idPresentacion: 5,
            estado: EstadoGenerico.Activo,
          }),
        }),
      );
      expect(resultado.precioPrincipal).toBe('12.5');
      expect(resultado.estadoPrecioPrincipal).toBe(EstadoGenerico.Activo);
    });

    it('rejects minimo not being a multiple of salto before touching the database', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      await expect(
        service.crearPresentacion(10, {
          nombre: 'Bolsa',
          unidadesReferencia: 100,
          salto: 6,
          minimo: 10,
          precioPrincipal: '1.0000',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a zero principal price before touching the database', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      await expect(
        service.crearPresentacion(10, {
          nombre: 'Bolsa',
          unidadesReferencia: 100,
          salto: 10,
          minimo: 20,
          precioPrincipal: '0.0000',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects editing presentations of an inactive product with 409', async () => {
      const prisma = makePrisma();
      bloquear(prisma, EstadoProducto.Inactivo);

      const service = makeService(prisma);
      await expect(
        service.crearPresentacion(10, {
          nombre: 'Bolsa',
          unidadesReferencia: 100,
          salto: 10,
          minimo: 20,
          precioPrincipal: '1.0000',
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.tx.presentacion.create).not.toHaveBeenCalled();
    });

    it('rejects a second active principal presentation with 409', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.presentacion.findFirst.mockResolvedValueOnce({ idPresentacion: 99 });

      const service = makeService(prisma);
      await expect(
        service.crearPresentacion(10, {
          nombre: 'Bolsa',
          unidadesReferencia: 100,
          salto: 10,
          minimo: 20,
          principal: true,
          precioPrincipal: '1.0000',
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.tx.presentacion.create).not.toHaveBeenCalled();
    });

    it('updates presentation data and its principal price in one transaction', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.presentacion.findFirst
        .mockResolvedValueOnce({
          idPresentacion: 5,
          unidadesReferencia: 100,
          salto: 10,
          minimo: 20,
          principal: true,
          estado: EstadoGenerico.Activo,
        })
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(
          filaPresentacion({
            nombre: 'Caja x 200',
            salto: 5,
            minimo: 15,
            precios: [
              {
                idPrecio: 7,
                precioUnitario: new Prisma.Decimal('9.9900'),
                estado: EstadoGenerico.Activo,
              },
            ],
          }),
        );
      prisma.tx.presentacion.update.mockResolvedValue({ idPresentacion: 5 });
      prisma.tx.precioPresentacion.findUnique.mockResolvedValue({ idPrecio: 7 });
      prisma.tx.precioPresentacion.update.mockResolvedValue({ idPrecio: 7 });

      const service = makeService(prisma);
      const resultado = await service.actualizarPresentacion(10, 5, {
        nombre: 'Caja x 200',
        salto: 5,
        minimo: 15,
        precioPrincipal: '9.9900',
      });

      expect(prisma.tx.presentacion.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            nombre: 'Caja x 200',
            salto: 5,
            minimo: 15,
          }),
        }),
      );
      expect(prisma.tx.precioPresentacion.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ estado: EstadoGenerico.Activo }),
        }),
      );
      expect(resultado.precioPrincipal).toBe('9.99');
    });

    it('deactivates a presentation and leaves the price cascade to the database', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.presentacion.findFirst
        .mockResolvedValueOnce({
          idPresentacion: 5,
          principal: false,
          estado: EstadoGenerico.Activo,
        })
        .mockResolvedValueOnce(
          filaPresentacion({
            principal: false,
            estado: EstadoGenerico.Inactivo,
            precios: [
              {
                idPrecio: 7,
                precioUnitario: new Prisma.Decimal('12.5000'),
                estado: EstadoGenerico.Inactivo,
              },
            ],
          }),
        );
      prisma.tx.presentacion.update.mockResolvedValue({ idPresentacion: 5 });

      const service = makeService(prisma);
      const resultado = await service.cambiarEstadoPresentacion(10, 5, {
        estado: EstadoGenerico.Inactivo,
      });

      expect(prisma.tx.presentacion.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { estado: EstadoGenerico.Inactivo } }),
      );
      expect(prisma.tx.precioPresentacion.update).not.toHaveBeenCalled();
      expect(resultado.estado).toBe(EstadoGenerico.Inactivo);
      expect(resultado.estadoPrecioPrincipal).toBe(EstadoGenerico.Inactivo);
    });

    it('reactivates the existing principal price together with the presentation', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.presentacion.findFirst
        .mockResolvedValueOnce({
          idPresentacion: 5,
          principal: false,
          estado: EstadoGenerico.Inactivo,
        })
        .mockResolvedValueOnce(filaPresentacion());
      prisma.tx.presentacion.update.mockResolvedValue({ idPresentacion: 5 });
      prisma.tx.precioPresentacion.findUnique.mockResolvedValue({
        idPrecio: 7,
        estado: EstadoGenerico.Inactivo,
      });
      prisma.tx.precioPresentacion.update.mockResolvedValue({ idPrecio: 7 });

      const service = makeService(prisma);
      await service.cambiarEstadoPresentacion(10, 5, { estado: EstadoGenerico.Activo });

      expect(prisma.tx.presentacion.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { estado: EstadoGenerico.Activo } }),
      );
      expect(prisma.tx.precioPresentacion.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { estado: EstadoGenerico.Activo } }),
      );
    });

    it('requires precioPrincipal when reactivating a presentation without price', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.presentacion.findFirst.mockResolvedValueOnce({
        idPresentacion: 5,
        principal: false,
        estado: EstadoGenerico.Inactivo,
      });
      prisma.tx.presentacion.update.mockResolvedValue({ idPresentacion: 5 });
      prisma.tx.precioPresentacion.findUnique.mockResolvedValue(null);

      const service = makeService(prisma);
      await expect(
        service.cambiarEstadoPresentacion(10, 5, { estado: EstadoGenerico.Activo }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.tx.precioPresentacion.create).not.toHaveBeenCalled();
    });

    it('creates the missing principal price when reactivating with precioPrincipal', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.presentacion.findFirst
        .mockResolvedValueOnce({
          idPresentacion: 5,
          principal: false,
          estado: EstadoGenerico.Inactivo,
        })
        .mockResolvedValueOnce(filaPresentacion());
      prisma.tx.presentacion.update.mockResolvedValue({ idPresentacion: 5 });
      prisma.tx.precioPresentacion.findUnique.mockResolvedValue(null);
      prisma.tx.precioPresentacion.create.mockResolvedValue({ idPrecio: 8 });

      const service = makeService(prisma);
      await service.cambiarEstadoPresentacion(10, 5, {
        estado: EstadoGenerico.Activo,
        precioPrincipal: '5.0000',
      });

      expect(prisma.tx.precioPresentacion.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            idListaPrecio: 50,
            idPresentacion: 5,
            estado: EstadoGenerico.Activo,
          }),
        }),
      );
    });

    it('rejects precioPrincipal when deactivating a presentation', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      await expect(
        service.cambiarEstadoPresentacion(10, 5, {
          estado: EstadoGenerico.Inactivo,
          precioPrincipal: '1.0000',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('lists presentations with their principal-list price', async () => {
      const prisma = makePrisma();
      prisma.producto.findUnique.mockResolvedValue({ idProducto: 10, idListaPrincipal: 50 });
      prisma.presentacion.findMany.mockResolvedValue([
        filaPresentacion(),
        filaPresentacion({ idPresentacion: 6, principal: false, orden: 1 }),
      ]);

      const service = makeService(prisma);
      const resultado = await service.listarPresentaciones(10);

      expect(resultado).toHaveLength(2);
      expect(resultado[0].precioPrincipal).toBe('12.5');
      expect(resultado[1].principal).toBe(false);
      expect(prisma.presentacion.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          select: expect.objectContaining({
            precios: expect.objectContaining({ where: { idListaPrecio: 50 } }),
          }),
        }),
      );
    });

    it('returns 404 when the product does not exist and 409 without a principal list', async () => {
      const prisma = makePrisma();
      prisma.producto.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
        idProducto: 10,
        idListaPrincipal: null,
      });

      const service = makeService(prisma);
      await expect(service.listarPresentaciones(999)).rejects.toThrow(NotFoundException);
      await expect(service.listarPresentaciones(10)).rejects.toThrow(ConflictException);
    });
  });
});
