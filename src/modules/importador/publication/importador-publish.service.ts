import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { RolUsuario } from '@prisma/client';
import type { AuthUser } from '../../../common/decorators/current-user.decorator.js';
import { ProductosService } from '../../productos/productos.service.js';
import type {
  CrearProductoCompletoAtributo,
  CrearProductoCompletoAtributoPrincipalNuevo,
  CrearProductoCompletoCategoriaNueva,
  CrearProductoCompletoDto,
  CrearProductoCompletoPresentacion,
  CrearProductoCompletoVariante,
} from '../../productos/productos.service.js';
import { generarSlug } from '../../../common/utils/slug.util.js';
import type { ProductoAdminDto } from '../../productos/dto/producto.dto.js';
import { FichaApprovalService } from '../approval/ficha-approval.service.js';
import { ImportadorDraftStore } from '../drafts/importador-draft.store.js';
import type {
  ImportadorDraft,
  ImportadorDraftView,
  ProposalValue,
  StructuredProposal,
} from '../importador.types.js';
import {
  DECIMAL_PRECIO_PUBLICACION,
  type PublicarProductoDto,
} from '../dto/publicar-producto.dto.js';
import {
  CatalogContextService,
  type CatalogAttributeSnapshot,
  type CatalogSnapshot,
} from '../proposals/catalog-context.service.js';
import { isNonEmptyProposalValue, normalizeKey } from '../proposals/proposal.utils.js';

export interface PublicarProductoResult {
  draft: ImportadorDraftView;
  producto: ProductoAdminDto;
  alreadyPublished: boolean;
}

function mapAttributeValue(
  type: CatalogAttributeSnapshot['type'],
  value: ProposalValue,
): Pick<
  CrearProductoCompletoAtributo,
  'valorTexto' | 'valorNumero' | 'valorBooleano'
> {
  if (type === 'TEXTO') {
    const texto = typeof value === 'string' ? value.trim() : String(value ?? '').trim();
    if (!texto) throw new BadRequestException('El atributo de texto no tiene valor.');
    return { valorTexto: texto, valorNumero: null, valorBooleano: null };
  }
  if (type === 'NUMERO') {
    const numero = typeof value === 'number' ? value : Number(String(value).replace(',', '.'));
    if (!Number.isFinite(numero)) {
      throw new BadRequestException('El atributo numérico no tiene un valor válido.');
    }
    return { valorTexto: null, valorNumero: String(numero), valorBooleano: null };
  }
  if (type === 'BOOLEANO') {
    if (typeof value !== 'boolean') {
      throw new BadRequestException('El atributo booleano no tiene un valor válido.');
    }
    return { valorTexto: null, valorNumero: null, valorBooleano: value };
  }
  throw new BadRequestException('El atributo tiene un tipo desconocido.');
}

@Injectable()
export class ImportadorPublishService {
  constructor(
    private readonly store: ImportadorDraftStore,
    private readonly approval: FichaApprovalService,
    private readonly catalog: CatalogContextService,
    private readonly productos: ProductosService,
  ) {}

