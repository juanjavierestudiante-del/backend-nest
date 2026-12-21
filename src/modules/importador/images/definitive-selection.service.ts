import { Inject, Injectable, Optional } from '@nestjs/common';
import { ImagePreparationSelectionError } from './image-preparation.errors.js';
import type {
  DefinitiveSelectionApprovalContext,
} from './image-preparation.state.js';
import type {
  PreparationMutationOptions,
  PreparationMutationResult,
} from './image-preparation.store.js';
import { ImagePreparationStore } from './image-preparation.store.js';
import type {
  AddImageSelectionInput,
  ImagePreparationSelection,
} from './image-preparation.types.js';

/**
 * Fuente interna de aprobación que deberá implementarse en Fase 1 sobre el
 * flujo persistente de aprobación de ficha. En Fase 0.1 no existe una
 * implementación de producción ni se debe simular una.
 */
export interface DefinitiveSelectionApprovalProvider {
  /**
   * Required coordination contract: hold the draft lock while the approval is
   * read AND the image store persists the selection (draft -> preparation
   * lock order). The callback must be invoked with the draft resolved from a
   * real preparation. There is intentionally no unlocked fallback.
   */
  withLockedApprovalContext<T>(
    preparationId: string,
    task: (
      context: DefinitiveSelectionApprovalContext | null,
      lockedDraftId: string | null,
    ) => Promise<T>,
  ): Promise<T>;
}

export const DEFINITIVE_SELECTION_APPROVAL_PROVIDER =
  'DEFINITIVE_SELECTION_APPROVAL_PROVIDER';

/**
 * Capa de servicio obligatoria para selecciones definitivas.
 *
 * El contexto de aprobación NO se acepta como parámetro procedente del
 * consumidor/frontend: debe provenir de un `DefinitiveSelectionApprovalProvider`
 * confiable inyectado por el backend. Mientras no exista un proveedor
 * configurado (Fase 1), la selección definitiva permanece bloqueada.
 *
 * El store re-ejecuta la compuerta bajo su lock. En producción,
 * FichaDefinitiveSelectionApprovalProvider.withLockedApprovalContext mantiene
 * el lock del draft (orden draft -> preparación) durante la lectura de la
 * aprobación y la persistencia de la selección, cerrando la ventana TOCTOU
 * entre ambos almacenes.
 *
 * Semántica de replay: `replayed: true` devuelve el resultado histórico de una
 * operación ya aplicada; no ejecuta una mutación nueva ni constituye una
 * aprobación vigente de la ficha. El fingerprint aprobado forma parte del
 * payload canónico: un cambio de aprobación con la misma clave produce
 * conflicto, no un replay indistinguible.
 */
@Injectable()
export class DefinitiveSelectionService {
  constructor(
    private readonly store: ImagePreparationStore,
    @Optional()
    @Inject(DEFINITIVE_SELECTION_APPROVAL_PROVIDER)
    private readonly approvalProvider?: DefinitiveSelectionApprovalProvider,
  ) {}

  async createSelection(
    preparationId: string,
    input: AddImageSelectionInput,
    options: PreparationMutationOptions,
  ): Promise<PreparationMutationResult<ImagePreparationSelection>> {
    if (
      !this.approvalProvider ||
      typeof this.approvalProvider.withLockedApprovalContext !== 'function'
    ) {
      throw new ImagePreparationSelectionError(
        'La selección definitiva está bloqueada: no existe un proveedor de aprobación con validación coordinada bajo lock.',
      );
    }
    return this.approvalProvider.withLockedApprovalContext(
      preparationId,
      async (approvalContext, lockedDraftId) => {
      if (!approvalContext) {
        throw new ImagePreparationSelectionError(
          'No existe una aprobación de ficha vigente para esta preparación.',
        );
      }
      return this.store.createSelectionWithApproval(
        preparationId,
        input,
        options,
        async (manifest) => {
          if (lockedDraftId) {
            if (
              manifest.target.kind !== 'draft' ||
              manifest.target.draftId !== lockedDraftId
            ) {
              throw new ImagePreparationSelectionError(
                'La preparación de imágenes no corresponde a la ficha bloqueada.',
              );
            }
          }
          return approvalContext;
        },
      );
      },
    );
  }
}
