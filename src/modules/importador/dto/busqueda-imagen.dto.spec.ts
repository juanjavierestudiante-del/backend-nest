import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { RepetirBusquedaImagenDto } from './repetir-busqueda-imagen.dto.js';
import { DescartarCandidatoImagenDto } from './descartar-candidato-imagen.dto.js';

const pipe = new ValidationPipe({
  whitelist: true,
  forbidNonWhitelisted: true,
  transform: true,
});

function validateBody(value: unknown, metatype: new () => object) {
  return pipe.transform(value, { type: 'body', metatype });
}

describe('DTOs de gestión de búsquedas exploratorias', () => {
  it('acepta repetición con clave y maxResults opcional dentro de rango', async () => {
    await expect(
      validateBody(
        { idempotencyKey: '  repeat-key  ', maxResults: 25 },
        RepetirBusquedaImagenDto,
      ),
    ).resolves.toMatchObject({ idempotencyKey: 'repeat-key', maxResults: 25 });
    await expect(
      validateBody({ idempotencyKey: 'repeat-key' }, RepetirBusquedaImagenDto),
    ).resolves.toMatchObject({ idempotencyKey: 'repeat-key' });
  });

  it('rechaza repetición sin clave, vacía, mayor a 200 o con maxResults inválido', async () => {
    const invalid = [
      {},
      { idempotencyKey: '   ' },
      { idempotencyKey: 'a'.repeat(201) },
      { idempotencyKey: 'k', maxResults: 0 },
      { idempotencyKey: 'k', maxResults: 51 },
      { idempotencyKey: 'k', maxResults: 2.5 },
      { idempotencyKey: 'k', maxResults: '10' },
    ];
    for (const body of invalid) {
      await expect(validateBody(body, RepetirBusquedaImagenDto)).rejects.toBeInstanceOf(
        BadRequestException,
      );
    }
  });

  it('rechaza en repetición text, textMatch, provider, purpose, fingerprint y estados internos', async () => {
    const base = { idempotencyKey: 'repeat-key' };
    const forbidden: Array<Record<string, unknown>> = [
      { text: 'globo' },
      { textMatch: 'any_terms' },
      { provider: 'fixture' },
      { purpose: 'definitive' },
      { mode: 'visual' },
      { fichaFingerprint: `sha256:${'a'.repeat(64)}` },
      { similarity: 'exact' },
      { visualSimilarity: 'broad' },
      { combinedStrategy: 'native' },
      { referenceId: 'ref_1' },
      { status: 'discarded' },
      { extra: true },
    ];
    for (const extra of forbidden) {
      await expect(
        validateBody({ ...base, ...extra }, RepetirBusquedaImagenDto),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });

  it('acepta descarte con revisión y clave normalizada y rechaza DTO inválido', async () => {
    await expect(
      validateBody(
        { expectedRevision: 0, idempotencyKey: '  discard-key ' },
        DescartarCandidatoImagenDto,
      ),
    ).resolves.toMatchObject({ expectedRevision: 0, idempotencyKey: 'discard-key' });
    const invalid: Array<Record<string, unknown>> = [
      { idempotencyKey: 'k' },
      { expectedRevision: 0 },
      { expectedRevision: -1, idempotencyKey: 'k' },
      { expectedRevision: 1.5, idempotencyKey: 'k' },
      { expectedRevision: '1', idempotencyKey: 'k' },
      { expectedRevision: 1, idempotencyKey: '   ' },
      { expectedRevision: 1, idempotencyKey: 'a'.repeat(201) },
      { expectedRevision: 1, idempotencyKey: 'k', status: 'discarded' },
      { expectedRevision: 1, idempotencyKey: 'k', discardedAt: '2026-01-01T00:00:00.000Z' },
      { expectedRevision: 1, idempotencyKey: 'k', candidateId: 'cand_1' },
      { expectedRevision: 1, idempotencyKey: 'k', searchId: 'search_1' },
      { expectedRevision: 1, idempotencyKey: 'k', provider: 'fixture' },
      { expectedRevision: 1, idempotencyKey: 'k', license: { status: 'commercial' } },
      { expectedRevision: 1, idempotencyKey: 'k', origins: [] },
      { expectedRevision: 1, idempotencyKey: 'k', extra: true },
    ];
    for (const body of invalid) {
      await expect(
        validateBody(body, DescartarCandidatoImagenDto),
      ).rejects.toBeInstanceOf(BadRequestException);
    }
  });
});
