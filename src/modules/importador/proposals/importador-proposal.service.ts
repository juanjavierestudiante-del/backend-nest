import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  ImportadorDraft,
  ProposalAttribute,
  ProposalDifferentiator,
  ProposalPresentation,
  ProposalStatus,
  ProposalValue,
  ProposalVariant,
  StructuredProposal,
} from '../importador.types.js';
import type { CatalogSnapshot } from './catalog-context.service.js';
import { CatalogContextService } from './catalog-context.service.js';
import { ImportadorDraftStore } from '../drafts/importador-draft.store.js';
import { ProposalValidatorService } from './proposal-validator.service.js';
import { ProposalMergeService } from './proposal-merge.service.js';
import { ProposalStateValidatorService } from './proposal-state-validator.service.js';
import {
  isNonEmptyProposalValue,
  normalizeKey,
  parseValueForType,
} from './proposal.utils.js';

const CONTRACT = {
  version: '1.0',
  product: {
    name: 'string|null',
    shortDescription: 'string|null',
    category: { name: 'string|null', slug: 'string|null', reason: 'string|null' },
    reason: 'string',
  },
  variantAxis: { attributeName: 'string|null', reason: 'string' },
  attributes: [
    {
      name: 'string',
      value: 'string|number|boolean|null',
      type: 'TEXTO|NUMERO|BOOLEANO|unknown',
      status: 'proposed|needs_confirmation',
      confidence: 'high|medium|low|unknown',
      source: 'user_input|image_analysis|catalog|agent_inference',
      reason: 'string',
    },
  ],
  variants: [
    {
      name: 'string',
      differentiators: [{ attribute: 'string', value: 'string|number|boolean|null' }],
      reason: 'string',
      status: 'proposed|needs_confirmation',
    },
  ],
  presentations: [
    {
      name: 'string',
      unitsReference: 'number|null',
      minimum: 'number|null',
      step: 'number|null',
      reason: 'string',
      status: 'proposed|needs_confirmation',
    },
  ],
  unknowns: [{ field: 'string', reason: 'string', status: 'unknown|needs_confirmation' }],
};

export interface ProposalIngestResult {
  detected: boolean;
  displayText: string;
  proposal: StructuredProposal | null;
  error: string | null;
  warnings: string[];
}

export interface ProposalUpdateProductInput {
  status?: ProposalStatus;
  name?: string | null;
  shortDescription?: string | null;
  categoryStatus?: ProposalStatus;
  usePendingSuggestion?: boolean;
}

export interface ProposalUpdateAttributeInput {
  status?: ProposalStatus;
  name?: string;
  value?: ProposalValue;
  type?: string;
  usePendingSuggestion?: boolean;
  dismissPendingSuggestion?: boolean;
}

export interface ProposalUpdateVariantInput {
  status?: ProposalStatus;
  name?: string;
  differentiators?: Array<{ attribute: string; value: ProposalValue }>;
}

export interface ProposalCreateVariantInput {
  name: string;
  differentiators: Array<{ attribute: string; value: ProposalValue }>;
  reason?: string;
}

export interface ProposalUpdatePresentationInput {
  status?: ProposalStatus;
  name?: string;
  reason?: string;
  unitsReference?: number | null;
  minimum?: number | null;
  step?: number | null;
}

@Injectable()
export class ImportadorProposalService {
  constructor(
    private readonly store: ImportadorDraftStore,
    private readonly catalog: CatalogContextService,
    private readonly validator: ProposalValidatorService,
    private readonly merger: ProposalMergeService,
    private readonly stateValidator: ProposalStateValidatorService,
  ) {}

