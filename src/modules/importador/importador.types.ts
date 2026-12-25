export type ImportadorDraftStatus = 'idle' | 'thinking' | 'error';

export type ImportadorWorkMode = 'new' | 'reference' | 'existing-copy';

export interface ImportadorProductOption {
  idProducto: number;
  nombre: string;
  slug: string;
  categoria: {
    idCategoria: number;
    nombre: string;
    slug: string;
  };
  atributoPrincipal: string | null;
}

export interface ImportadorSnapshotCategory {
  idCategoria: number;
  nombre: string;
  slug: string;
  estado: string;
}

export interface ImportadorSnapshotAttributeCatalog {
  idAtributo: number;
  nombre: string;
  tipo: ProposalType;
  unidad: string | null;
  tipoVisualizacion: string;
  estado: string;
}

export interface ImportadorSnapshotSecondaryAttribute {
  idAtributo: number;
  nombre: string;
  tipo: ProposalType;
  unidad: string | null;
  tipoVisualizacion: string;
  valor: ProposalValue;
  valorTexto: string | null;
  valorNumero: string | null;
  valorBooleano: boolean | null;
  orden: number;
  estado: string;
}

export interface ImportadorSnapshotImage {
  idImagen: number;
  url: string;
  principal: boolean;
  ordenImagen: number;
  estado: string;
}

export interface ImportadorSnapshotInventory {
  stockActual: number;
  stockMinimo: number;
  stockMaximo: number | null;
}

export interface ImportadorSnapshotVariant {
  idVariante: number;
  idValor: number | null;
  valor: string | null;
  idMarca: number | null;
  marca: string | null;
  sku: string;
  codigoBarras: string | null;
  peso: string | null;
  estado: string;
  inventario: ImportadorSnapshotInventory | null;
  imagenes: ImportadorSnapshotImage[];
}

export interface ImportadorSnapshotPresentationPrice {
  idPrecio: number;
  idListaPrecio: number;
  precioComercial?: string;
  precioUnitario: string;
  estado: string;
}

export interface ImportadorSnapshotPresentation {
  idPresentacion: number;
  nombre: string;
  unidadesReferencia: number;
  minimo: number;
  salto: number;
  principal: boolean;
  orden: number;
  estado: string;
  precios: ImportadorSnapshotPresentationPrice[];
}

export interface ImportadorSnapshotPriceList {
  idListaPrecio: number;
  nombre: string;
  orden: number;
  estado: string;
  principal: boolean;
}

/**
 * Snapshot de solo lectura del producto original. Incluye tanto los campos
 * compatibles con StructuredProposal v1.0 como los datos preservados fuera
 * del contrato (precios, stock, SKU, imágenes, SEO, etc.).
 */
export interface ImportadorProductSnapshot {
  idProducto: number;
  nombre: string;
  slug: string;
  estado: string;
  descripcionCorta: string | null;
  descripcion: string | null;
  destacado: boolean;
  rating: string | null;
  metaTitulo: string | null;
  metaDescripcion: string | null;
  categoria: ImportadorSnapshotCategory;
  atributoPrincipal: ImportadorSnapshotAttributeCatalog | null;
  atributos: ImportadorSnapshotSecondaryAttribute[];
  variantes: ImportadorSnapshotVariant[];
  presentaciones: ImportadorSnapshotPresentation[];
  listasPrecio: ImportadorSnapshotPriceList[];
  imagenes: ImportadorSnapshotImage[];
  capturadoEn: string;
}

export type ImportadorMessageRole = 'user' | 'assistant' | 'system';

export interface ImportadorAttachment {
  id: string;
  originalName: string;
  mime: string;
  size: number;
  storedName: string;
  createdAt: string;
}

export interface ImportadorMessage {
  id: string;
  role: ImportadorMessageRole;
  text: string;
  createdAt: string;
  attachmentIds: string[];
  runId?: string;
  error?: string | null;
}

export interface ImportadorProposal {
  id: string;
  text: string;
  createdAt: string;
}

export type ProposalSchemaVersion = '1.0';
export type ProposalStatus =
  | 'proposed'
  | 'accepted'
  | 'rejected'
  | 'edited'
  | 'needs_confirmation';
export type ProposalConfidence = 'high' | 'medium' | 'low' | 'unknown';
export type ProposalSource =
  | 'user_input'
  | 'image_analysis'
  | 'catalog'
  | 'agent_inference';
export type ProposalType = 'TEXTO' | 'NUMERO' | 'BOOLEANO' | 'unknown';
export type ProposalMergeStatus = 'new' | 'updated' | 'conflict' | 'unchanged';
export type ProposalValue = string | number | boolean | null;
export type ProposalRegenerationScope =
  | 'all'
  | 'product'
  | 'attributes'
  | 'variants'
  | 'colors'
  | 'presentations';
export type ProposalQuality =
  | 'inferred'
  | 'suggested'
  | 'accepted'
  | 'edited'
  | 'rejected';

