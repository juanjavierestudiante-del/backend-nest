import type { PrismaService } from '../../../prisma/prisma.service.js';
import {
  CatalogContextService,
  buildCatalogPrompt,
  buildProductsPrompt,
  deriveCategoryAttributeRelations,
  type CatalogSnapshot,
  type ProductPromptRow,
} from './catalog-context.service.js';

const productRow: ProductPromptRow = {
  nombre: 'Cortina Metálica 2m x 1m',
  categoria: 'Cortinas Metálicas',
  atributoPrincipal: 'Color',
  valoresPrincipales: ['Azul', 'Rojo'],
  atributos: [
    { nombre: 'Material', valor: 'Aluminio/Foil' },
    { nombre: 'Tamaño', valor: '2m x 1m' },
  ],
  presentaciones: [
    { nombre: 'Unidad', unidades: 1, minimo: 1, salto: 1 },
    { nombre: 'Desde 6 unidades', unidades: 1, minimo: 6, salto: 1 },
  ],
  total: 1,
};

describe('buildProductsPrompt', () => {
  it('indica cuando no hay productos activos', () => {
    const text = buildProductsPrompt([]);
    expect(text).toContain('PRODUCTOS ACTIVOS EN LA BASE DE DATOS');
    expect(text).toContain('No hay productos activos registrados.');
  });

  it('resume categoría, eje, atributos y presentaciones de cada producto', () => {
    const text = buildProductsPrompt([productRow]);
    expect(text).toContain('Total: 1 producto(s).');
    expect(text).toContain(
      '- Cortina Metálica 2m x 1m [Cortinas Metálicas] | eje=Color: Azul, Rojo | atributos: Material=Aluminio/Foil; Tamaño=2m x 1m | presentaciones: Unidad (unidades=1, mínimo=1, salto=1); Desde 6 unidades (unidades=1, mínimo=6, salto=1)',
    );
  });

  it('avisa cuando la lista se trunca por el límite de productos', () => {
    const text = buildProductsPrompt([{ ...productRow, total: 250 }]);
    expect(text).toContain('Mostrando 1 de 250 productos');
  });

  it('acepta arreglos JSON en texto y limpia saltos de línea', () => {
    const text = buildProductsPrompt([
      {
        ...productRow,
        nombre: 'Producto\ncon   espacios',
        valoresPrincipales: JSON.stringify(['Rojo', 'Azul']),
        atributos: JSON.stringify([{ nombre: 'Material', valor: 'Látex\nbrillante' }]),
        presentaciones: JSON.stringify([]),
      },
    ]);
    expect(text).toContain('- Producto con espacios [Cortinas Metálicas]');
    expect(text).toContain('Material=Látex brillante');
    expect(text).not.toContain('presentaciones:');
  });
});

describe('buildCatalogPrompt', () => {
  const snapshot: CatalogSnapshot = {
    generatedAt: new Date().toISOString(),
    attributes: [
      {
        id: 1,
        name: 'Color',
        type: 'TEXTO',
        unit: null,
        visualType: 'color',
        active: true,
        values: [
          { id: 11, value: 'Rojo', active: true },
          { id: 12, value: 'Verde', active: false },
        ],
      },
      {
        id: 2,
        name: 'Material',
        type: 'TEXTO',
        unit: null,
        visualType: 'text',
        active: true,
        values: [
          { id: 21, value: 'Látex', active: true },
          { id: 22, value: 'Plástico', active: true },
        ],
      },
      {
        id: 3,
        name: 'Tamaño',
        type: 'NUMERO',
        unit: 'cm',
        visualType: 'text',
        active: true,
        values: [],
      },
      {
        id: 4,
        name: 'Inactivo',
        type: 'TEXTO',
        unit: null,
        visualType: 'text',
        active: false,
        values: [{ id: 41, value: 'No debe aparecer', active: true }],
      },
    ],
    categories: [
      {
        id: 100,
        name: 'Globos',
        slug: 'globos',
        path: 'Globos',
        active: true,
        leaf: false,
      },
      {
        id: 101,
        name: 'Látex Estándar',
        slug: 'latex-estandar',
        path: 'Globos > Látex Estándar',
        active: true,
        leaf: true,
      },
      {
        id: 102,
        name: 'Categoría Inactiva',
        slug: 'categoria-inactiva',
        path: 'Categoría Inactiva',
        active: false,
        leaf: true,
      },
      {
        id: 103,
        name: 'Otra Hoja',
        slug: 'otra-hoja',
        path: 'Otra Hoja',
        active: true,
        leaf: true,
      },
    ],
  };

  it('incluye categorías hoja activas, atributos con tipo/unidad/visualización y valores activos', () => {
    const text = buildCatalogPrompt(snapshot);

    expect(text).toContain('Categorías hoja activas:');
    expect(text).toContain('Globos > Látex Estándar (slug=latex-estandar, id=101)');
    expect(text).toContain('- Otra Hoja (slug=otra-hoja, id=103)');
    expect(text).not.toContain('Categoría Inactiva');
    expect(text).not.toContain('Globos (slug=globos');
    expect(text).toContain('Color (id=1, tipo=TEXTO, visualización=color); valores activos: Rojo');
    expect(text).not.toContain('Verde');
    expect(text).toContain('Tamaño (id=3, tipo=NUMERO, unidad=cm, visualización=text); valores activos: (sin valores)');
    expect(text).not.toContain('Inactivo');
    expect(text).not.toContain('No debe aparecer');
  });

  it('detecta y expone la relación categoría hoja activa -> Material activo', () => {
    const relations = deriveCategoryAttributeRelations(snapshot);
    expect(relations).toEqual([
      {
        categoryId: 101,
        categoryPath: 'Globos > Látex Estándar',
        attributeName: 'Material',
        expectedValue: 'Látex',
      },
    ]);
    const text = buildCatalogPrompt(snapshot);
    expect(text).toContain(
      'Relaciones detectadas entre categorías y atributos:',
    );
    expect(text).toContain(
      '- Globos > Látex Estándar (id=101) → Material = Látex',
    );
  });

  it('incluye las reglas de negocio y las prohibiciones de invención', () => {
    const text = buildCatalogPrompt(snapshot);
    for (const phrase of [
      'categoría hoja activa',
      'atributo principal',
      'inmutable',
      'única variante automática',
      'TEXTO, NUMERO y BOOLEANO',
      'No inventes atributos ni valores nuevos',
      'mínimo debe ser múltiplo del salto',
      'una presentación principal activa',
      'precios',
      'stock',
      'SKU',
      'códigos de barras',
      'peso',
      'marcas',
      'materiales',
      'dimensiones',
      'capacidades',
      'especificaciones técnicas',
      'decisiones humanas anteriores',
      'StructuredProposal v1.0',
    ]) {
      expect(text).toContain(phrase);
    }
  });

  it('no trunca los valores activos de un atributo', () => {
    const values = Array.from({ length: 65 }, (_, index) => ({
      id: index + 1,
      value: `Valor ${String(index + 1).padStart(2, '0')}`,
      active: true,
    }));
    const text = buildCatalogPrompt({
      generatedAt: new Date().toISOString(),
      attributes: [
        {
          id: 9,
          name: 'Lista Larga',
          type: 'TEXTO',
          unit: null,
          visualType: 'text',
          active: true,
          values,
        },
      ],
      categories: [],
    });
    expect(text).toContain('Valor 01');
    expect(text).toContain('Valor 65');
  });
});