  async publish(
    draftId: string,
    actor: AuthUser,
    input: PublicarProductoDto,
  ): Promise<PublicarProductoResult> {
    if (!actor || actor.role !== RolUsuario.ADMIN || !Number.isInteger(actor.sub)) {
      throw new ForbiddenException('Solo un usuario ADMIN puede publicar productos.');
    }
    if (input.confirmar !== true) {
      throw new BadRequestException(
        'Debes confirmar explícitamente que el producto se creará en el catálogo real.',
      );
    }
    const precios = this.validatePrices(input.preciosPresentacion);

    const outcome = await this.store.mutateAsync(draftId, async (draft) => {
      if (typeof draft.publishedProductId === 'number' && draft.publishedProductId > 0) {
        const producto = await this.productos.obtenerAdminPorId(draft.publishedProductId);
        return {
          changed: false,
          result: { producto, alreadyPublished: true },
        };
      }
      if (!draft.structuredProposal) {
        throw new BadRequestException('No hay una ficha estructurada para publicar.');
      }
      const catalogSnapshot = await this.catalog.getFreshSnapshot();
      const state = this.approval.assess(draft, catalogSnapshot);
      if (state.completeness.status !== 'complete' || state.completeness.blockers.length > 0) {
        const reasons = [...state.completeness.missing, ...state.completeness.blockers];
        throw new BadRequestException(
          `La ficha no está completa para publicar: ${reasons.join(' · ')}`,
        );
      }
      if (state.approval.status !== 'approved') {
        throw new ConflictException(
          'La ficha debe estar aprobada y vigente antes de publicar el producto.',
        );
      }
      const currentFingerprint = this.approval.computeFingerprint(draft.structuredProposal);
      if (
        draft.fichaApproval.status !== 'approved' ||
        draft.fichaApproval.approvedFingerprint !== currentFingerprint
      ) {
        throw new ConflictException(
          'La aprobación de la ficha no coincide con la versión actual; vuelve a aprobarla.',
        );
      }
      if (
        input.expectedFingerprint !== undefined &&
        input.expectedFingerprint !== null &&
        input.expectedFingerprint !== currentFingerprint
      ) {
        throw new ConflictException(
          'El fingerprint enviado no coincide con la ficha aprobada vigente.',
        );
      }
      if (
        input.expectedRevision !== undefined &&
        draft.revision !== input.expectedRevision
      ) {
        throw new ConflictException(
          `El borrador cambió (revisión ${draft.revision}); recarga antes de publicar.`,
        );
      }
      const snapshot = draft.approvedSnapshots.find(
        (item) =>
          item.id === draft.fichaApproval.currentSnapshotId &&
          item.preparationId === draft.id &&
          item.status === 'approved' &&
          item.fingerprint === currentFingerprint &&
          this.approval.verifySnapshotIntegrity(item),
      );
      if (!snapshot) {
        throw new ConflictException(
          'No hay un snapshot aprobado íntegro que coincida con la ficha actual.',
        );
      }

      const dto = this.buildProductDto(draft, draft.structuredProposal, catalogSnapshot, precios);
      const producto = await this.productos.crearProductoCompleto(dto);
      draft.publishedProductId = producto.idProducto;
      draft.publishedAt = new Date().toISOString();
      draft.publishedBy = actor.email;
      this.store.appendDecisionHistory(draft, {
        action: 'product_published',
        section: 'product',
        entityId: String(producto.idProducto),
        status: 'active',
        detail: `Producto #${producto.idProducto} creado y activado en el catálogo desde la ficha aprobada (${currentFingerprint}).`,
      });
      return {
        changed: true,
        result: { producto, alreadyPublished: false },
      };
    });

    const draftView = await this.approval.getDraftView(outcome.draft);
    return {
      draft: draftView,
      producto: outcome.result.producto,
      alreadyPublished: outcome.result.alreadyPublished,
    };
  }