  async ingest(
    draft: ImportadorDraft,
    text: string,
    messageId: string,
  ): Promise<ProposalIngestResult> {
    const extracted = extractProposalBlock(text);
    if (!extracted.detected) {
      return {
        detected: false,
        displayText: text,
        proposal: draft.structuredProposal,
        error: null,
        warnings: [],
      };
    }

    const fallback =
      extracted.rest.trim() ||
      'El agente devolvió una propuesta que no cumple el contrato. Revisa la pestaña Propuesta para pedir una corrección.';

    let parsed: unknown;
    try {
      parsed = JSON.parse(extracted.json);
    } catch {
      return {
        detected: true,
        displayText: fallback,
        proposal: draft.structuredProposal,
        error: 'El bloque de propuesta no es JSON válido.',
        warnings: [],
      };
    }

    const validation = await this.validator.validate(parsed);
    if (!validation.ok || !validation.proposal) {
      return {
        detected: true,
        displayText: fallback,
        proposal: draft.structuredProposal,
        error: validation.errors.join(' '),
        warnings: validation.warnings,
      };
    }

    const merged = this.merger.merge(draft.structuredProposal, {
      ...validation.proposal,
      sourceMessageId: messageId,
    });
    const snapshot = await this.catalog.getSnapshot();
    const warnings = this.stateValidator.recalculate(merged.proposal, snapshot);
    return {
      detected: true,
      displayText:
        extracted.rest.trim() ||
        'Propuesta estructurada generada. Revísala en la pestaña Propuesta.',
      proposal: merged.proposal,
      error: null,
      warnings,
    };
  }

  async buildCatalogContext(): Promise<string> {
    return this.catalog.buildPromptContext();
  }

  async buildGenerationPrompt(
    draft: ImportadorDraft,
    mode: 'generate' | 'retry',
  ): Promise<string> {
    const catalogContext = await this.buildCatalogContext();
    const decisionSummary = summarizeDecisions(draft.structuredProposal);
    const recent = draft.messages
      .slice(-6)
      .map((message) => `${message.role}: ${message.text}`)
      .join('\n')
      .slice(-3000);

    return [
      mode === 'retry'
        ? 'La propuesta anterior no cumplió el contrato. Genera una versión corregida.'
        : 'Genera la propuesta estructurada del producto.',
      '',
      'BORRADOR:',
      `Nombre provisional: ${draft.name}`,
      `Mensaje inicial: ${draft.initialMessage || '(sin mensaje inicial)'}`,
      recent ? `Últimos mensajes:\n${recent}` : '',
      decisionSummary ? `DECISIONES ACTUALES DEL USUARIO (no las sobrescribas):\n${decisionSummary}` : '',
      '',
      catalogContext,
      '',
      'CONTRATO JSON v1.0 (devuelve exactamente esta forma, en un único bloque ```json):',
      JSON.stringify(CONTRACT, null, 2),
      '',
      'REGLAS:',
      '- Distingue hechos observados de inferencias. Usa source=image_analysis solo para lo visible.',
      '- No inventes precios, stock, SKU, marcas, medidas, capacidades ni materiales.',
      '- Material y Tamaño son TEXTO; no cambies su tipo.',
      '- Color observado en una foto no implica que existan variantes vendibles.',
      '- Si falta un dato, usa null, "unknown" o status "needs_confirmation".',
      '- Usa status "proposed" o "needs_confirmation". No uses accepted/rejected/edited.',
      '- No incluyas campos de catálogo (attributeExists, valueExists, IDs): los calcula el backend.',
      '- Máximo 50 atributos, 50 variantes, 20 presentaciones y 30 incógnitas.',
      '- Justifica brevemente cada sugerencia en "reason".',
      mode === 'retry' && draft.proposalMeta.lastError
        ? `ERROR DE LA PROPUESTA ANTERIOR:\n${draft.proposalMeta.lastError}`
        : '',
    ]
      .filter(Boolean)
      .join('\n');
  }

