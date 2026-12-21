import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import sharp, { type Metadata } from 'sharp';
import {
  ALLOWED_PREVIEW_FORMATS,
  MAX_PREVIEW_INPUT_BYTES,
  MAX_PREVIEW_INPUT_CHANNELS,
  MAX_PREVIEW_INPUT_PIXELS,
  MAX_PREVIEW_OUTPUT_BYTES,
  MAX_PREVIEW_SOURCE_HEIGHT,
  MAX_PREVIEW_SOURCE_WIDTH,
  MAX_PREVIEW_THUMBNAIL_HEIGHT,
  MAX_PREVIEW_THUMBNAIL_WIDTH,
  PREVIEW_OUTPUT_MIME,
  type AllowedPreviewFormat,
} from './image-preview.limits.js';
import {
  ImagePreviewContentError,
  ImagePreviewContentTooLargeError,
  ImagePreviewDecodeError,
  ImagePreviewOutputTooLargeError,
  ImagePreviewUnsupportedFormatError,
} from './image-preview.errors.js';

export interface GeneratedThumbnail {
  bytes: Buffer;
  mime: typeof PREVIEW_OUTPUT_MIME;
  width: number;
  height: number;
  size: number;
  sha256: string;
}

export interface StoredThumbnailMetadata {
  mime: typeof PREVIEW_OUTPUT_MIME;
  width: number;
  height: number;
  size: number;
  sha256: string;
}

const WEBP_QUALITIES = [80, 65, 50, 35] as const;
const SHARP_INPUT_OPTIONS = {
  failOn: 'warning' as const,
  limitInputPixels: MAX_PREVIEW_INPUT_PIXELS,
  limitInputChannels: MAX_PREVIEW_INPUT_CHANNELS,
  pages: 1,
  sequentialRead: true,
} as const;

export function detectPreviewFormatByMagic(
  buffer: Buffer,
): AllowedPreviewFormat | null {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'jpeg';
  }
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'png';
  }
  if (
    buffer.length >= 12 &&
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'webp';
  }
  return null;
}

function assertNotAnimatedContainer(
  buffer: Buffer,
  format: AllowedPreviewFormat,
): void {
  if (format === 'png') {
    let offset = 8;
    let sawIhdr = false;
    let sawIend = false;
    while (offset + 12 <= buffer.length) {
      const length = buffer.readUInt32BE(offset);
      const type = buffer.toString('ascii', offset + 4, offset + 8);
      const dataStart = offset + 8;
      const dataEnd = dataStart + length;
      const next = dataEnd + 4;
      if (dataEnd < dataStart || next > buffer.length) {
        throw new ImagePreviewDecodeError('El PNG contiene chunks truncados o inválidos.');
      }
      if (type === 'IHDR') sawIhdr = true;
      if (type === 'acTL') {
        throw new ImagePreviewDecodeError(
          'No se admiten imágenes PNG animadas o multipágina.',
        );
      }
      if (type === 'IEND') {
        sawIend = true;
        if (next !== buffer.length) {
          throw new ImagePreviewDecodeError('El PNG tiene datos truncados o residuales.');
        }
        break;
      }
      offset = next;
    }
    if (!sawIhdr || !sawIend) {
      throw new ImagePreviewDecodeError('El PNG está truncado o corrupto.');
    }
    return;
  }
  if (format === 'webp') {
    const riffSize = buffer.readUInt32LE(4);
    if (riffSize + 8 !== buffer.length) {
      throw new ImagePreviewDecodeError('El WebP está truncado o corrupto.');
    }
    let offset = 12;
    while (offset < buffer.length) {
      if (offset + 8 > buffer.length) {
        throw new ImagePreviewDecodeError('El WebP contiene chunks truncados o inválidos.');
      }
      const fourcc = buffer.toString('ascii', offset, offset + 4);
      const chunkSize = buffer.readUInt32LE(offset + 4);
      const dataStart = offset + 8;
      const dataEnd = dataStart + chunkSize;
      const next = dataEnd + (chunkSize % 2);
      if (dataEnd < dataStart || next > buffer.length) {
        throw new ImagePreviewDecodeError('El WebP contiene chunks truncados o inválidos.');
      }
      if (fourcc === 'ANIM' || fourcc === 'ANMF') {
        throw new ImagePreviewDecodeError(
          'No se admiten imágenes WebP animadas o multipágina.',
        );
      }
      if (fourcc === 'VP8X' && chunkSize >= 1 && (buffer[dataStart] & 0x02) !== 0) {
        throw new ImagePreviewDecodeError(
          'No se admiten imágenes WebP animadas o multipágina.',
        );
      }
      offset = next;
    }
    if (offset !== buffer.length) {
      throw new ImagePreviewDecodeError('El WebP contiene datos residuales.');
    }
  }
}

