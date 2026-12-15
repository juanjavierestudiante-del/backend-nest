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

  private mergeProduct(
    existing: ProposalProduct,
    incoming: ProposalProduct,
    warnings: string[],
  ): ProposalProduct {
    const changed = !this.sameProduct(existing, incoming);
    if (USER_DECISIONS.has(existing.status)) {
      if (!changed) {
        return {
          ...existing,
          mergeStatus: existing.pendingSuggestion ? 'conflict' : 'unchanged',
          pendingSuggestion: existing.pendingSuggestion,
        };
      }
      warnings.push(
        'El agente propuso un nombre, descripción o categoría distintos; se conservó tu decisión y se marcó el conflicto.',
      );
      return {
        ...existing,
        mergeStatus: 'conflict',
        pendingSuggestion: this.toProductSuggestion(incoming),
      };
    }
    return {
      ...incoming,
      editedName: existing.editedName,
      editedShortDescription: existing.editedShortDescription,
      status: existing.status === 'needs_confirmation' ? 'needs_confirmation' : incoming.status,
      mergeStatus: 'updated',
      pendingSuggestion: null,
    };
  }

  private mergeAxis(
    existing: ProposalVariantAxis,
    incoming: ProposalVariantAxis,
    warnings: string[],
  ): ProposalVariantAxis {
    const changed =
      normalizeKey(existing.attributeName ?? '') !== normalizeKey(incoming.attributeName ?? '');
    if (USER_DECISIONS.has(existing.status)) {
      if (!changed) return { ...existing, mergeStatus: 'unchanged' };
      warnings.push('El agente propuso otro eje de variantes; se conservó tu decisión.');
      return { ...existing, mergeStatus: 'conflict' };
    }
    return {
      ...incoming,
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
          merged.push({ ...same, mergeStatus: 'unchanged' });
        } else {
          merged.push({
            ...proposal,
            id: same.id,
            status:
              same.status === 'needs_confirmation' ? 'needs_confirmation' : proposal.status,
            mergeStatus: 'updated',
            createdAt: same.createdAt,
            updatedAt: now,
          });
        }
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

  private sameProduct(a: ProposalProduct, b: ProposalProduct): boolean {
    return (
      normalizeKey(this.effectiveProductName(a)) === normalizeKey(this.effectiveProductName(b)) &&
      normalizeKey(this.effectiveProductDescription(a)) ===
        normalizeKey(this.effectiveProductDescription(b)) &&
      normalizeKey(a.category.name ?? '') === normalizeKey(b.category.name ?? '') &&
      normalizeKey(a.category.slug ?? '') === normalizeKey(b.category.slug ?? '')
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
    if (normalizeKey(a.name) !== normalizeKey(b.name)) return false;
    if (a.differentiators.length !== b.differentiators.length) return false;
    return a.differentiators.every((diff, index) => {
      const other = b.differentiators[index];
      return (
        normalizeKey(diff.attribute) === normalizeKey(other.attribute) &&
        isNonEmptyProposalValue(diff.value) === isNonEmptyProposalValue(other.value) &&
        normalizeKey(String(diff.value ?? '')) === normalizeKey(String(other.value ?? ''))
      );
    });
  }

  private toProductSuggestion(product: ProposalProduct): ProposalProductSuggestion {
    return {
      name: product.name,
      shortDescription: product.shortDescription,
      category: product.category,
      reason: product.reason,
    };
  }

  private toVariantSuggestion(variant: ProposalVariant): ProposalVariantSuggestion {
    return {
      name: variant.name,
      differentiators: variant.differentiators,
      reason: variant.reason,
    };
  }
}
