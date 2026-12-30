import type {
  SeedAppImportCollectionSummary,
  SeedAppImportFunctionSummary,
  SeedAppImportPlaybookSummary,
  WorkbenchTemplateSource,
  WorkbenchThemeBinding,
} from '@motus-ai/seed-sdk/workbench/contracts';

export type WorkbenchTemplateDependencyStatus = 'ready' | 'missing' | 'unknown';

export type WorkbenchTemplateDependencyItem = {
  id: string;
  label: string;
  kind: 'dataset' | 'capability';
  status: WorkbenchTemplateDependencyStatus;
};

export type WorkbenchTemplateManifestSummaryView = {
  collections: SeedAppImportCollectionSummary[];
  playbooks: SeedAppImportPlaybookSummary[];
  functions: SeedAppImportFunctionSummary[];
  datasets: string[];
  capabilities: string[];
  theme?: WorkbenchThemeBinding | null;
  includeSampleData: boolean;
  sampleRowCount: number;
};

export type WorkbenchTemplatePreviewImageInput =
  | { kind: 'existing'; ref: string }
  | { kind: 'upload'; base64: string; mimeType?: 'image/png' | 'image/jpeg' | 'image/webp' | null };

export type WorkbenchTemplateItem = {
  id: string;
  source: WorkbenchTemplateSource; // 'official' | 'team' | 'personal' | 'local'
  title: string;
  description: string;
  icon: string;
  visibility: 'official' | 'org' | 'custom' | 'private';
  featured: boolean;
  sortOrder: number;
  version: number;
  coverUrl: string | null;
  previewUrls?: string[];
  previewImageRefs?: string[];
  includeSampleData: boolean;
  sampleRowCount: number;
  manifestSummary: WorkbenchTemplateManifestSummaryView;
  authorName: string | null;
  isOwner: boolean;
  sourceWorkbenchId?: string | null;
  sourceAppId?: string | null;
  hasSourceUpdate?: boolean;
  useCount: number;
  departmentIds?: string[];
  userIds?: string[];
  updatedAt: string;
  createdAt?: string;
};

export type WorkbenchTemplateDetail = WorkbenchTemplateItem & {
  dependencies: WorkbenchTemplateDependencyItem[];
};

export type WorkbenchTemplateListResponse = {
  templates: WorkbenchTemplateItem[];
  cloudConnected: boolean;
  edgeConnected: boolean;
  errors?: {
    official?: string;
    edge?: string;
    local?: string;
  };
};

export type WorkbenchSampleDataTablePreview = {
  slug: string;
  displayName: string;
  storage: 'edge_collection' | 'sqlite';
  rowCount: number;
  cappedRowCount: number;
  truncated: boolean;
};

export type WorkbenchSampleDataPreview = {
  tables: WorkbenchSampleDataTablePreview[];
  totalRows: number;
  cappedTotalRows: number;
  hasTruncated: boolean;
};

export type WorkbenchAppTemplateStatus = {
  edgeConnected: boolean;
  cloudConnected: boolean;
  canPublishOfficial: boolean;
  hasLocalCodeChanges: boolean;
  edgeTemplate: WorkbenchTemplateItem | null;
  localTemplate: WorkbenchTemplateItem | null;
  officialTemplate: WorkbenchTemplateItem | null;
  sampleDataPreview: WorkbenchSampleDataPreview;
};

export type WorkbenchTemplatePublishTarget = 'personal' | 'team' | 'official';

export type WorkbenchTemplatePublishInput = {
  appId: string;
  target: WorkbenchTemplatePublishTarget;
  title: string;
  description: string;
  visibility?: 'private' | 'org' | 'custom';
  departmentIds?: string[];
  userIds?: string[];
  includeSampleData: boolean;
  coverBase64?: string | null;
  coverMimeType?: 'image/png' | 'image/jpeg' | 'image/webp' | null;
  removeCover?: boolean;
  previewImages?: WorkbenchTemplatePreviewImageInput[];
  featured?: boolean;
  officialStatus?: 'published' | 'draft';
};

export type WorkbenchTemplateInstantiateInput = {
  templateId: string;
  source: WorkbenchTemplateSource;
  title?: string;
};

export type WorkbenchTemplateInstantiateResult = {
  appId: string;
  name: string;
  sampleRowCount: number;
  missingDatasets: string[];
  missingCapabilities: string[];
  warnings?: string[];
};

export type WorkbenchTemplateClearSampleResult = {
  ok: boolean;
  deletedCount: number;
};

export type WorkbenchTemplateCaptureCoverResult = {
  ok: boolean;
  dataUrl?: string;
  base64?: string;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp';
  width?: number;
  height?: number;
  error?: string;
};

export type WorkbenchTemplateOperation =
  | { kind: 'list'; scope?: 'all' | 'official' | 'team' | 'mine'; query?: string }
  | { kind: 'detail'; templateId: string; source: WorkbenchTemplateSource }
  | { kind: 'app_status'; appId: string }
  | { kind: 'capture_cover'; appId: string }
  | { kind: 'publish'; input: WorkbenchTemplatePublishInput }
  | { kind: 'unpublish'; appId?: string; target: WorkbenchTemplatePublishTarget; templateId?: string }
  | { kind: 'instantiate'; input: WorkbenchTemplateInstantiateInput }
  | { kind: 'clear_sample_data'; appId: string }
  | { kind: 'dismiss_sample_banner'; appId: string };
