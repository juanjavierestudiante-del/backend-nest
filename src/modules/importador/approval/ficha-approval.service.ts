import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { RolUsuario } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import type { AuthUser } from '../../../common/decorators/current-user.decorator.js';
import { ImportadorDraftStore } from '../drafts/importador-draft.store.js';
import {
  buildFichaFingerprintData,
  computeStructuredProposalFingerprint,
} from '../images/ficha-fingerprint.js';
import type { DefinitiveSelectionApprovalContext } from '../images/image-preparation.state.js';
import type {
  FichaApprovalActor,
  FichaApprovalInfo,
  FichaApprovalState,
  FichaCompleteness,
  FichaQualityCounts,
  FichaQualityItem,
  FichaQualitySummary,
  FichaSnapshot,
  FichaState,
  ImportadorDraft,
  ImportadorDraftView,
  ProposalQuality,
  ProposalSource,
  ProposalStatus,
  StructuredProposal,
} from '../importador.types.js';
import { CatalogContextService, type CatalogSnapshot } from '../proposals/catalog-context.service.js';
import {
  computeCategoryDependency,
} from '../proposals/proposal-state-validator.service.js';
import {
  isNonEmptyProposalValue,
  normalizeKey,
} from '../proposals/proposal.utils.js';
import { isFichaSnapshotIntegrityValid } from './ficha-snapshot-integrity.js';

export interface ApproveFichaInput {
  /** Comprobación optimista opcional; el backend nunca confía en este valor. */
  expectedFingerprint?: string | null;
  expectedRevision?: number;
}

function emptyApproval(): FichaApprovalState {
  return {
    status: 'not_approved',
    currentSnapshotId: null,
    approvedFingerprint: null,
    approvedAt: null,
    approvedBy: null,
  };
}

function normalizeApprovalState(state: FichaApprovalState | undefined): FichaApprovalState {
  if (!state) return emptyApproval();
  return {
    status:
      state.status === 'approved' || state.status === 'outdated'
        ? state.status
        : 'not_approved',
    currentSnapshotId: state.currentSnapshotId ?? null,
    approvedFingerprint: state.approvedFingerprint ?? null,
    approvedAt: state.approvedAt ?? null,
    approvedBy: state.approvedBy ?? null,
  };
}

function qualityFrom(
  status: ProposalStatus | string,
  source: ProposalSource | undefined,
): ProposalQuality {
  if (status === 'accepted') return 'accepted';
  if (status === 'edited') return 'edited';
  if (status === 'rejected') return 'rejected';
  if (source === 'agent_inference') return 'inferred';
  return 'suggested';
}

function effectiveName(product: StructuredProposal['product']): string {
  return (product.editedName ?? product.name ?? '').trim();
}

function effectiveShortDescription(product: StructuredProposal['product']): string {
  return (product.editedShortDescription ?? product.shortDescription ?? '').trim();
}

function effectiveBrand(product: StructuredProposal['product']): string {
  return (product.editedBrand ?? product.brand ?? '').trim();
}

function effectiveDescription(product: StructuredProposal['product']): string {
  return (product.editedDescription ?? product.description ?? '').trim();
}

function isHumanConfirmed(status: ProposalStatus | undefined): boolean {
  return status === 'accepted' || status === 'edited';
}

function addUnique(list: string[], message: string): void {
  if (!list.includes(message)) list.push(message);
}

function presentationStructuralErrors(
  presentation: StructuredProposal['presentations'][number],
): string[] {
  const errors: string[] = [];
  if (!presentation.name.trim()) errors.push('nombre');
  if (
    presentation.unitsReference === null ||
    !Number.isInteger(presentation.unitsReference) ||
    presentation.unitsReference < 1
  ) {
    errors.push('unidades de referencia');
  }
  if (
    presentation.minimum === null ||
    !Number.isInteger(presentation.minimum) ||
    presentation.minimum < 1
  ) {
    errors.push('mínimo');
  }
  if (
    presentation.step === null ||
    !Number.isInteger(presentation.step) ||
    presentation.step < 1
  ) {
    errors.push('salto');
  }
  if (
    presentation.minimum !== null &&
    presentation.step !== null &&
    presentation.step > 0 &&
    presentation.minimum % presentation.step !== 0
  ) {
    errors.push('mínimo múltiplo del salto');
  }
  return errors;
}

