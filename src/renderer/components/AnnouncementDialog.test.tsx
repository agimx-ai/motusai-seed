// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AnnouncementDialog } from './AnnouncementDialog';
import type { SeedAnnouncement } from '../../shared/announcements';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const id = '550e8400-e29b-41d4-a716-446655440001';
const announcement: SeedAnnouncement = {
  id,
  template: 'immersive',
  title: { 'zh-CN': '把声音，变成文字。', 'en-US': 'Turn sound into words.' },
  description: { 'zh-CN': '录音结束，直接获得转写结果。', 'en-US': 'Get a transcript when recording ends.' },
  button_label: { 'zh-CN': '了解更多', 'en-US': 'Learn more' },
  dismiss_label: { 'zh-CN': '知道了', 'en-US': 'Got it' },
  background_url: 'https://cloud.example/image.png',
  action: { kind: 'url', url: 'https://example.com' },
};
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  HTMLImageElement.prototype.decode = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(window, 'motusSeed', {
    configurable: true,
    value: {
      announcementBackground: vi.fn().mockResolvedValue('data:image/png;base64,AA=='),
      dismissAnnouncement: vi.fn().mockResolvedValue(undefined),
      activateAnnouncement: vi.fn().mockResolvedValue(undefined),
    },
  });
});
afterEach(cleanup);
describe('fixed announcement template', () => {
  it('renders Markdown in the narrow text dialog without requesting a background and keeps dismissal', async () => {
    const { background_url: _background, template: _template, ...copy } = announcement;
    render(
      <AnnouncementDialog
        announcements={[
          {
            ...copy,
            background_type: 'text',
            description: {
              'zh-CN': '## 新功能\n\n- **重点**\n- 第二点\n\n<script>alert(1)</script>',
              'en-US': '## New feature\n\n- **Highlight**',
            },
          },
        ]}
        locale="zh-CN"
      />,
    );
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    const dialog = document.querySelector('dialog')!;
    expect(dialog.dataset.template).toBe('text');
    expect(dialog.className).toContain('w-[min(600px,calc(100vw-64px))]');
    expect(dialog.className).toContain('overflow-hidden');
    const scrollArea = dialog.querySelector('[data-announcement-scroll]')!;
    expect(scrollArea.className).toContain('overflow-y-auto');
    const close = screen.getByRole('button', { name: 'announcements.close' });
    expect(scrollArea.contains(close)).toBe(false);
    expect(close.closest('header')?.className).toContain('shrink-0');
    expect(scrollArea.contains(screen.getByRole('heading', { level: 1 }))).toBe(false);
    for (const name of ['了解更多', '知道了']) {
      const button = screen.getByRole('button', { name });
      expect(scrollArea.contains(button)).toBe(false);
      expect(button.closest('[data-announcement-actions]')?.className).toContain('shrink-0');
    }
    expect(scrollArea.getAttribute('tabindex')).toBe('0');
    expect(screen.getByRole('heading', { name: '新功能', level: 2 })).toBeTruthy();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(screen.getByText('重点').getAttribute('data-streamdown')).toBe('strong');
    expect(dialog.querySelector('script')).toBeNull();
    expect(dialog.querySelector('video, img[src^="data:image/png"]')).toBeNull();
    expect(window.motusSeed.announcementBackground).not.toHaveBeenCalled();
    expect(screen.getByText('MotusAI Seed')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '知道了' }));
    await waitFor(() => expect(window.motusSeed.dismissAnnouncement).toHaveBeenCalledWith(id));
  });
  it.each(['immersive', 'image-above'] as const)('renders %s using the shared action buttons', async (template) => {
    render(<AnnouncementDialog announcements={[{ ...announcement, template }]} locale="zh-CN" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    expect(document.querySelector('dialog')?.dataset.template).toBe(template);
    const action = screen.getByRole('button', { name: '了解更多' });
    const dismiss = screen.getByRole('button', { name: '知道了' });
    expect(action.dataset.slot).toBe('button');
    expect(action.className).toContain('bg-[#202022]');
    expect(action.className).toContain('text-white');
    expect(dismiss.dataset.slot).toBe('button');
    expect(dismiss.className).toContain('bg-[#ecebe6]');
    expect(dismiss.className).toContain('text-[#262629]');
    const brand = screen.getByText('MotusAI Seed');
    expect(brand.closest('header')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '知道了' }));
    await waitFor(() => expect(window.motusSeed.dismissAnnouncement).toHaveBeenCalledWith(id));
  });
  it('renders locale-specific real text and independent background, activates by ID only', async () => {
    render(<AnnouncementDialog announcements={[announcement]} locale="zh-CN" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    expect(screen.getByText('把声音，变成文字。')).toBeTruthy();
    expect(document.querySelector('img[src^="data:"]')).toBeTruthy();
    fireEvent.click(screen.getByText('了解更多'));
    await waitFor(() => expect(window.motusSeed.activateAnnouncement).toHaveBeenCalledWith(id));
    expect(window.motusSeed.dismissAnnouncement).not.toHaveBeenCalled();
  });
  it('uses a restrained responsive heading hierarchy for both templates', async () => {
    const view = render(<AnnouncementDialog announcements={[announcement]} locale="zh-CN" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    const immersiveTitle = screen.getByRole('heading', { level: 1 });
    const immersiveDescription = screen.getByText('录音结束，直接获得转写结果。');
    expect(immersiveTitle.className).toContain('text-[clamp(34px,4.2cqw,42px)]');
    expect(immersiveDescription.className).toContain('text-[clamp(18px,2cqw,20px)]');

    view.rerender(<AnnouncementDialog announcements={[{ ...announcement, template: 'image-above' }]} locale="zh-CN" />);
    const imageAboveTitle = screen.getByRole('heading', { level: 1 });
    const imageAboveDescription = screen.getByText('录音结束，直接获得转写结果。');
    expect(imageAboveTitle.className).toContain('text-[clamp(28px,3.9cqw,32px)]');
    expect(imageAboveDescription.className).toContain('text-[clamp(16px,2.1cqw,17px)]');
  });
  it('keeps image-above announcements inside the viewport without an inner scrollbar', async () => {
    render(<AnnouncementDialog announcements={[{ ...announcement, template: 'image-above' }]} locale="zh-CN" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    const dialog = document.querySelector('dialog')!;
    const card = dialog.firstElementChild as HTMLElement;
    const spacer = card.querySelector('[aria-hidden="true"]') as HTMLElement;
    expect(dialog.className).toContain('overflow-hidden');
    expect(dialog.className).not.toContain('overflow-y-auto');
    expect(card.className).toContain('h-[min(88.6cqw,calc(100dvh-104px))]');
    expect(spacer.className).toContain('flex-1');
    expect(spacer.className).not.toContain('shrink-0');
  });
  it('marks read on Escape and close, without accepting native automatic closure before persistence', async () => {
    render(<AnnouncementDialog announcements={[announcement]} locale="en-US" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    const event = new Event('cancel', { cancelable: true });
    fireEvent(document.querySelector('dialog')!, event);
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(window.motusSeed.dismissAnnouncement).toHaveBeenCalledWith(id));
  });
  it('waits for another modal to close instead of stealing its focus', async () => {
    const other = document.createElement('dialog');
    other.showModal();
    document.body.append(other);
    render(<AnnouncementDialog announcements={[announcement]} locale="en-US" />);
    await act(async () => {});
    expect(document.querySelectorAll('dialog[open]')).toHaveLength(1);
    other.remove();
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
  });
  it('keeps a failed action visible and offers retry instead of silently marking read', async () => {
    vi.mocked(window.motusSeed.activateAnnouncement).mockRejectedValueOnce(new Error('failed'));
    render(<AnnouncementDialog announcements={[announcement]} locale="en-US" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    fireEvent.click(screen.getByText('Learn more'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(window.motusSeed.dismissAnnouncement).not.toHaveBeenCalled();
  });
});

describe('announcement navigation', () => {
  const second: SeedAnnouncement = {
    ...announcement,
    id: '550e8400-e29b-41d4-a716-446655440002',
    template: 'image-above',
    title: { 'zh-CN': '第二条介绍', 'en-US': 'Second announcement' },
  };
  const previous = () => screen.getByRole('button', { name: 'announcements.previous' }) as HTMLButtonElement;
  const next = () => screen.getByRole('button', { name: 'announcements.next' }) as HTMLButtonElement;

  it('hides navigation for a single announcement and renders nothing for an empty list', async () => {
    const view = render(<AnnouncementDialog announcements={[announcement]} locale="en-US" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    expect(screen.queryByRole('group', { name: 'announcements.navigation' })).toBeNull();
    view.rerender(<AnnouncementDialog announcements={[]} locale="en-US" />);
    expect(document.querySelector('dialog')).toBeNull();
  });

  it('resets text content scrolling on navigation and keeps closing available outside the scroll area', async () => {
    const items = [announcement, second].map((item) => ({ ...item, background_type: 'text' as const }));
    render(<AnnouncementDialog announcements={items} locale="en-US" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    const scrollArea = document.querySelector<HTMLElement>('[data-announcement-scroll]')!;
    scrollArea.scrollTop = 400;
    fireEvent.scroll(scrollArea);
    expect(scrollArea.contains(next())).toBe(false);
    fireEvent.click(next());
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Second announcement'));
    expect(scrollArea.scrollTop).toBe(0);
    scrollArea.scrollTop = 300;
    fireEvent.scroll(scrollArea);
    fireEvent.click(screen.getByRole('button', { name: 'Learn more' }));
    await waitFor(() => expect(window.motusSeed.activateAnnouncement).toHaveBeenCalledWith(second.id));
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    await waitFor(() => expect(window.motusSeed.dismissAnnouncement).toHaveBeenCalledWith(second.id));
    fireEvent.click(screen.getByRole('button', { name: 'announcements.close' }));
    await waitFor(() => expect(window.motusSeed.dismissAnnouncement).toHaveBeenCalledWith(second.id));
  });

  it('switches both templates in the same open dialog without marking either as read', async () => {
    render(<AnnouncementDialog announcements={[announcement, second]} locale="en-US" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    const dialog = document.querySelector('dialog')!;
    expect(screen.getByRole('status').textContent).toBe('1 / 2');
    expect(previous().disabled).toBe(true);
    fireEvent.click(next());
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Second announcement'));
    expect(document.querySelector('dialog')).toBe(dialog);
    expect(dialog.open).toBe(true);
    expect(dialog.dataset.template).toBe('image-above');
    expect(screen.getByRole('status').textContent).toBe('2 / 2');
    expect(next().disabled).toBe(true);
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    await waitFor(() => expect(dialog.dataset.template).toBe('immersive'));
    fireEvent.keyDown(dialog, { key: 'ArrowLeft' });
    expect(screen.getByRole('status').textContent).toBe('1 / 2');
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('2 / 2'));
    expect(window.motusSeed.dismissAnnouncement).not.toHaveBeenCalled();
    expect(window.motusSeed.activateAnnouncement).not.toHaveBeenCalled();
  });

  it('keeps the selected ID across updates and selects the adjacent remaining item after removal', async () => {
    const view = render(<AnnouncementDialog announcements={[announcement, second]} locale="en-US" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    fireEvent.click(next());
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('2 / 2'));
    const added = { ...announcement, id: '550e8400-e29b-41d4-a716-446655440003' };
    view.rerender(<AnnouncementDialog announcements={[added, announcement, second]} locale="en-US" />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Second announcement');
    expect(screen.getByRole('status').textContent).toBe('3 / 3');
    fireEvent.click(screen.getByText('Got it'));
    await waitFor(() => expect(window.motusSeed.dismissAnnouncement).toHaveBeenCalledWith(second.id));
    view.rerender(<AnnouncementDialog announcements={[announcement]} locale="en-US" />);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Turn sound into words.'));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('blocks navigation during an action and invokes only the currently selected ID', async () => {
    let resolve!: () => void;
    vi.mocked(window.motusSeed.activateAnnouncement).mockImplementation(
      () =>
        new Promise<void>((done) => {
          resolve = done;
        }),
    );
    render(<AnnouncementDialog announcements={[announcement, second]} locale="en-US" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    fireEvent.click(next());
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('2 / 2'));
    fireEvent.click(screen.getByText('Learn more'));
    expect(previous().disabled).toBe(true);
    fireEvent.keyDown(document.querySelector('dialog')!, { key: 'ArrowLeft' });
    expect(screen.getByRole('status').textContent).toBe('2 / 2');
    expect(window.motusSeed.activateAnnouncement).toHaveBeenCalledWith(second.id);
    await act(async () => resolve());
    fireEvent.click(previous());
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('1 / 2'));
  });

  it('preloads neighbours, keeps the complete current card until decoding finishes, and reuses cached images', async () => {
    let resolve!: (url: string) => void;
    vi.mocked(window.motusSeed.announcementBackground)
      .mockResolvedValueOnce('data:image/png;base64,FIRST')
      .mockImplementationOnce(
        () =>
          new Promise<string>((done) => {
            resolve = done;
          }),
      );
    render(<AnnouncementDialog announcements={[announcement, second]} locale="en-US" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    expect(document.querySelector('img[src^="data:image/png"]')?.getAttribute('src')).toContain('FIRST');
    expect(window.motusSeed.announcementBackground).toHaveBeenCalledWith(second.id);
    fireEvent.click(next());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Turn sound into words.');
    expect(document.querySelector('img[src^="data:image/png"]')?.getAttribute('src')).toContain('FIRST');
    expect(screen.getByRole('status').textContent).toBe('1 / 2');
    let decoded!: () => void;
    vi.mocked(HTMLImageElement.prototype.decode).mockImplementationOnce(
      () =>
        new Promise<void>((done) => {
          decoded = done;
        }),
    );
    await act(async () => resolve('data:image/png;base64,SECOND'));
    expect(document.querySelector('img[src^="data:image/png"]')?.getAttribute('src')).toContain('FIRST');
    await act(async () => decoded());
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Second announcement');
    expect(document.querySelector('img[src^="data:image/png"]')?.getAttribute('src')).toContain('SECOND');
    fireEvent.click(previous());
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('1 / 2'));
    expect(window.motusSeed.announcementBackground).toHaveBeenCalledTimes(2);
    expect(window.motusSeed.dismissAnnouncement).not.toHaveBeenCalled();
  });

  it('keeps the existing background while a replacement loads and invalidates the old cache by URL', async () => {
    let resolve!: (url: string) => void;
    vi.mocked(window.motusSeed.announcementBackground)
      .mockResolvedValueOnce('data:image/png;base64,ORIGINAL')
      .mockImplementationOnce(
        () =>
          new Promise<string>((done) => {
            resolve = done;
          }),
      );
    const view = render(<AnnouncementDialog announcements={[announcement]} locale="en-US" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    const replacement = { ...announcement, background_url: 'https://cloud.example/replaced.png' };
    view.rerender(<AnnouncementDialog announcements={[replacement]} locale="en-US" />);
    expect(document.querySelector('img[src^="data:image/png"]')?.getAttribute('src')).toContain('ORIGINAL');
    await act(async () => resolve('data:image/png;base64,REPLACEMENT'));
    expect(document.querySelector('img[src^="data:image/png"]')?.getAttribute('src')).toContain('REPLACEMENT');
    expect(window.motusSeed.announcementBackground).toHaveBeenCalledTimes(2);
  });

  it('allows retry after a failed preload instead of caching the failure', async () => {
    vi.mocked(window.motusSeed.announcementBackground)
      .mockResolvedValueOnce('data:image/png;base64,FIRST')
      .mockRejectedValueOnce(new Error('offline'))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce('data:image/png;base64,SECOND');
    render(<AnnouncementDialog announcements={[announcement, second]} locale="en-US" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    await act(async () => {});
    fireEvent.click(next());
    const retry = await screen.findByRole('button', { name: 'announcements.retryImage' });
    fireEvent.click(retry);
    await waitFor(() =>
      expect(document.querySelector('img[src^="data:image/png"]')?.getAttribute('src')).toContain('SECOND'),
    );
    expect(screen.queryByRole('button', { name: 'announcements.retryImage' })).toBeNull();
  });

  it('ignores a late image response after the requested announcement is removed', async () => {
    let resolve!: (url: string) => void;
    vi.mocked(window.motusSeed.announcementBackground)
      .mockResolvedValueOnce('data:image/png;base64,FIRST')
      .mockImplementationOnce(
        () =>
          new Promise<string>((done) => {
            resolve = done;
          }),
      );
    const view = render(<AnnouncementDialog announcements={[announcement, second]} locale="en-US" />);
    await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
    fireEvent.click(next());
    view.rerender(<AnnouncementDialog announcements={[announcement]} locale="en-US" />);
    await act(async () => resolve('data:image/png;base64,REMOVED'));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Turn sound into words.');
    expect(document.querySelector('img[src^="data:image/png"]')?.getAttribute('src')).toContain('FIRST');
    expect(window.motusSeed.dismissAnnouncement).not.toHaveBeenCalled();
  });
});

it('uses video instead of the image background, and switches back to image', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const url = 'https://cloud.example/video.mp4';
  vi.mocked(window.motusSeed.announcementBackground).mockResolvedValueOnce(url);
  const view = render(
    <AnnouncementDialog
      announcements={[{ ...announcement, background_type: 'video', background_url: url }]}
      locale="en-US"
    />,
  );
  await waitFor(() => expect(document.querySelector('video')?.getAttribute('src')).toBe(url));
  expect(document.querySelector('dialog > div > img')).toBeNull();
  expect(document.querySelector('dialog')!.dataset.template).toBe('video');
  expect(screen.queryByRole('heading')).toBeNull();
  expect(screen.queryByText('Learn more')).toBeNull();
  expect(screen.queryByText('Got it')).toBeNull();
  expect(document.querySelector('[class*="linear-gradient"]')).toBeNull();
  expect(screen.getByText('MotusAI Seed').closest('header')).toBeTruthy();
  expect(screen.getByRole('dialog', { name: 'announcements.videoLabel' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'announcements.close' }).className).toContain('bg-card/65');

  view.rerender(<AnnouncementDialog announcements={[announcement]} locale="en-US" />);
  await waitFor(() => expect(document.querySelector('dialog > div > img')).toBeTruthy());
  expect(document.querySelector('video')).toBeNull();
  vi.restoreAllMocks();
});

it('renders a minimal video record without image text and closes by Escape', async () => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  const url = 'https://cloud.example/video.mp4';
  vi.mocked(window.motusSeed.announcementBackground).mockResolvedValue(url);
  const view = render(
    <AnnouncementDialog
      announcements={[
        { id, background_type: 'video', background_url: url, poster_url: 'https://cloud.example/cover.png' },
      ]}
      locale="zh-CN"
    />,
  );
  await waitFor(() => expect(document.querySelector('dialog')?.open).toBe(true));
  expect(document.querySelector('dialog')!.dataset.template).toBe('video');
  expect(screen.queryByText(announcement.title['zh-CN'])).toBeNull();
  expect(screen.queryByText(announcement.description['zh-CN'])).toBeNull();
  const event = new Event('cancel', { cancelable: true });
  fireEvent(document.querySelector('dialog')!, event);
  await waitFor(() => expect(window.motusSeed.dismissAnnouncement).toHaveBeenCalledWith(id));
  view.unmount();
  vi.restoreAllMocks();
});
