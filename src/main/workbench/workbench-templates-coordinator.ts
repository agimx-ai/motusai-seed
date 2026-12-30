import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { WorkbenchManifestAppEntry } from '@motus-ai/seed-sdk/workbench/contracts';
import type {
  SeedInstalledPlugin,
  WorkbenchDatasetCatalogResult,
} from '../../shared/contracts';
import type { WorkbenchRuntimeOperation, WorkbenchSnapshot } from '../../shared/workbench';
import type {
  WorkbenchAppTemplateStatus,
  WorkbenchSampleDataPreview,
  WorkbenchTemplateCaptureCoverResult,
  WorkbenchTemplateClearSampleResult,
  WorkbenchTemplateDependencyItem,
  WorkbenchTemplateDetail,
  WorkbenchTemplateInstantiateInput,
  WorkbenchTemplateInstantiateResult,
  WorkbenchTemplateItem,
  WorkbenchTemplateListResponse,
  WorkbenchTemplateManifestSummaryView,
  WorkbenchTemplateOperation,
  WorkbenchTemplatePublishInput,
  WorkbenchTemplatePublishTarget,
} from '../../shared/workbench-templates';
import {
  deleteOfficialWorkbenchTemplateFromCloud,
  downloadOfficialWorkbenchTemplateArchive,
  getOfficialWorkbenchTemplate,
  listOfficialWorkbenchTemplates,
  publishOfficialWorkbenchTemplateToCloud,
  recordOfficialWorkbenchTemplateUse,
  type OfficialTemplateClientDeps,
} from '../cloud/workbench-templates';
import { LocalWorkbenchTemplatesStore } from './local-workbench-templates';

type RawEdgeTemplate = {
  id: string;
  source?: 'team' | 'personal';
  source_workbench_id?: string | null;
  owner_display_name?: string | null;
  owner_username?: string | null;
  is_owner?: boolean;
  title: string;
  description?: string;
  icon?: string;
  visibility?: 'private' | 'org' | 'custom';
  featured?: boolean;
  sort_order?: number;
  version?: number;
  has_source_update?: boolean;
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
  cover_url?: string | null;
  preview_urls?: string[];
  preview_image_refs?: string[];
  use_count?: number;
  department_ids?: string[];
  user_ids?: string[];
  created_at?: string;
  updated_at?: string;
};

function mapEdgeTemplateToView(raw: RawEdgeTemplate): WorkbenchTemplateItem {
  const rawSummary = raw.manifest_summary;
  const manifestSummary: WorkbenchTemplateManifestSummaryView = {
    collections: (rawSummary?.collections ?? []).map((c) => ({
      slug: c.slug,
      displayName: c.display_name || c.slug,
      fieldCount: Number(c.field_count ?? 0),
      ...(c.storage ? { storage: c.storage } : {}),
      ...(typeof c.sample_row_count === 'number' ? { sampleRowCount: c.sample_row_count } : {}),
    })),
    playbooks: (rawSummary?.playbooks ?? []).map((p) => ({
      slug: p.slug,
      name: p.name || p.slug,
      ...(p.site_origin ? { siteOrigin: p.site_origin } : {}),
      ...(p.risk_level ? { riskLevel: p.risk_level } : {}),
      stepCount: Number(p.step_count ?? 0),
      ...(typeof p.snapshot_count === 'number' ? { snapshotCount: p.snapshot_count } : {}),
    })),
    functions: (rawSummary?.functions ?? []).map((f) => ({
      slug: f.slug,
      name: f.name || f.slug,
      ...(f.description ? { description: f.description } : {}),
    })),
    datasets: Array.isArray(rawSummary?.datasets) ? rawSummary.datasets : [],
    capabilities: Array.isArray(rawSummary?.capabilities) ? rawSummary.capabilities : [],
    theme: (rawSummary?.theme as WorkbenchTemplateManifestSummaryView['theme']) ?? null,
    includeSampleData: Boolean(rawSummary?.include_sample_data ?? raw.include_sample_data),
    sampleRowCount: Number(rawSummary?.sample_row_count ?? raw.sample_row_count ?? 0),
  };

  const visibility = raw.visibility === 'org' || raw.visibility === 'custom' ? raw.visibility : 'private';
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
    source: visibility === 'private' ? 'personal' : 'team',
    title: raw.title,
    description: raw.description ?? '',
    icon: raw.icon || 'layout-grid',
    visibility,
    featured: Boolean(raw.featured),
    sortOrder: Number(raw.sort_order ?? 100),
    version: Number(raw.version ?? 1),
    coverUrl: previewUrls[0] ?? raw.cover_url ?? null,
    previewUrls,
    previewImageRefs,
    includeSampleData: Boolean(raw.include_sample_data ?? manifestSummary.includeSampleData),
    sampleRowCount: Number(raw.sample_row_count ?? manifestSummary.sampleRowCount ?? 0),
    manifestSummary,
    authorName: raw.owner_display_name || raw.owner_username || null,
    isOwner: Boolean(raw.is_owner),
    sourceWorkbenchId: raw.source_workbench_id ?? null,
    hasSourceUpdate: Boolean(raw.has_source_update),
    useCount: Number(raw.use_count ?? 0),
    departmentIds: Array.isArray(raw.department_ids) ? raw.department_ids : [],
    userIds: Array.isArray(raw.user_ids) ? raw.user_ids : [],
    createdAt: raw.created_at,
    updatedAt: raw.updated_at || new Date().toISOString(),
  };
}

