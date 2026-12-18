import type { PrismaService } from '../../../prisma/prisma.service.js';
import {
  CatalogContextService,
  buildProductsPrompt,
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
