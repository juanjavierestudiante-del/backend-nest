import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

const UNIT_MS: Record<string, number> = {
  s: 1_000,
  m: 60_000,
  h: 3_600_000,
  d: 86_400_000,
};

export const DEFAULT_REFRESH_TTL_MS = 7 * UNIT_MS.d;

/** Reuse within this window is treated as a legitimate double request. */
export const REUSE_GRACE_MS = 10_000;

/** Parses a duration like "7d", "15m", "12h" or "30s" into milliseconds. */
export function durationToMs(value: string | undefined, fallbackMs: number): number {
  if (!value) return fallbackMs;
  const match = /^(\d+)([smhd])$/.exec(value.trim());
  if (!match) return fallbackMs;
  return Number(match[1]) * UNIT_MS[match[2]];
}

export function generateRefreshSecret(): string {
  return randomBytes(32).toString('base64url');
}

export function hashRefreshSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

/** Constant-time comparison of a raw secret against its stored SHA-256 hex. */
export function refreshSecretMatches(secret: string, tokenHash: string): boolean {
  const candidate = Buffer.from(hashRefreshSecret(secret), 'hex');
  const expected = Buffer.from(tokenHash, 'hex');
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}

export function formatRefreshToken(id: number, secret: string): string {
  return `${id}.${secret}`;
}

export function parseRefreshToken(value: string | undefined): { id: number; secret: string } | null {
  if (!value) return null;
  const separator = value.indexOf('.');
  if (separator <= 0) return null;
  const id = Number(value.slice(0, separator));
  const secret = value.slice(separator + 1);
  if (!Number.isInteger(id) || id <= 0 || secret.length === 0) return null;
  return { id, secret };
}