@Injectable()
export class FichaApprovalService {
  constructor(
    private readonly store: ImportadorDraftStore,
    private readonly catalog: CatalogContextService,
  ) {}

  computeFingerprint(proposal: StructuredProposal): string {
    return computeStructuredProposalFingerprint(proposal);
  }

  /**
   * Invalida la aprobación persistente cuando el fingerprint vigente difiere
   * del aprobado. Los snapshots históricos nunca se modifican.
   */
  syncApprovalAfterChange(draft: ImportadorDraft): void {
    draft.fichaApproval = normalizeApprovalState(draft.fichaApproval);
    if (draft.fichaApproval.status !== 'approved') return;
    if (!draft.structuredProposal) {
      draft.fichaApproval.status = 'outdated';
      return;
    }
    const current = this.computeFingerprint(draft.structuredProposal);
    if (current !== draft.fichaApproval.approvedFingerprint) {
      draft.fichaApproval.status = 'outdated';
    }
  }

  assess(draft: ImportadorDraft, catalogSnapshot: CatalogSnapshot): FichaState {
    const proposal = draft.structuredProposal;
    const stored = normalizeApprovalState(draft.fichaApproval);
    if (!proposal) {
      return {
        completeness: {
          status: 'incomplete',
          missing: ['Ficha sin propuesta generada'],
          blockers: ['No hay una ficha estructurada para aprobar.'],
          critical: {
            productName: false,
            category: false,
            variantAxis: false,
            variants: false,
            presentations: false,
          },
        },
        quality: {
          counts: { inferred: 0, suggested: 0, accepted: 0, edited: 0, rejected: 0 },
          items: [],
          hasInferred: false,
          hasSuggested: false,
        },
        approval: {
          status: 'not_approved',
          currentFingerprint: null,
          snapshotId: stored.currentSnapshotId,
          approvedFingerprint: stored.approvedFingerprint,
          approvedAt: stored.approvedAt,
          approvedBy: stored.approvedBy,
          canApprove: false,
          blockingReasons: ['No hay una ficha estructurada para aprobar.'],
        },
        preparation: {
          status: 'draft',
          hasProposal: false,
          isEditable: true,
        },
      };
    }

    const missing: string[] = [];
    const blockers: string[] = [];
    const activeVariants = proposal.variants.filter((variant) => variant.status !== 'rejected');
    const activePresentations = proposal.presentations.filter(
      (presentation) => presentation.status !== 'rejected',
    );

    const productName = effectiveName(proposal.product);
    let productNameOk = false;
    if (!productName) {
      addUnique(missing, 'Nombre del producto');
      addUnique(blockers, 'El producto no tiene nombre.');
    } else if (proposal.product.status === 'rejected') {
      addUnique(blockers, 'El producto fue rechazado.');
    } else if (!isHumanConfirmed(proposal.product.status)) {
      addUnique(blockers, 'El nombre del producto debe ser confirmado por el usuario.');
    } else {
      productNameOk = true;
    }

    const category = proposal.product.category;
    const currentDependency = computeCategoryDependency(proposal, catalogSnapshot);
    let categoryOk = false;
    if (!category.name && !category.slug) {
      addUnique(missing, 'Categoría');
      addUnique(blockers, 'Falta seleccionar una categoría.');
    } else {
      const found = this.catalog.findLeafCategory(
        catalogSnapshot,
        category.name,
        category.slug,
      );
      if (found) {
        if (!isHumanConfirmed(category.status)) {
          addUnique(blockers, 'La categoría debe ser confirmada por el usuario.');
        } else if (currentDependency && !currentDependency.satisfied) {
          addUnique(blockers, currentDependency.reason);
        } else {
          categoryOk = true;
        }
      } else if (category.exists === true || category.idCategoria !== null) {
        addUnique(blockers, 'La categoría debe ser una categoría hoja activa válida.');
      } else {
        const newName = (category.name ?? '').trim();
        const newSlug = (category.slug ?? '').trim();
        const collides =
          Boolean(newName) &&
          catalogSnapshot.categories.some(
            (item) =>
              normalizeKey(item.name) === normalizeKey(newName) ||
              (newSlug && normalizeKey(item.slug) === normalizeKey(newSlug)),
          );
        const parentOk =
          category.idCategoriaPadre === undefined ||
          category.idCategoriaPadre === null ||
          catalogSnapshot.categories.some(
            (item) => item.id === category.idCategoriaPadre && item.active,
          );
        if (!newName) {
          addUnique(blockers, 'La categoría nueva necesita un nombre.');
        } else if (newName.length > 100) {
          addUnique(blockers, 'El nombre de la categoría supera 100 caracteres.');
        } else if (collides) {
          addUnique(
            blockers,
            `Ya existe una categoría con ese nombre o slug en el catálogo; elige otra o selecciónala.`,
          );
        } else if (!parentOk) {
          addUnique(
            blockers,
            'La categoría padre seleccionada no existe o está inactiva.',
          );
        } else if (!isHumanConfirmed(category.status)) {
          addUnique(
            blockers,
            `La categoría nueva "${newName}" debe ser confirmada por el usuario.`,
          );
        } else if (currentDependency && !currentDependency.satisfied) {
          addUnique(blockers, currentDependency.reason);
        } else {
          categoryOk = true;
        }
      }
    }

    const axisName = (proposal.variantAxis.attributeName ?? '').trim();
    const noVariants = proposal.variantAxis.noVariantsConfirmed === true;
    const axisConfirmed = isHumanConfirmed(proposal.variantAxis.status);
    let axisOk = false;
    let variantsOk = false;

    if (activeVariants.length > 0) {
      if (noVariants) {
        addUnique(
          blockers,
          'Se confirmó que el producto no tiene variantes, pero existen variantes activas.',
        );
      }
      if (!axisName) {
        addUnique(missing, 'Eje de variantes');
        addUnique(blockers, 'Hay variantes pero no se definió el atributo principal (eje).');
      } else if (!axisConfirmed) {
        addUnique(blockers, 'El eje de variantes debe ser confirmado por el usuario.');
      } else {
        // Un atributo principal inexistente se crea al publicar tras la
        // confirmacion humana; solo se bloquea si existe y esta inactivo.
        const axisAttribute = this.catalog.findAttribute(catalogSnapshot, axisName);
        if (axisAttribute && !axisAttribute.active) {
          addUnique(blockers, `El atributo principal "${axisName}" está inactivo.`);
        } else {
          axisOk = true;
        }
      }

      variantsOk = true;
      for (const variant of activeVariants) {
        const variantName = (variant.editedName ?? variant.name ?? '').trim();
        if (!variantName) {
          addUnique(missing, 'Nombre de variante');
          variantsOk = false;
        }
        const diffs = variant.editedDifferentiators ?? variant.differentiators;
        const complete =
          variant.complete &&
          Boolean(variantName) &&
          diffs.length > 0 &&
          diffs.every(
            (diff) =>
              diff.attribute.trim().length > 0 && isNonEmptyProposalValue(diff.value),
          );
        if (!complete) {
          const missingFields = variant.missing?.length
            ? ` (${variant.missing.join(', ')})`
            : '';
          addUnique(
            blockers,
            `La variante "${variantName || variant.name}" está incompleta${missingFields}.`,
          );
          variantsOk = false;
        }
        if (!isHumanConfirmed(variant.status)) {
          addUnique(
            blockers,
            `La variante "${variantName || variant.name}" debe ser confirmada por el usuario.`,
          );
          variantsOk = false;
        }
        if (axisName) {
          const axisDiff = diffs.find(
            (diff) => normalizeKey(diff.attribute) === normalizeKey(axisName),
          );
          if (!axisDiff || !isNonEmptyProposalValue(axisDiff.value)) {
            addUnique(
              blockers,
              `La variante "${variantName || variant.name}" no tiene valor para el eje "${axisName}".`,
            );
            variantsOk = false;
          }
        }
      }
    } else if (noVariants && axisConfirmed) {
      axisOk = true;
      variantsOk = true;
    } else {
      addUnique(missing, 'Eje de variantes o confirmación de producto sin variantes');
      addUnique(
        blockers,
        'Confirma el eje de variantes o confirma explícitamente que el producto no tiene variantes.',
      );
    }

    let presentationsOk = activePresentations.length > 0;
    if (activePresentations.length === 0) {
      addUnique(
        missing,
        'Al menos una presentación estructuralmente válida',
      );
      addUnique(blockers, 'Se requiere al menos una presentación estructuralmente válida.');
    } else {
      for (const presentation of activePresentations) {
        const errors = presentationStructuralErrors(presentation);
        if (!presentation.complete || errors.length > 0) {
          const details = errors.length > 0 ? errors : presentation.missing ?? [];
          addUnique(
            blockers,
            `La presentación "${presentation.name || 'sin nombre'}" es inválida: ${details.join(', ') || 'incompleta'}.`,
          );
          presentationsOk = false;
        }
      }
    }

    const completeness: FichaCompleteness = {
      status: blockers.length === 0 && missing.length === 0 ? 'complete' : 'incomplete',
      missing,
      blockers,
      critical: {
        productName: productNameOk,
        category: categoryOk,
        variantAxis: axisOk,
        variants: variantsOk,
        presentations: presentationsOk,
      },
    };

    const counts: FichaQualityCounts = {
      inferred: 0,
      suggested: 0,
      accepted: 0,
      edited: 0,
      rejected: 0,
    };
    const qualityItems: FichaQualityItem[] = [];
    const addQuality = (
      item: Omit<FichaQualityItem, 'quality'>,
    ): void => {
      const quality = qualityFrom(item.status, item.source ?? undefined);
      counts[quality] += 1;
      qualityItems.push({ ...item, quality });
    };

    if (
      productName ||
      effectiveShortDescription(proposal.product) ||
      effectiveBrand(proposal.product) ||
      effectiveDescription(proposal.product)
    ) {
      addQuality({
        key: 'product',
        section: 'product',
        entityId: null,
        label: productName || 'Producto',
        source: proposal.product.source ?? 'agent_inference',
        reason: proposal.product.reason || null,
        status: proposal.product.status,
      });
    }
    if (category.name || category.slug) {
      addQuality({
        key: 'category',
        section: 'category',
        entityId: String(category.idCategoria ?? ''),
        label: category.name ?? category.slug ?? 'Categoría',
        source:
          category.source ??
          (category.exists ? 'catalog' : proposal.product.source ?? 'agent_inference'),
        reason: category.reason,
        status: category.status,
      });
    }
    if (axisName || noVariants) {
      addQuality({
        key: 'variantAxis',
        section: 'variantAxis',
        entityId: proposal.variantAxis.catalogAttributeId
          ? String(proposal.variantAxis.catalogAttributeId)
          : null,
        label: noVariants ? 'Producto sin variantes' : axisName,
        source: proposal.variantAxis.source ?? 'agent_inference',
        reason: proposal.variantAxis.reason || null,
        status: proposal.variantAxis.status,
      });
    }
    for (const attribute of proposal.attributes) {
      if (attribute.status === 'rejected') continue;
      addQuality({
        key: `attribute:${attribute.id}`,
        section: 'attributes',
        entityId: attribute.id,
        label: `${attribute.editedName ?? attribute.name} = ${
          attribute.editedValue !== null ? attribute.editedValue : attribute.value
        }`,
        source: attribute.source,
        reason: attribute.reason || null,
        status: attribute.status,
      });
    }
    for (const variant of proposal.variants) {
      if (variant.status === 'rejected') continue;
      addQuality({
        key: `variant:${variant.id}`,
        section: 'variants',
        entityId: variant.id,
        label: variant.editedName ?? variant.name,
        source: variant.source ?? 'agent_inference',
        reason: variant.reason || null,
        status: variant.status,
      });
    }
    for (const presentation of proposal.presentations) {
      if (presentation.status === 'rejected') continue;
      addQuality({
        key: `presentation:${presentation.id}`,
        section: 'presentations',
        entityId: presentation.id,
        label: presentation.name,
        source: presentation.source ?? 'agent_inference',
        reason: presentation.reason || null,
        status: presentation.status,
      });
    }
    for (const unknown of proposal.unknowns) {
      addQuality({
        key: `unknown:${unknown.id}`,
        section: 'unknowns',
        entityId: unknown.id,
        label: unknown.field,
        source: 'agent_inference',
        reason: unknown.reason,
        status: unknown.status,
      });
    }
    const quality: FichaQualitySummary = {
      counts,
      items: qualityItems,
      hasInferred: counts.inferred > 0,
      hasSuggested: counts.suggested > 0,
    };

    const currentFingerprint = this.computeFingerprint(proposal);
    const completenessComplete =
      completeness.status === 'complete' && missing.length === 0 && blockers.length === 0;
    let effectiveStatus: FichaApprovalInfo['status'] =
      stored.status === 'approved' ? 'approved' : stored.status;
    if (stored.status === 'approved') {
      const snapshot = stored.currentSnapshotId
        ? (Array.isArray(draft.approvedSnapshots) ? draft.approvedSnapshots : []).find(
            (item) => item && item.id === stored.currentSnapshotId,
          )
        : undefined;
      const snapshotValid = Boolean(
        snapshot &&
          snapshot.preparationId === draft.id &&
          snapshot.fingerprint === stored.approvedFingerprint &&
          snapshot.status === 'approved' &&
          this.verifySnapshotIntegrity(snapshot) &&
          stored.approvedFingerprint === currentFingerprint,
      );
      if (!snapshotValid || !completenessComplete) effectiveStatus = 'outdated';
    }
    const canApprove = completenessComplete && effectiveStatus !== 'approved';
    const approval: FichaApprovalInfo = {
      status: effectiveStatus,
      currentFingerprint,
      snapshotId: stored.currentSnapshotId,
      approvedFingerprint: stored.approvedFingerprint,
      approvedAt: stored.approvedAt,
      approvedBy: stored.approvedBy,
      canApprove,
      blockingReasons: completenessComplete ? [] : [...new Set([...missing, ...blockers])],
    };
    let preparationStatus: FichaState['preparation']['status'];
    if (effectiveStatus === 'approved') preparationStatus = 'approved';
    else if (effectiveStatus === 'outdated') preparationStatus = 'outdated';
    else if (completeness.status === 'complete') preparationStatus = 'ready_for_approval';
    else preparationStatus = 'draft';

    return {
      completeness,
      quality,
      approval,
      preparation: {
        status: preparationStatus,
        hasProposal: true,
        isEditable: true,
      },
    };
  }

