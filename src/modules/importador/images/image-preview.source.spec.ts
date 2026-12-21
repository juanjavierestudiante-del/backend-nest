import type {
  ImagePreparationCandidate,
  ImageSearchCandidateOrigin,
} from './image-preparation.types.js';
import {
  ExplicitOriginPreviewSourceResolver,
  NoImagePreviewSourceResolver,
} from './image-preview.source.js';
import {
  ImagePreviewOriginNotFoundError,
  ImagePreviewSourceInvalidError,
} from './image-preview.errors.js';

const match = { quality: 'exact' as const, score: 0.9, labels: [] };
const license = {
  status: 'unknown' as const,
  name: null,
  url: null,
  attribution: null,
  verification: 'not_verified' as const,
};

function origin(
  overrides: Partial<ImageSearchCandidateOrigin> = {},
): ImageSearchCandidateOrigin {
  return {
    provider: 'fixture',
    providerResultId: 'r1',
    sourcePageUrl: 'https://fixture.invalid/page/r1',
    originalImageUrl: 'https://fixture.invalid/original/r1.jpg',
    previewImageUrl: null,
    modality: 'text',
    match,
    license,
    ...overrides,
  };
}

function candidate(
  origins: ImageSearchCandidateOrigin[],
  status: ImagePreparationCandidate['status'] = 'available',
): ImagePreparationCandidate {
  return {
    id: 'cand_1',
    searchId: 'search_1',
    provider: origins[0]?.provider ?? 'fixture',
    external: {
      provider: origins[0]?.provider ?? 'fixture',
      providerResultId: origins[0]?.providerResultId ?? 'r1',
      sourcePageUrl: origins[0]?.sourcePageUrl ?? 'https://fixture.invalid/page/r1',
      originalImageUrl: origins[0]?.originalImageUrl ?? 'https://fixture.invalid/original/r1.jpg',
    },
    title: 'Candidato',
    author: null,
    thumbnail: null,
    previewStatus: 'not_downloaded',
    match,
    license,
    origins,
    status,
    discardedAt: null,
    fichaFingerprint: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
}

describe('ExplicitOriginPreviewSourceResolver', () => {
  const resolver = new ExplicitOriginPreviewSourceResolver();

  it('devuelve únicamente previewImageUrl explícita y asocia su origen', async () => {
    const value = origin({
      previewImageUrl: 'https://images.example.com/preview/r1.webp',
      sourcePageUrl: 'https://fixture.invalid/page/otra',
      originalImageUrl: 'https://fixture.invalid/original/otra.jpg',
    });
    expect(resolver.resolve(candidate([value]))).toEqual({
      url: 'https://images.example.com/preview/r1.webp',
      origin: {
        provider: 'fixture',
        providerResultId: 'r1',
        modality: 'text',
      },
    });
  });

  it('devuelve null si no hay fuente explícita o previewImageUrl es null', async () => {
    expect(resolver.resolve(candidate([origin()]))).toBeNull();
    expect(resolver.resolve(candidate([]))).toBeNull();
    const noSource = new NoImagePreviewSourceResolver();
    expect(
      noSource.resolve(
        candidate([
          origin({ previewImageUrl: 'https://images.example.com/preview/r1.webp' }),
        ]),
      ),
    ).toBeNull();
  });

  it('no elige automáticamente cuando hay dos fuentes explícitas distintas', async () => {
    const two = candidate([
      origin({
        providerResultId: 'a',
        previewImageUrl: 'https://images.example.com/preview/a.webp',
      }),
      origin({
        providerResultId: 'b',
        previewImageUrl: 'https://images.example.com/preview/b.webp',
      }),
    ]);
    expect(resolver.resolve(two)).toBeNull();
  });

  it('una selección explícita elige exactamente el origen solicitado sin usar el primero', async () => {
    const first = origin({
      providerResultId: 'a',
      previewImageUrl: 'https://images.example.com/preview/a.webp',
    });
    const second = origin({
      providerResultId: 'b',
      modality: 'visual',
      previewImageUrl: 'https://images.example.com/preview/b.webp',
    });
    const two = candidate([first, second]);
    expect(
      resolver.resolve(two, { provider: 'fixture', providerResultId: 'b', modality: 'visual' }),
    ).toEqual({
      url: 'https://images.example.com/preview/b.webp',
      origin: { provider: 'fixture', providerResultId: 'b', modality: 'visual' },
    });
    expect(
      resolver.resolve(
        candidate([
          first,
          origin({ providerResultId: 'b', previewImageUrl: null }),
        ]),
        { provider: 'fixture', providerResultId: 'b', modality: 'text' },
      ),
    ).toBeNull();
  });

  it('rechaza una selección de origen inexistente', async () => {
    expect(() =>
      resolver.resolve(candidate([origin()]), {
        provider: 'fixture',
        providerResultId: 'no-existe',
        modality: 'text',
      }),
    ).toThrow(ImagePreviewOriginNotFoundError);
  });

  it('rechaza una fuente explícita malformada en vez de devolverla', async () => {
    for (const bad of [
      'http://images.example.com/preview.webp',
      'https://user:pass@images.example.com/preview.webp',
      'https://-bad.example.com/preview.webp',
      'no-es-url',
    ]) {
      expect(() =>
        resolver.resolve(candidate([origin({ previewImageUrl: bad })])),
      ).toThrow(ImagePreviewSourceInvalidError);
    }
  });

  it('no devuelve fuente para candidato descartado', async () => {
    expect(
      resolver.resolve(
        candidate(
          [origin({ previewImageUrl: 'https://images.example.com/preview/r1.webp' })],
          'discarded',
        ),
      ),
    ).toBeNull();
  });
});
