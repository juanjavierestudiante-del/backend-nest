import { Injectable } from '@nestjs/common';
import type { ImagePreparationCandidate } from './image-preparation.types.js';
import { validatePreviewImageUrlSyntax } from './image-origin-url.js';
import {
  ImagePreviewOriginNotFoundError,
  ImagePreviewSourceInvalidError,
} from './image-preview.errors.js';

export const IMAGE_PREVIEW_SOURCE_RESOLVER = 'IMAGE_PREVIEW_SOURCE_RESOLVER';

export type ImagePreviewOriginModality = 'text' | 'visual' | 'combined';

/** Selección explícita de un origen concreto del candidato. */
export interface ImagePreviewOriginSelection {
  provider: string;
  providerResultId: string;
  modality: ImagePreviewOriginModality;
}

export interface ImagePreviewCandidateSource {
  /** Fuente explícita de miniatura; nunca se deriva de sourcePageUrl/originalImageUrl. */
  url: string;
  origin?: ImagePreviewOriginSelection;
}

export interface ImagePreviewSourceResolver {
  resolve(
    candidate: ImagePreparationCandidate,
    selection?: ImagePreviewOriginSelection | null,
  ): Promise<ImagePreviewCandidateSource | null> | ImagePreviewCandidateSource | null;
}

/**
 * Resolver productivo B.4: lee exclusivamente previewImageUrl de los orígenes
 * persistidos. No usa sourcePageUrl, originalImageUrl ni external como
 * fallback. Con varias fuentes explícitas sin selección explícita devuelve
 * null (no elige la primera ni infiere una preferencia); el cliente puede
 * seleccionar un origen concreto mediante la terna provider/providerResultId/
 * modality. No realiza DNS ni transporte.
 */
@Injectable()
export class ExplicitOriginPreviewSourceResolver
  implements ImagePreviewSourceResolver
{
  resolve(
    candidate: ImagePreparationCandidate,
    selection?: ImagePreviewOriginSelection | null,
  ): ImagePreviewCandidateSource | null {
    if (candidate.status !== 'available') return null;
    if (!Array.isArray(candidate.origins)) return null;

    if (selection) {
      const matches = candidate.origins.filter(
        (origin) =>
          origin.provider === selection.provider &&
          origin.providerResultId === selection.providerResultId &&
          origin.modality === selection.modality,
      );
      if (matches.length !== 1) {
        throw new ImagePreviewOriginNotFoundError(
          'El origen seleccionado no existe en el candidato.',
        );
      }
      return this.sourceFromOrigin(matches[0]);
    }

    const explicitSources = candidate.origins.filter(
      (origin) => origin.previewImageUrl !== null,
    );
    if (explicitSources.length === 0) return null;
    if (explicitSources.length > 1) {
      // Varias fuentes explícitas: no se selecciona arbitrariamente ninguna.
      return null;
    }
    return this.sourceFromOrigin(explicitSources[0]);
  }

  private sourceFromOrigin(
    origin: ImagePreparationCandidate['origins'][number],
  ): ImagePreviewCandidateSource | null {
    if (origin.previewImageUrl === null) return null;
    const syntax = validatePreviewImageUrlSyntax(origin.previewImageUrl);
    if (!syntax.ok) {
      throw new ImagePreviewSourceInvalidError(
        'La fuente explícita de previsualización no es una URL HTTPS válida.',
      );
    }
    return {
      url: origin.previewImageUrl,
      origin: {
        provider: origin.provider,
        providerResultId: origin.providerResultId,
        modality: origin.modality,
      },
    };
  }
}

/**
 * Resolver nulo explícito para pruebas o composiciones que deban deshabilitar
 * por completo la resolución de fuentes sin consultar metadatos persistidos.
 */
@Injectable()
export class NoImagePreviewSourceResolver implements ImagePreviewSourceResolver {
  resolve(
    _candidate?: ImagePreparationCandidate,
    _selection?: ImagePreviewOriginSelection | null,
  ): null {
    return null;
  }
}
