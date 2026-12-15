import 'dotenv/config';

/**
 * The importer is enabled only by the exact literal "true". It must not depend
 * on NODE_ENV or on being in development; Render never configures it.
 */
export function isImportadorEnabled(): boolean {
  return process.env.IMPORTADOR_ENABLED === 'true';
}
