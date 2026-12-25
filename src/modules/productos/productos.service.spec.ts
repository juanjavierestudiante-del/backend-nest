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
      count: jest.fn(),
    },
    precioPresentacion: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    listaPrecio: {
      create: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    productoVariante: {
      create: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    valorAtributo: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    marca: {
      findUnique: jest.fn(),
    },
    categoria: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
    },
    atributo: {
      findUnique: jest.fn(),
      findFirst: jest.fn(),
      create: jest.fn(),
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
    productoVariante: {
      findMany: jest.fn(),
    },
    presentacion: {
      findMany: jest.fn(),
    },
    listaPrecio: {
      findMany: jest.fn(),
      findFirst: jest.fn(),
    },
    precioPresentacion: {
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

  it('hides inactive and discontinued products when mostrarDesactivados is false', async () => {
    const prisma = makePrisma();
    prisma.producto.count.mockResolvedValue(0);
    prisma.producto.findMany.mockResolvedValue([]);
    const service = makeService(prisma);

    await service.listarAdmin({ page: 1, limit: 10, mostrarDesactivados: false });

    expect(prisma.producto.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { estado: { notIn: [EstadoProducto.Inactivo, EstadoProducto.Descontinuado] } },
      }),
    );
  });

  it('keeps the explicit estado filter over mostrarDesactivados', async () => {
    const prisma = makePrisma();
    prisma.producto.count.mockResolvedValue(0);
    prisma.producto.findMany.mockResolvedValue([]);
    const service = makeService(prisma);

    await service.listarAdmin({
      page: 1,
      limit: 10,
      estado: EstadoProducto.Inactivo,
      mostrarDesactivados: false,
    });

    expect(prisma.producto.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { estado: EstadoProducto.Inactivo } }),
    );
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
            precioComercial: new Prisma.Decimal('12.5000'),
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

    it('saves the commercial price and derives the reference unit price for a PACK', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.presentacion.create.mockResolvedValue({ idPresentacion: 5 });
      prisma.tx.precioPresentacion.create.mockResolvedValue({ idPrecio: 7 });
      prisma.tx.presentacion.findFirst.mockResolvedValue(
        filaPresentacion({
          nombre: 'docena',
          unidadesReferencia: 12,
          salto: 12,
          minimo: 12,
          precios: [
            {
              idPrecio: 7,
              precioComercial: new Prisma.Decimal('8.0000'),
              precioUnitario: new Prisma.Decimal('0.6667'),
              estado: EstadoGenerico.Activo,
            },
          ],
        }),
      );

      const service = makeService(prisma);
      const resultado = await service.crearPresentacion(10, {
        nombre: 'docena',
        unidadesReferencia: 12,
        salto: 12,
        minimo: 12,
        precioComercial: '8',
      });

      expect(prisma.tx.precioPresentacion.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            precioComercial: new Prisma.Decimal('8'),
            precioUnitario: new Prisma.Decimal('0.6667'),
          }),
        }),
      );
      expect(resultado.precioPrincipal).toBe('0.6667');
      expect(resultado.precioComercialPrincipal).toBe('8');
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
                precioComercial: new Prisma.Decimal('9.9900'),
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
                precioComercial: new Prisma.Decimal('12.5000'),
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
        unidadesReferencia: 100,
        salto: 10,
        minimo: 20,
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
          unidadesReferencia: 100,
          salto: 10,
          minimo: 20,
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

  describe('price lists', () => {
    function filaLista(overrides: Record<string, unknown> = {}) {
      return {
        idListaPrecio: 50,
        idProducto: 10,
        nombre: 'Principal',
        orden: 0,
        estado: EstadoGenerico.Activo,
        fechaCreacion: new Date(),
        fechaActualizacion: new Date(),
        ...overrides,
      };
    }

    function filaPrecio(overrides: Record<string, unknown> = {}) {
      return {
        idPrecio: 7,
        idListaPrecio: 60,
        idPresentacion: 5,
        precioComercial: new Prisma.Decimal('0.1800'),
        precioUnitario: new Prisma.Decimal('0.1800'),
        estado: EstadoGenerico.Activo,
        presentacion: { nombre: 'Bolsa x 100' },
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

    it('lists lists and marks the principal one', async () => {
      const prisma = makePrisma();
      prisma.producto.findUnique.mockResolvedValue({ idProducto: 10, idListaPrincipal: 50 });
      prisma.listaPrecio.findMany.mockResolvedValue([
        filaLista(),
        filaLista({ idListaPrecio: 60, nombre: 'Colores', orden: 1 }),
      ]);

      const service = makeService(prisma);
      const resultado = await service.listarListasPrecio(10);

      expect(resultado).toHaveLength(2);
      expect(resultado[0].esPrincipal).toBe(true);
      expect(resultado[1].esPrincipal).toBe(false);
    });

    it('creates a secondary list after locking the product', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue(null);
      prisma.tx.listaPrecio.create.mockResolvedValue(
        filaLista({ idListaPrecio: 60, nombre: 'Colores', orden: 2 }),
      );

      const service = makeService(prisma);
      const resultado = await service.crearListaPrecio(10, { nombre: '  Colores ', orden: 2 });

      expect(prisma.tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.tx.listaPrecio.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            idProducto: 10,
            nombre: 'Colores',
            orden: 2,
            estado: EstadoGenerico.Activo,
          }),
        }),
      );
      expect(resultado.esPrincipal).toBe(false);
    });

    it('rejects a duplicate list name case-insensitively', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ idListaPrecio: 60 });

      const service = makeService(prisma);
      await expect(service.crearListaPrecio(10, { nombre: 'colores' })).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.tx.listaPrecio.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            nombre: { equals: 'colores', mode: 'insensitive' },
          }),
        }),
      );
      expect(prisma.tx.listaPrecio.create).not.toHaveBeenCalled();
    });

    it('rejects list mutations on an inactive product', async () => {
      const prisma = makePrisma();
      bloquear(prisma, EstadoProducto.Inactivo);

      const service = makeService(prisma);
      await expect(service.crearListaPrecio(10, { nombre: 'Colores' })).rejects.toThrow(
        ConflictException,
      );
      expect(prisma.tx.listaPrecio.create).not.toHaveBeenCalled();
    });

    it('updates the order of an existing list', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ idListaPrecio: 60 });
      prisma.tx.listaPrecio.update.mockResolvedValue(
        filaLista({ idListaPrecio: 60, nombre: 'Colores', orden: 3 }),
      );

      const service = makeService(prisma);
      const resultado = await service.actualizarListaPrecio(10, 60, { orden: 3 });

      expect(prisma.tx.listaPrecio.update).toHaveBeenCalledWith(
        expect.objectContaining({ data: { orden: 3 } }),
      );
      expect(resultado.orden).toBe(3);
    });

    it('rejects renaming a list to a name already used by another one', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst
        .mockResolvedValueOnce({ idListaPrecio: 60, nombre: 'Colores' })
        .mockResolvedValueOnce({ idListaPrecio: 50 });

      const service = makeService(prisma);
      await expect(
        service.actualizarListaPrecio(10, 60, { nombre: 'Principal' }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.tx.listaPrecio.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { idListaPrecio: 60, idProducto: 10 } }),
      );
      expect(prisma.tx.listaPrecio.update).not.toHaveBeenCalled();
    });

    it('rejects renaming the principal list even when the name is free', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({
        idListaPrecio: 50,
        nombre: 'Principal',
      });

      const service = makeService(prisma);
      await expect(
        service.actualizarListaPrecio(10, 50, { nombre: 'Precios base' }),
      ).rejects.toThrow(
        'La lista principal no se puede renombrar; solo se puede cambiar su orden.',
      );
      expect(prisma.tx.listaPrecio.update).not.toHaveBeenCalled();
    });

    it('allows reordering the principal list without renaming it', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({
        idListaPrecio: 50,
        nombre: 'Principal',
      });
      prisma.tx.listaPrecio.update.mockResolvedValue(filaLista({ orden: 9 }));

      const service = makeService(prisma);
      const resultado = await service.actualizarListaPrecio(10, 50, { orden: 9 });

      expect(prisma.tx.listaPrecio.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { idListaPrecio: 50 },
          data: { orden: 9 },
        }),
      );
      expect(resultado.esPrincipal).toBe(true);
      expect(resultado.orden).toBe(9);
    });

    it('PATCH of a secondary list only mutates that list, never the principal', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst
        .mockResolvedValueOnce({ idListaPrecio: 60, nombre: 'Colores' })
        .mockResolvedValueOnce(null);
      prisma.tx.listaPrecio.update.mockResolvedValue(
        filaLista({ idListaPrecio: 60, nombre: 'Colores destacados' }),
      );

      const service = makeService(prisma);
      const resultado = await service.actualizarListaPrecio(10, 60, {
        nombre: 'Colores destacados',
      });

      expect(prisma.tx.listaPrecio.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { idListaPrecio: 60, idProducto: 10 } }),
      );
      expect(prisma.tx.listaPrecio.update).toHaveBeenCalledTimes(1);
      expect(prisma.tx.listaPrecio.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { idListaPrecio: 60 },
          data: { nombre: 'Colores destacados' },
        }),
      );
      expect(resultado.esPrincipal).toBe(false);
    });

    it('rejects deactivating the principal list', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ idListaPrecio: 50 });

      const service = makeService(prisma);
      await expect(
        service.cambiarEstadoListaPrecio(10, 50, { estado: EstadoGenerico.Inactivo }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.tx.listaPrecio.update).not.toHaveBeenCalled();
    });

    it('only reactivates the principal list with the product in Borrador', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      bloquear(prisma, EstadoProducto.Activo);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ idListaPrecio: 50 });
      await expect(
        service.cambiarEstadoListaPrecio(10, 50, { estado: EstadoGenerico.Activo }),
      ).rejects.toThrow('solo se puede reactivar con el producto en Borrador');
      expect(prisma.tx.listaPrecio.update).not.toHaveBeenCalled();

      bloquear(prisma, EstadoProducto.Borrador);
      prisma.tx.listaPrecio.update.mockResolvedValue(filaLista({ estado: EstadoGenerico.Activo }));
      const resultado = await service.cambiarEstadoListaPrecio(10, 50, {
        estado: EstadoGenerico.Activo,
      });
      expect(resultado.estado).toBe(EstadoGenerico.Activo);
    });

    it('deactivates a secondary list and leaves the price cascade to the database', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ idListaPrecio: 60 });
      prisma.tx.listaPrecio.update.mockResolvedValue(
        filaLista({ idListaPrecio: 60, estado: EstadoGenerico.Inactivo }),
      );

      const service = makeService(prisma);
      const resultado = await service.cambiarEstadoListaPrecio(10, 60, {
        estado: EstadoGenerico.Inactivo,
      });

      expect(prisma.tx.precioPresentacion.update).not.toHaveBeenCalled();
      expect(resultado.estado).toBe(EstadoGenerico.Inactivo);
    });

    it('lists prices with string decimals and the presentation name', async () => {
      const prisma = makePrisma();
      prisma.producto.findUnique.mockResolvedValue({ idProducto: 10 });
      prisma.listaPrecio.findFirst.mockResolvedValue({ idListaPrecio: 60 });
      prisma.precioPresentacion.findMany.mockResolvedValue([filaPrecio()]);

      const service = makeService(prisma);
      const resultado = await service.listarPreciosPresentacion(10, 60);

      expect(resultado[0].precioUnitario).toBe('0.18');
      expect(resultado[0].presentacionNombre).toBe('Bolsa x 100');
    });

    it('creates a price for a list x presentation pair', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({
        idListaPrecio: 60,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.presentacion.findFirst.mockResolvedValue({
        idPresentacion: 5,
        estado: EstadoGenerico.Activo,
        unidadesReferencia: 1,
        salto: 1,
        minimo: 1,
      });
      prisma.tx.precioPresentacion.findUnique.mockResolvedValue(null);
      prisma.tx.precioPresentacion.create.mockResolvedValue(filaPrecio());

      const service = makeService(prisma);
      const resultado = await service.crearPrecioPresentacion(10, 60, {
        idPresentacion: 5,
        precioUnitario: '0.1800',
      });

      expect(prisma.tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.tx.precioPresentacion.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            idListaPrecio: 60,
            idPresentacion: 5,
            estado: EstadoGenerico.Activo,
          }),
        }),
      );
      expect(resultado.precioUnitario).toBe('0.18');
    });

    it('rejects a duplicate list x presentation price with 409', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({
        idListaPrecio: 60,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.presentacion.findFirst.mockResolvedValue({
        idPresentacion: 5,
        estado: EstadoGenerico.Activo,
        unidadesReferencia: 1,
        salto: 1,
        minimo: 1,
      });
      prisma.tx.precioPresentacion.findUnique.mockResolvedValue({ idPrecio: 7 });

      const service = makeService(prisma);
      await expect(
        service.crearPrecioPresentacion(10, 60, {
          idPresentacion: 5,
          precioUnitario: '0.1800',
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.tx.precioPresentacion.create).not.toHaveBeenCalled();
    });

    it('rejects creating a price under an inactive list or presentation', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({
        idListaPrecio: 60,
        estado: EstadoGenerico.Inactivo,
      });
      prisma.tx.presentacion.findFirst.mockResolvedValue({
        idPresentacion: 5,
        estado: EstadoGenerico.Activo,
        unidadesReferencia: 1,
        salto: 1,
        minimo: 1,
      });

      const service = makeService(prisma);
      await expect(
        service.crearPrecioPresentacion(10, 60, {
          idPresentacion: 5,
          precioUnitario: '0.1800',
        }),
      ).rejects.toThrow(ConflictException);

      prisma.tx.listaPrecio.findFirst.mockResolvedValue({
        idListaPrecio: 60,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.presentacion.findFirst.mockResolvedValue({
        idPresentacion: 5,
        estado: EstadoGenerico.Inactivo,
        unidadesReferencia: 1,
        salto: 1,
        minimo: 1,
      });
      await expect(
        service.crearPrecioPresentacion(10, 60, {
          idPresentacion: 5,
          precioUnitario: '0.1800',
        }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.tx.precioPresentacion.create).not.toHaveBeenCalled();
    });

    it('rejects a zero price before touching the database', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      await expect(
        service.crearPrecioPresentacion(10, 60, {
          idPresentacion: 5,
          precioUnitario: '0.0000',
        }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('updates a price', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ idListaPrecio: 60 });
      prisma.tx.precioPresentacion.findFirst.mockResolvedValue({
        idPrecio: 7,
        presentacion: { unidadesReferencia: 1, salto: 1, minimo: 1 },
      });
      prisma.tx.precioPresentacion.update.mockResolvedValue(
        filaPrecio({
          precioComercial: new Prisma.Decimal('0.2300'),
          precioUnitario: new Prisma.Decimal('0.2300'),
        }),
      );

      const service = makeService(prisma);
      const resultado = await service.actualizarPrecioPresentacion(10, 60, 7, {
        precioUnitario: '0.2300',
      });

      expect(resultado.precioUnitario).toBe('0.23');
    });

    it('rejects deactivating a principal price of an active presentation', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({
        idListaPrecio: 50,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.precioPresentacion.findFirst.mockResolvedValue({
        idPrecio: 7,
        presentacion: { estado: EstadoGenerico.Activo },
      });

      const service = makeService(prisma);
      await expect(
        service.cambiarEstadoPrecioPresentacion(10, 50, 7, {
          estado: EstadoGenerico.Inactivo,
        }),
      ).rejects.toThrow(
        'No se puede quitar el precio de la lista principal de una presentación activa.',
      );
      expect(prisma.tx.precioPresentacion.update).not.toHaveBeenCalled();
    });

    it('rejects activating a price under an inactive list', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({
        idListaPrecio: 60,
        estado: EstadoGenerico.Inactivo,
      });
      prisma.tx.precioPresentacion.findFirst.mockResolvedValue({
        idPrecio: 7,
        presentacion: { estado: EstadoGenerico.Activo },
      });

      const service = makeService(prisma);
      await expect(
        service.cambiarEstadoPrecioPresentacion(10, 60, 7, {
          estado: EstadoGenerico.Activo,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('deactivates a secondary price', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({
        idListaPrecio: 60,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.precioPresentacion.findFirst.mockResolvedValue({
        idPrecio: 7,
        presentacion: { estado: EstadoGenerico.Activo },
      });
      prisma.tx.precioPresentacion.update.mockResolvedValue(
        filaPrecio({ estado: EstadoGenerico.Inactivo }),
      );

      const service = makeService(prisma);
      const resultado = await service.cambiarEstadoPrecioPresentacion(10, 60, 7, {
        estado: EstadoGenerico.Inactivo,
      });

      expect(resultado.estado).toBe(EstadoGenerico.Inactivo);
    });

    it('returns 404 for a missing product, list or price', async () => {
      const prisma = makePrisma();
      prisma.producto.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({
        idProducto: 10,
      });
      prisma.listaPrecio.findFirst.mockResolvedValueOnce(null);

      const service = makeService(prisma);
      await expect(service.listarListasPrecio(999)).rejects.toThrow(NotFoundException);
      await expect(service.listarPreciosPresentacion(10, 999)).rejects.toThrow(NotFoundException);

      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ idListaPrecio: 60 });
      prisma.tx.precioPresentacion.findFirst.mockResolvedValue(null);
      await expect(
        service.actualizarPrecioPresentacion(10, 60, 999, { precioUnitario: '1.0000' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('variants', () => {
    function filaVariante(overrides: Record<string, unknown> = {}) {
      return {
        idVariante: 3,
        idProducto: 10,
        idValor: 7,
        idListaPrecio: 50,
        idMarca: null,
        sku: 'P00010-001',
        codigoBarras: null,
        peso: null,
        estado: EstadoGenerico.Activo,
        valor: { valor: 'Rojo' },
        listaPrecio: { nombre: 'Principal' },
        marca: null,
        imagenes: [],
        ...overrides,
      };
    }

    function bloquear(
      prisma: ReturnType<typeof makePrisma>,
      estado: EstadoProducto = EstadoProducto.Borrador,
      idAtributoPrincipal: number | null = 5,
    ) {
      prisma.tx.$queryRaw.mockResolvedValue([
        {
          id_producto: 10,
          id_atributo_principal: idAtributoPrincipal,
          id_lista_principal: 50,
          estado,
        },
      ]);
    }

    it('creates a variant with the principal list, empty SKU and no brand', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.valorAtributo.findUnique.mockResolvedValue({
        idAtributo: 5,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.productoVariante.findUnique.mockResolvedValue(null);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ estado: EstadoGenerico.Activo });
      prisma.tx.productoVariante.create.mockResolvedValue(filaVariante());

      const service = makeService(prisma);
      const resultado = await service.crearVariante(10, { idValor: 7 });

      expect(prisma.tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.tx.productoVariante.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            idProducto: 10,
            idValor: 7,
            idListaPrecio: 50,
            idMarca: null,
            sku: '',
            estado: EstadoGenerico.Activo,
          }),
        }),
      );
      expect(resultado.sku).toBe('P00010-001');
      expect(resultado.listaPrecioNombre).toBe('Principal');
    });

    it('requires idValor when the product has a principal attribute', async () => {
      const prisma = makePrisma();
      bloquear(prisma);

      const service = makeService(prisma);
      await expect(service.crearVariante(10, {})).rejects.toThrow(
        'idValor es obligatorio para un producto con atributo principal.',
      );
      expect(prisma.tx.productoVariante.create).not.toHaveBeenCalled();
    });

    it('rejects creating a second variant for a product without principal attribute', async () => {
      const prisma = makePrisma();
      bloquear(prisma, EstadoProducto.Borrador, null);

      const service = makeService(prisma);
      await expect(service.crearVariante(10, {})).rejects.toThrow(
        'El producto sin atributo principal solo admite la variante única creada automáticamente.',
      );
      expect(prisma.tx.productoVariante.create).not.toHaveBeenCalled();
    });

    it('rejects a value from another attribute, an inactive value and a repeated value', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      bloquear(prisma);
      prisma.tx.valorAtributo.findUnique.mockResolvedValue({
        idAtributo: 99,
        estado: EstadoGenerico.Activo,
      });
      await expect(service.crearVariante(10, { idValor: 7 })).rejects.toThrow(
        'El valor de la variante no pertenece al atributo principal del producto.',
      );

      bloquear(prisma);
      prisma.tx.valorAtributo.findUnique.mockResolvedValue({
        idAtributo: 5,
        estado: EstadoGenerico.Inactivo,
      });
      await expect(service.crearVariante(10, { idValor: 7 })).rejects.toThrow(
        'El valor de la variante está inactivo.',
      );

      bloquear(prisma);
      prisma.tx.valorAtributo.findUnique.mockResolvedValue({
        idAtributo: 5,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.productoVariante.findUnique.mockResolvedValue({ idVariante: 2 });
      await expect(service.crearVariante(10, { idValor: 7 })).rejects.toThrow(
        'El producto ya tiene una variante con ese valor.',
      );
      expect(prisma.tx.productoVariante.create).not.toHaveBeenCalled();
    });

    it('validates the explicit list: active and from the same product', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      bloquear(prisma);
      prisma.tx.valorAtributo.findUnique.mockResolvedValue({
        idAtributo: 5,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.productoVariante.findUnique.mockResolvedValue(null);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({
        estado: EstadoGenerico.Inactivo,
      });
      await expect(
        service.crearVariante(10, { idValor: 7, idListaPrecio: 60 }),
      ).rejects.toThrow('La lista de precio está inactiva.');

      bloquear(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue(null);
      await expect(
        service.crearVariante(10, { idValor: 7, idListaPrecio: 999 }),
      ).rejects.toThrow(NotFoundException);
    });

    it('validates the optional brand: exists and is active', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      bloquear(prisma);
      prisma.tx.valorAtributo.findUnique.mockResolvedValue({
        idAtributo: 5,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.productoVariante.findUnique.mockResolvedValue(null);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ estado: EstadoGenerico.Activo });
      prisma.tx.marca.findUnique.mockResolvedValue(null);
      await expect(
        service.crearVariante(10, { idValor: 7, idMarca: 999 }),
      ).rejects.toThrow('Marca no encontrada.');

      bloquear(prisma);
      prisma.tx.marca.findUnique.mockResolvedValue({ estado: EstadoGenerico.Inactivo });
      await expect(
        service.crearVariante(10, { idValor: 7, idMarca: 9 }),
      ).rejects.toThrow('La marca está inactiva.');
    });

    it('rejects a duplicate barcode', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.valorAtributo.findUnique.mockResolvedValue({
        idAtributo: 5,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.productoVariante.findUnique.mockResolvedValue(null);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ estado: EstadoGenerico.Activo });
      prisma.tx.productoVariante.findFirst.mockResolvedValue({ idVariante: 2 });

      const service = makeService(prisma);
      await expect(
        service.crearVariante(10, { idValor: 7, codigoBarras: '123456' }),
      ).rejects.toThrow('Ya existe una variante con ese código de barras.');
      expect(prisma.tx.productoVariante.create).not.toHaveBeenCalled();
    });

    it('rejects a non-empty SKU before touching the database', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      await expect(
        service.crearVariante(10, { idValor: 7, sku: 'P00010-001' }),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects editing idValor or SKU', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      await expect(service.actualizarVariante(10, 3, { idValor: 8 })).rejects.toThrow(
        'idValor no se puede editar; crea otra variante para ese valor.',
      );
      await expect(service.actualizarVariante(10, 3, { sku: '' })).rejects.toThrow(
        'El SKU no se puede editar; lo genera el sistema.',
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('updates the list, brand, barcode and weight excluding itself from the barcode check', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.productoVariante.findFirst.mockResolvedValue({ idVariante: 3 });
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ estado: EstadoGenerico.Activo });
      prisma.tx.marca.findUnique.mockResolvedValue({ estado: EstadoGenerico.Activo });
      prisma.tx.productoVariante.findFirst
        .mockResolvedValueOnce({ idVariante: 3 })
        .mockResolvedValueOnce(null);
      prisma.tx.productoVariante.update.mockResolvedValue(
        filaVariante({
          idListaPrecio: 60,
          idMarca: 9,
          codigoBarras: '123456',
          peso: new Prisma.Decimal('1.25'),
          listaPrecio: { nombre: 'Mayorista' },
          marca: { nombre: 'Marca X' },
        }),
      );

      const service = makeService(prisma);
      const resultado = await service.actualizarVariante(10, 3, {
        idListaPrecio: 60,
        idMarca: 9,
        codigoBarras: '123456',
        peso: '1.25',
      });

      expect(prisma.tx.productoVariante.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: { codigoBarras: '123456', idVariante: { not: 3 } },
        }),
      );
      expect(prisma.tx.productoVariante.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            idListaPrecio: 60,
            idMarca: 9,
            codigoBarras: '123456',
            peso: expect.any(Prisma.Decimal),
          },
        }),
      );
      expect(resultado.peso).toBe('1.25');
      expect(resultado.marcaNombre).toBe('Marca X');
    });

    it('returns 404 when the variant does not belong to the product', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.productoVariante.findFirst.mockResolvedValue(null);

      const service = makeService(prisma);
      await expect(service.actualizarVariante(10, 999, { peso: '1.25' })).rejects.toThrow(
        NotFoundException,
      );
      expect(prisma.tx.productoVariante.update).not.toHaveBeenCalled();
    });

    it('activates a variant only with an active list, value and brand', async () => {
      const prisma = makePrisma();
      bloquear(prisma);
      prisma.tx.productoVariante.findFirst.mockResolvedValue({
        idVariante: 3,
        idValor: 7,
        idListaPrecio: 50,
        idMarca: 9,
      });
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ estado: EstadoGenerico.Activo });
      prisma.tx.valorAtributo.findUnique.mockResolvedValue({
        idAtributo: 5,
        estado: EstadoGenerico.Activo,
      });
      prisma.tx.marca.findUnique.mockResolvedValue({ estado: EstadoGenerico.Activo });
      prisma.tx.productoVariante.update.mockResolvedValue(filaVariante());

      const service = makeService(prisma);
      const resultado = await service.cambiarEstadoVariante(10, 3, {
        estado: EstadoGenerico.Activo,
      });

      expect(prisma.tx.listaPrecio.findFirst).toHaveBeenCalled();
      expect(prisma.tx.valorAtributo.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { idValor: 7 } }),
      );
      expect(resultado.estado).toBe(EstadoGenerico.Activo);
    });

    it('rejects variant mutations on an inactive product', async () => {
      const prisma = makePrisma();
      bloquear(prisma, EstadoProducto.Inactivo);

      const service = makeService(prisma);
      await expect(service.crearVariante(10, { idValor: 7 })).rejects.toThrow(
        ConflictException,
      );
      await expect(
        service.actualizarVariante(10, 3, { peso: '1.25' }),
      ).rejects.toThrow(ConflictException);
      await expect(
        service.cambiarEstadoVariante(10, 3, { estado: EstadoGenerico.Inactivo }),
      ).rejects.toThrow(ConflictException);
      expect(prisma.tx.productoVariante.update).not.toHaveBeenCalled();
    });

    it('lists variants and returns 404 for a missing product', async () => {
      const prisma = makePrisma();
      prisma.producto.findUnique.mockResolvedValueOnce(null);
      const service = makeService(prisma);
      await expect(service.listarVariantes(999)).rejects.toThrow(NotFoundException);

      prisma.producto.findUnique.mockResolvedValueOnce({ idProducto: 10 });
      prisma.productoVariante.findMany.mockResolvedValue([
        filaVariante({
          imagenes: [
            {
              idImagen: 11,
              idVariante: 3,
              url: 'https://res.cloudinary.com/demo/image/upload/rojo.jpg',
              principal: true,
              ordenImagen: 1,
            },
          ],
        }),
        filaVariante({ idVariante: 4, valor: { valor: 'Azul' }, sku: 'P00010-002' }),
      ]);
      const resultado = await service.listarVariantes(10);
      expect(resultado).toHaveLength(2);
      expect(resultado[0].valor).toBe('Rojo');
      expect(resultado[0].imagenes[0].url).toBe(
        'https://res.cloudinary.com/demo/image/upload/rojo.jpg',
      );
      expect(resultado[1].sku).toBe('P00010-002');
    });
  });

  describe('product state', () => {
    function filaProducto(overrides: Record<string, unknown> = {}) {
      return {
        idProducto: 10,
        idCategoria: 3,
        idAtributoPrincipal: null,
        idListaPrincipal: 50,
        nombre: 'Producto',
        slug: 'producto',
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
        categoria: { idCategoria: 3, nombre: 'Cat', slug: 'cat' },
        atributoPrincipal: null,
        ...overrides,
      };
    }

    function bloquearProducto(
      prisma: ReturnType<typeof makePrisma>,
      estado: EstadoProducto = EstadoProducto.Borrador,
      overrides: Record<string, unknown> = {},
    ) {
      prisma.tx.$queryRaw.mockResolvedValue([
        {
          id_producto: 10,
          id_categoria: 3,
          id_atributo_principal: null,
          id_lista_principal: 50,
          estado,
          fecha_publicacion: null,
          ...overrides,
        },
      ]);
    }

    function hijosValidos(prisma: ReturnType<typeof makePrisma>) {
      prisma.tx.categoria.findUnique.mockResolvedValue({ estado: EstadoGenerico.Activo });
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ estado: EstadoGenerico.Activo });
      prisma.tx.productoVariante.count.mockResolvedValue(1);
      prisma.tx.presentacion.count.mockResolvedValue(1);
    }

    it('activates a draft and records the first publication date', async () => {
      const prisma = makePrisma();
      bloquearProducto(prisma);
      hijosValidos(prisma);
      prisma.tx.producto.update.mockResolvedValue(
        filaProducto({ estado: EstadoProducto.Activo, fechaPublicacion: new Date() }),
      );

      const service = makeService(prisma);
      const resultado = await service.cambiarEstadoProducto(
        10,
        { estado: EstadoProducto.Activo },
        77,
      );

      expect(prisma.tx.$queryRaw).toHaveBeenCalledTimes(1);
      expect(prisma.tx.producto.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            estado: EstadoProducto.Activo,
            fechaPublicacion: expect.any(Date),
            motivoDesactivacion: null,
            idUsuarioDesactivo: null,
            fechaDesactivacion: null,
          }),
        }),
      );
      expect(resultado.estado).toBe(EstadoProducto.Activo);
    });

    it('preserves the first publication date on reactivation', async () => {
      const prisma = makePrisma();
      const primera = new Date('2025-01-01T00:00:00.000Z');
      bloquearProducto(prisma, EstadoProducto.Borrador, { fecha_publicacion: primera });
      hijosValidos(prisma);
      prisma.tx.producto.update.mockResolvedValue(
        filaProducto({ estado: EstadoProducto.Activo, fechaPublicacion: primera }),
      );

      const service = makeService(prisma);
      await service.cambiarEstadoProducto(10, { estado: EstadoProducto.Activo }, 77);

      expect(prisma.tx.producto.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ fechaPublicacion: primera }),
        }),
      );
    });

    it('prevalidates category, principal list, variants and presentations', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      bloquearProducto(prisma);
      hijosValidos(prisma);
      prisma.tx.categoria.findUnique.mockResolvedValue({ estado: EstadoGenerico.Inactivo });
      await expect(
        service.cambiarEstadoProducto(10, { estado: EstadoProducto.Activo }, 77),
      ).rejects.toThrow('No se puede activar un producto en una categoría inactiva.');

      bloquearProducto(prisma);
      hijosValidos(prisma);
      prisma.tx.listaPrecio.findFirst.mockResolvedValue({ estado: EstadoGenerico.Inactivo });
      await expect(
        service.cambiarEstadoProducto(10, { estado: EstadoProducto.Activo }, 77),
      ).rejects.toThrow('La lista de precio principal debe estar activa');

      bloquearProducto(prisma);
      hijosValidos(prisma);
      prisma.tx.productoVariante.count.mockResolvedValue(0);
      await expect(
        service.cambiarEstadoProducto(10, { estado: EstadoProducto.Activo }, 77),
      ).rejects.toThrow('al menos una variante activa');

      bloquearProducto(prisma);
      hijosValidos(prisma);
      prisma.tx.presentacion.count.mockResolvedValue(0);
      await expect(
        service.cambiarEstadoProducto(10, { estado: EstadoProducto.Activo }, 77),
      ).rejects.toThrow('presentación activa con precio activo');

      expect(prisma.tx.producto.update).not.toHaveBeenCalled();
    });

    it('stores the deactivation audit fields', async () => {
      const prisma = makePrisma();
      bloquearProducto(prisma, EstadoProducto.Activo);
      prisma.tx.producto.update.mockResolvedValue(
        filaProducto({ estado: EstadoProducto.Inactivo }),
      );

      const service = makeService(prisma);
      await service.cambiarEstadoProducto(
        10,
        { estado: EstadoProducto.Inactivo, motivo: 'Sin stock' },
        77,
      );

      expect(prisma.tx.producto.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            estado: EstadoProducto.Inactivo,
            motivoDesactivacion: 'Sin stock',
            idUsuarioDesactivo: 77,
            fechaDesactivacion: expect.any(Date),
          }),
        }),
      );
    });

    it('routes Descontinuado through Inactivo so the trigger cascades', async () => {
      const prisma = makePrisma();
      bloquearProducto(prisma, EstadoProducto.Activo);
      prisma.tx.producto.update
        .mockResolvedValueOnce({ idProducto: 10 })
        .mockResolvedValueOnce(filaProducto({ estado: EstadoProducto.Descontinuado }));

      const service = makeService(prisma);
      await service.cambiarEstadoProducto(
        10,
        { estado: EstadoProducto.Descontinuado, motivo: 'Obsoleto' },
        77,
      );

      expect(prisma.tx.producto.update).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          data: expect.objectContaining({
            estado: EstadoProducto.Inactivo,
            motivoDesactivacion: 'Obsoleto',
            idUsuarioDesactivo: 77,
            fechaDesactivacion: expect.any(Date),
          }),
        }),
      );
      expect(prisma.tx.producto.update).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({ data: { estado: EstadoProducto.Descontinuado } }),
      );
    });

    it('only allows Inactivo/Descontinuado to return to Borrador', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      bloquearProducto(prisma, EstadoProducto.Inactivo);
      await expect(
        service.cambiarEstadoProducto(10, { estado: EstadoProducto.Activo }, 77),
      ).rejects.toThrow('Desde Inactivo o Descontinuado solo se puede pasar a Borrador.');

      bloquearProducto(prisma, EstadoProducto.Inactivo);
      prisma.tx.producto.update.mockResolvedValue(filaProducto({ estado: EstadoProducto.Borrador }));
      const resultado = await service.cambiarEstadoProducto(
        10,
        { estado: EstadoProducto.Borrador },
        77,
      );
      expect(resultado.estado).toBe(EstadoProducto.Borrador);

      bloquearProducto(prisma, EstadoProducto.Activo);
      await expect(
        service.cambiarEstadoProducto(10, { estado: EstadoProducto.Borrador }, 77),
      ).rejects.toThrow('Solo un producto Inactivo o Descontinuado puede volver a Borrador.');
    });

    it('treats repeating the active state as an idempotent success', async () => {
      const prisma = makePrisma();
      bloquearProducto(prisma, EstadoProducto.Activo);
      prisma.tx.producto.findUniqueOrThrow.mockResolvedValue(
        filaProducto({ estado: EstadoProducto.Activo }),
      );

      const service = makeService(prisma);
      const resultado = await service.cambiarEstadoProducto(
        10,
        { estado: EstadoProducto.Activo },
        77,
      );

      expect(resultado.estado).toBe(EstadoProducto.Activo);
      expect(prisma.tx.producto.update).not.toHaveBeenCalled();
    });

    it('rejects a motivo when the product is not being deactivated', async () => {
      const prisma = makePrisma();
      const service = makeService(prisma);

      await expect(
        service.cambiarEstadoProducto(10, { estado: EstadoProducto.Activo, motivo: 'x' }, 77),
      ).rejects.toThrow(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });
});

