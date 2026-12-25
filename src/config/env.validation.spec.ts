import { validateEnv } from './env.validation.js';

describe('validateEnv', () => {
  const base = {
    DATABASE_URL: 'postgresql://user:pass@ep-x-pooler.host/neondb?sslmode=require',
    DIRECT_URL: 'postgresql://user:pass@ep-x.host/neondb?sslmode=require',
    JWT_SECRET: 'secret',
    FRONTEND_URL: 'http://localhost:5173',
  };

  const prodBase = {
    ...base,
    NODE_ENV: 'production',
    JWT_SECRET: 'x'.repeat(32),
    FRONTEND_URL: 'https://shop.example.com',
    COOKIE_SECURE: 'true',
    COOKIE_SAMESITE: 'lax',
  };

  it('accepts a minimal valid environment', () => {
    const env = validateEnv({ ...base });
    expect(env.DATABASE_URL).toBe(base.DATABASE_URL);
    expect(env.DIRECT_URL).toBe(base.DIRECT_URL);
    expect(env.FRONTEND_URL).toBe(base.FRONTEND_URL);
    expect(env.IMPORTADOR_ENABLED).toBe(false);
  });

  it('accepts exact true/false for IMPORTADOR_ENABLED', () => {
    expect(validateEnv({ ...base, IMPORTADOR_ENABLED: 'true' }).IMPORTADOR_ENABLED).toBe(true);
    expect(validateEnv({ ...base, IMPORTADOR_ENABLED: 'false' }).IMPORTADOR_ENABLED).toBe(false);
  });

  it.each(['1', '0', 'yes', 'no', 'maybe', '', 'TRUE'])(
    'rejects IMPORTADOR_ENABLED=%s',
    (value) => {
      expect(() => validateEnv({ ...base, IMPORTADOR_ENABLED: value })).toThrow(
        /IMPORTADOR_ENABLED must be exactly/,
      );
    },
  );

  it('rejects enabling the importer in production', () => {
    expect(() =>
      validateEnv({ ...prodBase, IMPORTADOR_ENABLED: 'true' }),
    ).toThrow(/IMPORTADOR_ENABLED cannot be true in production/);
    expect(validateEnv({ ...prodBase, IMPORTADOR_ENABLED: 'false' }).IMPORTADOR_ENABLED).toBe(
      false,
    );
  });

  it('accepts a loopback OPENCODE_BASE_URL and rejects non-loopback URLs', () => {
    expect(
      validateEnv({
        ...base,
        IMPORTADOR_ENABLED: 'true',
        OPENCODE_BASE_URL: 'http://127.0.0.1:4097',
      }).OPENCODE_BASE_URL,
    ).toBe('http://127.0.0.1:4097');
    expect(
      validateEnv({
        ...base,
        IMPORTADOR_ENABLED: 'true',
        OPENCODE_BASE_URL: 'http://localhost:4097',
      }).OPENCODE_BASE_URL,
    ).toBe('http://localhost:4097');

    for (const url of [
      'http://192.168.1.50:4097',
      'https://opencode.example.com',
      'http://localhost.evil.com:4097',
      'http://user:pass@localhost:4097',
    ]) {
      expect(() =>
        validateEnv({
          ...base,
          IMPORTADOR_ENABLED: 'true',
          OPENCODE_BASE_URL: url,
        }),
      ).toThrow(/OPENCODE_BASE_URL/);
    }
  });

  it('keeps GOOGLE_CLIENT_ID optional', () => {
    expect(validateEnv({ ...base }).GOOGLE_CLIENT_ID).toBeUndefined();
    expect(
      validateEnv({ ...base, GOOGLE_CLIENT_ID: 'client.apps.googleusercontent.com' })
        .GOOGLE_CLIENT_ID,
    ).toBe('client.apps.googleusercontent.com');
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

  it('accepts the valid COOKIE_PATH values', () => {
    expect(validateEnv({ ...base, COOKIE_PATH: '/auth' }).COOKIE_PATH).toBe('/auth');
    expect(validateEnv({ ...base, COOKIE_PATH: '/api/auth' }).COOKIE_PATH).toBe('/api/auth');
    expect(validateEnv({ ...base, COOKIE_PATH: '' }).COOKIE_PATH).toBeUndefined();
  });

  it.each([
    ['no leading slash', 'api/auth'],
    ['semicolon', '/api/auth;foo'],
    ['question mark', '/api/auth?x=1'],
    ['hash', '/api/auth#frag'],
    ['backslash', '/api\\auth'],
    ['double slash', '/api//auth'],
    ['dot segment', '/api/./auth'],
    ['dot-dot segment', '/api/../auth'],
    ['space', '/api auth'],
    ['trailing space', '/api/auth '],
    ['control character', '/api/auth\u0000'],
    ['too long', `/${'a'.repeat(100)}`],
  ])('rejects a COOKIE_PATH with %s', (_case, cookiePath) => {
    expect(() => validateEnv({ ...base, COOKIE_PATH: cookiePath })).toThrow(/COOKIE_PATH/);
  });

  it('accepts valid JWT durations', () => {
    const env = validateEnv({
      ...base,
      JWT_EXPIRES_IN: '15m',
      JWT_REFRESH_EXPIRES_IN: '7d',
    });
    expect(env.JWT_EXPIRES_IN).toBe('15m');
    expect(env.JWT_REFRESH_EXPIRES_IN).toBe('7d');
  });

  it('rejects a malformed JWT_EXPIRES_IN', () => {
    expect(() => validateEnv({ ...base, JWT_EXPIRES_IN: '15 minutes' })).toThrow(/JWT_EXPIRES_IN/);
    expect(() => validateEnv({ ...base, JWT_EXPIRES_IN: '15' })).toThrow(/JWT_EXPIRES_IN/);
    expect(() => validateEnv({ ...base, JWT_EXPIRES_IN: 'm15' })).toThrow(/JWT_EXPIRES_IN/);
  });

  it('rejects a malformed JWT_REFRESH_EXPIRES_IN', () => {
    expect(() => validateEnv({ ...base, JWT_REFRESH_EXPIRES_IN: '7 days' })).toThrow(
      /JWT_REFRESH_EXPIRES_IN/,
    );
    expect(() => validateEnv({ ...base, JWT_REFRESH_EXPIRES_IN: '1w' })).toThrow(
      /JWT_REFRESH_EXPIRES_IN/,
    );
  });

  it('accepts optional ADMIN_EMAIL / ADMIN_PASSWORD and validates the email', () => {
    const env = validateEnv({
      ...base,
      ADMIN_EMAIL: 'admin@example.com',
      ADMIN_PASSWORD: 'Password1',
    });
    expect(env.ADMIN_EMAIL).toBe('admin@example.com');
    expect(() => validateEnv({ ...base, ADMIN_EMAIL: 'not-an-email' })).toThrow(/ADMIN_EMAIL/);
  });

  it('parses a valid AUTH_THROTTLE_LIMIT and rejects 0 or non-numeric values', () => {
    expect(validateEnv({ ...base, AUTH_THROTTLE_LIMIT: '100' }).AUTH_THROTTLE_LIMIT).toBe(100);
    expect(() => validateEnv({ ...base, AUTH_THROTTLE_LIMIT: 0 })).toThrow(/AUTH_THROTTLE_LIMIT/);
    expect(() => validateEnv({ ...base, AUTH_THROTTLE_LIMIT: 'abc' })).toThrow(
      /AUTH_THROTTLE_LIMIT/,
    );
  });

  it('accepts only the documented NODE_ENV values', () => {
    expect(validateEnv({ ...base, NODE_ENV: 'development' }).NODE_ENV).toBe('development');
    expect(validateEnv({ ...base, NODE_ENV: 'test' }).NODE_ENV).toBe('test');
    expect(() => validateEnv({ ...base, NODE_ENV: 'staging' })).toThrow(/NODE_ENV/);
  });

  it('accepts a coherent production configuration', () => {
    const env = validateEnv(prodBase);

    expect(env.NODE_ENV).toBe('production');
    expect(env.FRONTEND_URL).toBe('https://shop.example.com');
    expect(env.COOKIE_SECURE).toBe(true);
    expect(env.COOKIE_SAMESITE).toBe('lax');
  });

  it('rejects a short JWT_SECRET only in production', () => {
    expect(() => validateEnv({ ...prodBase, JWT_SECRET: 'short' })).toThrow(/JWT_SECRET/);
    expect(validateEnv({ ...base, JWT_SECRET: 'short' }).JWT_SECRET).toBe('short');
  });

  it('normalizes a trailing slash in FRONTEND_URL', () => {
    expect(validateEnv({ ...base, FRONTEND_URL: 'http://localhost:5173/' }).FRONTEND_URL).toBe(
      'http://localhost:5173',
    );
  });

  it('rejects localhost FRONTEND_URL in production', () => {
    expect(() =>
      validateEnv({ ...prodBase, FRONTEND_URL: 'http://localhost:5173' }),
    ).toThrow(/FRONTEND_URL/);
    expect(() =>
      validateEnv({ ...prodBase, FRONTEND_URL: 'http://127.0.0.1:5173' }),
    ).toThrow(/FRONTEND_URL/);
  });

  it('requires secure and explicit SameSite cookies in production', () => {
    expect(() => validateEnv({ ...prodBase, COOKIE_SECURE: 'false' })).toThrow(
      /COOKIE_SECURE/,
    );

    const { COOKIE_SAMESITE: _omitted, ...sinSameSite } = prodBase;
    expect(() => validateEnv(sinSameSite)).toThrow(/COOKIE_SAMESITE/);
  });

  it('rejects invalid numeric and boolean variables', () => {
    expect(() => validateEnv({ ...base, PORT: 'abc' })).toThrow(/PORT/);
    expect(() => validateEnv({ ...base, PORT: 0 })).toThrow(/PORT/);
    expect(() => validateEnv({ ...base, PORT: 70_000 })).toThrow(/PORT/);
    expect(() => validateEnv({ ...base, TRUST_PROXY: -1 })).toThrow(/TRUST_PROXY/);
    expect(() => validateEnv({ ...base, TRUST_PROXY: 'abc' })).toThrow(/TRUST_PROXY/);
    expect(() => validateEnv({ ...base, COOKIE_SECURE: 'yes' })).toThrow(/COOKIE_SECURE/);
    expect(() => validateEnv({ ...base, AUTH_THROTTLE_LIMIT: '101' })).toThrow(
      /AUTH_THROTTLE_LIMIT/,
    );
    expect(() => validateEnv({ ...base, PRISMA_TX_TIMEOUT_MS: 0 })).toThrow(
      /PRISMA_TX_TIMEOUT_MS/,
    );
  });
});
