import { prefersReducedMotion } from '@motus-ai/seed-sdk';
import { useEffect, useRef, type RefObject } from 'react';

export interface RevealIntoViewOptions {
  margin?: number;
  behavior?: ScrollBehavior;
}

export interface ScheduleRevealOptions extends RevealIntoViewOptions {
  delayMs?: number;
}

const SCROLLABLE_OVERFLOW_RE = /(auto|scroll|overlay)/;

function isRootScrollElement(element: HTMLElement): boolean {
  return (
    element === document.scrollingElement ||
    element === document.documentElement ||
    element === document.body
  );
}

/**
 * Finds the nearest vertically scrollable ancestor container for an element.
 * Prefers an ancestor that currently overflows vertically; otherwise falls back
 * to the nearest scroll-configured ancestor or `document.scrollingElement`.
 */
export function findScrollContainer(element: HTMLElement | null): HTMLElement | null {
  if (!element || typeof window === 'undefined') return null;

  let firstCandidate: HTMLElement | null = null;
  let current = element.parentElement;

  while (current) {
    const overflowY = window.getComputedStyle(current).overflowY;
    if (SCROLLABLE_OVERFLOW_RE.test(overflowY)) {
      if (!firstCandidate) firstCandidate = current;
      if (current.scrollHeight > current.clientHeight + 1) return current;
    }
    current = current.parentElement;
  }

  if (firstCandidate) return firstCandidate;
  return document.scrollingElement instanceof HTMLElement ? document.scrollingElement : null;
}

/**
 * Gently scrolls the nearest scroll container by the minimum distance required
 * to bring `element` into view with breathing room. Does nothing if already visible.
 */
export function revealElementIntoView(
  element: HTMLElement | null,
  options?: RevealIntoViewOptions,
): boolean {
  if (!element || typeof window === 'undefined') return false;

  const elRect = element.getBoundingClientRect();
  if (elRect.height <= 0) return false;

  const container = findScrollContainer(element);
  if (!container) return false;

  const margin = options?.margin ?? 24;
  const behavior: ScrollBehavior =
    options?.behavior ?? (prefersReducedMotion() ? 'auto' : 'smooth');

  const isRoot = isRootScrollElement(container);
  const viewTop = isRoot ? 0 : container.getBoundingClientRect().top;
  const viewBottom = isRoot ? window.innerHeight : container.getBoundingClientRect().bottom;

  let delta = 0;
  if (elRect.bottom + margin > viewBottom) {
    const rawDelta = elRect.bottom + margin - viewBottom;
    // Clamp so oversized elements keep their top edge visible inside the viewport.
    const maxDown = Math.max(0, elRect.top - (viewTop + margin));
    delta = Math.min(rawDelta, maxDown);
  } else if (elRect.top - margin < viewTop) {
    delta = elRect.top - margin - viewTop;
  }

  if (Math.abs(delta) <= 1) return false;

  const nextTop = Math.max(0, container.scrollTop + delta);
  if (typeof container.scrollTo === 'function') {
    container.scrollTo({ top: nextTop, behavior });
  } else {
    container.scrollTop = nextTop;
  }
  return true;
}

/**
 * Schedules `revealElementIntoView` after an optional delay and animation frame,
 * returning a cleanup function to cancel pending work.
 */
export function scheduleRevealIntoView(
  element: HTMLElement | null,
  options?: ScheduleRevealOptions,
): () => void {
  if (!element || typeof window === 'undefined') return () => {};

  const delayMs = options?.delayMs ?? 0;
  let rafId = 0;
  let timerId = 0;
  let cancelled = false;

  const run = () => {
    if (cancelled) return;
    rafId = window.requestAnimationFrame(() => {
      if (!cancelled) revealElementIntoView(element, options);
    });
  };

  if (delayMs > 0) {
    timerId = window.setTimeout(run, delayMs);
  } else {
    run();
  }

  return () => {
    cancelled = true;
    if (timerId) window.clearTimeout(timerId);
    if (rafId) window.cancelAnimationFrame(rafId);
  };
}

/**
 * Returns a ref that automatically reveals the attached element inside its scroll
 * container when `active` becomes `true`.
 */
export function useRevealIntoView<T extends HTMLElement = HTMLDivElement>(
  active: boolean,
  options?: ScheduleRevealOptions & { skipInitial?: boolean },
): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  const prevActiveRef = useRef<boolean>(Boolean(options?.skipInitial) ? active : false);
  const margin = options?.margin;
  const behavior = options?.behavior;
  const delayMs = options?.delayMs;

  useEffect(() => {
    const wasActive = prevActiveRef.current;
    prevActiveRef.current = active;
    if (!active || wasActive) return;
    return scheduleRevealIntoView(ref.current, { margin, behavior, delayMs });
  }, [active, behavior, delayMs, margin]);

  return ref;
}
