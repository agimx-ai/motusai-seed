// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import type { WorkbenchManifestAppEntry } from '@motus-ai/seed-sdk/workbench/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../../i18n/resources';
import { pluginSidebar } from '../plugins/plugin-sidebar';
import { WorkbenchCloudModal, parseWorkbenchIdFromInput } from './WorkbenchCloudModal';
import { workbenchSidebar } from './workbench-sidebar-store';

const SAMPLE_APP: WorkbenchManifestAppEntry = {
  id: 'app-channel-1',
  name: '渠道填报工作台',
  description: '',
  icon: 'layout-grid',
  pinned: false,
  order: 0,
  updatedAt: '2026-11-30T00:00:00.000Z',
  cloud: {
    workbenchId: 'wb-123',
    dataSpaceId: 'ds-123',
    role: 'owner',
    permission: 'owner',
    dataAccess: 'read_write',
    headSeq: 1,
    isFork: false,
    webUrl: 'http://127.0.0.1:43281/w/wb-123',
  },
};

function setupWorkbenchBridge(options?: {
  owned?: Array<Record<string, unknown>>;
  sharedWithMe?: Array<Record<string, unknown>>;
  shares?: Array<{
    id: string;
    target_type: 'user' | 'department' | 'org' | 'public';
    target_value: string;
    permission: string;
    data_access: string;
  }>;
  hasLocalChanges?: boolean;
  publishChannels?: Array<{
    id: string;
    name: string;
    icon_url?: string;
  }>;
  channelPublications?: Array<{
    channel: string;
    visibility: 'off' | 'org' | 'custom';
    data_access: 'read' | 'read_write';
    department_ids: string[];
    user_ids: string[];
  }>;
  webSnapshots?: Array<{
    id: string;
    workbench_id: string;
    title: string;
    theme: 'light' | 'dark';
    size_bytes: number;
    access_mode: 'public' | 'passcode';
    passcode: string | null;
    expires_at: string | null;
    expired: boolean;
    created_at: string;
    share_path: string;
    share_url?: string;
  }>;
  directory?: Record<string, unknown>;
}) {
  const snapshotStore = [...(options?.webSnapshots ?? [])];
  let shareStore = options?.shares
    ? [...options.shares]
    : [
        {
          id: 'share-org',
          target_type: 'org' as const,
          target_value: 'org-1',
          permission: 'view_only',
          data_access: 'read',
        },
      ];
  let webSnapshotsEnabled = true;
  const workbenchCall = vi.fn(async (op: { type: string; [key: string]: unknown }) => {
    if (op.type === 'cloud.available') return { available: true };
    if (op.type === 'cloud.list') {
      return {
        owned: options?.owned ?? [
          {
            id: 'wb-123',
            slug: 'wb-123',
            title: '渠道填报工作台',
            description: '',
            owner_username: 'owner',
            owner_display_name: 'Owner',
            data_space_id: 'ds-123',
            head_seq: 1,
            is_fork: false,
            upstream_title: null,
            ahead_count: 0,
            behind_count: 0,
            fork_count: 0,
            share_count: 1,
            data_record_count: 0,
            updated_at: '2026-11-30T00:00:00.000Z',
          },
        ],
        shared_with_me: options?.sharedWithMe ?? [],
        web_origin: 'http://127.0.0.1:43281',
      };
    }
    if (op.type === 'cloud.shares') {
      return {
        shares: [...shareStore],
      };
    }
    if (op.type === 'cloud.sync_shares') {
      const nextTargets = Array.isArray(op.targets)
        ? (op.targets as Array<{ targetType: 'user' | 'department' | 'org'; targetValue: string }>)
        : [];
      shareStore = nextTargets.map((item, idx) => ({
        id: `share-${idx}`,
        target_type: item.targetType,
        target_value: item.targetValue,
        permission: String(op.permission ?? 'view_only'),
        data_access: String(op.dataAccess ?? 'read'),
      }));
      return { shares: [...shareStore] };
    }
    if (op.type === 'cloud.local_status') {
      return {
        published: true,
        hasLocalChanges: options?.hasLocalChanges ?? false,
      };
    }
    if (op.type === 'cloud.publish_channels') {
      return { channels: options?.publishChannels ?? [] };
    }
    if (op.type === 'cloud.channel_publications') {
      return { publications: options?.channelPublications ?? [] };
    }
    if (op.type === 'cloud.list_web_snapshots') {
      return { enabled: webSnapshotsEnabled, snapshots: [...snapshotStore] };
    }
    if (op.type === 'cloud.set_web_snapshots_enabled') {
      webSnapshotsEnabled = Boolean(op.enabled);
      return { enabled: webSnapshotsEnabled };
    }
    if (op.type === 'cloud.create_web_snapshot') {
      const created = {
        id: 'snap_created1',
        workbench_id: 'wb-123',
        title: String(op.title ?? '渠道填报工作台'),
        theme: (op.theme === 'dark' ? 'dark' : 'light') as 'light' | 'dark',
        size_bytes: JSON.stringify(op.payload ?? {}).length,
        access_mode: (op.accessMode === 'passcode' ? 'passcode' : 'public') as 'public' | 'passcode',
        passcode: op.accessMode === 'passcode' ? String(op.passcode ?? 'AB12').toUpperCase() : null,
        expires_at:
          typeof op.expiresInDays === 'number'
            ? new Date(Date.now() + op.expiresInDays * 24 * 60 * 60 * 1000).toISOString()
            : null,
        expired: false,
        created_at: '2026-12-23T03:30:00.000Z',
        share_path: '/s/snap_created1',
        share_url: 'http://127.0.0.1:43281/s/snap_created1',
      };
      snapshotStore.unshift(created);
      return { snapshot: created };
    }
    if (op.type === 'cloud.revoke_web_snapshot') {
      const idx = snapshotStore.findIndex((s) => s.id === op.snapshotId);
      if (idx >= 0) snapshotStore.splice(idx, 1);
      return { ok: true, id: op.snapshotId };
    }
    if (op.type === 'cloud.update_channel_publication') {
      const nextPub = {
        channel: op.channel,
        visibility: op.visibility,
        data_access: op.dataAccess ?? 'read',
        department_ids: op.departmentIds ?? [],
        user_ids: op.userIds ?? [],
        updated_at: '2026-12-08T12:00:00.000Z',
      };
      return {
        publication: nextPub,
        publications: [nextPub],
      };
    }
    if (op.type === 'cloud.directory') {
      return (
        options?.directory ?? {
          organization_name: '测试企业',
          current_user_id: 'u-self',
          departments: [
            {
              name: '研发部',
              members: [
                {
                  id: 'u-1',
                  username: 'alice',
                  display_name: '张三',
                  department: '研发部',
                  role: 'member',
                },
              ],
            },
          ],
          unassigned_members: [
            {
              id: 'u-self',
              username: 'owner',
              display_name: '我',
              department: '',
              role: 'admin',
            },
          ],
        }
      );
    }
    if (op.type === 'cloud.fork') {
      return { appId: 'copied-app-1' };
    }
    return {};
  });

  Object.defineProperty(window, 'motusSeed', {
    configurable: true,
    value: { workbenchCall },
  });
  return { workbenchCall };
}

