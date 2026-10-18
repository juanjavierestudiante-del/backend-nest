import { Writable } from 'node:stream';
import pino from 'pino';
import { PINO_REDACT_PATHS } from './logger.config.js';

describe('PINO_REDACT_PATHS', () => {
  it('keeps secrets out of the log output', () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _encoding: string, callback: () => void): void {
        lines.push(chunk.toString());
        callback();
      },
    });
    const logger = pino({ redact: PINO_REDACT_PATHS }, stream);

    logger.info(
      {
        req: {
          headers: {
            authorization: 'Bearer super-secret',
            cookie: 'access_token=super-secret',
          },
          body: { password: 'super-secret' },
        },
        res: { headers: { 'set-cookie': 'refresh=super-secret' } },
        password: 'super-secret',
      },
      'test',
    );

    const output = lines.join('');
    expect(output).not.toContain('super-secret');
    expect(output).toContain('[Redacted]');
  });
});
