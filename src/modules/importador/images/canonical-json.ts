import { createHash } from 'node:crypto';

/**
 * Deterministic JSON serialization independent of object key insertion order
 * and locale. Arrays keep their order because it may be semantically relevant.
 *
 * Normalization rules:
 * - object properties with `undefined` value are omitted;
 * - `undefined` values inside arrays or at the root serialize as `null`;
 * - non-finite numbers and unsupported types raise TypeError.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === undefined || value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'boolean') {
    return JSON.stringify(value);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new TypeError('No se puede serializar un número no finito.');
    }
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .filter((key) => record[key] !== undefined)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalizeJson(record[key])}`);
    return `{${entries.join(',')}}`;
  }
  throw new TypeError(`Tipo no soportado para serialización canónica: ${typeof value}.`);
}

export function hashCanonicalPayload(domain: string, payload: unknown): string {
  return createHash('sha256')
    .update(`${domain}:${canonicalizeJson(payload)}`)
    .digest('hex');
}