function assertBufferBounds(buffer: Buffer): void {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw new ImagePreviewContentError('La imagen está vacía.');
  }
  if (buffer.length > MAX_PREVIEW_INPUT_BYTES) {
    throw new ImagePreviewContentTooLargeError(
      'La imagen supera el tamaño máximo de entrada permitido.',
    );
  }
}

function assertDimensions(
  width: number | undefined,
  height: number | undefined,
  maxWidth: number,
  maxHeight: number,
  maxPixels: number,
  context: string,
): { width: number; height: number } {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width === undefined ||
    height === undefined ||
    width < 1 ||
    height < 1
  ) {
    throw new ImagePreviewDecodeError(`${context}: dimensiones inválidas.`);
  }
  if (width > maxWidth || height > maxHeight) {
    throw new ImagePreviewContentError(
      `${context}: las dimensiones superan el máximo permitido.`,
    );
  }
  if (width * height > maxPixels) {
    throw new ImagePreviewContentError(
      `${context}: la cantidad de píxeles supera el máximo permitido.`,
    );
  }
  return { width, height };
}

@Injectable()
export class ImagePreviewProcessor {
  async generateThumbnail(source: Buffer): Promise<GeneratedThumbnail> {
    assertBufferBounds(source);
    const detected = detectPreviewFormatByMagic(source);
    if (!detected) {
      throw new ImagePreviewUnsupportedFormatError(
        'Formato no permitido. Solo se aceptan JPEG, PNG y WebP reales.',
      );
    }
    assertNotAnimatedContainer(source, detected);

    const metadata = await this.inspectMetadata(source, detected);
    assertDimensions(
      metadata.width,
      metadata.height,
      MAX_PREVIEW_SOURCE_WIDTH,
      MAX_PREVIEW_SOURCE_HEIGHT,
      MAX_PREVIEW_INPUT_PIXELS,
      'Imagen de entrada',
    );
    if (metadata.channels !== undefined && metadata.channels > MAX_PREVIEW_INPUT_CHANNELS) {
      throw new ImagePreviewContentError(
        'La imagen supera el máximo de canales permitido.',
      );
    }
    if (metadata.pages !== undefined && metadata.pages > 1) {
      throw new ImagePreviewDecodeError(
        'No se admiten imágenes animadas o multipágina.',
      );
    }

    let output: Buffer | null = null;
    for (const quality of WEBP_QUALITIES) {
      let candidate: Buffer;
      try {
        candidate = await sharp(source, SHARP_INPUT_OPTIONS)
          .rotate()
          .resize({
            width: MAX_PREVIEW_THUMBNAIL_WIDTH,
            height: MAX_PREVIEW_THUMBNAIL_HEIGHT,
            fit: 'inside',
            withoutEnlargement: true,
          })
          .webp({ quality, alphaQuality: Math.max(quality, 50), effort: 4 })
          .toBuffer();
      } catch {
        throw new ImagePreviewDecodeError(
          'No se pudo decodificar la imagen de forma segura.',
        );
      }
      if (candidate.length > 0 && candidate.length <= MAX_PREVIEW_OUTPUT_BYTES) {
        output = candidate;
        break;
      }
    }
    if (!output) {
      throw new ImagePreviewOutputTooLargeError(
        'La miniatura normalizada supera el tamaño máximo de salida.',
      );
    }
    const validated = await this.validateStoredThumbnail(output);
    return {
      bytes: output,
      mime: PREVIEW_OUTPUT_MIME,
      width: validated.width,
      height: validated.height,
      size: validated.size,
      sha256: validated.sha256,
    };
  }

