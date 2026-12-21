import { isIP } from 'node:net';
import { Injectable, Optional, Inject } from '@nestjs/common';
import { MAX_PREVIEW_REDIRECTS } from './image-preview.limits.js';
import {
  ImagePreviewRedirectError,
  ImagePreviewSsrfError,
} from './image-preview.errors.js';

export const IMAGE_PREVIEW_DNS_RESOLVER = 'IMAGE_PREVIEW_DNS_RESOLVER';

export interface PreviewDnsResolver {
  resolve(hostname: string): Promise<string[]>;
}

/**
 * Resolver por defecto deliberadamente deshabilitado en B.3: no existe
 * tráfico real ni resoluciones DNS reales. La política puede probarse
 * inyectando un resolver simulado.
 */
export class DisabledPreviewDnsResolver implements PreviewDnsResolver {
  async resolve(): Promise<string[]> {
    throw new ImagePreviewSsrfError(
      'La resolución DNS remota está deshabilitada en B.3.',
    );
  }
}

export interface ApprovedPreviewDestination {
  url: URL;
  hostname: string;
  port: 443;
  /** Direcciones ya validadas por la política; nunca se exponen por HTTP. */
  addresses: string[];
}

const MAX_URL_LENGTH = 2_048;
const RESERVED_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.home.arpa',
  '.arpa',
  '.invalid',
  '.test',
  '.example',
];
const HOST_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function fail(message: string): never {
  throw new ImagePreviewSsrfError(message);
}

function parseIPv4(address: string): number | null {
  const parts = address.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^(0|[1-9]\d{0,2})$/.test(part)) return null;
    const value = Number(part);
    if (value < 0 || value > 255) return null;
    octets.push(value);
  }
  return (
    ((octets[0] << 24) >>> 0) +
    ((octets[1] << 16) >>> 0) +
    ((octets[2] << 8) >>> 0) +
    octets[3]
  ) >>> 0;
}

function isPublicIPv4(address: string): boolean {
  const value = parseIPv4(address);
  if (value === null) return false;
  const a = (value >>> 24) & 0xff;
  const b = (value >>> 16) & 0xff;
  const c = (value >>> 8) & 0xff;
  if (a === 0) return false; // 0.0.0.0/8
  if (a === 10) return false; // 10/8
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64/10
  if (a === 127) return false; // loopback
  if (a === 169 && b === 254) return false; // link-local
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16/12
  if (a === 192 && b === 0 && c === 0) return false; // 192.0.0/24
  if (a === 192 && b === 0 && c === 2) return false; // TEST-NET-1
  if (a === 192 && b === 88 && c === 99) return false; // 6to4 relay
  if (a === 192 && b === 168) return false; // 192.168/16
  if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
  if (a === 198 && b === 51 && c === 100) return false; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return false; // TEST-NET-3
  if (a >= 224) return false; // multicast + reserved + broadcast
  return true;
}

function parseIPv6(address: string): bigint | null {
  if (address.includes('%') || address.includes('[') || address.includes(']')) {
    return null;
  }
  const doubleColon = address.indexOf('::');
  if (doubleColon !== -1 && address.indexOf('::', doubleColon + 2) !== -1) {
    return null;
  }
  const parseSide = (side: string): number[] | null => {
    if (side === '') return [];
    const tokens = side.split(':');
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token.includes('.')) {
        if (i !== tokens.length - 1) return null;
        const ipv4 = parseIPv4(token);
        if (ipv4 === null) return null;
        groups.push((ipv4 >>> 16) & 0xffff, ipv4 & 0xffff);
        continue;
      }
      if (!/^[0-9a-fA-F]{1,4}$/.test(token)) return null;
      groups.push(parseInt(token, 16));
    }
    return groups;
  };
  const left = doubleColon === -1 ? parseSide(address) : parseSide(address.slice(0, doubleColon));
  const right =
    doubleColon === -1 ? [] : parseSide(address.slice(doubleColon + 2));
  if (!left || !right) return null;
  if (doubleColon === -1) {
    if (left.length !== 8) return null;
  } else {
    if (left.length + right.length >= 8) return null;
  }
  const groups = [...left];
  while (groups.length + right.length < 8) groups.push(0);
  groups.push(...right);
  if (groups.length !== 8) return null;
  let result = 0n;
  for (const group of groups) {
    result = (result << 16n) | BigInt(group);
  }
  return result;
}

function ipv6InPrefix(
  value: bigint,
  prefix: bigint,
  prefixBits: number,
): boolean {
  const shift = BigInt(128 - prefixBits);
  return value >> shift === prefix >> shift;
}

function isPublicIPv6(address: string): boolean {
  const value = parseIPv6(address);
  if (value === null) return false;
  const globalUnicast = 0x20000000000000000000000000000000n;
  const globalMask = 0xe0000000000000000000000000000000n; // 2000::/3
  if ((value & globalMask) !== (globalUnicast & globalMask)) return false;
  const blocked: Array<[string, number]> = [
    ['2001:db8::', 32], // documentation
    ['2001:2::', 48], // benchmarking
    ['2001:10::', 28], // ORCHID
    ['2001:20::', 28], // ORCHIDv2
    ['2001::', 32], // Teredo
    ['2002::', 16], // 6to4
    ['3ffe::', 16], // old 6bone
  ];
  for (const [prefix, bits] of blocked) {
    const parsed = parseIPv6(prefix);
    if (parsed !== null && ipv6InPrefix(value, parsed, bits)) return false;
  }
  return true;
}

export function isPublicIpAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return isPublicIPv4(address);
  if (family === 6) return isPublicIPv6(address);
  return false;
}

