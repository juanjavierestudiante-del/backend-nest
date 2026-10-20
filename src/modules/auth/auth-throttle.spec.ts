import {
  authThrottleLimit,
  AUTH_THROTTLE_LIMIT_POR_DEFECTO,
  AUTH_THROTTLE_TTL_MS,
} from './auth-throttle.js';

describe('auth throttle', () => {
  const original = process.env.AUTH_THROTTLE_LIMIT;

  afterEach(() => {
    if (original === undefined) {
      delete process.env.AUTH_THROTTLE_LIMIT;
    } else {
      process.env.AUTH_THROTTLE_LIMIT = original;
    }
  });

  it('defaults to 10 over a 15-minute window when AUTH_THROTTLE_LIMIT is unset', () => {
    delete process.env.AUTH_THROTTLE_LIMIT;

    expect(AUTH_THROTTLE_LIMIT_POR_DEFECTO).toBe(10);
    expect(AUTH_THROTTLE_TTL_MS).toBe(900_000);
    expect(authThrottleLimit()).toBe(10);
  });

  it('uses AUTH_THROTTLE_LIMIT when it is set', () => {
    process.env.AUTH_THROTTLE_LIMIT = '25';

    expect(authThrottleLimit()).toBe(25);
  });
});
