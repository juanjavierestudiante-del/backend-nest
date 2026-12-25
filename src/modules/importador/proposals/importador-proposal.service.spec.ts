import type { CatalogContextService, CatalogSnapshot } from './catalog-context.service.js';
import type { ImportadorDraft } from '../importador.types.js';
import type { ImportadorDraftStore } from '../drafts/importador-draft.store.js';
import { ImportadorProposalService } from './importador-proposal.service.js';
import { summarizeDecisions } from './importador-proposal.service.js';
import { ProposalMergeService } from './proposal-merge.service.js';
import { ProposalStateValidatorService } from './proposal-state-validator.service.js';
import { ProposalValidatorService } from './proposal-validator.service.js';

const snapshot: CatalogSnapshot = {
  generatedAt: new Date().toISOString(),
  attributes: [
    {
      id: 1,
      name: 'Color',
      type: 'TEXTO',
      unit: null,
      visualType: 'color',
      active: true,
      values: [{ id: 11, value: 'Rojo', active: true }],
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
      id: 22,
      name: 'Látex Estándar',
      slug: 'latex-estandar',
      path: 'Globos > Látex Estándar',
      active: true,
      leaf: true,
    },
  ],
};

const catalogStub = {
  getSnapshot: async () => snapshot,
  getFreshSnapshot: async () => snapshot,
  buildPromptContext: async () => 'CATÁLOGO Y PRODUCTOS EXISTENTES',
  findAttribute: (snap: CatalogSnapshot, name: string) =>
    snap.attributes.find((attribute) => attribute.name.toLowerCase() === name.toLowerCase()) ??
    null,
  findValue: (
    attribute: CatalogSnapshot['attributes'][number] | null,
    value: string | number | boolean,
  ) =>
    attribute?.values.find(
      (item) => String(item.value).toLowerCase() === String(value).toLowerCase(),
    ) ?? null,
  findLeafCategory: (snap: CatalogSnapshot, name: string | null, slug: string | null) =>
    snap.categories.find(
      (category) =>
        (slug && category.slug === slug) || (name && category.name === name),
    ) ?? null,
} as unknown as CatalogContextService;

const draft: ImportadorDraft = {
  id: 'imp_test',
  name: 'Producto',
  initialMessage: 'Inicio',
  workMode: 'new',
  referenceProduct: null,
  originalProduct: null,
  status: 'idle',
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  revision: 0,
  sessionId: null,
  sessionAgent: '',
  sessionModel: '',
  sessionRebuilt: false,
  messages: [],
  attachments: [],
  proposals: [],
  structuredProposal: null,
  proposalMeta: {
    schemaVersion: '1.0',
    lastGeneratedAt: null,
    lastSourceMessageId: null,
    lastError: null,
    lastWarnings: [],
    attempts: 0,
  },
  fichaApproval: {
    status: 'not_approved',
    currentSnapshotId: null,
    approvedFingerprint: null,
    approvedAt: null,
    approvedBy: null,
  },
  approvedSnapshots: [],
  decisionHistory: [],
  activeRunId: null,
  lastError: null,
};

const validRaw = {
  version: '1.0',
  product: { name: 'Producto', shortDescription: null, category: null, reason: 'Prueba' },
  variantAxis: { attributeName: 'Color', reason: 'Eje' },
  attributes: [
    {
      name: 'Color',
      value: 'Rojo',
      type: 'TEXTO',
      status: 'proposed',
      confidence: 'high',
      source: 'user_input',
      reason: 'Confirmado por el usuario',
    },
  ],
  variants: [],
  presentations: [],
  unknowns: [],
};

