import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { of } from 'rxjs';
import { NoStoreCacheInterceptor } from './no-store-cache.interceptor.js';

describe('NoStoreCacheInterceptor', () => {
  it('sets Cache-Control: no-store and forwards the handler result', async () => {
    const setHeader = jest.fn();
    const context = {
      switchToHttp: () => ({
        getResponse: () => ({ setHeader }),
      }),
    } as unknown as ExecutionContext;
    const next: CallHandler = { handle: () => of('result') };

    const result = await new Promise((resolve, reject) => {
      new NoStoreCacheInterceptor().intercept(context, next).subscribe({
        next: resolve,
        error: reject,
      });
    });

    expect(result).toBe('result');
    expect(setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
  });
});
