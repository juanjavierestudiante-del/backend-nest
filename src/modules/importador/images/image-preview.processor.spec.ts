import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import {
  ImagePreviewProcessor,
  detectPreviewFormatByMagic,
} from './image-preview.processor.js';
import {
  MAX_PREVIEW_INPUT_BYTES,
  MAX_PREVIEW_OUTPUT_BYTES,
  MAX_PREVIEW_SOURCE_HEIGHT,
  MAX_PREVIEW_SOURCE_WIDTH,
} from './image-preview.limits.js';
import {
  ImagePreviewContentError,
  ImagePreviewContentTooLargeError,
  ImagePreviewDecodeError,
  ImagePreviewUnsupportedFormatError,
} from './image-preview.errors.js';

async function makeRaster(
  format: 'jpeg' | 'png' | 'webp',
  width: number,
  height: number,
  channels: 3 | 4 = 3,
): Promise<Buffer> {
  const background =
    channels === 4
      ? { r: 240, g: 20, b: 30, alpha: 0.35 }
      : { r: 240, g: 20, b: 30 };
  const image = sharp({
    create: { width, height, channels, background },
  });
  if (format === 'jpeg') return image.jpeg({ quality: 85 }).toBuffer();
  if (format === 'png') return image.png().toBuffer();
  return image.webp({ quality: 80 }).toBuffer();
}

