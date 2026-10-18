import { BadRequestException } from '@nestjs/common';
import { normalizarEmail, normalizarTelefonoBolivia } from './auth.helpers.js';

describe('normalizarEmail', () => {
  it('trims and lowercases', () => {
    expect(normalizarEmail('  Ana.Perez@Example.COM ')).toBe('ana.perez@example.com');
  });
});

describe('normalizarTelefonoBolivia', () => {
  it('normalizes the 8-digit local form', () => {
    expect(normalizarTelefonoBolivia('70012345')).toBe('+59170012345');
  });

  it('normalizes the "591" prefixed form', () => {
    expect(normalizarTelefonoBolivia('59170012345')).toBe('+59170012345');
  });

  it('normalizes the "+591" prefixed form', () => {
    expect(normalizarTelefonoBolivia('+59170012345')).toBe('+59170012345');
  });

  it('ignores spaces and dashes', () => {
    expect(normalizarTelefonoBolivia('+591 700-12-345')).toBe('+59170012345');
  });

  it('keeps an 8-digit number that starts with 591', () => {
    expect(normalizarTelefonoBolivia('59123456')).toBe('+59159123456');
  });

  it('rejects numbers without 8 local digits', () => {
    expect(() => normalizarTelefonoBolivia('123456')).toThrow(BadRequestException);
    expect(() => normalizarTelefonoBolivia('700123456')).toThrow(BadRequestException);
    expect(() => normalizarTelefonoBolivia('abc')).toThrow(BadRequestException);
  });
});