  async updateProduct(id: string, input: ProposalUpdateProductInput): Promise<ImportadorDraft> {
    const draft = await this.store.get(id);
    this.requireProposal(draft);
    const catalog = await this.catalog.getSnapshot();

    return this.store.updateStructuredProposal(id, (proposal) => {
      const product = proposal.product;

      if (input.usePendingSuggestion && product.pendingSuggestion) {
        product.editedName = product.pendingSuggestion.name;
        product.editedShortDescription = product.pendingSuggestion.shortDescription;
        product.category = { ...product.pendingSuggestion.category, mergeStatus: 'unchanged' };
        product.status = 'edited';
        product.mergeStatus = 'unchanged';
        product.pendingSuggestion = null;
      }

      if (input.name !== undefined) {
        product.editedName = input.name?.trim() || null;
        product.status = 'edited';
        product.mergeStatus = 'unchanged';
      }
      if (input.shortDescription !== undefined) {
        product.editedShortDescription = input.shortDescription?.trim() || null;
        product.status = 'edited';
        product.mergeStatus = 'unchanged';
      }
      if (input.categoryStatus !== undefined) {
        if (input.categoryStatus === 'accepted' && !product.category.exists) {
          throw new BadRequestException(
            'La categoría propuesta no existe en el catálogo; no se puede aceptar.',
          );
        }
        const dependency = this.stateValidator.categoryDependency(proposal, catalog);
        if (input.categoryStatus === 'accepted' && dependency && !dependency.satisfied) {
          throw new BadRequestException(dependency.reason);
        }
        product.category.status = input.categoryStatus;
        product.category.mergeStatus = 'unchanged';
      }
      if (input.status !== undefined) {
        if (input.status === 'accepted') {
          const effectiveName = product.editedName ?? product.name;
          if (!effectiveName?.trim()) {
            throw new BadRequestException('No se puede aceptar un producto sin nombre.');
          }
        }
        product.status = input.status;
        product.mergeStatus = 'unchanged';
        if (input.status !== 'needs_confirmation') product.pendingSuggestion = null;
      }

      this.stateValidator.recalculate(proposal, catalog);
    });
  }

  async updateAttribute(
    id: string,
    attributeId: string,
    input: ProposalUpdateAttributeInput,
  ): Promise<ImportadorDraft> {
    const draft = await this.store.get(id);
    this.requireProposal(draft);
    const catalog = await this.catalog.getSnapshot();

    return this.store.updateStructuredProposal(id, (proposal) => {
      const attribute = proposal.attributes.find((item) => item.id === attributeId);
      if (!attribute) throw new NotFoundException('Atributo propuesto no encontrado.');

      if (input.dismissPendingSuggestion) {
        attribute.pendingSuggestion = null;
        attribute.mergeStatus = 'unchanged';
        this.stateValidator.recalculate(proposal, catalog);
        return;
      }

      const usePending = Boolean(input.usePendingSuggestion && attribute.pendingSuggestion);
      const pending = attribute.pendingSuggestion;
      const requestedName = usePending ? pending?.name : input.name;
      const requestedValue = usePending ? pending?.value : input.value;
      const requestedType = usePending ? pending?.type : input.type;

      const effectiveName = (requestedName ?? attribute.editedName ?? attribute.name).trim();
      const effectiveValue =
        requestedValue !== undefined
          ? requestedValue
          : attribute.editedValue !== null
            ? attribute.editedValue
            : attribute.value;
      const requestedTypeValue = (requestedType ?? attribute.type) as ProposalAttribute['type'];
      const catalogAttribute = effectiveName
        ? this.catalog.findAttribute(catalog, effectiveName)
        : null;
      const type = catalogAttribute?.type ?? requestedTypeValue;

      const parsed = parseValueForType(effectiveValue, type);
      if ('error' in parsed) {
        throw new BadRequestException(`Valor inválido: ${parsed.error}`);
      }
      const catalogValue =
        catalogAttribute && parsed.value !== null
          ? this.catalog.findValue(catalogAttribute, parsed.value as string | number | boolean)
          : null;

      if (input.status === 'accepted') {
        if (!effectiveName) throw new BadRequestException('El atributo necesita un nombre.');
        if (!isNonEmptyProposalValue(parsed.value)) {
          throw new BadRequestException(
            'No se puede aceptar un atributo sin un valor confirmado.',
          );
        }
      }

      attribute.name = effectiveName || attribute.name;
      attribute.type = type;
      attribute.value = parsed.value;
      if (requestedName !== undefined) attribute.editedName = requestedName.trim() || null;
      if (requestedValue !== undefined) attribute.editedValue = requestedValue;
      attribute.attributeExists = Boolean(catalogAttribute);
      attribute.valueExists = Boolean(catalogValue);
      attribute.existing = Boolean(catalogAttribute && catalogValue);
      attribute.attributeActive = Boolean(catalogAttribute?.active);
      attribute.valueActive = Boolean(catalogValue?.active);
      attribute.catalogAttributeId = catalogAttribute?.id ?? null;
      attribute.catalogValueId = catalogValue?.id ?? null;
      attribute.catalogAttributeName = catalogAttribute?.name ?? null;
      attribute.typeMismatch = Boolean(
        catalogAttribute && requestedTypeValue !== catalogAttribute.type,
      );
      if (usePending) {
        attribute.status = 'edited';
      } else if (input.status !== undefined) {
        attribute.status = input.status;
      } else if (
        input.name !== undefined ||
        input.value !== undefined ||
        input.type !== undefined
      ) {
        attribute.status = 'edited';
      }
      attribute.pendingSuggestion = null;
      attribute.mergeStatus = 'unchanged';
      attribute.updatedAt = new Date().toISOString();

      if (attribute.status === 'accepted' && !isNonEmptyProposalValue(attribute.value)) {
        throw new BadRequestException('No se puede aceptar un atributo sin valor.');
      }
      this.stateValidator.recalculate(proposal, catalog);
    });
  }