function normalizeHostname(hostname: string): string {
  let host = hostname.toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) {
    host = host.slice(1, -1);
  }
  if (host.endsWith('.')) {
    fail('El host de la URL no puede terminar en punto.');
  }
  if (!host) fail('El host de la URL está vacío.');
  if (host.includes('%') || host.includes('\\') || host.includes('\0')) {
    fail('El host de la URL contiene caracteres ambiguos.');
  }
  return host;
}

function assertPublicHostname(host: string): void {
  const family = isIP(host);
  if (family !== 0) {
    if (!isPublicIpAddress(host)) {
      fail('La URL apunta a una dirección IP no pública o no enroutable.');
    }
    return;
  }
  if (host === 'localhost') fail('La URL apunta a localhost.');
  if (RESERVED_SUFFIXES.some((suffix) => host.endsWith(suffix))) {
    fail('La URL apunta a un dominio local, interno o reservado.');
  }
  if (!host.includes('.')) {
    fail('El host de la URL no es un nombre público completamente cualificado.');
  }
  const labels = host.split('.');
  if (
    labels.some(
      (label) =>
        !label ||
        !HOST_LABEL_PATTERN.test(label) ||
        label.length > 63,
    ) ||
    labels[labels.length - 1].length < 2
  ) {
    fail('El nombre de host de la URL es inválido.');
  }
}

function hasUnsafeRawUrlCharacters(value: string): boolean {
  for (const character of value) {
    const code = character.codePointAt(0) ?? 0;
    if (code <= 0x20 || code === 0x7f || character === '\\') {
      return true;
    }
  }
  return false;
}

function parseHttpsUrl(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || rawUrl.length === 0 || rawUrl.length > MAX_URL_LENGTH) {
    fail('La URL de la fuente de previsualización es inválida.');
  }
  if (hasUnsafeRawUrlCharacters(rawUrl)) {
    fail('La URL contiene caracteres de control, espacios o barras invertidas.');
  }
  if (!/^https:\/\//i.test(rawUrl)) {
    fail('Solo se permite el esquema HTTPS.');
  }
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    fail('La URL de la fuente de previsualización está malformada.');
  }
  if (url.protocol !== 'https:') fail('Solo se permite el esquema HTTPS.');
  if (url.username || url.password) {
    fail('La URL no puede contener credenciales embebidas.');
  }
  if (url.port && url.port !== '443') {
    fail('El puerto de la URL no está permitido por la política.');
  }
  if (!url.hostname) fail('El host de la URL está vacío.');
  const host = normalizeHostname(url.hostname);
  assertPublicHostname(host);
  return url;
}

@Injectable()
export class ImagePreviewSsrfPolicy {
  constructor(
    @Optional()
    @Inject(IMAGE_PREVIEW_DNS_RESOLVER)
    private readonly resolver: PreviewDnsResolver = new DisabledPreviewDnsResolver(),
  ) {}

  /**
   * Valida URL, host, puerto y todas las direcciones DNS resueltas.
   * En B.3 no se realiza ninguna conexión real: el transporte está deshabilitado
   * por defecto. La resolución previa no sustituye el control del destino
   * efectivo que deberá aplicar un futuro transporte sin redirecciones automáticas.
   */
  async validateDestination(rawUrl: string): Promise<ApprovedPreviewDestination> {
    const url = parseHttpsUrl(rawUrl);
    const rawHost = url.hostname.toLowerCase();
    const host = normalizeHostname(rawHost);
    const literalFamily = isIP(host);
    let addresses: string[];
    if (literalFamily !== 0) {
      addresses = [host];
    } else {
      try {
        const resolved = await this.resolver.resolve(host);
        if (!Array.isArray(resolved) || resolved.length === 0) {
          fail('La resolución DNS no devolvió direcciones para el host.');
        }
        addresses = [...new Set(resolved)];
      } catch (error) {
        if (error instanceof ImagePreviewSsrfError) throw error;
        fail('No se pudo resolver el host de la fuente de previsualización.');
      }
    }
    if (addresses.length === 0) {
      fail('La resolución DNS no devolvió direcciones para el host.');
    }
    for (const address of addresses) {
      if (!isPublicIpAddress(address)) {
        fail('La URL resuelve a una dirección IP no pública o no enroutable.');
      }
    }
    return {
      url,
      hostname: host,
      port: 443,
      addresses,
    };
  }

  async validateRedirect(
    current: ApprovedPreviewDestination,
    location: string | null | undefined,
    redirectCount: number,
  ): Promise<ApprovedPreviewDestination> {
    if (redirectCount >= MAX_PREVIEW_REDIRECTS) {
      throw new ImagePreviewRedirectError(
        'La fuente de previsualización superó el número máximo de redirecciones.',
      );
    }
    if (typeof location !== 'string' || location.trim().length === 0) {
      throw new ImagePreviewRedirectError(
        'La redirección no incluye una cabecera Location válida.',
      );
    }
    let next: URL;
    try {
      next = new URL(location.trim(), current.url);
    } catch {
      throw new ImagePreviewRedirectError('La redirección contiene una URL inválida.');
    }
    try {
      return await this.validateDestination(next.href);
    } catch (error) {
      if (error instanceof ImagePreviewSsrfError) {
        throw new ImagePreviewRedirectError(
          'La redirección apunta a un destino no permitido por la política SSRF.',
        );
      }
      throw error;
    }
  }

  static parseHttpsUrlForTesting(rawUrl: string): URL {
    return parseHttpsUrl(rawUrl);
  }
}
