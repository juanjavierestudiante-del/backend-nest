import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  ProposalAttribute,
  ProposalCategory,
  ProposalConfidence,
  ProposalDifferentiator,
  ProposalPresentation,
  ProposalProduct,
  ProposalSource,
  ProposalType,
  ProposalUnknown,
  ProposalVariant,
  ProposalVariantAxis,
  StructuredProposal,
} from '../importador.types.js';
import {
  MAX_PROPOSAL_ATTRIBUTES,
  MAX_PROPOSAL_DIFFERENTIATORS,
  MAX_PROPOSAL_PRESENTATIONS,
  MAX_PROPOSAL_UNKNOWNS,
  MAX_PROPOSAL_VARIANTS,
  PROPOSAL_SCHEMA_VERSION,
  isNonEmptyProposalValue,
  isProposalConfidence,
  isProposalSource,
  isProposalStatus,
  isProposalType,
  isProposalValue,
  isRecord,
  normalizeKey,
  parseValueForType,
} from './proposal.utils.js';
import type { CatalogSnapshot } from './catalog-context.service.js';
import { CatalogContextService } from './catalog-context.service.js';

export interface ProposalValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  proposal: StructuredProposal | null;
}

@Injectable()
export class ProposalValidatorService {
  constructor(private readonly catalog: CatalogContextService) {}

  async validate(raw: unknown): Promise<ProposalValidationResult> {
    return this.validateWithSnapshot(raw, await this.catalog.getSnapshot());
  }

  validateWithSnapshot(raw: unknown, snapshot: CatalogSnapshot): ProposalValidationResult {
    const errors: string[] = [];
    const warnings: string[] = [];
    const pushError = (message: string): void => {
      if (errors.length < 30 && !errors.includes(message)) errors.push(message);
    };
    const pushWarning = (message: string): void => {
      if (warnings.length < 30 && !warnings.includes(message)) warnings.push(message);
    };

    if (!isRecord(raw)) {
      return { ok: false, errors: ['La propuesta debe ser un objeto JSON.'], warnings, proposal: null };
    }
    if (raw.version !== PROPOSAL_SCHEMA_VERSION) {
      return {
        ok: false,
        errors: [`Versión de contrato no soportada. Se esperaba "${PROPOSAL_SCHEMA_VERSION}".`],
        warnings,
        proposal: null,
      };
    }

    const productRaw = isRecord(raw.product) ? raw.product : null;
    if (!productRaw) pushError('Falta el objeto "product".');

    const name = this.readNullableText(productRaw?.name, 'product.name', 150, pushError);
    const shortDescription = this.readNullableText(
      productRaw?.shortDescription,
      'product.shortDescription',
      255,
      pushError,
    );
    const productReason = this.readText(
      productRaw?.reason,
      'product.reason',
      1000,
      true,
      pushError,
    );
    const brand = this.readNullableText(productRaw?.brand, 'product.brand', 100, pushError);
    const description = this.readNullableText(
      productRaw?.description,
      'product.description',
      3000,
      pushError,
    );

    const category = this.parseCategory(productRaw?.category, snapshot, pushError, pushWarning);
    const product: ProposalProduct = {
      name,
      shortDescription,
      editedName: null,
      editedShortDescription: null,
      brand,
      editedBrand: null,
      description,
      editedDescription: null,
      source: isProposalSource(productRaw?.source) ? productRaw.source : 'agent_inference',
      confidence: isProposalConfidence(productRaw?.confidence)
        ? productRaw.confidence
        : 'medium',
      category,
      reason: productReason ?? '',
      status: name || shortDescription ? 'proposed' : 'needs_confirmation',
      mergeStatus: 'new',
      pendingSuggestion: null,
    };

    const attributes = this.parseAttributes(raw.attributes, snapshot, pushError, pushWarning);
    const variantAxis = this.parseVariantAxis(
      raw.variantAxis,
      snapshot,
      pushWarning,
      pushError,
    );
    const variants = this.parseVariants(
      raw.variants,
      snapshot,
      variantAxis,
      pushError,
      pushWarning,
    );
    const presentations = this.parsePresentations(
      raw.presentations,
      pushError,
      pushWarning,
    );
    const unknowns = this.parseUnknowns(raw.unknowns, pushError);

    if (variants.length > 0 && !variantAxis.attributeName) {
      variantAxis.status = 'needs_confirmation';
      pushWarning('Hay variantes sugeridas pero no se definió el atributo principal (eje).');
    }
    if (attributes.length === 0 && variants.length === 0) {
      pushWarning('La propuesta no incluye atributos ni variantes.');
    }
    if (errors.length > 0) {
      return { ok: false, errors, warnings, proposal: null };
    }

    const now = new Date().toISOString();
    const proposal: StructuredProposal = {
      schemaVersion: PROPOSAL_SCHEMA_VERSION,
      generatedAt: now,
      sourceMessageId: null,
      product,
      variantAxis,
      attributes,
      variants,
      presentations,
      unknowns,
      validation: {
        valid: true,
        errors: [],
        warnings,
        checkedAt: now,
      },
    };
    return { ok: true, errors: [], warnings, proposal };
  }

