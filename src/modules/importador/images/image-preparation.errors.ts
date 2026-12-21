export class ImagePreparationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class ImagePreparationNotFoundError extends ImagePreparationError {
  constructor(id: string) {
    super(`Preparación de imágenes no encontrada: ${id}.`);
  }
}

export class ImagePreparationSearchNotFoundError extends ImagePreparationError {
  constructor(searchId: string) {
    super(`Búsqueda de imágenes exploratoria no encontrada: ${searchId}.`);
  }
}

export class ImagePreparationCandidateNotFoundError extends ImagePreparationError {
  constructor(candidateId: string) {
    super(`Candidato de imágenes no encontrado: ${candidateId}.`);
  }
}

export class ImagePreparationCandidateAlreadyDiscardedError extends ImagePreparationError {
  constructor(candidateId: string) {
    super(`El candidato ${candidateId} ya fue descartado.`);
  }
}

export class ImagePreparationValidationError extends ImagePreparationError {}

export class ImagePreparationRevisionConflictError extends ImagePreparationError {
  constructor(
    readonly expectedRevision: number,
    readonly actualRevision: number,
  ) {
    super(
      `La preparación cambió de revisión (esperada ${expectedRevision}, actual ${actualRevision}).`,
    );
  }
}

export class ImagePreparationIdempotencyConflictError extends ImagePreparationError {
  constructor(readonly idempotencyKey: string) {
    super(`La clave de idempotencia ya fue usada con otra operación: ${idempotencyKey}.`);
  }
}

export class ImagePreparationCorruptionError extends ImagePreparationError {
  constructor(
    readonly id: string,
    readonly recoveryRequired = true,
  ) {
    super(
      `El manifiesto de la preparación ${id} está corrupto y no tiene respaldo válido. Se requiere recuperación manual.`,
    );
  }
}

export class ImagePreparationClosedError extends ImagePreparationError {
  constructor(id: string) {
    super(`La preparación ${id} está cerrada y no admite mutaciones.`);
  }
}

export class ImagePreparationSelectionError extends ImagePreparationError {}

export class ImagePreparationIdempotencyPayloadRequiredError extends ImagePreparationError {
  constructor(action: string) {
    super(
      `La operación idempotente "${action}" requiere un payload explícito (puede ser null).`,
    );
  }
}

export type ImagePreparationWriteOutcome =
  | 'not_applicable'
  | 'failed_before_rename'
  | 'durability_unconfirmed';

export class ImagePreparationStorageError extends ImagePreparationError {
  constructor(
    message: string,
    readonly causeCode: string | null = null,
    readonly writeOutcome: ImagePreparationWriteOutcome = 'not_applicable',
    readonly renameCompleted = false,
    readonly targetPath: string | null = null,
    readonly durabilityConfirmed = false,
  ) {
    super(message);
  }
}

/**
 * El rename al destino se completó, pero el fsync del directorio falló con un
 * error real (no clasificado como no soportado). El archivo nuevo está en su
 * lugar; la durabilidad del cambio de directorio no está confirmada.
 */
export class ImagePreparationDurabilityError extends ImagePreparationStorageError {
  constructor(
    message: string,
    causeCode: string | null = null,
    targetPath: string | null = null,
  ) {
    super(message, causeCode, 'durability_unconfirmed', true, targetPath, false);
  }
}
