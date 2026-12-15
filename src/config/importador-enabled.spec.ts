import { isImportadorEnabled } from './importador-enabled.js';

describe('isImportadorEnabled', () => {
  const original = process.env.IMPORTADOR_ENABLED;

  afterEach(() => {
    if (original === undefined) delete process.env.IMPORTADOR_ENABLED;
    else process.env.IMPORTADOR_ENABLED = original;
  });

  it('only accepts the exact literal true', () => {
    process.env.IMPORTADOR_ENABLED = 'true';
    expect(isImportadorEnabled()).toBe(true);

    for (const value of ['false', 'TRUE', '1', '0', 'yes', 'maybe', '']) {
      process.env.IMPORTADOR_ENABLED = value;
      expect(isImportadorEnabled()).toBe(false);
    }
  });

  it('is disabled when the variable is absent', () => {
    delete process.env.IMPORTADOR_ENABLED;
    expect(isImportadorEnabled()).toBe(false);
  });
});