export type WorkbenchTemplatesCoordinatorDeps = {
  getWorkbenchRootDir: () => string;
  getActiveScopeKey: () => string | null;
  isCloudSignedIn: () => boolean;
  canPublishOfficialTemplates: () => boolean;
  getOfficialCloudDeps: () => OfficialTemplateClientDeps;
  workbenchCall: <T = unknown>(op: WorkbenchRuntimeOperation) => Promise<T>;
  invokeEdgeTemplateMethod: <T = unknown>(
    method: string,
    args: Record<string, unknown>,
    providerPluginId?: string,
  ) => Promise<T>;
  hasEdgeTemplateProvider: () => boolean;
  listDatasets: () => Promise<WorkbenchDatasetCatalogResult>;
  listInstalledPlugins: () => SeedInstalledPlugin[];
  captureVisualScreenshot: (
    appId: string,
  ) => Promise<{ data: string; mimeType: 'image/jpeg'; width: number; height: number } | null>;
};

export class WorkbenchTemplatesCoordinator {
  private readonly localStore: LocalWorkbenchTemplatesStore;

  constructor(private readonly deps: WorkbenchTemplatesCoordinatorDeps) {
    this.localStore = new LocalWorkbenchTemplatesStore(deps.getWorkbenchRootDir);
  }

  async handle(operation: WorkbenchTemplateOperation): Promise<unknown> {
    switch (operation.kind) {
      case 'list':
        return this.listTemplates({ scope: operation.scope, query: operation.query });
      case 'detail':
        return this.getTemplateDetail(operation.templateId, operation.source);
      case 'app_status':
        return this.getAppStatus(operation.appId);
      case 'capture_cover':
        return this.captureCover(operation.appId);
      case 'publish':
        return this.publishTemplate(operation.input);
      case 'unpublish':
        return this.unpublishTemplate(operation);
      case 'instantiate':
        return this.instantiateTemplate(operation.input);
      case 'clear_sample_data':
        return this.clearSampleData(operation.appId);
      case 'dismiss_sample_banner':
        return this.deps.workbenchCall({ type: 'template.dismiss_sample_banner', appId: operation.appId });
    }
  }

  private async getAppEntry(appId: string): Promise<WorkbenchManifestAppEntry | undefined> {
    const snap = await this.deps.workbenchCall<WorkbenchSnapshot>({ type: 'snapshot' });
    return snap.manifest.apps.find((a) => a.id === appId);
  }

