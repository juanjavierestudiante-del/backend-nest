export class ImagePreviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class ImagePreviewSsrfError extends ImagePreviewError {}
export class ImagePreviewRedirectError extends ImagePreviewError {}
export class ImagePreviewTransportError extends ImagePreviewError {
  constructor(
    message: string,
    readonly code: string | null = null,
  ) {
    super(message);
  }
}
export class ImagePreviewTimeoutError extends ImagePreviewError {}
export class ImagePreviewContentError extends ImagePreviewError {}
export class ImagePreviewUnsupportedFormatError extends ImagePreviewContentError {}
export class ImagePreviewContentTooLargeError extends ImagePreviewContentError {}
export class ImagePreviewDecodeError extends ImagePreviewContentError {}
export class ImagePreviewOutputTooLargeError extends ImagePreviewContentError {}
export class ImagePreviewSourceUnavailableError extends ImagePreviewError {}
export class ImagePreviewOriginNotFoundError extends ImagePreviewError {}
export class ImagePreviewSourceInvalidError extends ImagePreviewError {}
export class ImagePreviewOperationConflictError extends ImagePreviewError {}
