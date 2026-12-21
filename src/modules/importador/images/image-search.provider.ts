import type {
  CombinedSearchStrategy,
  ImageLicenseInfo,
  ImageMatchInfo,
  ImageSearchExecutionMode,
  ImageSearchMode,
  TextMatchStrategy,
  VisualSimilarityMode,
} from './image-preparation.types.js';

export type ImageSearchLicenseMetadataCompleteness = 'full' | 'partial' | 'none';
export type ImageSearchLicenseVerification = 'not_verified' | 'provider_reported';

export interface ImageSearchCapabilities {
  text: boolean;
  textMatch: {
    allTerms: boolean;
    anyTerms: boolean;
  };
  visualReference: boolean;
  visualSimilarity: {
    exact: boolean;
    broad: boolean;
  };
  /**
   * Fused is a backend orchestration strategy, not a provider capability.
   * A provider only declares whether it can natively combine both inputs.
   */
  combined: {
    native: boolean;
  };
  /** Presence/completeness of license metadata, not legal verification. */
  licenseMetadataCompleteness: ImageSearchLicenseMetadataCompleteness;
  licenseVerification: ImageSearchLicenseVerification;
}

export interface ImageSearchReference {
  referenceId: string;
  mime: string;
}

export interface ImageSearchQuery {
  mode: ImageSearchMode;
  text?: string | null;
  textMatch?: TextMatchStrategy | null;
  referenceImage?: ImageSearchReference | null;
  visualSimilarity?: VisualSimilarityMode | null;
  combinedStrategy?: CombinedSearchStrategy | null;
  maxResults?: number;
}

export interface ProviderImageCandidate {
  providerResultId: string;
  title: string | null;
  author: string | null;
  sourcePageUrl: string;
  originalImageUrl: string;
  /** URL explícita de miniatura proporcionada por el proveedor; null si no existe. */
  previewImageUrl: string | null;
  width: number | null;
  height: number | null;
  license: ImageLicenseInfo;
  match: ImageMatchInfo;
}

export interface ImageSearchProviderResult {
  providerId: string;
  executionMode: ImageSearchExecutionMode;
  candidates: ProviderImageCandidate[];
}

export interface ImageSearchProvider {
  readonly id: string;
  getCapabilities(): ImageSearchCapabilities;
  search(query: ImageSearchQuery): Promise<ImageSearchProviderResult>;
}

export class ImageSearchCapabilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageSearchCapabilityError';
  }
}

export class ImageSearchQueryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ImageSearchQueryError';
  }
}

export const IMAGE_SEARCH_PROVIDER = 'IMAGE_SEARCH_PROVIDER';
