import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { ProposalType } from '../importador.types.js';
import { normalizeKey } from './proposal.utils.js';

export interface CatalogValueSnapshot {
  id: number;
  value: string;
  active: boolean;
}

export interface CatalogAttributeSnapshot {
  id: number;
  name: string;
  type: ProposalType;
  unit: string | null;
  visualType: string;
  active: boolean;
  values: CatalogValueSnapshot[];
}

export interface CatalogCategorySnapshot {
  id: number;
  name: string;
  slug: string;
  path: string;
  active: boolean;
  leaf: boolean;
}

export interface CatalogSnapshot {
  generatedAt: string;
  attributes: CatalogAttributeSnapshot[];
  categories: CatalogCategorySnapshot[];
}

const CACHE_TTL_MS = 60_000;

@Injectable()
export class CatalogContextService {
  private cache: { at: number; snapshot: CatalogSnapshot } | null = null;

  constructor(private readonly prisma: PrismaService) {}

  async getSnapshot(force = false): Promise<CatalogSnapshot> {
    if (!force && this.cache && Date.now() - this.cache.at < CACHE_TTL_MS) {
      return this.cache.snapshot;
    }

    const [attributes, categories] = await Promise.all([
      this.prisma.atributo.findMany({
        orderBy: { nombre: 'asc' },
        select: {
          idAtributo: true,
          nombre: true,
          tipo: true,
          unidad: true,
          tipoVisualizacion: true,
          estado: true,
          valores: {
            orderBy: { valor: 'asc' },
            select: { idValor: true, valor: true, estado: true },
          },
        },
      }),
      this.prisma.categoria.findMany({
        orderBy: { nombre: 'asc' },
        select: {
          idCategoria: true,
          idCategoriaPadre: true,
          nombre: true,
          slug: true,
          estado: true,
        },
      }),
    ]);

    const children = new Set(
      categories
        .map((category) => category.idCategoriaPadre)
        .filter((id): id is number => id !== null),
    );
    const byId = new Map(categories.map((category) => [category.idCategoria, category]));

    const pathOf = (id: number): string => {
      const parts: string[] = [];
      let current = byId.get(id);
      let guard = 0;
      while (current && guard < 20) {
        parts.unshift(current.nombre);
        current = current.idCategoriaPadre ? byId.get(current.idCategoriaPadre) : undefined;
        guard += 1;
      }
      return parts.join(' > ');
    };

    const snapshot: CatalogSnapshot = {
      generatedAt: new Date().toISOString(),
      attributes: attributes.map((attribute) => ({
        id: attribute.idAtributo,
        name: attribute.nombre,
        type: attribute.tipo as ProposalType,
        unit: attribute.unidad,
        visualType: attribute.tipoVisualizacion,
        active: attribute.estado === 'Activo',
        values: attribute.valores.map((value) => ({
          id: value.idValor,
          value: value.valor,
          active: value.estado === 'Activo',
        })),
      })),
      categories: categories.map((category) => ({
        id: category.idCategoria,
        name: category.nombre,
        slug: category.slug,
        path: pathOf(category.idCategoria),
        active: category.estado === 'Activo',
        leaf: !children.has(category.idCategoria),
      })),
    };

    this.cache = { at: Date.now(), snapshot };
    return snapshot;
  }

  async buildPromptContext(): Promise<string> {
    const snapshot = await this.getSnapshot();
    return buildCatalogPrompt(snapshot);
  }

  findAttribute(
    snapshot: CatalogSnapshot,
    name: string,
  ): CatalogAttributeSnapshot | null {
    const key = normalizeKey(name);
    return snapshot.attributes.find((attribute) => normalizeKey(attribute.name) === key) ?? null;
  }

  findValue(
    attribute: CatalogAttributeSnapshot | null,
    value: string | number | boolean,
  ): CatalogValueSnapshot | null {
    if (!attribute) return null;
    const key = normalizeKey(String(value));
    return attribute.values.find((item) => normalizeKey(item.value) === key) ?? null;
  }

  findLeafCategory(
    snapshot: CatalogSnapshot,
    name: string | null,
    slug: string | null,
  ): CatalogCategorySnapshot | null {
    const nameKey = name ? normalizeKey(name) : null;
    const slugKey = slug ? normalizeKey(slug) : null;
    return (
      snapshot.categories.find(
        (category) =>
          category.leaf &&
          category.active &&
          ((slugKey && normalizeKey(category.slug) === slugKey) ||
            (nameKey && normalizeKey(category.name) === nameKey)),
      ) ?? null
    );
  }
}

export function buildCatalogPrompt(snapshot: CatalogSnapshot): string {
  const attributeLines = snapshot.attributes
    .filter((attribute) => attribute.active)
    .map((attribute) => {
      const values = attribute.values
        .filter((value) => value.active)
        .slice(0, 60)
        .map((value) => value.value)
        .join(', ');
      const unit = attribute.unit ? `, unidad=${attribute.unit}` : '';
      return `- ${attribute.name} (id=${attribute.id}, tipo=${attribute.type}${unit}); valores: ${values || '(sin valores)'}`;
    })
    .join('\n');

  const categoryLines = snapshot.categories
    .filter((category) => category.active && category.leaf)
    .map((category) => `- ${category.path} (slug=${category.slug}, id=${category.id})`)
    .join('\n');

  return [
    'CATÁLOGO REAL DE TRINITY PARTY (solo lectura; no lo modifiques):',
    'Atributos activos:',
    attributeLines || '- (ninguno)',
    'Categorías hoja activas:',
    categoryLines || '- (ninguna)',
    '',
    'Reglas de compatibilidad:',
    '- Material y Tamaño son TEXTO y Marketplace los consume como valores de texto.',
    '- Color es el eje de variantes habitual, pero el producto admite un solo atributo principal.',
    '- No crees atributos ni valores: propón los nuevos como pendientes de confirmación.',
  ].join('\n');
}