  async assessDraft(draft: ImportadorDraft): Promise<FichaState> {
    const snapshot = await this.catalog.getSnapshot();
    return this.assess(draft, snapshot);
  }

  private buildDraftView(
    draft: ImportadorDraft,
    catalogSnapshot: CatalogSnapshot,
    fichaState: FichaState = this.assess(draft, catalogSnapshot),
  ): ImportadorDraftView {
    const validSnapshots = (Array.isArray(draft.approvedSnapshots)
      ? draft.approvedSnapshots
      : []
    ).filter(
      (snapshot) =>
        snapshot &&
        snapshot.preparationId === draft.id &&
        this.verifySnapshotIntegrity(snapshot),
    );
    if (!draft.structuredProposal) {
      return { ...draft, approvedSnapshots: validSnapshots, fichaState };
    }
    const dependency = computeCategoryDependency(
      draft.structuredProposal,
      catalogSnapshot,
    );
    return {
      ...draft,
      approvedSnapshots: validSnapshots,
      structuredProposal: {
        ...draft.structuredProposal,
        product: {
          ...draft.structuredProposal.product,
          category: {
            ...draft.structuredProposal.product.category,
            dependency,
          },
        },
      },
      fichaState,
    };
  }

  async getDraftView(draft: ImportadorDraft): Promise<ImportadorDraftView> {
    const catalogSnapshot = await this.catalog.getSnapshot();
    return this.buildDraftView(draft, catalogSnapshot);
  }

