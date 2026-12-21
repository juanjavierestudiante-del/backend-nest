import { createHash } from 'node:crypto';
import type { ImageLicenseInfo } from './image-preparation.types.js';
import {
  ImageSearchCapabilityError,
  ImageSearchQueryError,
  type ImageSearchCapabilities,
  type ImageSearchProvider,
  type ImageSearchProviderResult,
  type ImageSearchQuery,
  type ProviderImageCandidate,
} from './image-search.provider.js';

const FIXTURE_CAPABILITIES: ImageSearchCapabilities = {
  text: true,
  textMatch: {
    allTerms: true,
    anyTerms: true,
  },
  visualReference: false,
  visualSimilarity: {
    exact: false,
    broad: false,
  },
  combined: {
    native: false,
  },
  licenseMetadataCompleteness: 'full',
  licenseVerification: 'not_verified',
};

const FIXTURE_LICENSE_COMMERCIAL: ImageLicenseInfo = {
  status: 'commercial',
  name: 'Fixture commercial fixture license',
  url: 'https://fixture.invalid/licenses/commercial',
  attribution: 'Fixture Image Search Provider',
  verification: 'not_verified',
};

const FIXTURE_LICENSE_UNKNOWN: ImageLicenseInfo = {
  status: 'unknown',
  name: null,
  url: null,
  attribution: null,
  verification: 'not_verified',
};

const DEFAULT_FIXTURES: ProviderImageCandidate[] = [
  {
    providerResultId: 'fixture-globo-rojo',
    title: 'Globo estrella rojo',
    author: 'Fixture',
    sourcePageUrl: 'https://fixture.invalid/products/globo-estrella-rojo',
    originalImageUrl: 'https://fixture.invalid/images/globo-estrella-rojo.jpg',
    previewImageUrl: null,
    width: 800,
    height: 800,
    license: FIXTURE_LICENSE_COMMERCIAL,
    match: { quality: 'exact', score: 0.98, labels: ['rojo', 'estrella'] },
  },
  {
    providerResultId: 'fixture-globo-dorado',
    title: 'Globo estrella dorado',
    author: 'Fixture',
    sourcePageUrl: 'https://fixture.invalid/products/globo-estrella-dorado',
    originalImageUrl: 'https://fixture.invalid/images/globo-estrella-dorado.jpg',
    previewImageUrl: null,
    width: 800,
    height: 800,
    license: FIXTURE_LICENSE_COMMERCIAL,
    match: { quality: 'approximate', score: 0.84, labels: ['dorado', 'estrella'] },
  },
  {
    providerResultId: 'fixture-globo-plateado',
    title: 'Globo estrella plateado',
    author: null,
    sourcePageUrl: 'https://fixture.invalid/products/globo-estrella-plateado',
    originalImageUrl: 'https://fixture.invalid/images/globo-estrella-plateado.jpg',
    previewImageUrl: null,
    width: null,
    height: null,
    license: FIXTURE_LICENSE_UNKNOWN,
    match: { quality: 'broad', score: 0.71, labels: ['plateado', 'estrella'] },
  },
];

export interface FixtureImageSearchProviderOptions {
  id?: string;
  fixtures?: readonly ProviderImageCandidate[];
}

function clampMaxResults(value: number | undefined): number {
  if (value === undefined) return 10;
  if (!Number.isInteger(value) || value < 1 || value > 50) {
    throw new ImageSearchQueryError('maxResults debe ser un entero entre 1 y 50.');
  }
  return value;
}

/**
 * Deterministic text normalization for Fixture matching:
 * NFD -> remove diacritical marks -> lowercase -> alphanumeric Unicode tokens
 * -> remove duplicate tokens preserving first-seen order.
 */
export function tokenizeFixtureText(value: string | null | undefined): string[] {
  if (typeof value !== 'string') return [];
  const normalized = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const matches = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  const tokens: string[] = [];
  const seen = new Set<string>();
  for (const token of matches) {
    if (seen.has(token)) continue;
    seen.add(token);
    tokens.push(token);
  }
  return tokens;
}

