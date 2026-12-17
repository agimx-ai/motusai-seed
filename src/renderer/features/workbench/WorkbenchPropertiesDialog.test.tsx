// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type {
  DataCatalog,
  WorkbenchAppMeta,
  WorkbenchManifestAppEntry,
} from '@motus-ai/seed-sdk/workbench/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeedInstalledPlugin } from '../../../shared/contracts';
import { SeedI18nProvider } from '../../i18n';
import { WorkbenchPropertiesDialog } from './WorkbenchPropertiesDialog';

afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

function setupI18nEnv(locale = 'zh-CN') {
  window.motusSeed = {
    snapshot: async () => ({ locale, languagePreference: locale }),
    subscribe: () => () => {},
  } as unknown as typeof window.motusSeed;
}

const SAMPLE_CATALOG: DataCatalog = {
  schema_version: 1,
  factory_id: 'factory-1',
  factory_name: 'AGIMX',
  generated_at: '2026-12-15T00:00:00Z',
  datasets: [
    {
      dataset_id: 'cst_resumes',
      display_name: '候选人简历表',
      description: '',
      primary_key: 'id',
      fields: [{ name: 'id', label: 'ID', type: 'string', filterable: true, sortable: false, nullable: false, masked: false }],
      operations: ['read'],
      cache_policy: { kind: 'no_store' },
      max_page_size: 100,
    },
  ],
};

const SAMPLE_PLUGINS: SeedInstalledPlugin[] = [
  {
    id: 'com.motusai.seed.excel',
    name: { zh_Hans: 'Excel 工具', en_US: 'Excel Tools' },
    version: '1.0.0',
    enabled: true,
    status: 'ready',
    capabilities: [{ id: 'excel.export', description: 'Export Excel' }],
  } as unknown as SeedInstalledPlugin,
  {
    id: 'com.motusai.seed.mail',
    name: { zh_Hans: '邮件发送', en_US: 'Mail Sender' },
    version: '1.0.0',
    enabled: false,
    status: 'stopped',
    capabilities: [{ id: 'mail.send', description: 'Send Email' }],
  } as unknown as SeedInstalledPlugin,
];

const SAMPLE_META: WorkbenchAppMeta = {
  id: 'recruitment-workbench',
  name: '招聘简历库',
  description: '团队招聘简历筛选与岗位管理工作台',
  icon: 'briefcase',
  template: 'blank',
  workbenchApiVersion: 1,
  minSeedVersion: '0.4.0',
  datasets: ['cst_resumes', 'plg_resume_collector_62b487.resumes', 'missing_external_ds'],
  capabilities: ['excel.export', 'mail.send', 'epl_recruitment_requirements'],
};

