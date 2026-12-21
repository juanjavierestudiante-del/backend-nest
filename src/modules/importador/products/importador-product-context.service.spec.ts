import type { PrismaService } from '../../../prisma/prisma.service.js';
import type {
  ImportadorProductSnapshot,
  ImportadorSnapshotSecondaryAttribute,
  ImportadorSnapshotVariant,
} from '../importador.types.js';
import type { CatalogSnapshot } from '../proposals/catalog-context.service.js';
import { CatalogContextService } from '../proposals/catalog-context.service.js';
import type { ImportadorDraft } from '../importador.types.js';
import { ProposalStateValidatorService } from '../proposals/proposal-state-validator.service.js';
import { ProposalValidatorService } from '../proposals/proposal-validator.service.js';
import {
  ImportadorProductContextService,
  buildSelectedProductContextPrompt,
  buildWorkModePrompt,
  mapProductDetailRow,
} from './importador-product-context.service.js';

const now = '2026-01-01T00:00:00.000Z';

const catalogSnapshot: CatalogSnapshot = {
  generatedAt: now,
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
        { id: 12, value: 'Azul', active: true },
      ],
    },
    {
      id: 3,
      name: 'Material',
      type: 'TEXTO',
      unit: null,
      visualType: 'text',
      active: true,
      values: [{ id: 31, value: 'Aluminio/Foil', active: true }],
    },
  ],
  categories: [
    {
      id: 22,
      name: 'Cortinas Metálicas',
      slug: 'cortinas-metalicas',
      path: 'Cortinas > Cortinas Metálicas',
      active: true,
      leaf: true,
    },
  ],
};

function catalogStub(): CatalogContextService {
  return {
    getFreshSnapshot: async () => catalogSnapshot,
    getSnapshot: async () => catalogSnapshot,
    findAttribute: (snap: CatalogSnapshot, name: string) =>
      snap.attributes.find(
        (attribute) => attribute.name.toLowerCase() === name.toLowerCase(),
      ) ?? null,
    findValue: (
      attribute: { values: Array<{ id: number; value: string; active: boolean }> } | null,
      value: string | number | boolean,
    ) =>
      attribute?.values.find(
        (item) => item.value.toLowerCase() === String(value).toLowerCase(),
      ) ?? null,
    findLeafCategory: (
      snap: CatalogSnapshot,
      name: string | null,
      slug: string | null,
    ) =>
      snap.categories.find(
        (category) =>
          (slug && category.slug === slug) || (name && category.name === name),
      ) ?? null,
  } as unknown as CatalogContextService;
}

