import { Injectable } from '@nestjs/common';
import type {
  ProposalCategoryDependency,
  StructuredProposal,
} from '../importador.types.js';
import { CatalogContextService, type CatalogSnapshot } from './catalog-context.service.js';
import { isNonEmptyProposalValue, normalizeKey } from './proposal.utils.js';

export function computeCategoryDependency(
  proposal: StructuredProposal,
  snapshot: CatalogSnapshot,
): ProposalCategoryDependency | null {
  const category = proposal.product.category;
  if (!category.name && !category.slug) return null;

  const material = snapshot.attributes.find(
    (attribute) => normalizeKey(attribute.name) === 'material' && attribute.active,
  );
  if (!material) return null;

  const categoryText = normalizeKey(`${category.name ?? ''} ${category.slug ?? ''}`);
  const categoryWords = new Set(categoryText.split(/[^a-z0-9]+/).filter(Boolean));
  const matched = material.values
    .filter((value) => value.active)
    .find((value) => {
      const words = normalizeKey(value.value)
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length >= 3);
      return words.some((word) => categoryWords.has(word));
    });
  if (!matched) return null;

  const matchedWords = normalizeKey(matched.value)
    .split(/[^a-z0-9]+/)
    .filter((word) => word.length >= 3 && categoryWords.has(word));
  if (matchedWords.length === 0) return null;

  const attribute = proposal.attributes.find(
    (item) =>
      item.catalogAttributeId === material.id ||
      normalizeKey(item.editedName ?? item.name) === normalizeKey(material.name),
  );
  const value = attribute
    ? attribute.editedValue !== null
      ? attribute.editedValue
      : attribute.value
    : null;
  const valueTokens = new Set(
    normalizeKey(String(value ?? ''))
      .split(/[^a-z0-9]+/)
      .filter(Boolean),
  );
  const confirmed =
    Boolean(attribute) &&
    (attribute?.status === 'accepted' || attribute?.status === 'edited') &&
    isNonEmptyProposalValue(value) &&
    (normalizeKey(String(value)) === normalizeKey(matched.value) ||
      matchedWords.some((word) => valueTokens.has(word)));

  return {
    attributeName: material.name,
    expectedValue: matched.value,
    satisfied: confirmed,
    reason: confirmed
      ? `La categoría "${category.name ?? category.slug}" presupone ${material.name} = ${matched.value}; el dato está confirmado.`
      : `La categoría "${category.name ?? category.slug}" presupone ${material.name} = ${matched.value}; confirma ese atributo antes de aceptar la categoría.`,
  };
}

@Injectable()
export class ProposalStateValidatorService {
  constructor(private readonly catalog: CatalogContextService) {}

  recalculate(proposal: StructuredProposal, snapshot: CatalogSnapshot): string[] {
    proposal.product.category.dependency = this.categoryDependency(proposal, snapshot);
    if (
      proposal.product.category.dependency &&
      !proposal.product.category.dependency.satisfied &&
      proposal.product.category.status === 'proposed'
    ) {
      proposal.product.category.status = 'needs_confirmation';
    }

    const warnings: string[] = [];
    const add = (message: string): void => {
      if (!warnings.includes(message)) warnings.push(message);
    };

    const productName = proposal.product.editedName ?? proposal.product.name;
    if (!productName?.trim()) {
      add('El producto no tiene nombre confirmado.');
    }
    if (proposal.product.pendingSuggestion) {
      add('Hay una sugerencia de producto en conflicto con tu decisión.');
    }
    if (proposal.product.category.dependency && !proposal.product.category.dependency.satisfied) {
      add(proposal.product.category.dependency.reason);
    } else if (
      proposal.product.category.name &&
      proposal.product.category.status === 'needs_confirmation'
    ) {
      add(`La categoría "${proposal.product.category.name}" está pendiente de confirmación.`);
    }

    for (const attribute of proposal.attributes) {
      if (attribute.status === 'rejected') continue;
      const name = attribute.editedName ?? attribute.name;
      const value = attribute.editedValue !== null ? attribute.editedValue : attribute.value;
      if (!name.trim()) add('Hay un atributo sin nombre.');
      if (!isNonEmptyProposalValue(value)) {
        add(`El atributo "${name || 'sin nombre'}" no tiene valor confirmado.`);
      }
      if (!attribute.attributeExists) {
        add(`El atributo "${name}" no existe en el catálogo; queda como propuesta nueva.`);
      }
      if (!attribute.valueExists && attribute.attributeExists && isNonEmptyProposalValue(value)) {
        add(`El valor "${String(value)}" no existe para "${name}"; queda pendiente.`);
      }
      if (attribute.attributeExists && !attribute.attributeActive) {
        add(`El atributo "${name}" existe pero está inactivo.`);
      }
      if (attribute.valueExists && !attribute.valueActive) {
        add(`El valor "${String(value)}" existe pero está inactivo.`);
      }
      if (attribute.typeMismatch) {
        add(
          `El tipo propuesto para "${name}" no coincide con el catálogo; se conservó ${attribute.type}.`,
        );
      }
      if (attribute.pendingSuggestion) {
        add(
          `Hay una nueva sugerencia para "${name}": ${String(attribute.pendingSuggestion.value ?? 'sin valor')}.`,
        );
      }
    }

    if (proposal.variants.length > 0 && !proposal.variantAxis.attributeName) {
      add('Hay variantes pero no se definió el atributo principal (eje).');
    }
    if (proposal.variantAxis.noVariantsConfirmed && proposal.variants.some((variant) => variant.status !== 'rejected')) {
      add('Se confirmó que el producto no tiene variantes, pero existen variantes activas.');
    }
    if (
      proposal.variants.filter((variant) => variant.status !== 'rejected').length === 0 &&
      !proposal.variantAxis.noVariantsConfirmed &&
      proposal.variantAxis.status !== 'accepted' &&
      proposal.variantAxis.status !== 'edited'
    ) {
      add('Confirma el eje de variantes o confirma explícitamente que el producto no tiene variantes.');
    }
    for (const variant of proposal.variants) {
      if (variant.status === 'rejected') continue;
      if (!variant.complete) {
        add(`La variante "${variant.name}" está incompleta: ${variant.missing.join(', ')}.`);
      }
      if (variant.pendingSuggestion) {
        add(`La variante "${variant.name}" tiene una sugerencia en conflicto.`);
      }
    }

    for (const presentation of proposal.presentations) {
      if (presentation.status === 'rejected') continue;
      if (!presentation.complete) {
        add(
          `La presentación "${presentation.name}" está incompleta: ${presentation.missing.join(', ')}.`,
        );
      }
    }

    if (proposal.unknowns.length > 0) {
      add(`Hay ${proposal.unknowns.length} dato(s) pendiente(s) de confirmación.`);
    }

    proposal.validation = {
      valid: true,
      errors: [],
      warnings: [...new Set(warnings)],
      checkedAt: new Date().toISOString(),
    };
    return proposal.validation.warnings;
  }

  categoryDependency(
    proposal: StructuredProposal,
    snapshot: CatalogSnapshot,
  ): ProposalCategoryDependency | null {
    return computeCategoryDependency(proposal, snapshot);
  }
}
