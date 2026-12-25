import { ConfigService } from '@nestjs/config';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { RolUsuario } from '@prisma/client';
import type { AuthUser } from '../../../common/decorators/current-user.decorator.js';
import { FichaApprovalService } from '../approval/ficha-approval.service.js';
import type { ImportadorDraft } from '../importador.types.js';
import type { StructuredProposal } from '../importador.types.js';
import { ImportadorDraftStore } from '../drafts/importador-draft.store.js';
import type { CatalogContextService, CatalogSnapshot } from '../proposals/catalog-context.service.js';
import type { ProductosService } from '../../productos/productos.service.js';
import type { ProductoAdminDto } from '../../productos/dto/producto.dto.js';
import { ImportadorPublishService } from './importador-publish.service.js';

const now = '2026-01-01T00:00:00.000Z';

const catalogSnapshot: CatalogSnapshot = {
  generatedAt: now,
  attributes: [
    {
      id: 1,
      name: 'Color',
      type: 'TEXTO',
      unit: null,
      visualType: 'color',
      active: true,
      values: [{ id: 21, value: 'Multicolor', active: true }],
    },
    {
      id: 3,
      name: 'Material',
      type: 'TEXTO',
      unit: null,
      visualType: 'text',
      active: true,
      values: [{ id: 31, value: 'Látex', active: true }],
    },
  ],
  categories: [
    {
      id: 29,
      name: 'Pensil Liso',
      slug: 'pensil-liso',
      path: 'Globos > Globos Pensil > Pensil Liso',
      active: true,
      leaf: true,
    },
  ],
};

const catalogStub = {
  getFreshSnapshot: async () => catalogSnapshot,
  getSnapshot: async () => catalogSnapshot,
  findAttribute: (snap: CatalogSnapshot, name: string) =>
    snap.attributes.find(
      (attribute) => attribute.name.toLowerCase() === name.toLowerCase(),
    ) ?? null,
  findValue: (
    attribute: CatalogSnapshot['attributes'][number] | null,
    value: string | number | boolean,
  ) =>
    attribute?.values.find(
      (item) => item.value.toLowerCase() === String(value).toLowerCase(),
    ) ?? null,
  findLeafCategory: (snap: CatalogSnapshot, name: string | null, slug: string | null) =>
    snap.categories.find(
      (category) =>
        (slug && category.slug === slug) || (name && category.name === name),
    ) ?? null,
} as unknown as CatalogContextService;

function completeProposal(): StructuredProposal {
  return {
    schemaVersion: '1.0',
    generatedAt: now,
    sourceMessageId: 'msg_1',
    product: {
      name: 'Globo Pensil Látex Multicolor',
      shortDescription: 'Globo pensil de látex multicolor.',
      editedName: 'Globo Pensil Látex Multicolor',
      editedShortDescription: 'Globo pensil de látex multicolor.',
      brand: null,
      editedBrand: null,
      description: 'Descripción del globo.',
      editedDescription: 'Descripción del globo.',
      source: 'user_input',
      confidence: 'high',
      category: {
        name: 'Pensil Liso',
        slug: 'pensil-liso',
        idCategoria: 29,
        exists: true,
        status: 'accepted',
        mergeStatus: 'unchanged',
        reason: 'Categoría confirmada.',
        dependency: null,
        source: 'catalog',
        pendingSuggestion: null,
      },
      reason: 'Ficha confirmada.',
      status: 'accepted',
      mergeStatus: 'unchanged',
      pendingSuggestion: null,
    },
    variantAxis: {
      attributeName: 'Color',
      attributeExists: true,
      catalogAttributeId: 1,
      noVariantsConfirmed: false,
      source: 'user_input',
      confidence: 'high',
      reason: 'Color es el eje.',
      status: 'accepted',
      mergeStatus: 'unchanged',
      pendingSuggestion: null,
    },
    attributes: [
      {
        id: 'attr_1',
        name: 'Material',
        value: 'Látex',
        type: 'TEXTO',
        status: 'accepted',
        confidence: 'high',
        source: 'user_input',
        reason: 'Confirmado.',
        existing: true,
        attributeExists: true,
        valueExists: true,
        attributeActive: true,
        valueActive: true,
        catalogAttributeId: 3,
        catalogValueId: 31,
        catalogAttributeName: 'Material',
        typeMismatch: false,
        editedName: null,
        editedValue: null,
        pendingSuggestion: null,
        mergeStatus: 'unchanged',
        createdAt: now,
        updatedAt: now,
      },
    ],
    variants: [
      {
        id: 'var_1',
        name: 'Multicolor',
        differentiators: [
          {
            attribute: 'Color',
            value: 'Multicolor',
            attributeExists: true,
            valueExists: true,
            catalogAttributeId: 1,
            catalogValueId: 21,
            typeMismatch: false,
          },
        ],
        reason: 'Única variante.',
        status: 'accepted',
        mergeStatus: 'unchanged',
        complete: true,
        missing: [],
        editedName: null,
        editedDifferentiators: null,
        pendingSuggestion: null,
        order: 1,
        source: 'user_input',
        confidence: 'high',
        createdAt: now,
        updatedAt: now,
      },
    ],
    presentations: [
      {
        id: 'pres_1',
        name: 'Pack x100',
        unitsReference: 100,
        minimum: 100,
        step: 100,
        reason: 'Presentación confirmada.',
        status: 'accepted',
        mergeStatus: 'unchanged',
        complete: true,
        missing: [],
        order: 1,
        principal: true,
        source: 'user_input',
        confidence: 'high',
        pendingSuggestion: null,
        createdAt: now,
        updatedAt: now,
      },
    ],
    unknowns: [],
    validation: { valid: true, errors: [], warnings: [], checkedAt: now },
  };
}