describe('ImportadorProposalService.ingest', () => {
  const service = new ImportadorProposalService(
    {} as ImportadorDraftStore,
    catalogStub,
    new ProposalValidatorService(catalogStub),
    new ProposalMergeService(),
    new ProposalStateValidatorService(catalogStub),
  );

  it('extrae y valida una propuesta estructurada de un bloque fenced', async () => {
    const result = await service.ingest(
      draft,
      `Propuesta:\n\`\`\`json\n${JSON.stringify(validRaw)}\n\`\`\``,
      'msg_1',
    );
    expect(result.detected).toBe(true);
    expect(result.error).toBeNull();
    expect(result.proposal?.attributes[0].name).toBe('Color');
    expect(result.displayText).toBe('Propuesta:');
  });

  it('rechaza un JSON que no cumple el contrato y devuelve un texto seguro', async () => {
    const result = await service.ingest(
      draft,
      '```json\n{"version":"9.0","attributes":[]}\n```',
      'msg_2',
    );
    expect(result.detected).toBe(true);
    expect(result.error).toContain('Versión');
    expect(result.proposal).toBeNull();
    expect(result.displayText).not.toContain('"version"');
  });

  it('rechaza un bloque con JSON inválido', async () => {
    const result = await service.ingest(draft, '```json\n{no-json}\n```', 'msg_3');
    expect(result.detected).toBe(true);
    expect(result.error).toContain('no es JSON válido');
    expect(result.proposal).toBeNull();
  });

  it('ignora texto normal sin bloque de propuesta', async () => {
    const result = await service.ingest(draft, 'Hola, ¿qué medidas tiene?', 'msg_4');
    expect(result.detected).toBe(false);
    expect(result.error).toBeNull();
    expect(result.displayText).toBe('Hola, ¿qué medidas tiene?');
  });

  it('incluye presentaciones aceptadas, rechazadas y pendientes en el resumen', () => {
    const now = new Date().toISOString();
    const summary = summarizeDecisions({
      schemaVersion: '1.0',
      generatedAt: now,
      sourceMessageId: null,
      product: {
        name: 'Globos',
        shortDescription: null,
        editedName: null,
        editedShortDescription: null,
        category: {
          name: null,
          slug: null,
          idCategoria: null,
          exists: false,
          status: 'needs_confirmation',
          mergeStatus: 'new',
          reason: null,
          dependency: null,
        },
        reason: 'Prueba',
        status: 'proposed',
        mergeStatus: 'new',
        pendingSuggestion: null,
      },
      variantAxis: {
        attributeName: null,
        attributeExists: false,
        catalogAttributeId: null,
        reason: '',
        status: 'needs_confirmation',
        mergeStatus: 'new',
      },
      attributes: [],
      variants: [],
      presentations: [
        {
          id: 'p1',
          name: '10 unidades',
          unitsReference: 10,
          minimum: 10,
          step: 10,
          reason: '',
          status: 'accepted',
          mergeStatus: 'unchanged',
          complete: true,
          missing: [],
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'p2',
          name: '50 unidades',
          unitsReference: 50,
          minimum: 50,
          step: 50,
          reason: '',
          status: 'rejected',
          mergeStatus: 'unchanged',
          complete: true,
          missing: [],
          createdAt: now,
          updatedAt: now,
        },
        {
          id: 'p3',
          name: 'Presentación pendiente',
          unitsReference: null,
          minimum: null,
          step: null,
          reason: '',
          status: 'needs_confirmation',
          mergeStatus: 'new',
          complete: false,
          missing: ['unidades de referencia'],
          createdAt: now,
          updatedAt: now,
        },
      ],
      unknowns: [],
      validation: { valid: true, errors: [], warnings: [], checkedAt: now },
    });
    expect(summary).toContain('Presentación accepted: 10 unidades');
    expect(summary).toContain('Presentación rejected: 50 unidades');
    expect(summary).toContain('Presentación needs_confirmation: Presentación pendiente');
    expect(summary).toContain('unidades=10');
  });

  it('no permite aceptar una categoría dependiente de Material sin confirmarlo', async () => {
    const validator = new ProposalValidatorService(catalogStub);
    const validation = validator.validateWithSnapshot(
      {
        version: '1.0',
        product: {
          name: 'Globos',
          shortDescription: null,
          category: {
            name: 'Látex Estándar',
            slug: 'latex-estandar',
            reason: 'Categoría hoja.',
          },
          reason: 'Prueba.',
        },
        variantAxis: { attributeName: 'Material', reason: 'Eje.' },
        attributes: [
          {
            name: 'Material',
            value: null,
            type: 'TEXTO',
            status: 'needs_confirmation',
            confidence: 'low',
            source: 'agent_inference',
            reason: 'Falta.',
          },
        ],
        variants: [],
        presentations: [],
        unknowns: [],
      },
      snapshot,
    );
    expect(validation.ok).toBe(true);
    const state = new ProposalStateValidatorService(catalogStub);
    state.recalculate(validation.proposal!, snapshot);
    const current: ImportadorDraft = {
      ...draft,
      id: 'imp_decision',
      structuredProposal: validation.proposal,
    };
    const fakeStore = {
      get: async () => current,
      appendDecisionHistory: jest.fn(),
      updateStructuredProposal: async (
        _id: string,
        mutator: (
          proposal: NonNullable<ImportadorDraft['structuredProposal']>,
          draft: ImportadorDraft,
        ) => void,
      ) => {
        mutator(current.structuredProposal!, current);
        return current;
      },
    };
    const decisionService = new ImportadorProposalService(
      fakeStore as unknown as ImportadorDraftStore,
      catalogStub,
      validator,
      new ProposalMergeService(),
      state,
    );

    await expect(
      decisionService.updateProduct('imp_decision', { categoryStatus: 'accepted' }),
    ).rejects.toThrow(/Material = Látex/);

    const material = current.structuredProposal!.attributes[0];
    material.value = 'Látex';
    material.status = 'accepted';
    material.valueExists = true;
    material.catalogValueId = 31;
    state.recalculate(current.structuredProposal!, snapshot);

    await expect(
      decisionService.updateProduct('imp_decision', { categoryStatus: 'accepted' }),
    ).resolves.toBeDefined();
    expect(current.structuredProposal?.product.category.status).toBe('accepted');
  });

  it('regenera solo la sección indicada y conserva las decisiones de las demás', async () => {
    const service = new ImportadorProposalService(
      {} as ImportadorDraftStore,
      catalogStub,
      new ProposalValidatorService(catalogStub),
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
    );
    const first = await service.ingest(
      draft,
      `\`\`\`json\n${JSON.stringify(validRaw)}\n\`\`\``,
      'msg_1',
    );
    const existing = structuredClone(first.proposal!);
    existing.product.status = 'accepted';
    existing.attributes[0].status = 'accepted';
    existing.variantAxis.status = 'accepted';
    const existingDraft: ImportadorDraft = {
      ...draft,
      id: 'imp_partial',
      structuredProposal: existing,
    };
    const incomingRaw = {
      ...validRaw,
      product: { ...validRaw.product, name: 'Producto nuevo', shortDescription: 'Nueva.' },
      attributes: [
        { ...validRaw.attributes[0], value: 'Azul', reason: 'Nuevo valor.' },
      ],
    };
    const partial = await service.ingest(
      existingDraft,
      `\`\`\`json\n${JSON.stringify(incomingRaw)}\n\`\`\``,
      'msg_2',
      'product',
    );
    expect(partial.error).toBeNull();
    expect(partial.proposal?.product.name).toBe('Producto');
    expect(partial.proposal?.product.status).toBe('accepted');
    expect(partial.proposal?.product.pendingSuggestion?.name).toBe('Producto nuevo');
    expect(partial.proposal?.attributes).toEqual(existing.attributes);
    expect(partial.proposal?.variantAxis).toEqual(existing.variantAxis);
    expect(partial.proposal?.variants).toEqual(existing.variants);
    expect(partial.proposal?.presentations).toEqual(existing.presentations);
    expect(partial.proposal?.sourceMessageId).toBe('msg_2');

    const colors = await service.ingest(
      existingDraft,
      `\`\`\`json\n${JSON.stringify({
        ...incomingRaw,
        variantAxis: { attributeName: 'Material', reason: 'Otro eje.' },
      })}\n\`\`\``,
      'msg_3',
      'colors',
    );
    expect(colors.proposal?.variantAxis).toEqual(existing.variantAxis);
    expect(colors.proposal?.product).toEqual(existing.product);
    expect(colors.proposal?.attributes).toEqual(existing.attributes);
  });

  it('rechaza regeneración parcial sin ficha existente', async () => {
    const service = new ImportadorProposalService(
      {} as ImportadorDraftStore,
      catalogStub,
      new ProposalValidatorService(catalogStub),
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
    );
    const result = await service.ingest(
      draft,
      `\`\`\`json\n${JSON.stringify(validRaw)}\n\`\`\``,
      'msg_1',
      'attributes',
    );
    expect(result.error).toContain('ficha existente');
    expect(result.proposal).toBeNull();
    await expect(
      service.buildGenerationPrompt(draft, 'generate', { scope: 'attributes' }),
    ).rejects.toThrow(/ficha existente/);
  });

  it('actualiza eje sin variantes, orden de variante y presentación principal con historial', async () => {
    const validator = new ProposalValidatorService(catalogStub);
    const validation = validator.validateWithSnapshot(
      {
        version: '1.0',
        product: { name: 'Globos', shortDescription: null, category: null, reason: 'Prueba.' },
        variantAxis: { attributeName: 'Color', reason: 'Eje.' },
        attributes: [],
        variants: [
          {
            name: 'Rojo',
            status: 'proposed',
            differentiators: [{ attribute: 'Color', value: 'Rojo' }],
            reason: 'Visible.',
          },
        ],
        presentations: [
          {
            name: 'Unidad',
            status: 'proposed',
            unitsReference: 1,
            minimum: 1,
            step: 1,
            reason: 'Prueba.',
          },
          {
            name: 'Caja',
            status: 'proposed',
            unitsReference: 10,
            minimum: 10,
            step: 10,
            reason: 'Prueba.',
          },
        ],
        unknowns: [],
      },
      snapshot,
    );
    expect(validation.ok).toBe(true);
    const now = new Date().toISOString();
    const current: ImportadorDraft = {
      ...draft,
      id: 'imp_axis',
      structuredProposal: validation.proposal,
      fichaApproval: {
        status: 'approved',
        currentSnapshotId: 'snap_1',
        approvedFingerprint: 'sha256:old',
        approvedAt: now,
        approvedBy: { idUsuario: 1, email: 'admin@example.test' },
      },
      approvedSnapshots: [],
    };
    const approvalSync = jest.fn();
    const store = {
      get: async () => current,
      appendDecisionHistory: jest.fn(),
      updateStructuredProposal: async (
        _id: string,
        mutator: (
          proposal: NonNullable<ImportadorDraft['structuredProposal']>,
          target: ImportadorDraft,
        ) => void,
      ) => {
        mutator(current.structuredProposal!, current);
        approvalSync();
        return current;
      },
    };
    const service = new ImportadorProposalService(
      store as unknown as ImportadorDraftStore,
      catalogStub,
      validator,
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
      { syncApprovalAfterChange: () => ({}) } as never,
    );

    await expect(
      service.updateVariantAxis('imp_axis', {
        noVariantsConfirmed: true,
        status: 'accepted',
      }),
    ).rejects.toThrow(/variantes activas/);

    const variant = current.structuredProposal!.variants[0];
    await service.updateVariant('imp_axis', variant.id, { order: 3 });
    expect(variant.order).toBe(3);
    expect(variant.status).toBe('edited');

    const presentations = current.structuredProposal!.presentations;
    await service.updatePresentation('imp_axis', presentations[0].id, {
      principal: true,
      order: 2,
    });
    expect(presentations[0].principal).toBe(true);
    expect(presentations[0].order).toBe(2);
    await service.updatePresentation('imp_axis', presentations[1].id, {
      principal: true,
    });
    expect(presentations[0].principal).toBe(false);
    expect(presentations[1].principal).toBe(true);
    expect(store.appendDecisionHistory).toHaveBeenCalled();
  });

  it('permite confirmar explícitamente producto sin variantes', async () => {
    const validator = new ProposalValidatorService(catalogStub);
    const validation = validator.validateWithSnapshot(
      {
        version: '1.0',
        product: { name: 'Globos', shortDescription: null, category: null, reason: 'Prueba.' },
        variantAxis: { attributeName: null, reason: 'Sin variantes.' },
        attributes: [],
        variants: [],
        presentations: [],
        unknowns: [],
      },
      snapshot,
    );
    const current: ImportadorDraft = {
      ...draft,
      id: 'imp_novariants',
      structuredProposal: validation.proposal,
    };
    const store = {
      get: async () => current,
      appendDecisionHistory: jest.fn(),
      updateStructuredProposal: async (
        _id: string,
        mutator: (
          proposal: NonNullable<ImportadorDraft['structuredProposal']>,
          target: ImportadorDraft,
        ) => void,
      ) => {
        mutator(current.structuredProposal!, current);
        return current;
      },
    };
    const service = new ImportadorProposalService(
      store as unknown as ImportadorDraftStore,
      catalogStub,
      validator,
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
    );
    await service.updateVariantAxis('imp_novariants', {
      noVariantsConfirmed: true,
      status: 'accepted',
    });
    expect(current.structuredProposal?.variantAxis.noVariantsConfirmed).toBe(true);
    expect(current.structuredProposal?.variantAxis.status).toBe('accepted');
  });
});

