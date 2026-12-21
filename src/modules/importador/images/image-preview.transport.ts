import { Injectable } from '@nestjs/common';
import { ImagePreviewTransportError } from './image-preview.errors.js';

export const IMAGE_PREVIEW_TRANSPORT = 'IMAGE_PREVIEW_TRANSPORT';

export interface ImagePreviewTransportRequest {
  url: string;
  hostname: string;
  port: 443;
  /**
   * Direcciones previamente validadas. Un transporte real futuro deberá
   * conectar al destino efectivo validado (no volver a resolver libremente)
   * para no quedar expuesto a DNS rebinding.
   */
  resolvedAddresses: readonly string[];
  maxBytes: number;
  timeoutMs: number;
}

export interface ImagePreviewTransportResponse {
  status: number;
  headers: Readonly<Record<string, string | string[] | undefined>>;
  body: Buffer;
}

export interface ImagePreviewTransport {
  fetchThumbnail(
    request: ImagePreviewTransportRequest,
  ): Promise<ImagePreviewTransportResponse>;
}

/**
 * Transporte por defecto de B.3: no implementa red y siempre falla de forma
 * controlada. Los tests inyectan un transporte falso local.
 */
@Injectable()
export class DisabledImagePreviewTransport implements ImagePreviewTransport {
  async fetchThumbnail(): Promise<ImagePreviewTransportResponse> {
    throw new ImagePreviewTransportError(
      'El transporte remoto de miniaturas está deshabilitado en B.3.',
      'transport_disabled',
    );
  }
}
