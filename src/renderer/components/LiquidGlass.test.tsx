// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildGlassPopoverPath,
  CARET_HEIGHT,
  CARET_WIDTH,
  clampPopoverCaretX,
  getLiquidGlassFloatingStyle,
  LiquidGlassButton,
  LiquidGlassPopover,
  LiquidGlassSection,
  LiquidGlassSegment,
  LiquidGlassSegmented,
  LiquidGlassSurface,
} from './LiquidGlass';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

afterEach(() => {
  cleanup();
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('data-theme');
});

describe('LiquidGlass single-path geometry helpers', () => {
  it('clamps caret X strictly onto the top straight edge without hitting corner arcs', () => {
    const width = 360;
    const radius = 22;
    const minExpected = radius + CARET_WIDTH / 2 + 6;
    const maxExpected = width - radius - CARET_WIDTH / 2 - 6;

    expect(clampPopoverCaretX(-40, width, radius)).toBe(minExpected);
    expect(clampPopoverCaretX(10, width, radius)).toBe(minExpected);
    expect(clampPopoverCaretX(width + 50, width, radius)).toBe(maxExpected);
    expect(clampPopoverCaretX(200, width, radius)).toBe(200);
  });

  it('builds a single continuous SVG path with C1 caret when caretX is set and pure rect when null', () => {
    const withCaret = buildGlassPopoverPath(360, 220, 22, 300);
    expect(withCaret.startsWith(`M 22 ${CARET_HEIGHT}`)).toBe(true);
    expect(withCaret).toContain('C ');
    expect(withCaret.endsWith('Z')).toBe(true);

    const withoutCaret = buildGlassPopoverPath(360, 220, 22, null);
    expect(withoutCaret.startsWith('M 22 0')).toBe(true);
    expect(withoutCaret).not.toContain('C ');
    expect(withoutCaret.endsWith('Z')).toBe(true);
  });
});