describe('ImportadorProposalService.buildGenerationPrompt', () => {
  it('incluye el catálogo y los productos existentes en el prompt del agente', async () => {
    const service = new ImportadorProposalService(
      {} as ImportadorDraftStore,
      catalogStub,
      new ProposalValidatorService(catalogStub),
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
    );

    const prompt = await service.buildGenerationPrompt(draft, 'generate');

    expect(prompt).toContain('CATÁLOGO Y PRODUCTOS EXISTENTES');
    expect(prompt).toContain('CONTRATO JSON v1.0');
    expect(prompt).toContain('Nombre provisional: Producto');
    expect(prompt).toContain('"brand"');
    expect(prompt).toContain('"description"');
    expect(prompt).toContain('"order"');
    expect(prompt).toContain('"principal"');
    expect(prompt).toContain('noVariantsConfirmed es una decisión humana');
    expect(prompt).toContain('nunca apruebas la ficha');
    expect(prompt).toContain('No inventes información comercial');
    for (const phrase of [
      'categoría hoja activa del catálogo',
      'inmutable una vez creado el producto',
      'única variante automática',
      'atributos y valores existentes y activos del catálogo',
      'compatible con el tipo TEXTO/NUMERO/BOOLEANO',
      'mínimo debe ser múltiplo del salto',
      'una presentación principal activa',
      'códigos de barras',
      'peso',
      'marcas',
      'materiales',
      'dimensiones',
      'capacidades',
      'especificaciones técnicas no proporcionadas',
      'Identifica en unknowns los datos necesarios que no puedan representarse con el contrato v1.0',
    ]) {
      expect(prompt).toContain(phrase);
    }
    expect(prompt).toContain('"version": "1.0"');
  });
});