  private parseCategory(
    raw: unknown,
    snapshot: CatalogSnapshot,
    pushError: (message: string) => void,
    pushWarning: (message: string) => void,
  ): ProposalCategory {
    if (raw === undefined || raw === null) {
      return {
        name: null,
        slug: null,
        idCategoria: null,
        exists: false,
        status: 'needs_confirmation',
        mergeStatus: 'new',
        reason: null,
        dependency: null,
        source: 'agent_inference',
        pendingSuggestion: null,
      };
    }
    if (!isRecord(raw)) {
      pushError('product.category debe ser un objeto o null.');
      return {
        name: null,
        slug: null,
        idCategoria: null,
        exists: false,
        status: 'needs_confirmation',
        mergeStatus: 'new',
        reason: null,
        dependency: null,
        source: 'agent_inference',
        pendingSuggestion: null,
      };
    }
    const name = this.readNullableText(raw.name, 'product.category.name', 100, pushError);
    const slug = this.readNullableText(raw.slug, 'product.category.slug', 150, pushError);
    const reason = this.readNullableText(raw.reason, 'product.category.reason', 500, pushError);
    const found = this.catalog.findLeafCategory(snapshot, name, slug);

    let requestedParentId: number | null = null;
    if (
      typeof raw.idCategoriaPadre === 'number' &&
      Number.isInteger(raw.idCategoriaPadre) &&
      raw.idCategoriaPadre >= 1
    ) {
      requestedParentId = raw.idCategoriaPadre;
    }
    const requestedParentName = this.readNullableText(
      raw.parentName,
      'product.category.parentName',
      150,
      pushError,
    );
    let parent: CatalogSnapshot['categories'][number] | null = null;
    if (!found) {
      if (requestedParentId !== null) {
        parent = snapshot.categories.find((item) => item.id === requestedParentId) ?? null;
        if (parent && !parent.active) {
          pushWarning(`La categoría padre "${parent.name}" está inactiva; elige otra.`);
          parent = null;
        }
      }
      if (!parent && requestedParentName) {
        const parentKey = normalizeKey(requestedParentName);
        parent =
          snapshot.categories.find(
            (item) =>
              normalizeKey(item.name) === parentKey ||
              normalizeKey(item.path) === parentKey,
          ) ?? null;
        if (parent && !parent.active) {
          pushWarning(`La categoría padre "${parent.name}" está inactiva; elige otra.`);
          parent = null;
        }
      }
      if (requestedParentName && !parent && !requestedParentId) {
        pushWarning(
          `La categoría padre "${requestedParentName}" no existe activa; la categoría nueva quedará como raíz.`,
        );
      }
    }

    if (!found && (name || slug)) {
      pushWarning(
        'La categoría sugerida no existe como categoría hoja activa; queda como categoría nueva pendiente de confirmación.',
      );
    }
    return {
      name,
      slug,
      idCategoria: found?.id ?? null,
      ...(found
        ? {}
        : {
            idCategoriaPadre: parent?.id ?? null,
            parentName: parent?.name ?? requestedParentName ?? null,
          }),
      exists: Boolean(found),
      status: found ? 'proposed' : 'needs_confirmation',
      mergeStatus: 'new',
      reason,
      dependency: null,
      source: found ? 'catalog' : 'agent_inference',
      pendingSuggestion: null,
    };
  }

