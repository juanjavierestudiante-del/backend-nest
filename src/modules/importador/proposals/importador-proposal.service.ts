import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type {
  ImportadorDraft,
  ProposalAttribute,
  ProposalDifferentiator,
  ProposalPresentation,
  ProposalRegenerationScope,
  ProposalStatus,
  ProposalType,
  ProposalValue,
  ProposalVariant,
  StructuredProposal,
} from '../importador.types.js';
import { FichaApprovalService } from '../approval/ficha-approval.service.js';
import { generarSlug } from '../../../common/utils/slug.util.js';
import {
  buildSelectedProductContextPrompt,
  buildWorkModePrompt,
} from '../products/importador-product-context.service.js';
import type {
  CatalogCategorySnapshot,
  CatalogSnapshot,
} from './catalog-context.service.js';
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
    brand: 'string|null',
    description: 'string|null',
    source: 'user_input|image_analysis|catalog|agent_inference',
    confidence: 'high|medium|low|unknown',
    category: {
      name: 'string|null',
      slug: 'string|null',
      parentName: 'string|null (opcional para categoria nueva)',
      reason: 'string|null',
    },
    reason: 'string',
  },
  variantAxis: {
    attributeName: 'string|null',
    source: 'user_input|image_analysis|catalog|agent_inference',
    confidence: 'high|medium|low|unknown',
    reason: 'string',
  },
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
      order: 'number|null (orden comercial sugerido)',
      source: 'user_input|image_analysis|catalog|agent_inference',
      confidence: 'high|medium|low|unknown',
    },
  ],
  presentations: [
    {
      name: 'string',
      unitsReference: 'number|null',
      minimum: 'number|null',
      step: 'number|null',
      order: 'number|null (orden comercial sugerido)',
      principal: 'boolean (presentación principal sugerida)',
      reason: 'string',
      status: 'proposed|needs_confirmation',
      source: 'user_input|image_analysis|catalog|agent_inference',
      confidence: 'high|medium|low|unknown',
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

export interface PreparedProposalResponse {
  detected: boolean;
  displayText: string;
  error: string | null;
  warnings: string[];
  incoming: StructuredProposal | null;
  scope: ProposalRegenerationScope;
  catalogSnapshot: CatalogSnapshot | null;
}

export interface ProposalUpdateProductInput {
  status?: ProposalStatus;
  name?: string | null;
  shortDescription?: string | null;
  brand?: string | null;
  description?: string | null;
  categoryStatus?: ProposalStatus;
  usePendingSuggestion?: boolean;
  dismissPendingSuggestion?: boolean;
}

export interface ProposalUpdateVariantAxisInput {
  status?: ProposalStatus;
  attributeName?: string | null;
  noVariantsConfirmed?: boolean;
  usePendingSuggestion?: boolean;
  dismissPendingSuggestion?: boolean;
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
  order?: number;
  differentiators?: Array<{ attribute: string; value: ProposalValue }>;
  usePendingSuggestion?: boolean;
  dismissPendingSuggestion?: boolean;
}

export interface ProposalCreateVariantInput {
  name: string;
  differentiators: Array<{ attribute: string; value: ProposalValue }>;
  reason?: string;
  order?: number;
}

export interface ProposalUpdatePresentationInput {
  status?: ProposalStatus;
  name?: string;
  reason?: string;
  unitsReference?: number | null;
  minimum?: number | null;
  step?: number | null;
  order?: number;
  principal?: boolean;
  usePendingSuggestion?: boolean;
  dismissPendingSuggestion?: boolean;
}

export interface ProposalUpdateCategoryInput {
  idCategoria?: number;
  name?: string;
  slug?: string;
  idCategoriaPadre?: number | null;
  status?: ProposalStatus;
}

export interface ProposalCreatePresentationInput {
  name: string;
  unitsReference: number;
  minimum: number;
  step: number;
  order?: number;
  principal?: boolean;
  reason?: string;
}

export interface ProposalCreateAttributeInput {
  idAtributo: number;
  idValor: number;
  reason?: string;
}

export interface ProposalCreateCustomAttributeInput {
  name: string;
  value: ProposalValue;
  type: 'TEXTO' | 'NUMERO' | 'BOOLEANO';
  reason?: string;
}

export interface ImportadorCategoryOption {
  idCategoria: number;
  name: string;
  slug: string;
  path: string;
}

export interface ImportadorAttributeValueOption {
  idValor: number;
  value: string;
}

export interface ImportadorAttributeOption {
  idAtributo: number;
  name: string;
  type: ProposalType;
  unit: string | null;
  values: ImportadorAttributeValueOption[];
}

const VALID_REGENERATION_SCOPES = new Set<ProposalRegenerationScope>([
  'all',
  'product',
  'attributes',
  'variants',
  'colors',
  'presentations',
]);

@Injectable()
export class ImportadorProposalService {
  constructor(
    private readonly store: ImportadorDraftStore,
    private readonly catalog: CatalogContextService,
    private readonly validator: ProposalValidatorService,
    private readonly merger: ProposalMergeService,
    private readonly stateValidator: ProposalStateValidatorService,
    @Optional()
    private readonly approval?: FichaApprovalService,
  ) {}

  private syncDraftState(draft: ImportadorDraft): void {
    this.approval?.syncApprovalAfterChange(draft);
  }

  private recordHistory(
    draft: ImportadorDraft,
    entry: Parameters<ImportadorDraftStore['appendDecisionHistory']>[1],
  ): void {
    this.store.appendDecisionHistory(draft, entry);
  }

  /**
   * Parses and validates the agent response without reading or mutating any
   * draft. The caller can merge the prepared response against the current
   * persisted draft inside its lock, avoiding stale-draft overwrites.
   */
  async prepareProposalResponse(
    text: string,
    messageId: string,
    scope: ProposalRegenerationScope = 'all',
  ): Promise<PreparedProposalResponse> {
    const extracted = extractProposalBlock(text);
    if (!extracted.detected) {
      return {
        detected: false,
        displayText: text,
        error: null,
        warnings: [],
        incoming: null,
        scope,
        catalogSnapshot: null,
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
        error: 'El bloque de propuesta no es JSON válido.',
        warnings: [],
        incoming: null,
        scope,
        catalogSnapshot: null,
      };
    }

    const validation = await this.validator.validate(parsed);
    if (!validation.ok || !validation.proposal) {
      return {
        detected: true,
        displayText: fallback,
        error: validation.errors.join(' '),
        warnings: validation.warnings,
        incoming: null,
        scope,
        catalogSnapshot: null,
      };
    }

    if (!VALID_REGENERATION_SCOPES.has(scope)) {
      return {
        detected: true,
        displayText: fallback,
        error: 'Sección de regeneración inválida.',
        warnings: [],
        incoming: null,
        scope,
        catalogSnapshot: null,
      };
    }

    const catalogSnapshot = await this.catalog.getSnapshot();
    return {
      detected: true,
      displayText:
        extracted.rest.trim() ||
        'Propuesta estructurada generada. Revísala en la pestaña Propuesta.',
      error: null,
      warnings: validation.warnings,
      incoming: { ...validation.proposal, sourceMessageId: messageId },
      scope,
      catalogSnapshot,
    };
  }

  /**
   * Synchronous merge over the supplied, currently locked draft. Never reads
   * persistence itself, so it is safe to call inside ImportadorDraftStore.mutate.
   */
  mergePreparedProposal(
    draft: ImportadorDraft,
    prepared: PreparedProposalResponse,
  ): ProposalIngestResult {
    if (!prepared.detected) {
      return {
        detected: false,
        displayText: prepared.displayText,
        proposal: draft.structuredProposal,
        error: null,
        warnings: [],
      };
    }
    if (prepared.error || !prepared.incoming) {
      return {
        detected: true,
        displayText: prepared.displayText,
        proposal: draft.structuredProposal,
        error: prepared.error,
        warnings: prepared.warnings,
      };
    }
    if (!VALID_REGENERATION_SCOPES.has(prepared.scope)) {
      return {
        detected: true,
        displayText: prepared.displayText,
        proposal: draft.structuredProposal,
        error: 'Sección de regeneración inválida.',
        warnings: [],
      };
    }
    if (prepared.scope !== 'all' && !draft.structuredProposal) {
      return {
        detected: true,
        displayText: prepared.displayText,
        proposal: null,
        error: 'No hay ficha existente para regenerar una sección.',
        warnings: [],
      };
    }
    const merged = draft.structuredProposal && prepared.scope !== 'all'
      ? this.merger.mergeSection(draft.structuredProposal, prepared.incoming, prepared.scope)
      : this.merger.merge(draft.structuredProposal, prepared.incoming);
    const snapshot = prepared.catalogSnapshot ?? null;
    if (!snapshot) {
      return {
        detected: true,
        displayText: prepared.displayText,
        proposal: draft.structuredProposal,
        error: 'No se obtuvo el catálogo vigente para aplicar la propuesta.',
        warnings: [],
      };
    }
    const stateWarnings = this.stateValidator.recalculate(merged.proposal, snapshot);
    const warnings = [...new Set([...merged.warnings, ...stateWarnings])];
    return {
      detected: true,
      displayText: prepared.displayText,
      proposal: merged.proposal,
      error: null,
      warnings,
    };
  }

  async ingest(
    draft: ImportadorDraft,
    text: string,
    messageId: string,
    scope: ProposalRegenerationScope = 'all',
  ): Promise<ProposalIngestResult> {
    const prepared = await this.prepareProposalResponse(text, messageId, scope);
    return this.mergePreparedProposal(draft, prepared);
  }

  async buildCatalogContext(): Promise<string> {
    return this.catalog.buildPromptContext();
  }

  buildDraftContext(draft: ImportadorDraft): string {
    const parts = [
      buildWorkModePrompt(draft),
      buildSelectedProductContextPrompt(draft),
    ].filter(Boolean);
    const current = summarizeCurrentProposal(draft.structuredProposal);
    parts.push(
      current
        ? `[FICHA ACTUAL DEL BORRADOR (estado persistido; incluye decisiones humanas accepted/edited/rejected)]\n${current}`
        : '[FICHA ACTUAL DEL BORRADOR]\nTodavía no hay propuesta estructurada; si el usuario pide cambios, genera el contrato completo.',
    );
    return parts.join('\n\n');
  }

  /**
   * Contexto completo para mensajes libres del chat. Incluye el contrato y las
   * reglas para que el agente no tenga que improvisar la estructura ni perder
   * el esquema cuando la sesión ya existe.
   */
  buildUserMessageContext(draft: ImportadorDraft): string {
    return [
      this.buildDraftContext(draft),
      '',
      '[INSTRUCCIONES PARA RESPONDER DESDE EL CHAT]',
      'Cuando el usuario describa un producto, pida completar/editar la ficha o solicite una propuesta, responde con un único bloque ```json que cumpla EXACTAMENTE el contrato v1.0 indicado abajo, sin texto adicional fuera del bloque.',
      'No omitas campos obligatorios: product debe incluir name, shortDescription, category y reason; cada elemento de attributes debe incluir name, value, type, status, confidence, source y reason; cada variant debe incluir name, reason y al menos un differentiator; cada presentation debe incluir name, unitsReference, minimum, step y reason.',
      'El catálogo activo (categorías hoja, atributos y valores) se incluye en este mismo mensaje: úsalo siempre y nunca afirmes que no se recibió el catálogo. Elige una categoría hoja existente cuando corresponda y usa nombres de atributos y valores existentes.',
      'Mapea sinónimos claros al valor activo más cercano del catálogo (por ejemplo, si el usuario dice "foil" y el catálogo tiene Material = Aluminio/Foil, usa Aluminio/Foil) y no inventes atributos como Forma si no existen en el catálogo; si un dato no existe o falta, indícalo en unknowns en lugar de inventarlo.',
      'No propongas atributos existentes con value null: si falta el valor, descríbelo en unknowns y no lo incluyas como atributo confirmado. Si el usuario no indicó tamaño, medida o unidad de venta, no rellenes esos campos con suposiciones.',
      'Si el usuario solo hace una pregunta conversacional que no pide crear o modificar la ficha, responde en texto breve sin inventar datos.',
      '',
      this.buildContractAndRules(),
    ].join('\n');
  }

  private buildContractAndRules(): string {
    return [
      'CONTRATO JSON v1.0 (devuelve exactamente esta forma, en un único bloque ```json):',
      JSON.stringify(CONTRACT, null, 2),
      '',
      'REGLAS:',
      '- Distingue hechos observados de inferencias y de instrucciones del usuario. Usa source=image_analysis solo para lo visible.',
      '- Puedes sugerir información, pero nunca apruebas la ficha ni tomas decisiones humanas.',
      '- El producto debe usar una categoría hoja activa del catálogo y respetar las relaciones categoría-atributo indicadas.',
      '- El atributo principal es opcional, único y queda inmutable una vez creado el producto. Las variantes usan valores activos de ese atributo; si no hay atributo principal existe una única variante automática. No cambies el eje de variantes de un producto existente.',
      '- Usa solo atributos y valores existentes y activos del catálogo, con el valor compatible con el tipo TEXTO/NUMERO/BOOLEANO. No inventes atributos ni valores nuevos, no dupliques el atributo principal como secundario ni repitas valores.',
      '- Presentaciones: nombre, unidadesReferencia, mínimo, salto, principal, orden y estado. El mínimo debe ser múltiplo del salto y solo puede existir una presentación principal activa.',
      '- No inventes información comercial: precios, stock, SKU, códigos de barras, peso, marcas, materiales, dimensiones, capacidades ni especificaciones técnicas no proporcionadas.',
      '- Si no existe evidencia suficiente, indica desconocimiento usando null, "unknown" o status "needs_confirmation"; si una decisión importante no está clara, formúlala como incógnita.',
      '- Identifica en unknowns los datos necesarios que no puedan representarse con el contrato v1.0; no amplíes el contrato por tu cuenta.',
      '- No elimines ni reemplaces información humana protegida (accepted, edited o rejected).',
      '- Respeta el modo de trabajo: en reference el producto seleccionado es solo referencia para un producto nuevo independiente y no se copia todo automáticamente; en existing-copy estás editando una copia local de un producto existente y no cambias su atributo principal.',
      '- Los datos del snapshot fuera del contrato v1.0 (precios, stock, SKU, códigos de barras, peso, marcas, imágenes, SEO, etc.) se preservan fuera de la propuesta: no los sobrescribas, no los inventes y no los incluyas en el JSON.',
      '- noVariantsConfirmed es una decisión humana: no envíes ni decidas ese campo.',
      '- Material y Tamaño son TEXTO; no cambies su tipo.',
      '- Color observado en una foto no implica que existan variantes vendibles.',
      '- Usa status "proposed" o "needs_confirmation". No uses accepted/rejected/edited.',
      '- Puedes sugerir brand, description, order y principal, pero el usuario decide su aceptación final.',
      '- No incluyas campos de catálogo (attributeExists, valueExists, IDs): los calcula el backend.',
      '- Máximo 50 atributos, 50 variantes, 20 presentaciones y 30 incógnitas.',
      '- Justifica brevemente cada sugerencia en "reason".',
      '- Si el alcance es parcial, devuelve igualmente el contrato completo: el backend solo aplicará la sección indicada.',
    ].join('\n');
  }

  async buildGenerationPrompt(
    draft: ImportadorDraft,
    mode: 'generate' | 'retry',
    options: { scope?: ProposalRegenerationScope; instruction?: string } = {},
  ): Promise<string> {
    const catalogContext = await this.buildCatalogContext();
    const decisionSummary = summarizeDecisions(draft.structuredProposal);
    const currentSummary = summarizeCurrentProposal(draft.structuredProposal);
    const modeContext = buildWorkModePrompt(draft);
    const selectedProductContext = buildSelectedProductContextPrompt(draft);
    const scope = options.scope ?? 'all';
    if (!VALID_REGENERATION_SCOPES.has(scope)) {
      throw new BadRequestException('Sección de regeneración inválida.');
    }
    if (scope !== 'all' && !draft.structuredProposal) {
      throw new BadRequestException('No hay una ficha existente para regenerar una sección.');
    }
    const recent = draft.messages
      .slice(-6)
      .map((message) => `${message.role}: ${message.text}`)
      .join('\n')
      .slice(-3000);
    const scopeInstructions: Record<ProposalRegenerationScope, string> = {
      all: 'Genera la ficha completa.',
      product:
        'Regenera SOLO product (nombre, descripción corta, marca opcional, descripción adicional y categoría). No cambies atributos, eje, variantes ni presentaciones.',
      attributes:
        'Regenera SOLO attributes (atributos principales y secundarios con sus valores). No cambies producto, eje, variantes ni presentaciones.',
      variants:
        'Regenera SOLO variantAxis y variants (eje, variantes/colores, diferenciadores y orden comercial). No cambies producto, atributos ni presentaciones.',
      colors:
        'Regenera SOLO las variantes/colores y sus diferenciadores. No cambies producto, atributos ni presentaciones.',
      presentations:
        'Regenera SOLO presentations (presentaciones, orden y estructura). No cambies producto, atributos ni variantes.',
    };

    return [
      mode === 'retry'
        ? 'La propuesta anterior no cumplió el contrato. Genera una versión corregida.'
        : scope === 'all'
          ? 'Genera la propuesta estructurada del producto.'
          : 'Regenera la sección solicitada de la ficha.',
      '',
      'BORRADOR:',
      `Nombre provisional: ${draft.name}`,
      `Mensaje inicial: ${draft.initialMessage || '(sin mensaje inicial)'}`,
      recent ? `Últimos mensajes:\n${recent}` : '',
      `ALCANCE DE REGENERACIÓN: ${scope}. ${scopeInstructions[scope]}`,
      modeContext,
      selectedProductContext,
      currentSummary
        ? `FICHA ACTUAL DEL BORRADOR (estado persistido; incluye decisiones humanas accepted/edited/rejected):\n${currentSummary}`
        : '',
      options.instruction?.trim()
        ? `INSTRUCCIÓN DEL USUARIO (prioritaria):\n${options.instruction.trim()}`
        : '',
      decisionSummary ? `DECISIONES ACTUALES DEL USUARIO (no las sobrescribas):\n${decisionSummary}` : '',
      '',
      catalogContext,
      '',
      this.buildContractAndRules(),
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
    const catalog = await this.catalog.getFreshSnapshot();

    return this.store.updateStructuredProposal(id, (proposal, targetDraft) => {
      const product = proposal.product;

      if (input.dismissPendingSuggestion) {
        product.pendingSuggestion = null;
        product.mergeStatus = 'unchanged';
        this.stateValidator.recalculate(proposal, catalog);
        this.syncDraftState(targetDraft);
        this.recordHistory(targetDraft, {
          action: 'product_suggestion_dismissed',
          section: 'product',
          status: product.status,
          detail: 'Sugerencia de producto descartada por el usuario.',
        });
        return;
      }

      if (input.usePendingSuggestion && product.pendingSuggestion) {
        product.editedName = product.pendingSuggestion.name;
        product.editedShortDescription = product.pendingSuggestion.shortDescription;
        if (product.pendingSuggestion.brand !== undefined) {
          product.editedBrand = product.pendingSuggestion.brand;
        }
        if (product.pendingSuggestion.description !== undefined) {
          product.editedDescription = product.pendingSuggestion.description;
        }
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
      if (input.brand !== undefined) {
        product.editedBrand = input.brand?.trim() || null;
        product.status = 'edited';
        product.mergeStatus = 'unchanged';
      }
      if (input.description !== undefined) {
        product.editedDescription = input.description?.trim() || null;
        product.status = 'edited';
        product.mergeStatus = 'unchanged';
      }
      if (input.categoryStatus !== undefined) {
        if (input.categoryStatus === 'accepted') {
          const found = this.catalog.findLeafCategory(
            catalog,
            product.category.name,
            product.category.slug,
          );
          if (!product.category.exists || !found) {
            throw new BadRequestException(
              'La categoría propuesta no existe como categoría hoja activa; no se puede aceptar.',
            );
          }
          product.category.exists = true;
          product.category.idCategoria = found.id;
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
      this.syncDraftState(targetDraft);
      this.recordHistory(targetDraft, {
        action: 'product_updated',
        section: 'product',
        status: product.status,
        detail:
          input.status !== undefined
            ? `Estado de producto: ${input.status}`
            : input.name !== undefined ||
                input.shortDescription !== undefined ||
                input.brand !== undefined ||
                input.description !== undefined
              ? 'Producto editado por el usuario'
              : 'Producto/categoría actualizado',
      });
    });
  }

  async listCategoryOptions(): Promise<ImportadorCategoryOption[]> {
    const snapshot = await this.catalog.getFreshSnapshot();
    return snapshot.categories
      .filter((category) => category.active && category.leaf)
      .map((category) => ({
        idCategoria: category.id,
        name: category.name,
        slug: category.slug,
        path: category.path,
      }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  /**
   * Acepta en una sola operacion todas las secciones y elementos pendientes
   * que cumplan las reglas actuales. Los rechazados se conservan y los
   * elementos incompletos no se aceptan; la validacion seguira mostrando
   * cualquier bloqueo restante.
   */
  async acceptAll(id: string): Promise<ImportadorDraft> {
    const catalog = await this.catalog.getFreshSnapshot();
    return this.store.mutate(id, (draft) => {
      const proposal = draft.structuredProposal;
      if (!proposal) {
        throw new NotFoundException(
          'El borrador no tiene una propuesta estructurada para aceptar.',
        );
      }
      const now = new Date().toISOString();

      if (
        proposal.product.status !== 'rejected' &&
        (proposal.product.editedName ?? proposal.product.name ?? '').trim()
      ) {
        proposal.product.status = 'accepted';
        proposal.product.mergeStatus = 'unchanged';
        proposal.product.pendingSuggestion = null;
      }

      for (const attribute of proposal.attributes) {
        if (attribute.status === 'rejected') continue;
        const name = (attribute.editedName ?? attribute.name ?? '').trim();
        const value =
          attribute.editedValue !== null && attribute.editedValue !== undefined
            ? attribute.editedValue
            : attribute.value;
        if (!name || !isNonEmptyProposalValue(value)) continue;
        if (attribute.attributeExists) {
          if (!attribute.attributeActive) continue;
          if (attribute.valueExists && !attribute.valueActive) continue;
        } else if (attribute.type === 'unknown') {
          continue;
        }
        attribute.status = 'accepted';
        attribute.mergeStatus = 'unchanged';
        attribute.pendingSuggestion = null;
        attribute.updatedAt = now;
      }

      const category = proposal.product.category;
      const foundCategory = this.catalog.findLeafCategory(
        catalog,
        category.name,
        category.slug,
      );
      const dependency = this.stateValidator.categoryDependency(proposal, catalog);
      const dependencyOk = !dependency || dependency.satisfied;
      if (category.status !== 'rejected' && dependencyOk) {
        if (foundCategory) {
          category.name = foundCategory.name;
          category.slug = foundCategory.slug;
          category.idCategoria = foundCategory.id;
          category.exists = true;
          category.status = 'accepted';
          category.mergeStatus = 'unchanged';
          category.pendingSuggestion = null;
        } else if ((category.name ?? '').trim()) {
          const nombre = category.name!.trim();
          const parentOk =
            category.idCategoriaPadre === undefined ||
            category.idCategoriaPadre === null ||
            catalog.categories.some(
              (item) => item.id === category.idCategoriaPadre && item.active,
            );
          const slug = category.slug?.trim() || generarSlug(nombre);
          if (parentOk && slug && nombre.length <= 100) {
            category.name = nombre;
            category.slug = slug;
            category.idCategoria = null;
            category.exists = false;
            category.status = 'accepted';
            category.mergeStatus = 'unchanged';
            category.pendingSuggestion = null;
          }
        }
      }

      const axis = proposal.variantAxis;
      const axisName = (axis.attributeName ?? '').trim();
      const axisAttribute = axisName ? this.catalog.findAttribute(catalog, axisName) : null;
      const activeVariants = proposal.variants.filter(
        (variant) => variant.status !== 'rejected',
      );
      if (
        axis.status !== 'rejected' &&
        !(axis.noVariantsConfirmed && activeVariants.length > 0)
      ) {
        if (axis.noVariantsConfirmed) {
          axis.status = 'accepted';
          axis.mergeStatus = 'unchanged';
          axis.pendingSuggestion = null;
        } else if (axisName && (!axisAttribute || axisAttribute.active)) {
          axis.attributeName = axisName;
          axis.attributeExists = Boolean(axisAttribute);
          axis.catalogAttributeId = axisAttribute?.id ?? null;
          axis.status = 'accepted';
          axis.mergeStatus = 'unchanged';
          axis.pendingSuggestion = null;
        }
      }

      for (const variant of proposal.variants) {
        if (variant.status === 'rejected' || !variant.complete) continue;
        variant.status = 'accepted';
        variant.mergeStatus = 'unchanged';
        variant.pendingSuggestion = null;
        variant.updatedAt = now;
      }

      for (const presentation of proposal.presentations) {
        if (presentation.status === 'rejected' || !presentation.complete) continue;
        presentation.status = 'accepted';
        presentation.mergeStatus = 'unchanged';
        presentation.pendingSuggestion = null;
        presentation.updatedAt = now;
      }

      this.stateValidator.recalculate(proposal, catalog);
      this.syncDraftState(draft);
      this.recordHistory(draft, {
        action: 'accept_all',
        section: 'all',
        status: 'accepted',
        detail: 'Aceptación masiva de secciones pendientes desde la página local.',
      });
      draft.proposalMeta.lastWarnings = proposal.validation.warnings;
    });
  }

  async updateCategory(
    id: string,
    input: ProposalUpdateCategoryInput,
  ): Promise<ImportadorDraft> {
    const draft = await this.store.get(id);
    this.requireProposal(draft);
    const catalog = await this.catalog.getFreshSnapshot();

    return this.store.updateStructuredProposal(id, (proposal, targetDraft) => {
      const category = proposal.product.category;
      if (
        input.idCategoria === undefined &&
        input.name === undefined &&
        input.slug === undefined &&
        input.idCategoriaPadre === undefined &&
        input.status !== undefined
      ) {
        if (input.status === 'accepted') {
          const found = this.catalog.findLeafCategory(
            catalog,
            category.name,
            category.slug,
          );
          if (found) {
            category.name = found.name;
            category.slug = found.slug;
            category.idCategoria = found.id;
            category.exists = true;
          } else if (category.exists === true || category.idCategoria !== null) {
            throw new BadRequestException(
              'La categoría debe ser una categoría hoja activa válida.',
            );
          } else {
            const nombre = (category.name ?? '').trim();
            if (!nombre) {
              throw new BadRequestException('La categoría nueva necesita un nombre.');
            }
            if (nombre.length > 100) {
              throw new BadRequestException(
                'El nombre de la categoría supera 100 caracteres.',
              );
            }
            const collides = catalog.categories.some(
              (item) =>
                normalizeKey(item.name) === normalizeKey(nombre) ||
                (category.slug &&
                  normalizeKey(item.slug) === normalizeKey(category.slug)),
            );
            if (collides) {
              throw new BadRequestException(
                'Ya existe una categoría con ese nombre o slug en el catálogo; elige otra o selecciónala.',
              );
            }
            if (
              category.idCategoriaPadre !== undefined &&
              category.idCategoriaPadre !== null &&
              !catalog.categories.some(
                (item) => item.id === category.idCategoriaPadre && item.active,
              )
            ) {
              throw new BadRequestException(
                'La categoría padre seleccionada no existe o está inactiva.',
              );
            }
            const slug = category.slug?.trim() || generarSlug(nombre);
            if (!slug) {
              throw new BadRequestException(
                'El nombre de la categoría no permite generar un slug.',
              );
            }
            category.name = nombre;
            category.slug = slug;
            category.idCategoria = null;
            category.idCategoriaPadre = category.idCategoriaPadre ?? null;
            category.exists = false;
          }
          const dependency = this.stateValidator.categoryDependency(proposal, catalog);
          category.dependency = dependency;
          if (dependency && !dependency.satisfied) {
            throw new BadRequestException(dependency.reason);
          }
          category.status = 'accepted';
        } else {
          category.status = input.status;
        }
        category.mergeStatus = 'unchanged';
        if (category.status !== 'needs_confirmation') category.pendingSuggestion = null;
        this.stateValidator.recalculate(proposal, catalog);
        this.syncDraftState(targetDraft);
        this.recordHistory(targetDraft, {
          action:
            input.status === 'accepted'
              ? 'category_accepted'
              : 'category_status_updated',
          section: 'category',
          entityId: category.idCategoria ? String(category.idCategoria) : null,
          status: category.status,
          detail: `${category.name ?? category.slug ?? 'Categoría'}: ${category.status}`,
        });
        return;
      }
      let found: CatalogCategorySnapshot | null = null;
      let nueva = false;
      if (input.idCategoria !== undefined) {
        found =
          catalog.categories.find(
            (item) => item.id === input.idCategoria && item.active && item.leaf,
          ) ?? null;
      } else if (input.name || input.slug) {
        found = this.catalog.findLeafCategory(
          catalog,
          input.name?.trim() || null,
          input.slug?.trim() || null,
        );
        if (!found) nueva = true;
      }
      if (!found && !nueva) {
        throw new BadRequestException(
          'La categoría seleccionada debe ser una categoría hoja activa del catálogo.',
        );
      }

      let nextCategory: StructuredProposal['product']['category'];
      if (nueva) {
        const nombre = (input.name ?? '').trim();
        if (!nombre) {
          throw new BadRequestException('La categoría nueva necesita un nombre.');
        }
        if (nombre.length > 100) {
          throw new BadRequestException('El nombre de la categoría supera 100 caracteres.');
        }
        const slug = generarSlug(nombre);
        if (!slug) {
          throw new BadRequestException('El nombre de la categoría no permite generar un slug.');
        }
        let parent: CatalogCategorySnapshot | null = null;
        if (input.idCategoriaPadre !== undefined && input.idCategoriaPadre !== null) {
          parent =
            catalog.categories.find(
              (item) => item.id === input.idCategoriaPadre && item.active,
            ) ?? null;
          if (!parent) {
            throw new BadRequestException(
              'La categoría padre seleccionada no existe o está inactiva.',
            );
          }
        }
        nextCategory = {
          name: nombre,
          slug,
          idCategoria: null,
          idCategoriaPadre: parent?.id ?? null,
          parentName: parent?.name ?? null,
          exists: false,
          status: 'edited',
          mergeStatus: 'unchanged',
          reason: 'Categoría nueva confirmada manualmente por el usuario.',
          dependency: null,
          source: 'user_input',
          pendingSuggestion: null,
        };
      } else {
        nextCategory = {
          name: found!.name,
          slug: found!.slug,
          idCategoria: found!.id,
          exists: true,
          status: 'edited',
          mergeStatus: 'unchanged',
          reason: 'Categoría seleccionada manualmente por el usuario.',
          dependency: null,
          source: 'user_input',
          pendingSuggestion: null,
        };
      }
      proposal.product.category = nextCategory;
      const dependency = this.stateValidator.categoryDependency(proposal, catalog);
      nextCategory.dependency = dependency;
      if (dependency && !dependency.satisfied) {
        proposal.product.category = category;
        throw new BadRequestException(dependency.reason);
      }
      this.stateValidator.recalculate(proposal, catalog);
      this.syncDraftState(targetDraft);
      this.recordHistory(targetDraft, {
        action: nueva ? 'category_created_proposal' : 'category_updated',
        section: 'category',
        entityId: found ? String(found.id) : null,
        status: nextCategory.status,
        detail: nueva
          ? `Categoría nueva propuesta: ${nextCategory.name}${nextCategory.parentName ? ` (padre: ${nextCategory.parentName})` : ""}`
          : `Categoría seleccionada manualmente: ${nextCategory.name}`,
      });
    });
  }

  /**
   * Agrega manualmente un atributo secundario libre. Si el nombre ya existe
   * en el catálogo activo reutiliza ese atributo; si no, la ficha lo marca
   * como nuevo para crearlo al publicar. Tambien acepta valores nuevos de un
   * atributo existente.
   */
  async createCustomAttribute(
    id: string,
    input: ProposalCreateCustomAttributeInput,
  ): Promise<ImportadorDraft> {
    const catalog = await this.catalog.getFreshSnapshot();
    const rawName = input.name.trim();
    if (!rawName) throw new BadRequestException('El atributo necesita un nombre.');
    if (rawName.length > 100) {
      throw new BadRequestException('El nombre del atributo supera 100 caracteres.');
    }
    if (!['TEXTO', 'NUMERO', 'BOOLEANO'].includes(input.type)) {
      throw new BadRequestException('El tipo debe ser TEXTO, NUMERO o BOOLEANO.');
    }

    return this.store.mutate(id, (draft) => {
      if (!draft.structuredProposal) {
        draft.structuredProposal = this.emptyProposal(draft);
      }
      const proposal = draft.structuredProposal;
      const catalogAttribute =
        catalog.attributes.find(
          (attribute) => normalizeKey(attribute.name) === normalizeKey(rawName),
        ) ?? null;
      if (catalogAttribute && !catalogAttribute.active) {
        throw new BadRequestException(
          `El atributo "${catalogAttribute.name}" está inactivo en el catálogo.`,
        );
      }
      const type = catalogAttribute?.type ?? input.type;
      if (type === 'unknown') {
        throw new BadRequestException('El atributo necesita un tipo confirmado.');
      }
      const parsed = parseValueForType(input.value, type);
      if ('error' in parsed) {
        throw new BadRequestException(`Valor inválido: ${parsed.error}`);
      }
      if (!isNonEmptyProposalValue(parsed.value)) {
        throw new BadRequestException('El atributo necesita un valor confirmado.');
      }
      const name = catalogAttribute?.name ?? rawName;
      const nameKey = normalizeKey(name);
      const duplicate = proposal.attributes.find(
        (attribute) => normalizeKey(attribute.editedName ?? attribute.name) === nameKey,
      );
      if (duplicate) {
        throw new BadRequestException(
          `El atributo "${name}" ya existe en la propuesta; edítalo en lugar de duplicarlo.`,
        );
      }
      if (proposal.variantAxis.attributeName && normalizeKey(proposal.variantAxis.attributeName) === nameKey) {
        throw new BadRequestException(
          `El atributo "${name}" es el principal y no puede repetirse como secundario.`,
        );
      }
      const catalogValue =
        catalogAttribute && parsed.value !== null
          ? this.catalog.findValue(catalogAttribute, parsed.value as string | number | boolean)
          : null;
      const now = new Date().toISOString();
      const attribute: ProposalAttribute = {
        id: `attr_${randomUUID()}`,
        name,
        value: parsed.value,
        type,
        status: 'edited',
        confidence: 'high',
        source: 'user_input',
        reason: input.reason?.trim() || 'Atributo agregado manualmente por el usuario.',
        existing: Boolean(catalogAttribute && catalogValue),
        attributeExists: Boolean(catalogAttribute),
        valueExists: Boolean(catalogValue),
        attributeActive: Boolean(catalogAttribute?.active),
        valueActive: Boolean(catalogValue?.active),
        catalogAttributeId: catalogAttribute?.id ?? null,
        catalogValueId: catalogValue?.id ?? null,
        catalogAttributeName: catalogAttribute?.name ?? null,
        typeMismatch: false,
        editedName: null,
        editedValue: null,
        pendingSuggestion: null,
        mergeStatus: 'new',
        createdAt: now,
        updatedAt: now,
      };
      proposal.attributes.push(attribute);
      this.stateValidator.recalculate(proposal, catalog);
      this.syncDraftState(draft);
      this.recordHistory(draft, {
        action: 'custom_attribute_created',
        section: 'attributes',
        entityId: attribute.id,
        status: attribute.status,
        detail: `Atributo manual: ${name} = ${String(parsed.value)}${catalogAttribute ? '' : ' (nuevo)'}`,
      });
      draft.proposalMeta.lastWarnings = proposal.validation.warnings;
    });
  }

  async updateVariantAxis(
    id: string,
    input: ProposalUpdateVariantAxisInput,
  ): Promise<ImportadorDraft> {
    const draft = await this.store.get(id);
    this.requireProposal(draft);
    const catalog = await this.catalog.getFreshSnapshot();

    return this.store.updateStructuredProposal(id, (proposal, targetDraft) => {
      const axis = proposal.variantAxis;
      if (input.dismissPendingSuggestion) {
        axis.pendingSuggestion = null;
        axis.mergeStatus = 'unchanged';
        this.stateValidator.recalculate(proposal, catalog);
        this.syncDraftState(targetDraft);
        this.recordHistory(targetDraft, {
          action: 'variant_axis_suggestion_dismissed',
          section: 'variantAxis',
          status: axis.status,
          detail: 'Sugerencia de eje de variantes descartada por el usuario.',
        });
        return;
      }
      const usePending = Boolean(input.usePendingSuggestion && axis.pendingSuggestion);
      const pending = axis.pendingSuggestion;
      const requestedAttributeName = usePending
        ? pending?.attributeName
        : input.attributeName;
      const requestedNoVariants = usePending
        ? pending?.noVariantsConfirmed
        : input.noVariantsConfirmed;
      if (
        requestedNoVariants === true &&
        proposal.variants.some((variant) => variant.status !== 'rejected')
      ) {
        throw new BadRequestException(
          'No se puede confirmar producto sin variantes mientras existan variantes activas.',
        );
      }
      if (requestedAttributeName !== undefined) {
        const attributeName = requestedAttributeName?.trim() || null;
        axis.attributeName = attributeName;
        axis.noVariantsConfirmed = false;
        const found = attributeName
          ? this.catalog.findAttribute(catalog, attributeName)
          : null;
        axis.attributeExists = Boolean(found);
        axis.catalogAttributeId = found?.id ?? null;
      }
      if (requestedNoVariants !== undefined) {
        axis.noVariantsConfirmed = requestedNoVariants;
        if (requestedNoVariants) {
          axis.attributeName = null;
          axis.attributeExists = false;
          axis.catalogAttributeId = null;
        }
      }
      if (input.status !== undefined) {
        if (
          input.status === 'accepted' &&
          !axis.attributeName &&
          !axis.noVariantsConfirmed
        ) {
          throw new BadRequestException(
            'Define el eje de variantes o confirma que el producto no tiene variantes.',
          );
        }
        axis.status = input.status;
      } else if (
        usePending ||
        input.attributeName !== undefined ||
        input.noVariantsConfirmed !== undefined
      ) {
        axis.status = 'edited';
      }
      if (usePending) axis.pendingSuggestion = null;
      axis.mergeStatus = 'unchanged';
      this.stateValidator.recalculate(proposal, catalog);
      this.syncDraftState(targetDraft);
      this.recordHistory(targetDraft, {
        action: usePending
          ? 'variant_axis_suggestion_applied'
          : 'variant_axis_updated',
        section: 'variantAxis',
        status: axis.status,
        detail: axis.noVariantsConfirmed
          ? 'Confirmado producto sin variantes'
          : `Eje: ${axis.attributeName ?? 'sin definir'}`,
      });
    });
  }

  async updateAttribute(
    id: string,
    attributeId: string,
    input: ProposalUpdateAttributeInput,
  ): Promise<ImportadorDraft> {
    const draft = await this.store.get(id);
    this.requireProposal(draft);
    const catalog = await this.catalog.getFreshSnapshot();

    return this.store.updateStructuredProposal(id, (proposal, targetDraft) => {
      const attribute = proposal.attributes.find((item) => item.id === attributeId);
      if (!attribute) throw new NotFoundException('Atributo propuesto no encontrado.');

      if (input.dismissPendingSuggestion) {
        attribute.pendingSuggestion = null;
        attribute.mergeStatus = 'unchanged';
        this.stateValidator.recalculate(proposal, catalog);
        this.syncDraftState(targetDraft);
        this.recordHistory(targetDraft, {
          action: 'attribute_suggestion_dismissed',
          section: 'attributes',
          entityId: attribute.id,
          status: attribute.status,
          detail: `Sugerencia descartada para ${attribute.editedName ?? attribute.name}`,
        });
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
      this.syncDraftState(targetDraft);
      this.recordHistory(targetDraft, {
        action:
          input.status !== undefined
            ? `attribute_${input.status}`
            : 'attribute_edited',
        section: 'attributes',
        entityId: attribute.id,
        status: attribute.status,
        detail: `${attribute.editedName ?? attribute.name} = ${String(attribute.editedValue !== null ? attribute.editedValue : attribute.value)}`,
      });
    });
  }

  async updateVariant(
    id: string,
    variantId: string,
    input: ProposalUpdateVariantInput,
  ): Promise<ImportadorDraft> {
    const draft = await this.store.get(id);
    this.requireProposal(draft);
    const catalog = await this.catalog.getFreshSnapshot();

    return this.store.updateStructuredProposal(id, (proposal, targetDraft) => {
      const variant = proposal.variants.find((item) => item.id === variantId);
      if (!variant) throw new NotFoundException('Variante propuesta no encontrada.');

      if (input.dismissPendingSuggestion) {
        variant.pendingSuggestion = null;
        variant.mergeStatus = 'unchanged';
        this.stateValidator.recalculate(proposal, catalog);
        this.syncDraftState(targetDraft);
        this.recordHistory(targetDraft, {
          action: 'variant_suggestion_dismissed',
          section: 'variants',
          entityId: variant.id,
          status: variant.status,
          detail: `Sugerencia descartada para ${variant.editedName ?? variant.name}`,
        });
        return;
      }

      const usePending = Boolean(input.usePendingSuggestion && variant.pendingSuggestion);
      const pending = variant.pendingSuggestion;
      const requestedName = usePending ? pending?.name : input.name;
      const requestedOrder = usePending ? pending?.order : input.order;
      const requestedDifferentiators = usePending
        ? pending?.differentiators?.map((diff) => ({
            attribute: diff.attribute,
            value: diff.value,
          }))
        : input.differentiators;

      if (requestedName !== undefined) {
        variant.name = requestedName.trim();
        variant.editedName = requestedName.trim() || null;
      }
      if (requestedOrder !== undefined) {
        if (!Number.isInteger(requestedOrder) || requestedOrder < 1) {
          throw new BadRequestException('El orden de la variante debe ser un entero positivo.');
        }
        variant.order = requestedOrder;
      }
      if (requestedDifferentiators !== undefined) {
        variant.differentiators = requestedDifferentiators.map((diff) =>
          this.enrichDifferentiator(diff.attribute, diff.value, catalog),
        );
        variant.editedDifferentiators = variant.differentiators;
      }
      if (usePending && pending?.reason) variant.reason = pending.reason;
      this.recomputeVariant(variant, proposal);

      if (usePending) {
        variant.status = 'edited';
        variant.pendingSuggestion = null;
      } else if (input.status !== undefined) {
        if (input.status === 'accepted' && !variant.complete) {
          throw new BadRequestException(
            `La variante está incompleta: ${variant.missing.join(', ')}.`,
          );
        }
        variant.status = input.status;
      } else if (
        input.name !== undefined ||
        input.differentiators !== undefined ||
        input.order !== undefined
      ) {
        variant.status = 'edited';
      }
      variant.mergeStatus = 'unchanged';
      variant.updatedAt = new Date().toISOString();
      this.stateValidator.recalculate(proposal, catalog);
      this.syncDraftState(targetDraft);
      this.recordHistory(targetDraft, {
        action: usePending
          ? 'variant_suggestion_applied'
          : input.status !== undefined
            ? `variant_${input.status}`
            : 'variant_edited',
        section: 'variants',
        entityId: variant.id,
        status: variant.status,
        detail: `${variant.editedName ?? variant.name}${variant.order !== undefined ? ` (orden ${variant.order})` : ''}`,
      });
    });
  }

  async listAttributeOptions(): Promise<ImportadorAttributeOption[]> {
    const snapshot = await this.catalog.getFreshSnapshot();
    return snapshot.attributes
      .filter((attribute) => attribute.active)
      .map((attribute) => ({
        idAtributo: attribute.id,
        name: attribute.name,
        type: attribute.type,
        unit: attribute.unit,
        values: attribute.values
          .filter((value) => value.active)
          .map((value) => ({ idValor: value.id, value: value.value })),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async createAttribute(
    id: string,
    input: ProposalCreateAttributeInput,
  ): Promise<ImportadorDraft> {
    const catalog = await this.catalog.getFreshSnapshot();
    return this.store.mutate(id, (draft) => {
      const catalogAttribute = catalog.attributes.find(
        (attribute) => attribute.id === input.idAtributo,
      );
      if (!catalogAttribute) {
        throw new BadRequestException('El atributo seleccionado no existe en el catálogo.');
      }
      if (!catalogAttribute.active) {
        throw new BadRequestException(
          `El atributo "${catalogAttribute.name}" está inactivo en el catálogo.`,
        );
      }
      const catalogValue = catalogAttribute.values.find(
        (value) => value.id === input.idValor,
      );
      if (!catalogValue) {
        throw new BadRequestException(
          `El valor seleccionado no existe para "${catalogAttribute.name}".`,
        );
      }
      if (!catalogValue.active) {
        throw new BadRequestException(
          `El valor "${catalogValue.value}" está inactivo para "${catalogAttribute.name}".`,
        );
      }
      const parsed = parseValueForType(catalogValue.value, catalogAttribute.type);
      if ('error' in parsed) {
        throw new BadRequestException(
          `El valor seleccionado no es válido para "${catalogAttribute.name}": ${parsed.error}`,
        );
      }
      if (!isNonEmptyProposalValue(parsed.value)) {
        throw new BadRequestException(
          `El valor seleccionado está vacío para "${catalogAttribute.name}".`,
        );
      }
      if (!draft.structuredProposal) {
        draft.structuredProposal = this.emptyProposal(draft);
      }
      const proposal = draft.structuredProposal;
      const duplicate = proposal.attributes.find(
        (attribute) =>
          attribute.catalogAttributeId === catalogAttribute.id ||
          normalizeKey(attribute.editedName ?? attribute.name) ===
            normalizeKey(catalogAttribute.name),
      );
      if (duplicate) {
        throw new BadRequestException(
          `El atributo "${catalogAttribute.name}" ya existe en la propuesta; edítalo en lugar de duplicarlo.`,
        );
      }
      const now = new Date().toISOString();
      const attribute: ProposalAttribute = {
        id: `attr_${randomUUID()}`,
        name: catalogAttribute.name,
        value: parsed.value,
        type: catalogAttribute.type,
        status: 'edited',
        confidence: 'high',
        source: 'user_input',
        reason:
          input.reason?.trim() || 'Atributo agregado manualmente por el usuario.',
        existing: true,
        attributeExists: true,
        valueExists: true,
        attributeActive: true,
        valueActive: true,
        catalogAttributeId: catalogAttribute.id,
        catalogValueId: catalogValue.id,
        catalogAttributeName: catalogAttribute.name,
        typeMismatch: false,
        editedName: null,
        editedValue: null,
        pendingSuggestion: null,
        mergeStatus: 'new',
        createdAt: now,
        updatedAt: now,
      };
      proposal.attributes.push(attribute);
      this.stateValidator.recalculate(proposal, catalog);
      this.syncDraftState(draft);
      this.recordHistory(draft, {
        action: 'attribute_created',
        section: 'attributes',
        entityId: attribute.id,
        status: attribute.status,
        detail: `Atributo manual: ${catalogAttribute.name} = ${String(parsed.value)}`,
      });
      draft.proposalMeta.lastWarnings = proposal.validation.warnings;
    });
  }

  async createVariant(
    id: string,
    input: ProposalCreateVariantInput,
  ): Promise<ImportadorDraft> {
    const catalog = await this.catalog.getFreshSnapshot();

    return this.store.mutate(id, (draft) => {
      if (!draft.structuredProposal) {
        draft.structuredProposal = this.emptyProposal(draft);
      }
      const proposal = draft.structuredProposal;
      const order =
        input.order ??
        (proposal.variants.reduce((max, item) => Math.max(max, item.order ?? 0), 0) + 1);
      if (!Number.isInteger(order) || order < 1) {
        throw new BadRequestException('El orden de la variante debe ser un entero positivo.');
      }
      const variant: ProposalVariant = {
        id: `var_${randomUUID()}`,
        name: input.name.trim(),
        differentiators: input.differentiators.map((diff) =>
          this.enrichDifferentiator(diff.attribute, diff.value, catalog),
        ),
        reason: input.reason?.trim() || 'Variante agregada manualmente por el usuario.',
        status: 'edited',
        mergeStatus: 'new',
        complete: false,
        missing: [],
        editedName: null,
        editedDifferentiators: null,
        pendingSuggestion: null,
        order,
        source: 'user_input',
        confidence: 'high',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      this.recomputeVariant(variant, proposal);
      if (!variant.complete) variant.status = 'needs_confirmation';
      proposal.variants.push(variant);
      this.stateValidator.recalculate(proposal, catalog);
      this.syncDraftState(draft);
      this.recordHistory(draft, {
        action: 'variant_created',
        section: 'variants',
        entityId: variant.id,
        status: variant.status,
        detail: `Variante manual: ${variant.name}`,
      });
      draft.proposalMeta.lastWarnings = proposal.validation.warnings;
    });
  }

  async createPresentation(
    id: string,
    input: ProposalCreatePresentationInput,
  ): Promise<ImportadorDraft> {
    const catalog = await this.catalog.getFreshSnapshot();
    return this.store.mutate(id, (draft) => {
      if (!draft.structuredProposal) {
        draft.structuredProposal = this.emptyProposal(draft);
      }
      const proposal = draft.structuredProposal;
      if (
        !Number.isInteger(input.unitsReference) ||
        input.unitsReference < 1 ||
        !Number.isInteger(input.minimum) ||
        input.minimum < 1 ||
        !Number.isInteger(input.step) ||
        input.step < 1 ||
        input.minimum % input.step !== 0
      ) {
        throw new BadRequestException(
          'La presentación debe tener unidades, mínimo y salto enteros positivos, con mínimo múltiplo del salto.',
        );
      }
      const order =
        input.order ??
        proposal.presentations.reduce((max, item) => Math.max(max, item.order ?? 0), 0) + 1;
      if (!Number.isInteger(order) || order < 1) {
        throw new BadRequestException('El orden de la presentación debe ser un entero positivo.');
      }
      if (input.principal) {
        for (const item of proposal.presentations) item.principal = false;
      }
      const now = new Date().toISOString();
      const presentation: ProposalPresentation = {
        id: `pres_${randomUUID()}`,
        name: input.name.trim(),
        unitsReference: input.unitsReference,
        minimum: input.minimum,
        step: input.step,
        reason:
          input.reason?.trim() || 'Presentación agregada manualmente por el usuario.',
        status: 'edited',
        mergeStatus: 'new',
        complete: false,
        missing: [],
        order,
        principal: input.principal === true,
        source: 'user_input',
        confidence: 'high',
        pendingSuggestion: null,
        createdAt: now,
        updatedAt: now,
      };
      this.recomputePresentation(presentation);
      if (!presentation.complete) {
        throw new BadRequestException(
          `La presentación está incompleta: ${presentation.missing.join(', ')}.`,
        );
      }
      proposal.presentations.push(presentation);
      this.stateValidator.recalculate(proposal, catalog);
      this.syncDraftState(draft);
      this.recordHistory(draft, {
        action: 'presentation_created',
        section: 'presentations',
        entityId: presentation.id,
        status: presentation.status,
        detail: `Presentación manual: ${presentation.name}`,
      });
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
    const catalog = await this.catalog.getFreshSnapshot();

    return this.store.updateStructuredProposal(id, (proposal, targetDraft) => {
      const presentation = proposal.presentations.find(
        (item) => item.id === presentationId,
      );
      if (!presentation) throw new NotFoundException('Presentación propuesta no encontrada.');

      if (input.dismissPendingSuggestion) {
        presentation.pendingSuggestion = null;
        presentation.mergeStatus = 'unchanged';
        this.stateValidator.recalculate(proposal, catalog);
        this.syncDraftState(targetDraft);
        this.recordHistory(targetDraft, {
          action: 'presentation_suggestion_dismissed',
          section: 'presentations',
          entityId: presentation.id,
          status: presentation.status,
          detail: `Sugerencia descartada para ${presentation.name}`,
        });
        return;
      }

      const usePending = Boolean(
        input.usePendingSuggestion && presentation.pendingSuggestion,
      );
      const pending = presentation.pendingSuggestion;
      const requestedName = usePending ? pending?.name : input.name;
      const requestedReason = usePending ? pending?.reason : input.reason;
      const requestedUnits = usePending ? pending?.unitsReference : input.unitsReference;
      const requestedMinimum = usePending ? pending?.minimum : input.minimum;
      const requestedStep = usePending ? pending?.step : input.step;
      const requestedOrder = usePending ? pending?.order : input.order;
      const requestedPrincipal = usePending ? pending?.principal : input.principal;

      if (requestedName !== undefined) presentation.name = requestedName.trim();
      if (requestedReason !== undefined) presentation.reason = requestedReason.trim();
      if (requestedUnits !== undefined) presentation.unitsReference = requestedUnits;
      if (requestedMinimum !== undefined) presentation.minimum = requestedMinimum;
      if (requestedStep !== undefined) presentation.step = requestedStep;
      if (requestedOrder !== undefined) {
        if (!Number.isInteger(requestedOrder) || requestedOrder < 1) {
          throw new BadRequestException(
            'El orden de la presentación debe ser un entero positivo.',
          );
        }
        presentation.order = requestedOrder;
      }
      if (requestedPrincipal !== undefined) {
        presentation.principal = requestedPrincipal;
        if (requestedPrincipal) {
          for (const item of proposal.presentations) {
            if (item.id !== presentation.id) item.principal = false;
          }
        }
      }
      this.recomputePresentation(presentation);
      if (usePending) {
        presentation.status = 'edited';
        presentation.source = 'user_input';
        presentation.pendingSuggestion = null;
      } else if (input.status !== undefined) {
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
        input.step !== undefined ||
        input.order !== undefined ||
        input.principal !== undefined
      ) {
        presentation.status = 'edited';
        presentation.source = 'user_input';
      }
      presentation.mergeStatus = 'unchanged';
      presentation.updatedAt = new Date().toISOString();
      this.stateValidator.recalculate(proposal, catalog);
      this.syncDraftState(targetDraft);
      this.recordHistory(targetDraft, {
        action: usePending
          ? 'presentation_suggestion_applied'
          : input.status !== undefined
            ? `presentation_${input.status}`
            : 'presentation_edited',
        section: 'presentations',
        entityId: presentation.id,
        status: presentation.status,
        detail: `${presentation.name}${presentation.order !== undefined ? ` (orden ${presentation.order})` : ''}`,
      });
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
        brand: null,
        editedBrand: null,
        description: null,
        editedDescription: null,
        source: 'agent_inference',
        confidence: 'medium',
        category: {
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
        noVariantsConfirmed: false,
        source: 'agent_inference',
        confidence: 'medium',
        reason: '',
        status: 'needs_confirmation',
        mergeStatus: 'new',
        pendingSuggestion: null,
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

/**
 * Resumen completo y compacto de la ficha persistida. Se incluye en cada
 * interacción para que el agente vea también las ediciones manuales hechas
 * desde el editor visual y las decisiones humanas vigentes.
 */
export function summarizeCurrentProposal(proposal: StructuredProposal | null): string {
  if (!proposal) return '';
  const lines: string[] = [];
  const product = proposal.product;
  const name = product.editedName ?? product.name ?? '';
  const shortDescription =
    product.editedShortDescription ?? product.shortDescription ?? '';
  const brand = product.editedBrand ?? product.brand ?? '';
  const description = product.editedDescription ?? product.description ?? '';
  const category = product.category;
  lines.push(
    `Producto [${product.status}; origen=${product.source ?? 'agent_inference'}]: nombre="${name}", ` +
      `descripciónCorta="${shortDescription}", marca="${brand}", descripción="${description.slice(0, 400)}", ` +
      `categoría="${category.name ?? ''}" (slug=${category.slug ?? ''}, id=${category.idCategoria ?? 'sin id'}, estado=${category.status}).`,
  );
  if (product.pendingSuggestion) {
    lines.push(
      `Sugerencia pendiente de producto: nombre="${product.pendingSuggestion.name ?? ''}" (no aplicada).`,
    );
  }
  const axis = proposal.variantAxis;
  lines.push(
    `Eje de variantes [${axis.status}; origen=${axis.source ?? 'agent_inference'}]: ` +
      `atributo="${axis.attributeName ?? ''}", sinVariantesConfirmado=${Boolean(axis.noVariantsConfirmed)}.`,
  );
  if (axis.pendingSuggestion) {
    lines.push(
      `Sugerencia pendiente de eje: atributo="${axis.pendingSuggestion.attributeName ?? ''}", ` +
        `sinVariantes=${axis.pendingSuggestion.noVariantsConfirmed}.`,
    );
  }
  if (proposal.attributes.length === 0) {
    lines.push('Atributos: (ninguno).');
  } else {
    lines.push('Atributos:');
    for (const attribute of proposal.attributes) {
      const attrName = attribute.editedName ?? attribute.name;
      const value = attribute.editedValue !== null ? attribute.editedValue : attribute.value;
      lines.push(
        `- "${attrName}" = ${JSON.stringify(value)} [${attribute.status}; tipo=${attribute.type}; origen=${attribute.source}; merge=${attribute.mergeStatus}${attribute.pendingSuggestion ? `; sugerenciaPendiente=${JSON.stringify(attribute.pendingSuggestion.value)}` : ''}]`,
      );
    }
  }
  if (proposal.variants.length === 0) {
    lines.push('Variantes: (ninguna).');
  } else {
    lines.push('Variantes:');
    for (const variant of proposal.variants) {
      const diffs = variant.editedDifferentiators ?? variant.differentiators;
      const diffText = diffs
        .map((diff) => `${diff.attribute}=${JSON.stringify(diff.value)}`)
        .join(', ');
      lines.push(
        `- "${variant.editedName ?? variant.name}" (${diffText}) [${variant.status}; orden=${variant.order ?? 'sin orden'}; merge=${variant.mergeStatus}${variant.pendingSuggestion ? `; sugerenciaPendiente="${variant.pendingSuggestion.name}"` : ''}]`,
      );
    }
  }
  if (proposal.presentations.length === 0) {
    lines.push('Presentaciones: (ninguna).');
  } else {
    lines.push('Presentaciones:');
    for (const presentation of proposal.presentations) {
      lines.push(
        `- "${presentation.name}": unidades=${presentation.unitsReference ?? '?'}, mínimo=${presentation.minimum ?? '?'}, ` +
          `salto=${presentation.step ?? '?'}, orden=${presentation.order ?? 'sin orden'}, principal=${Boolean(presentation.principal)} ` +
          `[${presentation.status}; merge=${presentation.mergeStatus}${presentation.pendingSuggestion ? `; sugerenciaPendiente="${presentation.pendingSuggestion.name}"` : ''}]`,
      );
    }
  }
  if (proposal.unknowns.length > 0) {
    lines.push('Datos desconocidos/pendientes:');
    for (const unknown of proposal.unknowns) {
      lines.push(`- ${unknown.field} [${unknown.status}]: ${unknown.reason}`);
    }
  }
  return lines.join('\n');
}