describe('ImportadorProposalService modos y snapshot seleccionado', () => {
  const selectedSnapshot = {
    idProducto: 42,
    nombre: 'Cortina Metálica 2m x 1m',
    slug: 'cortina-metalica-2m-x-1m',
    estado: 'Activo',
    descripcionCorta: 'Cortina brillante',
    descripcion: 'Descripción original',
    destacado: true,
    rating: '4.5',
    metaTitulo: 'SEO',
    metaDescripcion: 'SEO desc',
    categoria: {
      idCategoria: 22,
      nombre: 'Látex Estándar',
      slug: 'latex-estandar',
      estado: 'Activo',
    },
    atributoPrincipal: {
      idAtributo: 1,
      nombre: 'Color',
      tipo: 'TEXTO' as const,
      unidad: null,
      tipoVisualizacion: 'color',
      estado: 'Activo',
    },
    atributos: [
      {
        idAtributo: 3,
        nombre: 'Material',
        tipo: 'TEXTO' as const,
        unidad: null,
        tipoVisualizacion: 'text',
        valor: 'Látex',
        valorTexto: 'Látex',
        valorNumero: null,
        valorBooleano: null,
        orden: 1,
        estado: 'Activo',
      },
    ],
    variantes: [
      {
        idVariante: 9,
        idValor: 11,
        valor: 'Rojo',
        idMarca: 2,
        marca: 'Party',
        sku: 'GLO-0042-0001',
        codigoBarras: '123',
        peso: '0.10',
        estado: 'Activo',
        inventario: { stockActual: 5, stockMinimo: 1, stockMaximo: 10 },
        imagenes: [],
      },
    ],
    presentaciones: [
      {
        idPresentacion: 7,
        nombre: 'Unidad',
        unidadesReferencia: 1,
        minimo: 1,
        salto: 1,
        principal: true,
        orden: 1,
        estado: 'Activo',
        precios: [
          {
            idPrecio: 99,
            idListaPrecio: 55,
            precioUnitario: '12.5000',
            estado: 'Activo',
          },
        ],
      },
    ],
    listasPrecio: [
      { idListaPrecio: 55, nombre: 'Principal', orden: 0, estado: 'Activo', principal: true },
    ],
    imagenes: [],
    capturadoEn: new Date().toISOString(),
  };

  function makeService() {
    return new ImportadorProposalService(
      {} as ImportadorDraftStore,
      catalogStub,
      new ProposalValidatorService(catalogStub),
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
    );
  }

  it('incluye modo, snapshot y ficha actual en el prompt de generación', async () => {
    const service = makeService();
    const referenceDraft: ImportadorDraft = {
      ...draft,
      workMode: 'reference',
      referenceProduct: selectedSnapshot,
    };
    const first = await service.ingest(
      referenceDraft,
      `\`\`\`json\n${JSON.stringify(validRaw)}\n\`\`\``,
      'msg_1',
    );
    const prompt = await service.buildGenerationPrompt(
      { ...referenceDraft, structuredProposal: first.proposal },
      'generate',
      { instruction: 'Crea uno similar con otro color.' },
    );
    expect(prompt).toContain('[MODO DE TRABAJO: reference');
    expect(prompt).toContain('PRODUCTO DE REFERENCIA — SNAPSHOT DE SOLO LECTURA');
    expect(prompt).toContain('Producto #42: "Cortina Metálica 2m x 1m"');
    expect(prompt).toContain('Datos del snapshot preservados fuera del contrato v1.0');
    expect(prompt).toContain('FICHA ACTUAL DEL BORRADOR');
    expect(prompt).toContain('DECISIONES ACTUALES DEL USUARIO');
    expect(prompt).toContain('Crea uno similar con otro color.');
    expect(prompt).toContain('en reference el producto seleccionado es solo referencia');
    expect(prompt).not.toContain('GLO-0042-0001');
    expect(prompt).not.toContain('12.5000');
  });

  it('construye contexto persistido con modo, snapshot y ediciones visuales actuales', () => {
    const service = makeService();
    const validator = new ProposalValidatorService(catalogStub);
    const validated = validator.validateWithSnapshot(validRaw, snapshot);
    expect(validated.ok).toBe(true);
    const proposal = validated.proposal!;
    proposal.product.editedName = 'Nombre editado en editor visual';
    proposal.product.status = 'edited';
    proposal.product.category.status = 'accepted';

    const context = service.buildDraftContext({
      ...draft,
      workMode: 'existing-copy',
      originalProduct: selectedSnapshot,
      structuredProposal: proposal,
    });

    expect(context).toContain('[MODO DE TRABAJO: existing-copy');
    expect(context).toContain('COPIA LOCAL y editable');
    expect(context).toContain('PRODUCTO ORIGINAL (COPIA EDITABLE)');
    expect(context).toContain('Producto #42: "Cortina Metálica 2m x 1m"');
    expect(context).toContain('FICHA ACTUAL DEL BORRADOR');
    expect(context).toContain('Nombre editado en editor visual');
    expect(context).toContain('Producto [edited;');
    expect(context).toContain('Color');
  });

  it('incluye el contrato y las reglas en el contexto de mensajes libres del chat', () => {
    const service = makeService();
    const context = service.buildUserMessageContext({
      ...draft,
      workMode: 'existing-copy',
      originalProduct: selectedSnapshot,
    });

    expect(context).toContain('[MODO DE TRABAJO: existing-copy');
    expect(context).toContain('PRODUCTO ORIGINAL (COPIA EDITABLE)');
    expect(context).toContain('[INSTRUCCIONES PARA RESPONDER DESDE EL CHAT]');
    expect(context).toContain('CONTRATO JSON v1.0');
    expect(context).toContain('"version": "1.0"');
    expect(context).toContain('"differentiators"');
    expect(context).toContain('product debe incluir name, shortDescription, category y reason');
    expect(context).toContain('cada variant debe incluir name, reason y al menos un differentiator');
    expect(context).toContain('cada presentation debe incluir name, unitsReference, minimum, step y reason');
    expect(context).toContain('El catálogo activo (categorías hoja, atributos y valores) se incluye en este mismo mensaje');
    expect(context).toContain('nunca afirmes que no se recibió el catálogo');
    expect(context).toContain('Aluminio/Foil');
    expect(context).toContain('No propongas atributos existentes con value null');
    expect(context).toContain('REGLAS:');
    expect(context).toContain('No inventes atributos ni valores nuevos');
    expect(context).toContain('FICHA ACTUAL DEL BORRADOR');
  });

  it('protege una decisión humana accepted cuando llega una propuesta distinta', async () => {
    const service = makeService();
    const validator = new ProposalValidatorService(catalogStub);
    const validated = validator.validateWithSnapshot(validRaw, snapshot);
    expect(validated.ok).toBe(true);
    const existing = validated.proposal!;
    existing.product.name = 'Nombre aceptado por humano';
    existing.product.status = 'accepted';

    const result = await service.ingest(
      {
        ...draft,
        workMode: 'existing-copy',
        originalProduct: selectedSnapshot,
        structuredProposal: existing,
      },
      `\`\`\`json\n${JSON.stringify({
        ...validRaw,
        product: {
          name: 'Nombre propuesto por agente',
          shortDescription: null,
          category: null,
          reason: 'Cambio propuesto.',
        },
      })}\n\`\`\``,
      'msg_2',
    );

    expect(result.error).toBeNull();
    expect(result.proposal?.product.name).toBe('Nombre aceptado por humano');
    expect(result.proposal?.product.status).toBe('accepted');
    expect(result.proposal?.product.mergeStatus).toBe('conflict');
    expect(result.proposal?.product.pendingSuggestion?.name).toBe(
      'Nombre propuesto por agente',
    );
    expect(result.warnings.join(' ')).toContain('se conservó tu decisión');
  });

  it('aplica y descarta sugerencias pendientes de variante, presentación y eje', async () => {
    const validator = new ProposalValidatorService(catalogStub);
    const validated = validator.validateWithSnapshot(
      {
        ...validRaw,
        variants: [
          {
            name: 'Rojo',
            status: 'proposed',
            differentiators: [{ attribute: 'Color', value: 'Rojo' }],
            reason: 'Variante.',
          },
        ],
        presentations: [
          {
            name: 'Unidad',
            status: 'proposed',
            unitsReference: 1,
            minimum: 1,
            step: 1,
            reason: 'Presentación.',
          },
        ],
      },
      snapshot,
    );
    expect(validated.ok).toBe(true);
    const current: ImportadorDraft = {
      ...draft,
      id: 'imp_pending',
      workMode: 'existing-copy',
      originalProduct: selectedSnapshot,
      structuredProposal: validated.proposal,
    };
    const proposal = current.structuredProposal!;
    proposal.product.status = 'accepted';
    proposal.variantAxis.status = 'accepted';
    proposal.variantAxis.pendingSuggestion = {
      attributeName: 'Color',
      noVariantsConfirmed: false,
      reason: 'Sugerencia de eje.',
    };
    proposal.variants[0].status = 'accepted';
    proposal.variants[0].pendingSuggestion = {
      name: 'Rojo intenso',
      differentiators: [
        {
          attribute: 'Color',
          value: 'Rojo',
          attributeExists: true,
          valueExists: true,
          catalogAttributeId: 1,
          catalogValueId: 11,
          typeMismatch: false,
        },
      ],
      reason: 'Sugerencia de variante.',
      order: 2,
    };
    proposal.presentations[0].status = 'accepted';
    proposal.presentations[0].pendingSuggestion = {
      name: 'Caja x 12',
      unitsReference: 12,
      minimum: 12,
      step: 12,
      order: 2,
      principal: true,
      reason: 'Sugerencia de presentación.',
    };
    const store = {
      get: jest.fn(async () => current),
      appendDecisionHistory: jest.fn(),
      updateStructuredProposal: jest.fn(
        async (
          _id: string,
          mutator: (draftProposal: typeof proposal, target: ImportadorDraft) => void,
        ) => {
          mutator(current.structuredProposal!, current);
          return current;
        },
      ),
    };
    const withStore = new ImportadorProposalService(
      store as unknown as ImportadorDraftStore,
      catalogStub,
      validator,
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
    );

    await withStore.updateVariantAxis('imp_pending', { usePendingSuggestion: true });
    expect(current.structuredProposal?.variantAxis.pendingSuggestion).toBeNull();
    expect(current.structuredProposal?.variantAxis.status).toBe('edited');

    await withStore.updateVariant('imp_pending', proposal.variants[0].id, {
      usePendingSuggestion: true,
    });
    expect(proposal.variants[0].pendingSuggestion).toBeNull();
    expect(proposal.variants[0].status).toBe('edited');
    expect(proposal.variants[0].name).toBe('Rojo intenso');
    expect(proposal.variants[0].order).toBe(2);

    await withStore.updatePresentation('imp_pending', proposal.presentations[0].id, {
      usePendingSuggestion: true,
    });
    expect(proposal.presentations[0].pendingSuggestion).toBeNull();
    expect(proposal.presentations[0].status).toBe('edited');
    expect(proposal.presentations[0].name).toBe('Caja x 12');
    expect(proposal.presentations[0].principal).toBe(true);

    proposal.variants[0].pendingSuggestion = {
      name: 'Otra',
      differentiators: [],
      reason: 'Descartar.',
    };
    await withStore.updateVariant('imp_pending', proposal.variants[0].id, {
      dismissPendingSuggestion: true,
    });
    expect(proposal.variants[0].pendingSuggestion).toBeNull();
    expect(proposal.variants[0].name).toBe('Rojo intenso');

    proposal.presentations[0].pendingSuggestion = {
      name: 'Otra presentación',
      unitsReference: 1,
      minimum: 1,
      step: 1,
      reason: 'Descartar.',
    };
    await withStore.updatePresentation('imp_pending', proposal.presentations[0].id, {
      dismissPendingSuggestion: true,
    });
    expect(proposal.presentations[0].pendingSuggestion).toBeNull();
    expect(proposal.presentations[0].name).toBe('Caja x 12');
  });
});