const adminActor: AuthUser = {
  sub: 1,
  email: 'admin@example.test',
  role: RolUsuario.ADMIN,
} as AuthUser;

function fakeProduct(idProducto = 77): ProductoAdminDto {
  return {
    idProducto,
    idCategoria: 29,
    idAtributoPrincipal: 1,
    idListaPrincipal: 10,
    nombre: 'Globo Pensil Látex Multicolor',
    slug: 'globo-pensil-latex-multicolor',
    descripcionCorta: 'Globo pensil de látex multicolor.',
    descripcion: 'Descripción del globo.',
    destacado: false,
    rating: null,
    metaTitulo: null,
    metaDescripcion: null,
    estado: 'Activo',
    motivoDesactivacion: null,
    idUsuarioDesactivo: null,
    fechaDesactivacion: null,
    fechaRegistro: new Date(now),
    fechaActualizacion: new Date(now),
    fechaPublicacion: new Date(now),
    categoria: { idCategoria: 29, nombre: 'Pensil Liso', slug: 'pensil-liso' } as never,
    atributoPrincipal: {
      idAtributo: 1,
      nombre: 'Color',
      tipo: 'TEXTO',
      tipoVisualizacion: 'color',
    } as never,
    imagenes: [],
  };
}

describe('ImportadorPublishService', () => {
  let root: string;
  let store: ImportadorDraftStore;
  let approval: FichaApprovalService;
  let productos: {
    crearProductoCompleto: jest.Mock;
    obtenerAdminPorId: jest.Mock;
  };
  let service: ImportadorPublishService;

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'trinity-publish-'));
    store = new ImportadorDraftStore(
      new ConfigService({ IMPORTADOR_DATA_DIR: root, IMPORTADOR_ENABLED: true }),
    );
    await store.onModuleInit();
    approval = new FichaApprovalService(store, catalogStub);
    productos = {
      crearProductoCompleto: jest.fn(async () => fakeProduct()),
      obtenerAdminPorId: jest.fn(async (id: number) => fakeProduct(id)),
    };
    service = new ImportadorPublishService(
      store,
      approval,
      catalogStub,
      productos as unknown as ProductosService,
    );
  });

  afterEach(async () => {
    await store?.onModuleDestroy().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  });

  async function createApprovedDraft(): Promise<ImportadorDraft> {
    const draft = await store.create('Globo Pensil Látex Multicolor', 'Crear globo.');
    await store.mutate(draft.id, (target) => {
      target.structuredProposal = completeProposal();
    });
    await approval.approve(draft.id, adminActor, {});
    return store.get(draft.id);
  }

  it('exige ficha aprobada antes de publicar y no llama a productos', async () => {
    const draft = await store.create('Sin aprobar', 'Borrador');
    await store.mutate(draft.id, (target) => {
      target.structuredProposal = completeProposal();
    });

    await expect(
      service.publish(draft.id, adminActor, {
        confirmar: true,
        preciosPresentacion: [{ presentacionId: 'pres_1', precioUnitario: '0.5000' }],
      }),
    ).rejects.toThrow(/aprobada/i);
    expect(productos.crearProductoCompleto).not.toHaveBeenCalled();
  });

  it('rechaza precios ausentes o inválidos antes de crear el producto', async () => {
    const draft = await createApprovedDraft();
    await expect(
      service.publish(draft.id, adminActor, {
        confirmar: true,
        preciosPresentacion: [{ presentacionId: 'otra', precioUnitario: '0.5000' }],
      }),
    ).rejects.toThrow(/Falta el precio/);
    await expect(
      service.publish(draft.id, adminActor, {
        confirmar: true,
        preciosPresentacion: [{ presentacionId: 'pres_1', precioUnitario: '0' }],
      }),
    ).rejects.toThrow(/decimal positivo/);
    await expect(
      service.publish(draft.id, adminActor, {
        confirmar: false,
        preciosPresentacion: [{ presentacionId: 'pres_1', precioUnitario: '0.5000' }],
      }),
    ).rejects.toThrow(/confirmar explícitamente/);
    expect(productos.crearProductoCompleto).not.toHaveBeenCalled();
  });

  it('publica con el DTO completo mapeado y persiste el vínculo con el producto', async () => {
    const draft = await createApprovedDraft();

    const result = await service.publish(draft.id, adminActor, {
      confirmar: true,
      expectedFingerprint: draft.fichaApproval.approvedFingerprint,
      expectedRevision: draft.revision,
      preciosPresentacion: [{ presentacionId: 'pres_1', precioUnitario: '0.5000' }],
    });

    expect(productos.crearProductoCompleto).toHaveBeenCalledTimes(1);
    expect(productos.crearProductoCompleto).toHaveBeenCalledWith({
      idCategoria: 29,
      idAtributoPrincipal: 1,
      nombre: 'Globo Pensil Látex Multicolor',
      descripcionCorta: 'Globo pensil de látex multicolor.',
      descripcion: 'Descripción del globo.',
      destacado: false,
      metaTitulo: null,
      metaDescripcion: null,
      atributos: [
        {
          idAtributo: 3,
          valorTexto: 'Látex',
          valorNumero: null,
          valorBooleano: null,
          orden: 0,
        },
      ],
      variantes: [{ idValor: 21 }],
      presentaciones: [
        {
          nombre: 'Pack x100',
          unidadesReferencia: 100,
          minimo: 100,
          salto: 100,
          principal: true,
          orden: 1,
          precioPrincipal: '0.5000',
        },
      ],
    });
    expect(result.producto.idProducto).toBe(77);
    expect(result.alreadyPublished).toBe(false);
    expect(result.draft.publishedProductId).toBe(77);
    expect(result.draft.publishedBy).toBe('admin@example.test');
    expect(result.draft.decisionHistory.some((entry) => entry.action === 'product_published')).toBe(
      true,
    );

    const duplicate = await service.publish(draft.id, adminActor, {
      confirmar: true,
      preciosPresentacion: [{ presentacionId: 'pres_1', precioUnitario: '0.5000' }],
    });
    expect(duplicate.alreadyPublished).toBe(true);
    expect(productos.crearProductoCompleto).toHaveBeenCalledTimes(1);
    expect(productos.obtenerAdminPorId).toHaveBeenCalledWith(77);
  });

  it('rechaza una aprobación desactualizada tras cambiar la ficha', async () => {
    const draft = await createApprovedDraft();
    await store.updateStructuredProposal(draft.id, (proposal) => {
      proposal.product.editedDescription = 'Descripción cambiada después de aprobar.';
      proposal.product.status = 'edited';
    });
    await store.mutate(draft.id, (target) => {
      target.fichaApproval.status = 'outdated';
    });

    await expect(
      service.publish(draft.id, adminActor, {
        confirmar: true,
        preciosPresentacion: [{ presentacionId: 'pres_1', precioUnitario: '0.5000' }],
      }),
    ).rejects.toThrow(/aprobada/i);
    expect(productos.crearProductoCompleto).not.toHaveBeenCalled();
  });

  it('publica atributo principal, valor de eje, atributo secundario y valor nuevos', async () => {
    const draft = await store.create('Globo Diseño Estrellas', 'Crear globo.');
    await store.mutate(draft.id, (target) => {
      const proposal = completeProposal();
      proposal.product.name = 'Globo Diseño Estrellas';
      proposal.product.editedName = 'Globo Diseño Estrellas';
      proposal.variantAxis = {
        ...proposal.variantAxis,
        attributeName: 'Diseño',
        attributeExists: false,
        catalogAttributeId: null,
      };
      proposal.attributes.push({
        id: 'attr_new',
        name: 'Flotante',
        value: true,
        type: 'BOOLEANO',
        status: 'accepted',
        confidence: 'high',
        source: 'user_input',
        reason: 'Confirmado.',
        existing: false,
        attributeExists: false,
        valueExists: false,
        attributeActive: false,
        valueActive: false,
        catalogAttributeId: null,
        catalogValueId: null,
        catalogAttributeName: null,
        typeMismatch: false,
        editedName: null,
        editedValue: null,
        pendingSuggestion: null,
        mergeStatus: 'new',
        createdAt: now,
        updatedAt: now,
      });
      proposal.variants[0].name = 'Estrellas';
      proposal.variants[0].differentiators = [
        {
          attribute: 'Diseño',
          value: 'Estrellas',
          attributeExists: false,
          valueExists: false,
          catalogAttributeId: null,
          catalogValueId: null,
          typeMismatch: false,
        },
      ];
      target.structuredProposal = proposal;
    });
    await approval.approve(draft.id, adminActor, {});
    const approved = await store.get(draft.id);

    const result = await service.publish(approved.id, adminActor, {
      confirmar: true,
      expectedFingerprint: approved.fichaApproval.approvedFingerprint,
      expectedRevision: approved.revision,
      preciosPresentacion: [{ presentacionId: 'pres_1', precioUnitario: '0.5000' }],
    });

    expect(result.alreadyPublished).toBe(false);
    expect(productos.crearProductoCompleto).toHaveBeenCalledWith({
      idCategoria: 29,
      idAtributoPrincipal: null,
      atributoPrincipalNuevo: {
        nombre: 'Diseño',
        tipo: 'TEXTO',
        tipoVisualizacion: 'text',
      },
      nombre: 'Globo Diseño Estrellas',
      descripcionCorta: 'Globo pensil de látex multicolor.',
      descripcion: 'Descripción del globo.',
      destacado: false,
      metaTitulo: null,
      metaDescripcion: null,
      atributos: [
        {
          idAtributo: 3,
          valorTexto: 'Látex',
          valorNumero: null,
          valorBooleano: null,
          orden: 0,
        },
        {
          nombre: 'Flotante',
          tipo: 'BOOLEANO',
          valorTexto: null,
          valorNumero: null,
          valorBooleano: true,
          orden: 1,
        },
      ],
      variantes: [{ valor: 'Estrellas' }],
      presentaciones: [
        {
          nombre: 'Pack x100',
          unidadesReferencia: 100,
          minimo: 100,
          salto: 100,
          principal: true,
          orden: 1,
          precioPrincipal: '0.5000',
        },
      ],
    });
  });

  it('crea una categoría nueva al publicar cuando fue confirmada', async () => {
    const draft = await store.create('Globo Categoría Nueva', 'Crear globo.');
    await store.mutate(draft.id, (target) => {
      const proposal = completeProposal();
      proposal.product.name = 'Globo Categoría Nueva';
      proposal.product.editedName = 'Globo Categoría Nueva';
      proposal.product.category = {
        ...proposal.product.category,
        name: 'Categoría Nueva',
        slug: null,
        idCategoria: null,
        idCategoriaPadre: null,
        parentName: null,
        exists: false,
        status: 'accepted',
        reason: 'Categoría nueva confirmada.',
      };
      target.structuredProposal = proposal;
    });
    await approval.approve(draft.id, adminActor, {});
    const approved = await store.get(draft.id);

    await service.publish(approved.id, adminActor, {
      confirmar: true,
      expectedRevision: approved.revision,
      preciosPresentacion: [{ presentacionId: 'pres_1', precioUnitario: '0.5000' }],
    });

    const dto = productos.crearProductoCompleto.mock.calls[0][0];
    expect(dto.idCategoria).toBeUndefined();
    expect(dto.categoriaNueva).toEqual({
      nombre: 'Categoría Nueva',
      slug: 'categoria-nueva',
      idCategoriaPadre: null,
    });
  });

  it('permite un valor nuevo para un atributo secundario existente sin exigir catalogo', async () => {
    const draft = await store.create('Globo Material Nuevo', 'Crear globo.');
    await store.mutate(draft.id, (target) => {
      const proposal = completeProposal();
      proposal.product.name = 'Globo Material Nuevo';
      proposal.product.editedName = 'Globo Material Nuevo';
      proposal.attributes[0].name = 'Material';
      proposal.attributes[0].value = 'Globo Metalizado';
      proposal.attributes[0].status = 'accepted';
      target.structuredProposal = proposal;
    });
    await approval.approve(draft.id, adminActor, {});
    const approved = await store.get(draft.id);
    await service.publish(approved.id, adminActor, {
      confirmar: true,
      expectedRevision: approved.revision,
      preciosPresentacion: [{ presentacionId: 'pres_1', precioUnitario: '0.5000' }],
    });
    const dto = productos.crearProductoCompleto.mock.calls[0][0];
    expect(dto.atributos[0]).toEqual({
      idAtributo: 3,
      valorTexto: 'Globo Metalizado',
      valorNumero: null,
      valorBooleano: null,
      orden: 0,
    });
  });
});
