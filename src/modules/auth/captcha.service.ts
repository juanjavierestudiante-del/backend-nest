import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

interface TurnstileResponse {
  success?: boolean;
  'error-codes'?: string[];
}

@Injectable()
export class CaptchaService {
  private readonly logger = new Logger(CaptchaService.name);
  private readonly enabled: boolean;
  private readonly secret?: string;

  constructor(config: ConfigService) {
    const env = config.get<string>('NODE_ENV', 'development');
    this.enabled = config.get<boolean>('CAPTCHA_ENABLED') ?? env === 'production';
    this.secret = config.get<string>('TURNSTILE_SECRET_KEY');

    if (this.enabled && !this.secret) {
      throw new Error('TURNSTILE_SECRET_KEY is required when CAPTCHA_ENABLED=true');
    }
  }

  get habilitado(): boolean {
    return this.enabled;
  }

  async verificar(token: string | undefined, ip?: string): Promise<void> {
    if (!this.enabled) return;
    if (!token) {
      throw new BadRequestException('Falta la verificación CAPTCHA');
    }

    const body = new URLSearchParams({
      secret: this.secret!,
      response: token,
    });
    if (ip) body.set('remoteip', ip);

    let response: Awaited<ReturnType<typeof fetch>>;
    try {
      response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        body,
        signal: AbortSignal.timeout(5_000),
      });
    } catch (error) {
      this.logger.error(`No se pudo contactar a Turnstile: ${(error as Error).message}`);
      throw new ServiceUnavailableException(
        'No se pudo verificar el CAPTCHA. Intenta de nuevo en unos minutos.',
      );
    }

    const data = (await response.json().catch(() => null)) as TurnstileResponse | null;
    if (!response.ok || !data?.success) {
      this.logger.warn(
        `Turnstile rechazó el token (${response.status}): ${data?.['error-codes']?.join(', ') ?? 'sin detalle'}`,
      );
      throw new BadRequestException('La verificación CAPTCHA no es válida');
    }
  }
}