export interface ProposalCategorySuggestion {
  name: string | null;
  slug: string | null;
  idCategoria: number | null;
  idCategoriaPadre?: number | null;
  parentName?: string | null;
  reason: string | null;
}

export interface ProposalCategory {
  name: string | null;
  slug: string | null;
  idCategoria: number | null;
  /** Solo para categorias nuevas propuestas: padre activo elegido o null (raiz). */
  idCategoriaPadre?: number | null;
  parentName?: string | null;
  exists: boolean;
  status: ProposalStatus;
  mergeStatus: ProposalMergeStatus;
  reason: string | null;
  dependency: ProposalCategoryDependency | null;
  source?: ProposalSource;
  pendingSuggestion?: ProposalCategorySuggestion | null;
}

export interface ProposalCategoryDependency {
  attributeName: string;
  expectedValue: string;
  satisfied: boolean;
  reason: string;
}

export interface ProposalProductSuggestion {
  name: string | null;
  shortDescription: string | null;
  brand?: string | null;
  description?: string | null;
  category: ProposalCategory;
  reason: string;
}

export interface ProposalProduct {
  name: string | null;
  shortDescription: string | null;
  editedName: string | null;
  editedShortDescription: string | null;
  brand?: string | null;
  editedBrand?: string | null;
  description?: string | null;
  editedDescription?: string | null;
  source?: ProposalSource;
  confidence?: ProposalConfidence;
  category: ProposalCategory;
  reason: string;
  status: ProposalStatus;
  mergeStatus: ProposalMergeStatus;
  pendingSuggestion: ProposalProductSuggestion | null;
}

export interface ProposalVariantAxisSuggestion {
  attributeName: string | null;
  noVariantsConfirmed: boolean;
  reason: string;
}

export interface ProposalVariantAxis {
  attributeName: string | null;
  attributeExists: boolean;
  catalogAttributeId: number | null;
  noVariantsConfirmed?: boolean;
  source?: ProposalSource;
  confidence?: ProposalConfidence;
  reason: string;
  status: ProposalStatus;
  mergeStatus: ProposalMergeStatus;
  pendingSuggestion?: ProposalVariantAxisSuggestion | null;
}