describe('ImagePreviewProcessor con sharp', () => {
  let processor: ImagePreviewProcessor;

  beforeEach(() => {
    processor = new ImagePreviewProcessor();
  });

  it('normaliza JPEG, PNG y WebP válidos a WebP acotado y con SHA-256 verificable', async () => {
    for (const format of ['jpeg', 'png', 'webp'] as const) {
      const input = await makeRaster(format, 120, 80);
      const output = await processor.generateThumbnail(input);
      expect(output.mime).toBe('image/webp');
      expect(detectPreviewFormatByMagic(output.bytes)).toBe('webp');
      expect(output.size).toBe(output.bytes.length);
      expect(output.size).toBeLessThanOrEqual(MAX_PREVIEW_OUTPUT_BYTES);
      expect(output.width).toBeLessThanOrEqual(512);
      expect(output.height).toBeLessThanOrEqual(512);
      const validated = await processor.validateStoredThumbnail(output.bytes);
      expect(validated).toEqual({
        mime: 'image/webp',
        width: output.width,
        height: output.height,
        size: output.size,
        sha256: output.sha256,
      });
      const metadata = await sharp(output.bytes).metadata();
      expect(metadata.format).toBe('webp');
      expect(metadata.exif).toBeUndefined();
      expect(metadata.icc).toBeUndefined();
      expect(metadata.xmp).toBeUndefined();
      expect(metadata.pages ?? 1).toBe(1);
    }
  });

  it('reduce imágenes grandes sin ampliar las pequeñas y respeta proporción', async () => {
    const large = await processor.generateThumbnail(
      await makeRaster('png', 1200, 800),
    );
    expect(large.width).toBe(512);
    expect(large.height).toBeLessThanOrEqual(512);
    expect(large.height).toBeGreaterThan(300);

    const tiny = await processor.generateThumbnail(
      await makeRaster('png', 64, 32),
    );
    expect(tiny.width).toBe(64);
    expect(tiny.height).toBe(32);
  });

  it('preserva transparencia en la miniatura WebP', async () => {
    const input = await makeRaster('png', 96, 96, 4);
    const output = await processor.generateThumbnail(input);
    const metadata = await sharp(output.bytes).metadata();
    expect(metadata.hasAlpha).toBe(true);
    expect(metadata.channels).toBe(4);
  });

  it('aplica orientación EXIF y elimina metadatos de entrada', async () => {
    const input = await sharp({
      create: {
        width: 80,
        height: 40,
        channels: 3,
        background: { r: 100, g: 120, b: 140 },
      },
    })
      .jpeg()
      .withMetadata({
        orientation: 6,
        exif: {
          IFD0: {
            Make: 'PrivateCameraMake',
            Software: 'PrivateSoftware',
            ImageDescription: 'GPS-like secret',
          },
        },
      })
      .toBuffer();
    const output = await processor.generateThumbnail(input);
    expect(output.width).toBe(40);
    expect(output.height).toBe(80);
    const metadata = await sharp(output.bytes).metadata();
    expect(metadata.orientation).toBeUndefined();
    expect(metadata.exif).toBeUndefined();
    expect(metadata.icc).toBeUndefined();
    expect(metadata.xmp).toBeUndefined();
  });

  it('rechaza SVG, HTML, XML, GIF, TIFF, formatos falsos, vacío y exceso de bytes', async () => {
    await expect(processor.generateThumbnail(Buffer.alloc(0))).rejects.toBeInstanceOf(
      ImagePreviewContentError,
    );
    const invalidBodies: Buffer[] = [
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>'),
      Buffer.from('<!doctype html><html><body>x</body></html>'),
      Buffer.from('<?xml version="1.0"?><root/>'),
      Buffer.from('GIF89a'),
      Buffer.from([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00]),
      Buffer.from('texto plano que simula una imagen'),
    ];
    for (const body of invalidBodies) {
      await expect(processor.generateThumbnail(body)).rejects.toBeInstanceOf(
        ImagePreviewUnsupportedFormatError,
      );
    }
    await expect(
      processor.generateThumbnail(
        Buffer.from([0xff, 0xd8, 0xff, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]),
      ),
    ).rejects.toBeInstanceOf(ImagePreviewContentError);
    const gif = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#fff' },
    })
      .gif()
      .toBuffer();
    const tiff = await sharp({
      create: { width: 8, height: 8, channels: 3, background: '#fff' },
    })
      .tiff()
      .toBuffer();
    for (const body of [gif, tiff]) {
      await expect(processor.generateThumbnail(body)).rejects.toBeInstanceOf(
        ImagePreviewUnsupportedFormatError,
      );
    }
    const oversized = Buffer.alloc(MAX_PREVIEW_INPUT_BYTES + 1, 0xff);
    await expect(processor.generateThumbnail(oversized)).rejects.toBeInstanceOf(
      ImagePreviewContentTooLargeError,
    );
  });

  it('rechaza imágenes truncadas, corruptas y con fallo de decoder', async () => {
    const jpeg = await makeRaster('jpeg', 64, 64);
    const png = await makeRaster('png', 64, 64);
    const webp = await makeRaster('webp', 64, 64);
    const corruptJpeg = Buffer.concat([
      jpeg.subarray(0, jpeg.length - 12),
      Buffer.from('corrupto'),
    ]);
    const samples = [
      jpeg.subarray(0, Math.floor(jpeg.length / 2)),
      corruptJpeg,
      png.subarray(0, png.length - 8),
      Buffer.concat([png.subarray(0, 8), randomBytes(64)]),
      webp.subarray(0, Math.floor(webp.length / 2)),
      Buffer.concat([webp.subarray(0, 12), randomBytes(64)]),
    ];
    for (const sample of samples) {
      await expect(processor.generateThumbnail(sample)).rejects.toBeInstanceOf(
        ImagePreviewDecodeError,
      );
    }
  });

  it('rechaza dimensiones excesivas y pixel bomb antes de normalizar', async () => {
    const tooWide = await sharp({
      create: { width: MAX_PREVIEW_SOURCE_WIDTH + 1, height: 1, channels: 3, background: '#123' },
    })
      .png()
      .toBuffer();
    const tooTall = await sharp({
      create: { width: 1, height: MAX_PREVIEW_SOURCE_HEIGHT + 1, channels: 3, background: '#123' },
    })
      .png()
      .toBuffer();
    const pixelBomb = await sharp({
      create: { width: 5000, height: 4001, channels: 3, background: '#123' },
    })
      .png({ compressionLevel: 9 })
      .toBuffer();
    for (const input of [tooWide, tooTall, pixelBomb]) {
      await expect(processor.generateThumbnail(input)).rejects.toThrow(
        /dimensiones|píxeles|máximo/i,
      );
    }
  });

  it('rechaza PNG animado (acTL) y WebP animado antes de decodificar', async () => {
    const png = await makeRaster('png', 16, 16);
    const acTL = Buffer.alloc(20);
    acTL.writeUInt32BE(8, 0);
    acTL.write('acTL', 4, 'ascii');
    acTL.writeUInt32BE(1, 8);
    acTL.writeUInt32BE(0, 12);
    const apng = Buffer.concat([png.subarray(0, 33), acTL, png.subarray(33)]);
    await expect(processor.generateThumbnail(apng)).rejects.toThrow(/animad|multipágina/i);

    const riff = Buffer.alloc(30);
    riff.write('RIFF', 0, 'ascii');
    riff.writeUInt32LE(22, 4);
    riff.write('WEBP', 8, 'ascii');
    riff.write('VP8X', 12, 'ascii');
    riff.writeUInt32LE(10, 16);
    riff.writeUInt8(0x02, 20); // animation flag
    await expect(processor.generateThumbnail(riff)).rejects.toThrow(/animad|multipágina/i);
  });

  it('rechaza una miniatura almacenada corrupta, no WebP o demasiado grande', async () => {
    const valid = await processor.generateThumbnail(await makeRaster('png', 16, 16));
    await expect(
      processor.validateStoredThumbnail(valid.bytes.subarray(0, 20)),
    ).rejects.toBeInstanceOf(ImagePreviewContentError);
    const png = await makeRaster('png', 16, 16);
    await expect(processor.validateStoredThumbnail(png)).rejects.toBeInstanceOf(
      ImagePreviewContentError,
    );
    await expect(
      processor.validateStoredThumbnail(Buffer.alloc(MAX_PREVIEW_OUTPUT_BYTES + 1)),
    ).rejects.toBeInstanceOf(ImagePreviewContentTooLargeError);
    const large = await makeRaster('webp', 600, 600);
    await expect(processor.validateStoredThumbnail(large)).rejects.toThrow(
      /dimensiones|máximo/i,
    );
  });
});
