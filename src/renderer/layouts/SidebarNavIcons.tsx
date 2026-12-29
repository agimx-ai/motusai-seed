import {
  Blocks,
  BookOpen,
  LayoutGrid,
  MessagesSquare,
  Mic,
  Sparkles,
  SquareMousePointer,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cx } from '../lib/display';

export type SidebarPrimaryNavIconKind =
  | 'home'
  | 'meeting'
  | 'workmate'
  | 'browser-work'
  | 'plugins'
  | 'experience-tips';

/**
 * Fires a restrained one-shot micro-bounce ONLY on false -> true active transitions
 * (never on initial mount, never on hover, and cleanly disabled under reduced-motion).
 */
export function SidebarIconPop({
  active,
  className,
  children,
}: {
  active: boolean;
  className?: string;
  children: ReactNode;
}) {
  const prevActiveRef = useRef(active);
  const [popping, setPopping] = useState(false);

  useEffect(() => {
    const wasActive = prevActiveRef.current;
    prevActiveRef.current = active;
    if (!wasActive && active) {
      setPopping(true);
      const timer = window.setTimeout(() => setPopping(false), 260);
      return () => window.clearTimeout(timer);
    }
    if (!active) {
      setPopping(false);
    }
    return undefined;
  }, [active]);

  return (
    <span
      data-icon-pop={popping ? 'true' : 'false'}
      onAnimationEnd={() => setPopping(false)}
      className={cx(
        'inline-flex shrink-0 items-center justify-center',
        popping && 'seed-sidebar-icon-pop',
        className,
      )}
    >
      {children}
    </span>
  );
}

/**
 * Pixel-aligned Outline <-> Solid SVG morph container.
 * Both layers stay mounted so outline Lucide class selectors remain intact
 * and the crossfade fills the wireframe from within without any blank gap.
 */
function SidebarMorphIcon({
  active,
  size,
  outline,
  solid,
}: {
  active: boolean;
  size: number;
  outline: ReactNode;
  solid: ReactNode;
}) {
  return (
    <SidebarIconPop active={active}>
      <span
        data-icon-state={active ? 'solid' : 'outline'}
        className="relative inline-flex shrink-0 items-center justify-center"
        style={{ width: size, height: size }}
      >
        <span
          aria-hidden="true"
          className={cx(
            'seed-sidebar-icon-layer',
            active ? 'scale-[0.96] opacity-0' : 'scale-100 opacity-100',
          )}
        >
          {outline}
        </span>
        <span
          aria-hidden="true"
          className={cx(
            'seed-sidebar-icon-layer',
            active ? 'scale-100 opacity-100' : 'scale-[0.92] opacity-0',
          )}
        >
          {solid}
        </span>
      </span>
    </SidebarIconPop>
  );
}

function SolidSparklesIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L14.063 8.5A2 2 0 0 0 15.5 9.937l6.135 1.581a.5.5 0 0 1 0 .964L15.5 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinejoin="round"
      />
      <path
        d="M20 3v4M22 5h-4M4 17v2M5 18H3"
        stroke="currentColor"
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SolidMicIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinejoin="round"
      />
      <path
        d="M19 10v2a7 7 0 0 1-14 0v-2M12 19v3"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SolidMessagesSquareIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="0.9"
        strokeLinejoin="round"
      />
      <path
        d="M16.2 9H20a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-3h2.2a4 4 0 0 0 4-4Z"
        fill="currentColor"
        opacity="0.74"
      />
    </svg>
  );
}

function SolidSquareMousePointerIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M5 2.4H19A2.6 2.6 0 0 1 21.6 5V11.4A1 1 0 0 1 20.24 12.33L13.1 9.56A2.7 2.7 0 0 0 9.56 13.1L12.33 20.24A1 1 0 0 1 11.4 21.6H5A2.6 2.6 0 0 1 2.4 19V5A2.6 2.6 0 0 1 5 2.4Z"
        fill="currentColor"
      />
      <path
        d="M12.034 12.681a.498.498 0 0 1 .647-.647l9 3.5a.5.5 0 0 1-.033.943l-3.444 1.068a1 1 0 0 0-.66.66l-1.067 3.443a.5.5 0 0 1-.943.033z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="0.85"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SolidBlocksIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="13.8" y="2.2" width="8" height="8" rx="1.7" fill="currentColor" />
      <rect x="2.2" y="6.2" width="7" height="7" rx="1.5" fill="currentColor" />
      <rect x="2.2" y="14.7" width="7" height="7.1" rx="1.5" fill="currentColor" />
      <rect x="10.7" y="14.7" width="7.1" height="7.1" rx="1.5" fill="currentColor" />
    </svg>
  );
}

function SolidBookOpenIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M2.2 4.2A1.5 1.5 0 0 1 3.7 2.7H7.8a4.2 4.2 0 0 1 3.3 1.65V20.5a3.7 3.7 0 0 0-2.75-1.2H3.7a1.5 1.5 0 0 1-1.5-1.5Z"
        fill="currentColor"
      />
      <path
        d="M21.8 4.2A1.5 1.5 0 0 0 20.3 2.7H16.2a4.2 4.2 0 0 0-3.3 1.65V20.5a3.7 3.7 0 0 1 2.75-1.2h4.65a1.5 1.5 0 0 0 1.5-1.5Z"
        fill="currentColor"
      />
    </svg>
  );
}

function SolidLayoutGridIcon({ size }: { size: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="2.5" y="2.5" width="8.2" height="8.2" rx="2" fill="currentColor" />
      <rect x="13.3" y="2.5" width="8.2" height="8.2" rx="2" fill="currentColor" />
      <rect x="13.3" y="13.3" width="8.2" height="8.2" rx="2" fill="currentColor" />
      <rect x="2.5" y="13.3" width="8.2" height="8.2" rx="2" fill="currentColor" />
    </svg>
  );
}

export function SidebarPrimaryNavIcon({
  kind,
  active,
  size = 16,
}: {
  kind: SidebarPrimaryNavIconKind;
  active: boolean;
  size?: number;
}) {
  switch (kind) {
    case 'home':
      return (
        <SidebarMorphIcon
          active={active}
          size={size}
          outline={<Sparkles size={size} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />}
          solid={<SolidSparklesIcon size={size} />}
        />
      );
    case 'meeting':
      return (
        <SidebarMorphIcon
          active={active}
          size={size}
          outline={<Mic size={size} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />}
          solid={<SolidMicIcon size={size} />}
        />
      );
    case 'workmate':
      return (
        <SidebarMorphIcon
          active={active}
          size={size}
          outline={<MessagesSquare size={size} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />}
          solid={<SolidMessagesSquareIcon size={size} />}
        />
      );
    case 'browser-work':
      return (
        <SidebarMorphIcon
          active={active}
          size={size}
          outline={<SquareMousePointer size={size} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />}
          solid={<SolidSquareMousePointerIcon size={size} />}
        />
      );
    case 'plugins':
      return (
        <SidebarMorphIcon
          active={active}
          size={size}
          outline={<Blocks size={size} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />}
          solid={<SolidBlocksIcon size={size} />}
        />
      );
    case 'experience-tips':
      return (
        <SidebarMorphIcon
          active={active}
          size={size}
          outline={<BookOpen size={size} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />}
          solid={<SolidBookOpenIcon size={size} />}
        />
      );
  }
}

export function SidebarWorkbenchDefaultIcon({
  active,
  size = 15,
}: {
  active: boolean;
  size?: number;
}) {
  return (
    <SidebarMorphIcon
      active={active}
      size={size}
      outline={<LayoutGrid size={size} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />}
      solid={<SolidLayoutGridIcon size={size} />}
    />
  );
}
