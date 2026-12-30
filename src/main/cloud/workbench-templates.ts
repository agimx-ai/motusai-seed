import { createHash } from 'node:crypto';
import type {
  WorkbenchTemplateItem,
  WorkbenchTemplateManifestSummaryView,
  WorkbenchTemplatePreviewImageInput,
} from '../../shared/workbench-templates';

type RawCloudTemplateItem = {
  id: string;
  slug: string;
  title: string;
  description?: string;
  icon?: string;
  status?: 'draft' | 'published' | 'archived';
  featured?: boolean;
  sort_order?: number;
  version?: number;
  archive_sha256?: string;
  archive_size_bytes?: number;
  cover_url?: string | null;
  preview_urls?: string[];
  preview_image_refs?: string[];
  include_sample_data?: boolean;
  sample_row_count?: number;
  manifest_summary?: {
    collections?: Array<{
      slug: string;
      display_name: string;
      field_count: number;
      storage?: 'edge_collection' | 'sqlite';
      sample_row_count?: number;
    }>;
    playbooks?: Array<{
      slug: string;
      name: string;
      site_origin?: string;
      risk_level?: 'read' | 'write' | 'external_impact';
      step_count: number;
      snapshot_count?: number;
    }>;
    functions?: Array<{
      slug: string;
      name: string;
      description?: string;
    }>;
    datasets?: string[];
    capabilities?: string[];
    theme?: unknown;
    include_sample_data?: boolean;
    sample_row_count?: number;
  };
  author_name?: string | null;
  use_count?: number;
  published_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type OfficialTemplateClientDeps = {
  cloudUrl: string;
  getAccessToken: (rejectedToken?: string) => Promise<string>;
  accountIsCurrent: () => boolean;
};

function mapManifestSummary(raw: RawCloudTemplateItem['manifest_summary']): WorkbenchTemplateManifestSummaryView {
  const collections = (raw?.collections ?? []).map((c) => ({
    slug: c.slug,
    displayName: c.display_name || c.slug,
    fieldCount: Number(c.field_count ?? 0),
    ...(c.storage ? { storage: c.storage } : {}),
    ...(typeof c.sample_row_count === 'number' ? { sampleRowCount: c.sample_row_count } : {}),
  }));
  const playbooks = (raw?.playbooks ?? []).map((p) => ({
    slug: p.slug,
    name: p.name || p.slug,
    ...(p.site_origin ? { siteOrigin: p.site_origin } : {}),
    ...(p.risk_level ? { riskLevel: p.risk_level } : {}),
    stepCount: Number(p.step_count ?? 0),
    ...(typeof p.snapshot_count === 'number' ? { snapshotCount: p.snapshot_count } : {}),
  }));
  const functions = (raw?.functions ?? []).map((f) => ({
    slug: f.slug,
    name: f.name || f.slug,
    ...(f.description ? { description: f.description } : {}),
  }));
  return {
    collections,
    playbooks,
    functions,
    datasets: Array.isArray(raw?.datasets) ? raw.datasets : [],
    capabilities: Array.isArray(raw?.capabilities) ? raw.capabilities : [],
    theme: (raw?.theme as WorkbenchTemplateManifestSummaryView['theme']) ?? null,
    includeSampleData: Boolean(raw?.include_sample_data),
    sampleRowCount: Number(raw?.sample_row_count ?? 0),
  };
}

export function mapCloudTemplateToView(raw: RawCloudTemplateItem): WorkbenchTemplateItem {
  const summary = mapManifestSummary(raw.manifest_summary);
  const previewUrls = Array.isArray(raw.preview_urls)
    ? raw.preview_urls.filter((u): u is string => typeof u === 'string' && u.length > 0)
    : raw.cover_url
      ? [raw.cover_url]
      : [];
  const previewImageRefs = Array.isArray(raw.preview_image_refs)
    ? raw.preview_image_refs.filter((r): r is string => typeof r === 'string' && r.length > 0)
    : [];
  return {
    id: raw.id,
    source: 'official',
    title: raw.title,
    description: raw.description ?? '',
    icon: raw.icon || 'layout-grid',
    visibility: 'official',
    featured: Boolean(raw.featured),
    sortOrder: Number(raw.sort_order ?? 100),
    version: Number(raw.version ?? 1),
    coverUrl: previewUrls[0] ?? raw.cover_url ?? null,
    previewUrls,
    previewImageRefs,
    includeSampleData: Boolean(raw.include_sample_data ?? summary.includeSampleData),
    sampleRowCount: Number(raw.sample_row_count ?? summary.sampleRowCount ?? 0),
    manifestSummary: summary,
    authorName: raw.author_name ?? null,
    isOwner: false,
    useCount: Number(raw.use_count ?? 0),
    updatedAt: raw.updated_at || new Date().toISOString(),
    createdAt: raw.created_at,
  };
}

async function fetchCloudJson<T>(
  deps: OfficialTemplateClientDeps,
  path: string,
  options: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; timeoutMs?: number } = {},
): Promise<T> {
  const method = options.method ?? 'GET';
  const payload = options.body !== undefined ? JSON.stringify(options.body) : undefined;
  let token = await deps.getAccessToken();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!deps.accountIsCurrent()) {
      throw new Error('Seed account changed.');
    }
    const response = await fetch(new URL(`/api/v1/workbench-templates${path}`, deps.cloudUrl), {
      method,
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
        ...(payload !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: payload,
      redirect: 'error',
      signal: AbortSignal.timeout(options.timeoutMs ?? 45_000),
    });
    if (response.status === 401 && attempt === 0) {
      await response.body?.cancel().catch(() => undefined);
      token = await deps.getAccessToken(token);
      continue;
    }
    const parsed = (await response.json().catch(() => null)) as { message?: unknown; code?: unknown } | null;
    if (!response.ok) {
      const message =
        typeof parsed?.message === 'string' && parsed.message.trim()
          ? parsed.message.trim()
          : `Seed Cloud template request failed (${response.status})`;
      throw Object.assign(new Error(message), {
        status: response.status,
        code: typeof parsed?.code === 'string' ? parsed.code : 'cloud_template_error',
      });
    }
    return parsed as T;
  }
  throw new Error('Seed Cloud authentication failed.');
}

