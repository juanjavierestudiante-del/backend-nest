import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { SolicitarPrevisualizacionImagenDto } from './solicitar-previsualizacion-imagen.dto.js';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

function validateBody(value: unknown) {
  return pipe.transform(value, {
    type: 'body',
    metatype: SolicitarPrevisualizacionImagenDto,
  });
}

describe('SolicitarPrevisualizacionImagenDto', () => {
  it('acepta solo idempotencyKey y la normaliza', async () => {
    await expect(
      validateBody({ idempotencyKey: '  preview-key  ' }),
    ).resolves.toMatchObject({ idempotencyKey: 'preview-key' });
  });

  it('rechaza clave ausente, vacía o mayor a 200', async () => {
    for (const body of [{}, { idempotencyKey: '   ' }, { idempotencyKey: 'a'.repeat(201) }]) {
      await expect(validateBody(body)).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('acepta una selección explícita de origen con terna estricta', async () => {
    await expect(
      validateBody({
        idempotencyKey: 'preview-key',
        origin: {
          provider: ' fixture ',
          providerResultId: ' result-1 ',
          modality: 'visual',
        },
      }),
    ).resolves.toMatchObject({
      idempotencyKey: 'preview-key',
      origin: {
        provider: 'fixture',
        providerResultId: 'result-1',
        modality: 'visual',
      },
    });
  });

  it('rechaza selección de origen incompleta, modalidad inválida o campos anidados desconocidos', async () => {
    const invalidOrigins: Array<Record<string, unknown>> = [
      { provider: 'fixture', providerResultId: 'r1' },
      { provider: 'fixture', modality: 'text' },
      { providerResultId: 'r1', modality: 'text' },
      { provider: '   ', providerResultId: 'r1', modality: 'text' },
      { provider: 'fixture', providerResultId: 'r1', modality: 'audio' },
      {
        provider: 'fixture',
        providerResultId: 'r1',
        modality: 'text',
        previewImageUrl: 'https://images.example.com/x.webp',
      },
      {
        provider: 'fixture',
        providerResultId: 'r1',
        modality: 'text',
        url: 'https://images.example.com/x.webp',
      },
      {
        provider: 'fixture',
        providerResultId: 'r1',
        modality: 'text',
        path: '/tmp/x.webp',
      },
    ];
    for (const origin of invalidOrigins) {
      await expect(
        validateBody({ idempotencyKey: 'preview-key', origin }),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('rechaza URL, path, proveedor, MIME, hash, estado, licencia y campos desconocidos', async () => {
    const base = { idempotencyKey: 'preview-key' };
    const forbidden: Array<Record<string, unknown>> = [
      { url: 'https://images.example.com/a.jpg' },
      { sourceUrl: 'https://images.example.com/a.jpg' },
      { path: '/tmp/thumb.webp' },
      { filePath: '/etc/passwd' },
      { provider: 'fixture' },
      { mime: 'image/webp' },
      { sha256: 'a'.repeat(64) },
      { previewStatus: 'cached' },
      { status: 'cached' },
      { license: { status: 'commercial' } },
      { origins: [] },
      { candidateId: 'cand_1' },
      { searchId: 'search_1' },
      { extra: true },
    ];
    for (const extra of forbidden) {
      await expect(validateBody({ ...base, ...extra })).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });
});