  async approve(
    draftId: string,
    actor: AuthUser,
    input: ApproveFichaInput = {},
  ): Promise<ImportadorDraftView> {
    if (!actor || actor.role !== RolUsuario.ADMIN || !Number.isInteger(actor.sub)) {
      throw new ForbiddenException('Solo un usuario ADMIN puede aprobar una ficha.');
    }
    // Catalog and draft are separate persistence domains without a shared
    // transaction/lock. Reading a fresh catalog snapshot while the draft mutex
    // is held avoids cached/stale evaluations and removes the draft-side
    // revision/fingerprint window, but an external catalog write can still
    // happen after the fresh read and before commit. No atomic cross-domain
    // guarantee is claimed.
    const outcome = await this.store.mutateAsync(draftId, async (current) => {
      if (!current.structuredProposal) {
        throw new BadRequestException('No hay una ficha estructurada para aprobar.');
      }
      const catalogSnapshot = await this.catalog.getFreshSnapshot();
      const state = this.assess(current, catalogSnapshot);
      if (state.completeness.status !== 'complete' || state.completeness.blockers.length > 0) {
        const reasons = [...state.completeness.missing, ...state.completeness.blockers];
        throw new BadRequestException(
          `No se puede aprobar la ficha: ${reasons.join(' · ')}`,
        );
      }
      const currentFingerprint = this.computeFingerprint(current.structuredProposal);
      if (
        input.expectedFingerprint !== undefined &&
        input.expectedFingerprint !== null &&
        input.expectedFingerprint !== currentFingerprint
      ) {
        throw new ConflictException(
          'El fingerprint enviado no coincide con el fingerprint vigente de la ficha.',
        );
      }
      if (
        input.expectedRevision !== undefined &&
        current.revision !== input.expectedRevision
      ) {
        throw new ConflictException(
          `El borrador cambió (revisión ${current.revision}); recarga antes de aprobar.`,
        );
      }
      const stored = normalizeApprovalState(current.fichaApproval);
      const currentSnapshots = Array.isArray(current.approvedSnapshots)
        ? current.approvedSnapshots
        : [];
      const currentSnapshot = stored.currentSnapshotId
        ? currentSnapshots.find(
            (snapshot) => snapshot && snapshot.id === stored.currentSnapshotId,
          )
        : undefined;
      const currentSnapshotValid = Boolean(
        currentSnapshot &&
          currentSnapshot.preparationId === current.id &&
          currentSnapshot.status === 'approved' &&
          currentSnapshot.fingerprint === stored.approvedFingerprint &&
          this.verifySnapshotIntegrity(currentSnapshot),
      );
      if (
        stored.status === 'approved' &&
        stored.approvedFingerprint === currentFingerprint &&
        currentSnapshotValid
      ) {
        return { changed: false, result: { catalogSnapshot, fichaState: state } };
      }

      const fingerprintData = JSON.parse(
        JSON.stringify(buildFichaFingerprintData(current.structuredProposal)),
      ) as unknown;
      const snapshotFicha = JSON.parse(
        JSON.stringify(current.structuredProposal),
      ) as StructuredProposal;
      if (this.computeFingerprint(snapshotFicha) !== currentFingerprint) {
        throw new ConflictException(
          'La ficha cambió durante la preparación de la aprobación.',
        );
      }
      const version =
        currentSnapshots.reduce((max, snapshot) => {
          const candidate =
            snapshot && Number.isInteger(snapshot.version) && snapshot.version > 0
              ? snapshot.version
              : 0;
          return Math.max(max, candidate);
        }, 0) + 1;
      const approvedBy: FichaApprovalActor = {
        idUsuario: actor.sub,
        email: actor.email,
      };
      const snapshot: FichaSnapshot = {
        id: `snap_${randomUUID()}`,
        preparationId: current.id,
        version,
        fingerprint: currentFingerprint,
        createdAt: new Date().toISOString(),
        approvedBy,
        status: 'approved',
        ficha: snapshotFicha,
        canonicalData: fingerprintData,
      };

      current.approvedSnapshots = Array.isArray(current.approvedSnapshots)
        ? current.approvedSnapshots
        : [];
      current.approvedSnapshots.push(snapshot);
      current.fichaApproval = {
        status: 'approved',
        currentSnapshotId: snapshot.id,
        approvedFingerprint: snapshot.fingerprint,
        approvedAt: snapshot.createdAt,
        approvedBy,
      };
      this.store.appendDecisionHistory(current, {
        action: 'ficha_approved',
        section: 'ficha',
        entityId: snapshot.id,
        status: 'approved',
        detail: `Ficha aprobada v${snapshot.version} (${snapshot.fingerprint})`,
      });
      const nextState = this.assess(current, catalogSnapshot);
      return { changed: true, result: { catalogSnapshot, fichaState: nextState } };
    });
    // Coherent response with getDraftView(): corrupt historical snapshots stay
    // on disk as evidence but are never presented as valid snapshots here.
    return this.buildDraftView(
      outcome.draft,
      outcome.result.catalogSnapshot,
      outcome.result.fichaState,
    );
  }

