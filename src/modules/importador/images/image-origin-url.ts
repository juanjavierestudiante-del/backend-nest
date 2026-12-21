import { isIP } from 'node:net';

export const MAX_PREVIEW_IMAGE_URL_LENGTH = 2_048;
const HOST_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function hasUnsafeCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f || character === '\\') return true;
  }
  return false;
}

/**
 * Validación exclusivamente sintáctica de una URL de previsualización.
 * No resuelve DNS, no consulta HTTP y no aplica la política SSRF de destino;
 * esa responsabilidad permanece en image-preview.ssrf-policy.ts.
 */
export function validatePreviewImageUrlSyntax(value: unknown): {
  ok: boolean;
  reason: string | null;
} {
  if (value === null) return { ok: true, reason: null };
  if (typeof value !== 'string') {
    return { ok: false, reason: 'debe ser texto o null.' };
  }
  if (value.length === 0 || value.length > MAX_PREVIEW_IMAGE_URL_LENGTH) {
    return { ok: false, reason: 'tiene una longitud inválida.' };
  }
  if (hasUnsafeCharacters(value)) {
    return {
      ok: false,
      reason: 'contiene caracteres de control, espacios o barras invertidas.',
    };
  }
  if (!/^https:\/\//i.test(value)) {
    return { ok: false, reason: 'debe ser una URL absoluta HTTPS.' };
  }
  const afterScheme = value.slice('https://'.length);
  if (afterScheme.length === 0 || /^[/?#]/.test(afterScheme)) {
    return { ok: false, reason: 'está malformada.' };
  }
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return { ok: false, reason: 'está malformada.' };
  }
  if (parsed.protocol !== 'https:') {
    return { ok: false, reason: 'debe usar el esquema HTTPS.' };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, reason: 'no puede contener credenciales embebidas.' };
  }
  const rawHostname = parsed.hostname.toLowerCase();
  if (!rawHostname) {
    return { ok: false, reason: 'debe tener un host válido.' };
  }
  let host = rawHostname;
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  if (
    host.length === 0 ||
    host.length > 253 ||
    host.endsWith('.') ||
    host.includes('%')
  ) {
    return { ok: false, reason: 'debe tener un host sintácticamente válido.' };
  }
  if (isIP(host) !== 0) {
    return { ok: true, reason: null };
  }
  const labels = host.split('.');
  if (
    labels.some(
      (label) => label.length === 0 || label.length > 63 || !HOST_LABEL_PATTERN.test(label),
    )
  ) {
    return { ok: false, reason: 'debe tener un host sintácticamente válido.' };
  }
  return { ok: true, reason: null };
}
