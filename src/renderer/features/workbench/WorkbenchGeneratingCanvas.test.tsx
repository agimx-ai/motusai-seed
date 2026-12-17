// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkbenchGeneratingCanvas } from './WorkbenchGeneratingCanvas';

function setupCanvasEnvironment() {
  const fillStyles: string[] = [];
  const mainCtx = {
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    setTransform: vi.fn(),
    globalAlpha: 1,
  };
  const spriteCtx = {
    _fillStyle: '',
    set fillStyle(value: string) {
      this._fillStyle = value;
      fillStyles.push(value);
    },
    get fillStyle() {
      return this._fillStyle;
    },
    beginPath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
  };

  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (this.dataset.slot === 'workbench-generating-canvas') {
      return mainCtx as unknown as CanvasRenderingContext2D;
    }
    return spriteCtx as unknown as CanvasRenderingContext2D;
  });

  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 420,
    height: 320,
    top: 0,
    left: 0,
    right: 420,
    bottom: 320,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });

  const disconnect = vi.fn();
  const observe = vi.fn();
  class MockResizeObserver {
    observe = observe;
    unobserve = vi.fn();
    disconnect = disconnect;
  }
  vi.stubGlobal('ResizeObserver', MockResizeObserver);

  const rafQueue: FrameRequestCallback[] = [];
  const requestAnimationFrameMock = vi.fn((cb: FrameRequestCallback) => {
    rafQueue.push(cb);
    return rafQueue.length;
  });
  const cancelAnimationFrameMock = vi.fn();
  vi.stubGlobal('requestAnimationFrame', requestAnimationFrameMock);
  vi.stubGlobal('cancelAnimationFrame', cancelAnimationFrameMock);

  return {
    mainCtx,
    fillStyles,
    observe,
    disconnect,
    rafQueue,
    requestAnimationFrameMock,
    cancelAnimationFrameMock,
  };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete document.documentElement.dataset.reducedMotion;
  delete document.documentElement.dataset.theme;
  document.documentElement.classList.remove('dark');
});

describe('WorkbenchGeneratingCanvas', () => {
  it('draws animated breathing dot-grid frames with cool-blue highlight and cleans up on unmount', () => {
    const env = setupCanvasEnvironment();
    const { container, unmount } = render(<WorkbenchGeneratingCanvas resolvedTheme="dark" />);

    const canvas = container.querySelector('[data-slot="workbench-generating-canvas"]');
    expect(canvas).toBeTruthy();
    expect(env.observe).toHaveBeenCalledTimes(1);
    expect(env.requestAnimationFrameMock).toHaveBeenCalledTimes(1);
    expect(env.fillStyles).toContain('#e8eef6');
    expect(env.fillStyles).toContain('#7dd3fc');

    // Run one rAF frame and verify dots were rendered
    env.rafQueue[0]?.(1600);
    expect(env.mainCtx.clearRect).toHaveBeenCalledWith(0, 0, 420, 320);
    expect(env.mainCtx.drawImage).toHaveBeenCalled();

    unmount();
    expect(env.cancelAnimationFrameMock).toHaveBeenCalled();
    expect(env.disconnect).toHaveBeenCalledTimes(1);
  });

  it('draws a single static frame without scheduling rAF when done, inactive, or reduced-motion', () => {
    const env = setupCanvasEnvironment();

    const { rerender } = render(
      <WorkbenchGeneratingCanvas resolvedTheme="dark" aiActivity={{ phase: 'done', label: 'done', active: false }} />,
    );
    expect(env.requestAnimationFrameMock).not.toHaveBeenCalled();
    expect(env.mainCtx.clearRect).toHaveBeenCalledTimes(1);
    expect(env.mainCtx.drawImage).toHaveBeenCalled();

    env.mainCtx.clearRect.mockClear();
    rerender(<WorkbenchGeneratingCanvas resolvedTheme="light" active={false} />);
    expect(env.requestAnimationFrameMock).not.toHaveBeenCalled();
    expect(env.mainCtx.clearRect).toHaveBeenCalledTimes(1);
    expect(env.fillStyles).toContain('#334155');
    expect(env.fillStyles).toContain('#2563eb');

    cleanup();
    env.mainCtx.clearRect.mockClear();
    env.requestAnimationFrameMock.mockClear();
    document.documentElement.dataset.reducedMotion = 'true';
    render(<WorkbenchGeneratingCanvas resolvedTheme="dark" active />);
    expect(env.requestAnimationFrameMock).not.toHaveBeenCalled();
    expect(env.mainCtx.clearRect).toHaveBeenCalledTimes(1);
  });
});