describe('ImportadorProposalService.buildGenerationPrompt parcial', () => {
  it('incluye alcance e instrucción en el prompt', async () => {
    const service = new ImportadorProposalService(
      {} as ImportadorDraftStore,
      catalogStub,
      new ProposalValidatorService(catalogStub),
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
    );
    const first = await service.ingest(
      draft,
      `\`\`\`json\n${JSON.stringify(validRaw)}\n\`\`\``,
      'msg_1',
    );
    const prompt = await service.buildGenerationPrompt(
      { ...draft, structuredProposal: first.proposal },
      'generate',
      { scope: 'presentations', instruction: 'Solo cajas de 10 y 50.' },
    );
    expect(prompt).toContain('ALCANCE DE REGENERACIÓN: presentations');
    expect(prompt).toContain('Solo cajas de 10 y 50.');
    await expect(
      service.buildGenerationPrompt(draft, 'generate', { scope: 'bogus' as never }),
    ).rejects.toThrow(/inválida/);
  });
});

describe('ImportadorProposalService.createCustomAttribute', () => {
  it('agrega un atributo secundario nuevo marcado como no existente y confirmado', async () => {
    const draftConPropuesta: ImportadorDraft = {
      ...draft,
      structuredProposal: null,
      decisionHistory: [],
    };
    const storeStub = {
      async mutate(_id: string, fn: (target: ImportadorDraft) => void) {
        fn(draftConPropuesta);
        return draftConPropuesta;
      },
      appendDecisionHistory(target: ImportadorDraft, entry: Record<string, unknown>) {
        (target.decisionHistory as unknown[]).push({ id: 'h1', at: new Date().toISOString(), ...entry });
      },
    } as unknown as ImportadorDraftStore;
    const service = new ImportadorProposalService(
      storeStub,
      catalogStub,
      new ProposalValidatorService(catalogStub),
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
    );
    await service.createCustomAttribute('imp_test', {
      name: 'Flotante',
      value: true,
      type: 'BOOLEANO',
      reason: 'Dato del proveedor',
    });
    const attribute = draftConPropuesta.structuredProposal?.attributes[0];
    expect(attribute?.name).toBe('Flotante');
    expect(attribute?.value).toBe(true);
    expect(attribute?.type).toBe('BOOLEANO');
    expect(attribute?.attributeExists).toBe(false);
    expect(attribute?.status).toBe('edited');
  });

  it('reutiliza un atributo del catálogo si el nombre ya existe', async () => {
    const draftConPropuesta: ImportadorDraft = {
      ...draft,
      structuredProposal: null,
      decisionHistory: [],
    };
    const storeStub = {
      async mutate(_id: string, fn: (target: ImportadorDraft) => void) {
        fn(draftConPropuesta);
        return draftConPropuesta;
      },
      appendDecisionHistory() {},
    } as unknown as ImportadorDraftStore;
    const service = new ImportadorProposalService(
      storeStub,
      catalogStub,
      new ProposalValidatorService(catalogStub),
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
    );
    await service.createCustomAttribute('imp_test', {
      name: 'material',
      value: 'Látex',
      type: 'TEXTO',
    });
    const attribute = draftConPropuesta.structuredProposal?.attributes[0];
    expect(attribute?.name).toBe('Material');
    expect(attribute?.attributeExists).toBe(true);
    expect(attribute?.valueExists).toBe(true);
    expect(attribute?.catalogAttributeId).toBe(3);
  });
});