describe('WorkbenchPropertiesDialog', () => {
  it('renders shared provenance, dataset display names, capability readiness, and copies workbench ID', async () => {
    setupI18nEnv('zh-CN');
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    const sharedApp: WorkbenchManifestAppEntry = {
      id: 'recruitment-workbench',
      name: '招聘简历库',
      description: '',
      icon: 'briefcase',
      pinned: false,
      order: 0,
      updatedAt: '2026-12-15T06:00:00.000Z',
      cloud: {
        workbenchId: '22b9be0e-ae24-4289-b9f8-20f7fd26775f',
        dataSpaceId: 'ds-1',
        role: 'shared',
        permission: 'allow_fork',
        dataAccess: 'read_write',
        headSeq: 36,
        isFork: false,
        ownerDisplayName: 'Siting Chen',
        ownerUsername: 'siting',
      },
    };

    render(
      <SeedI18nProvider>
        <WorkbenchPropertiesDialog
          open
          onClose={vi.fn()}
          app={sharedApp}
          meta={SAMPLE_META}
          organizationName="AGIMX"
          catalog={SAMPLE_CATALOG}
          datasetDisplayNames={{ 'plg_resume_collector_62b487.resumes': '简历记录' }}
          plugins={SAMPLE_PLUGINS}
        />
      </SeedI18nProvider>,
    );

    expect(await screen.findByRole('heading', { name: '招聘简历库' })).toBeTruthy();
    expect(screen.queryByText('工作台属性')).toBeNull();
    expect(screen.getByText('分享人')).toBeTruthy();
    expect(screen.getByText('Siting Chen')).toBeTruthy();
    expect(screen.getByText('允许复制一份 · 协作读写')).toBeTruthy();
    expect(screen.getByText('AGIMX')).toBeTruthy();
    expect(screen.getByText('#36')).toBeTruthy();
    expect(screen.getByText('22b9be0e-ae24-4289-b9f8-20f7fd26775f')).toBeTruthy();

    // Datasets: matched name only (no raw ID alongside) + fallback raw ID when unmatched
    expect(screen.getByText('候选人简历表')).toBeTruthy();
    expect(screen.queryByText('cst_resumes')).toBeNull();
    const managedChip = screen.getByText('简历记录').closest('[title]');
    expect(managedChip?.getAttribute('title')).toBe('plg_resume_collector_62b487.resumes');
    expect(managedChip?.tagName).toBe('SPAN');
    expect(screen.queryByText('plg_resume_collector_62b487.resumes')).toBeNull();
    expect(screen.getByText('missing_external_ds')).toBeTruthy();

    // Capabilities 3 states: ready / disabled / missing + localized provider names
    expect(screen.getByText('Excel 工具')).toBeTruthy();
    expect(screen.getByText('邮件发送')).toBeTruthy();
    expect(screen.getByText('已就绪')).toBeTruthy();
    expect(screen.getByText('未启用')).toBeTruthy();
    expect(screen.getByText('本机未安装')).toBeTruthy();

    // Non-fork hides upstream lineage section
    expect(screen.queryByText('上游血缘')).toBeNull();

    // Copy workbench ID
    fireEvent.click(screen.getByRole('button', { name: '复制工作台 ID' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('22b9be0e-ae24-4289-b9f8-20f7fd26775f');
    });
  });

  it('renders fork lineage with live upstream and triggers sync action, or deleted tag when upstream is gone', async () => {
    setupI18nEnv('zh-CN');
    const onClose = vi.fn();
    const onAdoptUpstream = vi.fn();

    const forkApp: WorkbenchManifestAppEntry = {
      id: 'afu-review-fork',
      name: 'AFU 高管终审工作台 (Fork)',
      description: '',
      icon: 'layout-grid',
      pinned: false,
      order: 0,
      updatedAt: '2026-12-08T10:24:45.000Z',
      cloud: {
        workbenchId: 'wb-fork-1',
        dataSpaceId: 'ds-fork-1',
        role: 'owner',
        permission: 'owner',
        dataAccess: 'read_write',
        headSeq: 2,
        isFork: true,
        ownerDisplayName: '林超宇',
        upstreamWorkbenchId: 'wb-upstream-1',
        upstreamTitle: 'AFU 高管终审工作台',
        upstreamAlive: true,
        upstreamOwnerDisplayName: 'Kelvin',
        forkedFromCommitSeq: 2,
      },
    };

    const { rerender } = render(
      <SeedI18nProvider>
        <WorkbenchPropertiesDialog
          open
          onClose={onClose}
          app={forkApp}
          meta={{ ...SAMPLE_META, datasets: [], capabilities: [] }}
          syncStatus={{
            is_fork: true,
            upstream_alive: true,
            upstream_title: 'AFU 高管终审工作台',
            upstream_owner_display_name: 'Kelvin',
            forked_from_commit_seq: 2,
            ahead_count: 1,
            behind_count: 3,
          }}
          onAdoptUpstream={onAdoptUpstream}
        />
      </SeedI18nProvider>,
    );

    expect(await screen.findByText('上游血缘')).toBeTruthy();
    expect(screen.getByText('AFU 高管终审工作台')).toBeTruthy();
    expect(screen.getByText('Kelvin')).toBeTruthy();
    expect(screen.getByText('基于上游 #2 复制 · 领先 1 · 落后 3')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '同步更新' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onAdoptUpstream).toHaveBeenCalledTimes(1);

    rerender(
      <SeedI18nProvider>
        <WorkbenchPropertiesDialog
          open
          onClose={onClose}
          app={forkApp}
          meta={{ ...SAMPLE_META, datasets: [], capabilities: [] }}
          syncStatus={{
            is_fork: true,
            upstream_alive: false,
            upstream_title: 'AFU 高管终审工作台',
            upstream_owner_display_name: 'Kelvin',
            forked_from_commit_seq: 2,
            ahead_count: 1,
            behind_count: 0,
          }}
        />
      </SeedI18nProvider>,
    );

    expect(screen.getByText('上游已删除')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '同步更新' })).toBeNull();
  });

  it('hides cloud/upstream sections for local-only workbenches without dependencies', async () => {
    setupI18nEnv('zh-CN');
    const localApp: WorkbenchManifestAppEntry = {
      id: 'local-notes',
      name: '本地临时看板',
      description: '草稿看板',
      icon: 'layout-grid',
      pinned: false,
      order: 0,
      updatedAt: '2026-12-15T06:00:00.000Z',
    };

    render(
      <SeedI18nProvider>
        <WorkbenchPropertiesDialog
          open
          onClose={vi.fn()}
          app={localApp}
          meta={{
            id: 'local-notes',
            name: '本地临时看板',
            description: '草稿看板',
            icon: 'layout-grid',
            template: 'blank',
            workbenchApiVersion: 1,
            minSeedVersion: '0.4.0',
            datasets: [],
            capabilities: [],
          }}
        />
      </SeedI18nProvider>,
    );

    expect(await screen.findByText('仅本地')).toBeTruthy();
    expect(screen.getByText('local-notes')).toBeTruthy();
    expect(screen.queryByText('归属与来源')).toBeNull();
    expect(screen.queryByText('上游血缘')).toBeNull();
    expect(screen.getByText('无外部数据集或插件依赖')).toBeTruthy();
  });

  it('shows shimmer skeleton for at least minSkeletonMs to prevent flicker on fast loads', async () => {
    setupI18nEnv('zh-CN');
    vi.useFakeTimers();

    const sharedApp: WorkbenchManifestAppEntry = {
      id: 'recruitment-workbench',
      name: '招聘简历库',
      description: '',
      icon: 'briefcase',
      pinned: false,
      order: 0,
      updatedAt: '2026-12-15T06:00:00.000Z',
      cloud: {
        workbenchId: '22b9be0e-ae24-4289-b9f8-20f7fd26775f',
        dataSpaceId: 'ds-1',
        role: 'shared',
        permission: 'allow_fork',
        dataAccess: 'read_write',
        headSeq: 36,
        isFork: false,
        ownerDisplayName: 'Siting Chen',
      },
    };

    const { rerender } = render(
      <SeedI18nProvider>
        <WorkbenchPropertiesDialog
          open
          onClose={vi.fn()}
          app={sharedApp}
          meta={null}
          metaLoading
          cloudRefreshing
          organizationName="AGIMX"
          catalog={SAMPLE_CATALOG}
          datasetDisplayNames={{ 'plg_resume_collector_62b487.resumes': '简历记录' }}
          plugins={SAMPLE_PLUGINS}
        />
      </SeedI18nProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });

    const skeleton = document.querySelector('[data-slot="workbench-properties-skeleton"]');
    expect(skeleton).toBeTruthy();
    expect(skeleton?.querySelector('.seed-skeleton-shimmer')).toBeTruthy();
    expect(screen.queryByText('归属与来源')).toBeNull();

    // Finish loading after 50ms — skeleton should still stay visible until 320ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
    rerender(
      <SeedI18nProvider>
        <WorkbenchPropertiesDialog
          open
          onClose={vi.fn()}
          app={sharedApp}
          meta={SAMPLE_META}
          metaLoading={false}
          cloudRefreshing={false}
          organizationName="AGIMX"
          catalog={SAMPLE_CATALOG}
          datasetDisplayNames={{ 'plg_resume_collector_62b487.resumes': '简历记录' }}
          plugins={SAMPLE_PLUGINS}
        />
      </SeedI18nProvider>,
    );

    expect(document.querySelector('[data-slot="workbench-properties-skeleton"]')).toBeTruthy();
    expect(screen.queryByText('归属与来源')).toBeNull();

    // Before 320ms total (50 + 250 = 300ms), skeleton remains visible
    await act(async () => {
      await vi.advanceTimersByTimeAsync(250);
    });
    expect(document.querySelector('[data-slot="workbench-properties-skeleton"]')).toBeTruthy();

    // Past 320ms total (300 + 30 = 330ms), real content appears cleanly
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30);
    });
    expect(document.querySelector('[data-slot="workbench-properties-skeleton"]')).toBeNull();
    expect(screen.getByText('归属与来源')).toBeTruthy();
    expect(screen.getByText('Siting Chen')).toBeTruthy();
  });

  it('treats an unpublished cloud draft (status draft, headSeq 0) as local-only in properties', async () => {
    setupI18nEnv('zh-CN');
    const draftApp: WorkbenchManifestAppEntry = {
      id: 'app-fp2xjl9',
      name: '你好',
      description: '',
      icon: 'layout-grid',
      pinned: false,
      order: 0,
      updatedAt: '2026-12-16T01:10:00Z',
      cloud: {
        workbenchId: 'd9d3458c-a1ef-4936-b0f6-1168b77ac99f',
        dataSpaceId: 'ds-draft',
        role: 'owner',
        permission: 'owner',
        dataAccess: 'read_write',
        status: 'draft',
        headSeq: 0,
        isFork: false,
      },
    };

    render(
      <SeedI18nProvider>
        <WorkbenchPropertiesDialog
          open
          onClose={vi.fn()}
          app={draftApp}
          meta={{
            id: 'app-fp2xjl9',
            name: '你好',
            description: '',
            icon: 'layout-grid',
            template: 'blank',
            workbenchApiVersion: 1,
            minSeedVersion: '0.4.0',
            datasets: [],
            capabilities: [],
          }}
        />
      </SeedI18nProvider>,
    );

    expect(await screen.findByText('仅本地')).toBeTruthy();
    expect(screen.queryByText('#0')).toBeNull();
    expect(screen.queryByText('所有者')).toBeNull();
    expect(screen.queryByText('当前权限')).toBeNull();
    expect(screen.getByText('app-fp2xjl9')).toBeTruthy();
  });
});
