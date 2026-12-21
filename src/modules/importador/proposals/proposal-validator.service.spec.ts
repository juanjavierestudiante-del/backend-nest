import type { CatalogAttributeSnapshot, CatalogSnapshot } from './catalog-context.service.js';
import type { CatalogContextService } from './catalog-context.service.js';
import { ProposalValidatorService } from './proposal-validator.service.js';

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
        { id: 12, value: 'Azul', active: true },
      ],
    },
    {
      id: 2,
      name: 'Tamaño',
      type: 'TEXTO',
      unit: null,
      visualType: 'text',
      active: true,
      values: [{ id: 21, value: '9 pulgadas', active: true }],
    },
    {
      id: 3,
      name: 'Material',
      type: 'TEXTO',
      unit: null,
      visualType: 'text',
      active: true,
      values: [{ id: 31, value: 'Plástico', active: true }],
    },
  ],
  categories: [
    {
      id: 20,
      name: 'Vasos Descartables',
      slug: 'vasos-descartables',
      path: 'Descartables > Vasos Descartables',
      active: true,
      leaf: true,
    },
  ],
};

const validRaw = {
  version: '1.0',
  product: {
    name: 'Vasos descartables 200 ml',
    shortDescription: 'Vasos rojos para fiesta.',
    category: {
      name: 'Vasos Descartables',
      slug: 'vasos-descartables',
      reason: 'Es la categoría hoja que corresponde.',
    },
    reason: 'El usuario indicó vasos descartables.',
  },
  variantAxis: { attributeName: 'Color', reason: 'El color diferencia las variantes.' },
  attributes: [
    {
      name: 'Color',
      value: 'Rojo',
      type: 'TEXTO',
      status: 'proposed',
      confidence: 'high',
      source: 'image_analysis',
      reason: 'El vaso de la foto es rojo.',
    },
    {
      name: 'Capacidad',
      value: 200,
      type: 'NUMERO',
      status: 'needs_confirmation',
      confidence: 'low',
      source: 'agent_inference',
      reason: 'No se puede confirmar por la foto.',
    },
    {
      name: 'Material',
      value: 'Plástico',
      type: 'TEXTO',
      status: 'proposed',
      confidence: 'medium',
      source: 'agent_inference',
      reason: 'Aparenta plástico, pendiente de confirmar.',
    },
  ],
  variants: [
    {
      name: 'Rojo',
      differentiators: [{ attribute: 'Color', value: 'Rojo' }],
      reason: 'Color visible en la foto.',
      status: 'proposed',
    },
  ],
  presentations: [
    {
      name: 'Pack x100',
      unitsReference: 100,
      minimum: 100,
      step: 100,
      reason: 'El nombre del producto sugiere x100.',
      status: 'proposed',
    },
  ],
  unknowns: [{ field: 'medidas', reason: 'No hay referencia de escala.', status: 'unknown' }],
};

const catalogStub = {
  findAttribute: (snap: CatalogSnapshot, name: string) =>
    snap.attributes.find((attribute) => attribute.name.toLowerCase() === name.toLowerCase()) ??
    null,
  findValue: (attribute: CatalogAttributeSnapshot | null, value: string | number | boolean) =>
    attribute?.values.find(
      (item) => String(item.value).toLowerCase() === String(value).toLowerCase(),
    ) ?? null,
  findLeafCategory: (
    snap: CatalogSnapshot,
    name: string | null,
    slug: string | null,
  ) =>
    snap.categories.find(
      (category) =>
        category.leaf &&
        ((slug && category.slug === slug) || (name && category.name === name)),
    ) ?? null,
} as unknown as CatalogContextService;

