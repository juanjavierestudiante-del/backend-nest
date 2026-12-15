import type {
  ProposalConfidence,
  ProposalMergeStatus,
  ProposalSource,
  ProposalStatus,
  ProposalType,
  ProposalValue,
} from '../importador.types.js';

export const PROPOSAL_SCHEMA_VERSION = '1.0';
export const MAX_PROPOSAL_ATTRIBUTES = 50;
export const MAX_PROPOSAL_VARIANTS = 50;
export const MAX_PROPOSAL_DIFFERENTIATORS = 20;
export const MAX_PROPOSAL_PRESENTATIONS = 20;
export const MAX_PROPOSAL_UNKNOWNS = 30;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeKey(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function isProposalStatus(value: unknown): value is ProposalStatus {
  return (
    value === 'proposed' ||
    value === 'accepted' ||
    value === 'rejected' ||
    value === 'edited' ||
    value === 'needs_confirmation'
  );
}

export function isProposalConfidence(value: unknown): value is ProposalConfidence {
  return value === 'high' || value === 'medium' || value === 'low' || value === 'unknown';
}

export function isProposalSource(value: unknown): value is ProposalSource {
  return (
    value === 'user_input' ||
    value === 'image_analysis' ||
    value === 'catalog' ||
    value === 'agent_inference'
  );
}

export function isProposalType(value: unknown): value is ProposalType {
  return value === 'TEXTO' || value === 'NUMERO' || value === 'BOOLEANO' || value === 'unknown';
}

export function isMergeStatus(value: unknown): value is ProposalMergeStatus {
  return (
    value === 'new' || value === 'updated' || value === 'conflict' || value === 'unchanged'
  );
}

export function isProposalValue(value: unknown): value is ProposalValue {
  return (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  );
}

export function valueKey(value: ProposalValue, type: ProposalType): string {
  if (value === null || value === '') return '∅';
  if (type === 'NUMERO') {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? String(parsed) : normalizeKey(String(value));
  }
  if (type === 'BOOLEANO') {
    return String(value).toLowerCase() === 'true' ? 'true' : 'false';
  }
  return normalizeKey(String(value));
}

export function attributeValueFingerprint(name: string, value: ProposalValue, type: ProposalType): string {
  return `${normalizeKey(name)}|${valueKey(value, type)}`;
}

export function isNonEmptyProposalValue(value: ProposalValue): boolean {
  if (value === null) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  return true;
}

export function formatProposalValue(value: ProposalValue, type: ProposalType): string {
  if (value === null || value === '') return 'Sin confirmar';
  if (type === 'BOOLEANO') return value === true || value === 'true' ? 'Sí' : 'No';
  return String(value);
}

const UNKNOWN_STOPWORDS = new Set([
  'cual',
  'cuales',
  'cuál',
  'cuáles',
  'que',
  'qué',
  'es',
  'el',
  'la',
  'los',
  'las',
  'de',
  'del',
  'se',
  'vende',
  'venden',
  'comercializa',
  'comercializan',
  'como',
  'un',
  'una',
  'unos',
  'unas',
  'por',
  'para',
  'en',
  'y',
  'o',
  'al',
  'su',
  'sus',
  'real',
  'realmente',
  'confirmado',
  'confirmada',
  'confirmar',
  'exacto',
  'exacta',
  'producto',
  'globo',
  'globos',
  'esta',
  'está',
  'fabricado',
  'fabricada',
]);

const COLOR_WORDS = [
  'amarillo',
  'azul',
  'blanco',
  'celeste',
  'dorado',
  'fucsia',
  'guindo',
  'lila',
  'morado',
  'multicolor',
  'naranja',
  'negro',
  'plateado',
  'rojo',
  'rosa',
  'transparente',
  'turquesa',
  'verde',
];

/**
 * Conservative semantic key for unknowns. It only merges when the normalized
 * topic is demonstrably equivalent; different contexts stay separate.
 */
export function semanticUnknownKey(field: string): string {
  const text = normalizeKey(field)
    .replace(/[¿?¡!.,;:()[\]{}"']/g, ' ')
    .replace(/\+/g, ' + ')
    .replace(/\s+/g, ' ')
    .trim();
  const tokens = text.split(' ').filter(Boolean);
  const tokenSet = new Set(tokens);
  const colors = [...new Set(COLOR_WORDS.filter((color) => tokenSet.has(color)))].sort();

  const hasSurtido =
    text.includes('surtido') ||
    text.includes('surtidos') ||
    (colors.length >= 2 && (text.includes(' + ') || tokenSet.has('y')));
  if (hasSurtido) {
    return colors.length > 0 ? `surtido:${colors.join('+')}` : 'surtido';
  }

  if (tokenSet.has('colores') && text.includes('comercializ')) {
    return 'colores_comercializables';
  }

  if (tokenSet.has('material') || tokenSet.has('composicion')) {
    if (
      tokenSet.has('empaque') ||
      tokenSet.has('paquete') ||
      tokenSet.has('presentacion')
    ) {
      return 'material_empaque';
    }
    return 'material';
  }

  if (
    tokenSet.has('tamano') ||
    tokenSet.has('diametro') ||
    tokenSet.has('medida') ||
    tokenSet.has('medidas')
  ) {
    if (
      tokenSet.has('empaque') ||
      tokenSet.has('paquete') ||
      tokenSet.has('presentacion') ||
      tokenSet.has('unidades')
    ) {
      return 'dimension_empaque';
    }
    return 'dimension_producto';
  }

  if (
    (tokenSet.has('cuantos') ||
      tokenSet.has('cuantas') ||
      tokenSet.has('unidades') ||
      tokenSet.has('contenido')) &&
    (tokenSet.has('paquete') ||
      tokenSet.has('empaque') ||
      tokenSet.has('presentacion') ||
      tokenSet.has('caja') ||
      tokenSet.has('bolsa'))
  ) {
    return 'contenido_paquete';
  }

  if (
    (tokenSet.has('existencia') || tokenSet.has('existe')) &&
    tokenSet.has('variante') &&
    colors.length === 1
  ) {
    return `existencia_variante:${colors[0]}`;
  }

  for (const special of ['precio', 'stock', 'sku', 'marca', 'certificaciones']) {
    if (tokenSet.has(special)) return special;
  }

  const significant = tokens
    .filter((token) => token.length > 2 && !UNKNOWN_STOPWORDS.has(token))
    .sort();
  return significant.length > 0 ? significant.join('_') : normalizeKey(field) || 'unknown';
}

export function unknownFieldsEquivalent(a: string, b: string): boolean {
  return semanticUnknownKey(a) === semanticUnknownKey(b);
}

export interface ParsedValue {
  value: ProposalValue;
  warning: string | null;
}

export function parseValueForType(value: ProposalValue, type: ProposalType): ParsedValue | { error: string } {
  if (value === null) return { value: null, warning: null };
  if (type === 'unknown') return { value, warning: null };

  if (type === 'TEXTO') {
    if (typeof value === 'string') return { value: value.trim(), warning: null };
    return { value: String(value), warning: 'El valor se convirtió a texto.' };
  }

  if (type === 'NUMERO') {
    const parsed = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
    if (!Number.isFinite(parsed)) return { error: 'El valor debe ser numérico.' };
    return { value: parsed, warning: typeof value === 'number' ? null : 'El valor se convirtió a número.' };
  }

  if (value === true || value === false) return { value, warning: null };
  const normalized = normalizeKey(String(value));
  if (['true', 'si', 'sí', '1'].includes(normalized)) return { value: true, warning: null };
  if (['false', 'no', '0'].includes(normalized)) return { value: false, warning: null };
  return { error: 'El valor debe ser booleano.' };
}
