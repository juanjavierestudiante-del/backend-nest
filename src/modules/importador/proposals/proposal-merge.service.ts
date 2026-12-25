import { Injectable } from '@nestjs/common';
import type {
  ProposalAttribute,
  ProposalAttributeSuggestion,
  ProposalPresentation,
  ProposalProduct,
  ProposalProductSuggestion,
  ProposalUnknown,
  ProposalValue,
  ProposalVariant,
  ProposalVariantAxis,
  ProposalVariantSuggestion,
  StructuredProposal,
} from '../importador.types.js';
import {
  isNonEmptyProposalValue,
  normalizeKey,
  semanticUnknownKey,
  valueKey,
} from './proposal.utils.js';

const USER_DECISIONS = new Set(['accepted', 'edited', 'rejected']);

export interface ProposalMergeResult {
  proposal: StructuredProposal;
  warnings: string[];
}

export type ProposalSectionScope =
  | 'all'
  | 'product'
  | 'attributes'
  | 'variants'
  | 'colors'
  | 'presentations';

@Injectable()
export class ProposalMergeService {
  merge(
    existing: StructuredProposal | null,
    incoming: StructuredProposal,
  ): ProposalMergeResult {
    const warnings = [...incoming.validation.warnings];
    if (!existing) {
      return { proposal: incoming, warnings };
    }

    const now = new Date().toISOString();
    const product = this.mergeProduct(existing.product, incoming.product, warnings);
    const variantAxis = this.mergeAxis(existing.variantAxis, incoming.variantAxis, warnings);
    const attributes = this.mergeAttributes(existing.attributes, incoming.attributes, warnings, now);
    const variants = this.mergeVariants(existing.variants, incoming.variants, warnings, now);
    const presentations = this.mergePresentations(
      existing.presentations,
      incoming.presentations,
      warnings,
      now,
    );
    const unknowns = this.mergeUnknowns(existing.unknowns, incoming.unknowns);

    return {
      proposal: {
        ...incoming,
        product,
        variantAxis,
        attributes,
        variants,
        presentations,
        unknowns,
        validation: {
          valid: true,
          errors: [],
          warnings: [...new Set(warnings)],
          checkedAt: now,
        },
      },
      warnings: [...new Set(warnings)],
    };
  }

  /**
   * Partial regeneration: only the selected section is merged; all other
   * sections are kept byte-for-byte from the existing proposal and every
   * human decision remains protected by the same merge rules.
   */
  mergeSection(
    existing: StructuredProposal,
    incoming: StructuredProposal,
    scope: ProposalSectionScope,
  ): ProposalMergeResult {
    if (scope === 'all') return this.merge(existing, incoming);
    const warnings: string[] = [];
    const now = new Date().toISOString();
    const result: StructuredProposal = JSON.parse(JSON.stringify(existing)) as StructuredProposal;
    result.generatedAt = incoming.generatedAt;
    result.sourceMessageId = incoming.sourceMessageId;
    if (scope === 'product') {
      result.product = this.mergeProduct(existing.product, incoming.product, warnings);
    } else if (scope === 'attributes') {
      result.attributes = this.mergeAttributes(
        existing.attributes,
        incoming.attributes,
        warnings,
        now,
      );
    } else if (scope === 'variants' || scope === 'colors') {
      if (scope === 'variants') {
        result.variantAxis = this.mergeAxis(
          existing.variantAxis,
          incoming.variantAxis,
          warnings,
        );
      }
      result.variants = this.mergeVariants(
        existing.variants,
        incoming.variants,
        warnings,
        now,
      );
    } else if (scope === 'presentations') {
      result.presentations = this.mergePresentations(
        existing.presentations,
        incoming.presentations,
        warnings,
        now,
      );
    }
    result.validation = {
      valid: true,
      errors: [],
      warnings: [...new Set(warnings)],
      checkedAt: now,
    };
    return { proposal: result, warnings: [...new Set(warnings)] };
  }