  private validatePrices(
    items: PublicarProductoDto['preciosPresentacion'],
  ): Map<string, { precioComercial?: string; precioUnitario?: string }> {
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException(
        'Debes indicar el precio de al menos una presentación para publicar.',
      );
    }
    const map = new Map<string, { precioComercial?: string; precioUnitario?: string }>();
    for (const item of items) {
      const id = item.presentacionId?.trim();
      const precioComercial = item.precioComercial?.trim();
      const precioUnitario = item.precioUnitario?.trim();
      if (!id) throw new BadRequestException('Falta el identificador de una presentación.');
      if (map.has(id)) {
        throw new BadRequestException(`Hay más de un precio para la presentación ${id}.`);
      }
      const precio = precioComercial || precioUnitario;
      if (!precio || !DECIMAL_PRECIO_PUBLICACION.test(precio) || !(Number(precio) > 0)) {
        throw new BadRequestException(
          `El precio de la presentación ${id} debe ser un decimal positivo con hasta 4 decimales.`,
        );
      }
      map.set(id, {
        ...(precioComercial ? { precioComercial } : {}),
        ...(precioUnitario ? { precioUnitario } : {}),
      });
    }
    return map;
  }

  private buildProductDto(
    draft: ImportadorDraft,
    proposal: StructuredProposal,
    catalog: CatalogSnapshot,
    precios: Map<string, { precioComercial?: string; precioUnitario?: string }>,
  ): CrearProductoCompletoDto {
    const product = proposal.product;
    const nombre = (product.editedName ?? product.name ?? '').trim();
    if (!nombre) throw new BadRequestException('El producto no tiene nombre para publicar.');
    if (nombre.length > 150) {
      throw new BadRequestException('El nombre del producto supera 150 caracteres.');
    }

    const category = product.category;
    let catalogCategory: CatalogSnapshot['categories'][number] | null = null;
    let categoriaNueva: CrearProductoCompletoCategoriaNueva | null = null;
    if (category.exists && category.idCategoria !== null) {
      catalogCategory =
        catalog.categories.find(
          (item) => item.id === category.idCategoria && item.active && item.leaf,
        ) ?? null;
      if (!catalogCategory) {
        throw new BadRequestException(
          `La categoría "${category.name ?? category.slug ?? category.idCategoria}" no es una categoría hoja activa del catálogo.`,
        );
      }
    } else {
      const nombreCategoria = (category.name ?? '').trim();
      if (!nombreCategoria) {
        throw new BadRequestException(
          'La categoría nueva necesita un nombre para publicar.',
        );
      }
      if (nombreCategoria.length > 100) {
        throw new BadRequestException(
          'El nombre de la categoría supera 100 caracteres.',
        );
      }
      const slugCategoria = category.slug?.trim() || generarSlug(nombreCategoria);
      if (!slugCategoria) {
        throw new BadRequestException(
          'El nombre de la categoría no permite generar un slug válido.',
        );
      }
      let idCategoriaPadre: number | null = category.idCategoriaPadre ?? null;
      if (idCategoriaPadre !== null) {
        const parent = catalog.categories.find(
          (item) => item.id === idCategoriaPadre && item.active,
        );
        if (!parent) {
          throw new BadRequestException(
            'La categoría padre seleccionada no existe o está inactiva.',
          );
        }
        idCategoriaPadre = parent.id;
      }
      categoriaNueva = {
        nombre: nombreCategoria,
        slug: slugCategoria,
        idCategoriaPadre,
      };
    }

    const activeVariants = proposal.variants.filter((variant) => variant.status !== 'rejected');
    const noVariants = proposal.variantAxis.noVariantsConfirmed === true;
    const axisName = (proposal.variantAxis.attributeName ?? '').trim();
    const principalCatalogAttribute =
      axisName
        ? catalog.attributes.find(
            (attribute) => normalizeKey(attribute.name) === normalizeKey(axisName),
          ) ?? null
        : null;
    let principalAttribute: CatalogAttributeSnapshot | null = null;
    let principalNuevo: CrearProductoCompletoAtributoPrincipalNuevo | null = null;
    if (activeVariants.length > 0) {
      if (noVariants) {
        throw new BadRequestException(
          'La ficha confirmó producto sin variantes pero aún tiene variantes activas.',
        );
      }
      if (!axisName) {
        throw new BadRequestException('La ficha no tiene atributo principal definido.');
      }
      if (principalCatalogAttribute && !principalCatalogAttribute.active) {
        throw new BadRequestException(
          `El atributo principal "${axisName}" está inactivo en el catálogo.`,
        );
      }
      if (principalCatalogAttribute) {
        principalAttribute = principalCatalogAttribute;
      } else {
        principalNuevo = {
          nombre: axisName,
          tipo: inferAxisType(axisName, activeVariants),
          tipoVisualizacion: 'text',
        };
      }
    } else if (!noVariants) {
      throw new BadRequestException(
        'Confirma el eje de variantes o confirma que el producto no tiene variantes.',
      );
    }

    const attributes: CrearProductoCompletoAtributo[] = [];
    const seenAttributes = new Set<string>();
    for (const attribute of proposal.attributes) {
      if (attribute.status === 'rejected') continue;
      const name = (attribute.editedName ?? attribute.name ?? '').trim();
      if (!name) throw new BadRequestException('Hay un atributo sin nombre en la ficha.');
      const nameKey = normalizeKey(name);
      const catalogAttribute =
        catalog.attributes.find((item) => normalizeKey(item.name) === nameKey) ?? null;
      if (catalogAttribute && !catalogAttribute.active) {
        throw new BadRequestException(
          `El atributo "${name}" está inactivo en el catálogo; no se reactiva automáticamente.`,
        );
      }
      if (principalAttribute && catalogAttribute && catalogAttribute.id === principalAttribute.id) {
        throw new BadRequestException(
          `El atributo "${name}" es el principal y no puede repetirse como secundario.`,
        );
      }
      if (axisName && nameKey === normalizeKey(axisName)) {
        throw new BadRequestException(
          `El atributo "${name}" es el principal y no puede repetirse como secundario.`,
        );
      }
      if (seenAttributes.has(nameKey)) {
        throw new BadRequestException(`El atributo "${name}" está duplicado en la ficha.`);
      }
      seenAttributes.add(nameKey);
      const value =
        attribute.editedValue !== null && attribute.editedValue !== undefined
          ? attribute.editedValue
          : attribute.value;
      if (!isNonEmptyProposalValue(value)) {
        throw new BadRequestException(`El atributo "${name}" no tiene un valor confirmado.`);
      }
      if (catalogAttribute) {
        attributes.push({
          idAtributo: catalogAttribute.id,
          ...mapAttributeValue(catalogAttribute.type, value),
          orden: attributes.length,
        });
      } else {
        const type = attribute.type;
        if (type !== 'TEXTO' && type !== 'NUMERO' && type !== 'BOOLEANO') {
          throw new BadRequestException(
            `El atributo nuevo "${name}" necesita un tipo confirmado (TEXTO, NUMERO o BOOLEANO).`,
          );
        }
        attributes.push({
          nombre: name,
          tipo: type,
          ...mapAttributeValue(type, value),
          orden: attributes.length,
        });
      }
    }

    const variants: CrearProductoCompletoVariante[] = [];
    if (activeVariants.length > 0) {
      const seenValues = new Set<number>();
      const seenNewValues = new Set<string>();
      for (const variant of activeVariants) {
        if (variant.status !== 'accepted' && variant.status !== 'edited') {
          throw new BadRequestException(
            `La variante "${variant.editedName ?? variant.name}" debe estar aceptada antes de publicar.`,
          );
        }
        const diffs = variant.editedDifferentiators ?? variant.differentiators;
        const axisDiff = diffs.find(
          (diff) => normalizeKey(diff.attribute) === normalizeKey(axisName),
        );
        if (!axisDiff || !isNonEmptyProposalValue(axisDiff.value)) {
          throw new BadRequestException(
            `La variante "${variant.editedName ?? variant.name}" no tiene valor para "${axisName}".`,
          );
        }
        const axisValue = axisDiff.value as string | number | boolean;
        const catalogValue = principalAttribute
          ? this.catalog.findValue(principalAttribute, axisValue)
          : null;
        if (catalogValue) {
          if (!catalogValue.active) {
            throw new BadRequestException(
              `El valor "${String(axisDiff.value)}" de la variante "${variant.editedName ?? variant.name}" está inactivo en el catálogo.`,
            );
          }
          if (seenValues.has(catalogValue.id)) {
            throw new BadRequestException(
              `La variante "${variant.editedName ?? variant.name}" está repetida.`,
            );
          }
          seenValues.add(catalogValue.id);
          variants.push({ idValor: catalogValue.id });
        } else {
          const valueKey = normalizeKey(String(axisDiff.value));
          if (!valueKey) {
            throw new BadRequestException(
              `La variante "${variant.editedName ?? variant.name}" no tiene un valor de eje válido.`,
            );
          }
          if (seenNewValues.has(valueKey)) {
            throw new BadRequestException(
              `La variante "${variant.editedName ?? variant.name}" está repetida.`,
            );
          }
          seenNewValues.add(valueKey);
          variants.push({ valor: String(axisDiff.value).trim() });
        }
      }
    }

    const activePresentations = proposal.presentations.filter(
      (presentation) => presentation.status !== 'rejected',
    );
    if (activePresentations.length === 0) {
      throw new BadRequestException(
        'La ficha necesita al menos una presentación activa para publicar.',
      );
    }
    const principalCount = activePresentations.filter(
      (presentation) => presentation.principal === true,
    ).length;
    if (principalCount !== 1) {
      throw new BadRequestException(
        'Marca exactamente una presentación como principal antes de publicar.',
      );
    }
    const presentations: CrearProductoCompletoPresentacion[] = activePresentations.map(
      (presentation, index) => {
        const name = (presentation.name ?? '').trim();
        if (!name) throw new BadRequestException('Hay una presentación sin nombre.');
        const precio = precios.get(presentation.id);
        if (!precio) {
          throw new BadRequestException(
            `Falta el precio para la presentación "${name}".`,
          );
        }
        if (
          presentation.unitsReference === null ||
          presentation.minimum === null ||
          presentation.step === null ||
          !Number.isInteger(presentation.unitsReference) ||
          presentation.unitsReference < 1 ||
          !Number.isInteger(presentation.minimum) ||
          presentation.minimum < 1 ||
          !Number.isInteger(presentation.step) ||
          presentation.step < 1 ||
          presentation.minimum % presentation.step !== 0
        ) {
          throw new BadRequestException(
            `La presentación "${name}" tiene cantidades inválidas o incompletas.`,
          );
        }
        return {
          nombre: name,
          unidadesReferencia: presentation.unitsReference,
          minimo: presentation.minimum,
          salto: presentation.step,
          principal: presentation.principal === true,
          orden: presentation.order ?? index,
          ...(precio.precioComercial
            ? { precioComercial: precio.precioComercial }
            : { precioPrincipal: precio.precioUnitario }),
        };
      },
    );

    const shortDescription =
      (product.editedShortDescription ?? product.shortDescription ?? '')?.trim() || null;
    const description =
      (product.editedDescription ?? product.description ?? '')?.trim() || null;
    if (shortDescription && shortDescription.length > 255) {
      throw new BadRequestException('La descripción corta supera 255 caracteres.');
    }

    return {
      ...(catalogCategory
        ? { idCategoria: catalogCategory.id }
        : { categoriaNueva }),
      idAtributoPrincipal: principalAttribute?.id ?? null,
      ...(principalNuevo ? { atributoPrincipalNuevo: principalNuevo } : {}),
      nombre,
      descripcionCorta: shortDescription,
      descripcion: description,
      destacado: false,
      metaTitulo: null,
      metaDescripcion: null,
      atributos: attributes,
      variantes: variants,
      presentaciones: presentations,
    };
  }
}

function inferAxisType(
  axisName: string,
  activeVariants: StructuredProposal['variants'],
): 'TEXTO' | 'NUMERO' | 'BOOLEANO' {
  // Regla fija del catálogo: Material y Tamaño son TEXTO.
  const axisKey = normalizeKey(axisName);
  if (axisKey === 'material' || axisKey === 'tamano') return 'TEXTO';

  const values: Array<string | number | boolean> = [];
  for (const variant of activeVariants) {
    const diffs = variant.editedDifferentiators ?? variant.differentiators;
    const axisDiff = diffs.find(
      (diff) => normalizeKey(diff.attribute) === axisKey,
    );
    if (axisDiff && isNonEmptyProposalValue(axisDiff.value)) {
      values.push(axisDiff.value as string | number | boolean);
    }
  }
  if (values.length === 0) return 'TEXTO';
  if (
    values.every(
      (value) =>
        typeof value === 'number' ||
        (typeof value === 'string' &&
          value.trim() !== '' &&
          Number.isFinite(Number(value.replace(',', '.')))),
    )
  ) {
    return 'NUMERO';
  }
  if (values.every((value) => typeof value === 'boolean')) return 'BOOLEANO';
  return 'TEXTO';
}