function productSnapshot(
  overrides: Partial<ImportadorProductSnapshot> = {},
): ImportadorProductSnapshot {
  return {
    idProducto: 42,
    nombre: 'Cortina Metálica 2m x 1m',
    slug: 'cortina-metalica-2m-x-1m',
    estado: 'Activo',
    descripcionCorta: 'Cortina brillante para fiesta',
    descripcion: 'Cortina metálica de aluminio/Foil para decoración.',
    destacado: true,
    rating: '4.5',
    metaTitulo: 'Cortina metálica',
    metaDescripcion: 'Compra cortina metálica',
    categoria: {
      idCategoria: 22,
      nombre: 'Cortinas Metálicas',
      slug: 'cortinas-metalicas',
      estado: 'Activo',
    },
    atributoPrincipal: {
      idAtributo: 1,
      nombre: 'Color',
      tipo: 'TEXTO',
      unidad: null,
      tipoVisualizacion: 'color',
      estado: 'Activo',
    },
    atributos: [
      {
        idAtributo: 3,
        nombre: 'Material',
        tipo: 'TEXTO',
        unidad: null,
        tipoVisualizacion: 'text',
        valor: 'Aluminio/Foil',
        valorTexto: 'Aluminio/Foil',
        valorNumero: null,
        valorBooleano: null,
        orden: 1,
        estado: 'Activo',
      },
    ],
    variantes: [
      {
        idVariante: 9,
        idValor: 11,
        valor: 'Rojo',
        idMarca: 2,
        marca: 'Party',
        sku: 'GLO-0042-0001',
        codigoBarras: '123456789',
        peso: '0.10',
        estado: 'Activo',
        inventario: { stockActual: 5, stockMinimo: 1, stockMaximo: 10 },
        imagenes: [
          {
            idImagen: 7,
            url: 'https://res.cloudinary.com/demo/rojo.jpg',
            principal: true,
            ordenImagen: 1,
            estado: 'Activo',
          },
        ],
      },
    ],
    presentaciones: [
      {
        idPresentacion: 7,
        nombre: 'Unidad',
        unidadesReferencia: 1,
        minimo: 1,
        salto: 1,
        principal: true,
        orden: 1,
        estado: 'Activo',
        precios: [
          {
            idPrecio: 99,
            idListaPrecio: 55,
            precioComercial: '12.5000',
            precioUnitario: '12.5000',
            estado: 'Activo',
          },
        ],
      },
      {
        idPresentacion: 8,
        nombre: 'Caja x 12',
        unidadesReferencia: 12,
        minimo: 12,
        salto: 12,
        principal: false,
        orden: 2,
        estado: 'Activo',
        precios: [],
      },
    ],
    listasPrecio: [
      {
        idListaPrecio: 55,
        nombre: 'Principal',
        orden: 0,
        estado: 'Activo',
        principal: true,
      },
    ],
    imagenes: [
      {
        idImagen: 1,
        url: 'https://res.cloudinary.com/demo/producto.jpg',
        principal: true,
        ordenImagen: 1,
        estado: 'Activo',
      },
    ],
    capturadoEn: now,
    ...overrides,
  };
}

function createService(prisma: Record<string, unknown>) {
  return new ImportadorProductContextService(
    prisma as unknown as PrismaService,
    catalogStub(),
    new ProposalValidatorService(catalogStub()),
    new ProposalStateValidatorService(catalogStub()),
  );
}

describe('ImportadorProductContextService.searchActiveProducts', () => {
  it('busca solo productos activos por nombre y limita los resultados', async () => {
    const findMany = jest.fn(async () => [
      {
        idProducto: 42,
        nombre: 'Cortina Metálica 2m x 1m',
        slug: 'cortina-metalica-2m-x-1m',
        categoria: {
          idCategoria: 22,
          nombre: 'Cortinas Metálicas',
          slug: 'cortinas-metalicas',
        },
        atributoPrincipal: { nombre: 'Color' },
      },
    ]);
    const service = createService({ producto: { findMany } });

    const result = await service.searchActiveProducts('  cortina  ', 10);

    expect(findMany).toHaveBeenCalledWith({
      where: {
        estado: 'Activo',
        nombre: { contains: 'cortina', mode: 'insensitive' },
      },
      orderBy: { nombre: 'asc' },
      take: 10,
      select: expect.any(Object),
    });
    expect(result).toEqual([
      {
        idProducto: 42,
        nombre: 'Cortina Metálica 2m x 1m',
        slug: 'cortina-metalica-2m-x-1m',
        categoria: {
          idCategoria: 22,
          nombre: 'Cortinas Metálicas',
          slug: 'cortinas-metalicas',
        },
        atributoPrincipal: 'Color',
      },
    ]);
  });

  it('acota el límite máximo y permite búsqueda vacía', async () => {
    const findMany = jest.fn(async (_args: unknown) => []);
    const service = createService({ producto: { findMany } });

    await service.searchActiveProducts('', 500);

    const options = (findMany.mock.calls[0] as unknown[] | undefined)?.[0] as {
      take: number;
      where: Record<string, unknown>;
    };
    expect(options.take).toBe(50);
    expect(options.where).toEqual({ estado: 'Activo' });
  });
});

