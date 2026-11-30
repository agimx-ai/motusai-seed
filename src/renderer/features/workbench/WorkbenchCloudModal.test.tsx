// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from '@motus-ai/seed-sdk';
import type { WorkbenchManifestAppEntry } from '@motus-ai/workbench-sdk/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkbenchCloudModal } from './WorkbenchCloudModal';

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

function setupWorkbenchBridge() {
  const workbenchCall = vi.fn(async (op: { type: string }) => {
    if (op.type === 'cloud.available') return { available: true };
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
            web_share_mode: 'public',
            web_data_access: 'read',
            updated_at: '2026-11-30T00:00:00.000Z',
          },
        ],
        shared_with_me: [],
        web_origin: 'http://127.0.0.1:43281',
      };
    }
    if (op.type === 'cloud.shares') {
      return {
        shares: [
          {
            id: 'share-org',
            target_type: 'org',
            target_value: 'org-1',
            permission: 'view_only',
            data_access: 'read',
          },
        ],
      };
    }
    return {};
  });

  Object.defineProperty(window, 'motusSeed', {
    configurable: true,
    value: { workbenchCall },
  });
}

describe('WorkbenchCloudModal link copy', () => {
  beforeEach(() => {
    setupWorkbenchBridge();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('copies Seed client link and web link via window.motusWindow.copyText even when navigator.clipboard fails', async () => {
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

    const copyClientBtn = await screen.findByRole('button', { name: '复制 Seed 客户端链接' });
    const copyWebBtn = await screen.findByRole('button', { name: '复制网页链接' });

    expect(copyClientBtn.getAttribute('title')).toBeNull();
    expect(copyWebBtn.getAttribute('title')).toBeNull();

    fireEvent.click(copyClientBtn);
    await waitFor(() => {
      expect(copyText).toHaveBeenCalledWith('motusai-seed://workbench/wb-123');
    });
    expect(successSpy).toHaveBeenCalledWith('已复制 Seed 客户端链接');

    fireEvent.click(copyWebBtn);
    await waitFor(() => {
      expect(copyText).toHaveBeenCalledWith('http://127.0.0.1:43281/w/wb-123');
    });
    expect(successSpy).toHaveBeenCalledWith('已复制网页链接，可在任意浏览器打开');
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('falls back to navigator.clipboard.writeText when motusWindow.copyText is unavailable', async () => {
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

    const copyWebBtn = await screen.findByRole('button', { name: '复制网页链接' });
    fireEvent.click(copyWebBtn);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('http://127.0.0.1:43281/w/wb-123');
    });
    expect(successSpy).toHaveBeenCalledWith('已复制网页链接，可在任意浏览器打开');
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