  async listSnapshots(draftId: string): Promise<FichaSnapshot[]> {
    const draft = await this.store.get(draftId);
    const raw = Array.isArray(draft.approvedSnapshots) ? draft.approvedSnapshots : [];
    const result: FichaSnapshot[] = [];
    for (const snapshot of raw) {
      if (!snapshot || snapshot.preparationId !== draft.id) continue;
      this.assertSnapshotIntegrity(snapshot);
      result.push(JSON.parse(JSON.stringify(snapshot)) as FichaSnapshot);
    }
    return result;
  }

  async getSnapshot(draftId: string, snapshotId: string): Promise<FichaSnapshot> {
    const draft = await this.store.get(draftId);
    const raw = Array.isArray(draft.approvedSnapshots) ? draft.approvedSnapshots : [];
    const snapshot = raw.find(
      (item) => item && item.id === snapshotId && item.preparationId === draft.id,
    );
    if (!snapshot) {
      throw new NotFoundException('Snapshot de ficha no encontrado.');
    }
    this.assertSnapshotIntegrity(snapshot);
    return JSON.parse(JSON.stringify(snapshot)) as FichaSnapshot;
  }

  private assertSnapshotIntegrity(snapshot: FichaSnapshot): void {
    if (!this.verifySnapshotIntegrity(snapshot)) {
      throw new ConflictException(
        `El snapshot "${snapshot?.id ?? 'desconocido'}" está corrupto o no coincide con su fingerprint; ` +
          'no se utiliza como aprobación vigente y se conserva como evidencia.',
      );
    }
  }