  async validateStoredThumbnail(bytes: Buffer): Promise<StoredThumbnailMetadata> {
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw new ImagePreviewDecodeError('La miniatura almacenada está vacía.');
    }
    if (bytes.length > MAX_PREVIEW_OUTPUT_BYTES) {
      throw new ImagePreviewContentTooLargeError(
        'La miniatura almacenada supera el tamaño máximo permitido.',
      );
    }
    if (detectPreviewFormatByMagic(bytes) !== 'webp') {
      throw new ImagePreviewDecodeError(
        'El archivo almacenado no es una miniatura WebP válida.',
      );
    }
    assertNotAnimatedContainer(bytes, 'webp');
    const metadata = await this.inspectMetadata(bytes, 'webp');
    const dims = assertDimensions(
      metadata.width,
      metadata.height,
      MAX_PREVIEW_THUMBNAIL_WIDTH,
      MAX_PREVIEW_THUMBNAIL_HEIGHT,
      MAX_PREVIEW_THUMBNAIL_WIDTH * MAX_PREVIEW_THUMBNAIL_HEIGHT,
      'Miniatura almacenada',
    );
    if (metadata.channels !== undefined && metadata.channels > MAX_PREVIEW_INPUT_CHANNELS) {
      throw new ImagePreviewContentError(
        'La miniatura almacenada supera el máximo de canales permitido.',
      );
    }
    if (metadata.pages !== undefined && metadata.pages > 1) {
      throw new ImagePreviewDecodeError(
        'La miniatura almacenada es animada o multipágina.',
      );
    }
    try {
      const decoded = await sharp(bytes, SHARP_INPUT_OPTIONS).raw().toBuffer({
        resolveWithObject: true,
      });
      if (
        decoded.info.width !== dims.width ||
        decoded.info.height !== dims.height
      ) {
        throw new ImagePreviewDecodeError(
          'Las dimensiones decodificadas no coinciden con la cabecera.',
        );
      }
    } catch (error) {
      if (error instanceof ImagePreviewContentError) throw error;
      throw new ImagePreviewDecodeError(
        'La miniatura almacenada no se pudo decodificar.',
      );
    }
    return {
      mime: PREVIEW_OUTPUT_MIME,
      width: dims.width,
      height: dims.height,
      size: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('hex'),
    };
  }

  private async inspectMetadata(
    bytes: Buffer,
    expected: AllowedPreviewFormat,
  ) {
    let metadata: Metadata;
    try {
      metadata = await sharp(bytes, SHARP_INPUT_OPTIONS).metadata();
    } catch (error) {
      const message = error instanceof Error ? error.message : '';
      if (/pixel limit/i.test(message)) {
        throw new ImagePreviewContentError(
          'La imagen supera el máximo de píxeles permitido.',
        );
      }
      throw new ImagePreviewDecodeError(
        'El contenido no es una imagen válida o está truncado/corrupto.',
      );
    }
    if (
      !metadata.format ||
      !ALLOWED_PREVIEW_FORMATS.includes(metadata.format as AllowedPreviewFormat) ||
      metadata.format !== expected
    ) {
      throw new ImagePreviewUnsupportedFormatError(
        'El formato detectado no está permitido o no coincide con el contenido real.',
      );
    }
    return metadata;
  }
}
