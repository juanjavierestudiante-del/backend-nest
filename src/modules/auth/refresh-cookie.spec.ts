import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import {
  clearRefreshCookie,
  readRefreshCookieSettings,
  REFRESH_COOKIE_NAME,
  REFRESH_COOKIE_PATH,
  setRefreshCookie,
} from './refresh-cookie.js';

interface ResponseMock {
  cookie: jest.Mock;
  clearCookie: jest.Mock;
}

function makeResponse(): ResponseMock {
  return { cookie: jest.fn(), clearCookie: jest.fn() };
}

function makeConfig(values: Record<string, unknown>): ConfigService {
  return {
    get: (key: string, fallback?: unknown) => (key in values ? values[key] : fallback),
  } as unknown as ConfigService;
}

describe('refresh cookie', () => {
  it('sets and clears with identical path, httpOnly, secure and sameSite', () => {
    const res = makeResponse();
    const settings = readRefreshCookieSettings(
      makeConfig({ COOKIE_SECURE: 'true', COOKIE_SAMESITE: 'strict', JWT_REFRESH_EXPIRES_IN: '7d' }),
    );

    setRefreshCookie(res as unknown as Response, '42.secret', settings);
    clearRefreshCookie(res as unknown as Response, settings);

    const cookieOptions = res.cookie.mock.calls[0][2] as Record<string, unknown>;
    const clearOptions = res.clearCookie.mock.calls[0][1] as Record<string, unknown>;

    expect(res.cookie).toHaveBeenCalledWith(REFRESH_COOKIE_NAME, '42.secret', cookieOptions);
    expect(res.clearCookie).toHaveBeenCalledWith(REFRESH_COOKIE_NAME, clearOptions);

    for (const attribute of ['httpOnly', 'secure', 'sameSite', 'path'] as const) {
      expect(clearOptions[attribute]).toBe(cookieOptions[attribute]);
    }
    expect(cookieOptions).toMatchObject({
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: REFRESH_COOKIE_PATH,
    });
    // Only emission carries a lifetime; clearing omits it on purpose.
    expect(cookieOptions.maxAge).toBe(7 * 86_400_000);
    expect(clearOptions).not.toHaveProperty('maxAge');
  });

  it('reads secure/sameSite/maxAge/path from the environment', () => {
    const insecure = readRefreshCookieSettings(
      makeConfig({ COOKIE_SECURE: false, COOKIE_SAMESITE: 'lax', JWT_REFRESH_EXPIRES_IN: '12h' }),
    );
    expect(insecure).toEqual({
      secure: false,
      sameSite: 'lax',
      maxAgeMs: 12 * 3_600_000,
      path: REFRESH_COOKIE_PATH,
    });

    const defaults = readRefreshCookieSettings(makeConfig({}));
    expect(defaults.secure).toBe(false);
    expect(defaults.sameSite).toBe('lax');
    expect(defaults.maxAgeMs).toBe(7 * 86_400_000);
    expect(defaults.path).toBe(REFRESH_COOKIE_PATH);

    const emptyPath = readRefreshCookieSettings(makeConfig({ COOKIE_PATH: '  ' }));
    expect(emptyPath.path).toBe(REFRESH_COOKIE_PATH);
  });

  it('uses COOKIE_PATH when provided and clears with the same path', () => {
    const res = makeResponse();
    const settings = readRefreshCookieSettings(
      makeConfig({
        COOKIE_SECURE: 'true',
        COOKIE_SAMESITE: 'lax',
        JWT_REFRESH_EXPIRES_IN: '7d',
        COOKIE_PATH: '/api/auth',
      }),
    );

    setRefreshCookie(res as unknown as Response, '42.secret', settings);
    clearRefreshCookie(res as unknown as Response, settings);

    const cookieOptions = res.cookie.mock.calls[0][2] as Record<string, unknown>;
    const clearOptions = res.clearCookie.mock.calls[0][1] as Record<string, unknown>;

    expect(cookieOptions.path).toBe('/api/auth');
    expect(clearOptions.path).toBe('/api/auth');
    expect(clearOptions.path).toBe(cookieOptions.path);
  });
});