describe('ProposalValidatorService', () => {
  const validator = new ProposalValidatorService(catalogStub);

  it('acepta un contrato v1.0 correcto y valida atributos y valores existentes', () => {
    const result = validator.validateWithSnapshot(structuredClone(validRaw), snapshot);
    expect(result.ok).toBe(true);
    expect(result.proposal).not.toBeNull();
    const color = result.proposal?.attributes.find((item) => item.name === 'Color');
    expect(color?.attributeExists).toBe(true);
    expect(color?.valueExists).toBe(true);
    expect(color?.existing).toBe(true);
    const capacidad = result.proposal?.attributes.find((item) => item.name === 'Capacidad');
    expect(capacidad?.attributeExists).toBe(false);
    expect(capacidad?.valueExists).toBe(false);
    expect(capacidad?.status).toBe('needs_confirmation');
    expect(result.proposal?.product.category.exists).toBe(true);
    expect(result.proposal?.variants[0].complete).toBe(true);
  });

  it('marca un valor inexistente como pendiente y lo distingue del atributo existente', () => {
    const raw = structuredClone(validRaw);
    raw.attributes[0].value = 'Verde';
    const result = validator.validateWithSnapshot(raw, snapshot);
    const color = result.proposal?.attributes.find((item) => item.name === 'Color');
    expect(color?.attributeExists).toBe(true);
    expect(color?.valueExists).toBe(false);
    expect(color?.existing).toBe(false);
    expect(color?.status).toBe('needs_confirmation');
  });

  it('conserva el tipo TEXTO de Material aunque el modelo proponga NUMERO', () => {
    const raw = structuredClone(validRaw);
    raw.attributes[2].type = 'NUMERO';
    raw.attributes[2].value = '123';
    const result = validator.validateWithSnapshot(raw, snapshot);
    const material = result.proposal?.attributes.find((item) => item.name === 'Material');
    expect(material?.type).toBe('TEXTO');
    expect(material?.typeMismatch).toBe(true);
    expect(result.warnings.some((warning) => warning.includes('Material'))).toBe(true);
  });

  it('degrada estados de decisión enviados por el modelo', () => {
    const raw = structuredClone(validRaw);
    raw.attributes[0].status = 'accepted';
    const result = validator.validateWithSnapshot(raw, snapshot);
    const color = result.proposal?.attributes.find((item) => item.name === 'Color');
    expect(color?.status).toBe('proposed');
    expect(result.warnings.some((warning) => warning.includes('degradado'))).toBe(true);
  });

  it('rechaza versiones, estructuras y estados inválidos', () => {
    expect(validator.validateWithSnapshot({ version: '2.0' }, snapshot).ok).toBe(false);
    expect(
      validator.validateWithSnapshot({ version: '1.0', product: {}, attributes: 'no' }, snapshot).ok,
    ).toBe(false);
    const raw = structuredClone(validRaw);
    raw.attributes[0].status = 'otro';
    expect(validator.validateWithSnapshot(raw, snapshot).ok).toBe(false);
  });

  it('marca una variante con valor nulo como incompleta', () => {
    const raw = structuredClone(validRaw);
    (raw.variants[0].differentiators[0] as { value: string | null }).value = null;
    const result = validator.validateWithSnapshot(raw, snapshot);
    expect(result.ok).toBe(true);
    expect(result.proposal?.variants[0].complete).toBe(false);
    expect(result.proposal?.variants[0].status).toBe('needs_confirmation');
  });

  it('acepta marca, descripción, orden, principal, procedencia y confianza opcionales', () => {
    const raw = structuredClone(validRaw);
    raw.product = {
      ...raw.product,
      brand: 'Trinity',
      description: 'Descripción ampliada del producto.',
      source: 'user_input',
      confidence: 'high',
    } as typeof raw.product;
    raw.variants[0] = {
      ...raw.variants[0],
      order: 2,
      source: 'image_analysis',
      confidence: 'high',
    } as (typeof raw.variants)[number];
    raw.presentations[0] = {
      ...raw.presentations[0],
      order: 3,
      principal: true,
      source: 'agent_inference',
      confidence: 'medium',
    } as (typeof raw.presentations)[number];
    const result = validator.validateWithSnapshot(raw, snapshot);
    expect(result.ok).toBe(true);
    expect(result.proposal?.product.brand).toBe('Trinity');
    expect(result.proposal?.product.description).toBe('Descripción ampliada del producto.');
    expect(result.proposal?.product.source).toBe('user_input');
    expect(result.proposal?.product.confidence).toBe('high');
    expect(result.proposal?.variants[0].order).toBe(2);
    expect(result.proposal?.variants[0].source).toBe('image_analysis');
    expect(result.proposal?.presentations[0].order).toBe(3);
    expect(result.proposal?.presentations[0].principal).toBe(true);
    expect(result.proposal?.presentations[0].source).toBe('agent_inference');
  });

  it('limita la cantidad de atributos', () => {
    const raw = structuredClone(validRaw);
    raw.attributes = Array.from({ length: 51 }, (_, index) => ({
      ...structuredClone(validRaw.attributes[0]),
      name: `Atributo ${index}`,
    }));
    const result = validator.validateWithSnapshot(raw, snapshot);
    expect(result.ok).toBe(false);
    expect(result.errors.join(' ')).toContain('máximo');
  });
});
