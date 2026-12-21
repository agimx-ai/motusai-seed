// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyTextToClipboard } from './clipboard';

const origMotusWindow = Object.getOwnPropertyDescriptor(window, 'motusWindow');
const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

afterEach(() => {
  if (origMotusWindow) {
    Object.defineProperty(window, 'motusWindow', origMotusWindow);
  } else {
    delete (window as unknown as Record<string, unknown>).motusWindow;
  }
  if (origClipboard) {
    Object.defineProperty(navigator, 'clipboard', origClipboard);
  } else {
    delete (navigator as unknown as Record<string, unknown>).clipboard;
  }
});

describe('copyTextToClipboard', () => {
  it('prefers window.motusWindow.copyText for plain text even if navigator.clipboard fails', async () => {
    const copyText = vi.fn(async () => undefined);
    const writeText = vi.fn(async () => {
      throw new Error('denied');
    });
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: { copyText } });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

    await copyTextToClipboard('会议纪要内容');
    expect(copyText).toHaveBeenCalledExactlyOnceWith('会议纪要内容');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('forwards optional non-empty html as the second argument to window.motusWindow.copyText', async () => {
    const copyText = vi.fn(async () => undefined);
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: { copyText } });

    await copyTextToClipboard('plain', '<p>html</p>');
    expect(copyText).toHaveBeenCalledExactlyOnceWith('plain', '<p>html</p>');

    await copyTextToClipboard('plain-only', '   ');
    expect(copyText).toHaveBeenLastCalledWith('plain-only');
  });

  it('falls back to navigator.clipboard.writeText when motusWindow.copyText is unavailable', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });

    await copyTextToClipboard('fallback text');
    expect(writeText).toHaveBeenCalledExactlyOnceWith('fallback text');
  });

  it('throws when no clipboard API is available', async () => {
    Object.defineProperty(window, 'motusWindow', { configurable: true, value: undefined });
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined });

    await expect(copyTextToClipboard('unavailable')).rejects.toThrow('Clipboard API is unavailable.');
  });
});