  async updateVariant(
    id: string,
    variantId: string,
    input: ProposalUpdateVariantInput,
  ): Promise<ImportadorDraft> {
    const draft = await this.store.get(id);
    this.requireProposal(draft);
    const catalog = await this.catalog.getSnapshot();

    return this.store.updateStructuredProposal(id, (proposal) => {
      const variant = proposal.variants.find((item) => item.id === variantId);
      if (!variant) throw new NotFoundException('Variante propuesta no encontrada.');

      if (input.name !== undefined) {
        variant.name = input.name.trim();
        variant.editedName = input.name.trim() || null;
      }
      if (input.differentiators !== undefined) {
        variant.differentiators = input.differentiators.map((diff) =>
          this.enrichDifferentiator(diff.attribute, diff.value, catalog),
        );
        variant.editedDifferentiators = variant.differentiators;
      }
      this.recomputeVariant(variant, proposal);

      if (input.status !== undefined) {
        if (input.status === 'accepted' && !variant.complete) {
          throw new BadRequestException(
            `La variante está incompleta: ${variant.missing.join(', ')}.`,
          );
        }
        variant.status = input.status;
      } else if (input.name !== undefined || input.differentiators !== undefined) {
        variant.status = 'edited';
      }
      variant.mergeStatus = 'unchanged';
      variant.updatedAt = new Date().toISOString();
      this.stateValidator.recalculate(proposal, catalog);
    });
  }

