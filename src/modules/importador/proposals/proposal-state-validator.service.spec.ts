import type { CatalogSnapshot } from './catalog-context.service.js';
import type { StructuredProposal } from '../importador.types.js';
import { ProposalStateValidatorService } from './proposal-state-validator.service.js';

const snapshot: CatalogSnapshot = {
  generatedAt: new Date().toISOString(),
  attributes: [
    {
      id: 3,
      name: 'Material',
      type: 'TEXTO',
      unit: null,
      visualType: 'text',
      active: true,
      values: [
        { id: 31, value: 'Látex', active: true },
        { id: 32, value: 'Plástico', active: true },
      ],
    },
  ],
  categories: [
    {
      id: 22,
      name: 'Látex Estándar',
      slug: 'latex-estandar',
      path: 'Globos > Látex Estándar',
      active: true,
      leaf: true,
    },
  ],
};

function proposal(): StructuredProposal {
  const now = new Date().toISOString();
  return {
    schemaVersion: '1.0',
    generatedAt: now,
    sourceMessageId: null,
    product: {
      name: 'Globos',
      shortDescription: null,
      editedName: null,
      editedShortDescription: null,
      category: {
        name: 'Látex Estándar',
        slug: 'latex-estandar',
        idCategoria: 22,
        exists: true,
        status: 'proposed',
        mergeStatus: 'new',
        reason: 'Categoría hoja.',
        dependency: null,
      },
      reason: 'Prueba.',
      status: 'proposed',
      mergeStatus: 'new',
      pendingSuggestion: null,
    },
    variantAxis: {
      attributeName: 'Color',
      attributeExists: true,
      catalogAttributeId: 1,
      reason: '',
      status: 'proposed',
      mergeStatus: 'new',
    },
    attributes: [
      {
        id: 'attr_material',
        name: 'Material',
        value: null,
        type: 'TEXTO',
        status: 'needs_confirmation',
        confidence: 'low',
        source: 'agent_inference',
        reason: 'Falta.',
        existing: false,
        attributeExists: true,
        valueExists: false,
        attributeActive: true,
        valueActive: false,
        catalogAttributeId: 3,
        catalogValueId: null,
        catalogAttributeName: 'Material',
        typeMismatch: false,
        editedName: null,
        editedValue: null,
        pendingSuggestion: null,
        mergeStatus: 'new',
        createdAt: now,
        updatedAt: now,
      },
    ],
    variants: [],
    presentations: [
      {
        id: 'pres_1',
        name: '10 unidades',
        unitsReference: 10,
        minimum: null,
        step: null,
        reason: '',
        status: 'needs_confirmation',
        mergeStatus: 'new',
        complete: false,
        missing: ['mínimo', 'salto'],
        createdAt: now,
        updatedAt: now,
      },
    ],
    unknowns: [],
    validation: { valid: true, errors: [], warnings: [], checkedAt: now },
  };
}

describe('ProposalStateValidatorService', () => {
  const service = new ProposalStateValidatorService({} as never);

  it('recalcula advertencias de presentación al corregir mínimo y salto', () => {
    const value = proposal();
    const before = service.recalculate(value, snapshot);
    expect(before.some((warning) => warning.includes('mínimo'))).toBe(true);

    value.presentations[0].minimum = 10;
    value.presentations[0].step = 10;
    value.presentations[0].complete = true;
    value.presentations[0].missing = [];
    const after = service.recalculate(value, snapshot);
    expect(after.some((warning) => warning.includes('presentación'))).toBe(false);
    expect(after.some((warning) => warning.includes('Material'))).toBe(true);
  });

  it('marca la categoría como dependiente de Material y se satisface al confirmarlo', () => {
    const value = proposal();
    service.recalculate(value, snapshot);
    expect(value.product.category.dependency?.expectedValue).toBe('Látex');
    expect(value.product.category.dependency?.satisfied).toBe(false);
    expect(value.product.category.status).toBe('needs_confirmation');

    value.attributes[0].value = 'Látex';
    value.attributes[0].valueExists = true;
    value.attributes[0].catalogValueId = 31;
    value.attributes[0].status = 'accepted';
    service.recalculate(value, snapshot);
    expect(value.product.category.dependency?.satisfied).toBe(true);
    expect(
      value.product.category.dependency?.reason,
    ).toContain('confirmado');
  });

  it('no crea dependencia si la categoría no contiene un valor de Material', () => {
    const value = proposal();
    value.product.category = {
      ...value.product.category,
      name: 'Globos de Fiesta',
      slug: 'globos-de-fiesta',
    };
    service.recalculate(value, snapshot);
    expect(value.product.category.dependency).toBeNull();
  });
});

describe('ProposalStateValidatorService dependencia con valor compuesto', () => {
  it('considera satisfecha Material = Papel Kraft para una categoría de Bolsas de Papel', () => {
    const catalogo = structuredClone(snapshot);
    catalogo.attributes[0].values.push({ id: 33, value: 'Papel', active: true });
    const value = proposal();
    value.product.category = {
      ...value.product.category,
      name: 'Bolsas de Papel',
      slug: 'bolsas-de-papel',
      idCategoria: null,
      exists: false,
      status: 'accepted',
    };
    value.attributes[0].value = 'Papel Kraft';
    value.attributes[0].status = 'accepted';
    value.attributes[0].attributeExists = true;
    value.attributes[0].valueExists = false;

    const service = new ProposalStateValidatorService({
      getSnapshot: async () => catalogo,
      getFreshSnapshot: async () => catalogo,
    } as never);
    service.recalculate(value, catalogo);

    expect(value.product.category.dependency?.expectedValue).toBe('Papel');
    expect(value.product.category.dependency?.satisfied).toBe(true);
  });
});