describe('CatalogContextService.getProductPrompt', () => {
  it('consulta los productos activos en una sola sentencia de solo lectura', async () => {
    const prisma = {
      $queryRaw: jest.fn().mockResolvedValue([productRow]),
    };
    const service = new CatalogContextService(prisma as unknown as PrismaService);

    const text = await service.getProductPrompt();

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(text).toContain('Cortina Metálica 2m x 1m');
  });

  it('incluye el contexto de productos al construir el prompt de catálogo', async () => {
    const prisma = {
      atributo: { findMany: jest.fn().mockResolvedValue([]) },
      categoria: { findMany: jest.fn().mockResolvedValue([]) },
      $queryRaw: jest.fn().mockResolvedValue([productRow]),
    };
    const service = new CatalogContextService(prisma as unknown as PrismaService);

    const text = await service.buildPromptContext();

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(text).toContain('CATÁLOGO REAL DE TRINITY PARTY');
    expect(text).toContain('PRODUCTOS ACTIVOS EN LA BASE DE DATOS');
  });
});

describe('CatalogContextService cache vs fresh snapshot', () => {
  it('reutiliza la caché ordinaria y fuerza una consulta nueva para operaciones críticas', async () => {
    const atributoFindMany = jest.fn().mockResolvedValue([
      {
        idAtributo: 1,
        nombre: 'Color',
        tipo: 'TEXTO',
        unidad: null,
        tipoVisualizacion: 'color',
        estado: 'Activo',
        valores: [{ idValor: 11, valor: 'Rojo', estado: 'Activo' }],
      },
    ]);
    const categoriaFindMany = jest.fn().mockResolvedValue([
      {
        idCategoria: 22,
        idCategoriaPadre: null,
        nombre: 'Globos',
        slug: 'globos',
        estado: 'Activo',
      },
    ]);
    const prisma = {
      atributo: { findMany: atributoFindMany },
      categoria: { findMany: categoriaFindMany },
    };
    const service = new CatalogContextService(prisma as unknown as PrismaService);

    const first = await service.getSnapshot();
    const cached = await service.getSnapshot();
    expect(first).toBe(cached);
    expect(atributoFindMany).toHaveBeenCalledTimes(1);
    expect(categoriaFindMany).toHaveBeenCalledTimes(1);

    // La lectura fresca consulta de nuevo aunque el TTL ordinario siga vigente.
    categoriaFindMany.mockResolvedValue([
      {
        idCategoria: 22,
        idCategoriaPadre: null,
        nombre: 'Globos',
        slug: 'globos',
        estado: 'Inactivo',
      },
    ]);
    const fresh = await service.getFreshSnapshot();
    expect(atributoFindMany).toHaveBeenCalledTimes(2);
    expect(categoriaFindMany).toHaveBeenCalledTimes(2);
    expect(fresh.categories[0].active).toBe(false);
    // La referencia anterior no fue mutada por la lectura fresca.
    expect(first.categories[0].active).toBe(true);
  });
});
