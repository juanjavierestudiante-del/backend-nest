import { BadRequestException } from '@nestjs/common';
import { PasswordStrengthService } from './password-strength.service.js';

describe('PasswordStrengthService', () => {
  const service = new PasswordStrengthService();

  it('classifies a short or low-variety password as weak', () => {
    expect(service.evaluar('abcdefgh').nivel).toBe('debil');
    expect(service.evaluar('12345678').nivel).toBe('debil');
    expect(service.evaluar('abcdefg1').nivel).toBe('debil');
  });

  it('classifies a mixed password as intermediate', () => {
    expect(service.evaluar('Password1').nivel).toBe('intermedio');
  });

  it('classifies a long password with a symbol as strong', () => {
    expect(service.evaluar('Password1!').nivel).toBe('fuerte');
  });

  it('rejects weak passwords with a user-facing message', () => {
    expect(() => service.asegurarAceptable('abcdefg1')).toThrow(BadRequestException);
    expect(() => service.asegurarAceptable('Password1')).not.toThrow();
  });
});
