import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { precioMinimoCompraPresentacion } from '../../common/utils/presentacion-comercial.util.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ListarProductosPublicosDto } from './dto/listar-productos-publicos.dto.js';
import {
  CategoriaPublicaDto,
  ImagenProductoPublicaDto,
  ImagenVariantePublicaDto,
  ListaPrecioPublicaDto,
  PresentacionPublicaDto,
  ProductoPublicoDetalleDto,
  ProductoPublicoListadoDto,
  ProductosPublicosPaginadosDto,
  VariantePublicaDto,
} from './dto/producto-publico.dto.js';

type ImagenJson = {
  idImagen: number;
  url: string;
  principal: boolean;
  orden: number;
};

type FilaListado = {
  id_producto: number;
  nombre: string;
  slug: string;
  descripcion_corta: string | null;
  destacado: boolean;
  rating: Prisma.Decimal | string | null;
  id_categoria: number;
  categoria_nombre: string;
  categoria_slug: string;
  imagenes: ImagenJson[] | string | null;
  total: bigint | number | string;
};

type FilaDetalle = Omit<FilaListado, 'total'> & {
  descripcion: string | null;
  id_lista_principal: number | null;
};

type FilaPresentacionPrecio = {
  id_producto: number;
  id_presentacion: number;
  nombre: string;
  unidades_referencia: number;
  salto: number;
  minimo: number;
  principal: boolean;
  orden: number;
  precio_comercial: Prisma.Decimal | string | null;
  precio_unitario: Prisma.Decimal | string | null;
};

type FilaVariante = {
  id_variante: number;
  sku: string;
  id_lista_precio: number;
  id_valor: number | null;
  valor: string | null;
  visual_value: string | null;
  stock_actual: number | null;
};

type FilaImagenVariante = {
  id_variante: number;
  id_imagen: number;
  url: string;
  principal: boolean;
  orden_imagen: number;
};

type FilaListaPrecio = {
  id_lista_precio: number;
  lista_nombre: string;
  lista_orden: number;
  id_presentacion: number;
  presentacion_nombre: string;
  unidades_referencia: number;
  salto: number;
  minimo: number;
  principal: boolean;
  presentacion_orden: number;
  precio_comercial: Prisma.Decimal | string | null;
  precio_unitario: Prisma.Decimal | string | null;
};

/** Variant row with its active images nested by the detail JSON aggregate. */
type FilaVarianteDetalle = FilaVariante & { imagenes: unknown };

type FilaDetalleCompleto = FilaDetalle & {
  variantes: unknown;
  listas: unknown;
};

function normalizarArreglo<T>(valor: unknown): T[] {
  let filas = valor;
  if (typeof filas === 'string') {
    try {
      filas = JSON.parse(filas);
    } catch {
      return [];
    }
  }
  return Array.isArray(filas) ? (filas as T[]) : [];
}

type GrupoPresentaciones = {
  presentaciones: PresentacionPublicaDto[];
  precioMin: Prisma.Decimal | null;
  precioComercialMin: Prisma.Decimal | null;
};

