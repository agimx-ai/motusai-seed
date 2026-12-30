import { describe, expect, it, vi } from 'vitest';
import { PluginBrowserExtensionsRegistry } from './plugin-browser-extensions';

describe('PluginBrowserExtensionsRegistry', () => {
  it('validates actions, updates badges, triggers onClick, and keeps popover readOnlySurface non-clobbering', async () => {
    const synced: unknown[][] = [];
    const mockApi = {
      browserWorkGetState: vi.fn(async () => ({
        tabs: [
          {
            id: 'tab_1',
            title: '小红书视频',
            url: 'https://www.xiaohongshu.com/explore/1',
            isBlank: false,
            isLoading: false,
            active: true,
            mediaCount: 2,
          },
        ],
      })),
      subscribe: vi.fn(() => () => {}),
      browserWorkSyncExtensionActions: vi.fn(async (actions: unknown[]) => {
        synced.push(actions);
      }),
      browserWorkClosePopover: vi.fn(async () => {}),
      browserWorkRevealFile: vi.fn(async () => true),
      browserWorkClearObservedMedia: vi.fn(async () => {}),
    };
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = { motusSeed: mockApi };

    try {
      const reg = new PluginBrowserExtensionsRegistry();
      const attached = reg.attach('com.motusai.seed.media-catcher', (p) => `seed-plugin://gen/${p}`);
      const onClick = vi.fn();

      const hPopover = attached.api.register({
        id: 'catcher',
        title: '媒体捕手',
        description: '查看并下载当前页捕获到的音视频',
        icon: 'clapperboard',
        popoverView: 'media-popover',
        defaultPinned: true,
      });
      const hClick = attached.api.register({
        id: 'quick',
        title: '快速抓取',
        icon: 'download',
        onClick,
      });

      // Invalid combinations rejected
      expect(() =>
        attached.api.register({
          id: 'bad',
          title: 'Bad',
          popoverView: 'v',
          onClick,
        }),
      ).toThrow(/cannot specify both/);

      hPopover.update({ badge: 3 });
      await Promise.resolve();
      expect(synced.length).toBeGreaterThan(0);
      const latest = synced[synced.length - 1] as Array<{ key: string; badge?: number; pinned: boolean }>;
      expect(latest.find((x) => x.key === 'com.motusai.seed.media-catcher:catcher')).toMatchObject({
        badge: 3,
        pinned: true,
      });

      // Secondary popover surface uses readOnlySurface=true and MUST NOT overwrite or duplicate registrations
      const popoverAttached = reg.attach('com.motusai.seed.media-catcher', undefined, {
        readOnlySurface: true,
      });
      const noopHandle = popoverAttached.api.register({
        id: 'catcher',
        title: 'Duplicate ignored in popover',
        popoverView: 'media-popover',
      });
      noopHandle.update({ badge: 99 });
      popoverAttached.dispose();

      await Promise.resolve();
      const stillLatest = synced[synced.length - 1] as Array<{ key: string; badge?: number }>;
      expect(stillLatest.find((x) => x.key === 'com.motusai.seed.media-catcher:catcher')?.badge).toBe(3);

      // onClick trigger delivers active tab context
      reg.triggerAction('com.motusai.seed.media-catcher:quick');
      expect(onClick).toHaveBeenCalledTimes(1);

      hClick.dispose();
      attached.dispose();
      await Promise.resolve();
      expect(synced[synced.length - 1]).toEqual([]);
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }
  });
});