export async function listOfficialWorkbenchTemplates(
  deps: OfficialTemplateClientDeps,
  options: { query?: string } = {},
): Promise<WorkbenchTemplateItem[]> {
  const params = new URLSearchParams();
  if (options.query?.trim()) params.set('query', options.query.trim());
  const qs = params.toString();
  const res = await fetchCloudJson<{ items: RawCloudTemplateItem[] }>(deps, qs ? `?${qs}` : '');
  return (res.items ?? []).map(mapCloudTemplateToView);
}

export async function getOfficialWorkbenchTemplate(
  deps: OfficialTemplateClientDeps,
  templateId: string,
): Promise<WorkbenchTemplateItem> {
  const res = await fetchCloudJson<RawCloudTemplateItem>(deps, `/${encodeURIComponent(templateId)}`);
  return mapCloudTemplateToView(res);
}

export async function downloadOfficialWorkbenchTemplateArchive(
  deps: OfficialTemplateClientDeps,
  templateId: string,
): Promise<{ buffer: Buffer; sha256: string }> {
  let token = await deps.getAccessToken();
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (!deps.accountIsCurrent()) {
      throw new Error('Seed account changed.');
    }
    const response = await fetch(
      new URL(`/api/v1/workbench-templates/${encodeURIComponent(templateId)}/archive`, deps.cloudUrl),
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
        redirect: 'error',
        signal: AbortSignal.timeout(90_000),
      },
    );
    if (response.status === 401 && attempt === 0) {
      await response.body?.cancel().catch(() => undefined);
      token = await deps.getAccessToken(token);
      continue;
    }
    if (!response.ok) {
      throw new Error(`下载官方模板包失败 (${response.status})`);
    }
    const arrayBuf = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    const actualSha = createHash('sha256').update(buffer).digest('hex');
    const expectedSha = response.headers.get('x-content-sha256')?.trim().toLowerCase();
    if (expectedSha && expectedSha !== actualSha) {
      throw new Error('官方模板包完整性校验失败，请重试。');
    }
    return { buffer, sha256: actualSha };
  }
  throw new Error('Seed Cloud authentication failed.');
}

export async function recordOfficialWorkbenchTemplateUse(
  deps: OfficialTemplateClientDeps,
  templateId: string,
): Promise<void> {
  await fetchCloudJson(deps, `/${encodeURIComponent(templateId)}/use`, { method: 'POST', body: {} }).catch(
    () => undefined,
  );
}

export async function publishOfficialWorkbenchTemplateToCloud(
  deps: OfficialTemplateClientDeps,
  input: {
    templateId?: string;
    slug?: string;
    title: string;
    description: string;
    icon?: string;
    status?: 'published' | 'draft';
    featured?: boolean;
    archiveBase64: string;
    coverBase64?: string | null;
    coverMimeType?: 'image/png' | 'image/jpeg' | 'image/webp' | null;
    previewImages?: WorkbenchTemplatePreviewImageInput[];
  },
): Promise<WorkbenchTemplateItem> {
  const previewImagesPayload =
    input.previewImages !== undefined
      ? input.previewImages.map((img) =>
          img.kind === 'existing'
            ? { kind: 'existing' as const, ref: img.ref }
            : {
                kind: 'upload' as const,
                base64: img.base64,
                ...(img.mimeType ? { mime_type: img.mimeType } : {}),
              },
        )
      : undefined;
  const res = await fetchCloudJson<RawCloudTemplateItem>(deps, '/official-publish', {
    method: 'POST',
    timeoutMs: 120_000,
    body: {
      ...(input.templateId ? { template_id: input.templateId } : {}),
      ...(input.slug ? { slug: input.slug } : {}),
      title: input.title,
      description: input.description,
      ...(input.icon ? { icon: input.icon } : {}),
      status: input.status ?? 'published',
      featured: Boolean(input.featured),
      archive_base64: input.archiveBase64,
      ...(input.coverBase64 ? { cover_base64: input.coverBase64 } : {}),
      ...(input.coverMimeType ? { cover_mime_type: input.coverMimeType } : {}),
      ...(previewImagesPayload !== undefined ? { preview_images: previewImagesPayload } : {}),
    },
  });
  return mapCloudTemplateToView(res);
}

export async function deleteOfficialWorkbenchTemplateFromCloud(
  deps: OfficialTemplateClientDeps,
  templateId: string,
): Promise<void> {
  await fetchCloudJson(deps, `/official/${encodeURIComponent(templateId)}`, { method: 'DELETE' });
}
