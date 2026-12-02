import { useLayoutEffect, useRef, useState } from 'react';

/**
 * Single-line label that softly fades out along its trailing edge when wider than its container,
 * relying on `.seed-sidebar-label[data-overflowing]` in `styles.css` with zero horizontal scrollbars.
 */
export function OverflowFadeLabel({ text, className = '' }: { text: string; className?: string }) {
  const viewportRef = useRef<HTMLSpanElement>(null);
  const contentRef = useRef<HTMLSpanElement>(null);
  const [overflowing, setOverflowing] = useState(false);

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    const content = contentRef.current;
    if (!viewport || !content) return;
    const measure = () => setOverflowing(viewport.scrollWidth > viewport.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(content);
    return () => observer.disconnect();
  }, [text]);

  return (
    <span
      ref={viewportRef}
      data-overflowing={overflowing || undefined}
      className={`seed-sidebar-label block min-w-0 overflow-hidden whitespace-nowrap ${className}`.trim()}
    >
      <span ref={contentRef} className="block w-max">
        {text}
      </span>
    </span>
  );
}