describe('ProductosService.crearProductoCompleto con catalogo nuevo', () => {
  it('crea atributo principal, valor de eje y atributo secundario en la misma transaccion', async () => {
    const prisma = makePrisma();
    const tx = prisma.tx;
    tx.categoria.findUnique.mockResolvedValue({
      idCategoria: 3,
      estado: EstadoGenerico.Activo,
      subcategorias: [],
    });
    tx.atributo.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(null);
    tx.atributo.create
      .mockResolvedValueOnce({ idAtributo: 50, tipo: TipoAtributo.TEXTO })
      .mockResolvedValueOnce({ idAtributo: 51, tipo: TipoAtributo.BOOLEANO });
    tx.atributo.findUnique.mockResolvedValue({
      idAtributo: 50,
      estado: EstadoGenerico.Activo,
    });
    tx.producto.create.mockResolvedValue({ idProducto: 1 });
    tx.producto.findUniqueOrThrow.mockResolvedValue({
      idProducto: 1,
      idAtributoPrincipal: 50,
      idListaPrincipal: 10,
    });
    tx.valorAtributo.findFirst.mockResolvedValue(null);
    tx.valorAtributo.create.mockResolvedValue({ idValor: 70 });
    tx.valorAtributo.findUnique.mockResolvedValue({
      idValor: 70,
      idAtributo: 50,
      estado: EstadoGenerico.Activo,
    });
    tx.listaPrecio.findFirst.mockResolvedValue({ estado: EstadoGenerico.Activo });
    tx.presentacion.create.mockResolvedValue({ idPresentacion: 90 });
    tx.precioPresentacion.create.mockResolvedValue({ idPrecio: 91 });
    tx.producto.update.mockResolvedValue({
      idProducto: 1,
      idCategoria: 3,
      idAtributoPrincipal: 50,
      idListaPrincipal: 10,
      nombre: 'Globo Estrella',
      slug: 'globo-estrella',
      descripcionCorta: null,
      descripcion: null,
      destacado: false,
      rating: null,
      metaTitulo: null,
      metaDescripcion: null,
      estado: EstadoProducto.Activo,
      motivoDesactivacion: null,
      idUsuarioDesactivo: null,
      fechaDesactivacion: null,
      fechaRegistro: new Date(),
      fechaActualizacion: new Date(),
      fechaPublicacion: new Date(),
      categoria: { idCategoria: 3, nombre: 'Cat', slug: 'cat' },
      atributoPrincipal: {
        idAtributo: 50,
        nombre: 'Diseño',
        tipo: TipoAtributo.TEXTO,
        tipoVisualizacion: 'text',
      },
    });

    const service = makeService(prisma);
    const resultado = await service.crearProductoCompleto({
      idCategoria: 3,
      atributoPrincipalNuevo: { nombre: 'Diseño', tipo: 'TEXTO' },
      nombre: 'Globo Estrella',
      atributos: [
        {
          nombre: 'Flotante',
          tipo: 'BOOLEANO',
          valorBooleano: true,
          valorTexto: null,
          valorNumero: null,
          orden: 0,
        },
      ],
      variantes: [{ valor: 'Estrellas' }],
      presentaciones: [
        {
          nombre: 'Unidad',
          unidadesReferencia: 1,
          minimo: 1,
          salto: 1,
          principal: true,
          orden: 0,
          precioPrincipal: '1.5000',
        },
      ],
    });

    expect(resultado.idProducto).toBe(1);
    expect(tx.atributo.create).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({ nombre: 'Diseño', tipo: TipoAtributo.TEXTO }),
      }),
    );
    expect(tx.atributo.create).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({ nombre: 'Flotante', tipo: TipoAtributo.BOOLEANO }),
      }),
    );
    expect(tx.producto.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ idAtributoPrincipal: 50 }),
      }),
    );
    expect(tx.valorAtributo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { idAtributo: 50, valor: 'Estrellas' },
      }),
    );
    expect(tx.productoAtributo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          idProducto: 1,
          idAtributo: 51,
          valorBooleano: true,
        }),
      }),
    );
    expect(tx.productoVariante.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ idProducto: 1, idValor: 70 }),
      }),
    );
  });

  it('crea la categoría nueva y el producto en la misma transaccion', async () => {
    const prisma = makePrisma();
    const tx = prisma.tx;
    tx.categoria.findFirst.mockResolvedValue(null);
    tx.categoria.create.mockResolvedValue({ idCategoria: 60 });
    tx.categoria.findUnique.mockResolvedValue({
      idCategoria: 60,
      estado: EstadoGenerico.Activo,
      subcategorias: [],
    });
    tx.producto.create.mockResolvedValue({ idProducto: 2 });
    tx.producto.findUniqueOrThrow.mockResolvedValue({
      idProducto: 2,
      idAtributoPrincipal: null,
      idListaPrincipal: 10,
    });
    tx.listaPrecio.findFirst.mockResolvedValue({ estado: EstadoGenerico.Activo });
    tx.presentacion.create.mockResolvedValue({ idPresentacion: 91 });
    tx.precioPresentacion.create.mockResolvedValue({ idPrecio: 92 });
    tx.producto.update.mockResolvedValue({
      idProducto: 2,
      idCategoria: 60,
      idAtributoPrincipal: null,
      idListaPrincipal: 10,
      nombre: 'Producto Categoria Nueva',
      slug: 'producto-categoria-nueva',
      descripcionCorta: null,
      descripcion: null,
      destacado: false,
      rating: null,
      metaTitulo: null,
      metaDescripcion: null,
      estado: EstadoProducto.Activo,
      motivoDesactivacion: null,
      idUsuarioDesactivo: null,
      fechaDesactivacion: null,
      fechaRegistro: new Date(),
      fechaActualizacion: new Date(),
      fechaPublicacion: new Date(),
      categoria: { idCategoria: 60, nombre: 'Categoría Nueva', slug: 'categoria-nueva' },
      atributoPrincipal: null,
    });

    const service = makeService(prisma);
    const resultado = await service.crearProductoCompleto({
      categoriaNueva: {
        nombre: 'Categoría Nueva',
        slug: 'categoria-nueva',
        idCategoriaPadre: null,
      },
      nombre: 'Producto Categoria Nueva',
      atributos: [],
      variantes: [],
      presentaciones: [
        {
          nombre: 'Unidad',
          unidadesReferencia: 1,
          minimo: 1,
          salto: 1,
          principal: true,
          orden: 0,
          precioPrincipal: '1.0000',
        },
      ],
    });

    expect(resultado.idProducto).toBe(2);
    expect(tx.categoria.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          nombre: 'Categoría Nueva',
          slug: 'categoria-nueva',
          idCategoriaPadre: null,
        }),
      }),
    );
    expect(tx.producto.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ idCategoria: 60 }),
      }),
    );
  });
});