describe('ImportadorProductContextService.getActiveProductSnapshot', () => {
  it('rechaza productos inexistentes o no activos', async () => {
    const findFirst = jest.fn(async () => null);
    const service = createService({ producto: { findFirst } });
    await expect(service.getActiveProductSnapshot(999)).rejects.toThrow(
      /Producto activo no encontrado/,
    );
    expect(findFirst).toHaveBeenCalledWith({
      where: { idProducto: 999, estado: 'Activo' },
      select: expect.any(Object),
    });
  });

  it('mapea el detalle completo y preserva datos fuera del contrato', async () => {
    const row = {
      idProducto: 42,
      idCategoria: 22,
      idListaPrincipal: 55,
      idAtributoPrincipal: 1,
      nombre: 'Cortina Metálica 2m x 1m',
      slug: 'cortina-metalica-2m-x-1m',
      estado: 'Activo',
      descripcionCorta: 'Cortina brillante para fiesta',
      descripcion: 'Descripción larga',
      destacado: true,
      rating: { toString: () => '4.5' },
      metaTitulo: 'SEO título',
      metaDescripcion: 'SEO descripción',
      categoria: {
        idCategoria: 22,
        nombre: 'Cortinas Metálicas',
        slug: 'cortinas-metalicas',
        estado: 'Activo',
      },
      atributoPrincipal: {
        idAtributo: 1,
        nombre: 'Color',
        tipo: 'TEXTO',
        unidad: null,
        tipoVisualizacion: 'color',
        estado: 'Activo',
      },
      atributos: [
        {
          idAtributo: 3,
          valorTexto: 'Aluminio/Foil',
          valorNumero: null,
          valorBooleano: null,
          orden: 1,
          estado: 'Activo',
          atributo: {
            idAtributo: 3,
            nombre: 'Material',
            tipo: 'TEXTO',
            unidad: null,
            tipoVisualizacion: 'text',
            estado: 'Activo',
          },
        },
      ],
      variantes: [
        {
          idVariante: 9,
          idValor: 11,
          idMarca: 2,
          sku: 'GLO-0042-0001',
          codigoBarras: '123456789',
          peso: { toString: () => '0.10' },
          estado: 'Activo',
          valor: { idValor: 11, valor: 'Rojo', visualValue: '#ff0000', estado: 'Activo' },
          marca: { idMarca: 2, nombre: 'Party' },
          inventario: { stockActual: 5, stockMinimo: 1, stockMaximo: 10 },
          imagenes: [
            {
              idImagen: 7,
              url: 'https://res.cloudinary.com/demo/rojo.jpg',
              principal: true,
              ordenImagen: 1,
              estado: 'Activo',
            },
          ],
        },
      ],
      presentaciones: [
        {
          idPresentacion: 7,
          nombre: 'Unidad',
          unidadesReferencia: 1,
          salto: 1,
          minimo: 1,
          principal: true,
          orden: 1,
          estado: 'Activo',
          precios: [
            {
              idPrecio: 99,
              idListaPrecio: 55,
              precioUnitario: { toString: () => '12.5000' },
              estado: 'Activo',
            },
          ],
        },
      ],
      listasPrecio: [
        { idListaPrecio: 55, nombre: 'Principal', orden: 0, estado: 'Activo' },
      ],
      imagenes: [
        {
          idImagen: 1,
          url: 'https://res.cloudinary.com/demo/producto.jpg',
          principal: true,
          ordenImagen: 1,
          estado: 'Activo',
        },
      ],
    };
    const findFirst = jest.fn(async () => row);
    const service = createService({ producto: { findFirst } });

    const snapshot = await service.getActiveProductSnapshot(42);

    expect(findFirst).toHaveBeenCalledWith({
      where: { idProducto: 42, estado: 'Activo' },
      select: expect.any(Object),
    });
    expect(snapshot).toMatchObject({
      idProducto: 42,
      nombre: 'Cortina Metálica 2m x 1m',
      descripcionCorta: 'Cortina brillante para fiesta',
      metaTitulo: 'SEO título',
      rating: '4.5',
      categoria: { idCategoria: 22, nombre: 'Cortinas Metálicas' },
      atributoPrincipal: { idAtributo: 1, nombre: 'Color' },
      atributos: [{ nombre: 'Material', valor: 'Aluminio/Foil' }],
      variantes: [
        {
          idVariante: 9,
          valor: 'Rojo',
          sku: 'GLO-0042-0001',
          codigoBarras: '123456789',
          peso: '0.10',
          marca: 'Party',
          inventario: { stockActual: 5, stockMinimo: 1, stockMaximo: 10 },
          imagenes: [{ idImagen: 7, principal: true }],
        },
      ],
      presentaciones: [
        {
          idPresentacion: 7,
          nombre: 'Unidad',
          unidadesReferencia: 1,
          minimo: 1,
          salto: 1,
          principal: true,
          orden: 1,
          precios: [{ idPrecio: 99, precioUnitario: '12.5000' }],
        },
      ],
      listasPrecio: [{ idListaPrecio: 55, principal: true }],
      imagenes: [{ idImagen: 1, url: 'https://res.cloudinary.com/demo/producto.jpg' }],
    });
  });
});