  private mergeProduct(
    existing: ProposalProduct,
    incoming: ProposalProduct,
    warnings: string[],
  ): ProposalProduct {
    const category = this.mergeCategory(existing.category, incoming.category, warnings);
    const changed = !this.sameProduct(existing, incoming);
    if (USER_DECISIONS.has(existing.status)) {
      if (!changed) {
        return {
          ...existing,
          category,
          mergeStatus: existing.pendingSuggestion ? 'conflict' : 'unchanged',
          pendingSuggestion: existing.pendingSuggestion,
        };
      }
      warnings.push(
        'El agente propuso un nombre, descripción o categoría distintos; se conservó tu decisión y se marcó el conflicto.',
      );
      return {
        ...existing,
        category,
        mergeStatus: 'conflict',
        pendingSuggestion: this.toProductSuggestion(incoming),
      };
    }
    return {
      ...incoming,
      category,
      editedName: existing.editedName,
      editedShortDescription: existing.editedShortDescription,
      editedBrand: existing.editedBrand,
      editedDescription: existing.editedDescription,
      status: existing.status === 'needs_confirmation' ? 'needs_confirmation' : incoming.status,
      mergeStatus: 'updated',
      pendingSuggestion: null,
    };
  }

  private mergeCategory(
    existing: ProposalProduct['category'],
    incoming: ProposalProduct['category'],
    warnings: string[],
  ): ProposalProduct['category'] {
    if (!USER_DECISIONS.has(existing.status)) {
      return {
        ...incoming,
        pendingSuggestion: null,
      };
    }
    const changed = !this.sameCategory(existing, incoming);
    if (!changed) {
      return {
        ...existing,
        mergeStatus: 'unchanged',
        pendingSuggestion: null,
      };
    }
    warnings.push(
      'El agente propuso otra categoría distinta; se conservó tu decisión y la sugerencia quedó pendiente.',
    );
    return {
      ...existing,
      mergeStatus: 'conflict',
      pendingSuggestion: {
        name: incoming.name,
        slug: incoming.slug,
        idCategoria: incoming.idCategoria,
        ...(incoming.idCategoriaPadre !== undefined
          ? { idCategoriaPadre: incoming.idCategoriaPadre }
          : {}),
        ...(incoming.parentName !== undefined ? { parentName: incoming.parentName } : {}),
        reason: incoming.reason,
      },
    };
  }

  private mergeAxis(
    existing: ProposalVariantAxis,
    incoming: ProposalVariantAxis,
    warnings: string[],
  ): ProposalVariantAxis {
    const changed =
      normalizeKey(existing.attributeName ?? '') !== normalizeKey(incoming.attributeName ?? '') ||
      Boolean(existing.noVariantsConfirmed) !== Boolean(incoming.noVariantsConfirmed);
    if (USER_DECISIONS.has(existing.status)) {
      if (!changed) {
        return {
          ...existing,
          mergeStatus: existing.pendingSuggestion ? 'conflict' : 'unchanged',
          pendingSuggestion: existing.pendingSuggestion ?? null,
        };
      }
      warnings.push(
        'El agente propuso otro eje de variantes; se conservó tu decisión y la sugerencia quedó pendiente.',
      );
      return {
        ...existing,
        mergeStatus: 'conflict',
        pendingSuggestion: {
          attributeName: incoming.attributeName,
          noVariantsConfirmed: incoming.noVariantsConfirmed === true,
          reason: incoming.reason,
        },
      };
    }
    return {
      ...incoming,
      noVariantsConfirmed: existing.noVariantsConfirmed ?? incoming.noVariantsConfirmed ?? false,
      status: existing.status === 'needs_confirmation' ? 'needs_confirmation' : incoming.status,
      mergeStatus: 'updated',
    };
  }

