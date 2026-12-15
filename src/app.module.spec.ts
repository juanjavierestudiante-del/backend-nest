import { AppModule, getImportadorModules } from './app.module.js';
import { ImportadorModule } from './modules/importador/importador.module.js';

describe('AppModule importer isolation', () => {
  it('returns no modules when the importer is disabled', () => {
    expect(getImportadorModules(false)).toEqual([]);
  });

  it('returns the importer module when explicitly enabled', () => {
    expect(getImportadorModules(true)).toEqual([ImportadorModule]);
  });

  it('keeps the base app module importable', () => {
    expect(AppModule).toBeDefined();
  });
});