describe('WorkbenchCloudModal link copy', () => {
  beforeEach(() => {
    workbenchSidebar.resetForTest();
    setupWorkbenchBridge();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    workbenchSidebar.resetForTest();
    vi.unstubAllGlobals();
  });

  it('copies Seed client link and public snapshot link via window.motusWindow.copyText even when navigator.clipboard fails', async () => {
    setupWorkbenchBridge({
      webSnapshots: [
        {
          id: 'snap_public01',
          workbench_id: 'wb-123',
          title: '渠道填报工作台',
          theme: 'light',
          size_bytes: 120,
          access_mode: 'public',
          passcode: null,
          expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
          expired: false,
          created_at: '2026-12-23T03:00:00.000Z',
          share_path: '/s/snap_public01',
          share_url: 'http://127.0.0.1:43281/s/snap_public01',
        },
      ],
    });
    const copyText = vi.fn(async () => {});
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin', copyText },
    });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new DOMException('Document is not focused.', 'NotAllowedError');
        }),
      },
    });
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '');

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    const copyClientBtn = await screen.findByRole('button', { name: '复制客户端链接' });
    const copyWebBtn = await screen.findByRole('button', { name: '复制网页链接' });
    const webLink = screen.getByRole('link', { name: '在浏览器中打开' });

    expect(webLink.getAttribute('href')).toBe('http://127.0.0.1:43281/s/snap_public01');
    expect(webLink.getAttribute('target')).toBe('_blank');
    expect(webLink.getAttribute('rel')).toBe('noopener noreferrer');
    expect(copyClientBtn.getAttribute('title')).toBeNull();
    expect(copyWebBtn.getAttribute('title')).toBeNull();

    fireEvent.click(copyClientBtn);
    await waitFor(() => {
      expect(copyText).toHaveBeenCalledWith('motusai-seed://workbench/wb-123');
    });
    expect(successSpy).toHaveBeenCalledWith('已复制客户端链接');

    fireEvent.click(copyWebBtn);
    await waitFor(() => {
      expect(copyText).toHaveBeenCalledWith('http://127.0.0.1:43281/s/snap_public01');
    });
    expect(successSpy).toHaveBeenCalledWith('已复制快照链接，无需登录即可打开');
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('falls back to navigator.clipboard.writeText and supports passcode copy and independent revoke', async () => {
    const { workbenchCall } = setupWorkbenchBridge({
      webSnapshots: [
        {
          id: 'snap_code001',
          workbench_id: 'wb-123',
          title: '渠道填报工作台',
          theme: 'light',
          size_bytes: 120,
          access_mode: 'passcode',
          passcode: 'K9M2',
          expires_at: null,
          expired: false,
          created_at: '2026-12-23T03:00:00.000Z',
          share_path: '/s/snap_code001',
          share_url: 'http://127.0.0.1:43281/s/snap_code001',
        },
      ],
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: undefined,
    });
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '');

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    const copyBtn = await screen.findByRole('button', { name: '复制链接和访问码' });
    fireEvent.click(copyBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('渠道填报工作台\nhttp://127.0.0.1:43281/s/snap_code001\n访问码：K9M2');
    });
    expect(successSpy).toHaveBeenCalledWith('已复制快照链接和访问码');

    const revokeBtn = screen.getByRole('button', { name: '撤销此快照' });
    fireEvent.click(revokeBtn);
    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.revoke_web_snapshot',
        appId: SAMPLE_APP.id,
        snapshotId: 'snap_code001',
      });
    });
    expect(screen.queryByRole('button', { name: '撤销此快照' })).toBeNull();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('defaults to off when no snapshots exist, expands on public selection, creates snapshot without hint text, and revokes all on off', async () => {
    const origScrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = vi.fn();
    try {
    const { workbenchCall } = setupWorkbenchBridge();
    const copyText = vi.fn(async () => {});
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin', copyText },
    });
    const samplePayload = {
      version: 1 as const,
      captured_at: '2026-12-23T04:00:00.000Z',
      bundle: {
        bundle_js: 'export default function App() { return null; }',
        app_css: '',
        bundle_hash: 'snap-h1',
      },
      style: { theme: 'light' as const },
      data: { collections: { orders: { rows: [{ id: 'o1' }], total: 1 } } },
    };
    const capture = vi.fn(async () => ({ payload: samplePayload, theme: 'light' as const }));
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        onCloudChanged={vi.fn(async () => {})}
        onCaptureWebSnapshot={capture}
      />,
    );

    // Wait for cloud state load — defaults to collapsed "关闭" row
    await screen.findByText('访问方式');
    expect(screen.queryByRole('button', { name: '生成页面快照' })).toBeNull();
    expect(screen.queryByText(/冻结此时此刻的只读画面/)).toBeNull();

    // Open the 访问方式 select (second combobox after 访问范围) and switch to 公开访问
    const webAccessSelect = screen.getByText('访问方式').parentElement!.parentElement!.querySelector('[role="combobox"]')!;
    fireEvent.click(webAccessSelect);
    fireEvent.click(await screen.findByRole('option', { name: '公开访问' }));

    const createBtn = await screen.findByRole('button', { name: '生成页面快照' });
    expect(screen.queryByText(/冻结此时此刻的只读画面/)).toBeNull();
    fireEvent.click(createBtn);

    await waitFor(() => {
      expect(capture).toHaveBeenCalledWith(SAMPLE_APP.id);
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.create_web_snapshot',
        appId: SAMPLE_APP.id,
        payload: samplePayload,
        title: SAMPLE_APP.name,
        theme: 'light',
        accessMode: 'public',
        expiresInDays: 7,
      });
      expect(copyText).toHaveBeenCalledWith('http://127.0.0.1:43281/s/snap_created1');
    });
    expect(successSpy).toHaveBeenCalledWith('已生成公开快照并复制链接');

    // Switch back to 关闭 — pauses web sharing while keeping snapshot history intact
    fireEvent.click(webAccessSelect);
    fireEvent.click(await screen.findByRole('option', { name: '关闭' }));
    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.set_web_snapshots_enabled',
        appId: SAMPLE_APP.id,
        enabled: false,
      });
    });
    expect(workbenchCall.mock.calls.some(([arg]) => (arg as { type?: string }).type === 'cloud.revoke_web_snapshot')).toBe(false);
    expect(successSpy).toHaveBeenCalledWith('已关闭网页快照，历史快照已保留');
    expect(screen.getByText('已暂停')).toBeTruthy();
    expect(screen.getByRole('button', { name: '撤销此快照' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '生成页面快照' })).toBeNull();

    // Switch back to 公开访问 — resumes existing snapshots without recreating
    fireEvent.click(webAccessSelect);
    fireEvent.click(await screen.findByRole('option', { name: '公开访问' }));
    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.set_web_snapshots_enabled',
        appId: SAMPLE_APP.id,
        enabled: true,
      });
    });
    expect(successSpy).toHaveBeenCalledWith('已重新开启网页快照');
    expect(screen.getByRole('link', { name: '在浏览器中打开' })).toBeTruthy();
    } finally {
      Element.prototype.scrollIntoView = origScrollIntoView;
    }
  });

  it('replaces standalone Fork data-mode bar with plain-language copy menu choices', async () => {
    const { workbenchCall } = setupWorkbenchBridge({
      sharedWithMe: [
        {
          id: 'wb-shared-1',
          slug: 'wb-shared-1',
          title: '渠道费用台账',
          description: '',
          owner_username: 'alice',
          owner_display_name: 'Alice',
          data_space_id: 'ds-shared-1',
          head_seq: 3,
          is_fork: false,
          upstream_title: null,
          ahead_count: 0,
          behind_count: 0,
          fork_count: 0,
          share_count: 1,
          data_record_count: 12,
          access: {
            role: 'shared',
            permission: 'allow_fork',
            data_access: 'read_write',
          },
          updated_at: '2026-11-30T00:00:00.000Z',
        },
      ],
    });
    vi.spyOn(toast, 'success').mockImplementation(() => '');

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={undefined}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    expect(await screen.findByText('渠道费用台账')).toBeTruthy();
    expect(screen.queryByText('Fork 数据模式')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Fork' })).toBeNull();

    // Row copy menu -> isolated & shared (paste-link row no longer shows a duplicate button)
    const copyButtons = screen.getAllByRole('button', { name: '复制一份' });
    expect(copyButtons).toHaveLength(1);
    fireEvent.click(copyButtons[0]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: /复制为独立工作台/ }));

    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.fork',
        workbenchId: 'wb-shared-1',
        dataMode: 'isolated',
      });
    });

    fireEvent.click(copyButtons[0]!);
    fireEvent.click(await screen.findByRole('menuitem', { name: /自定义视图（沿用原数据）/ }));

    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.fork',
        workbenchId: 'wb-shared-1',
        dataMode: 'shared',
      });
    });

    // Paste-link row submits directly via the single primary Open button
    const linkInput = screen.getByPlaceholderText('粘贴链接或编号');
    fireEvent.change(linkInput, { target: { value: 'motusai-seed://workbench/wb-pasted-2' } });
    fireEvent.click(screen.getAllByRole('button', { name: '打开' })[0]!);

    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.open_shared',
        workbenchId: 'wb-pasted-2',
      });
    });
  });

  it('renders jargon-free English team-share controls when locale is en-US', async () => {
    setupWorkbenchBridge({
      sharedWithMe: [
        {
          id: 'wb-en-shared',
          slug: 'wb-en-shared',
          title: 'Sales Ops Ledger',
          description: '',
          owner_username: 'bob',
          owner_display_name: 'Bob',
          data_space_id: 'ds-en-1',
          head_seq: 1,
          is_fork: false,
          upstream_title: null,
          ahead_count: 0,
          behind_count: 0,
          fork_count: 0,
          share_count: 1,
          data_record_count: 4,
          access: {
            role: 'shared',
            permission: 'allow_fork',
            data_access: 'read_write',
          },
          updated_at: '2026-11-30T00:00:00.000Z',
        },
      ],
    });
    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'en-US', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchCloudModal
          open={true}
          onClose={vi.fn()}
          activeApp={undefined}
          onCloudChanged={vi.fn(async () => {})}
        />
      </I18nextProvider>,
    );

    expect(await screen.findByText('Team Share')).toBeTruthy();
    expect(screen.getByPlaceholderText('Paste link or ID')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Open' })).toHaveLength(2);
    const duplicateButtons = screen.getAllByRole('button', { name: 'Duplicate' });
    expect(duplicateButtons).toHaveLength(1);
    fireEvent.click(duplicateButtons[0]!);
    expect(await screen.findByText('Copy as independent workbench')).toBeTruthy();
    expect(screen.getByText('Custom view (keep shared data)')).toBeTruthy();
  });

  it('rejects invalid input like "1" locally with a deduplicated error toast before calling cloud', async () => {
    const { workbenchCall } = setupWorkbenchBridge();
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '');

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={undefined}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    const linkInput = await screen.findByPlaceholderText('粘贴链接或编号');
    fireEvent.change(linkInput, { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: '打开' }));

    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith('请先粘贴有效的分享链接或工作台编号', {
        id: 'workbench-open-link-error',
      });
    });
    expect(workbenchCall).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'cloud.open_shared' }),
    );
  });

  it('parses valid share links and workbench IDs while rejecting invalid strings', () => {
    const uuid = '550e8400-e29b-41d4-a716-446655440000';
    expect(parseWorkbenchIdFromInput(`https://edge.example.com/w/${uuid}`)).toBe(uuid);
    expect(parseWorkbenchIdFromInput('https://edge.example.com/w/wb-shared-1')).toBe('wb-shared-1');
    expect(parseWorkbenchIdFromInput('motusai-seed://workbench/wb-pasted-2')).toBe('wb-pasted-2');
    expect(parseWorkbenchIdFromInput(`编号：${uuid}`)).toBe(uuid);
    expect(parseWorkbenchIdFromInput('wb_abc_123')).toBe('wb_abc_123');

    expect(parseWorkbenchIdFromInput('1')).toBe('');
    expect(parseWorkbenchIdFromInput('hello')).toBe('');
    expect(parseWorkbenchIdFromInput('https://edge.example.com/w/1')).toBe('');
    expect(parseWorkbenchIdFromInput('motusai-seed://workbench/1')).toBe('');
    expect(parseWorkbenchIdFromInput('https://edge.example.com/w/%E0%A4%A')).toBe('');
  });

  it('silently refreshes shared workbenches when a plugin notification badge updates while open', async () => {
    const sharedList: Array<Record<string, unknown>> = [];
    setupWorkbenchBridge({ sharedWithMe: sharedList });
    const owner = pluginSidebar.attach('com.example.edge');
    const handle = owner.api.register({
      id: 'inbox',
      title: '工作台通知',
      description: '',
      icon: 'share-2',
      badge: 0,
      parent: { host: 'notifications' },
      view: 'workbench-notifications',
    });

    try {
      render(
        <WorkbenchCloudModal
          open={true}
          onClose={vi.fn()}
          activeApp={undefined}
          onCloudChanged={vi.fn(async () => {})}
        />,
      );

      expect(await screen.findByText('暂无同事分享给你的工作台')).toBeTruthy();

      sharedList.push({
        id: 'wb-live-1',
        slug: 'wb-live-1',
        title: '实时推送的工作台',
        description: '',
        owner_username: 'alice',
        owner_display_name: 'Alice',
        data_space_id: 'ds-live-1',
        head_seq: 1,
        is_fork: false,
        upstream_title: null,
        ahead_count: 0,
        behind_count: 0,
        fork_count: 0,
        share_count: 1,
        data_record_count: 2,
        access: {
          role: 'shared',
          permission: 'view_only',
          data_access: 'read',
        },
        updated_at: '2026-12-03T00:00:00.000Z',
      });

      handle.update({ badge: 1, description: '1 条未读' });

      expect(await screen.findByText('实时推送的工作台')).toBeTruthy();
    } finally {
      owner.dispose();
    }
  });

  it('renders publish update as a compact lightweight button matching strip height', async () => {
    setupWorkbenchBridge({ hasLocalChanges: true });
    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    const statusLabel = await screen.findByText('本地有新修改，可同步到云端');
    const updateButton = screen.getByRole('button', { name: '发布更新' });

    expect(statusLabel.closest('button')).toBeNull();
    expect(updateButton.className).toContain('h-[22px]');
    expect(updateButton.className).toContain('text-[#007aff]');

    fireEvent.click(updateButton);
    const noteInput = await screen.findByPlaceholderText('更新说明（可选，回车直接发布）');
    const noteRow = noteInput.parentElement!;
    const publishButton = within(noteRow).getByRole('button', { name: '发布' });
    expect(noteRow.className).toContain('items-center');
    expect(publishButton.className).toContain('h-7');
    expect(publishButton.className).toContain('text-[#007aff]');
  });

  it('hides the publish update bar when local files already match cloud HEAD', async () => {
    setupWorkbenchBridge({ hasLocalChanges: false });
    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    expect(await screen.findByText('已发布到企业云端')).toBeTruthy();
    expect(await screen.findByText('v1 · 已是最新')).toBeTruthy();
    expect(screen.queryByText('本地有新修改，可同步到云端')).toBeNull();
    expect(screen.queryByRole('button', { name: '发布更新' })).toBeNull();
  });

  it('shows the publish update bar when an upstream merge commit is pending publish', async () => {
    setupWorkbenchBridge({ hasLocalChanges: false });
    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        pendingAdoptedUpstreamCommitId="upstream-commit-1"
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    expect(await screen.findByText('已合并原工作台更新，待发布')).toBeTruthy();
    expect(screen.getByRole('button', { name: '发布更新' })).toBeTruthy();
  });

  it('prefers remote head_seq, syncs sidebar dirty state, and ignores stale responses when switching apps', async () => {
    const cleanApp: WorkbenchManifestAppEntry = {
      ...SAMPLE_APP,
      id: 'app-clean-2',
      name: '干净工作台',
      cloud: {
        ...SAMPLE_APP.cloud!,
        workbenchId: 'wb-clean-2',
        headSeq: 1,
      },
    };

    const slowFirstDeferred: {
      resolve?: (val: { published: boolean; hasLocalChanges: boolean; headSeq: number }) => void;
    } = {};
    const workbenchCall = vi.fn(async (op: { type: string; appId?: string }) => {
      if (op.type === 'cloud.available') return { available: true };
      if (op.type === 'cloud.publish_channels') return { channels: [] };
      if (op.type === 'cloud.list') {
        return {
          owned: [
            {
              id: 'wb-123',
              slug: 'wb-123',
              title: '渠道填报工作台',
              description: '',
              owner_username: 'owner',
              owner_display_name: 'Owner',
              data_space_id: 'ds-123',
              head_seq: 1,
              is_fork: false,
              upstream_title: null,
              ahead_count: 0,
              behind_count: 0,
              fork_count: 0,
              share_count: 1,
              data_record_count: 0,
              updated_at: '2026-11-30T00:00:00.000Z',
            },
            {
              id: 'wb-clean-2',
              slug: 'wb-clean-2',
              title: '干净工作台',
              description: '',
              owner_username: 'owner',
              owner_display_name: 'Owner',
              data_space_id: 'ds-2',
              head_seq: 4,
              is_fork: false,
              upstream_title: null,
              ahead_count: 0,
              behind_count: 0,
              fork_count: 0,
              share_count: 0,
              data_record_count: 0,
              updated_at: '2026-12-08T00:00:00.000Z',
            },
          ],
          shared_with_me: [],
          web_origin: 'http://127.0.0.1:43281',
        };
      }
      if (op.type === 'cloud.shares') return { shares: [] };
      if (op.type === 'cloud.local_status') {
        if (op.appId === SAMPLE_APP.id) {
          return await new Promise((resolve) => {
            slowFirstDeferred.resolve = resolve;
          });
        }
        return { published: true, hasLocalChanges: false, headSeq: 4 };
      }
      return {};
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { workbenchCall },
    });

    workbenchSidebar.setAppCloudDirty(SAMPLE_APP.id, true);
    const { rerender } = render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    // Switch immediately to clean app before slow response for SAMPLE_APP resolves
    rerender(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={cleanApp}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    // Should NOT flash SAMPLE_APP's dirty strip on cleanApp while loading
    expect(screen.queryByText('本地有新修改，可同步到云端')).toBeNull();
    expect(await screen.findByText('v4 · 已是最新')).toBeTruthy();

    // Even if slow stale response resolves as dirty afterward, cleanApp must remain clean
    slowFirstDeferred.resolve?.({ published: true, hasLocalChanges: true, headSeq: 1 });
    await waitFor(() => {
      expect(screen.getByText('v4 · 已是最新')).toBeTruthy();
      expect(screen.queryByRole('button', { name: '发布更新' })).toBeNull();
    });
    expect(workbenchSidebar.snapshot().cloudDirtyAppIds).not.toContain(cleanApp.id);
  });

  it('shows recovery actions instead of popping a 404 toast when the remote workbench is missing', async () => {
    const onCloudChanged = vi.fn(async () => {});
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '');
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');
    const { workbenchCall } = setupWorkbenchBridge({ owned: [] });

    workbenchSidebar.setAppCloudDirty(SAMPLE_APP.id, true);
    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        onCloudChanged={onCloudChanged}
      />,
    );

    expect(await screen.findByText('云端工作台已不存在')).toBeTruthy();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(workbenchCall).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'cloud.shares' }));
    expect(screen.queryByText('团队协作')).toBeNull();
    expect(workbenchSidebar.snapshot().cloudDirtyAppIds).not.toContain(SAMPLE_APP.id);

    fireEvent.click(screen.getByRole('button', { name: '重新发布到企业云端' }));
    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'cloud.publish',
          appId: SAMPLE_APP.id,
          recreate: true,
        }),
      );
    });
    expect(onCloudChanged).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '解除云端关联' }));
    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.unbind',
        appId: SAMPLE_APP.id,
      });
    });
    expect(successSpy).toHaveBeenCalledWith('已解除旧的云端关联，本地工作台已保留');
  });

  it('transitions directly to published state on a single recreate click even before activeApp prop updates', async () => {
    const ownedList: Array<Record<string, unknown>> = [];
    const workbenchCall = vi.fn(async (op: { type: string; appId?: string; recreate?: boolean }) => {
      if (op.type === 'cloud.available') return { available: true };
      if (op.type === 'cloud.publish_channels') return { channels: [] };
      if (op.type === 'cloud.list') {
        return {
          owned: ownedList,
          shared_with_me: [],
          web_origin: 'http://127.0.0.1:43281',
        };
      }
      if (op.type === 'cloud.publish' && op.recreate) {
        ownedList.push({
          id: 'wb-recreated-1',
          slug: 'wb-recreated-1',
          title: '番茄时钟',
          description: '',
          owner_username: 'owner',
          owner_display_name: 'Owner',
          data_space_id: 'ds-recreated-1',
          head_seq: 1,
          is_fork: false,
          upstream_title: null,
          ahead_count: 0,
          behind_count: 0,
          fork_count: 0,
          share_count: 0,
          data_record_count: 0,
          updated_at: '2026-12-08T14:26:00.000Z',
        });
        return {
          mode: 'created',
          cloud: {
            workbenchId: 'wb-recreated-1',
            dataSpaceId: 'ds-recreated-1',
            role: 'owner',
            permission: 'owner',
            dataAccess: 'read_write',
            headSeq: 1,
            isFork: false,
          },
        };
      }
      if (op.type === 'cloud.shares') return { shares: [] };
      if (op.type === 'cloud.channel_publications') return { publications: [] };
      if (op.type === 'cloud.local_status') return { published: true, hasLocalChanges: false, headSeq: 1 };
      return {};
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { workbenchCall },
    });

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    const republishBtn = await screen.findByRole('button', { name: '重新发布到企业云端' });
    fireEvent.click(republishBtn);

    expect(await screen.findByText('已发布到企业云端')).toBeTruthy();
    expect(await screen.findByText('v1 · 已是最新')).toBeTruthy();
    expect(screen.queryByText('云端工作台已不存在')).toBeNull();
    expect(
      workbenchCall.mock.calls.filter(([call]) => (call as { type: string }).type === 'cloud.publish'),
    ).toHaveLength(1);
  });
});

