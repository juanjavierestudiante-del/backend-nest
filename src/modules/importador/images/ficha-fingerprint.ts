import type {
  ProposalAttribute,
  ProposalDifferentiator,
  ProposalPresentation,
  ProposalStatus,
  ProposalValue,
  ProposalVariant,
  StructuredProposal,
} from '../importador.types.js';
import { canonicalizeJson, hashCanonicalPayload } from './canonical-json.js';

export const FICHA_FINGERPRINT_VERSION = 'ficha-v1';

export interface FingerprintProductData {
  name: string;
  shortDescription: string;
  brand: string;
  description: string;
  category: {
    name: string;
    slug: string;
    idCategoria: number | null;
    idCategoriaPadre: number | null;
    status: ProposalStatus;
  };
  status: ProposalStatus;
}

export interface FingerprintAttributeData {
  name: string;
  value: ProposalValue;
  type: ProposalAttribute['type'];
  status: ProposalStatus;
}

export interface FingerprintVariantData {
  name: string;
  /** El orden de los diferenciadores es significativo para la presentación. */
  differentiators: Array<{ attribute: string; value: ProposalValue }>;
  order: number | null;
  status: ProposalStatus;
}

export interface FingerprintPresentationData {
  name: string;
  unitsReference: number | null;
  minimum: number | null;
  step: number | null;
  order: number | null;
  principal: boolean;
  status: ProposalStatus;
}

/**
 * Datos comercialmente relevantes de la ficha.
 *
 * Orden significativo (se conserva):
 * - attributes[]: orden de presentación de atributos secundarios.
 * - variants[]: orden de presentación de variantes/colores.
 * - variants[].differentiators[]: orden de atributos de cada variante.
 * - presentations[]: orden de presentación de presentaciones.
 *
 * Solo se ordenan claves de objeto durante la serialización canónica.
 * No se ordenan alfabéticamente estas colecciones.
 */
export interface FichaFingerprintData {
  product: FingerprintProductData;
  variantAxis: {
    attributeName: string;
    noVariantsConfirmed: boolean;
    status: ProposalStatus;
  };
  attributes: FingerprintAttributeData[];
  variants: FingerprintVariantData[];
  presentations: FingerprintPresentationData[];
}

/**
 * Alias histórico: serialización canónica de objetos con claves ordenadas.
 * Las colecciones con orden significativo se pasan tal cual y conservan su
 * orden. `undefined` se normaliza a `null` dentro de arreglos y se omite en
 * propiedades de objeto.
 */
export function canonicalizeForFingerprint(value: unknown): string {
  return canonicalizeJson(value);
}

export function computeFichaFingerprint(data: FichaFingerprintData): string {
  return `sha256:${hashCanonicalPayload(FICHA_FINGERPRINT_VERSION, data)}`;
}

function normalizeNullableText(value: string | null | undefined): string {
  return value ?? '';
}

function normalizeProductName(product: StructuredProposal['product']): string {
  const edited = product.editedName;
  if (edited !== undefined && edited !== null) return edited;
  return product.name ?? '';
}

function normalizeProductDescription(product: StructuredProposal['product']): string {
  const edited = product.editedShortDescription;
  if (edited !== undefined && edited !== null) return edited;
  return product.shortDescription ?? '';
}

function normalizeProposalValue(value: ProposalValue | undefined): ProposalValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') {
    return value.trim() === '' ? null : value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('No se puede calcular fingerprint de un valor numérico no finito.');
    }
    return value;
  }
  return value;
}

function effectiveAttributeName(attribute: ProposalAttribute): string {
  const edited = attribute.editedName;
  if (edited !== undefined && edited !== null) return edited;
  return attribute.name ?? '';
}

function effectiveAttributeValue(attribute: ProposalAttribute): ProposalValue {
  const edited = attribute.editedValue;
  if (edited !== undefined && edited !== null) {
    return normalizeProposalValue(edited);
  }
  return normalizeProposalValue(attribute.value);
}

function effectiveDifferentiators(
  variant: ProposalVariant,
): Array<{ attribute: string; value: ProposalValue }> {
  const source: ProposalDifferentiator[] =
    variant.editedDifferentiators ?? variant.differentiators ?? [];
  return source.map((diff) => ({
    attribute: diff.attribute ?? '',
    value: normalizeProposalValue(diff.value),
  }));
}

function effectivePresentation(
  presentation: ProposalPresentation,
): FingerprintPresentationData {
  return {
    name: presentation.name ?? '',
    unitsReference: presentation.unitsReference ?? null,
    minimum: presentation.minimum ?? null,
    step: presentation.step ?? null,
    order: presentation.order ?? null,
    principal: presentation.principal === true,
    status: presentation.status,
  };
}

function effectiveProductBrand(product: StructuredProposal['product']): string {
  const edited = product.editedBrand;
  if (edited !== undefined && edited !== null) return edited;
  return product.brand ?? '';
}

function effectiveProductDescription(product: StructuredProposal['product']): string {
  const edited = product.editedDescription;
  if (edited !== undefined && edited !== null) return edited;
  return product.description ?? '';
}

export function buildFichaFingerprintData(
  proposal: StructuredProposal,
): FichaFingerprintData {
  const product = proposal.product;
  return {
    product: {
      name: normalizeProductName(product),
      shortDescription: normalizeProductDescription(product),
      brand: effectiveProductBrand(product),
      description: effectiveProductDescription(product),
      category: {
        name: normalizeNullableText(product.category?.name),
        slug: normalizeNullableText(product.category?.slug),
        idCategoria: product.category?.idCategoria ?? null,
        idCategoriaPadre: product.category?.idCategoriaPadre ?? null,
        status: product.category?.status ?? 'needs_confirmation',
      },
      status: product.status,
    },
    variantAxis: {
      attributeName: proposal.variantAxis?.attributeName ?? '',
      noVariantsConfirmed: proposal.variantAxis?.noVariantsConfirmed === true,
      status: proposal.variantAxis?.status ?? 'needs_confirmation',
    },
    attributes: (proposal.attributes ?? []).map((attribute) => ({
      name: effectiveAttributeName(attribute),
      value: effectiveAttributeValue(attribute),
      type: attribute.type,
      status: attribute.status,
    })),
    variants: (proposal.variants ?? []).map((variant) => ({
      name: variant.editedName ?? variant.name ?? '',
      differentiators: effectiveDifferentiators(variant),
      order: variant.order ?? null,
      status: variant.status,
    })),
    presentations: (proposal.presentations ?? []).map(effectivePresentation),
  };
}

export function computeStructuredProposalFingerprint(
  proposal: StructuredProposal,
): string {
  return computeFichaFingerprint(buildFichaFingerprintData(proposal));
}
