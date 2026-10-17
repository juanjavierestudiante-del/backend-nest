import { validateEnv } from './env.validation.js';

describe('validateEnv', () => {
  const base = {
    DATABASE_URL: 'postgresql://user:pass@ep-x-pooler.host/neondb?sslmode=require',
    DIRECT_URL: 'postgresql://user:pass@ep-x.host/neondb?sslmode=require',
    JWT_SECRET: 'secret',
  };

  it('accepts a minimal valid environment', () => {
    const env = validateEnv({ ...base });
    expect(env.DATABASE_URL).toBe(base.DATABASE_URL);
    expect(env.DIRECT_URL).toBe(base.DIRECT_URL);
  });

  it('throws when DATABASE_URL is missing', () => {
    const { DATABASE_URL: _omitted, ...rest } = base;
    expect(() => validateEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it('throws when DIRECT_URL is missing', () => {
    const { DIRECT_URL: _omitted, ...rest } = base;
    expect(() => validateEnv(rest)).toThrow(/DIRECT_URL/);
  });
});
