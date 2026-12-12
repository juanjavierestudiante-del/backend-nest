import { ConfigService } from '@nestjs/config';
import type { CookieOptions, Response } from 'express';
import { DEFAULT_REFRESH_TTL_MS, durationToMs } from './refresh-token.util.js';

export const REFRESH_COOKIE_NAME = 'refresh_token';
export const REFRESH_COOKIE_PATH = '/auth';

export interface RefreshCookieSettings {
  maxAgeMs: number;
  secure: boolean;
  sameSite: 'lax' | 'strict' | 'none';
  path: string;
}

/**
 * Single source of truth for the refresh cookie sandbox: emission and
 * clearing must always agree on every attribute.
 */
export function readRefreshCookieSettings(config: ConfigService): RefreshCookieSettings {
  const secureValue = config.get<boolean | string>('COOKIE_SECURE', false);
  const secure = secureValue === true || secureValue === 'true';
  const sameSite = (config.get<string>('COOKIE_SAMESITE', 'lax') ?? 'lax') as 'lax' | 'strict' | 'none';
  const maxAgeMs = durationToMs(config.get<string>('JWT_REFRESH_EXPIRES_IN'), DEFAULT_REFRESH_TTL_MS);
  const path = (config.get<string>('COOKIE_PATH', REFRESH_COOKIE_PATH) ?? '').trim() || REFRESH_COOKIE_PATH;
  return { maxAgeMs, secure, sameSite, path };
}

function baseOptions(settings: RefreshCookieSettings): CookieOptions {
  return {
    httpOnly: true,
    secure: settings.secure,
    sameSite: settings.sameSite,
    path: settings.path,
  };
}

export function setRefreshCookie(res: Response, value: string, settings: RefreshCookieSettings): void {
  res.cookie(REFRESH_COOKIE_NAME, value, { ...baseOptions(settings), maxAge: settings.maxAgeMs });
}

export function clearRefreshCookie(res: Response, settings: RefreshCookieSettings): void {
  res.clearCookie(REFRESH_COOKIE_NAME, baseOptions(settings));
}
