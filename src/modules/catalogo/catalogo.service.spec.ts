import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { CatalogoService } from './catalogo.service.js';
import type { ListarProductosPublicosDto } from './dto/listar-productos-publicos.dto.js';

function makePrisma() {
  return { $queryRaw: jest.fn() };
}

function makeService(prisma: ReturnType<typeof makePrisma>) {
  return new CatalogoService(prisma as unknown as PrismaService);
}

function filtros(overrides: Partial<ListarProductosPublicosDto> = {}): ListarProductosPublicosDto {
  return { page: 1, limit: 20, ...overrides };
}

const filaListado = {
  id_producto: 10,
  nombre: 'Globos metalizados',
  slug: 'globos-metalizados',
  descripcion_corta: 'Docena de globos',
  destacado: true,
  rating: new Prisma.Decimal('4.5'),
  id_categoria: 3,
  categoria_nombre: 'Globos',
  categoria_slug: 'globos',
  imagenes: [
    { idImagen: 7, url: 'https://img/7.png', principal: true, orden: 1 },
    { idImagen: 8, url: 'https://img/8.png', principal: false, orden: 2 },
  ],
  total: BigInt(2),
};

const filasPresentaciones = [
  {
    id_producto: 10,
    id_presentacion: 21,
    nombre: 'Docena',
    unidades_referencia: 12,
    salto: 12,
    minimo: 12,
    principal: true,
    orden: 1,
    precio_comercial: new Prisma.Decimal('120.0000'),
    precio_unitario: new Prisma.Decimal('10.0000'),
  },
  {
    id_producto: 10,
    id_presentacion: 22,
    nombre: 'Unidad',
    unidades_referencia: 1,
    salto: 1,
    minimo: 1,
    principal: false,
    orden: 2,
    precio_comercial: new Prisma.Decimal('1.5000'),
    precio_unitario: new Prisma.Decimal('1.5000'),
  },
];

describe('CatalogoService.listar', () => {
  it('maps the page, keeps the cheapest principal price and groups presentations', async () => {
    const prisma = makePrisma();
    prisma.$queryRaw
      .mockResolvedValueOnce([filaListado])
      .mockResolvedValueOnce(filasPresentaciones);
    const service = makeService(prisma);

    const resultado = await service.listar(filtros());

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(resultado.meta).toEqual({ page: 1, limit: 20, total: 2 });
    expect(resultado.data).toHaveLength(1);

    const producto = resultado.data[0];
    expect(producto).toMatchObject({
      idProducto: 10,
      nombre: 'Globos metalizados',
      slug: 'globos-metalizados',
      descripcionCorta: 'Docena de globos',
      destacado: true,
      rating: '4.5',
      categoria: { idCategoria: 3, nombre: 'Globos', slug: 'globos' },
      precioUnitarioDesde: '1.5',
      precioComercialDesde: '1.5',
    });
    expect(producto.presentaciones.map((p) => p.idPresentacion)).toEqual([21, 22]);
    expect(producto.imagenes).toEqual(filaListado.imagenes);
    expect(Object.keys(producto)).not.toEqual(
      expect.arrayContaining(['estado', 'idUsuarioDesactivo', 'motivoDesactivacion']),
    );
  });

  it('uses the pack commercial price instead of the derived unit price for precioComercialDesde', async () => {
    const prisma = makePrisma();
    prisma.$queryRaw
      .mockResolvedValueOnce([filaListado])
      .mockResolvedValueOnce([
        {
          id_producto: 10,
          id_presentacion: 23,
          nombre: 'Paquete x 12',
          unidades_referencia: 12,
          salto: 12,
          minimo: 12,
          principal: true,
          orden: 1,
          precio_comercial: new Prisma.Decimal('8.1600'),
          precio_unitario: new Prisma.Decimal('0.6800'),
        },
      ]);
    const service = makeService(prisma);

    const resultado = await service.listar(filtros());

    expect(resultado.data[0]).toMatchObject({
      precioUnitarioDesde: '0.68',
      precioComercialDesde: '8.16',
    });
  });

  it('uses the minimum purchase total for a TIER presentation', async () => {
    const prisma = makePrisma();
    prisma.$queryRaw
      .mockResolvedValueOnce([filaListado])
      .mockResolvedValueOnce([
        {
          id_producto: 10,
          id_presentacion: 24,
          nombre: 'Docena',
          unidades_referencia: 1,
          salto: 12,
          minimo: 12,
          principal: true,
          orden: 1,
          precio_comercial: new Prisma.Decimal('0.6800'),
          precio_unitario: new Prisma.Decimal('0.6800'),
        },
      ]);
    const service = makeService(prisma);

    const resultado = await service.listar(filtros());

    expect(resultado.data[0]).toMatchObject({
      precioUnitarioDesde: '0.68',
      precioComercialDesde: '8.16',
    });
  });

  it('runs the fallback count when the requested page is empty', async () => {
    const prisma = makePrisma();
    prisma.$queryRaw.mockResolvedValueOnce([]).mockResolvedValueOnce([{ total: 5 }]);
    const service = makeService(prisma);

    const resultado = await service.listar(filtros({ page: 3, limit: 20 }));

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
    expect(resultado).toEqual({
      data: [],
      meta: { page: 3, limit: 20, total: 5 },
    });
  });

  it('parses a JSON string coming from the driver for the image aggregate', async () => {
    const prisma = makePrisma();
    prisma.$queryRaw
      .mockResolvedValueOnce([
        {
          ...filaListado,
          imagenes: JSON.stringify(filaListado.imagenes),
        },
      ])
      .mockResolvedValueOnce([]);
    const service = makeService(prisma);

    const resultado = await service.listar(filtros());

    expect(resultado.data[0].imagenes).toEqual(filaListado.imagenes);
    expect(resultado.data[0].precioUnitarioDesde).toBeNull();
    expect(resultado.data[0].precioComercialDesde).toBeNull();
    expect(resultado.data[0].presentaciones).toEqual([]);
  });
});