  async listTemplates(options: {
    scope?: 'all' | 'official' | 'team' | 'mine';
    query?: string;
  } = {}): Promise<WorkbenchTemplateListResponse> {
    const scope = options.scope ?? 'all';
    const scopeKey = this.deps.getActiveScopeKey();
    const cloudConnected = this.deps.isCloudSignedIn();
    const edgeProviderAvailable = this.deps.hasEdgeTemplateProvider();
    let edgeConnected = edgeProviderAvailable;
    const errors: WorkbenchTemplateListResponse['errors'] = {};

    const wantOfficial = scope === 'all' || scope === 'official';
    const wantEdge = edgeProviderAvailable && (scope === 'all' || scope === 'team' || scope === 'mine');
    const wantLocal = scope === 'all' || scope === 'mine';

    const [officialRes, edgeRes, localRes] = await Promise.all([
      wantOfficial && cloudConnected
        ? listOfficialWorkbenchTemplates(this.deps.getOfficialCloudDeps(), { query: options.query }).catch((err) => {
            errors.official = err instanceof Error ? err.message : String(err);
            return [] as WorkbenchTemplateItem[];
          })
        : Promise.resolve([] as WorkbenchTemplateItem[]),
      wantEdge
        ? this.deps
            .invokeEdgeTemplateMethod<{ templates: RawEdgeTemplate[] }>('list_workbench_templates', {
              scope: scope === 'team' ? 'team' : scope === 'mine' ? 'mine' : 'all',
              ...(options.query?.trim() ? { q: options.query.trim() } : {}),
            })
            .then((res) => (res.templates ?? []).map(mapEdgeTemplateToView))
            .catch((err) => {
              const msg = err instanceof Error ? err.message : String(err);
              if (/not.?connect|unauth|登录|未连接|401/i.test(msg)) {
                edgeConnected = false;
              } else {
                errors.edge = msg;
              }
              return [] as WorkbenchTemplateItem[];
            })
        : Promise.resolve([] as WorkbenchTemplateItem[]),
      wantLocal
        ? this.localStore.list(scopeKey, options.query).catch((err) => {
            errors.local = err instanceof Error ? err.message : String(err);
            return [] as WorkbenchTemplateItem[];
          })
        : Promise.resolve([] as WorkbenchTemplateItem[]),
    ]);

    const templates = [...officialRes, ...edgeRes, ...localRes];
    return {
      templates,
      cloudConnected,
      edgeConnected,
      ...(Object.keys(errors).length > 0 ? { errors } : {}),
    };
  }

  private async resolveDependencies(
    summary: WorkbenchTemplateManifestSummaryView,
  ): Promise<WorkbenchTemplateDependencyItem[]> {
    const deps: WorkbenchTemplateDependencyItem[] = [];
    if (summary.datasets.length === 0 && summary.capabilities.length === 0) return deps;

    const [datasetCatalog, installedPlugins] = await Promise.all([
      summary.datasets.length > 0
        ? this.deps.listDatasets().catch(() => ({ status: 'error' as const, datasets: [] }))
        : Promise.resolve({ status: 'ready' as const, datasets: [] }),
      Promise.resolve(this.deps.listInstalledPlugins()),
    ]);

    const datasetById = new Map<string, string>();
    for (const ds of datasetCatalog.datasets ?? []) {
      datasetById.set(ds.datasetId, ds.displayName || ds.datasetId);
    }
    const datasetCatalogReady = datasetCatalog.status === 'ready';

    for (const dsId of summary.datasets) {
      const displayName = datasetById.get(dsId);
      deps.push({
        id: dsId,
        label: displayName || dsId,
        kind: 'dataset',
        status: displayName ? 'ready' : datasetCatalogReady ? 'missing' : 'unknown',
      });
    }

    const activePluginIds = new Set(
      installedPlugins.filter((p) => p.enabled !== false).map((p) => p.id.toLowerCase()),
    );
    const activeCapabilityIds = new Set<string>();
    for (const p of installedPlugins) {
      if (p.enabled === false) continue;
      for (const cap of p.capabilities ?? []) {
        activeCapabilityIds.add(cap.id.toLowerCase());
        activeCapabilityIds.add(`${p.id}.${cap.id}`.toLowerCase());
      }
    }

    for (const capRef of summary.capabilities) {
      const norm = capRef.toLowerCase();
      const prefix = norm.split(':')[0] || norm;
      const dotHead = prefix.split('.').slice(0, -1).join('.');
      const ready =
        activeCapabilityIds.has(norm) ||
        activeCapabilityIds.has(prefix) ||
        activePluginIds.has(prefix) ||
        (dotHead.length > 0 && (activeCapabilityIds.has(dotHead) || activePluginIds.has(dotHead)));
      deps.push({
        id: capRef,
        label: capRef,
        kind: 'capability',
        status: ready ? 'ready' : 'missing',
      });
    }

    return deps;
  }

