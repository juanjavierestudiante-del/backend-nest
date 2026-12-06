import { BadRequestException, Injectable } from '@nestjs/common';

export type NivelPassword = 'debil' | 'intermedio' | 'fuerte';

export interface ResultadoPassword {
  nivel: NivelPassword;
  puntaje: number;
}

@Injectable()
export class PasswordStrengthService {
  /**
   * Same signals as the registration UI: length 8+, length 12+, upper, lower,
   * digit and symbol. 0-3 is weak, 4 intermediate, 5-6 strong.
   */
  evaluar(password: string): ResultadoPassword {
    let puntaje = 0;
    if (password.length >= 8) puntaje += 1;
    if (password.length >= 12) puntaje += 1;
    if (/[A-Z]/.test(password)) puntaje += 1;
    if (/[a-z]/.test(password)) puntaje += 1;
    if (/[0-9]/.test(password)) puntaje += 1;
    if (/[^A-Za-z0-9]/.test(password)) puntaje += 1;

    if (puntaje <= 3) return { nivel: 'debil', puntaje };
    if (puntaje <= 4) return { nivel: 'intermedio', puntaje };
    return { nivel: 'fuerte', puntaje };
  }

  asegurarAceptable(password: string): void {
    if (this.evaluar(password).nivel === 'debil') {
      throw new BadRequestException(
        'La contraseña es débil. Usa al menos 8 caracteres con mayúsculas, minúsculas y números.',
      );
    }
  }
}
