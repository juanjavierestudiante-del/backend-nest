/**
 * Throttling for the credential endpoints. The window is fixed at 15 minutes;
 * the per-client cap is configurable via AUTH_THROTTLE_LIMIT and defaults to 10,
 * which preserves the previous hard-coded behaviour.
 */
export const AUTH_THROTTLE_TTL_MS = 900_000;
export const AUTH_THROTTLE_LIMIT_POR_DEFECTO = 10;

/**
 * Resolved per request by the ThrottlerGuard, so ConfigModule has already
 * loaded .env into process.env. Invalid values are rejected at boot by
 * env.validation.ts.
 */
export function authThrottleLimit(): number {
  return Number(process.env.AUTH_THROTTLE_LIMIT ?? AUTH_THROTTLE_LIMIT_POR_DEFECTO);
}