  private parseVariantAxis(
    raw: unknown,
    snapshot: CatalogSnapshot,
    pushWarning: (message: string) => void,
    pushError: (message: string) => void,
  ): ProposalVariantAxis {
    if (raw === undefined || raw === null) {
      return {
        attributeName: null,
        attributeExists: false,
        catalogAttributeId: null,
        noVariantsConfirmed: false,
        source: 'agent_inference',
        confidence: 'medium',
        reason: 'No se definió un eje de variantes.',
        status: 'needs_confirmation',
        mergeStatus: 'new',
        pendingSuggestion: null,
      };
    }
    if (!isRecord(raw)) {
      return {
        attributeName: null,
        attributeExists: false,
        catalogAttributeId: null,
        noVariantsConfirmed: false,
        source: 'agent_inference',
        confidence: 'medium',
        reason: 'El eje de variantes no es válido.',
        status: 'needs_confirmation',
        mergeStatus: 'new',
        pendingSuggestion: null,
      };
    }
    const attributeName = this.readNullableText(
      raw.attributeName,
      'variantAxis.attributeName',
      100,
      pushError,
    );
    const reason = this.readNullableText(
      raw.reason,
      'variantAxis.reason',
      500,
      pushError,
    );
    const found = attributeName ? this.catalog.findAttribute(snapshot, attributeName) : null;
    if (attributeName && !found) {
      pushWarning(`El atributo principal "${attributeName}" no existe en el catálogo.`);
    }
    return {
      attributeName,
      attributeExists: Boolean(found),
      catalogAttributeId: found?.id ?? null,
      noVariantsConfirmed: false,
      source: isProposalSource(raw.source) ? raw.source : 'agent_inference',
      confidence: isProposalConfidence(raw.confidence) ? raw.confidence : 'medium',
      reason: reason ?? '',
      status: attributeName && !found ? 'needs_confirmation' : 'proposed',
      mergeStatus: 'new',
      pendingSuggestion: null,
    };
  }

  private parseAttributes(
    raw: unknown,
    snapshot: CatalogSnapshot,
    pushError: (message: string) => void,
    pushWarning: (message: string) => void,
  ): ProposalAttribute[] {
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) {
      pushError('"attributes" debe ser un arreglo.');
      return [];
    }
    if (raw.length > MAX_PROPOSAL_ATTRIBUTES) {
      pushError(`"attributes" supera el máximo de ${MAX_PROPOSAL_ATTRIBUTES}.`);
      return [];
    }

