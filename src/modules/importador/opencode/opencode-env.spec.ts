import { buildOpenCodeEnv } from './opencode-env.js';

describe('buildOpenCodeEnv', () => {
  it('keeps execution variables and excludes backend secrets', () => {
    const env = buildOpenCodeEnv({
      PATH: '/usr/local/bin:/usr/bin',
      HOME: '/home/javier',
      XDG_CONFIG_HOME: '/home/javier/.config',
      DATABASE_URL: 'secret-test',
      DIRECT_URL: 'secret-test',
      JWT_SECRET: 'secret-test',
      JWT_REFRESH_SECRET: 'secret-test',
      CLOUDINARY_API_SECRET: 'secret-test',
      OPENCODE_PASSWORD: 'secret-test',
      OPENCODE_BASE_URL: 'http://127.0.0.1:4097',
      IMPORTADOR_ENABLED: 'true',
    } as NodeJS.ProcessEnv);

    expect(env.PATH).toBe('/usr/local/bin:/usr/bin');
    expect(env.HOME).toBe('/home/javier');
    expect(env.XDG_CONFIG_HOME).toBe('/home/javier/.config');
    for (const secret of [
      'DATABASE_URL',
      'DIRECT_URL',
      'JWT_SECRET',
      'JWT_REFRESH_SECRET',
      'CLOUDINARY_API_SECRET',
      'OPENCODE_PASSWORD',
      'OPENCODE_BASE_URL',
      'IMPORTADOR_ENABLED',
    ]) {
      expect(env[secret]).toBeUndefined();
    }
  });
});