describe('ImportadorProposalService categoría nueva y aceptar todo', () => {
  const rawCompleto = {
    version: '1.0',
    product: {
      name: 'Globo Rojo',
      shortDescription: 'Globo rojo de látex.',
      description: 'Globo rojo de látex para decoración de fiestas.',
      category: { name: 'Látex Estándar', slug: 'latex-estandar', reason: 'Categoría existente.' },
      reason: 'Datos del usuario.',
    },
    variantAxis: { attributeName: 'Color', reason: 'Eje.' },
    attributes: [
      { name: 'Material', value: 'Látex', type: 'TEXTO', status: 'proposed', confidence: 'high', source: 'user_input', reason: 'Dato del usuario.' },
    ],
    variants: [
      { name: 'Rojo', differentiators: [{ attribute: 'Color', value: 'Rojo' }], reason: 'Variante.', status: 'proposed' },
    ],
    presentations: [
      { name: 'Unidad', unitsReference: 1, minimum: 1, step: 1, principal: true, reason: 'Venta por unidad.', status: 'proposed' },
    ],
    unknowns: [],
  };

  function servicioConStore(target: ImportadorDraft) {
    const storeStub = {
      async get() { return target; },
      async mutate(_id: string, fn: (d: ImportadorDraft) => void) { fn(target); return target; },
      async updateStructuredProposal(_id: string, fn: (p: never, d: ImportadorDraft) => void) {
        fn(target.structuredProposal as never, target);
        return target;
      },
      appendDecisionHistory(d: ImportadorDraft, entry: Record<string, unknown>) {
        (d.decisionHistory as unknown[]).push({ id: 'h1', at: new Date().toISOString(), ...entry });
      },
    } as unknown as ImportadorDraftStore;
    return new ImportadorProposalService(
      storeStub,
      catalogStub,
      new ProposalValidatorService(catalogStub),
      new ProposalMergeService(),
      new ProposalStateValidatorService(catalogStub),
    );
  }

  it('propone una categoría nueva confirmada y le asigna slug', async () => {
    const target: ImportadorDraft = { ...draft, structuredProposal: null, decisionHistory: [] };
    const service = servicioConStore(target);
    const ingested = await service.ingest(
      target,
      `\`\`\`json\n${JSON.stringify(rawCompleto)}\n\`\`\``,
      'msg_1',
    );
    target.structuredProposal = ingested.proposal;
    await service.updateCategory('imp_test', { name: 'Categoría Nueva', idCategoriaPadre: null });
    const category = target.structuredProposal?.product.category;
    expect(category?.exists).toBe(false);
    expect(category?.idCategoria).toBeNull();
    expect(category?.name).toBe('Categoría Nueva');
    expect(category?.slug).toBe('categoria-nueva');
    expect(category?.status).toBe('edited');
  });

  it('acepta todas las secciones válidas de una sola vez y conserva rechazados', async () => {
    const target: ImportadorDraft = { ...draft, structuredProposal: null, decisionHistory: [] };
    const service = servicioConStore(target);
    const ingested = await service.ingest(
      target,
      `\`\`\`json\n${JSON.stringify(rawCompleto)}\n\`\`\``,
      'msg_1',
    );
    target.structuredProposal = ingested.proposal;
    const rejectedAttr = {
      ...target.structuredProposal!.attributes[0],
      id: 'attr_rechazado',
      name: 'Material',
      status: 'rejected' as const,
    };
    target.structuredProposal!.attributes.push(rejectedAttr);
    await service.acceptAll('imp_test');
    const p = target.structuredProposal!;
    expect(p.product.status).toBe('accepted');
    expect(p.product.category.status).toBe('accepted');
    expect(p.variantAxis.status).toBe('accepted');
    expect(p.attributes[0].status).toBe('accepted');
    expect(p.attributes[1].status).toBe('rejected');
    expect(p.variants[0].status).toBe('accepted');
    expect(p.presentations[0].status).toBe('accepted');
  });
});