  async getTemplateDetail(
    templateId: string,
    source: WorkbenchTemplateItem['source'],
  ): Promise<WorkbenchTemplateDetail> {
    let item: WorkbenchTemplateItem | null = null;
    if (source === 'official') {
      item = await getOfficialWorkbenchTemplate(this.deps.getOfficialCloudDeps(), templateId);
    } else if (source === 'local') {
      item = await this.localStore.getById(this.deps.getActiveScopeKey(), templateId);
    } else {
      const res = await this.deps.invokeEdgeTemplateMethod<{ template: RawEdgeTemplate }>(
        'get_workbench_template',
        { templateId },
      );
      item = mapEdgeTemplateToView(res.template);
    }
    if (!item) {
      throw new Error('模板不存在或已下架。');
    }
    const dependencies = await this.resolveDependencies(item.manifestSummary);
    return {
      ...item,
      dependencies,
    };
  }

  async getAppStatus(appId: string): Promise<WorkbenchAppTemplateStatus> {
    const appEntry = await this.getAppEntry(appId);
    const scopeKey = this.deps.getActiveScopeKey();
    const cloudConnected = this.deps.isCloudSignedIn();
    const canPublishOfficial = cloudConnected && this.deps.canPublishOfficialTemplates();
    const edgeProviderAvailable = this.deps.hasEdgeTemplateProvider();
    let edgeConnected = edgeProviderAvailable;

    const [sampleDataPreview, localStatusRes, edgeTpl, localTpl, officialTpl] = await Promise.all([
      this.deps
        .workbenchCall<WorkbenchSampleDataPreview>({ type: 'template.sample_preview', appId })
        .catch<WorkbenchSampleDataPreview>(() => ({
          tables: [],
          totalRows: 0,
          cappedTotalRows: 0,
          hasTruncated: false,
        })),
      this.deps
        .workbenchCall<{ hasLocalChanges: boolean; currentTreeHash?: string }>({
          type: 'cloud.local_status',
          appId,
        })
        .catch(() => ({ hasLocalChanges: false, currentTreeHash: undefined })),
      edgeProviderAvailable && appEntry?.cloud?.workbenchId
        ? this.deps
            .invokeEdgeTemplateMethod<{ template: RawEdgeTemplate | null }>(
              'get_workbench_template_by_source',
              { workbenchId: appEntry.cloud.workbenchId },
              appEntry.cloud.providerPluginId,
            )
            .then((res) => (res.template ? mapEdgeTemplateToView(res.template) : null))
            .catch((err) => {
              const msg = err instanceof Error ? err.message : String(err);
              if (/not.?connect|unauth|登录|未连接|401/i.test(msg)) {
                edgeConnected = false;
              }
              return null;
            })
        : Promise.resolve(null),
      this.localStore.getBySourceApp(scopeKey, appId).catch(() => null),
      cloudConnected && appEntry?.publishedTemplates?.official?.templateId
        ? getOfficialWorkbenchTemplate(
            this.deps.getOfficialCloudDeps(),
            appEntry.publishedTemplates.official.templateId,
          ).catch(() => null)
        : Promise.resolve(null),
    ]);

    const currentHash = localStatusRes.currentTreeHash;
    const localTemplateWithUpdate = localTpl
      ? {
          ...localTpl,
          hasSourceUpdate: Boolean(
            currentHash && localTpl.publishedTreeHash && localTpl.publishedTreeHash !== currentHash,
          ),
        }
      : null;
    const officialRef = appEntry?.publishedTemplates?.official;
    const officialTemplateWithUpdate = officialTpl
      ? {
          ...officialTpl,
          hasSourceUpdate: Boolean(
            currentHash && officialRef?.publishedTreeHash && officialRef.publishedTreeHash !== currentHash,
          ),
        }
      : null;
    const edgeTemplateWithUpdate = edgeTpl
      ? {
          ...edgeTpl,
          hasSourceUpdate: Boolean(edgeTpl.hasSourceUpdate || localStatusRes.hasLocalChanges),
        }
      : null;

    return {
      edgeConnected,
      cloudConnected,
      canPublishOfficial,
      hasLocalCodeChanges: Boolean(localStatusRes.hasLocalChanges),
      edgeTemplate: edgeTemplateWithUpdate,
      localTemplate: localTemplateWithUpdate,
      officialTemplate: officialTemplateWithUpdate,
      sampleDataPreview,
    };
  }

