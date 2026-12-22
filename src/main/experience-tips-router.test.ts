import { describe, expect, it, vi } from 'vitest';
import {
  ExperienceTipsRouter,
  type ExperienceTipsEdgeAnnotation,
  type ExperienceTipsEdgeProvider,
} from './experience-tips-router';
import type { ExperienceTipCloudRequest } from './cloud/experience-tips';
import type { ExperienceTipResult } from '../shared/experience-tips';

const ORG_ID = '11111111-1111-4111-8111-111111111111';
const CLOUD_TIP_ID = '22222222-2222-4222-8222-222222222222';
const CLOUD_VER_ID = '22222222-2222-4222-8222-222222222223';
const EDGE_TIP_ID = '33333333-3333-4333-8333-333333333333';
const EDGE_VER_ID = '33333333-3333-4333-8333-333333333334';
const CLOUD_TAG_ID = '44444444-4444-4444-8444-444444444444';
const EDGE_TAG_ID = '55555555-5555-4555-8555-555555555555';
const EDGE_FREE_TAG_ID = '66666666-6666-4666-8666-666666666666';
const USER_ID = '77777777-7777-4777-8777-777777777777';

const EDGE_PROVIDER: ExperienceTipsEdgeProvider = {
  provider_plugin_id: 'com.motusai.seed.edge@org-1',
  capability: 'org_experience_tips',
  method: 'request',
};
const EDGE_UPLOAD_PROVIDER: ExperienceTipsEdgeProvider = {
  provider_plugin_id: 'com.motusai.seed.edge@org-1',
  capability: 'org_experience_tips',
  method: 'upload_comment_image',
};

function makeRouter(opts: {
  hasEdge?: boolean;
  requestCloud?: (request: ExperienceTipCloudRequest) => Promise<ExperienceTipResult>;
  invokeEdge?: (provider: ExperienceTipsEdgeProvider, args: Record<string, unknown>) => Promise<unknown>;
}) {
  const requestCloud = vi.fn(
    opts.requestCloud ??
      (async () => ({ ok: true, value: { items: [], next_cursor: null } }) as ExperienceTipResult),
  );
  const invokeEdgeProvider = vi.fn(
    opts.invokeEdge ?? (async () => ({ items: [], next_cursor: null, organization: null })),
  );
  const findEdgeProvider = (annotation: ExperienceTipsEdgeAnnotation) => {
    if (!opts.hasEdge) return null;
    return annotation === 'experience_tips.org_comment_image_upload' ? EDGE_UPLOAD_PROVIDER : EDGE_PROVIDER;
  };
  const router = new ExperienceTipsRouter({
    requestCloud,
    findEdgeProvider,
    invokeEdgeProvider,
  });
  return { router, requestCloud, invokeEdgeProvider };
}

