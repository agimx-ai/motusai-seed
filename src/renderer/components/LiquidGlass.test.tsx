// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
  vi.useRealTimers();
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('data-theme');
  delete document.documentElement.dataset.reducedMotion;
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

    // Compact right-edge caret geometry (radius=12, caretWidth=16, edgeClearance=0 -> maxX = width - 20).
    expect(clampPopoverCaretX(324, 344, 12, 16, 0)).toBe(324);
    expect(clampPopoverCaretX(340, 344, 12, 16, 0)).toBe(324);
    expect(clampPopoverCaretX(5, 344, 12, 16, 0)).toBe(20);
  });

  it('builds a single continuous SVG path with C1 caret when caretX is set and pure rect when null', () => {
    const withCaret = buildGlassPopoverPath(360, 220, 22, 300);
    expect(withCaret.startsWith(`M 22 ${CARET_HEIGHT}`)).toBe(true);
    expect(withCaret).toContain('C ');
    expect(withCaret.endsWith('Z')).toBe(true);

    const compactCaret = buildGlassPopoverPath(344, 220, 12, 324, 16, 7, 0);
    expect(compactCaret.startsWith('M 12 7')).toBe(true);
    expect(compactCaret).toContain(', 324 0');
    expect(compactCaret).toContain('332 7');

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
    const { baseElement, container } = render(
      <LiquidGlassPopover
        open
        anchor={{ top: 10, left: 1000, right: 1080, bottom: 42, width: 80, height: 32 }}
        title="Cloud Panel"
        onClose={onClose}
      >
        <div>Body Content</div>
      </LiquidGlassPopover>,
    );

    expect(container.firstChild).toBeNull();
    const dialog = screen.getByRole('dialog', { name: 'Cloud Panel' });
    expect(dialog).toBeTruthy();
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.className).toContain('[-webkit-app-region:no-drag]');
    expect(screen.getByText('Cloud Panel')).toBeTruthy();
    expect(screen.getByText('Body Content')).toBeTruthy();

    expect(baseElement.querySelector('[data-slot="liquid-glass-caret"]')).toBeNull();
    const shell = baseElement.querySelector('[data-slot="liquid-glass-popover-shell"]') as SVGElement;
    expect(shell).toBeTruthy();
    const shellPaths = shell.querySelectorAll('path');
    expect(shellPaths.length).toBeGreaterThanOrEqual(3);
    expect(shellPaths[0].getAttribute('d')).toContain('C ');
    const glassBackdrop = baseElement.querySelector('[data-slot="liquid-glass-backdrop"]') as HTMLElement;
    expect(glassBackdrop).toBeTruthy();
    expect(glassBackdrop.style.clipPath).toContain('path(');
    expect(glassBackdrop.style.clipPath).not.toContain('url(');
    expect(glassBackdrop.style.backdropFilter).toContain('blur(24px)');
    expect(glassBackdrop.style.width).toBe(`${shell.getAttribute('width')}px`);
    expect(glassBackdrop.style.height).toBe(`${shell.getAttribute('height')}px`);
    expect(dialog.style.transformOrigin).toMatch(/^\d+px 0px$/);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);

    expect(baseElement.querySelector('[data-slot="liquid-glass-popover-backdrop"]')).toBeNull();
    const outsideTarget = document.createElement('button');
    document.body.appendChild(outsideTarget);
    const outsideClick = vi.fn();
    outsideTarget.addEventListener('click', outsideClick);
    try {
      fireEvent.pointerDown(outsideTarget);
      fireEvent.click(outsideTarget);
      expect(onClose).toHaveBeenCalledTimes(2);
      expect(outsideClick).toHaveBeenCalledTimes(1);
    } finally {
      outsideTarget.remove();
    }
  });

  it('clamps popover width and left position safely on narrow viewports and supports showCaret=false', () => {
    const origWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 360, configurable: true });
    try {
      const { baseElement } = render(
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

      const shell = baseElement.querySelector('[data-slot="liquid-glass-popover-shell"]') as SVGElement;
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

      // Right-edge compact caret aligned dead-center under a far-right trigger button (12px from viewport right).
      rerender(
        <LiquidGlassPopover
          open
          width={344}
          radius={12}
          caretWidth={16}
          caretHeight={7}
          caretEdgeClearance={0}
          viewportEdgeInset={6}
          anchor={{ top: 8, left: 1160, right: 1188, bottom: 36, width: 28, height: 28 }}
          ariaLabel="Compact Edge Caret"
          onClose={vi.fn()}
        >
          <div>Edge Caret Content</div>
        </LiquidGlassPopover>,
      );
      const compactEdge = screen.getByRole('dialog', { name: 'Compact Edge Caret' });
      // anchor center = 1174px; left = 1200 - 344 - 6 = 850px; rawCaretX = 1174 - 850 = 324px (no clamping).
      expect(compactEdge.style.left).toBe('850px');
      expect(compactEdge.style.transformOrigin).toBe('324px 0px');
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

  it('animates width in place with all glass layers, right edge, and caret X locked per frame', async () => {
    vi.useFakeTimers();
    const origWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
    const anchor = { top: 8, left: 1090, right: 1170, bottom: 38, width: 80, height: 30 };
    const anchorCenterX = anchor.left + anchor.width / 2;

    try {
      const { baseElement, rerender } = render(
        <LiquidGlassPopover open width={348} anchor={anchor} ariaLabel="Cloud Share" onClose={vi.fn()}>
          <div>Compact Panel</div>
        </LiquidGlassPopover>,
      );

      const assertFrameInSync = (expectedMinW: number, expectedMaxW: number) => {
        const dialog = screen.getByRole('dialog', { name: 'Cloud Share' });
        const glassBackdrop = baseElement.querySelector('[data-slot="liquid-glass-backdrop"]') as HTMLElement;
        const shell = baseElement.querySelector('[data-slot="liquid-glass-popover-shell"]') as SVGElement;

        expect(dialog.className).not.toContain('transition-[width,left]');
        const w = parseFloat(dialog.style.width);
        const left = parseFloat(dialog.style.left);
        const originX = parseFloat(dialog.style.transformOrigin);

        expect(w).toBeGreaterThanOrEqual(expectedMinW);
        expect(w).toBeLessThanOrEqual(expectedMaxW);
        expect(glassBackdrop.style.width).toBe(`${w}px`);
        expect(shell.getAttribute('width')).toBe(String(w));
        expect(left + w).toBe(1200 - 16);
        expect(left + originX).toBe(anchorCenterX);
        return w;
      };

      expect(assertFrameInSync(348, 348)).toBe(348);

      // Expand 348 -> 540 while open
      rerender(
        <LiquidGlassPopover open width={540} anchor={anchor} ariaLabel="Cloud Share" onClose={vi.fn()}>
          <div>Expanded Picker</div>
        </LiquidGlassPopover>,
      );
      expect(assertFrameInSync(348, 348)).toBe(348);

      // Mid-transition frames stay strictly synchronized
      act(() => {
        vi.advanceTimersByTime(64);
      });
      const midExpandW = assertFrameInSync(349, 539);
      expect(midExpandW).toBeGreaterThan(348);
      expect(midExpandW).toBeLessThan(540);

      // Finish expansion
      act(() => {
        vi.advanceTimersByTime(160);
      });
      expect(assertFrameInSync(540, 540)).toBe(540);

      // Collapse 540 -> 348 while open
      rerender(
        <LiquidGlassPopover open width={348} anchor={anchor} ariaLabel="Cloud Share" onClose={vi.fn()}>
          <div>Compact Panel</div>
        </LiquidGlassPopover>,
      );
      expect(assertFrameInSync(540, 540)).toBe(540);

      act(() => {
        vi.advanceTimersByTime(64);
      });
      const midCollapseW = assertFrameInSync(349, 539);
      expect(midCollapseW).toBeGreaterThan(348);
      expect(midCollapseW).toBeLessThan(540);

      act(() => {
        vi.advanceTimersByTime(160);
      });
      expect(assertFrameInSync(348, 348)).toBe(348);

      // With reduced motion enabled, width snaps immediately (wait a microtask for MutationObserver)
      await act(async () => {
        document.documentElement.dataset.reducedMotion = 'true';
        await Promise.resolve();
      });
      rerender(
        <LiquidGlassPopover open width={540} anchor={anchor} ariaLabel="Cloud Share" onClose={vi.fn()}>
          <div>Expanded Picker</div>
        </LiquidGlassPopover>,
      );
      expect(assertFrameInSync(540, 540)).toBe(540);
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origWidth, configurable: true });
    }
  });

  it('closes on capture pointerdown outside dialog while ignoring dialog, trigger element, and radix poppers', () => {
    const onClose = vi.fn();
    const triggerBtn = document.createElement('button');
    triggerBtn.textContent = 'Trigger Anchor';
    document.body.appendChild(triggerBtn);
    const iframe = document.createElement('iframe');
    iframe.tabIndex = 0;
    document.body.appendChild(iframe);

    try {
      render(
        <div>
          <button type="button" style={{ zIndex: 70 }}>
            Header Nav Action
          </button>
          <div data-radix-popper-content-wrapper="">
            <div role="listbox">
              <div role="option">Select Option</div>
            </div>
          </div>
          <LiquidGlassPopover
            open
            title="Cloud Panel"
            anchor={{ top: 10, left: 1000, right: 1080, bottom: 42, width: 80, height: 32, element: triggerBtn }}
            onClose={onClose}
          >
            <button type="button">Inside Button</button>
          </LiquidGlassPopover>
        </div>,
      );

      fireEvent.pointerDown(screen.getByText('Inside Button'));
      expect(onClose).toHaveBeenCalledTimes(0);

      fireEvent.pointerDown(triggerBtn);
      expect(onClose).toHaveBeenCalledTimes(0);

      fireEvent.pointerDown(screen.getByText('Select Option'));
      expect(onClose).toHaveBeenCalledTimes(0);

      // Window blur to another desktop window (activeElement is NOT iframe) keeps popover open
      fireEvent.blur(window);
      expect(onClose).toHaveBeenCalledTimes(0);

      // Clicking inside an OOPIF iframe moves focus into the iframe and blurs host window -> closes popover
      iframe.focus();
      expect(document.activeElement).toBe(iframe);
      fireEvent.blur(window);
      expect(onClose).toHaveBeenCalledTimes(1);

      fireEvent.pointerDown(screen.getByText('Header Nav Action'));
      expect(onClose).toHaveBeenCalledTimes(2);
    } finally {
      triggerBtn.remove();
      iframe.remove();
    }
  });

  it('stays open when dismissing an open nested Select or clicking inside popover bounds while body pointer-events are blocked', () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <div>
        <div data-radix-popper-content-wrapper="">
          <div data-slot="select-content" data-state="open" role="listbox">
            <div role="option">仅查询</div>
          </div>
        </div>
        <LiquidGlassPopover
          open
          title="发布"
          anchor={{ top: 10, left: 600, right: 680, bottom: 42, width: 80, height: 32 }}
          onClose={onClose}
        >
          <div>面板内容</div>
        </LiquidGlassPopover>
      </div>,
    );

    // When Radix Select is open, body has pointer-events: none so clicking inside the popover
    // dispatches pointerdown with target = document.documentElement.
    fireEvent.pointerDown(document.documentElement, { clientX: 520, clientY: 160 });
    expect(onClose).toHaveBeenCalledTimes(0);

    // Pressing Escape while Select is open also does not collapse the parent popover
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(0);

    // Once the nested Select closes, clicking inside popover bounding rect still keeps it open,
    // while clicking outside closes it normally.
    rerender(
      <div>
        <LiquidGlassPopover
          open
          title="发布"
          anchor={{ top: 10, left: 600, right: 680, bottom: 42, width: 80, height: 32 }}
          onClose={onClose}
        >
          <div>面板内容</div>
        </LiquidGlassPopover>
      </div>,
    );

    const dialog = screen.getByRole('dialog', { name: '发布' });
    vi.spyOn(dialog, 'getBoundingClientRect').mockReturnValue({
      x: 400,
      y: 50,
      top: 50,
      left: 400,
      right: 744,
      bottom: 450,
      width: 344,
      height: 400,
      toJSON: () => ({}),
    });

    fireEvent.pointerDown(document.documentElement, { clientX: 520, clientY: 160 });
    expect(onClose).toHaveBeenCalledTimes(0);

    fireEvent.pointerDown(document.documentElement, { clientX: 100, clientY: 160 });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('stays open on pointerdown and Escape while a nested ConfirmDialog alertdialog is open', () => {
    const onClose = vi.fn();
    render(
      <div>
        <div className="seed-dialog-overlay" data-state="open" />
        <div
          role="alertdialog"
          data-slot="dialog-content"
          data-state="open"
          className="seed-dialog-content"
        >
          <button type="button">确认下架</button>
        </div>
        <LiquidGlassPopover
          open
          title="发布"
          anchor={{ top: 10, left: 600, right: 680, bottom: 42, width: 80, height: 32 }}
          onClose={onClose}
        >
          <div>面板内容</div>
        </LiquidGlassPopover>
      </div>,
    );

    fireEvent.pointerDown(screen.getByRole('button', { name: '确认下架' }));
    fireEvent.pointerDown(document.querySelector('.seed-dialog-overlay')!);
    fireEvent.pointerDown(document.documentElement, { clientX: 100, clientY: 160 });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(0);
  });

  it('tracks live anchor elements across window resize without flipping the caret to the left edge', () => {
    const origWidth = window.innerWidth;
    let currentVw = 1000;
    Object.defineProperty(window, 'innerWidth', {
      get: () => currentVw,
      configurable: true,
    });

    const btn = document.createElement('button');
    document.body.appendChild(btn);
    btn.getBoundingClientRect = () => {
      const right = currentVw - 24;
      const left = right - 84;
      return {
        top: 8,
        left,
        right,
        bottom: 36,
        width: 84,
        height: 28,
        x: left,
        y: 8,
        toJSON: () => ({}),
      } as DOMRect;
    };

    try {
      const initialRect = btn.getBoundingClientRect();
      render(
        <LiquidGlassPopover
          open
          width={348}
          closeOnResize={false}
          anchor={{
            top: initialRect.top,
            left: initialRect.left,
            right: initialRect.right,
            bottom: initialRect.bottom,
            width: initialRect.width,
            height: initialRect.height,
            element: btn,
          }}
          ariaLabel="Team Share"
          onClose={vi.fn()}
        >
          <div>Team Share Body</div>
        </LiquidGlassPopover>,
      );

      const assertCaretTracksButton = () => {
        const dialog = screen.getByRole('dialog', { name: 'Team Share' });
        const left = parseFloat(dialog.style.left);
        const originX = parseFloat(dialog.style.transformOrigin);
        const btnRect = btn.getBoundingClientRect();
        const btnCenter = Math.round(btnRect.left + btnRect.width / 2);
        expect(left + originX).toBe(btnCenter);
      };

      assertCaretTracksButton();

      act(() => {
        currentVw = 1480;
        window.dispatchEvent(new Event('resize'));
      });
      assertCaretTracksButton();

      act(() => {
        currentVw = 960;
        window.dispatchEvent(new Event('resize'));
      });
      assertCaretTracksButton();
    } finally {
      btn.remove();
      Object.defineProperty(window, 'innerWidth', { value: origWidth, configurable: true });
    }
  });

  it('preserves right-edge caret offset on window resize even for static anchors without a live element', () => {
    const origWidth = window.innerWidth;
    let currentVw = 1000;
    Object.defineProperty(window, 'innerWidth', {
      get: () => currentVw,
      configurable: true,
    });

    try {
      render(
        <LiquidGlassPopover
          open
          width={348}
          closeOnResize={false}
          anchor={{ top: 8, left: 880, right: 960, bottom: 38, width: 80, height: 30 }}
          ariaLabel="Static Right Anchor"
          onClose={vi.fn()}
        >
          <div>Body</div>
        </LiquidGlassPopover>,
      );

      const dialog = screen.getByRole('dialog', { name: 'Static Right Anchor' });
      // Initial: left = 1000 - 348 - 16 = 636; anchor center = 920 -> caretX = 920 - 636 = 284
      expect(dialog.style.left).toBe('636px');
      expect(dialog.style.transformOrigin).toBe('284px 0px');

      act(() => {
        currentVw = 1480;
        window.dispatchEvent(new Event('resize'));
      });
      // After resize: left = 1480 - 348 - 16 = 1116; caretX stays at 284px rather than clamping to minX!
      expect(dialog.style.left).toBe('1116px');
      expect(dialog.style.transformOrigin).toBe('284px 0px');
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origWidth, configurable: true });
    }
  });

  it('closes automatically when window resizes (maximize/drag) or page hides while keeping caret anchored during exit', () => {
    const origWidth = window.innerWidth;
    const origHiddenDesc = Object.getOwnPropertyDescriptor(document, 'hidden');
    let currentVw = 1000;
    let isHidden = false;
    Object.defineProperty(window, 'innerWidth', {
      get: () => currentVw,
      configurable: true,
    });
    Object.defineProperty(document, 'hidden', {
      get: () => isHidden,
      configurable: true,
    });

    try {
      const onClose = vi.fn();
      render(
        <LiquidGlassPopover
          open
          width={348}
          anchor={{ top: 8, left: 880, right: 960, bottom: 38, width: 80, height: 30 }}
          ariaLabel="Auto Close On Resize"
          onClose={onClose}
        >
          <div>Body</div>
        </LiquidGlassPopover>,
      );

      // Same-dimension resize event does not dismiss
      act(() => {
        window.dispatchEvent(new Event('resize'));
      });
      expect(onClose).toHaveBeenCalledTimes(0);

      // Visibility hide (e.g. window minimize) dismisses immediately
      act(() => {
        isHidden = true;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      expect(onClose).toHaveBeenCalledTimes(1);

      // Real dimension change (e.g. maximize button / double-click titlebar) dismisses and updates layout position
      act(() => {
        currentVw = 1480;
        window.dispatchEvent(new Event('resize'));
      });
      expect(onClose).toHaveBeenCalledTimes(2);
      const dialog = screen.getByRole('dialog', { name: 'Auto Close On Resize' });
      expect(dialog.style.left).toBe('1116px');
      expect(dialog.style.transformOrigin).toBe('284px 0px');
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origWidth, configurable: true });
      if (origHiddenDesc) {
        Object.defineProperty(document, 'hidden', origHiddenDesc);
      } else {
        delete (document as unknown as { hidden?: boolean }).hidden;
      }
    }
  });

  it('invokes onExitComplete after the closing animation completes', async () => {
    const onExitComplete = vi.fn();
    const { rerender } = render(
      <LiquidGlassPopover
        open
        width={320}
        anchor={{ top: 8, left: 880, right: 908, bottom: 36, width: 28, height: 28 }}
        ariaLabel="Exit Callback"
        onClose={vi.fn()}
        onExitComplete={onExitComplete}
      >
        <div>Body</div>
      </LiquidGlassPopover>,
    );

    expect(screen.getByRole('dialog', { name: 'Exit Callback' })).toBeTruthy();

    rerender(
      <LiquidGlassPopover
        open={false}
        width={320}
        anchor={{ top: 8, left: 880, right: 908, bottom: 36, width: 28, height: 28 }}
        ariaLabel="Exit Callback"
        onClose={vi.fn()}
        onExitComplete={onExitComplete}
      >
        <div>Body</div>
      </LiquidGlassPopover>,
    );

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Exit Callback' })).toBeNull();
      expect(onExitComplete).toHaveBeenCalledTimes(1);
    });
  });
});