export interface ProposalAttribute {
  id: string;
  name: string;
  value: ProposalValue;
  type: ProposalType;
  status: ProposalStatus;
  confidence: ProposalConfidence;
  source: ProposalSource;
  reason: string;
  existing: boolean;
  attributeExists: boolean;
  valueExists: boolean;
  attributeActive: boolean;
  valueActive: boolean;
  catalogAttributeId: number | null;
  catalogValueId: number | null;
  catalogAttributeName: string | null;
  typeMismatch: boolean;
  editedName: string | null;
  editedValue: ProposalValue;
  pendingSuggestion: ProposalAttributeSuggestion | null;
  mergeStatus: ProposalMergeStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ProposalAttributeSuggestion {
  name: string;
  value: ProposalValue;
  type: ProposalType;
  reason: string;
  confidence: ProposalConfidence;
  source: ProposalSource;
}

export interface ProposalDifferentiator {
  attribute: string;
  value: ProposalValue;
  attributeExists: boolean;
  valueExists: boolean;
  catalogAttributeId: number | null;
  catalogValueId: number | null;
  typeMismatch: boolean;
}

export interface ProposalVariantSuggestion {
  name: string;
  differentiators: ProposalDifferentiator[];
  reason: string;
  order?: number;
}

export interface ProposalVariant {
  id: string;
  name: string;
  differentiators: ProposalDifferentiator[];
  reason: string;
  status: ProposalStatus;
  mergeStatus: ProposalMergeStatus;
  complete: boolean;
  missing: string[];
  editedName: string | null;
  editedDifferentiators: ProposalDifferentiator[] | null;
  pendingSuggestion: ProposalVariantSuggestion | null;
  order?: number;
  source?: ProposalSource;
  confidence?: ProposalConfidence;
  createdAt: string;
  updatedAt: string;
}

export interface ProposalPresentationSuggestion {
  name: string;
  unitsReference: number | null;
  minimum: number | null;
  step: number | null;
  order?: number;
  principal?: boolean;
  reason: string;
}

export interface ProposalPresentation {
  id: string;
  name: string;
  unitsReference: number | null;
  minimum: number | null;
  step: number | null;
  reason: string;
  status: ProposalStatus;
  mergeStatus: ProposalMergeStatus;
  complete: boolean;
  missing: string[];
  order?: number;
  principal?: boolean;
  source?: ProposalSource;
  confidence?: ProposalConfidence;
  pendingSuggestion?: ProposalPresentationSuggestion | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProposalUnknown {
  id: string;
  field: string;
  reason: string;
  status: 'unknown' | 'needs_confirmation';
  relatedFields: string[];
}

export interface ProposalValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
  checkedAt: string;
}

export interface ProposalDecisionHistoryEntry {
  id: string;
  at: string;
  action: string;
  section: string;
  entityId?: string | null;
  status?: ProposalStatus | string | null;
  detail?: string | null;
}

export interface FichaApprovalActor {
  idUsuario: number;
  email: string;
}

export interface FichaApprovalState {
  status: 'not_approved' | 'approved' | 'outdated';
  currentSnapshotId: string | null;
  approvedFingerprint: string | null;
  approvedAt: string | null;
  approvedBy: FichaApprovalActor | null;
}

export interface FichaSnapshot {
  id: string;
  preparationId: string;
  version: number;
  fingerprint: string;
  createdAt: string;
  approvedBy: FichaApprovalActor;
  status: 'approved';
  ficha: StructuredProposal;
  /** Datos canónicos usados para calcular el fingerprint. */
  canonicalData: unknown;
}

export type FichaQualityCounts = Record<ProposalQuality, number>;

export interface FichaQualityItem {
  key: string;
  section:
    | 'product'
    | 'category'
    | 'variantAxis'
    | 'attributes'
    | 'variants'
    | 'presentations'
    | 'unknowns';
  entityId: string | null;
  label: string;
  quality: ProposalQuality;
  source: ProposalSource | null;
  reason: string | null;
  status: string;
}

export interface FichaQualitySummary {
  counts: FichaQualityCounts;
  items: FichaQualityItem[];
  hasInferred: boolean;
  hasSuggested: boolean;
}

export interface FichaCompleteness {
  status: 'incomplete' | 'complete';
  missing: string[];
  blockers: string[];
  critical: {
    productName: boolean;
    category: boolean;
    variantAxis: boolean;
    variants: boolean;
    presentations: boolean;
  };
}

export interface FichaApprovalInfo {
  status: 'not_approved' | 'approved' | 'outdated';
  currentFingerprint: string | null;
  snapshotId: string | null;
  approvedFingerprint: string | null;
  approvedAt: string | null;
  approvedBy: FichaApprovalActor | null;
  canApprove: boolean;
  blockingReasons: string[];
}

export interface FichaPreparationState {
  status: 'draft' | 'ready_for_approval' | 'approved' | 'outdated';
  hasProposal: boolean;
  isEditable: boolean;
}

export interface FichaState {
  completeness: FichaCompleteness;
  quality: FichaQualitySummary;
  approval: FichaApprovalInfo;
  preparation: FichaPreparationState;
}

export interface StructuredProposal {
  schemaVersion: ProposalSchemaVersion;
  generatedAt: string;
  sourceMessageId: string | null;
  product: ProposalProduct;
  variantAxis: ProposalVariantAxis;
  attributes: ProposalAttribute[];
  variants: ProposalVariant[];
  presentations: ProposalPresentation[];
  unknowns: ProposalUnknown[];
  validation: ProposalValidation;
}

export interface ImportadorProposalMeta {
  schemaVersion: string;
  lastGeneratedAt: string | null;
  lastSourceMessageId: string | null;
  lastError: string | null;
  lastWarnings: string[];
  attempts: number;
}

export interface ImportadorDraft {
  id: string;
  name: string;
  initialMessage: string;
  workMode: ImportadorWorkMode;
  referenceProduct: ImportadorProductSnapshot | null;
  originalProduct: ImportadorProductSnapshot | null;
  status: ImportadorDraftStatus;
  createdAt: string;
  updatedAt: string;
  revision: number;
  sessionId: string | null;
  sessionAgent: string;
  sessionModel: string;
  sessionRebuilt: boolean;
  messages: ImportadorMessage[];
  attachments: ImportadorAttachment[];
  proposals: ImportadorProposal[];
  structuredProposal: StructuredProposal | null;
  proposalMeta: ImportadorProposalMeta;
  fichaApproval: FichaApprovalState;
  approvedSnapshots: FichaSnapshot[];
  decisionHistory: ProposalDecisionHistoryEntry[];
  activeRunId: string | null;
  lastError: string | null;
  publishedProductId?: number | null;
  publishedAt?: string | null;
  publishedBy?: string | null;
}

export interface ImportadorDraftView extends ImportadorDraft {
  fichaState: FichaState;
}

export interface ImportadorDraftSummary {
  id: string;
  name: string;
  status: ImportadorDraftStatus;
  workMode?: ImportadorWorkMode;
  selectedProductName?: string | null;
  publishedProductId?: number | null;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  attachmentCount: number;
  hasSession: boolean;
  approvalStatus?: FichaApprovalState['status'];
}

export interface ImportadorRun {
  id: string;
  draftId: string;
  status: 'running' | 'done' | 'error' | 'cancelled';
  startedAt: string;
  finishedAt: string | null;
  error: string | null;
}

export interface OpenCodeStatus {
  enabled: boolean;
  managed: boolean;
  connected: boolean;
  starting: boolean;
  version: string | null;
  agent: string;
  model: string;
  modelAvailable: boolean;
  vision: boolean;
  workspaceName: string;
  lastError: string | null;
}
