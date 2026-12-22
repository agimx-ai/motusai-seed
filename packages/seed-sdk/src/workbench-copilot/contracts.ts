export type WorkbenchCopilotExecutionMode = 'desktop' | 'workmate_org' | 'workmate_cross_org';

export type WorkbenchCopilotModelProtocol = 'openai' | 'anthropic';

export interface WorkbenchCopilotModelConfig {
  protocol: WorkbenchCopilotModelProtocol;
  baseUrl: string;
  apiKey: string;
  modelId: string;
  thinking?: string | null;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

export interface WorkbenchCopilotFieldSummary {
  name: string;
  type: string;
  label?: string;
  required?: boolean;
  description?: string;
  enumValues?: string[];
  masked?: boolean;
}

export interface WorkbenchCopilotCollectionSummary {
  key: string;
  name: string;
  description?: string;
  fields: WorkbenchCopilotFieldSummary[];
  rowCountHint?: number;
}

export interface WorkbenchCopilotDatasetSummary {
  datasetId: string;
  name: string;
  description?: string;
  fields?: WorkbenchCopilotFieldSummary[];
}

export interface WorkbenchCopilotFunctionActionSummary {
  name: string;
  description?: string;
  executionMode?: string;
  inputSchema?: Record<string, unknown>;
}

export interface WorkbenchCopilotFunctionSummary {
  slug: string;
  name: string;
  description?: string;
  actions?: WorkbenchCopilotFunctionActionSummary[];
}

export interface WorkbenchCopilotActionSummary {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

export interface WorkbenchCopilotPersona {
  name?: string;
  badge?: string;
  instructions?: string;
}

export interface WorkbenchCopilotCallerInfo {
  userId?: string;
  name?: string;
  orgId?: string;
  orgName?: string;
  isOwner?: boolean;
}

export interface WorkbenchCopilotOwnerInfo {
  userId?: string;
  name?: string;
  orgName?: string;
}

export interface WorkbenchCopilotContext {
  workbenchId: string;
  workbenchName: string;
  description?: string;
  mode: WorkbenchCopilotExecutionMode;
  /** When true, mutation/receipt proposal tools are hard-disabled (query & analysis only). */
  readOnly?: boolean;
  caller?: WorkbenchCopilotCallerInfo;
  owner?: WorkbenchCopilotOwnerInfo;
  boundDatasets?: string[];
  agentsMd?: string | null;
  copilotPersona?: WorkbenchCopilotPersona | null;
  collections?: WorkbenchCopilotCollectionSummary[];
  datasets?: WorkbenchCopilotDatasetSummary[];
  functions?: WorkbenchCopilotFunctionSummary[];
  dataCatalogMd?: string;
  registeredActions?: WorkbenchCopilotActionSummary[];
  liveUiContext?: Record<string, unknown>;
  ddl?: string[];
  currentTimeIso?: string;
}

export interface WorkbenchCopilotHistoryMessage {
  role: 'user' | 'assistant';
  senderName?: string;
  content: string;
  createdAt?: string;
}

export interface WorkbenchCopilotFilter {
  field: string;
  op:
    | 'eq'
    | 'neq'
    | 'gt'
    | 'gte'
    | 'lt'
    | 'lte'
    | 'in'
    | 'not_in'
    | 'contains'
    | 'not_contains'
    | 'starts_with'
    | 'between'
    | 'is_null'
    | 'is_not_null';
  value?: unknown;
}

export interface WorkbenchCopilotSort {
  field: string;
  direction?: 'asc' | 'desc';
}

export interface WorkbenchCopilotCollectionQueryInput {
  collection: string;
  filters?: WorkbenchCopilotFilter[];
  search?: string;
  sort?: WorkbenchCopilotSort[];
  page?: number;
  pageSize?: number;
}

export interface WorkbenchCopilotCollectionQueryResult {
  collection: string;
  rows: Array<Record<string, unknown>>;
  total: number;
  page: number;
  pageSize: number;
  hasMore: boolean;
  maskedFields?: string[];
}

export interface WorkbenchCopilotDatasetQueryInput {
  datasetId: string;
  select?: string[];
  filters?: WorkbenchCopilotFilter[];
  search?: { text: string; fields?: string[] };
  groupBy?: string[];
  metrics?: Array<{ as: string; fn: 'count' | 'count_distinct' | 'sum' | 'avg' | 'min' | 'max'; field?: string }>;
  sort?: WorkbenchCopilotSort[];
  page?: number;
  pageSize?: number;
}

export interface WorkbenchCopilotDatasetQueryResult {
  datasetId: string;
  rows: Array<Record<string, unknown>>;
  total?: number | null;
  hasMore?: boolean;
  maskedFields?: string[];
}

export interface WorkbenchCopilotFunctionInvokeInput {
  slug: string;
  action?: string;
  input?: Record<string, unknown>;
}

export interface WorkbenchCopilotMutationDiffItem {
  field: string;
  label?: string;
  before: unknown;
  after: unknown;
}

export type WorkbenchCopilotMutationOperation = 'create' | 'update' | 'delete' | 'function_call';

export interface WorkbenchCopilotMutationProposalInput {
  operation: WorkbenchCopilotMutationOperation;
  collection?: string;
  recordId?: string;
  matchField?: string;
  matchValue?: unknown;
  patch?: Record<string, unknown>;
  functionSlug?: string;
  functionAction?: string;
  functionInput?: Record<string, unknown>;
  summary: string;
  reason?: string;
}

export interface WorkbenchCopilotMutationProposal {
  operation: WorkbenchCopilotMutationOperation;
  collection: string;
  recordId?: string | null;
  recordLabel?: string | null;
  functionSlug?: string | null;
  functionAction?: string | null;
  functionInput?: Record<string, unknown> | null;
  summary: string;
  reason?: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  patch?: Record<string, unknown> | null;
  changes: WorkbenchCopilotMutationDiffItem[];
  impactSummary?: string;
}

export interface WorkbenchCopilotHostAdapter {
  getContext(): Promise<WorkbenchCopilotContext>;
  queryCollection(input: WorkbenchCopilotCollectionQueryInput): Promise<WorkbenchCopilotCollectionQueryResult>;
  queryDataset?(input: WorkbenchCopilotDatasetQueryInput): Promise<WorkbenchCopilotDatasetQueryResult>;
  invokeFunction?(input: WorkbenchCopilotFunctionInvokeInput): Promise<unknown>;
  prepareMutationProposal?(
    input: WorkbenchCopilotMutationProposalInput,
  ): Promise<WorkbenchCopilotMutationProposal>;
}

export interface WorkbenchCopilotToolCallRecord {
  name: string;
  arguments: Record<string, unknown>;
  ok: boolean;
  error?: string;
}

export interface WorkbenchCopilotTurnResult {
  kind: 'reply' | 'receipt_request';
  replyText: string;
  mutationProposal?: WorkbenchCopilotMutationProposal | null;
  toolCalls: WorkbenchCopilotToolCallRecord[];
  redactionSummary: {
    applied: boolean;
    maskedFields: string[];
  };
  modelUsed?: string;
}

export interface WorkbenchCopilotToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface WorkbenchCopilotLlmToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface WorkbenchCopilotImageAttachment {
  mimeType: string;
  dataBase64: string;
  filename?: string;
}

export interface WorkbenchCopilotLlmMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  images?: WorkbenchCopilotImageAttachment[];
  toolCallId?: string;
  toolName?: string;
  toolCalls?: WorkbenchCopilotLlmToolCall[];
}

export interface WorkbenchCopilotLlmTurnResponse {
  content: string;
  toolCalls: WorkbenchCopilotLlmToolCall[];
  finishReason?: string;
}

export type WorkbenchCopilotLlmCaller = (input: {
  messages: WorkbenchCopilotLlmMessage[];
  tools: WorkbenchCopilotToolSpec[];
  signal?: AbortSignal;
}) => Promise<WorkbenchCopilotLlmTurnResponse>;
