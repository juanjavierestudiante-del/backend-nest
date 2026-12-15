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
