import type { StructuredProposal } from '../importador.types.js';
import {
  buildFichaFingerprintData,
  canonicalizeForFingerprint,
  computeFichaFingerprint,
  computeStructuredProposalFingerprint,
} from './ficha-fingerprint.js';

function baseProposal(): StructuredProposal {
  const now = '2026-01-01T00:00:00.000Z';
  return {
    schemaVersion: '1.0',
    generatedAt: now,
    sourceMessageId: 'msg_1',
    product: {
      name: 'Globo estrella',
      shortDescription: 'Globo decorativo',
      editedName: null,
      editedShortDescription: null,
      category: {
        name: 'Globos',
        slug: 'globos',
        idCategoria: 10,
        exists: true,
        status: 'accepted',
        mergeStatus: 'unchanged',
        reason: null,
        dependency: null,
      },
      reason: 'Datos del usuario',
      status: 'accepted',
      mergeStatus: 'unchanged',
      pendingSuggestion: null,
    },
    variantAxis: {
      attributeName: 'Color',
      attributeExists: true,
      catalogAttributeId: 1,
      reason: 'Color',
      status: 'accepted',
      mergeStatus: 'unchanged',
    },
    attributes: [
      {
        id: 'attr_1',
        name: 'Material',
        value: 'Látex',
        type: 'TEXTO',
        status: 'accepted',
        confidence: 'high',
        source: 'catalog',
        reason: '',
        existing: true,
        attributeExists: true,
        valueExists: true,
        attributeActive: true,
        valueActive: true,
        catalogAttributeId: 2,
        catalogValueId: 20,
        catalogAttributeName: 'Material',
        typeMismatch: false,
        editedName: null,
        editedValue: null,
        pendingSuggestion: null,
        mergeStatus: 'unchanged',
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'attr_2',
        name: 'Tamaño',
        value: '30 cm',
        type: 'TEXTO',
        status: 'proposed',
        confidence: 'medium',
        source: 'agent_inference',
        reason: 'Estimado',
        existing: false,
        attributeExists: false,
        valueExists: false,
        attributeActive: false,
        valueActive: false,
        catalogAttributeId: null,
        catalogValueId: null,
        catalogAttributeName: null,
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
        id: 'var_1',
        name: 'Rojo',
        differentiators: [{ attribute: 'Color', value: 'Rojo', attributeExists: true, valueExists: true, catalogAttributeId: 1, catalogValueId: 11, typeMismatch: false }],
        reason: '',
        status: 'accepted',
        mergeStatus: 'unchanged',
        complete: true,
        missing: [],
        editedName: null,
        editedDifferentiators: null,
        pendingSuggestion: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'var_2',
        name: 'Dorado',
        differentiators: [{ attribute: 'Color', value: 'Dorado', attributeExists: true, valueExists: true, catalogAttributeId: 1, catalogValueId: 12, typeMismatch: false }],
        reason: 'Solicitado por el usuario',
        status: 'accepted',
        mergeStatus: 'unchanged',
        complete: true,
        missing: [],
        editedName: null,
        editedDifferentiators: null,
        pendingSuggestion: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    presentations: [
      {
        id: 'pres_1',
        name: 'Unidad',
        unitsReference: 1,
        minimum: 1,
        step: 1,
        reason: '',
        status: 'accepted',
        mergeStatus: 'unchanged',
        complete: true,
        missing: [],
        createdAt: now,
        updatedAt: now,
      },
    ],
    unknowns: [],
    validation: {
      valid: true,
      errors: [],
      warnings: [],
      checkedAt: now,
    },
  };
}

describe('canonical ficha fingerprint', () => {
  it('canonicaliza objetos sin depender del orden de las claves', () => {
    const a = { z: 1, a: { y: true, x: 'valor' }, m: [1, null, 'x'] };
    const b = { m: [1, null, 'x'], a: { x: 'valor', y: true }, z: 1 };
    expect(canonicalizeForFingerprint(a)).toBe(canonicalizeForFingerprint(b));
    expect(computeFichaFingerprint(buildFichaFingerprintData(baseProposal()))).toMatch(
      /^sha256:[0-9a-f]{64}$/,
    );
  });

  it('es independiente de timestamps, IDs de fila y número de revisión externo', () => {
    const base = baseProposal();
    const changedVolatile: StructuredProposal = {
      ...base,
      generatedAt: '2026-12-31T23:59:59.000Z',
      sourceMessageId: 'msg_other',
      product: { ...base.product, reason: 'Otro motivo', mergeStatus: 'updated' },
      attributes: base.attributes.map((attribute) => ({
        ...attribute,
        id: `${attribute.id}_other`,
        createdAt: '2026-02-02T00:00:00.000Z',
        updatedAt: '2026-02-02T00:00:00.000Z',
        mergeStatus: 'updated',
      })),
      validation: { ...base.validation, checkedAt: '2026-03-03T00:00:00.000Z' },
    } as StructuredProposal;
    const withExternalRevision = {
      ...changedVolatile,
      revision: 42,
    } as StructuredProposal & { revision: number };

    expect(computeStructuredProposalFingerprint(changedVolatile)).toBe(
      computeStructuredProposalFingerprint(base),
    );
    expect(computeStructuredProposalFingerprint(withExternalRevision)).toBe(
      computeStructuredProposalFingerprint(base),
    );
  });

  it('cambia cuando cambia un dato relevante de la ficha', () => {
    const base = baseProposal();
    const renamed: StructuredProposal = {
      ...base,
      product: { ...base.product, editedName: 'Globo estrella premium' },
    };
    const editedAttribute: StructuredProposal = {
      ...base,
      attributes: base.attributes.map((attribute, index) =>
        index === 1 ? { ...attribute, editedValue: '40 cm' } : attribute,
      ),
    };
    const extraVariant: StructuredProposal = {
      ...base,
      variants: [
        ...base.variants,
        {
          ...base.variants[0],
          id: 'var_3',
          name: 'Plateado',
          differentiators: [{ ...base.variants[0].differentiators[0], value: 'Plateado' }],
        },
      ],
    };

    expect(computeStructuredProposalFingerprint(renamed)).not.toBe(
      computeStructuredProposalFingerprint(base),
    );
    expect(computeStructuredProposalFingerprint(editedAttribute)).not.toBe(
      computeStructuredProposalFingerprint(base),
    );
    expect(computeStructuredProposalFingerprint(extraVariant)).not.toBe(
      computeStructuredProposalFingerprint(base),
    );
  });

  it('conserva orden comercial de atributos, variantes, diferentes y presentaciones', () => {
    const base = baseProposal();
    const reorderedAttributes: StructuredProposal = {
      ...base,
      attributes: [...base.attributes].reverse(),
    };
    const reorderedVariants: StructuredProposal = {
      ...base,
      variants: [...base.variants].reverse(),
    };
    const baseFingerprint = computeStructuredProposalFingerprint(base);
    expect(computeStructuredProposalFingerprint(reorderedAttributes)).not.toBe(
      baseFingerprint,
    );
    expect(computeStructuredProposalFingerprint(reorderedVariants)).not.toBe(
      baseFingerprint,
    );

    const differentiatorOrderBase = baseProposal();
    differentiatorOrderBase.variants[0].differentiators = [
      ...differentiatorOrderBase.variants[0].differentiators,
      {
        attribute: 'Acabado',
        value: 'Brillante',
        attributeExists: false,
        valueExists: false,
        catalogAttributeId: null,
        catalogValueId: null,
        typeMismatch: false,
      },
    ];
    const differentiatorOrderChanged: StructuredProposal = {
      ...differentiatorOrderBase,
      variants: differentiatorOrderBase.variants.map((variant, index) =>
        index === 0
          ? { ...variant, differentiators: [...variant.differentiators].reverse() }
          : variant,
      ),
    };
    expect(computeStructuredProposalFingerprint(differentiatorOrderChanged)).not.toBe(
      computeStructuredProposalFingerprint(differentiatorOrderBase),
    );

    const presentationOrderBase = baseProposal();
    presentationOrderBase.presentations = [
      ...presentationOrderBase.presentations,
      {
        ...presentationOrderBase.presentations[0],
        id: 'pres_2',
        name: 'Docena',
        unitsReference: 12,
        minimum: 12,
        step: 12,
      },
    ];
    const presentationOrderChanged: StructuredProposal = {
      ...presentationOrderBase,
      presentations: [...presentationOrderBase.presentations].reverse(),
    };
    expect(computeStructuredProposalFingerprint(presentationOrderChanged)).not.toBe(
      computeStructuredProposalFingerprint(presentationOrderBase),
    );
  });

  it('incluye marca, descripción, sin variantes, orden y principal en el fingerprint', () => {
    const base = baseProposal();
    const baseFp = computeStructuredProposalFingerprint(base);

    const withBrand: StructuredProposal = {
      ...base,
      product: { ...base.product, editedBrand: 'Trinity' },
    };
    const withLongDescription: StructuredProposal = {
      ...base,
      product: { ...base.product, editedDescription: 'Globo resistente al agua.' },
    };
    const noVariants: StructuredProposal = {
      ...base,
      variantAxis: { ...base.variantAxis, noVariantsConfirmed: true },
    };
    const variantOrder: StructuredProposal = {
      ...base,
      variants: base.variants.map((variant, index) => ({
        ...variant,
        order: index + 5,
      })),
    };
    const presentationOrder: StructuredProposal = {
      ...base,
      presentations: base.presentations.map((presentation) => ({
        ...presentation,
        order: 1,
        principal: true,
      })),
    };

    for (const changed of [withBrand, withLongDescription, noVariants, variantOrder, presentationOrder]) {
      expect(computeStructuredProposalFingerprint(changed)).not.toBe(baseFp);
    }
    expect(
      computeStructuredProposalFingerprint(
        structuredClone({ ...withBrand, product: { ...withBrand.product, name: base.product.name } }),
      ),
    ).toBe(computeStructuredProposalFingerprint(withBrand));
  });

  it('normaliza null, undefined y valores editados de borradores anteriores', () => {
    const base = baseProposal();
    const missingEdited = {
      ...base,
      product: {
        ...base.product,
        name: null,
        editedName: undefined,
        shortDescription: undefined,
        category: { ...base.product.category, name: undefined, slug: null },
      },
      attributes: base.attributes.map((attribute, index) =>
        index === 0
          ? { ...attribute, editedValue: undefined, value: undefined }
          : { ...attribute, editedValue: undefined },
      ),
      variants: base.variants.map((variant) => ({
        ...variant,
        editedDifferentiators: undefined,
        differentiators: variant.differentiators.map((diff) => ({
          ...diff,
          value: undefined,
        })),
      })),
      presentations: base.presentations.map((presentation) => ({
        ...presentation,
        unitsReference: undefined,
      })),
    } as unknown as StructuredProposal;

    expect(() => computeStructuredProposalFingerprint(missingEdited)).not.toThrow();
    const fingerprint = computeStructuredProposalFingerprint(missingEdited);
    expect(fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(
      canonicalizeForFingerprint({ a: undefined, b: [undefined, null, ''] }),
    ).toBe('{"b":[null,null,""]}');
    expect(canonicalizeForFingerprint(undefined)).toBe('null');
    expect(canonicalizeForFingerprint({ b: 1, a: 2 })).toBe('{"a":2,"b":1}');
  });

  it('normaliza cadenas vacías de valores de atributo como ausencia frente a null', () => {
    const emptyString = baseProposal();
    emptyString.attributes[1].value = '';
    const nullValue = baseProposal();
    nullValue.attributes[1].value = null;
    expect(computeStructuredProposalFingerprint(emptyString)).toBe(
      computeStructuredProposalFingerprint(nullValue),
    );
  });
});