  private buildDefinitiveSelectionApprovalContext(
    draft: ImportadorDraft,
    catalogSnapshot: CatalogSnapshot,
  ): DefinitiveSelectionApprovalContext | null {
    if (!draft.structuredProposal) return null;
    let currentFingerprint: string;
    let state: FichaState;
    try {
      state = this.assess(draft, catalogSnapshot);
      currentFingerprint =
        state.approval.currentFingerprint ?? this.computeFingerprint(draft.structuredProposal);
    } catch {
      return null;
    }
    const stored = normalizeApprovalState(draft.fichaApproval);
    if (!stored.approvedFingerprint || !stored.currentSnapshotId) return null;
    const raw = Array.isArray(draft.approvedSnapshots) ? draft.approvedSnapshots : [];
    const snapshot = raw.find((item) => item && item.id === stored.currentSnapshotId);
    const snapshotValid = Boolean(
      snapshot &&
        snapshot.preparationId === draft.id &&
        snapshot.status === 'approved' &&
        snapshot.fingerprint === stored.approvedFingerprint &&
        this.verifySnapshotIntegrity(snapshot),
    );
    const validCurrent =
      stored.status === 'approved' &&
      snapshotValid &&
      stored.approvedFingerprint === currentFingerprint &&
      state.completeness.status === 'complete' &&
      state.approval.status === 'approved';
    return {
      approval: {
        status: validCurrent ? 'approved' : 'outdated',
        approvedFingerprint: stored.approvedFingerprint,
        approvedAt: stored.approvedAt,
      },
      currentFichaFingerprint: currentFingerprint,
    };
  }