describe('WorkbenchCloudModal external publish channels', () => {
  beforeEach(() => {
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    }
    if (!HTMLElement.prototype.hasPointerCapture) {
      HTMLElement.prototype.hasPointerCapture = vi.fn(() => false);
    }
    if (!HTMLElement.prototype.releasePointerCapture) {
      HTMLElement.prototype.releasePointerCapture = vi.fn();
    }
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders enabled channels in one card with official icons when safe and fallback otherwise', async () => {
    const validIcon = 'data:image/svg+xml;base64,PHN2Zy8+';
    setupWorkbenchBridge({
      publishChannels: [
        { id: 'dingtalk', name: '钉钉', icon_url: validIcon },
        { id: 'wecom', name: '企业微信', icon_url: 'javascript:alert(1)' },
      ],
      channelPublications: [
        {
          channel: 'dingtalk',
          visibility: 'org',
          data_access: 'read_write',
          department_ids: [],
          user_ids: [],
        },
      ],
    });

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    expect(await screen.findByText('外部工作台')).toBeTruthy();
    const dingtalkText = screen.getByText('钉钉');
    const wecomText = screen.getByText('企业微信');
    const dingtalkRow = dingtalkText.closest('[data-channel-row="dingtalk"]') as HTMLElement | null;
    const wecomRow = wecomText.closest('[data-channel-row="wecom"]') as HTMLElement | null;
    expect(dingtalkRow).toBeTruthy();
    expect(wecomRow).toBeTruthy();
    expect(dingtalkRow?.parentElement).toBe(wecomRow?.parentElement);
    expect(dingtalkRow?.querySelector('img')?.getAttribute('src')).toBe(validIcon);
    expect(wecomRow?.querySelector('img')).toBeNull();
    expect(screen.queryByText('钉钉工作台')).toBeNull();
    expect(screen.queryByText('企业微信工作台')).toBeNull();
    expect(screen.queryByText(/推送工作台消息/)).toBeNull();
    expect(screen.queryByText('企业工作台起始页')).toBeNull();

    // DingTalk is published (org + read_write), so permission selector is shown for DingTalk
    expect(screen.getByRole('combobox', { name: '钉钉访问权限' })).toBeTruthy();
    // WeCom defaults to off, so its permission selector stays hidden until enabled
    expect(screen.queryByRole('combobox', { name: '企业微信访问权限' })).toBeNull();
  });

  it('updates a channel scope independently without touching web share', async () => {
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');
    const { workbenchCall } = setupWorkbenchBridge({
      publishChannels: [
        { id: 'dingtalk', name: '钉钉' },
        { id: 'wecom', name: '企业微信' },
      ],
    });

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    const dingtalkScope = await screen.findByRole('combobox', { name: '钉钉可见范围' });
    fireEvent.click(dingtalkScope);
    const customOption = await screen.findByRole('option', { name: '指定范围' });
    fireEvent.click(customOption);

    const selfButton = await screen.findByRole('button', { name: /^我/ });
    expect((selfButton as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(selfButton);
    fireEvent.click(screen.getByRole('button', { name: '确定' }));

    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.update_channel_publication',
        appId: 'app-channel-1',
        channel: 'dingtalk',
        visibility: 'custom',
        dataAccess: 'read',
        departmentIds: [],
        userIds: ['u-self'],
      });
    });

    expect(
      workbenchCall.mock.calls.some(([arg]) => {
        const type = (arg as { type?: string }).type;
        return type === 'cloud.create_web_snapshot' || type === 'cloud.set_web_snapshots_enabled';
      }),
    ).toBe(false);
    expect(successSpy).toHaveBeenCalledWith('已更新钉钉可见范围（1 项）');
    expect(screen.queryByRole('combobox', { name: '企业微信访问权限' })).toBeNull();
  });

  it('prefers active organizationName over Edge default factory name in scope picker and falls back when absent', async () => {
    setupWorkbenchBridge({
      publishChannels: [{ id: 'dingtalk', name: '钉钉' }],
      directory: {
        organization_name: 'MotusAI Seed Edge',
        current_user_id: 'u-self',
        departments: [],
        unassigned_members: [],
      },
    });

    const { rerender } = render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        organizationName="AGIMX"
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    const dingtalkScope = await screen.findByRole('combobox', { name: '钉钉可见范围' });
    fireEvent.click(dingtalkScope);
    fireEvent.click(await screen.findByRole('option', { name: '指定范围' }));

    expect(await screen.findByText('AGIMX')).toBeTruthy();
    expect(screen.queryByText('MotusAI Seed Edge')).toBeNull();

    rerender(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        organizationName={null}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    expect(await screen.findByText('MotusAI Seed Edge')).toBeTruthy();
  });
});