function normalizarImagenes(valor: unknown): ImagenProductoPublicaDto[] {
  let filas = valor;
  if (typeof filas === 'string') {
    try {
      filas = JSON.parse(filas);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(filas)) return [];

  return filas.map((fila) => {
    const imagen = fila as Partial<ImagenJson>;
    return {
      idImagen: Number(imagen.idImagen),
      url: String(imagen.url),
      principal: Boolean(imagen.principal),
      orden: Number(imagen.orden ?? 0),
    };
  });
}

function precioAString(valor: Prisma.Decimal | string | null): string | null {
  return valor === null ? null : new Prisma.Decimal(valor).toString();
}

function categoriaDe(fila: FilaListado | FilaDetalle): CategoriaPublicaDto {
  return {
    idCategoria: fila.id_categoria,
    nombre: fila.categoria_nombre,
    slug: fila.categoria_slug,
  };
}

/**
 * Groups the flat presentation × principal-price rows by product. Keeps the
 * cheapest unit reference (`precioUnitarioDesde`) and the cheapest minimum
 * purchase amount (`precioComercialDesde`) across active presentations.
 */
function agruparPresentaciones(filas: FilaPresentacionPrecio[]): Map<number, GrupoPresentaciones> {
  const mapa = new Map<number, GrupoPresentaciones>();

  for (const fila of filas) {
    let grupo = mapa.get(fila.id_producto);
    if (!grupo) {
      grupo = { presentaciones: [], precioMin: null, precioComercialMin: null };
      mapa.set(fila.id_producto, grupo);
    }

    const presentacion = {
      idPresentacion: fila.id_presentacion,
      nombre: fila.nombre,
      unidadesReferencia: fila.unidades_referencia,
      salto: fila.salto,
      minimo: fila.minimo,
      principal: fila.principal,
      orden: fila.orden,
    };
    grupo.presentaciones.push(presentacion);

    if (fila.precio_unitario !== null) {
      const precio = new Prisma.Decimal(fila.precio_unitario);
      if (grupo.precioMin === null || precio.lt(grupo.precioMin)) grupo.precioMin = precio;
    }

    if (fila.precio_comercial !== null) {
      const precio = precioMinimoCompraPresentacion(fila.precio_comercial, presentacion);
      if (grupo.precioComercialMin === null || precio.lt(grupo.precioComercialMin)) {
        grupo.precioComercialMin = precio;
      }
    }
  }

  return mapa;
}

/** The detail query already returns every active presentation once per list. */
function presentacionesDesdeListas(filas: FilaListaPrecio[]): PresentacionPublicaDto[] {
  const mapa = new Map<number, PresentacionPublicaDto>();

  for (const fila of filas) {
    if (mapa.has(fila.id_presentacion)) continue;
    mapa.set(fila.id_presentacion, {
      idPresentacion: fila.id_presentacion,
      nombre: fila.presentacion_nombre,
      unidadesReferencia: fila.unidades_referencia,
      salto: fila.salto,
      minimo: fila.minimo,
      principal: fila.principal,
      orden: fila.presentacion_orden,
    });
  }

  return [...mapa.values()];
}

/**
 * Read-only public catalog.
 *
 * Query budget: 2 statements for a non-empty product page (page + prices), 3
 * when the page is empty (the window count has no row to read the total from,
 * so one fallback COUNT runs) and 1 for a product detail: variants, their
 * images and the list × presentation × price grid travel as JSON aggregates in
 * the same statement.
 */
@Injectable()
export class CatalogoService {
  constructor(private readonly prisma: PrismaService) {}

  async listar(filtros: ListarProductosPublicosDto): Promise<ProductosPublicosPaginadosDto> {
    const categoriaSlug = filtros.categoria?.trim() || null;
    const busqueda = filtros.busqueda?.trim() || null;
    const desplazamiento = (filtros.page - 1) * filtros.limit;

    const filas = await this.prisma.$queryRaw<FilaListado[]>(
      this.sqlListado(categoriaSlug, busqueda, filtros.limit, desplazamiento),
    );

    const total =
      filas.length > 0 ? Number(filas[0].total) : await this.contarListado(categoriaSlug, busqueda);

    const ids = filas.map((fila) => fila.id_producto);
    const filasPrecios =
      ids.length > 0
        ? await this.prisma.$queryRaw<FilaPresentacionPrecio[]>(this.sqlPresentacionesPrecios(ids))
        : [];
    const grupos = agruparPresentaciones(filasPrecios);

    return {
      data: filas.map((fila) => this.mapearListado(fila, grupos.get(fila.id_producto))),
      meta: { page: filtros.page, limit: filtros.limit, total },
    };
  }

  async obtenerPorSlug(slug: string): Promise<ProductoPublicoDetalleDto> {
    const filas = await this.prisma.$queryRaw<FilaDetalleCompleto[]>(this.sqlDetalle(slug));
    const fila = filas[0];
    if (!fila) throw new NotFoundException('Producto no encontrado.');

    const filasVariantes = normalizarArreglo<FilaVarianteDetalle>(fila.variantes);
    const filasListas = normalizarArreglo<FilaListaPrecio>(fila.listas);

    // Every variant travels with its active images inside the same statement.
    const imagenesPorVariante = new Map<number, ImagenVariantePublicaDto[]>();
    for (const variante of filasVariantes) {
      imagenesPorVariante.set(
        variante.id_variante,
        normalizarArreglo<FilaImagenVariante>(variante.imagenes).map((filaImagen) => ({
          idImagen: filaImagen.id_imagen,
          url: filaImagen.url,
          principal: filaImagen.principal,
          orden: filaImagen.orden_imagen,
        })),
      );
    }

    const listas: ListaPrecioPublicaDto[] = [];
    const porLista = new Map<number, ListaPrecioPublicaDto>();
    let precioDesde: Prisma.Decimal | null = null;
    let precioComercialDesde: Prisma.Decimal | null = null;

    for (const filaLista of filasListas) {
      let lista = porLista.get(filaLista.id_lista_precio);
      if (!lista) {
        lista = {
          idListaPrecio: filaLista.id_lista_precio,
          nombre: filaLista.lista_nombre,
          orden: filaLista.lista_orden,
          esPrincipal: filaLista.id_lista_precio === fila.id_lista_principal,
          precios: [],
        };
        porLista.set(filaLista.id_lista_precio, lista);
        listas.push(lista);
      }

      const precio =
        filaLista.precio_unitario !== null ? new Prisma.Decimal(filaLista.precio_unitario) : null;
      const precioComercial =
        filaLista.precio_comercial !== null && filaLista.precio_comercial !== undefined
          ? new Prisma.Decimal(filaLista.precio_comercial)
          : precio?.mul(filaLista.unidades_referencia) ?? null;
      const disponible = precio !== null;

      lista.precios.push({
        idPresentacion: filaLista.id_presentacion,
        disponible,
        precioComercial: precioComercial?.toString() ?? null,
        precioUnitario: precio?.toString() ?? null,
        precioReferencia: precioComercial?.toString() ?? null,
      });

      if (filaLista.id_lista_precio === fila.id_lista_principal && precio !== null) {
        if (precioDesde === null || precio.lt(precioDesde)) {
          precioDesde = precio;
        }
        if (filaLista.precio_comercial !== null && filaLista.precio_comercial !== undefined) {
          const minimoCompra = precioMinimoCompraPresentacion(filaLista.precio_comercial, {
            unidadesReferencia: filaLista.unidades_referencia,
            salto: filaLista.salto,
            minimo: filaLista.minimo,
          });
          if (precioComercialDesde === null || minimoCompra.lt(precioComercialDesde)) {
            precioComercialDesde = minimoCompra;
          }
        }
      }
    }

    const variantes: VariantePublicaDto[] = filasVariantes.map((variante) => ({
      idVariante: variante.id_variante,
      sku: variante.sku,
      idListaPrecio: variante.id_lista_precio,
      valor:
        variante.id_valor !== null && variante.valor !== null
          ? {
              idValor: variante.id_valor,
              valor: variante.valor,
              visualValue: variante.visual_value,
            }
          : null,
      stockActual: variante.stock_actual ?? 0,
      imagenes: imagenesPorVariante.get(variante.id_variante) ?? [],
    }));

    return {
      idProducto: fila.id_producto,
      nombre: fila.nombre,
      slug: fila.slug,
      descripcionCorta: fila.descripcion_corta,
      descripcion: fila.descripcion,
      destacado: fila.destacado,
      rating: precioAString(fila.rating),
      categoria: categoriaDe(fila),
      precioUnitarioDesde: precioDesde?.toString() ?? null,
      precioComercialDesde: precioComercialDesde?.toString() ?? null,
      presentaciones: presentacionesDesdeListas(filasListas),
      imagenes: normalizarImagenes(fila.imagenes),
      variantes,
      listasPrecio: listas,
    };
  }

  private mapearListado(
    fila: FilaListado,
    grupo: GrupoPresentaciones | undefined,
  ): ProductoPublicoListadoDto {
    return {
      idProducto: fila.id_producto,
      nombre: fila.nombre,
      slug: fila.slug,
      descripcionCorta: fila.descripcion_corta,
      destacado: fila.destacado,
      rating: precioAString(fila.rating),
      categoria: categoriaDe(fila),
      precioUnitarioDesde: grupo?.precioMin?.toString() ?? null,
      precioComercialDesde: grupo?.precioComercialMin?.toString() ?? null,
      presentaciones: grupo?.presentaciones ?? [],
      imagenes: normalizarImagenes(fila.imagenes),
    };
  }

  private async contarListado(
    categoriaSlug: string | null,
    busqueda: string | null,
  ): Promise<number> {
    const filas = await this.prisma.$queryRaw<{ total: number }[]>(
      this.sqlConteoListado(categoriaSlug, busqueda),
    );
    return Number(filas[0]?.total ?? 0);
  }

  /**
   * Recursive filter: a category slug selects itself and every active
   * descendant, so filtering by a parent returns the products of its leaves.
   */
  private sqlCategoriasFiltro(categoriaSlug: string | null): Prisma.Sql {
    return Prisma.sql`
      WITH RECURSIVE categorias_filtro AS (
        SELECT id_categoria
          FROM categoria
         WHERE ${categoriaSlug}::text IS NOT NULL
           AND slug = ${categoriaSlug}
           AND estado = 'Activo'
        UNION ALL
        SELECT hija.id_categoria
          FROM categoria hija
          INNER JOIN categorias_filtro padre ON hija.id_categoria_padre = padre.id_categoria
         WHERE hija.estado = 'Activo'
      )
    `;
  }

  private sqlWhereListado(categoriaSlug: string | null, busqueda: string | null): Prisma.Sql {
    return Prisma.sql`
      WHERE p.estado = 'Activo'
        AND c.estado = 'Activo'
        AND EXISTS (
          SELECT 1
            FROM producto_variante v
           WHERE v.id_producto = p.id_producto
             AND v.estado = 'Activo'
        )
        AND (
          ${categoriaSlug}::text IS NULL
          OR p.id_categoria IN (SELECT id_categoria FROM categorias_filtro)
        )
        AND (
          ${busqueda}::text IS NULL
          OR position(lower(${busqueda}) in lower(p.nombre)) > 0
        )
    `;
  }

  private sqlListado(
    categoriaSlug: string | null,
    busqueda: string | null,
    limite: number,
    desplazamiento: number,
  ): Prisma.Sql {
    return Prisma.sql`
      ${this.sqlCategoriasFiltro(categoriaSlug)}
      SELECT p.id_producto,
             p.nombre,
             p.slug,
             p.descripcion_corta,
             p.destacado,
             p.rating,
             c.id_categoria,
             c.nombre AS categoria_nombre,
             c.slug AS categoria_slug,
             (
               SELECT COALESCE(
                 json_agg(
                   json_build_object(
                     'idImagen', i.id_imagen,
                     'url', i.url,
                     'principal', i.principal,
                     'orden', i.orden_imagen
                   )
                   ORDER BY i.principal DESC, i.orden_imagen ASC, i.id_imagen ASC
                 ),
                 '[]'::json
               )
                 FROM imagen_producto i
                WHERE i.id_producto = p.id_producto
                  AND i.estado = 'Activo'
             ) AS imagenes,
             COUNT(*) OVER() AS total
        FROM producto p
        INNER JOIN categoria c ON c.id_categoria = p.id_categoria
        ${this.sqlWhereListado(categoriaSlug, busqueda)}
       ORDER BY p.destacado DESC, p.nombre ASC, p.id_producto ASC
       LIMIT ${limite} OFFSET ${desplazamiento}
    `;
  }

  private sqlConteoListado(categoriaSlug: string | null, busqueda: string | null): Prisma.Sql {
    return Prisma.sql`
      ${this.sqlCategoriasFiltro(categoriaSlug)}
      SELECT COUNT(*)::int AS total
        FROM producto p
        INNER JOIN categoria c ON c.id_categoria = p.id_categoria
        ${this.sqlWhereListado(categoriaSlug, busqueda)}
    `;
  }

  /**
   * Detail in a single statement: product, category, product images, active
   * variants (with their active images) and the active list × presentation ×
   * price grid. Three separate queries used to fetch the last two blocks.
   */
  private sqlDetalle(slug: string): Prisma.Sql {
    return Prisma.sql`
      SELECT p.id_producto,
             p.nombre,
             p.slug,
             p.descripcion_corta,
             p.descripcion,
             p.destacado,
             p.rating,
             p.id_lista_principal,
             c.id_categoria,
             c.nombre AS categoria_nombre,
             c.slug AS categoria_slug,
             (
               SELECT COALESCE(
                 json_agg(
                   json_build_object(
                     'idImagen', i.id_imagen,
                     'url', i.url,
                     'principal', i.principal,
                     'orden', i.orden_imagen
                   )
                   ORDER BY i.principal DESC, i.orden_imagen ASC, i.id_imagen ASC
                 ),
                 '[]'::json
               )
                 FROM imagen_producto i
                WHERE i.id_producto = p.id_producto
                  AND i.estado = 'Activo'
             ) AS imagenes,
             (
               SELECT COALESCE(
                 json_agg(
                   json_build_object(
                     'id_variante', v.id_variante,
                     'sku', v.sku,
                     'id_lista_precio', v.id_lista_precio,
                     'id_valor', v.id_valor,
                     'valor', va.valor,
                     'visual_value', va.visual_value,
                     'stock_actual', inv.stock_actual,
                     'imagenes', (
                       SELECT COALESCE(
                         json_agg(
                           json_build_object(
                             'id_variante', iv.id_variante,
                             'id_imagen', iv.id_imagen,
                             'url', iv.url,
                             'principal', iv.principal,
                             'orden_imagen', iv.orden_imagen
                           )
                           ORDER BY iv.principal DESC, iv.orden_imagen ASC, iv.id_imagen ASC
                         ),
                         '[]'::json
                       )
                         FROM imagen_variante iv
                        WHERE iv.id_variante = v.id_variante
                          AND iv.estado = 'Activo'
                     )
                   )
                   ORDER BY va.valor ASC NULLS FIRST, v.id_variante ASC
                 ),
                 '[]'::json
               )
                 FROM producto_variante v
                 LEFT JOIN valor_atributo va ON va.id_valor = v.id_valor
                 LEFT JOIN inventario inv ON inv.id_variante = v.id_variante
                WHERE v.id_producto = p.id_producto
                  AND v.estado = 'Activo'
             ) AS variantes,
             (
               SELECT COALESCE(
                 json_agg(
                   json_build_object(
                     'id_lista_precio', lp.id_lista_precio,
                     'lista_nombre', lp.nombre,
                     'lista_orden', lp.orden,
                     'id_presentacion', pres.id_presentacion,
                     'presentacion_nombre', pres.nombre,
                     'unidades_referencia', pres.unidades_referencia,
                     'salto', pres.salto,
                     'minimo', pres.minimo,
                     'principal', pres.principal,
                     'presentacion_orden', pres.orden,
                     'precio_comercial', pp.precio_comercial::text,
                     'precio_unitario', pp.precio_unitario::text
                   )
                   ORDER BY lp.orden ASC, lp.id_lista_precio ASC,
                            pres.orden ASC, pres.principal DESC, pres.id_presentacion ASC
                 ),
                 '[]'::json
               )
                 FROM lista_precio lp
                 CROSS JOIN presentacion pres
                 LEFT JOIN precio_presentacion pp
                        ON pp.id_lista_precio = lp.id_lista_precio
                       AND pp.id_presentacion = pres.id_presentacion
                       AND pp.estado = 'Activo'
                WHERE lp.id_producto = p.id_producto
                  AND lp.estado = 'Activo'
                  AND pres.id_producto = p.id_producto
                  AND pres.estado = 'Activo'
             ) AS listas
        FROM producto p
        INNER JOIN categoria c ON c.id_categoria = p.id_categoria
       WHERE p.slug = ${slug}
         AND p.estado = 'Activo'
         AND c.estado = 'Activo'
         AND EXISTS (
           SELECT 1
             FROM producto_variante v
            WHERE v.id_producto = p.id_producto
              AND v.estado = 'Activo'
         )
       LIMIT 1
    `;
  }

  private sqlPresentacionesPrecios(ids: number[]): Prisma.Sql {
    return Prisma.sql`
      SELECT pres.id_producto,
             pres.id_presentacion,
             pres.nombre,
             pres.unidades_referencia,
             pres.salto,
             pres.minimo,
             pres.principal,
             pres.orden,
             pp.precio_comercial,
             pp.precio_unitario
        FROM presentacion pres
        INNER JOIN producto prod ON prod.id_producto = pres.id_producto
        LEFT JOIN precio_presentacion pp
               ON pp.id_presentacion = pres.id_presentacion
              AND pp.id_lista_precio = prod.id_lista_principal
              AND pp.estado = 'Activo'
       WHERE pres.id_producto IN (${Prisma.join(ids)})
         AND pres.estado = 'Activo'
       ORDER BY pres.id_producto ASC, pres.orden ASC,
                pres.principal DESC, pres.id_presentacion ASC
    `;
  }
}