  /**
   * Obtiene el estado real persistido para el proveedor de
   * DefinitiveSelectionService. No acepta contexto del cliente.
   */
  async getDefinitiveSelectionApprovalContext(
    draftId: string,
  ): Promise<DefinitiveSelectionApprovalContext | null> {
    let draft: ImportadorDraft;
    try {
      draft = await this.store.get(draftId);
    } catch {
      return null;
    }
    try {
      const catalogSnapshot = await this.catalog.getFreshSnapshot();
      return this.buildDefinitiveSelectionApprovalContext(draft, catalogSnapshot);
    } catch {
      return null;
    }
  }

  /**
   * Variante para el coordinador con lock de draft: el borrador recibido ya
   * está bloqueado de forma exclusiva mientras se resuelve el catálogo y se
   * construye el contexto. No vuelve a adquirir el lock del draft store.
   */
  async getDefinitiveSelectionApprovalContextFromDraft(
    draft: ImportadorDraft,
  ): Promise<DefinitiveSelectionApprovalContext | null> {
    try {
      const catalogSnapshot = await this.catalog.getFreshSnapshot();
      return this.buildDefinitiveSelectionApprovalContext(draft, catalogSnapshot);
    } catch {
      return null;
    }
  }

  /** Verifica que un snapshot pertenezca a la preparación y no esté alterado. */
  verifySnapshotIntegrity(snapshot: FichaSnapshot): boolean {
    return isFichaSnapshotIntegrityValid(snapshot);
  }

  normalizeForRead(draft: ImportadorDraft): ImportadorDraft {
    draft.fichaApproval = normalizeApprovalState(draft.fichaApproval);
    draft.approvedSnapshots = Array.isArray(draft.approvedSnapshots)
      ? draft.approvedSnapshots
      : [];
    draft.decisionHistory = Array.isArray(draft.decisionHistory)
      ? draft.decisionHistory
      : [];
    return draft;
  }
}