  async captureCover(appId: string): Promise<WorkbenchTemplateCaptureCoverResult> {
    try {
      const captured = await this.deps.captureVisualScreenshot(appId);
      if (!captured || !captured.data) {
        return { ok: false, error: '当前画布尚未加载完成，无法自动截取封面。' };
      }
      return {
        ok: true,
        base64: captured.data,
        mimeType: captured.mimeType,
        dataUrl: `data:${captured.mimeType};base64,${captured.data}`,
        width: captured.width,
        height: captured.height,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async publishTemplate(input: WorkbenchTemplatePublishInput): Promise<WorkbenchTemplateItem> {
    const appEntry = await this.getAppEntry(input.appId);
    if (!appEntry) {
      throw new Error('目标工作台不存在。');
    }

    if (input.target === 'official') {
      if (!this.deps.isCloudSignedIn() || !this.deps.canPublishOfficialTemplates()) {
        throw new Error('仅平台管理员与平台开发者可以发布官方精选模板。');
      }
      const tmpArchive = join(tmpdir(), `seed-tpl-official-${randomUUID()}.seedapp`);
      try {
        const packed = await this.deps.workbenchCall<{
          outputFile: string;
          treeHash?: string;
          manifestSummary: WorkbenchTemplateManifestSummaryView;
        }>({
          type: 'template.pack_archive',
          appId: input.appId,
          outputFile: tmpArchive,
          includeSampleData: input.includeSampleData,
        });
        const archiveBuf = await readFile(packed.outputFile);
        const published = await publishOfficialWorkbenchTemplateToCloud(this.deps.getOfficialCloudDeps(), {
          ...(appEntry.publishedTemplates?.official?.templateId
            ? { templateId: appEntry.publishedTemplates.official.templateId }
            : {}),
          slug: appEntry.id,
          title: input.title,
          description: input.description,
          icon: appEntry.icon,
          status: input.officialStatus ?? 'published',
          featured: Boolean(input.featured),
          archiveBase64: archiveBuf.toString('base64'),
          ...(input.coverBase64 ? { coverBase64: input.coverBase64 } : {}),
          ...(input.coverMimeType ? { coverMimeType: input.coverMimeType } : {}),
          ...(input.previewImages !== undefined ? { previewImages: input.previewImages } : {}),
        });
        await this.deps.workbenchCall({
          type: 'template.record_published_ref',
          appId: input.appId,
          target: 'official',
          ref: {
            templateId: published.id,
            version: published.version,
            ...(packed.treeHash ? { publishedTreeHash: packed.treeHash } : {}),
            updatedAt: published.updatedAt,
          },
        });
        return published;
      } finally {
        await rm(tmpArchive, { force: true }).catch(() => undefined);
      }
    }

    const useEdge = input.target === 'team' || this.deps.hasEdgeTemplateProvider();
    if (useEdge) {
      let currentEntry = appEntry;
      const localStatus = await this.deps
        .workbenchCall<{ hasLocalChanges: boolean }>({ type: 'cloud.local_status', appId: input.appId })
        .catch(() => ({ hasLocalChanges: false }));
      const needsCloudPublish =
        !currentEntry.cloud?.workbenchId ||
        (currentEntry.cloud.status === 'draft' && currentEntry.cloud.headSeq === 0) ||
        localStatus.hasLocalChanges;

      if (needsCloudPublish) {
        try {
          await this.deps.workbenchCall({
            type: 'cloud.publish',
            appId: input.appId,
            commitMessage: `Publish template snapshot: ${input.title}`,
          });
          const refreshed = await this.getAppEntry(input.appId);
          if (refreshed) currentEntry = refreshed;
        } catch (err) {
          if (input.target === 'team') {
            throw err;
          }
          // Fall back to local personal template if Edge is unreachable/disconnected
          return this.saveLocalPersonalTemplate(currentEntry, input);
        }
      }

      if (!currentEntry.cloud?.workbenchId) {
        if (input.target === 'team') {
          throw new Error('请先连接企业节点并发布工作台后再上架企业团队模板。');
        }
        return this.saveLocalPersonalTemplate(currentEntry, input);
      }

      const visibility =
        input.target === 'personal'
          ? 'private'
          : input.visibility === 'custom'
            ? 'custom'
            : 'org';
      const res = await this.deps.invokeEdgeTemplateMethod<{ template: RawEdgeTemplate }>(
        'publish_workbench_template',
        {
          workbenchId: currentEntry.cloud.workbenchId,
          title: input.title,
          description: input.description,
          icon: currentEntry.icon,
          visibility,
          ...(visibility === 'custom'
            ? {
                department_ids: input.departmentIds ?? [],
                user_ids: input.userIds ?? [],
              }
            : {}),
          include_sample_data: input.includeSampleData,
          ...(input.coverBase64 !== undefined ? { cover_base64: input.coverBase64 } : {}),
          ...(input.removeCover ? { remove_cover: true } : {}),
          ...(input.previewImages !== undefined
            ? {
                preview_images: input.previewImages.map((img) =>
                  img.kind === 'existing'
                    ? { kind: 'existing' as const, ref: img.ref }
                    : {
                        kind: 'upload' as const,
                        base64: img.base64,
                        ...(img.mimeType ? { mime_type: img.mimeType } : {}),
                      },
                ),
              }
            : {}),
        },
        currentEntry.cloud.providerPluginId,
      );
      return mapEdgeTemplateToView(res.template);
    }

    return this.saveLocalPersonalTemplate(appEntry, input);
  }

  private async saveLocalPersonalTemplate(
    appEntry: WorkbenchManifestAppEntry,
    input: WorkbenchTemplatePublishInput,
  ): Promise<WorkbenchTemplateItem> {
    const tmpArchive = join(tmpdir(), `seed-tpl-local-${randomUUID()}.seedapp`);
    try {
      const packed = await this.deps.workbenchCall<{
        outputFile: string;
        treeHash?: string;
        manifestSummary: WorkbenchTemplateManifestSummaryView;
      }>({
        type: 'template.pack_archive',
        appId: input.appId,
        outputFile: tmpArchive,
        includeSampleData: input.includeSampleData,
      });
      const saved = await this.localStore.save(this.deps.getActiveScopeKey(), {
        ...(appEntry.publishedTemplates?.local?.templateId
          ? { templateId: appEntry.publishedTemplates.local.templateId }
          : {}),
        sourceAppId: appEntry.id,
        title: input.title,
        description: input.description,
        icon: appEntry.icon,
        archiveFilePath: packed.outputFile,
        manifestSummary: packed.manifestSummary,
        ...(input.coverBase64 !== undefined ? { coverBase64: input.coverBase64 } : {}),
        ...(input.removeCover ? { removeCover: true } : {}),
        ...(input.previewImages !== undefined ? { previewImages: input.previewImages } : {}),
        ...(packed.treeHash ? { publishedTreeHash: packed.treeHash } : {}),
      });
      await this.deps.workbenchCall({
        type: 'template.record_published_ref',
        appId: input.appId,
        target: 'local',
        ref: {
          templateId: saved.id,
          version: saved.version,
          ...(packed.treeHash ? { publishedTreeHash: packed.treeHash } : {}),
          updatedAt: saved.updatedAt,
        },
      });
      return saved;
    } finally {
      await rm(tmpArchive, { force: true }).catch(() => undefined);
    }
  }

  private async clearPublishedRefForTemplate(
    target: 'official' | 'local',
    templateId: string | undefined,
    preferredAppId?: string,
  ): Promise<void> {
    if (preferredAppId) {
      await this.deps
        .workbenchCall({
          type: 'template.record_published_ref',
          appId: preferredAppId,
          target,
          ref: null,
        })
        .catch(() => undefined);
      return;
    }
    if (!templateId) return;
    const snap = await this.deps.workbenchCall<WorkbenchSnapshot>({ type: 'snapshot' }).catch(() => null);
    if (!snap) return;
    for (const app of snap.manifest.apps) {
      const refId = target === 'official' ? app.publishedTemplates?.official?.templateId : app.publishedTemplates?.local?.templateId;
      if (refId === templateId) {
        await this.deps
          .workbenchCall({
            type: 'template.record_published_ref',
            appId: app.id,
            target,
            ref: null,
          })
          .catch(() => undefined);
      }
    }
  }

  async unpublishTemplate(input: {
    appId?: string;
    target: WorkbenchTemplatePublishTarget;
    templateId?: string;
  }): Promise<{ ok: true }> {
    const appEntry = input.appId ? await this.getAppEntry(input.appId) : undefined;
    if (input.target === 'official') {
      if (!this.deps.canPublishOfficialTemplates()) {
        throw new Error('仅平台管理员与平台开发者可以下架官方精选模板。');
      }
      const targetId = input.templateId || appEntry?.publishedTemplates?.official?.templateId;
      if (targetId) {
        await deleteOfficialWorkbenchTemplateFromCloud(this.deps.getOfficialCloudDeps(), targetId);
      }
      await this.clearPublishedRefForTemplate('official', targetId, input.appId);
      return { ok: true };
    }

    if (input.templateId && input.templateId.startsWith('local-')) {
      await this.localStore.remove(this.deps.getActiveScopeKey(), input.templateId);
      await this.clearPublishedRefForTemplate('local', input.templateId, input.appId);
      return { ok: true };
    }

    if (input.target === 'personal') {
      const localTemplateId = appEntry?.publishedTemplates?.local?.templateId;
      if (input.templateId) {
        await this.deps.invokeEdgeTemplateMethod('delete_workbench_template', { templateId: input.templateId });
      } else if (appEntry?.cloud?.workbenchId) {
        await this.deps.invokeEdgeTemplateMethod(
          'unpublish_workbench_template',
          { workbenchId: appEntry.cloud.workbenchId },
          appEntry.cloud.providerPluginId,
        );
      }
      if (localTemplateId) {
        await this.localStore.remove(this.deps.getActiveScopeKey(), localTemplateId).catch(() => undefined);
        await this.clearPublishedRefForTemplate('local', localTemplateId, input.appId);
      }
      return { ok: true };
    }

    if (input.templateId) {
      await this.deps.invokeEdgeTemplateMethod('delete_workbench_template', { templateId: input.templateId });
    } else if (appEntry?.cloud?.workbenchId) {
      await this.deps.invokeEdgeTemplateMethod(
        'unpublish_workbench_template',
        { workbenchId: appEntry.cloud.workbenchId },
        appEntry.cloud.providerPluginId,
      );
    }
    return { ok: true };
  }

  async instantiateTemplate(
    input: WorkbenchTemplateInstantiateInput,
  ): Promise<WorkbenchTemplateInstantiateResult> {
    const detail = await this.getTemplateDetail(input.templateId, input.source);
    const missingDatasets = detail.dependencies
      .filter((d) => d.kind === 'dataset' && d.status === 'missing')
      .map((d) => d.id);
    const missingCapabilities = detail.dependencies
      .filter((d) => d.kind === 'capability' && d.status === 'missing')
      .map((d) => d.id);

    if (input.source === 'team' || input.source === 'personal') {
      const res = await this.deps.workbenchCall<{
        appId: string;
        name: string;
        sampleRowCount: number;
      }>({
        type: 'template.instantiate_cloud',
        templateId: input.templateId,
        ...(input.title?.trim() ? { title: input.title.trim() } : {}),
      });
      return {
        appId: res.appId,
        name: res.name,
        sampleRowCount: res.sampleRowCount,
        missingDatasets,
        missingCapabilities,
      };
    }

    if (input.source === 'official') {
      const { buffer } = await downloadOfficialWorkbenchTemplateArchive(
        this.deps.getOfficialCloudDeps(),
        input.templateId,
      );
      const tmpDir = join(tmpdir(), 'seed-official-templates');
      await mkdir(tmpDir, { recursive: true });
      const archivePath = join(tmpDir, `${input.templateId}-${randomUUID().slice(0, 8)}.seedapp`);
      try {
        await writeFile(archivePath, buffer);
        const res = await this.deps.workbenchCall<{
          appId: string;
          name: string;
          sampleRowCount: number;
          warnings?: string[];
        }>({
          type: 'template.instantiate_archive',
          archivePath,
          templateId: detail.id,
          templateSource: 'official',
          templateTitle: detail.title,
          templateVersion: detail.version,
          ...(input.title?.trim() ? { title: input.title.trim() } : {}),
        });
        void recordOfficialWorkbenchTemplateUse(this.deps.getOfficialCloudDeps(), detail.id);
        return {
          appId: res.appId,
          name: res.name,
          sampleRowCount: res.sampleRowCount,
          missingDatasets,
          missingCapabilities,
          ...(res.warnings?.length ? { warnings: res.warnings } : {}),
        };
      } finally {
        await rm(archivePath, { force: true }).catch(() => undefined);
      }
    }

    // Local personal template
    const archivePath = this.localStore.archivePath(this.deps.getActiveScopeKey(), input.templateId);
    const res = await this.deps.workbenchCall<{
      appId: string;
      name: string;
      sampleRowCount: number;
      warnings?: string[];
    }>({
      type: 'template.instantiate_archive',
      archivePath,
      templateId: detail.id,
      templateSource: 'local',
      templateTitle: detail.title,
      templateVersion: detail.version,
      ...(input.title?.trim() ? { title: input.title.trim() } : {}),
    });
    await this.localStore.incrementUseCount(this.deps.getActiveScopeKey(), detail.id).catch(() => undefined);
    return {
      appId: res.appId,
      name: res.name,
      sampleRowCount: res.sampleRowCount,
      missingDatasets,
      missingCapabilities,
      ...(res.warnings?.length ? { warnings: res.warnings } : {}),
    };
  }

  async clearSampleData(appId: string): Promise<WorkbenchTemplateClearSampleResult> {
    return this.deps.workbenchCall<WorkbenchTemplateClearSampleResult>({
      type: 'template.clear_sample_data',
      appId,
    });
  }
}
