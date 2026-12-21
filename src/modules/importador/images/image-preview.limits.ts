/** Límites centralizados de la infraestructura de previsualización (B.3). */
export const MAX_PREVIEW_INPUT_BYTES = 10 * 1024 * 1024;
export const MAX_PREVIEW_SOURCE_WIDTH = 8_000;
export const MAX_PREVIEW_SOURCE_HEIGHT = 8_000;
export const MAX_PREVIEW_INPUT_PIXELS = 20_000_000;
export const MAX_PREVIEW_INPUT_CHANNELS = 4;

export const MAX_PREVIEW_THUMBNAIL_WIDTH = 512;
export const MAX_PREVIEW_THUMBNAIL_HEIGHT = 512;
export const MAX_PREVIEW_OUTPUT_BYTES = 500 * 1024;

export const MAX_PREVIEW_REDIRECTS = 3;
export const PREVIEW_FETCH_TIMEOUT_MS = 8_000;
export const PREVIEW_MAX_CONCURRENCY = 2;

export const ALLOWED_PREVIEW_FORMATS = ['jpeg', 'png', 'webp'] as const;
export type AllowedPreviewFormat = (typeof ALLOWED_PREVIEW_FORMATS)[number];

export const ALLOWED_PREVIEW_MIME_TYPES: Readonly<Record<AllowedPreviewFormat, string>> = {
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

export const PREVIEW_OUTPUT_MIME = 'image/webp' as const;
export const THUMBNAIL_FILE_ID_PATTERN = /^thumb_[0-9a-f]{64}$/;
