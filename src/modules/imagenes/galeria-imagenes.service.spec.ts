import { EstadoGenerico, EstadoProducto } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import {
  FiltroGaleriaImagenes,
  ListarGaleriaImagenesDto,
} from './dto/galeria-imagenes.dto.js';
import {
  construirFiltroBaseGaleria,
  construirWhereGaleria,
  GaleriaImagenesService,
} from './galeria-imagenes.service.js';

function crearFiltros(overrides: Partial<ListarGaleriaImagenesDto> = {}): ListarGaleriaImagenesDto {
  return Object.assign(new ListarGaleriaImagenesDto(), overrides);
}

function makePrisma() {
  return {
    producto: {
      count: jest.fn(),
      findMany: jest.fn(),
    },
    $queryRaw: jest.fn(),
  };
}

function makeService(prisma: ReturnType<typeof makePrisma>) {
  return new GaleriaImagenesService(prisma as unknown as PrismaService);
}

describe('GaleriaImagenesService', () => {
  describe('construirFiltroBaseGaleria', () => {
    it('devuelve un filtro vacío por defecto', () => {
      expect(construirFiltroBaseGaleria(crearFiltros())).toEqual({});
    });

    it('combina categoría, texto normalizado y desactivados ocultos', () => {
      expect(
        construirFiltroBaseGaleria(
          crearFiltros({
            idCategoria: 3,
            busqueda: '  globo ',
            mostrarDesactivados: false,
          }),
        ),
      ).toEqual({
        idCategoria: 3,
        estado: { notIn: [EstadoProducto.Inactivo, EstadoProducto.Descontinuado] },
        OR: [
          { nombre: { contains: 'globo', mode: 'insensitive' } },
          { slug: { contains: 'globo', mode: 'insensitive' } },
          { variantes: { some: { sku: { contains: 'globo', mode: 'insensitive' } } } },
        ],
      });
    });

    it('prioriza el estado explícito sobre mostrarDesactivados', () => {
      expect(
        construirFiltroBaseGaleria(
          crearFiltros({ estado: EstadoProducto.Activo, mostrarDesactivados: false }),
        ),
      ).toEqual({ estado: EstadoProducto.Activo });
    });

    it('ignora la búsqueda vacía', () => {
      expect(construirFiltroBaseGaleria(crearFiltros({ busqueda: '   ' }))).toEqual({});
    });
  });

  describe('construirWhereGaleria', () => {
    it('sin filtro de cobertura conserva el filtro base', () => {
      expect(construirWhereGaleria(crearFiltros({ filtro: FiltroGaleriaImagenes.TODOS }))).toEqual(
        {},
      );
    });

    it('faltantes incluye productos sin imagen o con alguna variante sin imagen', () => {
      expect(
        construirWhereGaleria(crearFiltros({ filtro: FiltroGaleriaImagenes.FALTANTES })),
      ).toEqual({
        OR: [
          { imagenes: { none: { estado: EstadoGenerico.Activo } } },
          { variantes: { some: { imagenes: { none: { estado: EstadoGenerico.Activo } } } } },
        ],
      });
    });

    it('producto-sin-imagen filtra solo productos sin imágenes propias', () => {
      expect(
        construirWhereGaleria(crearFiltros({ filtro: FiltroGaleriaImagenes.PRODUCTO_SIN_IMAGEN })),
      ).toEqual({ imagenes: { none: { estado: EstadoGenerico.Activo } } });
    });

    it('variantes-sin-imagen filtra productos con al menos una variante sin imagen', () => {
      expect(
        construirWhereGaleria(
          crearFiltros({ filtro: FiltroGaleriaImagenes.VARIANTES_SIN_IMAGEN }),
        ),
      ).toEqual({
        variantes: { some: { imagenes: { none: { estado: EstadoGenerico.Activo } } } },
      });
    });

    it('completos exige imagen de producto y ninguna variante sin imagen', () => {
      expect(
        construirWhereGaleria(crearFiltros({ filtro: FiltroGaleriaImagenes.COMPLETOS })),
      ).toEqual({
        imagenes: { some: { estado: EstadoGenerico.Activo } },
        variantes: { none: { imagenes: { none: { estado: EstadoGenerico.Activo } } } },
      });
    });

    it('combina el filtro base con la cobertura mediante AND', () => {
      expect(
        construirWhereGaleria(
          crearFiltros({
            idCategoria: 3,
            filtro: FiltroGaleriaImagenes.PRODUCTO_SIN_IMAGEN,
          }),
        ),
      ).toEqual({
        AND: [{ idCategoria: 3 }, { imagenes: { none: { estado: EstadoGenerico.Activo } } }],
      });
    });
  });

  describe('listarGaleria', () => {
    it('devuelve la página mapeada con metadatos y resumen de cobertura', async () => {
      const prisma = makePrisma();
      const filtros = crearFiltros({
        page: 2,
        limit: 5,
        filtro: FiltroGaleriaImagenes.FALTANTES,
      });
      prisma.producto.count.mockResolvedValue(7);
      prisma.producto.findMany.mockResolvedValue([
        {
          idProducto: 2,
          nombre: 'Globos',
          slug: 'globos',
          estado: EstadoProducto.Activo,
          categoria: { idCategoria: 3, nombre: 'Globos', slug: 'globos' },
          imagenes: [],
          variantes: [
            {
              idVariante: 11,
              sku: 'P00002-001',
              estado: EstadoGenerico.Activo,
              valor: { valor: 'Rojo', visualValue: '#ff0000' },
              imagenes: [],
            },
            {
              idVariante: 12,
              sku: 'P00002-002',
              estado: EstadoGenerico.Inactivo,
              valor: null,
              imagenes: [
                {
                  idImagen: 4,
                  idVariante: 12,
                  url: 'https://res.cloudinary.com/demo/rojo.jpg',
                  principal: true,
                  ordenImagen: 1,
                },
              ],
            },
          ],
        },
      ]);
      prisma.$queryRaw.mockResolvedValue([
        {
          productosTotal: 7,
          productosConImagen: 4,
          productosSinImagen: 3,
          variantesTotal: 10,
          variantesConImagen: 6,
        },
      ]);

      const service = makeService(prisma);
      const resultado = await service.listarGaleria(filtros);

      const whereEsperado = {
        OR: [
          { imagenes: { none: { estado: EstadoGenerico.Activo } } },
          { variantes: { some: { imagenes: { none: { estado: EstadoGenerico.Activo } } } } },
        ],
      };
      expect(prisma.producto.count).toHaveBeenCalledWith({ where: whereEsperado });
      expect(prisma.producto.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: whereEsperado,
          orderBy: [{ nombre: 'asc' }, { idProducto: 'asc' }],
          skip: 5,
          take: 5,
          select: expect.objectContaining({
            imagenes: expect.any(Object),
            variantes: expect.any(Object),
          }),
        }),
      );
      expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
      expect(resultado).toEqual({
        data: [
          {
            idProducto: 2,
            nombre: 'Globos',
            slug: 'globos',
            estado: EstadoProducto.Activo,
            categoria: { idCategoria: 3, nombre: 'Globos', slug: 'globos' },
            imagenes: [],
            variantes: [
              {
                idVariante: 11,
                sku: 'P00002-001',
                valor: 'Rojo',
                visualValue: '#ff0000',
                estado: EstadoGenerico.Activo,
                imagenes: [],
              },
              {
                idVariante: 12,
                sku: 'P00002-002',
                valor: null,
                visualValue: null,
                estado: EstadoGenerico.Inactivo,
                imagenes: [
                  {
                    idImagen: 4,
                    idVariante: 12,
                    url: 'https://res.cloudinary.com/demo/rojo.jpg',
                    principal: true,
                    ordenImagen: 1,
                  },
                ],
              },
            ],
          },
        ],
        meta: { page: 2, limit: 5, total: 7 },
        resumen: {
          productosTotal: 7,
          productosConImagen: 4,
          productosSinImagen: 3,
          variantesTotal: 10,
          variantesConImagen: 6,
          variantesSinImagen: 4,
        },
      });
    });

    it('usa ceros cuando el resumen no devuelve filas', async () => {
      const prisma = makePrisma();
      prisma.producto.count.mockResolvedValue(0);
      prisma.producto.findMany.mockResolvedValue([]);
      prisma.$queryRaw.mockResolvedValue([]);

      const service = makeService(prisma);
      const resultado = await service.listarGaleria(crearFiltros());

      expect(resultado).toEqual({
        data: [],
        meta: { page: 1, limit: 20, total: 0 },
        resumen: {
          productosTotal: 0,
          productosConImagen: 0,
          productosSinImagen: 0,
          variantesTotal: 0,
          variantesConImagen: 0,
          variantesSinImagen: 0,
        },
      });
    });
  });
});