  private mergeAttributes(
    existing: ProposalAttribute[],
    incoming: ProposalAttribute[],
    warnings: string[],
    now: string,
  ): ProposalAttribute[] {
    const merged: ProposalAttribute[] = [];
    const used = new Set<string>();
    const seen = new Set<string>();

    for (const proposal of incoming) {
      const identity = this.attributeIdentity(proposal);
      if (seen.has(identity)) {
        warnings.push(`Se ignoró un atributo duplicado en la respuesta: "${proposal.name}".`);
        continue;
      }
      seen.add(identity);
      const same =
        existing.find(
          (item) => !used.has(item.id) && this.attributeIdentity(item) === identity,
        ) ??
        existing.find(
          (item) =>
            !used.has(item.id) &&
            normalizeKey(item.name) === normalizeKey(proposal.name),
        );

      if (same) {
        used.add(same.id);
        if (USER_DECISIONS.has(same.status)) {
          if (this.sameAttributeValue(same, proposal)) {
            merged.push({
              ...same,
              mergeStatus: same.pendingSuggestion ? 'conflict' : 'unchanged',
            });
          } else {
            warnings.push(
              `El agente propuso un valor distinto para "${proposal.name}"; se conservó tu decisión y la sugerencia quedó pendiente.`,
            );
            merged.push({
              ...same,
              mergeStatus: 'conflict',
              pendingSuggestion: this.toAttributeSuggestion(proposal),
            });
          }
          continue;
        }
        merged.push({
          ...proposal,
          id: same.id,
          editedName: same.editedName,
          editedValue: same.editedValue,
          status:
            same.status === 'needs_confirmation' ? 'needs_confirmation' : proposal.status,
          mergeStatus: 'updated',
          createdAt: same.createdAt,
          updatedAt: now,
          pendingSuggestion: null,
        });
        continue;
      }

      merged.push({
        ...proposal,
        mergeStatus: 'new',
        createdAt: now,
        updatedAt: now,
        pendingSuggestion: null,
      });
    }

    for (const item of existing) {
      if (used.has(item.id)) continue;
      if (!merged.some((entry) => entry.id === item.id)) {
        merged.push({ ...item, mergeStatus: 'unchanged' });
      }
    }
    return merged;
  }

  private mergeVariants(
    existing: ProposalVariant[],
    incoming: ProposalVariant[],
    warnings: string[],
    now: string,
  ): ProposalVariant[] {
    const merged: ProposalVariant[] = [];
    const used = new Set<string>();
    const seen = new Set<string>();

    for (const proposal of incoming) {
      const key = normalizeKey(proposal.name);
      if (seen.has(key)) {
        warnings.push(`Se ignoró una variante duplicada en la respuesta: "${proposal.name}".`);
        continue;
      }
      seen.add(key);
      const same = existing.find(
        (item) =>
          !used.has(item.id) &&
          normalizeKey(item.name) === normalizeKey(proposal.name),
      );
      if (same) {
        used.add(same.id);
        if (USER_DECISIONS.has(same.status)) {
          if (this.sameVariant(same, proposal)) {
            merged.push({ ...same, mergeStatus: 'unchanged', pendingSuggestion: null });
          } else {
            warnings.push(
              `El agente propuso cambios en la variante "${proposal.name}"; se conservó tu decisión.`,
            );
            merged.push({
              ...same,
              mergeStatus: 'conflict',
              pendingSuggestion: this.toVariantSuggestion(proposal),
            });
          }
          continue;
        }
        merged.push({
          ...proposal,
          id: same.id,
          editedName: same.editedName,
          editedDifferentiators: same.editedDifferentiators,
          status: same.status === 'needs_confirmation' ? 'needs_confirmation' : proposal.status,
          mergeStatus: 'updated',
          createdAt: same.createdAt,
          updatedAt: now,
          pendingSuggestion: null,
        });
        continue;
      }
      merged.push({ ...proposal, mergeStatus: 'new', createdAt: now, updatedAt: now });
    }

    for (const item of existing) {
      if (used.has(item.id)) continue;
      if (!merged.some((entry) => entry.id === item.id)) {
        merged.push({ ...item, mergeStatus: 'unchanged' });
      }
    }
    return merged;
  }

