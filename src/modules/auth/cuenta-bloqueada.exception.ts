import { HttpException, HttpStatus } from '@nestjs/common';

/**
 * 423 Locked with the remaining wait. The frontend reads `retryAfter` and the
 * human message, so the user knows when the account can be used again.
 */
export class CuentaBloqueadaException extends HttpException {
  constructor(bloqueadoHasta: Date) {
    const retryAfter = Math.max(
      1,
      Math.ceil((bloqueadoHasta.getTime() - Date.now()) / 1_000),
    );
    const minutos = Math.ceil(retryAfter / 60);

    super(
      {
        statusCode: HttpStatus.LOCKED,
        message: `Cuenta bloqueada temporalmente por demasiados intentos. Intenta de nuevo en ${minutos} minuto${minutos === 1 ? '' : 's'}.`,
        retryAfter,
        bloqueadoHasta: bloqueadoHasta.toISOString(),
      },
      HttpStatus.LOCKED,
    );
  }
}
