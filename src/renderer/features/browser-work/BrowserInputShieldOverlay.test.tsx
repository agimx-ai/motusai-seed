// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SeedI18nProvider } from '../../i18n';
import { BrowserInputShieldOverlay } from './BrowserInputShieldOverlay';

describe('BrowserInputShieldOverlay', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    (window as unknown as { motusSeed?: Record<string, unknown> }).motusSeed = {
      snapshot: vi.fn().mockResolvedValue({ themePreference: 'light' }),
      subscribe: vi.fn().mockReturnValue(() => undefined),
    };
  });

  afterEach(() => {
    cleanup();
    delete (window as unknown as { motusSeed?: Record<string, unknown> }).motusSeed;
  });

  it('reveals a non-interactive top status hint without duplicating the take-over button', () => {
    const { container } = render(
      <SeedI18nProvider>
        <BrowserInputShieldOverlay />
      </SeedI18nProvider>,
    );

    const shield = container.querySelector('[data-browser-input-shield="true"]') as HTMLElement;
    const statusPill = screen.getByRole('status');
    expect(statusPill.className).toContain('opacity-0');
    expect(statusPill.className).toContain('pointer-events-none');
    expect(screen.queryByRole('button')).toBeNull();

    fireEvent.click(shield);

    expect(statusPill.className).toContain('opacity-100');
    expect(statusPill.textContent).toContain('小黑正在操作此页面');
    expect(screen.queryByRole('button')).toBeNull();
  });
});