describe('ImportadorProductContextService.buildSeedProposal', () => {
  it('convierte un producto existente en una propuesta compatible protegida como base', async () => {
    const service = createService({ producto: {} });
    const proposal = await service.buildSeedProposal(productSnapshot());

    expect(proposal.schemaVersion).toBe('1.0');
    expect(proposal.product.name).toBe('Cortina Metálica 2m x 1m');
    expect(proposal.product.shortDescription).toBe('Cortina brillante para fiesta');
    expect(proposal.product.description).toBe(
      'Cortina metálica de aluminio/Foil para decoración.',
    );
    expect(proposal.product.status).toBe('accepted');
    expect(proposal.product.source).toBe('catalog');
    expect(proposal.product.category).toMatchObject({
      name: 'Cortinas Metálicas',
      slug: 'cortinas-metalicas',
      idCategoria: 22,
      exists: true,
      status: 'accepted',
      source: 'catalog',
    });
    expect(proposal.variantAxis).toMatchObject({
      attributeName: 'Color',
      attributeExists: true,
      catalogAttributeId: 1,
      status: 'accepted',
      source: 'catalog',
    });
    expect(proposal.attributes).toEqual([
      expect.objectContaining({
        name: 'Material',
        value: 'Aluminio/Foil',
        type: 'TEXTO',
        status: 'accepted',
        source: 'catalog',
        attributeExists: true,
        valueExists: true,
      }),
    ]);
    expect(proposal.variants).toEqual([
      expect.objectContaining({
        name: 'Rojo',
        status: 'accepted',
        source: 'catalog',
        complete: true,
        order: 1,
        differentiators: [
          expect.objectContaining({
            attribute: 'Color',
            value: 'Rojo',
            attributeExists: true,
            valueExists: true,
          }),
        ],
      }),
    ]);
    expect(proposal.presentations).toHaveLength(2);
    expect(proposal.presentations[0]).toMatchObject({
      name: 'Unidad',
      unitsReference: 1,
      minimum: 1,
      step: 1,
      principal: true,
      order: 1,
      status: 'accepted',
      source: 'catalog',
    });

    const serialized = JSON.stringify(proposal);
    expect(serialized).not.toContain('GLO-0042-0001');
    expect(serialized).not.toContain('12.5000');
    expect(serialized).not.toContain('https://res.cloudinary.com');
    expect(serialized).not.toContain('stockActual');
  });

  it('representa un producto sin atributo principal como variante única automática', async () => {
    const service = createService({ producto: {} });
    const snapshot = productSnapshot({
      atributoPrincipal: null,
      atributos: [],
      variantes: [
        {
          idVariante: 10,
          idValor: null,
          valor: null,
          idMarca: null,
          marca: null,
          sku: 'SKU-UNICO',
          codigoBarras: null,
          peso: null,
          estado: 'Activo',
          inventario: null,
          imagenes: [],
        },
      ],
    });

    const proposal = await service.buildSeedProposal(snapshot);

    expect(proposal.variantAxis).toMatchObject({
      attributeName: null,
      noVariantsConfirmed: true,
      status: 'accepted',
    });
    expect(proposal.variants).toEqual([]);
  });
});