describe('LiquidGlass client component suite', () => {
  it('renders LiquidGlassSurface, LiquidGlassSection, LiquidGlassButton, and LiquidGlassSegmented cleanly', () => {
    const onClick = vi.fn();
    const { container } = render(
      <LiquidGlassSurface variant="panel" className="p-4">
        <LiquidGlassSegmented value="publish" size="sm" aria-label="Mode Switcher">
          <LiquidGlassSegment value="publish">Publish</LiquidGlassSegment>
          <LiquidGlassSegment value="shared">Shared</LiquidGlassSegment>
        </LiquidGlassSegmented>
        <LiquidGlassSection divided>
          <div>Row A</div>
          <div>Row B</div>
        </LiquidGlassSection>
        <LiquidGlassButton size="sm" fullWidth onClick={onClick}>
          Confirm
        </LiquidGlassButton>
        <LiquidGlassButton size="xs" shape="circle" aria-label="Refresh">
          R
        </LiquidGlassButton>
      </LiquidGlassSurface>,
    );

    expect(screen.getByText('Row A')).toBeTruthy();
    expect(screen.getByText('Row B')).toBeTruthy();
    expect(container.querySelector('[data-slot="liquid-glass-section"]')).toBeTruthy();

    const segmented = container.querySelector('glass-segmented') as HTMLElement;
    expect(segmented).toBeTruthy();
    expect(container.querySelectorAll('glass-segment')).toHaveLength(2);

    const glassButtons = container.querySelectorAll('glass-button');
    expect(glassButtons).toHaveLength(2);
    const fullWidthBtn = glassButtons[0] as HTMLElement;
    expect(fullWidthBtn.style.width).toBe('100%');
    expect(glassButtons[1].getAttribute('shape')).toBe('circle');

    fireEvent.click(fullWidthBtn);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('passes crisp corner-preserving contour shadow in light and dark modes', () => {
    const { container, rerender } = render(
      <LiquidGlassSurface variant="panel">
        <div>Light Surface</div>
      </LiquidGlassSurface>,
    );

    const surface = container.querySelector('glass-surface') as HTMLElement;
    expect(surface).toBeTruthy();
    expect(surface.getAttribute('shadow')).toContain('rgba(15, 23, 42, 0.11)');
    expect(surface.getAttribute('blur')).toBeNull();

    document.documentElement.classList.add('dark');
    rerender(
      <LiquidGlassSurface variant="panel" appearance="dark">
        <div>Dark Surface</div>
      </LiquidGlassSurface>,
    );
    expect(surface.getAttribute('shadow')).toContain('rgba(255, 255, 255, 0.18)');
  });

  it('returns null when LiquidGlassPopover is closed', () => {
    const { container } = render(
      <LiquidGlassPopover open={false} onClose={vi.fn()} title="Hidden Panel">
        <div>Secret</div>
      </LiquidGlassPopover>,
    );
    expect(container.firstChild).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders unified single-path Liquid Glass shell and handles backdrop click + Escape', () => {
    const onClose = vi.fn();
    const { container } = render(
      <LiquidGlassPopover
        open
        anchor={{ top: 10, left: 1000, right: 1080, bottom: 42, width: 80, height: 32 }}
        title="Cloud Panel"
        onClose={onClose}
      >
        <div>Body Content</div>
      </LiquidGlassPopover>,
    );

    const dialog = screen.getByRole('dialog', { name: 'Cloud Panel' });
    expect(dialog).toBeTruthy();
    expect(screen.getByText('Cloud Panel')).toBeTruthy();
    expect(screen.getByText('Body Content')).toBeTruthy();

    expect(container.querySelector('[data-slot="liquid-glass-caret"]')).toBeNull();
    const shell = container.querySelector('[data-slot="liquid-glass-popover-shell"]') as SVGElement;
    expect(shell).toBeTruthy();
    const shellPaths = shell.querySelectorAll('path');
    expect(shellPaths.length).toBeGreaterThanOrEqual(3);
    expect(shellPaths[0].getAttribute('d')).toContain('C ');
    const glassBackdrop = container.querySelector('[data-slot="liquid-glass-backdrop"]') as HTMLElement;
    expect(glassBackdrop).toBeTruthy();
    expect(glassBackdrop.style.clipPath).toContain('path(');
    expect(glassBackdrop.style.clipPath).not.toContain('url(');
    expect(glassBackdrop.style.backdropFilter).toContain('blur(24px)');
    expect(glassBackdrop.style.width).toBe(`${shell.getAttribute('width')}px`);
    expect(glassBackdrop.style.height).toBe(`${shell.getAttribute('height')}px`);
    expect(dialog.style.transformOrigin).toMatch(/^\d+px 0px$/);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    const backdrop = container.querySelector('[aria-hidden="true"]') as HTMLElement;
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('clamps popover width and left position safely on narrow viewports and supports showCaret=false', () => {
    const origWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    try {
      const { container } = render(
        <LiquidGlassPopover
          open
          showCaret={false}
          width={380}
          anchor={{ top: 10, left: 320, right: 350, bottom: 42, width: 30, height: 32 }}
          ariaLabel="Clamped Panel"
          onClose={vi.fn()}
        >
          <div>Narrow Content</div>
        </LiquidGlassPopover>,
      );

      const dialog = screen.getByRole('dialog', { name: 'Clamped Panel' });
      const activeWidth = parseFloat(dialog.style.width);
      const leftPx = parseFloat(dialog.style.left);
      expect(activeWidth).toBeLessThanOrEqual(336);
      expect(leftPx).toBeGreaterThanOrEqual(12);
      expect(leftPx + activeWidth).toBeLessThanOrEqual(360 - 12);
      expect(dialog.style.top).toBe('50px');

      const shell = container.querySelector('[data-slot="liquid-glass-popover-shell"]') as SVGElement;
      expect(shell.querySelector('path')?.getAttribute('d')).not.toContain('C ');
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origWidth, configurable: true });
    }
  });

  it('docks popover to the right edge of the window by default and supports align="anchor"', () => {
    const origWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
    try {
      const anchor = { top: 10, left: 600, right: 680, bottom: 42, width: 80, height: 32 };
      const { rerender } = render(
        <LiquidGlassPopover open width={360} anchor={anchor} ariaLabel="Right Docked" onClose={vi.fn()}>
          <div>Right Content</div>
        </LiquidGlassPopover>,
      );

      const dialog = screen.getByRole('dialog', { name: 'Right Docked' });
      expect(dialog.style.left).toBe('824px');
      expect(dialog.style.top).toBe('44px');

      rerender(
        <LiquidGlassPopover
          open
          width={360}
          anchor={anchor}
          align="anchor"
          ariaLabel="Anchor Docked"
          onClose={vi.fn()}
        >
          <div>Anchor Content</div>
        </LiquidGlassPopover>,
      );
      expect(screen.getByRole('dialog', { name: 'Anchor Docked' }).style.left).toBe('320px');

      rerender(
        <LiquidGlassPopover
          open
          width={260}
          anchor={{ top: 10, left: 226, right: 254, bottom: 38, width: 28, height: 28 }}
          align="center"
          ariaLabel="Centered Panel"
          onClose={vi.fn()}
        >
          <div>Centered Content</div>
        </LiquidGlassPopover>,
      );
      const centeredDialog = screen.getByRole('dialog', { name: 'Centered Panel' });
      // Anchor center = 240px -> left = 240 - 130 = 110px; caretX = 240 - 110 = 130px (panel center).
      expect(centeredDialog.style.left).toBe('110px');
      expect(centeredDialog.style.transformOrigin).toBe('130px 0px');

      rerender(
        <LiquidGlassPopover
          open
          width={260}
          anchor={{ top: 10, left: 90, right: 118, bottom: 38, width: 28, height: 28 }}
          align="center"
          ariaLabel="Edge Clamped Centered Panel"
          onClose={vi.fn()}
        >
          <div>Edge Clamped</div>
        </LiquidGlassPopover>,
      );
      const clampedCentered = screen.getByRole('dialog', { name: 'Edge Clamped Centered Panel' });
      // Desired left = 104 - 130 = -26px -> clamped to 12px; caret tracks anchor center 104 - 12 = 92px.
      expect(clampedCentered.style.left).toBe('12px');
      expect(clampedCentered.style.transformOrigin).toBe('92px 0px');
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origWidth, configurable: true });
    }
  });

  it('positions immediately at fullscreen coordinates when window expands while closed', () => {
    const origWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 960, configurable: true });
    try {
      const { rerender } = render(
        <LiquidGlassPopover open={false} width={360} anchor={null} ariaLabel="Fullscreen Popover" onClose={vi.fn()}>
          <div>Popover Body</div>
        </LiquidGlassPopover>,
      );

      // Simulate window entering fullscreen while popover was closed (without firing resize on closed listener).
      Object.defineProperty(window, 'innerWidth', { value: 1800, configurable: true });
      const fullscreenAnchor = { top: 8, left: 1700, right: 1756, bottom: 36, width: 56, height: 28 };
      rerender(
        <LiquidGlassPopover
          open
          width={360}
          anchor={fullscreenAnchor}
          ariaLabel="Fullscreen Popover"
          onClose={vi.fn()}
        >
          <div>Popover Body</div>
        </LiquidGlassPopover>,
      );

      const dialog = screen.getByRole('dialog', { name: 'Fullscreen Popover' });
      // Expected left = 1800 - 360 - 16 = 1424px; button center = 1728px -> caretX = 1728 - 1424 = 304px.
      expect(dialog.style.left).toBe('1424px');
      expect(dialog.style.transformOrigin).toBe('304px 0px');
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origWidth, configurable: true });
    }
  });

  it('builds readable Liquid Glass floating styles for light/dark panels and launchers', () => {
    const lightPanel = getLiquidGlassFloatingStyle('light', 'panel');
    expect(String(lightPanel.backdropFilter)).toContain('blur(24px)');
    expect(lightPanel.WebkitBackdropFilter).toBe(lightPanel.backdropFilter);
    expect(String(lightPanel.background)).toContain('255, 255, 255, 0.86');
    expect(String(lightPanel.boxShadow)).toContain('rgba(15, 23, 42, 0.14)');

    const darkLauncher = getLiquidGlassFloatingStyle('dark', 'launcher', { accentRing: true });
    expect(String(darkLauncher.background)).toContain('36, 38, 44, 0.86');
    expect(String(darkLauncher.boxShadow)).toContain('rgba(10, 132, 255, 0.65)');
  });
});
