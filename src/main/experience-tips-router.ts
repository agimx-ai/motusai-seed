import { randomUUID } from 'node:crypto';
import type { ExperienceTipCloudRequest } from './cloud/experience-tips';
import {
  experienceTagsResponseSchema,
  experienceTipArticleSchema,
  experienceTipContextSchema,
  experienceTipCountsSchema,
  experienceTipPageSchema,
  experienceFeatureCountsResponseSchema,
  type ExperienceCommentCreate,
  type ExperienceCommentDelete,
  type ExperienceCommentReactionToggle,
  type ExperienceFeatureCandidate,
  type ExperienceTag,
  type ExperienceTagTarget,
  type ExperienceTipArticle,
  type ExperienceTipContext,
  type ExperienceTipLike,
  type ExperienceTipPage,
  type ExperienceTipRead,
  type ExperienceTipRemoval,
  type ExperienceTipResult,
  type ExperienceTipSummary,
  type ExperienceTipWrite,
} from '../shared/experience-tips';

export type ExperienceTipsEdgeAnnotation =
  | 'experience_tips.org_provider'
  | 'experience_tips.org_comment_image_upload';

export type ExperienceTipsEdgeProvider = {
  provider_plugin_id: string;
  capability: string;
  method: string;
};

export type ExperienceTipsRouterDeps = {
  requestCloud: (request: ExperienceTipCloudRequest) => Promise<ExperienceTipResult>;
  findEdgeProvider: (annotation: ExperienceTipsEdgeAnnotation) => ExperienceTipsEdgeProvider | null;
  invokeEdgeProvider: (
    provider: ExperienceTipsEdgeProvider,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
};

type CachedTagMeta = {
  source: 'cloud' | 'edge';
  name: string;
  target: ExperienceTagTarget | null;
};

type CachedEdgeContext = {
  organization: { id: string; name: string } | null;
  context: ExperienceTipContext;
  expiresAt: number;
};

const PERSONAL_CONTEXT: ExperienceTipContext = {
  organization: null,
  allowed_visibilities: ['public'],
  default_visibility: 'public',
};

const EDGE_CONTEXT_CACHE_TTL_MS = 15_000;
const MAX_CURSOR_CACHE = 64;

function targetKey(target: ExperienceTagTarget): string {
  return `${target.type}:${target.id}`;
}

function errorToResult(error: unknown, fallbackMessage: string): ExperienceTipResult {
  const err = error as { status?: unknown; code?: unknown; message?: unknown } | null;
  const status = typeof err?.status === 'number' && err.status >= 400 && err.status <= 599 ? err.status : 502;
  const code = typeof err?.code === 'string' && err.code.trim() ? err.code : 'experience_tips_unavailable';
  const message =
    typeof err?.message === 'string' && err.message.trim()
      ? err.message
      : error instanceof Error && error.message.trim()
        ? error.message
        : fallbackMessage;
  return { ok: false, status, code, message };
}

function sortArticles(items: ExperienceTipSummary[], sort: 'latest' | 'popular'): ExperienceTipSummary[] {
  return [...items].sort((a, b) => {
    const pinnedDiff = (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0);
    if (pinnedDiff !== 0) return pinnedDiff;
    if (sort === 'popular') {
      const scoreDiff =
        (b.recent_reader_count ?? b.view_count ?? 0) - (a.recent_reader_count ?? a.view_count ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
    }
    const timeDiff = Date.parse(b.published_at ?? '') - Date.parse(a.published_at ?? '');
    if (Number.isFinite(timeDiff) && timeDiff !== 0) return timeDiff;
    return b.id.localeCompare(a.id);
  });
}

function sortSubmissions(items: ExperienceTipSummary[]): ExperienceTipSummary[] {
  return [...items].sort((a, b) => {
    const aTime = Date.parse(a.submitted_at ?? a.published_at ?? '') || 0;
    const bTime = Date.parse(b.submitted_at ?? b.published_at ?? '') || 0;
    if (bTime !== aTime) return bTime - aTime;
    return b.id.localeCompare(a.id);
  });
}

function dedupeByTipId(items: ExperienceTipSummary[]): ExperienceTipSummary[] {
  const seen = new Set<string>();
  const out: ExperienceTipSummary[] = [];
  for (const item of items) {
    const key = `${item.tip_id}:${item.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

export class ExperienceTipsRouter {
  private readonly edgeTipIds = new Set<string>();
  private readonly tagMetaById = new Map<string, CachedTagMeta>();
  private readonly mergedArticleCursors = new Map<string, { cloud: string | null; edge: string | null }>();
  private readonly mergedSubmissionCursors = new Map<string, { cloud: string | null; edge: string | null }>();
  private edgeContextCache: CachedEdgeContext | null = null;

  constructor(private readonly deps: ExperienceTipsRouterDeps) {}

  reset(): void {
    this.edgeTipIds.clear();
    this.tagMetaById.clear();
    this.mergedArticleCursors.clear();
    this.mergedSubmissionCursors.clear();
    this.edgeContextCache = null;
  }

  private rememberCursor(
    store: Map<string, { cloud: string | null; edge: string | null }>,
    cloud: string | null,
    edge: string | null,
  ): string | null {
    if (!cloud && !edge) return null;
    if (store.size >= MAX_CURSOR_CACHE) {
      const oldest = store.keys().next();
      if (!oldest.done) store.delete(oldest.value);
    }
    const token = randomUUID();
    store.set(token, { cloud, edge });
    return token;
  }

  private async invokeEdge(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<ExperienceTipResult> {
    const provider = this.deps.findEdgeProvider('experience_tips.org_provider');
    if (!provider) {
      return {
        ok: false,
        status: 503,
        code: 'edge_experience_tips_unavailable',
        message: '当前组织未连接 Edge 节点，无法使用组织内部技巧与评论功能。',
      };
    }
    try {
      const value = await this.deps.invokeEdgeProvider(provider, {
        method,
        path,
        ...(body !== undefined ? { body } : {}),
      });
      return { ok: true, value };
    } catch (error) {
      return errorToResult(error, '无法连接到组织 Edge 节点。');
    }
  }

  private async resolveEdgeContext(forceRefresh = false): Promise<ExperienceTipContext> {
    if (!forceRefresh && this.edgeContextCache && this.edgeContextCache.expiresAt > Date.now()) {
      return this.edgeContextCache.context;
    }
    const provider = this.deps.findEdgeProvider('experience_tips.org_provider');
    if (!provider) {
      this.edgeContextCache = null;
      return PERSONAL_CONTEXT;
    }
    const result = await this.invokeEdge('GET', '/context');
    if (!result.ok) {
      this.edgeContextCache = null;
      return PERSONAL_CONTEXT;
    }
    const parsed = experienceTipContextSchema.safeParse(result.value);
    if (!parsed.success) {
      this.edgeContextCache = null;
      return PERSONAL_CONTEXT;
    }
    this.edgeContextCache = {
      organization: parsed.data.organization,
      context: parsed.data,
      expiresAt: Date.now() + EDGE_CONTEXT_CACHE_TTL_MS,
    };
    return parsed.data;
  }

  private rememberEdgeTags(tags: ExperienceTag[]): void {
    for (const tag of tags) {
      this.tagMetaById.set(tag.id, { source: 'edge', name: tag.name, target: tag.target });
    }
  }

  private rememberCloudTags(tags: ExperienceTag[]): void {
    for (const tag of tags) {
      this.tagMetaById.set(tag.id, { source: 'cloud', name: tag.name, target: tag.target });
    }
  }

  private rememberEdgeTipItems(items: ExperienceTipSummary[]): void {
    for (const item of items) {
      this.edgeTipIds.add(item.tip_id);
    }
  }

  private buildEdgeArticlesPath(request: Extract<ExperienceTipRead, { kind: 'articles' }>): string {
    const params = new URLSearchParams();
    if (request.sort === 'popular') params.set('sort', 'popular');
    if (request.query) params.set('query', request.query);
    if (request.tagId) params.set('tag_id', request.tagId);
    if (request.targetType && request.targetId) {
      params.set('target_type', request.targetType);
      params.set('target_id', request.targetId);
    }
    return '/articles' + (params.size ? '?' + params.toString() : '');
  }

  private rewriteSubmittedTagsForDestination(
    rawBody: Record<string, unknown>,
    destination: 'cloud' | 'edge',
  ): Record<string, unknown> {
    const next: Record<string, unknown> = { ...rawBody };
    if (destination === 'cloud' && 'visibility' in next) {
      delete next.visibility;
    }
    if (!Array.isArray(next.tags)) return next;
    next.tags = next.tags.map((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
      const record = entry as Record<string, unknown>;
      if (typeof record.id === 'string') {
        const meta = this.tagMetaById.get(record.id);
        if (meta && meta.source !== destination) {
          return meta.target
            ? { name: meta.name, target: meta.target }
            : { name: meta.name };
        }
      }
      return entry;
    });
    return next;
  }

  async read(request: ExperienceTipRead): Promise<ExperienceTipResult> {
    switch (request.kind) {
      case 'context': {
        const context = await this.resolveEdgeContext(true);
        return { ok: true, value: context };
      }
      case 'comments': {
        return this.invokeEdge('GET', `/articles/${encodeURIComponent(request.tipId)}/comments`);
      }
      case 'articles':
        return this.readArticles(request);
      case 'article':
        return this.readArticle(request.tipId);
      case 'my-submissions':
        return this.readMySubmissions(request);
      case 'tags':
        return this.readTags(request);
      case 'feature-counts':
        return this.readFeatureCounts(request.targets);
      case 'activity-counts':
        return this.readActivityCounts(request);
    }
  }

  private async readArticles(
    request: Extract<ExperienceTipRead, { kind: 'articles' }>,
  ): Promise<ExperienceTipResult> {
    const scope = request.scope ?? 'all';
    const sort = request.sort ?? 'latest';

    if (scope === 'public') {
      const [cloudResult, edgeContext] = await Promise.all([
        this.deps.requestCloud({ ...request, scope: undefined }),
        this.resolveEdgeContext(),
      ]);
      if (!cloudResult.ok) return cloudResult;
      const parsed = experienceTipPageSchema.safeParse(cloudResult.value);
      if (!parsed.success) return cloudResult;
      const page: ExperienceTipPage = {
        items: parsed.data.items.map((item) => ({ ...item, visibility: item.visibility ?? 'public' })),
        next_cursor: parsed.data.next_cursor,
        organization: edgeContext.organization,
      };
      return { ok: true, value: page };
    }

    if (scope === 'organization') {
      const provider = this.deps.findEdgeProvider('experience_tips.org_provider');
      if (!provider) {
        return { ok: true, value: { items: [], next_cursor: null, organization: null } satisfies ExperienceTipPage };
      }
      const edgeResult = await this.invokeEdge('GET', this.buildEdgeArticlesPath(request));
      if (!edgeResult.ok) return edgeResult;
      const parsed = experienceTipPageSchema.safeParse(edgeResult.value);
      if (!parsed.success) return edgeResult;
      this.rememberEdgeTipItems(parsed.data.items);
      if (parsed.data.organization) {
        this.edgeContextCache = {
          organization: parsed.data.organization,
          context: {
            organization: parsed.data.organization,
            allowed_visibilities: ['organization', 'public'],
            default_visibility: 'organization',
          },
          expiresAt: Date.now() + EDGE_CONTEXT_CACHE_TTL_MS,
        };
      }
      return { ok: true, value: parsed.data };
    }

    // scope === 'all': merge Cloud (public) + Edge (organization)
    let cloudBefore: string | null | undefined = request.before;
    let edgeBefore: string | null | undefined = request.before;
    if (request.before) {
      const saved = this.mergedArticleCursors.get(request.before);
      if (saved) {
        cloudBefore = saved.cloud;
        edgeBefore = saved.edge;
      }
    }

    // Resolve tagId cross-source routing:
    // If tag has a shared feature target (e.g. builtin:meeting), query both Cloud & Edge by target!
    let cloudReq: Extract<ExperienceTipRead, { kind: 'articles' }> | null =
      cloudBefore === null ? null : { ...request, scope: undefined, before: cloudBefore };
    let edgeReq: Extract<ExperienceTipRead, { kind: 'articles' }> | null =
      edgeBefore === null ? null : { ...request, scope: undefined, before: edgeBefore };

    if (request.tagId && !request.targetType && !request.targetId) {
      const meta = this.tagMetaById.get(request.tagId);
      if (meta?.target) {
        if (cloudReq) {
          cloudReq = {
            ...cloudReq,
            tagId: undefined,
            targetType: meta.target.type,
            targetId: meta.target.id,
          };
        }
        if (edgeReq) {
          edgeReq = {
            ...edgeReq,
            tagId: undefined,
            targetType: meta.target.type,
            targetId: meta.target.id,
          };
        }
      } else if (meta?.source === 'edge') {
        cloudReq = null;
      } else if (meta?.source === 'cloud') {
        edgeReq = null;
      }
    }

    const hasEdgeProvider = Boolean(this.deps.findEdgeProvider('experience_tips.org_provider'));
    const [cloudResult, edgeResult] = await Promise.all([
      cloudReq ? this.deps.requestCloud(cloudReq) : Promise.resolve<ExperienceTipResult | null>(null),
      edgeReq && hasEdgeProvider
        ? this.invokeEdge('GET', this.buildEdgeArticlesPath(edgeReq))
        : Promise.resolve<ExperienceTipResult | null>(null),
    ]);

    const cloudPage =
      cloudResult && cloudResult.ok ? experienceTipPageSchema.safeParse(cloudResult.value).data ?? null : null;
    const edgePage =
      edgeResult && edgeResult.ok ? experienceTipPageSchema.safeParse(edgeResult.value).data ?? null : null;

    if (!cloudPage && !edgePage) {
      if (cloudResult && !cloudResult.ok) return cloudResult;
      if (edgeResult && !edgeResult.ok) return edgeResult;
      return { ok: true, value: { items: [], next_cursor: null, organization: null } satisfies ExperienceTipPage };
    }

    if (edgePage) {
      this.rememberEdgeTipItems(edgePage.items);
      if (edgePage.organization) {
        this.edgeContextCache = {
          organization: edgePage.organization,
          context: {
            organization: edgePage.organization,
            allowed_visibilities: ['organization', 'public'],
            default_visibility: 'organization',
          },
          expiresAt: Date.now() + EDGE_CONTEXT_CACHE_TTL_MS,
        };
      }
    }

    const organization =
      edgePage?.organization ??
      (hasEdgeProvider && edgeReq === null ? (await this.resolveEdgeContext()).organization : null);

    const mergedItems = sortArticles(
      dedupeByTipId([
        ...(cloudPage?.items.map((item) => ({ ...item, visibility: item.visibility ?? ('public' as const) })) ?? []),
        ...(edgePage?.items ?? []),
      ]),
      sort,
    );

    const nextCursor = this.rememberCursor(
      this.mergedArticleCursors,
      cloudPage?.next_cursor ?? null,
      edgePage?.next_cursor ?? null,
    );

    const page: ExperienceTipPage = {
      items: mergedItems,
      next_cursor: nextCursor,
      organization,
    };
    return { ok: true, value: page };
  }

  private async readArticle(tipId: string): Promise<ExperienceTipResult> {
    const hasEdgeProvider = Boolean(this.deps.findEdgeProvider('experience_tips.org_provider'));

    if (this.edgeTipIds.has(tipId) && hasEdgeProvider) {
      const edgeResult = await this.invokeEdge('GET', `/articles/${encodeURIComponent(tipId)}`);
      if (edgeResult.ok) return edgeResult;
      if (edgeResult.status !== 404) return edgeResult;
    }

    const cloudResult = await this.deps.requestCloud({ kind: 'article', tipId });
    if (cloudResult.ok) {
      const parsed = experienceTipArticleSchema.safeParse(cloudResult.value);
      if (!parsed.success) return cloudResult;
      // Enable factory-internal Edge comments on public Cloud articles when Edge is connected.
      const edgeContext = hasEdgeProvider ? await this.resolveEdgeContext() : PERSONAL_CONTEXT;
      const article: ExperienceTipArticle = {
        ...parsed.data,
        visibility: parsed.data.visibility ?? 'public',
        comments_enabled: Boolean(edgeContext.organization),
      };
      return { ok: true, value: article };
    }

    if (cloudResult.status === 404 && hasEdgeProvider && !this.edgeTipIds.has(tipId)) {
      const edgeResult = await this.invokeEdge('GET', `/articles/${encodeURIComponent(tipId)}`);
      if (edgeResult.ok) {
        this.edgeTipIds.add(tipId);
        return edgeResult;
      }
    }

    return cloudResult;
  }

  private async readMySubmissions(
    request: Extract<ExperienceTipRead, { kind: 'my-submissions' }>,
  ): Promise<ExperienceTipResult> {
    let cloudBefore: string | null | undefined = request.before;
    let edgeBefore: string | null | undefined = request.before;
    if (request.before) {
      const saved = this.mergedSubmissionCursors.get(request.before);
      if (saved) {
        cloudBefore = saved.cloud;
        edgeBefore = saved.edge;
      }
    }

    const hasEdgeProvider = Boolean(this.deps.findEdgeProvider('experience_tips.org_provider'));
    const edgeParams = new URLSearchParams();
    if (request.query) edgeParams.set('query', request.query);
    const edgePath = '/my-submissions' + (edgeParams.size ? '?' + edgeParams.toString() : '');

    const [cloudResult, edgeResult] = await Promise.all([
      cloudBefore === null
        ? Promise.resolve<ExperienceTipResult | null>(null)
        : this.deps.requestCloud({ kind: 'my-submissions', before: cloudBefore, query: request.query }),
      edgeBefore === null || !hasEdgeProvider
        ? Promise.resolve<ExperienceTipResult | null>(null)
        : this.invokeEdge('GET', edgePath),
    ]);

    const cloudPage =
      cloudResult && cloudResult.ok ? experienceTipPageSchema.safeParse(cloudResult.value).data ?? null : null;
    const edgePage =
      edgeResult && edgeResult.ok ? experienceTipPageSchema.safeParse(edgeResult.value).data ?? null : null;

    if (!cloudPage && !edgePage) {
      if (cloudResult && !cloudResult.ok) return cloudResult;
      if (edgeResult && !edgeResult.ok) return edgeResult;
      return { ok: true, value: { items: [], next_cursor: null } satisfies ExperienceTipPage };
    }

    if (edgePage) this.rememberEdgeTipItems(edgePage.items);

    const mergedItems = sortSubmissions(
      dedupeByTipId([
        ...(cloudPage?.items.map((item) => ({ ...item, visibility: item.visibility ?? ('public' as const) })) ?? []),
        ...(edgePage?.items ?? []),
      ]),
    );

    const nextCursor = this.rememberCursor(
      this.mergedSubmissionCursors,
      cloudPage?.next_cursor ?? null,
      edgePage?.next_cursor ?? null,
    );

    return {
      ok: true,
      value: {
        items: mergedItems,
        next_cursor: nextCursor,
      } satisfies ExperienceTipPage,
    };
  }

  private async readTags(
    request: Extract<ExperienceTipRead, { kind: 'tags' }>,
  ): Promise<ExperienceTipResult> {
    const scope = request.scope ?? 'all';
    const edgeParams = new URLSearchParams();
    if (request.query) edgeParams.set('query', request.query);
    const edgePath = '/tags' + (edgeParams.size ? '?' + edgeParams.toString() : '');

    if (scope === 'public') {
      const cloudResult = await this.deps.requestCloud({ kind: 'tags', query: request.query });
      if (!cloudResult.ok) return cloudResult;
      const parsed = experienceTagsResponseSchema.safeParse(cloudResult.value);
      if (parsed.success) this.rememberCloudTags(parsed.data.items);
      return cloudResult;
    }

    if (scope === 'organization') {
      const provider = this.deps.findEdgeProvider('experience_tips.org_provider');
      if (!provider) {
        return { ok: true, value: { items: [], feature_candidates: [] } };
      }
      const edgeResult = await this.invokeEdge('GET', edgePath);
      if (!edgeResult.ok) return edgeResult;
      const parsed = experienceTagsResponseSchema.safeParse(edgeResult.value);
      if (parsed.success) this.rememberEdgeTags(parsed.data.items);
      return edgeResult;
    }

    // scope === 'all': merge Cloud + Edge
    const hasEdgeProvider = Boolean(this.deps.findEdgeProvider('experience_tips.org_provider'));
    const [cloudResult, edgeResult] = await Promise.all([
      this.deps.requestCloud({ kind: 'tags', query: request.query }),
      hasEdgeProvider ? this.invokeEdge('GET', edgePath) : Promise.resolve<ExperienceTipResult | null>(null),
    ]);

    const cloudData = cloudResult.ok ? experienceTagsResponseSchema.safeParse(cloudResult.value).data ?? null : null;
    const edgeData =
      edgeResult && edgeResult.ok ? experienceTagsResponseSchema.safeParse(edgeResult.value).data ?? null : null;

    if (!cloudData && !edgeData) {
      return cloudResult;
    }

    if (cloudData) this.rememberCloudTags(cloudData.items);
    if (edgeData) this.rememberEdgeTags(edgeData.items);

    const mergedItems: ExperienceTag[] = [];
    const indexByTarget = new Map<string, number>();
    const seenIds = new Set<string>();

    const addTag = (tag: ExperienceTag) => {
      if (seenIds.has(tag.id)) return;
      if (tag.target) {
        const key = targetKey(tag.target);
        const existingIdx = indexByTarget.get(key);
        if (existingIdx !== undefined) {
          const existing = mergedItems[existingIdx];
          mergedItems[existingIdx] = {
            ...existing,
            pinned: existing.pinned || tag.pinned,
            tip_count: (existing.tip_count ?? 0) + (tag.tip_count ?? 0),
          };
          return;
        }
        indexByTarget.set(key, mergedItems.length);
      }
      seenIds.add(tag.id);
      mergedItems.push(tag);
    };

    for (const tag of edgeData?.items ?? []) addTag(tag);
    for (const tag of cloudData?.items ?? []) addTag(tag);

    mergedItems.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const countDiff = (b.tip_count ?? 0) - (a.tip_count ?? 0);
      if (countDiff !== 0) return countDiff;
      return (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.name.localeCompare(b.name);
    });

    const candidateByTarget = new Map<string, ExperienceFeatureCandidate>();
    for (const candidate of cloudData?.feature_candidates ?? []) {
      candidateByTarget.set(targetKey(candidate.target), candidate);
    }
    for (const candidate of edgeData?.feature_candidates ?? []) {
      const key = targetKey(candidate.target);
      if (!candidateByTarget.has(key)) {
        candidateByTarget.set(key, candidate);
      } else if (candidate.tag_id && !candidateByTarget.get(key)?.tag_id) {
        candidateByTarget.set(key, { ...candidateByTarget.get(key)!, tag_id: candidate.tag_id });
      }
    }

    return {
      ok: true,
      value: {
        items: mergedItems,
        feature_candidates: [...candidateByTarget.values()],
      },
    };
  }

  private async readFeatureCounts(targets: string[]): Promise<ExperienceTipResult> {
    const hasEdgeProvider = Boolean(this.deps.findEdgeProvider('experience_tips.org_provider'));
    const edgeParams = new URLSearchParams();
    edgeParams.set('targets', targets.join(','));
    const [cloudResult, edgeResult] = await Promise.all([
      this.deps.requestCloud({ kind: 'feature-counts', targets }),
      hasEdgeProvider
        ? this.invokeEdge('GET', `/feature-counts?${edgeParams.toString()}`)
        : Promise.resolve<ExperienceTipResult | null>(null),
    ]);

    const cloudCounts = cloudResult.ok
      ? experienceFeatureCountsResponseSchema.safeParse(cloudResult.value).data?.counts ?? null
      : null;
    const edgeCounts =
      edgeResult && edgeResult.ok
        ? experienceFeatureCountsResponseSchema.safeParse(edgeResult.value).data?.counts ?? null
        : null;

    if (!cloudCounts && !edgeCounts) {
      return cloudResult;
    }

    const merged: Record<string, number> = {};
    for (const key of targets) {
      const total = (cloudCounts?.[key] ?? 0) + (edgeCounts?.[key] ?? 0);
      if (total > 0) merged[key] = total;
    }
    for (const [key, count] of Object.entries(cloudCounts ?? {})) {
      if (!(key in merged)) merged[key] = count + (edgeCounts?.[key] ?? 0);
    }
    for (const [key, count] of Object.entries(edgeCounts ?? {})) {
      if (!(key in merged)) merged[key] = count;
    }
    return { ok: true, value: { counts: merged } };
  }

  private async readActivityCounts(
    request: Extract<ExperienceTipRead, { kind: 'activity-counts' }>,
  ): Promise<ExperienceTipResult> {
    const hasEdgeProvider = Boolean(this.deps.findEdgeProvider('experience_tips.org_provider'));
    const edgeParams = new URLSearchParams();
    if (request.articlesSince) edgeParams.set('articles_since', request.articlesSince);
    if (request.submissionsSince) edgeParams.set('submissions_since', request.submissionsSince);
    const edgePath = '/activity-counts' + (edgeParams.size ? '?' + edgeParams.toString() : '');

    const [cloudResult, edgeResult] = await Promise.all([
      this.deps.requestCloud(request),
      hasEdgeProvider ? this.invokeEdge('GET', edgePath) : Promise.resolve<ExperienceTipResult | null>(null),
    ]);

    const cloudCounts = cloudResult.ok ? experienceTipCountsSchema.safeParse(cloudResult.value).data ?? null : null;
    const edgeCounts =
      edgeResult && edgeResult.ok ? experienceTipCountsSchema.safeParse(edgeResult.value).data ?? null : null;

    if (!cloudCounts && !edgeCounts) {
      return cloudResult;
    }

    return {
      ok: true,
      value: {
        articles: (cloudCounts?.articles ?? 0) + (edgeCounts?.articles ?? 0),
        my_submissions: (cloudCounts?.my_submissions ?? 0) + (edgeCounts?.my_submissions ?? 0),
        as_of: cloudCounts?.as_of ?? edgeCounts?.as_of ?? new Date().toISOString(),
      },
    };
  }

  async createComment(input: ExperienceCommentCreate): Promise<ExperienceTipResult> {
    return this.invokeEdge('POST', `/articles/${encodeURIComponent(input.tipId)}/comments`, {
      content: input.content,
      ...(input.parentId ? { parent_id: input.parentId } : {}),
      ...(input.imageIds?.length ? { image_ids: input.imageIds } : {}),
    });
  }

  async uploadCommentImage(input: {
    tipId: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<ExperienceTipResult> {
    const provider = this.deps.findEdgeProvider('experience_tips.org_comment_image_upload');
    if (!provider) {
      return {
        ok: false,
        status: 503,
        code: 'edge_experience_tips_unavailable',
        message: '当前组织未连接 Edge 节点，无法上传评论图片。',
      };
    }
    try {
      const value = await this.deps.invokeEdgeProvider(provider, {
        tipId: input.tipId,
        mimeType: input.mimeType,
        bytesBase64: Buffer.from(input.bytes).toString('base64'),
      });
      return { ok: true, value };
    } catch (error) {
      return errorToResult(error, '无法上传评论图片到组织 Edge 节点。');
    }
  }

  async toggleCommentReaction(input: ExperienceCommentReactionToggle): Promise<ExperienceTipResult> {
    return this.invokeEdge(
      'POST',
      `/articles/${encodeURIComponent(input.tipId)}/comments/${encodeURIComponent(input.commentId)}/reactions`,
      { emoji: input.emoji },
    );
  }

  async deleteComment(input: ExperienceCommentDelete): Promise<ExperienceTipResult> {
    return this.invokeEdge(
      'DELETE',
      `/articles/${encodeURIComponent(input.tipId)}/comments/${encodeURIComponent(input.commentId)}`,
    );
  }

  async setLike(input: ExperienceTipLike): Promise<ExperienceTipResult> {
    const hasEdgeProvider = Boolean(this.deps.findEdgeProvider('experience_tips.org_provider'));
    if (this.edgeTipIds.has(input.tipId) && hasEdgeProvider) {
      const edgeResult = await this.invokeEdge(
        'PUT',
        `/articles/${encodeURIComponent(input.tipId)}/like`,
        { liked: input.liked },
      );
      if (edgeResult.ok || edgeResult.status !== 404) return edgeResult;
    }
    const cloudResult = await this.deps.requestCloud({ kind: 'like', ...input });
    if (!cloudResult.ok && cloudResult.status === 404 && hasEdgeProvider && !this.edgeTipIds.has(input.tipId)) {
      const edgeResult = await this.invokeEdge(
        'PUT',
        `/articles/${encodeURIComponent(input.tipId)}/like`,
        { liked: input.liked },
      );
      if (edgeResult.ok) {
        this.edgeTipIds.add(input.tipId);
        return edgeResult;
      }
    }
    return cloudResult;
  }

  async recordShare(tipId: string): Promise<ExperienceTipResult> {
    return this.deps.requestCloud({ kind: 'share', tipId });
  }

  async removeTip(input: ExperienceTipRemoval): Promise<ExperienceTipResult> {
    const hasEdgeProvider = Boolean(this.deps.findEdgeProvider('experience_tips.org_provider'));
    if (this.edgeTipIds.has(input.tipId) && hasEdgeProvider) {
      const edgeResult = await this.invokeEdge(
        'POST',
        `/submissions/${encodeURIComponent(input.tipId)}/${encodeURIComponent(input.versionId)}/remove`,
        { action: input.action },
      );
      if (edgeResult.ok || edgeResult.status !== 404) return edgeResult;
    }
    const cloudResult = await this.deps.requestCloud({ kind: 'remove', ...input });
    if (!cloudResult.ok && cloudResult.status === 404 && hasEdgeProvider && !this.edgeTipIds.has(input.tipId)) {
      const edgeResult = await this.invokeEdge(
        'POST',
        `/submissions/${encodeURIComponent(input.tipId)}/${encodeURIComponent(input.versionId)}/remove`,
        { action: input.action },
      );
      if (edgeResult.ok) {
        this.edgeTipIds.add(input.tipId);
        return edgeResult;
      }
    }
    return cloudResult;
  }

  async writeFromBridge(
    request: Exclude<ExperienceTipWrite, { kind: 'account' | 'edit-context' | 'tags' }>,
  ): Promise<ExperienceTipResult> {
    if (request.kind === 'themes') {
      return this.deps.requestCloud(request);
    }
    if (request.kind === 'prepare') {
      const body = request.body as Record<string, unknown>;
      const visibility = body.visibility === 'organization' ? 'organization' : 'public';
      const tipId = typeof body.tip_id === 'string' ? body.tip_id : '';
      if (visibility === 'organization') {
        const edgeBody = this.rewriteSubmittedTagsForDestination(body, 'edge');
        const edgeResult = await this.invokeEdge('POST', '/prepare', edgeBody);
        if (edgeResult.ok && tipId) {
          this.edgeTipIds.add(tipId);
        }
        return edgeResult;
      }
      const cloudBody = this.rewriteSubmittedTagsForDestination(body, 'cloud');
      return this.deps.requestCloud({ kind: 'prepare', body: cloudBody as typeof request.body });
    }
    // submit
    const hasEdgeProvider = Boolean(this.deps.findEdgeProvider('experience_tips.org_provider'));
    if (this.edgeTipIds.has(request.tipId) && hasEdgeProvider) {
      const edgeResult = await this.invokeEdge(
        'POST',
        `/submissions/${encodeURIComponent(request.tipId)}/${encodeURIComponent(request.versionId)}/submit`,
        request.body,
      );
      if (edgeResult.ok || edgeResult.status !== 404) return edgeResult;
    }
    const cloudResult = await this.deps.requestCloud(request);
    if (!cloudResult.ok && cloudResult.status === 404 && hasEdgeProvider && !this.edgeTipIds.has(request.tipId)) {
      const edgeResult = await this.invokeEdge(
        'POST',
        `/submissions/${encodeURIComponent(request.tipId)}/${encodeURIComponent(request.versionId)}/submit`,
        request.body,
      );
      if (edgeResult.ok) {
        this.edgeTipIds.add(request.tipId);
        return edgeResult;
      }
    }
    return cloudResult;
  }
}