  async createVariant(
    id: string,
    input: ProposalCreateVariantInput,
  ): Promise<ImportadorDraft> {
    const catalog = await this.catalog.getSnapshot();

    return this.store.mutate(id, (draft) => {
      if (!draft.structuredProposal) {
        draft.structuredProposal = this.emptyProposal(draft);
      }
      const proposal = draft.structuredProposal;
      const variant: ProposalVariant = {
        id: `var_${randomUUID()}`,
        name: input.name.trim(),
        differentiators: input.differentiators.map((diff) =>
          this.enrichDifferentiator(diff.attribute, diff.value, catalog),
        ),
        reason: input.reason?.trim() || 'Variante agregada manualmente por el usuario.',
        status: 'proposed',
        mergeStatus: 'new',
        complete: false,
        missing: [],
        editedName: null,
        editedDifferentiators: null,
        pendingSuggestion: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      this.recomputeVariant(variant, proposal);
      if (!variant.complete) variant.status = 'needs_confirmation';
      proposal.variants.push(variant);
      this.stateValidator.recalculate(proposal, catalog);
      draft.proposalMeta.lastWarnings = proposal.validation.warnings;
    });
  }

  async updatePresentation(
    id: string,
    presentationId: string,
    input: ProposalUpdatePresentationInput,
  ): Promise<ImportadorDraft> {
    const draft = await this.store.get(id);
    this.requireProposal(draft);
    const catalog = await this.catalog.getSnapshot();

    return this.store.updateStructuredProposal(id, (proposal) => {
      const presentation = proposal.presentations.find(
        (item) => item.id === presentationId,
      );
      if (!presentation) throw new NotFoundException('Presentación propuesta no encontrada.');

      if (input.name !== undefined) presentation.name = input.name.trim();
      if (input.reason !== undefined) presentation.reason = input.reason.trim();
      if (input.unitsReference !== undefined) presentation.unitsReference = input.unitsReference;
      if (input.minimum !== undefined) presentation.minimum = input.minimum;
      if (input.step !== undefined) presentation.step = input.step;
      this.recomputePresentation(presentation);
      if (input.status !== undefined) {
        if (input.status === 'accepted' && !presentation.complete) {
          throw new BadRequestException(
            `La presentación está incompleta: ${presentation.missing.join(', ')}.`,
          );
        }
        presentation.status = input.status;
      } else if (
        input.name !== undefined ||
        input.reason !== undefined ||
        input.unitsReference !== undefined ||
        input.minimum !== undefined ||
        input.step !== undefined
      ) {
        presentation.status = 'edited';
      }
      presentation.mergeStatus = 'unchanged';
      presentation.updatedAt = new Date().toISOString();
      this.stateValidator.recalculate(proposal, catalog);
    });
  }

  private requireProposal(draft: ImportadorDraft): StructuredProposal {
    if (!draft.structuredProposal) {
      throw new NotFoundException('El borrador no tiene una propuesta estructurada.');
    }
    return draft.structuredProposal;
  }

  private enrichDifferentiator(
    attribute: string,
    value: ProposalValue,
    catalog: CatalogSnapshot,
  ): ProposalDifferentiator {
    const catalogAttribute = attribute
      ? this.catalog.findAttribute(catalog, attribute)
      : null;
    const parsed = catalogAttribute
      ? parseValueForType(value, catalogAttribute.type)
      : { value, warning: null };
    if ('error' in parsed) {
      throw new BadRequestException(`Valor inválido para "${attribute}": ${parsed.error}`);
    }
    const catalogValue =
      catalogAttribute && parsed.value !== null
        ? this.catalog.findValue(catalogAttribute, parsed.value as string | number | boolean)
        : null;
    return {
      attribute: attribute.trim(),
      value: parsed.value,
      attributeExists: Boolean(catalogAttribute),
      valueExists: Boolean(catalogValue),
      catalogAttributeId: catalogAttribute?.id ?? null,
      catalogValueId: catalogValue?.id ?? null,
      typeMismatch: Boolean(catalogAttribute && value !== parsed.value),
    };
  }

  private recomputeVariant(variant: ProposalVariant, proposal: StructuredProposal): void {
    const missing: string[] = [];
    if (!variant.name.trim()) missing.push('nombre');
    if (variant.differentiators.length === 0) missing.push('atributos diferenciadores');
    if (variant.differentiators.some((diff) => !isNonEmptyProposalValue(diff.value))) {
      missing.push('valor de un diferenciador');
    }
    const axisName = proposal.variantAxis.attributeName;
    if (axisName) {
      const axis = variant.differentiators.find(
        (diff) => normalizeKey(diff.attribute) === normalizeKey(axisName),
      );
      if (!axis || !isNonEmptyProposalValue(axis.value)) {
        missing.push(`valor del eje "${axisName}"`);
      }
    }
    variant.complete = missing.length === 0;
    variant.missing = missing;
    if (!variant.complete && variant.status === 'accepted') {
      variant.status = 'needs_confirmation';
    }
  }

  private recomputePresentation(presentation: ProposalPresentation): void {
    const missing: string[] = [];
    if (!presentation.name.trim()) missing.push('nombre');
    if (presentation.unitsReference === null) missing.push('unidades de referencia');
    if (presentation.minimum === null) missing.push('mínimo');
    if (presentation.step === null) missing.push('salto');
    if (
      presentation.minimum !== null &&
      presentation.step !== null &&
      presentation.minimum % presentation.step !== 0
    ) {
      missing.push('mínimo múltiplo del salto');
    }
    presentation.complete = missing.length === 0;
    presentation.missing = missing;
    if (!presentation.complete && presentation.status === 'accepted') {
      presentation.status = 'needs_confirmation';
    }
  }

  private emptyProposal(draft: ImportadorDraft): StructuredProposal {
    const now = new Date().toISOString();
    return {
      schemaVersion: '1.0',
      generatedAt: now,
      sourceMessageId: null,
      product: {
        name: draft.name,
        shortDescription: null,
        editedName: null,
        editedShortDescription: null,
        category: {
          name: null,
          slug: null,
          idCategoria: null,
          exists: false,
          status: 'needs_confirmation',
          mergeStatus: 'new',
          reason: null,
          dependency: null,
        },
        reason: 'Propuesta creada al agregar una variante manual.',
        status: 'needs_confirmation',
        mergeStatus: 'new',
        pendingSuggestion: null,
      },
      variantAxis: {
        attributeName: null,
        attributeExists: false,
        catalogAttributeId: null,
        reason: '',
        status: 'needs_confirmation',
        mergeStatus: 'new',
      },
      attributes: [],
      variants: [],
      presentations: [],
      unknowns: [],
      validation: {
        valid: true,
        errors: [],
        warnings: [],
        checkedAt: now,
      },
    };
  }
}

function extractProposalBlock(text: string): {
  detected: boolean;
  json: string;
  rest: string;
} {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) {
    return {
      detected: true,
      json: fenced[1].trim(),
      rest: text.replace(fenced[0], '').trim(),
    };
  }
  const first = text.indexOf('{');
  const last = text.lastIndexOf('}');
  if (first >= 0 && last > first) {
    const candidate = text.slice(first, last + 1);
    if (candidate.includes('"version"') && candidate.includes('"attributes"')) {
      return {
        detected: true,
        json: candidate,
        rest: `${text.slice(0, first)}\n${text.slice(last + 1)}`.trim(),
      };
    }
  }
  return { detected: false, json: '', rest: text };
}

