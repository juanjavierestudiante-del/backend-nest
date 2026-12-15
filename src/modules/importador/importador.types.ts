export type ImportadorDraftStatus = 'idle' | 'thinking' | 'error';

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

export interface ProposalCategory {
  name: string | null;
  slug: string | null;
  idCategoria: number | null;
  exists: boolean;
  status: ProposalStatus;
  mergeStatus: ProposalMergeStatus;
  reason: string | null;
  dependency: ProposalCategoryDependency | null;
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
  category: ProposalCategory;
  reason: string;
}

export interface ProposalProduct {
  name: string | null;
  shortDescription: string | null;
  editedName: string | null;
  editedShortDescription: string | null;
  category: ProposalCategory;
  reason: string;
  status: ProposalStatus;
  mergeStatus: ProposalMergeStatus;
  pendingSuggestion: ProposalProductSuggestion | null;
}

export interface ProposalVariantAxis {
  attributeName: string | null;
  attributeExists: boolean;
  catalogAttributeId: number | null;
  reason: string;
  status: ProposalStatus;
  mergeStatus: ProposalMergeStatus;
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
  createdAt: string;
  updatedAt: string;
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
  activeRunId: string | null;
  lastError: string | null;
}

export interface ImportadorDraftSummary {
  id: string;
  name: string;
  status: ImportadorDraftStatus;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  attachmentCount: number;
  hasSession: boolean;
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