    const now = new Date().toISOString();
    const result: ProposalAttribute[] = [];
    raw.forEach((item, index) => {
      const label = `attributes[${index}]`;
      if (!isRecord(item)) {
        pushError(`${label} debe ser un objeto.`);
        return;
      }
      const name = this.readText(item.name, `${label}.name`, 100, true, pushError);
      if (!isProposalValue(item.value)) {
        pushError(`${label}.value debe ser texto, número, booleano o null.`);
        return;
      }
      if (!isProposalType(item.type)) {
        pushError(`${label}.type debe ser TEXTO, NUMERO, BOOLEANO o unknown.`);
        return;
      }
      if (!isProposalStatus(item.status)) {
        pushError(`${label}.status no es válido.`);
        return;
      }
      if (!isProposalConfidence(item.confidence)) {
        pushError(`${label}.confidence no es válido.`);
        return;
      }
      if (!isProposalSource(item.source)) {
        pushError(`${label}.source no es válido.`);
        return;
      }
      const reason = this.readText(item.reason, `${label}.reason`, 1000, true, pushError);

      let status = item.status;
      if (status === 'accepted' || status === 'rejected' || status === 'edited') {
        status = 'proposed';
        pushWarning(`${label}.status fue degradado a "proposed": el modelo no puede aceptar ni rechazar.`);
      }

      const catalogAttribute = name ? this.catalog.findAttribute(snapshot, name) : null;
      let type: ProposalType = item.type;
      let typeMismatch = false;
      if (catalogAttribute) {
        if (type !== catalogAttribute.type) {
          typeMismatch = true;
          pushWarning(
            `${label}: el atributo existente "${catalogAttribute.name}" es ${catalogAttribute.type}; se conservó ese tipo.`,
          );
        }
        type = catalogAttribute.type;
      }

      const parsed = parseValueForType(item.value, type);
      if ('error' in parsed) {
        pushError(`${label}.value: ${parsed.error}`);
        return;
      }
      if (parsed.warning) pushWarning(`${label}.value: ${parsed.warning}`);
      const value = parsed.value;
      if (value === null) {
        status = 'needs_confirmation';
        pushWarning(`${label}.value está vacío; queda pendiente de confirmación.`);
      }

      const catalogValue = catalogAttribute && value !== null
        ? this.catalog.findValue(catalogAttribute, value as string | number | boolean)
        : null;
      if (catalogAttribute && value !== null && !catalogValue) {
        pushWarning(`${label}: el valor no existe para "${catalogAttribute.name}"; queda pendiente.`);
        status = 'needs_confirmation';
      }
      if (catalogAttribute && !catalogAttribute.active) {
        pushWarning(`${label}: el atributo existe pero está inactivo.`);
        status = 'needs_confirmation';
      }
      if (catalogValue && !catalogValue.active) {
        pushWarning(`${label}: el valor existe pero está inactivo.`);
        status = 'needs_confirmation';
      }
      if (!catalogAttribute && type === 'unknown') {
        status = 'needs_confirmation';
      }
      if (!catalogAttribute) {
        status = status === 'proposed' ? 'needs_confirmation' : status;
        pushWarning(`${label}: el atributo "${name ?? ''}" no existe en el catálogo; queda como nuevo.`);
      }

      result.push({
        id: `attr_${randomUUID()}`,
        name: name ?? '',
        value,
        type,
        status,
        confidence: item.confidence as ProposalConfidence,
        source: item.source as ProposalSource,
        reason: reason ?? '',
        existing: Boolean(catalogAttribute && catalogValue),
        attributeExists: Boolean(catalogAttribute),
        valueExists: Boolean(catalogValue),
        attributeActive: Boolean(catalogAttribute?.active),
        valueActive: Boolean(catalogValue?.active),
        catalogAttributeId: catalogAttribute?.id ?? null,
        catalogValueId: catalogValue?.id ?? null,
        catalogAttributeName: catalogAttribute?.name ?? null,
        typeMismatch,
        editedName: null,
        editedValue: null,
        pendingSuggestion: null,
        mergeStatus: 'new',
        createdAt: now,
        updatedAt: now,
      });
    });
    return result;
  }

  private parseVariants(
    raw: unknown,
    snapshot: CatalogSnapshot,
    axis: ProposalVariantAxis,
    pushError: (message: string) => void,
    pushWarning: (message: string) => void,
  ): ProposalVariant[] {
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) {
      pushError('"variants" debe ser un arreglo.');
      return [];
    }
    if (raw.length > MAX_PROPOSAL_VARIANTS) {
      pushError(`"variants" supera el máximo de ${MAX_PROPOSAL_VARIANTS}.`);
      return [];
    }
    const now = new Date().toISOString();
    const result: ProposalVariant[] = [];
    const axisKey = axis.attributeName ? normalizeKey(axis.attributeName) : null;

    raw.forEach((item, index) => {
      const label = `variants[${index}]`;
      if (!isRecord(item)) {
        pushError(`${label} debe ser un objeto.`);
        return;
      }
      const name = this.readText(item.name, `${label}.name`, 150, true, pushError);
      const reason = this.readText(item.reason, `${label}.reason`, 1000, true, pushError);
      if (!isProposalStatus(item.status)) {
        pushError(`${label}.status no es válido.`);
        return;
      }
      let status = item.status;
      if (status === 'accepted' || status === 'rejected' || status === 'edited') {
        status = 'proposed';
        pushWarning(`${label}.status fue degradado a "proposed": el modelo no puede aceptar ni rechazar.`);
      }

      const diffsRaw = item.differentiators;
      if (!Array.isArray(diffsRaw) || diffsRaw.length === 0) {
        pushError(`${label}.differentiators debe tener al menos un elemento.`);
        return;
      }
      if (diffsRaw.length > MAX_PROPOSAL_DIFFERENTIATORS) {
        pushError(`${label}.differentiators supera el máximo de ${MAX_PROPOSAL_DIFFERENTIATORS}.`);
        return;
      }
      const differentiators: ProposalDifferentiator[] = [];
      diffsRaw.forEach((diff, diffIndex) => {
        if (!isRecord(diff)) {
          pushError(`${label}.differentiators[${diffIndex}] debe ser un objeto.`);
          return;
        }
        const attribute = this.readText(
          diff.attribute,
          `${label}.differentiators[${diffIndex}].attribute`,
          100,
          true,
          pushError,
        );
        if (!isProposalValue(diff.value)) {
          pushError(`${label}.differentiators[${diffIndex}].value no es válido.`);
          return;
        }
        const catalogAttribute = attribute
          ? this.catalog.findAttribute(snapshot, attribute)
          : null;
        const parsed = catalogAttribute
          ? parseValueForType(diff.value, catalogAttribute.type)
          : { value: diff.value, warning: null };
        if ('error' in parsed) {
          pushError(`${label}.differentiators[${diffIndex}]: ${parsed.error}`);
          return;
        }
        const catalogValue = catalogAttribute && parsed.value !== null
          ? this.catalog.findValue(catalogAttribute, parsed.value as string | number | boolean)
          : null;
        if (catalogAttribute && parsed.value !== null && !catalogValue) {
          pushWarning(`${label}: el valor "${String(parsed.value)}" no existe para "${catalogAttribute.name}".`);
        }
        differentiators.push({
          attribute: attribute ?? '',
          value: parsed.value,
          attributeExists: Boolean(catalogAttribute),
          valueExists: Boolean(catalogValue),
          catalogAttributeId: catalogAttribute?.id ?? null,
          catalogValueId: catalogValue?.id ?? null,
          typeMismatch: Boolean(catalogAttribute && diff.value !== parsed.value),
        });
      });

      const missing: string[] = [];
      if (!name) missing.push('nombre');
      if (differentiators.length === 0) missing.push('atributos diferenciadores');
      if (differentiators.some((diff) => !isNonEmptyProposalValue(diff.value))) {
        missing.push('valor de un diferenciador');
      }
      if (axisKey) {
        const axisDiff = differentiators.find(
          (diff) => normalizeKey(diff.attribute) === axisKey,
        );
        if (!axisDiff || !isNonEmptyProposalValue(axisDiff.value)) {
          missing.push(`valor del eje "${axis.attributeName}"`);
        }
      }
      if (missing.length > 0) {
        status = 'needs_confirmation';
        pushWarning(`${label}: variante incompleta (${missing.join(', ')}).`);
      }

      const order =
        typeof item.order === 'number' &&
        Number.isInteger(item.order) &&
        item.order > 0
          ? item.order
          : index + 1;
      result.push({
        id: `var_${randomUUID()}`,
        name: name ?? '',
        differentiators,
        reason: reason ?? '',
        status,
        mergeStatus: 'new',
        complete: missing.length === 0,
        missing,
        editedName: null,
        editedDifferentiators: null,
        pendingSuggestion: null,
        order,
        source: isProposalSource(item.source) ? item.source : 'agent_inference',
        confidence: isProposalConfidence(item.confidence) ? item.confidence : 'medium',
        createdAt: now,
        updatedAt: now,
      });
    });
    return result;
  }

  private parsePresentations(
    raw: unknown,
    pushError: (message: string) => void,
    pushWarning: (message: string) => void,
  ): ProposalPresentation[] {
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) {
      pushError('"presentations" debe ser un arreglo.');
      return [];
    }
    if (raw.length > MAX_PROPOSAL_PRESENTATIONS) {
      pushError(`"presentations" supera el máximo de ${MAX_PROPOSAL_PRESENTATIONS}.`);
      return [];
    }
    const now = new Date().toISOString();
    const result: ProposalPresentation[] = [];
    raw.forEach((item, index) => {
      const label = `presentations[${index}]`;
      if (!isRecord(item)) {
        pushError(`${label} debe ser un objeto.`);
        return;
      }
      const name = this.readText(item.name, `${label}.name`, 100, true, pushError);
      const reason = this.readText(item.reason, `${label}.reason`, 1000, true, pushError);
      if (!isProposalStatus(item.status)) {
        pushError(`${label}.status no es válido.`);
        return;
      }
      let status = item.status;
      if (status === 'accepted' || status === 'rejected' || status === 'edited') {
        status = 'proposed';
        pushWarning(`${label}.status fue degradado a "proposed".`);
      }
      const unitsReference = this.readPositiveNumber(
        item.unitsReference,
        `${label}.unitsReference`,
        pushError,
      );
      const minimum = this.readPositiveNumber(item.minimum, `${label}.minimum`, pushError);
      const step = this.readPositiveNumber(item.step, `${label}.step`, pushError);
      const missing: string[] = [];
      if (!name) missing.push('nombre');
      if (unitsReference === null) missing.push('unidades de referencia');
      if (minimum === null) missing.push('mínimo');
      if (step === null) missing.push('salto');
      if (minimum !== null && step !== null && minimum % step !== 0) {
        missing.push('mínimo múltiplo del salto');
      }
      if (missing.length > 0) {
        status = 'needs_confirmation';
        pushWarning(`${label}: presentación incompleta (${missing.join(', ')}).`);
      }
      const order =
        typeof item.order === 'number' &&
        Number.isInteger(item.order) &&
        item.order > 0
          ? item.order
          : index + 1;
      result.push({
        id: `pres_${randomUUID()}`,
        name: name ?? '',
        unitsReference,
        minimum,
        step,
        reason: reason ?? '',
        status,
        mergeStatus: 'new',
        complete: missing.length === 0,
        missing,
        order,
        principal: item.principal === true,
        source: isProposalSource(item.source) ? item.source : 'agent_inference',
        confidence: isProposalConfidence(item.confidence) ? item.confidence : 'medium',
        pendingSuggestion: null,
        createdAt: now,
        updatedAt: now,
      });
    });
    return result;
  }

  private parseUnknowns(
    raw: unknown,
    pushError: (message: string) => void,
  ): ProposalUnknown[] {
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) {
      pushError('"unknowns" debe ser un arreglo.');
      return [];
    }
    if (raw.length > MAX_PROPOSAL_UNKNOWNS) {
      pushError(`"unknowns" supera el máximo de ${MAX_PROPOSAL_UNKNOWNS}.`);
      return [];
    }
    const result: ProposalUnknown[] = [];
    raw.forEach((item, index) => {
      if (!isRecord(item)) {
        pushError(`unknowns[${index}] debe ser un objeto.`);
        return;
      }
      const field = this.readText(item.field, `unknowns[${index}].field`, 100, true, pushError);
      const reason = this.readText(item.reason, `unknowns[${index}].reason`, 1000, true, pushError);
      result.push({
        id: `unk_${randomUUID()}`,
        field: field ?? '',
        reason: reason ?? '',
        status: item.status === 'unknown' ? 'unknown' : 'needs_confirmation',
        relatedFields: [],
      });
    });
    return result;
  }

  private readText(
    value: unknown,
    label: string,
    max: number,
    required: boolean,
    pushError: (message: string) => void,
  ): string | null {
    if (value === undefined || value === null) {
      if (required) pushError(`${label} es obligatorio.`);
      return null;
    }
    if (typeof value !== 'string') {
      pushError(`${label} debe ser texto.`);
      return null;
    }
    const text = value.trim();
    if (required && !text) pushError(`${label} no puede estar vacío.`);
    if (text.length > max) pushError(`${label} supera ${max} caracteres.`);
    return text;
  }

  private readNullableText(
    value: unknown,
    label: string,
    max: number,
    pushError: (message: string) => void,
  ): string | null {
    if (value === undefined || value === null) return null;
    return this.readText(value, label, max, false, pushError);
  }

  private readPositiveNumber(
    value: unknown,
    label: string,
    pushError: (message: string) => void,
  ): number | null {
    if (value === undefined || value === null) return null;
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 1_000_000) {
      pushError(`${label} debe ser un número positivo.`);
      return null;
    }
    return Math.trunc(parsed);
  }
}
