import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { CaptchaService } from './captcha.service.js';

function config(values: Record<string, unknown>): ConfigService {
  return {
    get: (key: string, fallback?: unknown) => values[key] ?? fallback,
  } as unknown as ConfigService;
}

describe('CaptchaService', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('is a no-op when CAPTCHA_ENABLED is false', async () => {
    const service = new CaptchaService(config({ NODE_ENV: 'development' }));

    await expect(service.verificar(undefined)).resolves.toBeUndefined();
  });

  it('requires a token when enabled', async () => {
    const service = new CaptchaService(
      config({ CAPTCHA_ENABLED: true, TURNSTILE_SECRET_KEY: 'secret' }),
    );

    await expect(service.verificar(undefined)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('accepts a valid Turnstile response', async () => {
    const fetchMock = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: true }),
    } as unknown as Response);
    const service = new CaptchaService(
      config({ CAPTCHA_ENABLED: true, TURNSTILE_SECRET_KEY: 'secret' }),
    );

    await expect(service.verificar('valid-token', '127.0.0.1')).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledWith(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      expect.objectContaining({ method: 'POST' }),
    );
  });

  it('rejects a token Turnstile marks as invalid', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ success: false, 'error-codes': ['invalid-input-response'] }),
    } as unknown as Response);
    const service = new CaptchaService(
      config({ CAPTCHA_ENABLED: true, TURNSTILE_SECRET_KEY: 'secret' }),
    );

    await expect(service.verificar('bad-token')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('fails closed when Turnstile cannot be reached', async () => {
    jest.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('network down'));
    const service = new CaptchaService(
      config({ CAPTCHA_ENABLED: true, TURNSTILE_SECRET_KEY: 'secret' }),
    );

    await expect(service.verificar('token')).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