describe('WorkbenchCloudModal multi-org auto-binding and legacy backfill', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('auto-matches the bound organization connector on Publish tab while keeping Team Share switchable', async () => {
    const providers = [
      {
        pluginId: 'com.motusai.seed.edge.org-agimx',
        displayName: 'MotusAI Seed Edge',
        organizationId: 'agimx',
        organizationName: 'Agimx',
      },
      {
        pluginId: 'com.motusai.seed.edge.org-sinno',
        displayName: 'Sinno 数据网关',
        organizationId: 'sinno',
        organizationName: 'Sinno',
      },
    ];

    const workbenchCall = vi.fn(async (op: { type: string; [key: string]: unknown }) => {
      if (op.type === 'cloud.available') {
        return {
          available: true,
          activeProviderPluginId: 'com.motusai.seed.edge.org-agimx',
          providers,
        };
      }
      if (op.type === 'cloud.list') {
        if (op.providerPluginId === 'com.motusai.seed.edge.org-sinno') {
          return {
            owned: [
              {
                id: 'wb-sinno-1',
                slug: 'sinno-reconcile',
                title: '中研销货对账协作台',
                description: '',
                owner_username: 'owner',
                owner_display_name: 'Owner',
                data_space_id: 'ds-sinno-1',
                head_seq: 3,
                is_fork: false,
                upstream_title: null,
                ahead_count: 0,
                behind_count: 0,
                fork_count: 0,
                share_count: 1,
                data_record_count: 0,
                updated_at: '2026-12-11T00:00:00.000Z',
              },
            ],
            shared_with_me: [],
            web_origin: 'http://127.0.0.1:43281',
          };
        }
        return { owned: [], shared_with_me: [], web_origin: 'http://127.0.0.1:43281' };
      }
      if (op.type === 'cloud.publish_channels') return { channels: [] };
      if (op.type === 'cloud.shares') return { shares: [] };
      if (op.type === 'cloud.local_status') return { published: true, hasLocalChanges: false, headSeq: 3 };
      if (op.type === 'cloud.channel_publications') return { publications: [] };
      if (op.type === 'cloud.directory') {
        return {
          organization_name: 'Sinno',
          departments: [],
          unassigned_members: [],
          current_user_id: 'u-self',
        };
      }
      return {};
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { workbenchCall },
    });

    const sinnoBoundApp: WorkbenchManifestAppEntry = {
      ...SAMPLE_APP,
      id: 'sinno-reconcile',
      name: '中研销货对账协作台',
      cloud: {
        ...SAMPLE_APP.cloud!,
        workbenchId: 'wb-sinno-1',
        dataSpaceId: 'ds-sinno-1',
        headSeq: 3,
        providerPluginId: 'com.motusai.seed.edge.org-sinno',
      },
    };

    const { rerender } = render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={sinnoBoundApp}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    await screen.findByText('发布');
    expect(screen.queryByRole('combobox', { name: '企业云端' })).toBeNull();
    expect(screen.queryByRole('button', { name: '团队分享' })).toBeNull();
    expect(workbenchCall).toHaveBeenCalledWith({
      type: 'cloud.list',
      providerPluginId: 'com.motusai.seed.edge.org-sinno',
    });

    fireEvent.click(screen.getAllByRole('combobox')[0]!);
    fireEvent.click(await screen.findByRole('option', { name: '指定范围' }));
    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.directory',
        providerPluginId: 'com.motusai.seed.edge.org-sinno',
      });
    });
    fireEvent.click(screen.getByRole('button', { name: /选择可查看范围/ }));

    rerender(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={undefined}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );
    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.list',
        providerPluginId: 'com.motusai.seed.edge.org-agimx',
      });
    });
    expect(screen.queryByRole('combobox', { name: '企业云端' })).toBeNull();
  });

  it('auto-discovers and backfills providerPluginId for legacy bound workbenches without false missing state', async () => {
    const providers = [
      { pluginId: 'com.motusai.seed.edge.org-agimx', displayName: 'MotusAI Seed Edge' },
      { pluginId: 'com.motusai.seed.edge.org-sinno', displayName: 'Sinno 数据网关' },
    ];

    const workbenchCall = vi.fn(async (op: { type: string; [key: string]: unknown }) => {
      if (op.type === 'cloud.available') {
        return {
          available: true,
          activeProviderPluginId: 'com.motusai.seed.edge.org-agimx',
          providers,
        };
      }
      if (op.type === 'cloud.list') {
        if (op.providerPluginId === 'com.motusai.seed.edge.org-sinno') {
          return {
            owned: [
              {
                id: 'wb-legacy-sinno',
                slug: 'sinno-legacy',
                title: '中研销货对账协作台 (Fork)',
                description: '',
                owner_username: 'owner',
                owner_display_name: 'Owner',
                data_space_id: 'ds-legacy-sinno',
                head_seq: 2,
                is_fork: true,
                upstream_title: '中研销货对账协作台',
                ahead_count: 0,
                behind_count: 0,
                fork_count: 0,
                share_count: 0,
                data_record_count: 0,
                updated_at: '2026-12-11T00:00:00.000Z',
              },
            ],
            shared_with_me: [],
            web_origin: 'http://127.0.0.1:43281',
          };
        }
        return { owned: [], shared_with_me: [], web_origin: 'http://127.0.0.1:43281' };
      }
      if (op.type === 'cloud.bind_provider') return { ok: true };
      if (op.type === 'cloud.publish_channels') return { channels: [] };
      if (op.type === 'cloud.shares') return { shares: [] };
      if (op.type === 'cloud.local_status') return { published: true, hasLocalChanges: false, headSeq: 2 };
      if (op.type === 'cloud.channel_publications') return { publications: [] };
      return {};
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { workbenchCall },
    });

    const legacyApp: WorkbenchManifestAppEntry = {
      ...SAMPLE_APP,
      id: 'sinno-legacy',
      name: '中研销货对账协作台 (Fork)',
      cloud: {
        workbenchId: 'wb-legacy-sinno',
        dataSpaceId: 'ds-legacy-sinno',
        role: 'owner',
        permission: 'owner',
        dataAccess: 'read_write',
        headSeq: 2,
        isFork: true,
      },
    };

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={legacyApp}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    expect(await screen.findByText('已发布到企业云端')).toBeTruthy();
    expect(screen.queryByText('云端工作台已不存在')).toBeNull();
    expect(screen.queryByRole('combobox', { name: '企业云端' })).toBeNull();
    expect(workbenchCall).toHaveBeenCalledWith({
      type: 'cloud.bind_provider',
      appId: 'sinno-legacy',
      providerPluginId: 'com.motusai.seed.edge.org-sinno',
    });
  });

  it('locks unpublished org-owned workbenches to their own organization connector even when another org is globally active', async () => {
    const providers = [
      {
        pluginId: 'com.motusai.seed.edge.org-agimx',
        displayName: 'AGIMX 数据网关',
        organizationId: 'agimx',
        organizationName: 'AGIMX',
      },
      {
        pluginId: 'com.motusai.seed.edge.org-sinno',
        displayName: 'Sinno 数据网关',
        organizationId: 'sinno',
        organizationName: 'Sinno',
      },
    ];

    const workbenchCall = vi.fn(async (op: { type: string; [key: string]: unknown }) => {
      if (op.type === 'cloud.available') {
        return {
          available: true,
          activeProviderPluginId: 'com.motusai.seed.edge.org-sinno',
          providers,
        };
      }
      if (op.type === 'cloud.list') {
        return { owned: [], shared_with_me: [], web_origin: 'http://127.0.0.1:43281' };
      }
      if (op.type === 'cloud.publish_channels') return { channels: [] };
      if (op.type === 'cloud.publish') {
        return {
          mode: 'created',
          cloud: {
            workbenchId: 'wb-agimx-new',
            headSeq: 1,
            providerPluginId: op.providerPluginId,
          },
        };
      }
      if (op.type === 'cloud.shares') return { shares: [] };
      if (op.type === 'cloud.local_status') return { published: true, hasLocalChanges: false, headSeq: 1 };
      if (op.type === 'cloud.channel_publications') return { publications: [] };
      return {};
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { workbenchCall },
    });
    vi.spyOn(toast, 'success').mockImplementation(() => '');

    const agimxLocalApp: WorkbenchManifestAppEntry = {
      ...SAMPLE_APP,
      id: 'agimx-local-1',
      name: 'AGIMX 本地工作台',
      organizationId: 'agimx',
      cloud: undefined,
    };

    const { rerender } = render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={agimxLocalApp}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    await screen.findByRole('button', { name: '发布到企业云端' });
    expect(screen.queryByRole('combobox', { name: '企业云端' })).toBeNull();
    expect(screen.queryByRole('button', { name: '团队分享' })).toBeNull();
    expect(workbenchCall).toHaveBeenCalledWith({
      type: 'cloud.list',
      providerPluginId: 'com.motusai.seed.edge.org-agimx',
    });

    fireEvent.click(screen.getByRole('button', { name: '发布到企业云端' }));
    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'cloud.publish',
          appId: 'agimx-local-1',
          providerPluginId: 'com.motusai.seed.edge.org-agimx',
        }),
      );
    });

    rerender(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={undefined}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );
    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.list',
        providerPluginId: 'com.motusai.seed.edge.org-sinno',
      });
    });
    expect(screen.queryByRole('combobox', { name: '企业云端' })).toBeNull();
  });

  it('routes cloud draft (status=draft, headSeq=0) and legacy org-bound workbenches cleanly without rendering a connector dropdown', async () => {
    const providers = [
      {
        pluginId: 'com.motusai.seed.edge.org-agimx',
        displayName: 'AGIMX 数据网关',
        organizationId: 'agimx',
        organizationName: 'AGIMX',
      },
    ];

    const workbenchCall = vi.fn(async (op: { type: string; [key: string]: unknown }) => {
      if (op.type === 'cloud.available') {
        return {
          available: true,
          activeProviderPluginId: 'com.motusai.seed.edge.org-agimx',
          providers,
        };
      }
      if (op.type === 'cloud.list') {
        return { owned: [], shared_with_me: [], web_origin: 'http://127.0.0.1:43281' };
      }
      if (op.type === 'cloud.publish_channels') return { channels: [] };
      if (op.type === 'cloud.fork') return { appId: 'epl-planning-fork' };
      return {};
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { workbenchCall },
    });
    vi.spyOn(toast, 'success').mockImplementation(() => '');

    const legacySharedApp: WorkbenchManifestAppEntry = {
      ...SAMPLE_APP,
      id: 'epl-planning',
      name: 'EPL 排产',
      organizationId: 'agimx',
      cloud: {
        workbenchId: 'wb-epl-1',
        dataSpaceId: 'ds-epl-1',
        role: 'shared',
        permission: 'allow_fork',
        dataAccess: 'read_write',
        headSeq: 4,
        isFork: false,
      },
    };

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={legacySharedApp}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    await screen.findByRole('button', { name: '复制为我的工作台' });
    expect(screen.queryByRole('combobox', { name: '企业云端' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '复制为我的工作台' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /复制为独立工作台/ }));

    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'cloud.fork',
        workbenchId: 'wb-epl-1',
        dataMode: 'isolated',
        providerPluginId: 'com.motusai.seed.edge.org-agimx',
      });
    });
  });

  it('shows spinners, sets aria-busy, and locks sibling actions while opening, forking, or opening by link', async () => {
    const createDeferred = <T,>() => {
      let resolve!: (value: T) => void;
      const promise = new Promise<T>((res) => {
        resolve = res;
      });
      return { promise, resolve };
    };

    let openDeferred = createDeferred<{ appId: string }>();
    let forkDeferred = createDeferred<{ appId: string }>();
    let linkDeferred = createDeferred<{ appId: string }>();

    const workbenchCall = vi.fn(async (op: { type: string; workbenchId?: string }) => {
      if (op.type === 'cloud.available') {
        return {
          available: true,
          connected: true,
          activeProviderPluginId: 'com.motusai.seed.edge.org-agimx',
          providers: [
            {
              pluginId: 'com.motusai.seed.edge.org-agimx',
              displayName: 'AGIMX 数据网关',
              organizationId: 'agimx',
              organizationName: 'AGIMX',
            },
          ],
        };
      }
      if (op.type === 'cloud.list') {
        return {
          owned: [],
          shared_with_me: [
            {
              id: 'wb-shared-1',
              slug: 'wb-shared-1',
              title: '面试工作台-V1.0',
              description: '',
              owner_username: 'chensiting',
              owner_display_name: '陈思婷',
              data_space_id: 'ds-1',
              head_seq: 1,
              is_fork: false,
              upstream_title: null,
              ahead_count: 0,
              behind_count: 0,
              fork_count: 0,
              share_count: 1,
              data_record_count: 0,
              access: { role: 'shared', permission: 'allow_fork', data_access: 'read_write' },
              updated_at: '2026-12-17T00:00:00.000Z',
            },
            {
              id: 'wb-shared-2',
              slug: 'wb-shared-2',
              title: '生产排产',
              description: '',
              owner_username: 'luhao',
              owner_display_name: '卢浩',
              data_space_id: 'ds-2',
              head_seq: 1,
              is_fork: false,
              upstream_title: null,
              ahead_count: 0,
              behind_count: 0,
              fork_count: 0,
              share_count: 1,
              data_record_count: 0,
              access: { role: 'shared', permission: 'allow_fork', data_access: 'read_write' },
              updated_at: '2026-12-17T00:00:00.000Z',
            },
          ],
          web_origin: 'http://127.0.0.1:43281',
        };
      }
      if (op.type === 'cloud.open_shared' && op.workbenchId === 'wb-shared-1') {
        return await openDeferred.promise;
      }
      if (op.type === 'cloud.open_shared' && op.workbenchId === 'wb-link-9') {
        return await linkDeferred.promise;
      }
      if (op.type === 'cloud.fork') {
        return await forkDeferred.promise;
      }
      return {};
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { workbenchCall },
    });
    vi.spyOn(toast, 'success').mockImplementation(() => '');

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={undefined}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    expect(await screen.findByText('面试工作台-V1.0')).toBeTruthy();

    const getControls = () => {
      const linkInput = screen.getByPlaceholderText('粘贴链接或编号') as HTMLInputElement;
      const openBtns = screen.getAllByRole('button', { name: '打开' }) as HTMLButtonElement[];
      const copyBtns = screen.getAllByRole('button', { name: '复制一份' }) as HTMLButtonElement[];
      return {
        linkInput,
        linkOpenBtn: openBtns[0]!,
        row1OpenBtn: openBtns[1]!,
        row2OpenBtn: openBtns[2]!,
        row1CopyBtn: copyBtns[0]!,
        row2CopyBtn: copyBtns[1]!,
      };
    };

    // 1) Row Open in-flight
    fireEvent.click(getControls().row1OpenBtn);
    await waitFor(() => {
      const c = getControls();
      expect(c.row1OpenBtn.getAttribute('aria-busy')).toBe('true');
      expect(c.row1OpenBtn.querySelector('.animate-spin')).toBeTruthy();
      expect(c.row1OpenBtn.disabled).toBe(true);
      expect(c.row1CopyBtn.disabled).toBe(true);
      expect(c.row1CopyBtn.getAttribute('aria-busy')).toBeNull();
      expect(c.row2OpenBtn.disabled).toBe(true);
      expect(c.row2OpenBtn.getAttribute('aria-busy')).toBeNull();
      expect(c.linkInput.disabled).toBe(true);
      expect(c.linkOpenBtn.disabled).toBe(true);
    });
    openDeferred.resolve({ appId: 'opened-1' });
    await waitFor(() => {
      const c = getControls();
      expect(c.row1OpenBtn.disabled).toBe(false);
      expect(c.row1OpenBtn.getAttribute('aria-busy')).toBeNull();
      expect(c.row1OpenBtn.querySelector('.animate-spin')).toBeNull();
      expect(c.row1CopyBtn.disabled).toBe(false);
    });

    // 2) Row Copy ("复制一份") in-flight
    fireEvent.click(getControls().row1CopyBtn);
    fireEvent.click(await screen.findByRole('menuitem', { name: /复制为独立工作台/ }));
    await waitFor(() => {
      const c = getControls();
      expect(c.row1CopyBtn.getAttribute('aria-busy')).toBe('true');
      expect(c.row1CopyBtn.querySelector('.animate-spin')).toBeTruthy();
      expect(c.row1CopyBtn.disabled).toBe(true);
      expect(c.row1OpenBtn.disabled).toBe(true);
      expect(c.row1OpenBtn.getAttribute('aria-busy')).toBeNull();
      expect(c.row2CopyBtn.disabled).toBe(true);
    });
    forkDeferred.resolve({ appId: 'forked-1' });
    await waitFor(() => {
      const c = getControls();
      expect(c.row1CopyBtn.disabled).toBe(false);
      expect(c.row1CopyBtn.getAttribute('aria-busy')).toBeNull();
      expect(c.row1CopyBtn.querySelector('.animate-spin')).toBeNull();
    });

    // 3) Top Open-by-Link ("通过链接打开") in-flight
    fireEvent.change(getControls().linkInput, {
      target: { value: 'motusai-seed://workbench/wb-link-9' },
    });
    fireEvent.click(getControls().linkOpenBtn);
    await waitFor(() => {
      const c = getControls();
      expect(c.linkOpenBtn.getAttribute('aria-busy')).toBe('true');
      expect(c.linkOpenBtn.querySelector('.animate-spin')).toBeTruthy();
      expect(c.linkOpenBtn.disabled).toBe(true);
      expect(c.linkInput.disabled).toBe(true);
      expect(c.row1OpenBtn.disabled).toBe(true);
      expect(c.row1CopyBtn.disabled).toBe(true);
    });
    linkDeferred.resolve({ appId: 'opened-link-9' });
    await waitFor(() => {
      const c = getControls();
      expect(c.linkOpenBtn.getAttribute('aria-busy')).toBeNull();
      expect(c.linkOpenBtn.querySelector('.animate-spin')).toBeNull();
      expect(c.linkInput.disabled).toBe(false);
      expect(c.row1OpenBtn.disabled).toBe(false);
    });
  });

  it('stays in external workmate sub-view when toggling redaction pills or switches and steps back on Escape', async () => {
    const { workbenchCall } = setupWorkbenchBridge({
      owned: [
        {
          id: 'wb-123',
          slug: 'wb-123',
          title: '渠道填报工作台',
          description: '',
          owner_username: 'owner',
          owner_display_name: 'Owner',
          data_space_id: 'ds-123',
          head_seq: 1,
          is_fork: false,
          upstream_title: null,
          ahead_count: 0,
          behind_count: 0,
          fork_count: 0,
          share_count: 1,
          data_record_count: 0,
          workmate_mode: 'cross_org',
          updated_at: '2026-11-30T00:00:00.000Z',
        },
      ],
    });

    let currentCard = {
      id: 'card-1',
      workbench_id: 'wb-123',
      org_id: 'org-1',
      org_name: '测试企业',
      owner_user_id: 'u-self',
      owner_display_name: '我',
      workbench_title: '渠道填报工作台',
      workbench_icon: null,
      scope: 'cross_org' as const,
      internal_scope: 'org' as const,
      interaction_mode: 'propose_mutations' as const,
      external_enabled: true,
      external_interaction_mode: 'read_only' as const,
      external_join_approval: false,
      external_redaction_fields: [] as string[],
      allowed_department_ids: [] as string[],
      allowed_user_ids: [] as string[],
      allowed_usernames: [] as string[],
      share_code: 'WM-CCBG-2K7T',
      active: true,
      created_at: '2026-12-20T00:00:00.000Z',
      updated_at: '2026-12-20T00:00:00.000Z',
    };

    const workmateGetGovernance = vi.fn(async () => ({
      org_allow_external_workmate: true,
      share_card: currentCard,
      invite_codes: [],
      pending_join_requests: [],
      connected_rooms: [],
    }));
    const workmateUpsertShareCard = vi.fn(async (input: Record<string, unknown>) => {
      currentCard = {
        ...currentCard,
        ...(input.externalRedactionFields !== undefined
          ? { external_redaction_fields: input.externalRedactionFields as string[] }
          : {}),
        ...(input.externalJoinApproval !== undefined
          ? { external_join_approval: Boolean(input.externalJoinApproval) }
          : {}),
      };
      return currentCard;
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall,
        workmateGetGovernance,
        workmateUpsertShareCard,
      },
    });

    const onClose = vi.fn();
    const { rerender } = render(
      <WorkbenchCloudModal
        open={true}
        onClose={onClose}
        activeApp={SAMPLE_APP}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    const manageBtn = await screen.findByRole('button', { name: /安全与专属码/ });
    fireEvent.click(manageBtn);

    const redactionToggle = await screen.findByRole('button', { name: /敏感信息屏蔽/ });
    expect(screen.getByText('未设置')).toBeTruthy();
    fireEvent.click(redactionToggle);

    const unitPriceBtn = await screen.findByRole('button', { name: '单价' });
    fireEvent.click(unitPriceBtn);

    // Simulate parent re-rendering with a fresh activeApp reference for the same workbench
    rerender(
      <WorkbenchCloudModal
        open={true}
        onClose={onClose}
        activeApp={{ ...SAMPLE_APP, updatedAt: '2026-12-22T09:42:00.000Z' }}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    await waitFor(() => {
      expect(workmateUpsertShareCard).toHaveBeenCalledWith(
        expect.objectContaining({
          externalRedactionFields: ['unit_price'],
        }),
      );
    });

    // Must remain in External Collaboration sub-view with redaction section still expanded
    expect(screen.getByRole('button', { name: '外部协作' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '成本' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '成本' }));
    await waitFor(() => {
      expect(workmateUpsertShareCard).toHaveBeenLastCalledWith(
        expect.objectContaining({
          externalRedactionFields: ['unit_price', 'unit_cost'],
        }),
      );
    });
    expect(screen.getByText('已选 2 项')).toBeTruthy();

    // Pressing Escape inside sub-view navigates back one level without closing popover
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '外部协作' })).toBeNull();
    });
    expect(onClose).not.toHaveBeenCalled();

    // Pressing Escape on top level closes the popover
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('resets Workmate state immediately when switching between published workbenches without leaking stale settings', async () => {
    const appA = {
      ...SAMPLE_APP,
      id: 'app-a',
      name: '生产交期风险追踪',
      cloud: {
        ...SAMPLE_APP.cloud!,
        workbenchId: 'wb-a',
      },
    };
    const appB = {
      ...SAMPLE_APP,
      id: 'app-b',
      name: '客户回款与账期管理',
      cloud: {
        ...SAMPLE_APP.cloud!,
        workbenchId: 'wb-b',
      },
    };

    let resolveGovB!: (value: unknown) => void;
    const govBPromise = new Promise((resolve) => {
      resolveGovB = resolve;
    });

    const workmateGetGovernance = vi.fn(async ({ workbenchId }: { workbenchId: string }) => {
      if (workbenchId === 'wb-a') {
        return {
          share_card: {
            id: 'card-a',
            share_code: 'WM-AAAA-1111',
            org_id: 'org-1',
            org_name: 'AGIMX',
            workbench_id: 'wb-a',
            workbench_title: '生产交期风险追踪',
            scope: 'org',
            internal_scope: 'owner',
            interaction_mode: 'propose_mutations',
            external_enabled: false,
            external_interaction_mode: 'read_only',
            external_join_approval: false,
            external_redaction_fields: [],
            allowed_department_ids: [],
            allowed_user_ids: [],
            allowed_usernames: [],
            active: true,
            created_at: '2026-12-24T00:00:00.000Z',
            updated_at: '2026-12-24T00:00:00.000Z',
          },
          invite_codes: [],
          pending_join_requests: [],
          connected_rooms: [],
          org_allow_external: true,
        };
      }
      return await govBPromise;
    });

    const workbenchCall = vi.fn(async (op: { type: string }) => {
      if (op.type === 'cloud.available') {
        return {
          available: true,
          connected: true,
          activeProviderPluginId: 'com.motusai.seed.edge.org-agimx',
          providers: [
            {
              pluginId: 'com.motusai.seed.edge.org-agimx',
              displayName: 'AGIMX 数据网关',
              organizationId: 'org-1',
              organizationName: 'AGIMX',
            },
          ],
        };
      }
      if (op.type === 'cloud.list') {
        return {
          owned: [
            {
              id: 'wb-a',
              slug: 'wb-a',
              title: '生产交期风险追踪',
              description: '',
              owner_username: 'yeuolir',
              owner_display_name: 'Yeuolir',
              data_space_id: 'ds-a',
              head_seq: 1,
              is_fork: false,
              upstream_title: null,
              ahead_count: 0,
              behind_count: 0,
              fork_count: 0,
              share_count: 0,
              data_record_count: 0,
              workmate_mode: 'org',
              access: { role: 'owner', permission: 'allow_fork', data_access: 'read_write' },
              updated_at: '2026-12-24T00:00:00.000Z',
            },
            {
              id: 'wb-b',
              slug: 'wb-b',
              title: '客户回款与账期管理',
              description: '',
              owner_username: 'yeuolir',
              owner_display_name: 'Yeuolir',
              data_space_id: 'ds-b',
              head_seq: 1,
              is_fork: false,
              upstream_title: null,
              ahead_count: 0,
              behind_count: 0,
              fork_count: 0,
              share_count: 0,
              data_record_count: 0,
              workmate_mode: 'off',
              access: { role: 'owner', permission: 'allow_fork', data_access: 'read_write' },
              updated_at: '2026-12-24T00:00:00.000Z',
            },
          ],
          shared_with_me: [],
          web_origin: 'http://127.0.0.1:43281',
        };
      }
      if (op.type === 'cloud.shares') return { shares: [] };
      if (op.type === 'cloud.local_status') return { published: true, hasLocalChanges: false, headSeq: 1 };
      if (op.type === 'cloud.channel_publications') return { publications: [] };
      if (op.type === 'cloud.list_web_snapshots') return { enabled: true, snapshots: [] };
      if (op.type === 'cloud.publish_channels') return { channels: [] };
      return {};
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall,
        workmateGetGovernance,
        workmateUpsertShareCard: vi.fn(),
      },
    });

    const { rerender } = render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={appA}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    // Wait for workbench A's Workmate scope ("仅自己") to load
    await waitFor(() => {
      expect(workmateGetGovernance).toHaveBeenCalledWith({ workbenchId: 'wb-a' });
      expect(screen.getByText('外部协作')).toBeTruthy();
    });

    // Rapidly switch to workbench B (whose governance fetch is still pending)
    rerender(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={appB}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    // Workbench A's "外部协作" row must vanish IMMEDIATELY instead of bleeding into workbench B
    expect(screen.queryByText('外部协作')).toBeNull();

    // Resolve workbench B's governance as off (share_card: null)
    resolveGovB({
      share_card: null,
      invite_codes: [],
      pending_join_requests: [],
      connected_rooms: [],
      org_allow_external: true,
    });

    await waitFor(() => {
      expect(workmateGetGovernance).toHaveBeenCalledWith({ workbenchId: 'wb-b' });
    });
    expect(screen.queryByText('外部协作')).toBeNull();
  });

  it('hides the org-wide scope option across team share, workmate, and external channels when not already org-scoped', async () => {
    const { workbenchCall } = setupWorkbenchBridge({
      shares: [],
      owned: [
        {
          id: 'wb-123',
          slug: 'wb-123',
          title: '渠道填报工作台',
          description: '',
          owner_username: 'owner',
          owner_display_name: 'Owner',
          data_space_id: 'ds-123',
          head_seq: 1,
          is_fork: false,
          upstream_title: null,
          ahead_count: 0,
          behind_count: 0,
          fork_count: 0,
          share_count: 0,
          data_record_count: 0,
          workmate_mode: 'org',
          updated_at: '2026-11-30T00:00:00.000Z',
        },
      ],
      publishChannels: [{ id: 'dingtalk', name: '钉钉' }],
      channelPublications: [],
    });

    const workmateGetGovernance = vi.fn(async () => ({
      org_allow_external_workmate: true,
      share_card: {
        id: 'card-owner',
        workbench_id: 'wb-123',
        org_id: 'org-1',
        org_name: '测试企业',
        owner_user_id: 'u-self',
        owner_display_name: '我',
        workbench_title: '渠道填报工作台',
        workbench_icon: null,
        scope: 'org' as const,
        internal_scope: 'owner' as const,
        interaction_mode: 'propose_mutations' as const,
        external_enabled: false,
        external_interaction_mode: 'read_only' as const,
        external_join_approval: false,
        external_redaction_fields: [],
        allowed_department_ids: [],
        allowed_user_ids: [],
        allowed_usernames: [],
        share_code: 'WM-OWN1-2222',
        active: true,
        created_at: '2026-12-20T00:00:00.000Z',
        updated_at: '2026-12-20T00:00:00.000Z',
      },
      invite_codes: [],
      pending_join_requests: [],
      connected_rooms: [],
    }));

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall,
        workmateGetGovernance,
        workmateUpsertShareCard: vi.fn(),
      },
    });

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    const teamRow = (await screen.findByText('访问范围')).closest('div')?.parentElement as HTMLElement;
    const teamSelect = within(teamRow).getByRole('combobox');
    fireEvent.click(teamSelect);
    expect(await screen.findByRole('option', { name: '仅自己' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '指定范围' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '企业全员' })).toBeNull();
    fireEvent.keyDown(document.activeElement || teamSelect, { key: 'Escape' });

    const workmateRow = (await screen.findByText('可用范围')).closest('div')?.parentElement as HTMLElement;
    const workmateSelect = within(workmateRow).getByRole('combobox');
    fireEvent.click(workmateSelect);
    expect(await screen.findByRole('option', { name: '关闭' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '仅自己' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '指定范围' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '企业全员' })).toBeNull();
    fireEvent.keyDown(document.activeElement || workmateSelect, { key: 'Escape' });

    const dingtalkSelect = await screen.findByRole('combobox', { name: '钉钉可见范围' });
    fireEvent.click(dingtalkSelect);
    expect(await screen.findByRole('option', { name: '未发布' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '指定范围' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '企业全员' })).toBeNull();
  });

  it('preserves legacy org-wide scope display until switched away across team share, workmate, and external channels', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => '');
    const { workbenchCall } = setupWorkbenchBridge({
      shares: [
        {
          id: 'share-org',
          target_type: 'org',
          target_value: '*',
          permission: 'view_only',
          data_access: 'read',
        },
      ],
      owned: [
        {
          id: 'wb-123',
          slug: 'wb-123',
          title: '渠道填报工作台',
          description: '',
          owner_username: 'owner',
          owner_display_name: 'Owner',
          data_space_id: 'ds-123',
          head_seq: 1,
          is_fork: false,
          upstream_title: null,
          ahead_count: 0,
          behind_count: 0,
          fork_count: 0,
          share_count: 1,
          data_record_count: 0,
          workmate_mode: 'org',
          updated_at: '2026-11-30T00:00:00.000Z',
        },
      ],
      publishChannels: [{ id: 'dingtalk', name: '钉钉' }],
      channelPublications: [
        {
          channel: 'dingtalk',
          visibility: 'org',
          data_access: 'read',
          department_ids: [],
          user_ids: [],
        },
      ],
    });

    let currentCard = {
      id: 'card-legacy-org',
      workbench_id: 'wb-123',
      org_id: 'org-1',
      org_name: '测试企业',
      owner_user_id: 'u-self',
      owner_display_name: '我',
      workbench_title: '渠道填报工作台',
      workbench_icon: null,
      scope: 'org' as const,
      internal_scope: 'org' as 'off' | 'owner' | 'org' | 'custom',
      interaction_mode: 'propose_mutations' as const,
      external_enabled: false,
      external_interaction_mode: 'read_only' as const,
      external_join_approval: false,
      external_redaction_fields: [],
      allowed_department_ids: [],
      allowed_user_ids: [],
      allowed_usernames: [],
      share_code: 'WM-ORG1-3333',
      active: true,
      created_at: '2026-12-20T00:00:00.000Z',
      updated_at: '2026-12-20T00:00:00.000Z',
    };

    const workmateGetGovernance = vi.fn(async () => ({
      org_allow_external_workmate: true,
      share_card: currentCard,
      invite_codes: [],
      pending_join_requests: [],
      connected_rooms: [],
    }));
    const workmateUpsertShareCard = vi.fn(async (input: Record<string, unknown>) => {
      currentCard = {
        ...currentCard,
        internal_scope: (input.internalScope as 'off' | 'owner' | 'org' | 'custom') ?? currentCard.internal_scope,
        active: input.scope !== 'off',
      };
      return currentCard;
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall,
        workmateGetGovernance,
        workmateUpsertShareCard,
      },
    });

    render(
      <WorkbenchCloudModal
        open={true}
        onClose={vi.fn()}
        activeApp={SAMPLE_APP}
        onCloudChanged={vi.fn(async () => {})}
      />,
    );

    // 1) Team share displays legacy "企业全员", then drops the option once switched to "仅自己"
    const teamRow = (await screen.findByText('访问范围')).closest('div')?.parentElement as HTMLElement;
    const teamSelect = within(teamRow).getByRole('combobox');
    await waitFor(() => {
      expect(teamSelect.textContent).toContain('企业全员');
    });
    fireEvent.click(teamSelect);
    expect(await screen.findByRole('option', { name: '企业全员' })).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: '仅自己' }));
    await waitFor(() => {
      expect(teamSelect.textContent).toContain('仅自己');
    });
    fireEvent.click(teamSelect);
    expect(await screen.findByRole('option', { name: '仅自己' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '企业全员' })).toBeNull();
    fireEvent.keyDown(document.activeElement || teamSelect, { key: 'Escape' });

    // 2) Workmate displays legacy "企业全员", then drops the option once switched to "仅自己"
    const workmateRow = (await screen.findByText('可用范围')).closest('div')?.parentElement as HTMLElement;
    const workmateSelect = within(workmateRow).getByRole('combobox');
    await waitFor(() => {
      expect(workmateSelect.textContent).toContain('企业全员');
    });
    fireEvent.click(workmateSelect);
    expect(await screen.findByRole('option', { name: '企业全员' })).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: '仅自己' }));
    await waitFor(() => {
      expect(workmateSelect.textContent).toContain('仅自己');
    });
    fireEvent.click(workmateSelect);
    expect(await screen.findByRole('option', { name: '仅自己' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '企业全员' })).toBeNull();
    fireEvent.keyDown(document.activeElement || workmateSelect, { key: 'Escape' });

    // 3) External channel displays legacy "企业全员", then drops the option once switched to "未发布"
    const dingtalkSelect = await screen.findByRole('combobox', { name: '钉钉可见范围' });
    expect(dingtalkSelect.textContent).toContain('企业全员');
    fireEvent.click(dingtalkSelect);
    expect(await screen.findByRole('option', { name: '企业全员' })).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: '未发布' }));
    await waitFor(() => {
      expect(dingtalkSelect.textContent).toContain('未发布');
    });
    fireEvent.click(dingtalkSelect);
    expect(await screen.findByRole('option', { name: '未发布' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '企业全员' })).toBeNull();
  });
});
