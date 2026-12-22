// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { revealElementIntoView } from './reveal-into-view';

function rect(top: number, height: number): DOMRect {
  return {
    top,
    bottom: top + height,
    left: 0,
    right: 400,
    width: 400,
    height,
    x: 0,
    y: top,
    toJSON: () => ({}),
  };
}

function createFixture(options: {
  containerTop?: number;
  containerHeight?: number;
  scrollTop?: number;
  scrollHeight?: number;
  elementTop: number;
  elementHeight: number;
}) {
  const container = document.createElement('div');
  container.style.overflowY = 'auto';
  Object.defineProperty(container, 'clientHeight', {
    configurable: true,
    value: options.containerHeight ?? 500,
  });
  Object.defineProperty(container, 'scrollHeight', {
    configurable: true,
    value: options.scrollHeight ?? 1200,
  });
  container.scrollTop = options.scrollTop ?? 100;
  const scrollTo = vi.fn((arg?: ScrollToOptions | number) => {
    if (arg && typeof arg === 'object' && typeof arg.top === 'number') {
      container.scrollTop = arg.top;
    }
  });
  container.scrollTo = scrollTo as typeof container.scrollTo;
  container.getBoundingClientRect = () =>
    rect(options.containerTop ?? 0, options.containerHeight ?? 500);

  const element = document.createElement('div');
  element.getBoundingClientRect = () => rect(options.elementTop, options.elementHeight);

  container.appendChild(element);
  document.body.appendChild(container);
  return { container, element, scrollTo };
}

afterEach(() => {
  document.body.innerHTML = '';
  delete document.documentElement.dataset.reducedMotion;
  vi.restoreAllMocks();
});

describe('revealElementIntoView', () => {
  it('does not scroll when the element is already fully visible with margin', () => {
    const { element, scrollTo } = createFixture({
      containerTop: 0,
      containerHeight: 500,
      scrollTop: 100,
      elementTop: 120,
      elementHeight: 160,
    });

    expect(revealElementIntoView(element, { margin: 24 })).toBe(false);
    expect(scrollTo).not.toHaveBeenCalled();
  });

  it('scrolls down by the exact minimum delta when bottom edge is clipped', () => {
    const { element, scrollTo } = createFixture({
      containerTop: 0,
      containerHeight: 500,
      scrollTop: 100,
      elementTop: 380,
      elementHeight: 160,
    });

    expect(revealElementIntoView(element, { margin: 24 })).toBe(true);
    // bottom = 540, margin = 24, viewBottom = 500 => delta = 64 => nextTop = 164
    expect(scrollTo).toHaveBeenCalledWith({ top: 164, behavior: 'smooth' });
  });

  it('clamps downward scroll so oversized elements keep their top edge visible', () => {
    const { element, scrollTo } = createFixture({
      containerTop: 0,
      containerHeight: 500,
      scrollTop: 100,
      elementTop: 200,
      elementHeight: 600,
    });

    expect(revealElementIntoView(element, { margin: 24 })).toBe(true);
    // rawDelta = 324, maxDown = 200 - 24 = 176 => nextTop = 276
    expect(scrollTo).toHaveBeenCalledWith({ top: 276, behavior: 'smooth' });
  });

  it('scrolls up by the minimum delta when top edge is clipped above viewport', () => {
    const { element, scrollTo } = createFixture({
      containerTop: 0,
      containerHeight: 500,
      scrollTop: 200,
      elementTop: -10,
      elementHeight: 100,
    });

    expect(revealElementIntoView(element, { margin: 24 })).toBe(true);
    // delta = -10 - 24 - 0 = -34 => nextTop = 166
    expect(scrollTo).toHaveBeenCalledWith({ top: 166, behavior: 'smooth' });
  });

  it('uses auto scroll behavior when reduced motion is enabled', () => {
    document.documentElement.dataset.reducedMotion = 'true';
    const { element, scrollTo } = createFixture({
      containerTop: 0,
      containerHeight: 500,
      scrollTop: 100,
      elementTop: 420,
      elementHeight: 140,
    });

    expect(revealElementIntoView(element, { margin: 24 })).toBe(true);
    expect(scrollTo).toHaveBeenCalledWith({ top: 184, behavior: 'auto' });
  });
});
