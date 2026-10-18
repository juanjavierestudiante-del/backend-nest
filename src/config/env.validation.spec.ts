import { validateEnv } from './env.validation.js';

describe('validateEnv', () => {
  const base = {
    DATABASE_URL: 'postgresql://user:pass@ep-x-pooler.host/neondb?sslmode=require',
    DIRECT_URL: 'postgresql://user:pass@ep-x.host/neondb?sslmode=require',
    JWT_SECRET: 'secret',
    FRONTEND_URL: 'http://localhost:5173',
  };

  it('accepts a minimal valid environment', () => {
    const env = validateEnv({ ...base });
    expect(env.DATABASE_URL).toBe(base.DATABASE_URL);
    expect(env.DIRECT_URL).toBe(base.DIRECT_URL);
    expect(env.FRONTEND_URL).toBe(base.FRONTEND_URL);
  });

  it('throws when DATABASE_URL is missing', () => {
    const { DATABASE_URL: _omitted, ...rest } = base;
    expect(() => validateEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it('throws when DIRECT_URL is missing', () => {
    const { DIRECT_URL: _omitted, ...rest } = base;
    expect(() => validateEnv(rest)).toThrow(/DIRECT_URL/);
  });

  it('throws when FRONTEND_URL is missing', () => {
    const { FRONTEND_URL: _omitted, ...rest } = base;
    expect(() => validateEnv(rest)).toThrow(/FRONTEND_URL/);
  });

  it('throws when FRONTEND_URL is not a valid URL', () => {
    expect(() => validateEnv({ ...base, FRONTEND_URL: 'not-a-url' })).toThrow(/FRONTEND_URL/);
  });

  it('coerces COOKIE_SECURE from a string', () => {
    expect(validateEnv({ ...base, COOKIE_SECURE: 'true' }).COOKIE_SECURE).toBe(true);
    expect(validateEnv({ ...base, COOKIE_SECURE: 'false' }).COOKIE_SECURE).toBe(false);
  });

  it('rejects COOKIE_SAMESITE=none without COOKIE_SECURE=true', () => {
    expect(() => validateEnv({ ...base, COOKIE_SAMESITE: 'none' })).toThrow(/COOKIE_SAMESITE=none/);
    expect(() =>
      validateEnv({ ...base, COOKIE_SAMESITE: 'none', COOKIE_SECURE: 'false' }),
    ).toThrow(/COOKIE_SAMESITE=none/);
  });

  it('accepts COOKIE_SAMESITE=none with COOKIE_SECURE=true', () => {
    const env = validateEnv({ ...base, COOKIE_SAMESITE: 'none', COOKIE_SECURE: 'true' });
    expect(env.COOKIE_SAMESITE).toBe('none');
    expect(env.COOKIE_SECURE).toBe(true);
  });
});
