import type { StructuredProposal } from '../importador.types.js';
import { normalizeKey } from './proposal.utils.js';
import { ProposalMergeService } from './proposal-merge.service.js';

const now = new Date().toISOString();

function proposal(overrides: Partial<StructuredProposal> = {}): StructuredProposal {
  return {
    schemaVersion: '1.0',
    generatedAt: now,
    sourceMessageId: null,
    product: {
      name: 'Vasos descartables',
      shortDescription: 'Vasos rojos.',
      editedName: null,
      editedShortDescription: null,
      category: {
        name: 'Vasos Descartables',
        slug: 'vasos-descartables',
        idCategoria: 20,
        exists: true,
        status: 'proposed',
        mergeStatus: 'new',
        reason: 'Categoría hoja.',
        dependency: null,
      },
      reason: 'Propuesta inicial.',
      status: 'proposed',
      mergeStatus: 'new',
      pendingSuggestion: null,
    },
    variantAxis: {
      attributeName: 'Color',
      attributeExists: true,
      catalogAttributeId: 1,
      reason: 'Color como eje.',
      status: 'proposed',
      mergeStatus: 'new',
    },
    attributes: [
      {
        id: 'attr_color',
        name: 'Color',
        value: 'Rojo',
        type: 'TEXTO',
        status: 'proposed',
        confidence: 'high',
        source: 'image_analysis',
        reason: 'Visible.',
        existing: true,
        attributeExists: true,
        valueExists: true,
        attributeActive: true,
        valueActive: true,
        catalogAttributeId: 1,
        catalogValueId: 11,
        catalogAttributeName: 'Color',
        typeMismatch: false,
        editedName: null,
        editedValue: null,
        pendingSuggestion: null,
        mergeStatus: 'new',
        createdAt: now,
        updatedAt: now,
      },
    ],
    variants: [
      {
        id: 'var_rojo',
        name: 'Rojo',
        differentiators: [
          {
            attribute: 'Color',
            value: 'Rojo',
            attributeExists: true,
            valueExists: true,
            catalogAttributeId: 1,
            catalogValueId: 11,
            typeMismatch: false,
          },
        ],
        reason: 'Visible.',
        status: 'proposed',
        mergeStatus: 'new',
        complete: true,
        missing: [],
        editedName: null,
        editedDifferentiators: null,
        pendingSuggestion: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    presentations: [],
    unknowns: [],
    validation: { valid: true, errors: [], warnings: [], checkedAt: now },
    ...overrides,
  };
}

function clone(value: StructuredProposal): StructuredProposal {
  return structuredClone(value);
}

describe('ProposalMergeService', () => {
  const merger = new ProposalMergeService();

  it('conserva un atributo aceptado y marca el nuevo valor como conflicto', () => {
    const existing = proposal();
    existing.attributes[0].status = 'accepted';
    const incoming = clone(proposal());
    incoming.attributes[0].value = 'Azul';
    incoming.attributes[0].catalogValueId = 12;
    incoming.attributes[0].reason = 'Nueva foto.';

    const result = merger.merge(existing, incoming);
    const colors = result.proposal.attributes.filter(
      (item) => normalizeKey(item.name) === normalizeKey('Color'),
    );
    expect(colors).toHaveLength(1);
    const accepted = colors[0];
    expect(accepted?.value).toBe('Rojo');
    expect(accepted?.status).toBe('accepted');
    expect(accepted?.mergeStatus).toBe('conflict');
    expect(accepted?.pendingSuggestion?.value).toBe('Azul');
    expect(result.warnings.some((warning) => warning.includes('distinto'))).toBe(true);
  });

  it('conserva un atributo editado por el usuario', () => {
    const existing = proposal();
    existing.attributes[0].status = 'edited';
    existing.attributes[0].editedValue = 'Rojo intenso';
    const incoming = copyIncoming('Rojo');
    const result = merger.merge(existing, incoming);
    const attribute = result.proposal.attributes.find((item) => item.id === 'attr_color');
    expect(attribute?.status).toBe('edited');
    expect(attribute?.editedValue).toBe('Rojo intenso');
    expect(attribute?.mergeStatus).toBe('conflict');
    expect(attribute?.pendingSuggestion?.value).toBe('Rojo');
  });

  it('conserva un atributo rechazado', () => {
    const existing = proposal();
    existing.attributes[0].status = 'rejected';
    const incoming = copyIncoming('Rojo');
    const result = merger.merge(existing, incoming);
    const attribute = result.proposal.attributes.find((item) => item.id === 'attr_color');
    expect(attribute?.status).toBe('rejected');
    expect(attribute?.mergeStatus).toBe('unchanged');
  });

  it('actualiza una propuesta no decidida en lugar de duplicarla', () => {
    const existing = proposal();
    const incoming = clone(proposal());
    incoming.attributes[0].confidence = 'medium';
    incoming.attributes[0].reason = 'Nueva observación.';
    const result = merger.merge(existing, incoming);
    const matches = result.proposal.attributes.filter((item) => item.name === 'Color');
    expect(matches).toHaveLength(1);
    expect(matches[0].mergeStatus).toBe('updated');
    expect(matches[0].confidence).toBe('medium');
  });

  it('conserva una variante aceptada y guarda la sugerencia en conflicto', () => {
    const existing = proposal();
    existing.variants[0].status = 'accepted';
    const incoming = clone(proposal());
    incoming.variants[0].differentiators[0].value = 'Azul';
    incoming.variants[0].reason = 'Nueva foto.';
    const result = merger.merge(existing, incoming);
    const variant = result.proposal.variants.find((item) => item.id === 'var_rojo');
    expect(variant?.status).toBe('accepted');
    expect(variant?.mergeStatus).toBe('conflict');
    expect(variant?.pendingSuggestion?.differentiators[0].value).toBe('Azul');
  });

  it('agrega variantes nuevas sin borrar las anteriores', () => {
    const existing = proposal();
    existing.variants[0].status = 'accepted';
    const incoming = clone(proposal());
    incoming.variants.push({
      ...clone(proposal()).variants[0],
      id: 'var_azul',
      name: 'Azul',
      differentiators: [
        {
          attribute: 'Color',
          value: 'Azul',
          attributeExists: true,
          valueExists: true,
          catalogAttributeId: 1,
          catalogValueId: 12,
          typeMismatch: false,
        },
      ],
      status: 'proposed',
      mergeStatus: 'new',
    });
    const result = merger.merge(existing, incoming);
    expect(result.proposal.variants).toHaveLength(2);
    expect(result.proposal.variants.some((item) => item.id === 'var_rojo')).toBe(true);
    expect(result.proposal.variants.some((item) => item.name === 'Azul')).toBe(true);
  });

  it('conserva el producto aceptado y expone la sugerencia en conflicto', () => {
    const existing = proposal();
    existing.product.status = 'accepted';
    const incoming = clone(proposal());
    incoming.product.name = 'Vasos descartables premium';
    const result = merger.merge(existing, incoming);
    expect(result.proposal.product.name).toBe('Vasos descartables');
    expect(result.proposal.product.mergeStatus).toBe('conflict');
    expect(result.proposal.product.pendingSuggestion?.name).toBe(
      'Vasos descartables premium',
    );
  });

  it('devuelve la propuesta nueva si no hay estado previo', () => {
    const incoming = proposal();
    const result = merger.merge(null, incoming);
    expect(result.proposal).toEqual(incoming);
  });

  it('no duplica Material cuando pasa de null a Látex', () => {
    const existing = proposal();
    existing.attributes[0] = {
      ...existing.attributes[0],
      name: 'Material',
      value: null,
      status: 'needs_confirmation',
    };
    const incoming = clone(proposal());
    incoming.attributes[0] = {
      ...incoming.attributes[0],
      id: 'attr_material_new',
      name: 'Material',
      value: 'Látex',
      status: 'proposed',
    };
    const result = merger.merge(existing, incoming);
    const materials = result.proposal.attributes.filter(
      (item) => normalizeKey(item.name) === 'material',
    );
    expect(materials).toHaveLength(1);
    expect(materials[0].value).toBe('Látex');
    expect(materials[0].id).toBe('attr_color');
    expect(materials[0].status).toBe('needs_confirmation');
  });

  it('no genera conflicto cuando la propuesta coincide con el nombre original', () => {
    const existing = proposal();
    const incoming = clone(proposal());
    const result = merger.merge(existing, incoming);
    expect(result.proposal.product.mergeStatus).toBe('updated');
    expect(result.proposal.product.pendingSuggestion).toBeNull();
  });

  it('conserva un producto editado cuando la nueva propuesta coincide con el valor efectivo', () => {
    const existing = proposal();
    existing.product.name = 'Globos rojos';
    existing.product.editedName = 'Globos rojos revisados';
    existing.product.status = 'edited';
    const incoming = clone(proposal());
    incoming.product.name = '  Globos rojos revisados  ';

    const result = merger.merge(existing, incoming);
    expect(result.proposal.product.name).toBe('Globos rojos');
    expect(result.proposal.product.editedName).toBe('Globos rojos revisados');
    expect(result.proposal.product.mergeStatus).toBe('unchanged');
    expect(result.proposal.product.pendingSuggestion).toBeNull();
  });

  it('conserva una sugerencia pendiente distinta al regenerar', () => {
    const existing = proposal();
    existing.product.status = 'edited';
    existing.product.editedName = 'Globos rojos revisados';
    existing.product.pendingSuggestion = {
      name: 'Globos premium',
      shortDescription: null,
      category: existing.product.category,
      reason: 'Sugerencia anterior',
    };
    existing.product.mergeStatus = 'conflict';
    const incoming = clone(proposal());
    incoming.product.name = 'Globos rojos revisados';

    const result = merger.merge(existing, incoming);
    expect(result.proposal.product.pendingSuggestion?.name).toBe('Globos premium');
    expect(result.proposal.product.mergeStatus).toBe('conflict');
    expect(result.proposal.product.editedName).toBe('Globos rojos revisados');
  });

  it('consolida incógnitas semánticamente equivalentes sin perder su redacción', () => {
    const existing = proposal();
    existing.unknowns = [
      {
        id: 'unk_surtido',
        field: '¿Se vende surtido rojo+azul?',
        reason: 'Falta confirmar.',
        status: 'unknown',
        relatedFields: [],
      },
    ];
    const incoming = clone(proposal());
    incoming.unknowns = [
      {
        id: 'unk_surtido_2',
        field: '¿Se comercializa como surtido azul + rojo?',
        reason: 'Otra redacción.',
        status: 'needs_confirmation',
        relatedFields: [],
      },
      {
        id: 'unk_paquete',
        field: '¿Cuántos globos contiene el paquete?',
        reason: 'Dato distinto.',
        status: 'unknown',
        relatedFields: [],
      },
    ];

    const result = merger.merge(existing, incoming);
    expect(result.proposal.unknowns).toHaveLength(2);
    expect(result.proposal.unknowns[0].id).toBe('unk_surtido');
    expect(result.proposal.unknowns[0].relatedFields).toContain(
      '¿Se comercializa como surtido azul + rojo?',
    );
    expect(result.proposal.unknowns.some((item) => item.field.includes('paquete'))).toBe(true);
  });

  it('regenera solo la sección solicitada sin tocar las demás', () => {
    const existing = proposal();
    existing.attributes[0].status = 'accepted';
    existing.product.status = 'accepted';
    existing.variantAxis.status = 'accepted';
    existing.variants[0].status = 'accepted';
    const incoming = clone(proposal());
    incoming.product.name = 'Vasos térmicos';
    incoming.product.shortDescription = 'Nueva descripción.';
    incoming.attributes[0].value = 'Azul';
    incoming.variantAxis.attributeName = 'Tamaño';
    incoming.variants[0].id = 'var_azul_rempl';
    incoming.variants[0].name = 'Azul';
    incoming.presentations = [
      {
        id: 'pres_1',
        name: 'Caja x 10',
        unitsReference: 10,
        minimum: 10,
        step: 10,
        reason: 'Nueva presentación.',
        status: 'proposed',
        mergeStatus: 'new',
        complete: true,
        missing: [],
        createdAt: now,
        updatedAt: now,
      },
    ];

    const productOnly = merger.mergeSection(existing, incoming, 'product');
    expect(productOnly.proposal.attributes).toEqual(existing.attributes);
    expect(productOnly.proposal.variantAxis).toEqual(existing.variantAxis);
    expect(productOnly.proposal.variants).toEqual(existing.variants);
    expect(productOnly.proposal.presentations).toEqual(existing.presentations);
    expect(productOnly.proposal.product.mergeStatus).toBe('conflict');
    expect(productOnly.proposal.product.pendingSuggestion?.name).toBe('Vasos térmicos');
    expect(productOnly.proposal.product.name).toBe('Vasos descartables');

    const presentationsOnly = merger.mergeSection(existing, incoming, 'presentations');
    expect(presentationsOnly.proposal.product).toEqual(existing.product);
    expect(presentationsOnly.proposal.attributes).toEqual(existing.attributes);
    expect(presentationsOnly.proposal.variants).toEqual(existing.variants);
    expect(presentationsOnly.proposal.presentations[0].name).toBe('Caja x 10');

    const colorsOnly = merger.mergeSection(existing, incoming, 'colors');
    expect(colorsOnly.proposal.variantAxis).toEqual(existing.variantAxis);
    expect(colorsOnly.proposal.product).toEqual(existing.product);
    expect(colorsOnly.proposal.attributes).toEqual(existing.attributes);
    expect(colorsOnly.proposal.presentations).toEqual(existing.presentations);
    const preserved = colorsOnly.proposal.variants.find((item) => item.id === 'var_rojo');
    expect(preserved?.status).toBe('accepted');
    expect(preserved?.name).toBe('Rojo');
    expect(preserved?.mergeStatus).toBe('unchanged');
    const added = colorsOnly.proposal.variants.find((item) => item.name === 'Azul');
    expect(added?.mergeStatus).toBe('new');
  });

  it('protege eje y presentaciones decididas y muestra sugerencias en conflicto', () => {
    const existing = proposal();
    existing.variantAxis.status = 'accepted';
    existing.variantAxis.attributeName = 'Color';
    existing.variantAxis.pendingSuggestion = null;
    existing.presentations = [
      {
        id: 'pres_1',
        name: 'Unidad',
        unitsReference: 1,
        minimum: 1,
        step: 1,
        reason: 'Confirmada.',
        status: 'accepted',
        mergeStatus: 'unchanged',
        complete: true,
        missing: [],
        order: 1,
        principal: true,
        pendingSuggestion: null,
        createdAt: now,
        updatedAt: now,
      },
    ];
    const incoming = clone(proposal());
    incoming.variantAxis.attributeName = 'Tamaño';
    incoming.variantAxis.reason = 'Eje distinto.';
    incoming.presentations = [
      {
        id: 'pres_in',
        name: 'Unidad',
        unitsReference: 10,
        minimum: 10,
        step: 10,
        reason: 'Cambio sugerido.',
        status: 'proposed',
        mergeStatus: 'new',
        complete: true,
        missing: [],
        order: 1,
        principal: true,
        pendingSuggestion: null,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const result = merger.merge(existing, incoming);
    expect(result.proposal.variantAxis.attributeName).toBe('Color');
    expect(result.proposal.variantAxis.status).toBe('accepted');
    expect(result.proposal.variantAxis.mergeStatus).toBe('conflict');
    expect(result.proposal.variantAxis.pendingSuggestion).toMatchObject({
      attributeName: 'Tamaño',
      noVariantsConfirmed: false,
    });
    expect(result.proposal.presentations).toHaveLength(1);
    expect(result.proposal.presentations[0].name).toBe('Unidad');
    expect(result.proposal.presentations[0].unitsReference).toBe(1);
    expect(result.proposal.presentations[0].mergeStatus).toBe('conflict');
    expect(result.proposal.presentations[0].pendingSuggestion?.unitsReference).toBe(10);
  });

  it('detecta cambio de orden comercial en variantes decididas sin sobrescribirlas', () => {
    const existing = proposal();
    existing.variants[0].status = 'accepted';
    existing.variants[0].order = 1;
    const incoming = clone(proposal());
    incoming.variants[0].order = 2;
    incoming.variants[0].reason = 'Reordenado.';
    const result = merger.mergeSection(existing, incoming, 'variants');
    expect(result.proposal.variants[0].order).toBe(1);
    expect(result.proposal.variants[0].status).toBe('accepted');
    expect(result.proposal.variants[0].mergeStatus).toBe('conflict');
    expect(result.proposal.variants[0].pendingSuggestion?.order).toBe(2);
  });

  it('actualiza orden en variante no decidida', () => {
    const existing = proposal();
    existing.variants[0].order = 1;
    const incoming = clone(proposal());
    incoming.variants[0].order = 3;
    const result = merger.mergeSection(existing, incoming, 'variants');
    expect(result.proposal.variants[0].order).toBe(3);
    expect(result.proposal.variants[0].mergeStatus).toBe('updated');
  });

  it.each(['accepted', 'edited', 'rejected'] as const)(
    'protege categoría %s con producto no decidido en regeneración completa y parcial',
    (categoryStatus) => {
      const existing = proposal();
      existing.product.status = 'proposed';
      existing.product.category.status = categoryStatus;
      existing.product.category.name = 'Vasos Descartables';
      existing.product.category.slug = 'vasos-descartables';
      existing.product.category.reason = 'Decisión humana de categoría.';
      const incoming = clone(proposal());
      incoming.product.name = 'Producto IA';
      incoming.product.category.name = 'Globos de Fiesta';
      incoming.product.category.slug = 'globos-de-fiesta';
      incoming.product.category.idCategoria = 99;
      incoming.product.category.reason = 'Otra categoría IA.';

      const full = merger.merge(existing, incoming);
      const partial = merger.mergeSection(existing, incoming, 'product');

      for (const result of [full.proposal, partial.proposal]) {
        expect(result.product.name).toBe('Producto IA');
        expect(result.product.category.name).toBe('Vasos Descartables');
        expect(result.product.category.slug).toBe('vasos-descartables');
        expect(result.product.category.idCategoria).toBe(20);
        expect(result.product.category.status).toBe(categoryStatus);
        expect(result.product.category.reason).toBe('Decisión humana de categoría.');
        expect(result.product.category.mergeStatus).toBe('conflict');
        expect(result.product.category.pendingSuggestion?.name).toBe('Globos de Fiesta');
        expect(result.product.category.pendingSuggestion?.slug).toBe('globos-de-fiesta');
      }
      expect(
        [...full.warnings, ...partial.warnings].some((warning) =>
          warning.includes('categoría'),
        ),
      ).toBe(true);
    },
  );

  it.each(['accepted', 'edited', 'rejected'] as const)(
    'no sobrescribe categoría %s aunque la IA proponga la misma categoría',
    (categoryStatus) => {
      const existing = proposal();
      existing.product.status = 'proposed';
      existing.product.category.status = categoryStatus;
      const incoming = clone(proposal());
      incoming.product.category.name = existing.product.category.name;
      incoming.product.category.slug = existing.product.category.slug;

      for (const result of [
        merger.merge(existing, incoming).proposal,
        merger.mergeSection(existing, incoming, 'product').proposal,
      ]) {
        expect(result.product.category.status).toBe(categoryStatus);
        expect(result.product.category.name).toBe(existing.product.category.name);
        expect(result.product.category.mergeStatus).toBe('unchanged');
        expect(result.product.category.pendingSuggestion).toBeNull();
      }
    },
  );

  it('actualiza metadatos de generación solo cuando se regenera una sección', () => {
    const existing = proposal();
    existing.sourceMessageId = 'msg_old';
    const incoming = clone(proposal());
    incoming.generatedAt = '2030-05-05T12:00:00.000Z';
    incoming.sourceMessageId = 'msg_new';
    incoming.attributes[0].value = 'Azul';

    const result = merger.mergeSection(existing, incoming, 'attributes');
    expect(result.proposal.generatedAt).toBe('2030-05-05T12:00:00.000Z');
    expect(result.proposal.sourceMessageId).toBe('msg_new');
    expect(result.proposal.product).toEqual(existing.product);
    expect(result.proposal.variants).toEqual(existing.variants);
    expect(result.proposal.presentations).toEqual(existing.presentations);
  });

  it('es idempotente al repetir la misma propuesta', () => {
    const existing = proposal();
    existing.unknowns = [
      {
        id: 'unk_1',
        field: '¿Cuál es el material?',
        reason: 'Falta.',
        status: 'unknown',
        relatedFields: [],
      },
    ];
    existing.attributes[0].status = 'accepted';
    const first = merger.merge(existing, clone(proposal()));
    const second = merger.merge(first.proposal, clone(proposal()));
    expect(second.proposal.attributes).toHaveLength(first.proposal.attributes.length);
    expect(second.proposal.unknowns).toHaveLength(first.proposal.unknowns.length);
    expect(second.proposal.attributes[0].status).toBe('accepted');
    expect(second.proposal.attributes[0].value).toBe('Rojo');
  });
});

function copyIncoming(value: string): StructuredProposal {
  const incoming = clone(proposal());
  incoming.attributes[0].value = value;
  incoming.attributes[0].editedValue = null;
  return incoming;
}
