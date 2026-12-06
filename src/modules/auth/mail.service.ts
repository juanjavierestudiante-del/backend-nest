import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface RecuperacionMailInput {
  to: string;
  nombre: string;
  token: string;
  expiraEnMinutos: number;
}

const escaparHtml = (valor: string): string =>
  valor
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);

  constructor(private readonly config: ConfigService) {}

  async enviarRecuperacion(input: RecuperacionMailInput): Promise<void> {
    const frontendUrl = this.config
      .get<string>('FRONTEND_URL', 'http://localhost:5173')
      .replace(/\/$/, '');
    const enlace = `${frontendUrl}/restablecer?token=${encodeURIComponent(input.token)}`;
    const apiKey = this.config.get<string>('RESEND_API_KEY');

    if (!apiKey) {
      if (this.config.get<string>('NODE_ENV') === 'production') {
        this.logger.error(
          'RESEND_API_KEY no está configurada: no se pudo enviar el correo de recuperación',
        );
        return;
      }
      this.logger.warn(`[dev] Enlace de recuperación para ${input.to}: ${enlace}`);
      return;
    }

    const from =
      this.config.get<string>('MAIL_FROM') ?? 'Trinity Party <onboarding@resend.dev>';
    const nombre = escaparHtml(input.nombre);

    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [input.to],
        subject: 'Recupera tu contraseña de Trinity Party',
        html: `
          <p>Hola ${nombre},</p>
          <p>Recibimos una solicitud para restablecer tu contraseña.</p>
          <p><a href="${enlace}">Crear una contraseña nueva</a></p>
          <p>El enlace vence en ${input.expiraEnMinutos} minutos y solo puede usarse una vez.</p>
          <p>Si no solicitaste este cambio, ignora este mensaje.</p>
        `,
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      const detalle = await response.text().catch(() => '');
      this.logger.error(`Resend rechazó el correo (${response.status}): ${detalle}`);
      throw new ServiceUnavailableException('No se pudo enviar el correo de recuperación');
    }
  }
}