describe('prompts de modo y producto seleccionado', () => {
  const baseDraft: Pick<ImportadorDraft, 'workMode' | 'referenceProduct' | 'originalProduct'> = {
    workMode: 'new',
    referenceProduct: null,
    originalProduct: null,
  };

  it('describe el modo new sin snapshot', () => {
    const prompt = buildWorkModePrompt(baseDraft);
    expect(prompt).toContain('[MODO DE TRABAJO: new — Producto nuevo]');
    expect(buildSelectedProductContextPrompt(baseDraft)).toBe('');
  });

  it('describe referencia y no copia automática', () => {
    const draft = {
      ...baseDraft,
      workMode: 'reference' as const,
      referenceProduct: productSnapshot(),
    };
    expect(buildWorkModePrompt(draft)).toContain('REFERENCIA de solo lectura');
    const prompt = buildSelectedProductContextPrompt(draft);
    expect(prompt).toContain('PRODUCTO DE REFERENCIA — SNAPSHOT DE SOLO LECTURA');
    expect(prompt).toContain('Producto #42: "Cortina Metálica 2m x 1m"');
    expect(prompt).toContain('Categoría: Cortinas Metálicas');
    expect(prompt).toContain('Atributo principal: Color');
    expect(prompt).toContain('Atributos secundarios:');
    expect(prompt).toContain('Variantes:');
    expect(prompt).toContain('Presentaciones:');
    expect(prompt).toContain('Datos del snapshot preservados fuera del contrato v1.0');
    expect(prompt).toContain('precios por presentación: 1');
    expect(prompt).toContain('SKU/códigos de barras/peso/marcas/stock');
    expect(prompt).not.toContain('GLO-0042-0001');
    expect(prompt).not.toContain('12.5000');
    expect(prompt).not.toContain('https://res.cloudinary.com');
  });

  it('describe existing-copy como copia local sin cambiar el atributo principal', () => {
    const draft = {
      ...baseDraft,
      workMode: 'existing-copy' as const,
      originalProduct: productSnapshot(),
    };
    const modePrompt = buildWorkModePrompt(draft);
    expect(modePrompt).toContain('COPIA LOCAL y editable');
    expect(modePrompt).toContain('No cambies el atributo principal');
    expect(modePrompt).toContain('El producto original del catálogo no se modifica');
    const prompt = buildSelectedProductContextPrompt(draft);
    expect(prompt).toContain('PRODUCTO ORIGINAL (COPIA EDITABLE)');
    expect(prompt).toContain('Producto #42: "Cortina Metálica 2m x 1m"');
  });
});

describe('mapProductDetailRow', () => {
  it('convierte valores numéricos y nulos sin perder los datos preservados', () => {
    const snapshot = productSnapshot();
    const row = {
      ...snapshot,
      idCategoria: 22,
      idListaPrincipal: 55,
      idAtributoPrincipal: 1,
      rating: null,
      categoria: snapshot.categoria,
      atributoPrincipal: snapshot.atributoPrincipal,
      atributos: [] as ImportadorSnapshotSecondaryAttribute[],
      variantes: [] as ImportadorSnapshotVariant[],
      presentaciones: [],
      listasPrecio: [],
      imagenes: [],
    };
    const mapped = mapProductDetailRow(row as never);
    expect(mapped.rating).toBeNull();
    expect(mapped.categoria.idCategoria).toBe(22);
  });
});
