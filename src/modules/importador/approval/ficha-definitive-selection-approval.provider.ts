import {
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ImportadorDraftStore } from '../drafts/importador-draft.store.js';
import type {
  DefinitiveSelectionApprovalContext,
} from '../images/image-preparation.state.js';
import type {
  DefinitiveSelectionApprovalProvider,
} from '../images/definitive-selection.service.js';
import { ImagePreparationStore } from '../images/image-preparation.store.js';
import { FichaApprovalService } from './ficha-approval.service.js';

/**
 * Adaptador real entre la aprobación persistente de la ficha (draft.json) y
 * la compuerta de selección definitiva del módulo de imágenes.
 *
 * No existe ninguna vía para que el cliente inyecte este contexto: se obtiene
 * siempre desde el almacenamiento local de drafts y se valida que el target de
 * la preparación de imágenes corresponda al draft aprobado.
 */
@Injectable()
export class FichaDefinitiveSelectionApprovalProvider
  implements DefinitiveSelectionApprovalProvider
{
  constructor(
    private readonly drafts: ImportadorDraftStore,
    private readonly approval: FichaApprovalService,
    @Optional() private readonly imagePreparations?: ImagePreparationStore,
  ) {}

  private async resolveDraftId(preparationId: string): Promise<string | null> {
    if (preparationId.startsWith('imp_')) return preparationId;
    if (!this.imagePreparations) return null;
    try {
      const preparation = await this.imagePreparations.getPreparation(preparationId);
      return preparation.target.kind === 'draft' ? preparation.target.draftId : null;
    } catch {
      return null;
    }
  }

  async getApprovalContext(
    preparationId: string,
  ): Promise<DefinitiveSelectionApprovalContext | null> {
    const draftId = await this.resolveDraftId(preparationId);
    if (!draftId) return null;
    return this.approval.getDefinitiveSelectionApprovalContext(draftId);
  }

  /**
   * Internal coordination path for definitive selections.
   *
   * Lock order is always draft -> image preparation:
   * 1. Resolve the preparation target without holding nested locks.
   * 2. Acquire the draft store mutex and read/compute approval under it.
   * 3. While the draft lock is still held, run the image-store operation
   *    (which acquires only its own lock and persists before release).
   *
   * Draft mutations only use the draft lock and never acquire the image lock,
   * so this ordering cannot deadlock. While the callback runs, no human edit
   * can invalidate the ficha between validation and selection persistence.
   *
   * Catalog validation inside the callback uses CatalogContextService's fresh
   * read (not its 60s cache). The catalog DB has no shared lock/version with
   * the draft store, so an external catalog write that commits after that
   * fresh read is outside this local coordination guarantee.
   */
  async withLockedApprovalContext<T>(
    preparationId: string,
    task: (
      context: DefinitiveSelectionApprovalContext | null,
      lockedDraftId: string | null,
    ) => Promise<T>,
  ): Promise<T> {
    const draftId = await this.resolveDraftId(preparationId);
    if (!draftId) return task(null, null);
    let taskStarted = false;
    try {
      return await this.drafts.runWithLock(draftId, async (draft) => {
        taskStarted = true;
        const context =
          await this.approval.getDefinitiveSelectionApprovalContextFromDraft(draft);
        return task(context, draft.id);
      });
    } catch (error) {
      if (
        !taskStarted &&
        (error instanceof NotFoundException ||
          error instanceof UnprocessableEntityException)
      ) {
        return task(null, null);
      }
      throw error;
    }
  }
}