describe('ExperienceTipsRouter', () => {
  it('returns public Cloud articles and disables comments for personal users without Edge', async () => {
    const { router, invokeEdgeProvider } = makeRouter({
      hasEdge: false,
      requestCloud: async (req) => {
        if (req.kind === 'articles') {
          return {
            ok: true,
            value: {
              items: [
                {
                  id: CLOUD_VER_ID,
                  tip_id: CLOUD_TIP_ID,
                  title: 'Public Tip',
                  author: 'Alice',
                  state: 'published',
                  submitted_at: '2026-12-20T00:00:00.000Z',
                  published_at: '2026-12-20T01:00:00.000Z',
                },
              ],
              next_cursor: null,
            },
          };
        }
        if (req.kind === 'article') {
          return {
            ok: true,
            value: {
              id: CLOUD_VER_ID,
              tip_id: CLOUD_TIP_ID,
              title: 'Public Tip',
              author: 'Alice',
              state: 'published',
              submitted_at: '2026-12-20T00:00:00.000Z',
              published_at: '2026-12-20T01:00:00.000Z',
              body: '# Hello',
              images: [],
            },
          };
        }
        return { ok: false, status: 404, code: 'not_found', message: 'Not found' };
      },
    });

    const ctx = await router.read({ kind: 'context' });
    expect(ctx).toEqual({
      ok: true,
      value: { organization: null, allowed_visibilities: ['public'], default_visibility: 'public' },
    });

    const list = await router.read({ kind: 'articles', scope: 'all' });
    expect(list.ok).toBe(true);
    if (list.ok) {
      const page = list.value as { items: Array<{ tip_id: string; visibility?: string }>; organization?: unknown };
      expect(page.items).toHaveLength(1);
      expect(page.items[0].visibility).toBe('public');
      expect(page.organization).toBeNull();
    }

    const detail = await router.read({ kind: 'article', tipId: CLOUD_TIP_ID });
    expect(detail.ok).toBe(true);
    if (detail.ok) {
      expect((detail.value as { comments_enabled?: boolean }).comments_enabled).toBe(false);
    }
    expect(invokeEdgeProvider).not.toHaveBeenCalled();
  });

  it('merges Cloud public and Edge organization articles, preserves org on public tab, and enables Edge comments on Cloud articles', async () => {
    const { router, invokeEdgeProvider } = makeRouter({
      hasEdge: true,
      requestCloud: async (req) => {
        if (req.kind === 'articles') {
          return {
            ok: true,
            value: {
              items: [
                {
                  id: CLOUD_VER_ID,
                  tip_id: CLOUD_TIP_ID,
                  title: 'Public Tip',
                  author: 'Alice',
                  state: 'published',
                  submitted_at: '2026-12-20T00:00:00.000Z',
                  published_at: '2026-12-20T01:00:00.000Z',
                },
              ],
              next_cursor: null,
            },
          };
        }
        if (req.kind === 'article' && req.tipId === CLOUD_TIP_ID) {
          return {
            ok: true,
            value: {
              id: CLOUD_VER_ID,
              tip_id: CLOUD_TIP_ID,
              title: 'Public Tip',
              author: 'Alice',
              state: 'published',
              submitted_at: '2026-12-20T00:00:00.000Z',
              published_at: '2026-12-20T01:00:00.000Z',
              body: '# Hello',
              images: [],
            },
          };
        }
        return { ok: false, status: 404, code: 'not_found', message: 'Not found' };
      },
      invokeEdge: async (_provider, args) => {
        if (args.path === '/context') {
          return {
            organization: { id: ORG_ID, name: '工厂 A' },
            allowed_visibilities: ['organization', 'public'],
            default_visibility: 'organization',
          };
        }
        if (args.path === '/articles') {
          return {
            items: [
              {
                id: EDGE_VER_ID,
                tip_id: EDGE_TIP_ID,
                title: 'Factory SOP',
                author: 'Bob',
                visibility: 'organization',
                organization_name: '工厂 A',
                state: 'published',
                submitted_at: '2026-12-21T00:00:00.000Z',
                published_at: '2026-12-21T01:00:00.000Z',
                pinned: true,
              },
            ],
            next_cursor: null,
            organization: { id: ORG_ID, name: '工厂 A' },
          };
        }
        if (args.path === `/articles/${EDGE_TIP_ID}`) {
          return {
            id: EDGE_VER_ID,
            tip_id: EDGE_TIP_ID,
            title: 'Factory SOP',
            author: 'Bob',
            visibility: 'organization',
            organization_name: '工厂 A',
            state: 'published',
            submitted_at: '2026-12-21T00:00:00.000Z',
            published_at: '2026-12-21T01:00:00.000Z',
            comments_enabled: true,
            body: '# SOP',
            images: [],
          };
        }
        if (args.path === `/articles/${CLOUD_TIP_ID}/comments` && args.method === 'POST') {
          return { id: '88888888-8888-4888-8888-888888888888' };
        }
        throw Object.assign(new Error('unexpected edge call: ' + JSON.stringify(args)), { status: 404 });
      },
    });

    const allPage = await router.read({ kind: 'articles', scope: 'all' });
    expect(allPage.ok).toBe(true);
    if (allPage.ok) {
      const value = allPage.value as { items: Array<{ tip_id: string }>; organization: { name: string } | null };
      expect(value.items.map((item) => item.tip_id)).toEqual([EDGE_TIP_ID, CLOUD_TIP_ID]);
      expect(value.organization?.name).toBe('工厂 A');
    }

    // Switching to public tab preserves organization so UI keeps scope switcher visible
    const publicPage = await router.read({ kind: 'articles', scope: 'public' });
    expect(publicPage.ok).toBe(true);
    if (publicPage.ok) {
      const value = publicPage.value as { items: Array<{ tip_id: string }>; organization: { name: string } | null };
      expect(value.items.map((item) => item.tip_id)).toEqual([CLOUD_TIP_ID]);
      expect(value.organization?.name).toBe('工厂 A');
    }

    // Public Cloud article gets comments_enabled: true when Edge is connected
    const publicDetail = await router.read({ kind: 'article', tipId: CLOUD_TIP_ID });
    expect(publicDetail.ok).toBe(true);
    if (publicDetail.ok) {
      expect((publicDetail.value as { comments_enabled?: boolean }).comments_enabled).toBe(true);
    }

    // Edge article routes directly to Edge without hitting Cloud
    const edgeDetail = await router.read({ kind: 'article', tipId: EDGE_TIP_ID });
    expect(edgeDetail.ok).toBe(true);
    if (edgeDetail.ok) {
      expect((edgeDetail.value as { visibility?: string }).visibility).toBe('organization');
    }

    // Comments on public Cloud article go strictly to Edge
    const created = await router.createComment({
      tipId: CLOUD_TIP_ID,
      content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '内网讨论' }] }] },
    });
    expect(created.ok).toBe(true);
    expect(invokeEdgeProvider).toHaveBeenCalledWith(
      EDGE_PROVIDER,
      expect.objectContaining({
        method: 'POST',
        path: `/articles/${CLOUD_TIP_ID}/comments`,
      }),
    );
  });

  it('merges tags, deduplicates shared feature targets, rewrites cross-source tag IDs on prepare, and routes submit to Edge', async () => {
    const { router, requestCloud, invokeEdgeProvider } = makeRouter({
      hasEdge: true,
      requestCloud: async (req) => {
        if (req.kind === 'tags') {
          return {
            ok: true,
            value: {
              items: [
                {
                  id: CLOUD_TAG_ID,
                  scope: 'public',
                  name: '面聊',
                  slug: 'meeting',
                  target: { type: 'builtin', id: 'meeting' },
                  pinned: true,
                  tip_count: 3,
                },
              ],
              feature_candidates: [
                {
                  scope: 'public',
                  name: '面聊',
                  target: { type: 'builtin', id: 'meeting' },
                  tag_id: CLOUD_TAG_ID,
                },
              ],
            },
          };
        }
        if (req.kind === 'feature-counts') {
          return { ok: true, value: { counts: { 'builtin:meeting': 3 } } };
        }
        if (req.kind === 'prepare') {
          return { ok: true, value: { version_id: CLOUD_VER_ID, upload_tickets: [] } };
        }
        return { ok: true, value: { items: [], next_cursor: null } };
      },
      invokeEdge: async (_provider, args) => {
        if (args.path === '/tags') {
          return {
            items: [
              {
                id: EDGE_TAG_ID,
                scope: 'organization',
                name: '面聊',
                slug: 'meeting',
                target: { type: 'builtin', id: 'meeting' },
                pinned: false,
                tip_count: 2,
              },
              {
                id: EDGE_FREE_TAG_ID,
                scope: 'organization',
                name: '产线排程',
                slug: 'line-plan',
                target: null,
                pinned: false,
                tip_count: 1,
              },
            ],
            feature_candidates: [
              {
                scope: 'organization',
                name: '排程工作台',
                target: { type: 'workbench', id: 'wb-1' },
                tag_id: null,
              },
            ],
          };
        }
        if (typeof args.path === 'string' && args.path.startsWith('/feature-counts')) {
          return { counts: { 'builtin:meeting': 2, 'workbench:wb-1': 4 } };
        }
        if (args.path === '/prepare' && args.method === 'POST') {
          return { version_id: EDGE_VER_ID, upload_tickets: [] };
        }
        if (args.path === `/submissions/${EDGE_TIP_ID}/${EDGE_VER_ID}/submit` && args.method === 'POST') {
          return { ok: true };
        }
        if (args.bytesBase64) {
          return {
            id: '99999999-9999-4999-8999-999999999999',
            mime_type: 'image/png',
            size_bytes: 4,
            url: 'https://edge.local/img',
          };
        }
        return { items: [], next_cursor: null, organization: { id: ORG_ID, name: '工厂 A' } };
      },
    });

    const tags = await router.read({ kind: 'tags', scope: 'all' });
    expect(tags.ok).toBe(true);
    if (tags.ok) {
      const value = tags.value as { items: Array<{ name: string; tip_count?: number }>; feature_candidates: unknown[] };
      // Shared builtin:meeting is deduplicated with summed tip_count (2 + 3 = 5)
      expect(value.items).toHaveLength(2);
      const meetingTag = value.items.find((t) => t.name === '面聊');
      expect(meetingTag?.tip_count).toBe(5);
      expect(value.feature_candidates).toHaveLength(2);
    }

    // Feature counts sum Cloud + Edge
    const counts = await router.read({ kind: 'feature-counts', targets: ['builtin:meeting', 'workbench:wb-1'] });
    expect(counts).toEqual({
      ok: true,
      value: { counts: { 'builtin:meeting': 5, 'workbench:wb-1': 4 } },
    });

    // Prepare org tip using Cloud's tag ID rewrites it to { name, target } for Edge
    const prepared = await router.writeFromBridge({
      kind: 'prepare',
      body: {
        tip_id: EDGE_TIP_ID,
        version_id: EDGE_VER_ID,
        visibility: 'organization',
        tags: [{ id: CLOUD_TAG_ID }],
      },
    });
    expect(prepared.ok).toBe(true);
    expect(invokeEdgeProvider).toHaveBeenCalledWith(
      EDGE_PROVIDER,
      expect.objectContaining({
        method: 'POST',
        path: '/prepare',
        body: expect.objectContaining({
          tip_id: EDGE_TIP_ID,
          tags: [{ name: '面聊', target: { type: 'builtin', id: 'meeting' } }],
        }),
      }),
    );

    // Subsequent submit routes directly to Edge without hitting Cloud
    const submitted = await router.writeFromBridge({
      kind: 'submit',
      tipId: EDGE_TIP_ID,
      versionId: EDGE_VER_ID,
      body: { user_id: USER_ID },
    });
    expect(submitted.ok).toBe(true);
    expect(invokeEdgeProvider).toHaveBeenCalledWith(
      EDGE_PROVIDER,
      expect.objectContaining({
        method: 'POST',
        path: `/submissions/${EDGE_TIP_ID}/${EDGE_VER_ID}/submit`,
      }),
    );

    // Prepare public tip strips visibility and rewrites Edge tag ID to { name } for Cloud
    await router.writeFromBridge({
      kind: 'prepare',
      body: {
        tip_id: CLOUD_TIP_ID,
        version_id: CLOUD_VER_ID,
        visibility: 'public',
        tags: [{ id: EDGE_FREE_TAG_ID }],
      },
    });
    expect(requestCloud).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'prepare',
        body: expect.objectContaining({
          tip_id: CLOUD_TIP_ID,
          tags: [{ name: '产线排程' }],
        }),
      }),
    );
    const prepareCloudCall = requestCloud.mock.calls.find((c) => c[0].kind === 'prepare')?.[0];
    expect(prepareCloudCall && 'body' in prepareCloudCall ? 'visibility' in prepareCloudCall.body : true).toBe(false);

    // Comment image upload goes to Edge upload provider with base64 encoding
    const uploaded = await router.uploadCommentImage({
      tipId: CLOUD_TIP_ID,
      mimeType: 'image/png',
      bytes: new Uint8Array([1, 2, 3, 4]),
    });
    expect(uploaded.ok).toBe(true);
    expect(invokeEdgeProvider).toHaveBeenCalledWith(
      EDGE_UPLOAD_PROVIDER,
      expect.objectContaining({
        tipId: CLOUD_TIP_ID,
        mimeType: 'image/png',
        bytesBase64: Buffer.from([1, 2, 3, 4]).toString('base64'),
      }),
    );
  });

  it('gracefully falls back to Cloud public tips when Edge is installed but disconnected', async () => {
    const { router } = makeRouter({
      hasEdge: true,
      requestCloud: async (req) => {
        if (req.kind === 'articles') {
          return {
            ok: true,
            value: {
              items: [
                {
                  id: CLOUD_VER_ID,
                  tip_id: CLOUD_TIP_ID,
                  title: 'Public Tip',
                  author: 'Alice',
                  state: 'published',
                  submitted_at: '2026-12-20T00:00:00.000Z',
                  published_at: '2026-12-20T01:00:00.000Z',
                },
              ],
              next_cursor: null,
            },
          };
        }
        return { ok: true, value: { items: [], next_cursor: null } };
      },
      invokeEdge: async () => {
        throw Object.assign(new Error('Edge 未登录'), { status: 401, code: 'auth_required' });
      },
    });

    const allPage = await router.read({ kind: 'articles', scope: 'all' });
    expect(allPage.ok).toBe(true);
    if (allPage.ok) {
      const value = allPage.value as { items: Array<{ tip_id: string }>; organization: unknown };
      expect(value.items.map((item) => item.tip_id)).toEqual([CLOUD_TIP_ID]);
      expect(value.organization).toBeNull();
    }
  });
});
