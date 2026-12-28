// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { toast } from '@motus-ai/seed-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  MeetingCloudOperation,
  MeetingDetail,
  MeetingShareRule,
} from '../../../shared/meeting';
import { SeedI18nProvider } from '../../i18n';
import { MeetingCloudModal } from './MeetingCloudModal';

function buildPublishedMeetingDetail(): MeetingDetail {
  const now = '2026-12-28T05:00:00.000Z';
  return {
    meeting: {
      id: 'meeting-1',
      title: '产品评审面聊',
      source: 'mixed',
      status: 'completed',
      language: 'zh',
      translation_language: '',
      keep_audio: true,
      origin: 'desktop',
      audio_file_path: null,
      duration_ms: 120_000,
      summary: {
        title: '产品评审面聊',
        overview: '确认迭代方案',
        topics: [],
        action_items: [],
        generated_at: now,
      },
      exports: [],
      cloud: {
        provider: 'edge',
        provider_plugin_id: 'com.motusai.seed.edge.org-1',
        remote_id: 'remote-m-1',
        content_scope: 'summary_and_transcript',
        content_version: 2,
        content_hash: 'hash-v2',
        web_url: 'http://127.0.0.1:43281/m/remote-m-1',
        published_at: now,
        is_actively_shared: true,
      },
      error_message: null,
      created_at: now,
      updated_at: now,
      ended_at: now,
    },
    segments: [],
    suggestions: [],
  };
}

function setupMeetingCloudBridge(initialShares: MeetingShareRule[]) {
  let shareStore = [...initialShares];
  const meetingCloud = vi.fn(async (op: MeetingCloudOperation) => {
    if (op.type === 'status') {
      return {
        available: true,
        provider: 'edge',
        providerPluginId: 'com.motusai.seed.edge.org-1',
        providerName: 'Edge',
        connected: true,
        hasOrg: true,
        organizationName: '测试企业',
        remoteVersion: 2,
        viewerCount: 0,
        shareCount: shareStore.length,
        activeSnapshotCount: 0,
        webUrl: 'http://127.0.0.1:43281/m/remote-m-1',
      };
    }
    if (op.type === 'shares.list') {
      return { shares: [...shareStore] };
    }
    if (op.type === 'shares.sync') {
      shareStore = op.targets.map((target, idx) => ({
        id: `share-${idx}`,
        target_type: target.target_type,
        target_value: target.target_value,
      }));
      return { shares: [...shareStore] };
    }
    if (op.type === 'views.list') {
      return { viewer_count: 0, view_count: 0, viewers: [] };
    }
    if (op.type === 'snapshots.list') {
      return { enabled: true, snapshots: [] };
    }
    return {};
  });

  Object.defineProperty(window, 'motusSeed', {
    configurable: true,
    value: {
      snapshot: vi.fn(async () => ({ locale: 'zh-CN' })),
      subscribe: vi.fn(() => () => {}),
      meetingCloud,
      meetingGet: vi.fn(async () => null),
    },
  });

  return { meetingCloud };
}

describe('MeetingCloudModal team share scope options', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('only offers private and custom scope options when meeting is not org-shared', async () => {
    setupMeetingCloudBridge([]);

    render(
      <SeedI18nProvider>
        <MeetingCloudModal
          open={true}
          onClose={vi.fn()}
          localDetail={buildPublishedMeetingDetail()}
        />
      </SeedI18nProvider>,
    );

    const whoCanViewRow = (await screen.findByText('谁可查看')).closest('div')?.parentElement as HTMLElement;
    const scopeSelect = within(whoCanViewRow).getByRole('combobox');
    await waitFor(() => {
      expect(scopeSelect.textContent).toContain('仅自己');
    });

    fireEvent.click(scopeSelect);
    expect(await screen.findByRole('option', { name: '仅自己' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '指定范围' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '企业全员' })).toBeNull();
  });

  it('displays legacy org-wide meeting share until switched to private, then hides the org option', async () => {
    vi.spyOn(toast, 'success').mockImplementation(() => '');
    const { meetingCloud } = setupMeetingCloudBridge([
      {
        id: 'share-org',
        target_type: 'org',
        target_value: '*',
      },
    ]);

    render(
      <SeedI18nProvider>
        <MeetingCloudModal
          open={true}
          onClose={vi.fn()}
          localDetail={buildPublishedMeetingDetail()}
        />
      </SeedI18nProvider>,
    );

    const whoCanViewRow = (await screen.findByText('谁可查看')).closest('div')?.parentElement as HTMLElement;
    const scopeSelect = within(whoCanViewRow).getByRole('combobox');
    await waitFor(() => {
      expect(scopeSelect.textContent).toContain('企业全员');
    });

    fireEvent.click(scopeSelect);
    expect(await screen.findByRole('option', { name: '企业全员' })).toBeTruthy();
    fireEvent.click(screen.getByRole('option', { name: '仅自己' }));

    await waitFor(() => {
      expect(meetingCloud).toHaveBeenCalledWith({
        type: 'shares.sync',
        localMeetingId: 'meeting-1',
        targets: [],
      });
      expect(scopeSelect.textContent).toContain('仅自己');
    });

    fireEvent.click(scopeSelect);
    expect(await screen.findByRole('option', { name: '仅自己' })).toBeTruthy();
    expect(screen.getByRole('option', { name: '指定范围' })).toBeTruthy();
    expect(screen.queryByRole('option', { name: '企业全员' })).toBeNull();
  });
});