  private mergePresentations(
    existing: ProposalPresentation[],
    incoming: ProposalPresentation[],
    warnings: string[],
    now: string,
  ): ProposalPresentation[] {
    const merged: ProposalPresentation[] = [];
    const used = new Set<string>();
    const seen = new Set<string>();
    for (const proposal of incoming) {
      const key = normalizeKey(proposal.name);
      if (seen.has(key)) {
        warnings.push(`Se ignoró una presentación duplicada en la respuesta: "${proposal.name}".`);
        continue;
      }
      seen.add(key);
      const same = existing.find(
        (item) =>
          !used.has(item.id) &&
          normalizeKey(item.name) === normalizeKey(proposal.name),
      );
      if (same) {
        used.add(same.id);
        if (USER_DECISIONS.has(same.status)) {
          if (this.samePresentation(same, proposal)) {
            merged.push({
              ...same,
              mergeStatus: same.pendingSuggestion ? 'conflict' : 'unchanged',
            });
          } else {
            warnings.push(
              `El agente propuso cambios en la presentación "${proposal.name}"; se conservó tu decisión y la sugerencia quedó pendiente.`,
            );
            merged.push({
              ...same,
              mergeStatus: 'conflict',
              pendingSuggestion: this.toPresentationSuggestion(proposal),
            });
          }
        } else {
          merged.push({
            ...proposal,
            id: same.id,
            status:
              same.status === 'needs_confirmation' ? 'needs_confirmation' : proposal.status,
            mergeStatus: 'updated',
            createdAt: same.createdAt,
            updatedAt: now,
            pendingSuggestion: null,
          });
        }
        continue;
      }
      merged.push({
        ...proposal,
        pendingSuggestion: null,
        mergeStatus: 'new',
        createdAt: now,
        updatedAt: now,
      });
    }
    for (const item of existing) {
      if (used.has(item.id)) continue;
      if (!merged.some((entry) => entry.id === item.id)) {
        merged.push({ ...item, mergeStatus: 'unchanged' });
      }
    }
    return merged;
  }

  private mergeUnknowns(
    existing: ProposalUnknown[],
    incoming: ProposalUnknown[],
  ): ProposalUnknown[] {
    const result: ProposalUnknown[] = existing.map((unknown) => ({
      ...unknown,
      relatedFields: Array.isArray(unknown.relatedFields) ? [...unknown.relatedFields] : [],
    }));

    for (const unknown of incoming) {
      const key = semanticUnknownKey(unknown.field);
      const same = result.find((item) => semanticUnknownKey(item.field) === key);
      if (!same) {
        result.push({
          ...unknown,
          relatedFields: Array.isArray(unknown.relatedFields) ? unknown.relatedFields : [],
        });
        continue;
      }

      if (
        normalizeKey(same.field) !== normalizeKey(unknown.field) &&
        !same.relatedFields.some((field) => normalizeKey(field) === normalizeKey(unknown.field))
      ) {
        same.relatedFields.push(unknown.field);
        if (same.relatedFields.length > 10) {
          same.relatedFields = same.relatedFields.slice(-10);
        }
      }
      if (unknown.status === 'needs_confirmation') {
        same.status = 'needs_confirmation';
      }
    }
    return result.slice(0, 30);
  }

  private sameCategory(
    a: ProposalProduct['category'],
    b: ProposalProduct['category'],
  ): boolean {
    return (
      normalizeKey(a.name ?? '') === normalizeKey(b.name ?? '') &&
      normalizeKey(a.slug ?? '') === normalizeKey(b.slug ?? '') &&
      (a.idCategoriaPadre ?? null) === (b.idCategoriaPadre ?? null)
    );
  }

  private sameProduct(a: ProposalProduct, b: ProposalProduct): boolean {
    return (
      normalizeKey(this.effectiveProductName(a)) === normalizeKey(this.effectiveProductName(b)) &&
      normalizeKey(this.effectiveProductDescription(a)) ===
        normalizeKey(this.effectiveProductDescription(b)) &&
      normalizeKey(a.editedBrand ?? a.brand ?? '') ===
        normalizeKey(b.editedBrand ?? b.brand ?? '') &&
      normalizeKey(a.editedDescription ?? a.description ?? '') ===
        normalizeKey(b.editedDescription ?? b.description ?? '') &&
      normalizeKey(a.category.name ?? '') === normalizeKey(b.category.name ?? '') &&
      normalizeKey(a.category.slug ?? '') === normalizeKey(b.category.slug ?? '') &&
      (a.category.idCategoriaPadre ?? null) === (b.category.idCategoriaPadre ?? null)
    );
  }

