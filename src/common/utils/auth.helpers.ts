import { BadRequestException } from '@nestjs/common';

/** Trims and lowercases an email address. */
export function normalizarEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Normalizes a Bolivian phone number to the canonical "+591XXXXXXXX" form.
 * Accepts "70012345", "59170012345" and "+59170012345", with optional spaces
 * or dashes as separators.
 */
export function normalizarTelefonoBolivia(telefono: string): string {
  const limpio = telefono.replace(/[\s-]/g, '');
  const match = /^(?:\+?591)?(\d{8})$/.exec(limpio);
  if (!match) {
    throw new BadRequestException(
      'El teléfono debe tener 8 dígitos (formato Bolivia, ej. +59170012345)',
    );
  }
  return `+591${match[1]}`;
}