function cloneCandidate(candidate: ProviderImageCandidate): ProviderImageCandidate {
  return {
    ...candidate,
    license: { ...candidate.license },
    match: { ...candidate.match, labels: [...candidate.match.labels] },
  };
}

function compareCodePoints(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Single deterministic fixture provider for local contract verification.
 * It performs no network calls, implements ONLY textual search, and never
 * simulates visual or combined capabilities.
 */
export class FixtureImageSearchProvider implements ImageSearchProvider {
  readonly id: string;
  private readonly fixtures: ProviderImageCandidate[];

  constructor(options: FixtureImageSearchProviderOptions = {}) {
    this.id = options.id ?? 'fixture';
    this.fixtures = (options.fixtures ?? DEFAULT_FIXTURES).map(cloneCandidate);
  }

  getCapabilities(): ImageSearchCapabilities {
    return {
      ...FIXTURE_CAPABILITIES,
      textMatch: { ...FIXTURE_CAPABILITIES.textMatch },
      visualSimilarity: { ...FIXTURE_CAPABILITIES.visualSimilarity },
      combined: { ...FIXTURE_CAPABILITIES.combined },
    };
  }

  async search(query: ImageSearchQuery): Promise<ImageSearchProviderResult> {
    if (query.mode !== 'text') {
      throw new ImageSearchCapabilityError(
        `El proveedor ${this.id} no soporta búsqueda ${query.mode}; solo implementa texto.`,
      );
    }
    if (
      query.referenceImage !== undefined &&
      query.referenceImage !== null
    ) {
      throw new ImageSearchQueryError(
        'La búsqueda textual no admite imagen de referencia.',
      );
    }
    if (
      query.visualSimilarity !== undefined &&
      query.visualSimilarity !== null
    ) {
      throw new ImageSearchQueryError(
        'La búsqueda textual no admite similitud visual.',
      );
    }
    if (
      query.combinedStrategy !== undefined &&
      query.combinedStrategy !== null
    ) {
      throw new ImageSearchQueryError(
        'La búsqueda textual no admite estrategia combinada.',
      );
    }
    if (query.textMatch !== 'all_terms' && query.textMatch !== 'any_terms') {
      throw new ImageSearchQueryError(
        'textMatch debe ser "all_terms" o "any_terms" para búsqueda textual.',
      );
    }
    if (!FIXTURE_CAPABILITIES.text || !FIXTURE_CAPABILITIES.textMatch[query.textMatch === 'all_terms' ? 'allTerms' : 'anyTerms']) {
      throw new ImageSearchCapabilityError(
        `El proveedor ${this.id} no soporta la coincidencia textual solicitada.`,
      );
    }

    const queryTokens = tokenizeFixtureText(query.text);
    if (queryTokens.length === 0) {
      throw new ImageSearchQueryError('La búsqueda por texto requiere al menos un token.');
    }
    const maxResults = clampMaxResults(query.maxResults);

    const filtered = this.fixtures.filter((candidate) => {
      const candidateTokens = new Set(
        tokenizeFixtureText(
          `${candidate.title ?? ''} ${candidate.match.labels.join(' ')}`,
        ),
      );
      return query.textMatch === 'all_terms'
        ? queryTokens.every((token) => candidateTokens.has(token))
        : queryTokens.some((token) => candidateTokens.has(token));
    });

    const candidates = filtered
      .sort((a, b) => compareCodePoints(a.providerResultId, b.providerResultId))
      .slice(0, maxResults)
      .map((candidate) => cloneCandidate(candidate));

    return {
      providerId: this.id,
      executionMode: 'text_only',
      candidates,
    };
  }
}

export function fixtureCandidateStableId(providerId: string, providerResultId: string): string {
  const hash = createHash('sha256')
    .update(`${providerId}:${providerResultId}`)
    .digest('hex');
  return `cand_${hash.slice(0, 32)}`;
}