describe('CatalogoService.obtenerPorSlug', () => {
  const filaDetalle = {
    ...filaListado,
    descripcion: 'Descripción larga',
    id_lista_principal: 30,
  };

  const filasVariantes = [
    {
      id_variante: 41,
      sku: 'P00010-001',
      id_lista_precio: 30,
      id_valor: 5,
      valor: 'Rojo',
      visual_value: '#FF0000',
      stock_actual: 7,
    },
    {
      id_variante: 42,
      sku: 'P00010-002',
      id_lista_precio: 30,
      id_valor: null,
      valor: null,
      visual_value: null,
      stock_actual: null,
    },
  ];

  const filasImagenesVariantes = [
    {
      id_variante: 41,
      id_imagen: 90,
      url: 'https://img/v41-principal.png',
      principal: true,
      orden_imagen: 1,
    },
    {
      id_variante: 41,
      id_imagen: 91,
      url: 'https://img/v41-secundaria.png',
      principal: false,
      orden_imagen: 2,
    },
    {
      id_variante: 42,
      id_imagen: 92,
      url: 'https://img/v42-principal.png',
      principal: true,
      orden_imagen: 1,
    },
  ];

  const filasListas = [
    {
      id_lista_precio: 30,
      lista_nombre: 'Principal',
      lista_orden: 0,
      id_presentacion: 21,
      presentacion_nombre: 'Docena',
      unidades_referencia: 12,
      salto: 12,
      minimo: 12,
      principal: true,
      presentacion_orden: 1,
      precio_comercial: new Prisma.Decimal('120.0000'),
      precio_unitario: new Prisma.Decimal('10.0000'),
    },
    {
      id_lista_precio: 30,
      lista_nombre: 'Principal',
      lista_orden: 0,
      id_presentacion: 22,
      presentacion_nombre: 'Unidad',
      unidades_referencia: 1,
      salto: 1,
      minimo: 1,
      principal: false,
      presentacion_orden: 2,
      precio_comercial: new Prisma.Decimal('1.5000'),
      precio_unitario: new Prisma.Decimal('1.5000'),
    },
    {
      id_lista_precio: 31,
      lista_nombre: 'Mayorista',
      lista_orden: 1,
      id_presentacion: 21,
      presentacion_nombre: 'Docena',
      unidades_referencia: 12,
      salto: 12,
      minimo: 12,
      principal: true,
      presentacion_orden: 1,
      precio_comercial: new Prisma.Decimal('96.0000'),
      precio_unitario: new Prisma.Decimal('8.0000'),
    },
    {
      id_lista_precio: 31,
      lista_nombre: 'Mayorista',
      lista_orden: 1,
      id_presentacion: 22,
      presentacion_nombre: 'Unidad',
      unidades_referencia: 1,
      salto: 1,
      minimo: 1,
      principal: false,
      presentacion_orden: 2,
      precio_comercial: null,
      precio_unitario: null,
    },
  ];

  it('maps variants, stock, lists and unavailable prices', async () => {
    const prisma = makePrisma();
    const filaCompleta = {
      ...filaDetalle,
      variantes: filasVariantes.map((variante) => ({
        ...variante,
        imagenes: filasImagenesVariantes.filter(
          (imagen) => imagen.id_variante === variante.id_variante,
        ),
      })),
      listas: filasListas,
    };
    prisma.$queryRaw.mockResolvedValueOnce([filaCompleta]);
    const service = makeService(prisma);

    const producto = await service.obtenerPorSlug('globos-metalizados');

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(producto).toMatchObject({
      idProducto: 10,
      descripcion: 'Descripción larga',
      precioUnitarioDesde: '1.5',
      precioComercialDesde: '1.5',
      imagenes: filaListado.imagenes,
    });
    expect(producto.presentaciones.map((p) => p.idPresentacion)).toEqual([21, 22]);
    expect(producto.variantes).toEqual([
      {
        idVariante: 41,
        sku: 'P00010-001',
        idListaPrecio: 30,
        valor: { idValor: 5, valor: 'Rojo', visualValue: '#FF0000' },
        stockActual: 7,
        imagenes: [
          { idImagen: 90, url: 'https://img/v41-principal.png', principal: true, orden: 1 },
          { idImagen: 91, url: 'https://img/v41-secundaria.png', principal: false, orden: 2 },
        ],
      },
      {
        idVariante: 42,
        sku: 'P00010-002',
        idListaPrecio: 30,
        valor: null,
        stockActual: 0,
        imagenes: [
          { idImagen: 92, url: 'https://img/v42-principal.png', principal: true, orden: 1 },
        ],
      },
    ]);
    expect(Object.keys(producto.variantes[0])).toEqual([
      'idVariante',
      'sku',
      'idListaPrecio',
      'valor',
      'stockActual',
      'imagenes',
    ]);

    const principal = producto.listasPrecio[0];
    expect(principal).toMatchObject({
      idListaPrecio: 30,
      nombre: 'Principal',
      orden: 0,
      esPrincipal: true,
    });
    expect(principal.precios).toEqual([
      {
        idPresentacion: 21,
        disponible: true,
        precioComercial: '120',
        precioUnitario: '10',
        precioReferencia: '120',
      },
      {
        idPresentacion: 22,
        disponible: true,
        precioComercial: '1.5',
        precioUnitario: '1.5',
        precioReferencia: '1.5',
      },
    ]);

    const mayorista = producto.listasPrecio[1];
    expect(mayorista.esPrincipal).toBe(false);
    expect(mayorista.precios[0]).toEqual({
      idPresentacion: 21,
      disponible: true,
      precioComercial: '96',
      precioUnitario: '8',
      precioReferencia: '96',
    });
    expect(mayorista.precios[1]).toEqual({
      idPresentacion: 22,
      disponible: false,
      precioComercial: null,
      precioUnitario: null,
      precioReferencia: null,
    });
  });

  it('keeps valor null and empty images for a product without principal attribute', async () => {
    const prisma = makePrisma();
    prisma.$queryRaw.mockResolvedValueOnce([
      {
        ...filaDetalle,
        variantes: [
          {
            id_variante: 50,
            sku: 'P00011-001',
            id_lista_precio: 30,
            id_valor: null,
            valor: null,
            visual_value: null,
            stock_actual: 0,
            imagenes: [],
          },
        ],
        listas: [filasListas[0]],
      },
    ]);
    const service = makeService(prisma);

    const producto = await service.obtenerPorSlug('globos-metalizados');

    expect(producto.variantes).toEqual([
      {
        idVariante: 50,
        sku: 'P00011-001',
        idListaPrecio: 30,
        valor: null,
        stockActual: 0,
        imagenes: [],
      },
    ]);
    expect(producto.listasPrecio[0].esPrincipal).toBe(true);
  });

  it('handles a product without active variants in the same statement', async () => {
    const prisma = makePrisma();
    prisma.$queryRaw.mockResolvedValueOnce([
      { ...filaDetalle, variantes: [], listas: [filasListas[0]] },
    ]);
    const service = makeService(prisma);

    const producto = await service.obtenerPorSlug('globos-metalizados');

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(producto.variantes).toEqual([]);
  });

  it('throws 404 when no visible product matches the slug', async () => {
    const prisma = makePrisma();
    prisma.$queryRaw.mockResolvedValueOnce([]);
    const service = makeService(prisma);

    await expect(service.obtenerPorSlug('no-existe')).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
  });
});