  private effectiveProductName(product: ProposalProduct): string {
    return product.editedName ?? product.name ?? '';
  }

  private effectiveProductDescription(product: ProposalProduct): string {
    return product.editedShortDescription ?? product.shortDescription ?? '';
  }

  private attributeIdentity(attribute: ProposalAttribute): string {
    if (attribute.catalogAttributeId !== null) {
      return `catalog:${attribute.catalogAttributeId}`;
    }
    return `name:${normalizeKey(attribute.name)}`;
  }

  private effectiveAttributeName(attribute: ProposalAttribute): string {
    return attribute.editedName ?? attribute.name;
  }

  private effectiveAttributeValue(attribute: ProposalAttribute): ProposalValue {
    return attribute.editedValue !== null ? attribute.editedValue : attribute.value;
  }

  private sameAttributeValue(a: ProposalAttribute, b: ProposalAttribute): boolean {
    return (
      normalizeKey(this.effectiveAttributeName(a)) === normalizeKey(this.effectiveAttributeName(b)) &&
      valueKey(this.effectiveAttributeValue(a), a.type) === valueKey(b.value, b.type)
    );
  }

  private toAttributeSuggestion(attribute: ProposalAttribute): ProposalAttributeSuggestion {
    return {
      name: attribute.name,
      value: attribute.value,
      type: attribute.type,
      reason: attribute.reason,
      confidence: attribute.confidence,
      source: attribute.source,
    };
  }

  private sameVariant(a: ProposalVariant, b: ProposalVariant): boolean {
    if (normalizeKey(a.editedName ?? a.name) !== normalizeKey(b.name)) return false;
    if (a.order !== undefined && b.order !== undefined && a.order !== b.order) return false;
    const aDiffs = a.editedDifferentiators ?? a.differentiators;
    if (aDiffs.length !== b.differentiators.length) return false;
    return aDiffs.every((diff, index) => {
      const other = b.differentiators[index];
      return (
        normalizeKey(diff.attribute) === normalizeKey(other.attribute) &&
        isNonEmptyProposalValue(diff.value) === isNonEmptyProposalValue(other.value) &&
        normalizeKey(String(diff.value ?? '')) === normalizeKey(String(other.value ?? ''))
      );
    });
  }

  private samePresentation(a: ProposalPresentation, b: ProposalPresentation): boolean {
    return (
      normalizeKey(a.name) === normalizeKey(b.name) &&
      a.unitsReference === b.unitsReference &&
      a.minimum === b.minimum &&
      a.step === b.step &&
      (a.order ?? null) === (b.order ?? null) &&
      Boolean(a.principal) === Boolean(b.principal)
    );
  }

  private toPresentationSuggestion(
    presentation: ProposalPresentation,
  ): NonNullable<ProposalPresentation['pendingSuggestion']> {
    return {
      name: presentation.name,
      unitsReference: presentation.unitsReference,
      minimum: presentation.minimum,
      step: presentation.step,
      order: presentation.order,
      principal: presentation.principal,
      reason: presentation.reason,
    };
  }

  private toProductSuggestion(product: ProposalProduct): ProposalProductSuggestion {
    return {
      name: product.name,
      shortDescription: product.shortDescription,
      brand: product.brand ?? null,
      description: product.description ?? null,
      category: product.category,
      reason: product.reason,
    };
  }

  private toVariantSuggestion(variant: ProposalVariant): ProposalVariantSuggestion {
    return {
      name: variant.name,
      differentiators: variant.differentiators,
      reason: variant.reason,
      order: variant.order,
    };
  }
}