export function summarizeDecisions(proposal: StructuredProposal | null): string {
  if (!proposal) return '';
  const lines: string[] = [];
  const productName = proposal.product.editedName ?? proposal.product.name;
  if (proposal.product.status !== 'proposed' || productName) {
    lines.push(
      `Producto: nombre="${productName ?? ''}", estado=${proposal.product.status}.`,
    );
  }
  const decidedAttributes = proposal.attributes.filter(
    (attribute) =>
      attribute.status === 'accepted' ||
      attribute.status === 'edited' ||
      attribute.status === 'rejected',
  );
  for (const attribute of decidedAttributes) {
    const name = attribute.editedName ?? attribute.name;
    const value =
      attribute.editedValue !== null ? attribute.editedValue : attribute.value;
    lines.push(
      `Atributo ${attribute.status}: ${name} = ${String(value ?? 'sin valor')}.`,
    );
  }
  const decidedVariants = proposal.variants.filter(
    (variant) =>
      variant.status === 'accepted' ||
      variant.status === 'edited' ||
      variant.status === 'rejected',
  );
  for (const variant of decidedVariants) {
    lines.push(`Variante ${variant.status}: ${variant.name}.`);
  }
  for (const presentation of proposal.presentations) {
    lines.push(
      `Presentación ${presentation.status}: ${presentation.name} ` +
        `(unidades=${presentation.unitsReference ?? 'sin confirmar'}, ` +
        `mínimo=${presentation.minimum ?? 'sin confirmar'}, ` +
        `salto=${presentation.step ?? 'sin confirmar'}).`,
    );
  }
  if (proposal.variantAxis.attributeName) {
    lines.push(`Eje de variantes: ${proposal.variantAxis.attributeName}.`);
  }
  return lines.join('\n');
}
