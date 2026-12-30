import {
  GlassButton,
  GlassSegment,
  GlassSegmented,
  GlassSurface,
  type GlassAttributes,
  type GlassButtonProps,
  type GlassItemProps,
  type GlassSelectorProps,
} from 'glassy-liquid/react';
import { AnimatePresence, motion } from 'motion/react';
import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEventHandler,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cn, useReducedMotion } from '@motus-ai/seed-sdk/react';

export const CARET_WIDTH = 38;
export const CARET_HEIGHT = 11;
export const DEFAULT_POPOVER_RADIUS = 22;

/**
 * Clamps a top caret center X coordinate strictly onto the top flat edge of the rounded rectangle
 * so the caret curve never collides with the top-left or top-right corner arcs.
 */
export function clampPopoverCaretX(
  desiredX: number,
  width: number,
  radius: number,
  caretWidth: number = CARET_WIDTH,
  edgeClearance: number = 6,
): number {
  const half = caretWidth / 2;
  const clearance = Math.max(0, edgeClearance);
  const minX = radius + half + clearance;
  const maxX = Math.max(minX, width - radius - half - clearance);
  return Math.max(minX, Math.min(maxX, Math.round(desiredX)));
}

/**
 * Generates a single closed continuous SVG path combining a rounded rectangle and (when `caretX`
 * is provided) a C1-smooth organic top caret dome with zero seam at the base.
 */
export function buildGlassPopoverPath(
  width: number,
  bodyHeight: number,
  radius: number,
  caretX: number | null,
  caretWidth: number = CARET_WIDTH,
  caretHeight: number = CARET_HEIGHT,
  caretEdgeClearance: number = 6,
): string {
  const w = Math.max(40, width);
  const bh = Math.max(40, bodyHeight);
  const r = Math.max(4, Math.min(radius, w / 2 - 1, bh / 2 - 1));

  if (caretX === null) {
    return [
      `M ${r} 0`,
      `L ${w - r} 0`,
      `A ${r} ${r} 0 0 1 ${w} ${r}`,
      `L ${w} ${bh - r}`,
      `A ${r} ${r} 0 0 1 ${w - r} ${bh}`,
      `L ${r} ${bh}`,
      `A ${r} ${r} 0 0 1 0 ${bh - r}`,
      `L 0 ${r}`,
      `A ${r} ${r} 0 0 1 ${r} 0`,
      'Z',
    ].join(' ');
  }

  const ch = caretHeight;
  const totalH = bh + ch;
  const half = caretWidth / 2;
  const cx = clampPopoverCaretX(caretX, w, r, caretWidth, caretEdgeClearance);
  const leftStart = cx - half;
  const rightEnd = cx + half;

  return [
    `M ${r} ${ch}`,
    `L ${leftStart} ${ch}`,
    `C ${(cx - half * 0.54).toFixed(2)} ${ch}, ${(cx - half * 0.26).toFixed(2)} 0, ${cx} 0`,
    `C ${(cx + half * 0.26).toFixed(2)} 0, ${(cx + half * 0.54).toFixed(2)} ${ch}, ${rightEnd} ${ch}`,
    `L ${w - r} ${ch}`,
    `A ${r} ${r} 0 0 1 ${w} ${ch + r}`,
    `L ${w} ${totalH - r}`,
    `A ${r} ${r} 0 0 1 ${w - r} ${totalH}`,
    `L ${r} ${totalH}`,
    `A ${r} ${r} 0 0 1 0 ${totalH - r}`,
    `L 0 ${ch + r}`,
    `A ${r} ${r} 0 0 1 ${r} ${ch}`,
    'Z',
  ].join(' ');
}

export type LiquidGlassAnchor = {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  element?: HTMLElement | null;
};

export type LiquidGlassVariant = 'panel' | 'card' | 'pill' | 'subtle';

type GlassPreset = Pick<GlassAttributes, 'material' | 'radius' | 'shadow'>;

const GLASS_PRESETS: Record<LiquidGlassVariant, GlassPreset> = {
  panel: {
    material: 'regular',
    radius: 26,
  },
  card: {
    material: 'regular',
    radius: 20,
  },
  pill: {
    material: 'regular',
    radius: 'capsule',
  },
  subtle: {
    material: 'regular',
    radius: 16,
    shadow: false,
  },
};

const LIGHT_GLASS_SHADOW =
  '0 0 0 0.5px rgba(15, 23, 42, 0.11), 0 18px 40px -8px rgba(15, 23, 42, 0.14), 0 4px 12px -2px rgba(15, 23, 42, 0.06)';
const DARK_GLASS_SHADOW =
  '0 0 0 0.5px rgba(255, 255, 255, 0.18), 0 22px 48px -8px rgba(0, 0, 0, 0.52), 0 4px 14px -2px rgba(0, 0, 0, 0.30)';
const LIGHT_GLASS_LAUNCHER_SHADOW =
  '0 0 0 0.5px rgba(15, 23, 42, 0.10), 0 10px 24px -6px rgba(15, 23, 42, 0.14), 0 2px 6px -1px rgba(15, 23, 42, 0.06)';
const DARK_GLASS_LAUNCHER_SHADOW =
  '0 0 0 0.5px rgba(255, 255, 255, 0.16), 0 12px 28px -6px rgba(0, 0, 0, 0.46), 0 2px 8px -1px rgba(0, 0, 0, 0.28)';
const LIGHT_GLASS_PILL_SHADOW =
  '0 0 0 0.5px rgba(15, 23, 42, 0.09), 0 4px 12px -4px rgba(15, 23, 42, 0.08), 0 1px 3px rgba(15, 23, 42, 0.05)';
const DARK_GLASS_PILL_SHADOW =
  '0 0 0 0.5px rgba(255, 255, 255, 0.16), 0 6px 16px -4px rgba(0, 0, 0, 0.36), 0 1px 4px rgba(0, 0, 0, 0.22)';

export type LiquidGlassFloatingVariant = 'panel' | 'launcher' | 'pill';

/**
 * Returns optical Liquid Glass backdrop, gradient tint, specular inner rim, and contour shadow
 * styles tuned for persistent readable floating utility surfaces (`panel`), compact morphing
 * triggers (`launcher`), and translucent floating control capsules (`pill`).
 */
export function getLiquidGlassFloatingStyle(
  appearance: 'light' | 'dark',
  variant: LiquidGlassFloatingVariant = 'panel',
  options?: { accentRing?: boolean },
): CSSProperties {
  const isDark = appearance === 'dark';
  const isPill = variant === 'pill';
  const backdropFilter = isDark ? 'blur(24px) saturate(1.75)' : 'blur(24px) saturate(1.85)';
  const background = isPill
    ? isDark
      ? 'linear-gradient(180deg, rgba(36, 38, 44, 0.78) 0%, rgba(26, 28, 34, 0.68) 55%, rgba(32, 34, 40, 0.74) 100%)'
      : 'linear-gradient(180deg, rgba(255, 255, 255, 0.74) 0%, rgba(250, 252, 255, 0.62) 52%, rgba(255, 255, 255, 0.70) 100%)'
    : isDark
      ? 'linear-gradient(180deg, rgba(36, 38, 44, 0.86) 0%, rgba(26, 28, 34, 0.78) 55%, rgba(32, 34, 40, 0.84) 100%)'
      : 'linear-gradient(180deg, rgba(255, 255, 255, 0.86) 0%, rgba(250, 252, 255, 0.78) 52%, rgba(255, 255, 255, 0.84) 100%)';
  const innerRim = isPill
    ? isDark
      ? 'inset 0 1px 0 rgba(255, 255, 255, 0.22), inset 0 -1px 0 rgba(255, 255, 255, 0.06), inset 0 0 0 1px rgba(255, 255, 255, 0.10)'
      : 'inset 0 1px 0 rgba(255, 255, 255, 0.96), inset 0 -1px 0 rgba(255, 255, 255, 0.45), inset 0 0 0 1px rgba(255, 255, 255, 0.56)'
    : isDark
      ? 'inset 0 1px 0 rgba(255, 255, 255, 0.16), inset 0 0 0 1px rgba(255, 255, 255, 0.07)'
      : 'inset 0 1px 0 rgba(255, 255, 255, 0.94), inset 0 0 0 1px rgba(255, 255, 255, 0.52)';
  const exteriorShadow = isPill
    ? isDark
      ? DARK_GLASS_PILL_SHADOW
      : LIGHT_GLASS_PILL_SHADOW
    : variant === 'launcher'
      ? isDark
        ? DARK_GLASS_LAUNCHER_SHADOW
        : LIGHT_GLASS_LAUNCHER_SHADOW
      : isDark
        ? DARK_GLASS_SHADOW
        : LIGHT_GLASS_SHADOW;
  const accentShadow = options?.accentRing
    ? isDark
      ? ', 0 0 0 1.5px rgba(10, 132, 255, 0.65)'
      : ', 0 0 0 1.5px rgba(0, 122, 255, 0.55)'
    : '';

  return {
    background,
    backdropFilter,
    WebkitBackdropFilter: backdropFilter,
    boxShadow: `${innerRim}, ${exteriorShadow}${accentShadow}`,
  };
}

function readIsDarkDocument(): boolean {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement;
  return root.classList.contains('dark') || root.getAttribute('data-theme') === 'dark';
}

export function useResolvedGlassAppearance(explicit?: GlassAttributes['appearance']): 'light' | 'dark' {
  const [docDark, setDocDark] = useState<boolean>(readIsDarkDocument);

  useEffect(() => {
    if (
      explicit === 'light' ||
      explicit === 'dark' ||
      typeof document === 'undefined' ||
      typeof MutationObserver === 'undefined'
    ) {
      return;
    }
    const sync = () => setDocDark(readIsDarkDocument());
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'data-theme'],
    });
    return () => observer.disconnect();
  }, [explicit]);

  if (explicit === 'light' || explicit === 'dark') return explicit;
  return docDark ? 'dark' : 'light';
}

export type LiquidGlassSurfaceProps = {
  variant?: LiquidGlassVariant;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
} & Pick<
  GlassAttributes,
  | 'material'
  | 'appearance'
  | 'radius'
  | 'refraction'
  | 'bezel'
  | 'blur'
  | 'dispersion'
  | 'tint'
  | 'specular'
  | 'lightAngle'
  | 'shadow'
  | 'profile'
  | 'engine'
  | 'interactive'
>;

/**
 * Cross-platform Liquid Glass surface powered by `glassy-liquid` using its calibrated optical
 * defaults and continuous contour shadow across macOS, Windows, and Linux Chromium.
 */
export function LiquidGlassSurface({
  variant = 'panel',
  material,
  appearance,
  radius,
  refraction,
  bezel,
  blur,
  dispersion,
  tint,
  specular,
  lightAngle,
  shadow,
  profile = 'squircle',
  engine = 'auto',
  interactive = false,
  className,
  style,
  children,
}: LiquidGlassSurfaceProps) {
  const reducedMotion = useReducedMotion();
  const preset = GLASS_PRESETS[variant];
  const resolvedAppearance = useResolvedGlassAppearance(appearance);

  const defaultContourShadow =
    resolvedAppearance === 'dark' ? DARK_GLASS_SHADOW : LIGHT_GLASS_SHADOW;
  const resolvedShadow =
    shadow === false || typeof shadow === 'string'
      ? shadow
      : preset.shadow === false
        ? false
        : defaultContourShadow;

  return (
    <GlassSurface
      material={material ?? preset.material}
      appearance={resolvedAppearance}
      radius={radius ?? preset.radius}
      {...(refraction !== undefined ? { refraction } : {})}
      {...(bezel !== undefined ? { bezel } : {})}
      {...(blur !== undefined ? { blur } : {})}
      {...(dispersion !== undefined ? { dispersion } : {})}
      {...(tint !== undefined ? { tint } : {})}
      {...(specular !== undefined ? { specular } : {})}
      {...(lightAngle !== undefined ? { lightAngle } : {})}
      shadow={resolvedShadow}
      profile={profile}
      engine={engine}
      interactive={reducedMotion ? false : interactive}
      className={cn('text-foreground', className)}
      style={
        {
          '--glass-foreground':
            resolvedAppearance === 'dark' ? 'rgba(244, 244, 246, 0.96)' : 'rgba(24, 24, 27, 0.92)',
          '--glass-text-shadow': 'none',
          '--glass-font': 'var(--app-font-sans)',
          ...style,
        } as CSSProperties
      }
    >
      {children}
    </GlassSurface>
  );
}

export type LiquidGlassPopoverProps = {
  open: boolean;
  anchor?: LiquidGlassAnchor | null;
  align?: 'right' | 'anchor' | 'center';
  showCaret?: boolean;
  caretWidth?: number;
  caretHeight?: number;
  caretEdgeClearance?: number;
  viewportEdgeInset?: number;
  width?: number;
  radius?: number;
  closeOnEscape?: boolean;
  closeOnResize?: boolean;
  title?: ReactNode;
  headerLeft?: ReactNode;
  headerRight?: ReactNode;
  ariaLabel?: string;
  onClose: () => void;
  onExitComplete?: () => void;
  className?: string;
  bodyClassName?: string;
  children: ReactNode;
};

/**
 * Floating Liquid Glass popover rendered from a single continuous SVG bubble path (rounded
 * rectangle + organic C1 top caret) with cross-platform Chromium SVG refraction, specular bezel,
 * and unbroken outer contour across all 4 corners and the caret.
 */
export function LiquidGlassPopover({
  open,
  anchor,
  align = 'right',
  showCaret = true,
  caretWidth = CARET_WIDTH,
  caretHeight = CARET_HEIGHT,
  caretEdgeClearance = 6,
  viewportEdgeInset = 16,
  width = 360,
  radius = DEFAULT_POPOVER_RADIUS,
  closeOnEscape = true,
  closeOnResize = true,
  title,
  headerLeft,
  headerRight,
  ariaLabel,
  onClose,
  onExitComplete,
  className,
  bodyClassName,
  children,
}: LiquidGlassPopoverProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const clipId = `lg-clip-${uid}`;
  const shadowId = `lg-shadow-${uid}`;
  const bezelGradId = `lg-bezel-${uid}`;
  const rimGradId = `lg-rim-${uid}`;

  const reducedMotion = useReducedMotion();
  const resolvedAppearance = useResolvedGlassAppearance();
  const contentRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const lastAnchorRef = useRef<LiquidGlassAnchor | null>(null);
  if (open && anchor) {
    lastAnchorRef.current = anchor;
  }
  const effectiveAnchor = open ? anchor : (anchor ?? lastAnchorRef.current);

  const [bodyHeight, setBodyHeight] = useState<number>(200);
  const [, setLayoutTick] = useState<number>(0);
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1200;

  const rawAnchorKey = effectiveAnchor
    ? `${effectiveAnchor.left}:${effectiveAnchor.right}:${effectiveAnchor.top}:${effectiveAnchor.bottom}`
    : '';
  const captureToken = open ? rawAnchorKey : '';
  const anchorSnapshotRef = useRef<{ token: string; viewportWidth: number }>({
    token: captureToken,
    viewportWidth,
  });
  if (anchorSnapshotRef.current.token !== captureToken) {
    anchorSnapshotRef.current = { token: captureToken, viewportWidth };
  }

  let resolvedAnchor: LiquidGlassAnchor | null = effectiveAnchor ?? null;
  if (effectiveAnchor) {
    const liveEl = effectiveAnchor.element;
    let usedLiveRect = false;
    if (liveEl && liveEl.isConnected) {
      const liveRect = liveEl.getBoundingClientRect();
      if (liveRect.width > 0 || liveRect.height > 0) {
        resolvedAnchor = {
          top: liveRect.top,
          left: liveRect.left,
          right: liveRect.right,
          bottom: liveRect.bottom,
          width: liveRect.width,
          height: liveRect.height,
          element: liveEl,
        };
        usedLiveRect = true;
      }
    }
    if (!usedLiveRect && align === 'right') {
      const deltaX = viewportWidth - anchorSnapshotRef.current.viewportWidth;
      if (deltaX !== 0) {
        resolvedAnchor = {
          ...effectiveAnchor,
          left: effectiveAnchor.left + deltaX,
          right: effectiveAnchor.right + deltaX,
        };
      }
    }
  }

  const targetWidth = Math.min(width, Math.max(280, viewportWidth - 24));
  const anchorKey = resolvedAnchor
    ? `${resolvedAnchor.left}:${resolvedAnchor.right}:${resolvedAnchor.top}:${resolvedAnchor.bottom}`
    : '';

  const [animatedWidth, setAnimatedWidth] = useState<number>(targetWidth);
  const currentWidthRef = useRef<number>(targetWidth);
  const prevGeomRef = useRef<{
    open: boolean;
    align: LiquidGlassPopoverProps['align'];
    viewportWidth: number;
    anchorKey: string;
  }>({
    open: false,
    align,
    viewportWidth,
    anchorKey,
  });

  const shouldSnapWidth =
    !open ||
    !prevGeomRef.current.open ||
    reducedMotion ||
    prevGeomRef.current.align !== align ||
    prevGeomRef.current.viewportWidth !== viewportWidth ||
    prevGeomRef.current.anchorKey !== anchorKey ||
    typeof requestAnimationFrame === 'undefined';

  const activeWidth = shouldSnapWidth ? targetWidth : animatedWidth;

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const openedW = window.innerWidth;
    const openedH = window.innerHeight;
    const syncLayout = () => setLayoutTick((tick) => tick + 1);
    const handleResize = () => {
      syncLayout();
      if (closeOnResize && (window.innerWidth !== openedW || window.innerHeight !== openedH)) {
        onClose();
      }
    };
    const handleVisibilityChange = () => {
      if (document.hidden) {
        onClose();
      }
    };
    window.addEventListener('resize', handleResize);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const parentEl = effectiveAnchor?.element?.parentElement;
    const headerEl = effectiveAnchor?.element?.closest('header');
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined' && (parentEl || headerEl)) {
      observer = new ResizeObserver(syncLayout);
      if (parentEl) observer.observe(parentEl);
      if (headerEl && headerEl !== parentEl) observer.observe(headerEl);
    }
    return () => {
      window.removeEventListener('resize', handleResize);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      observer?.disconnect();
    };
  }, [closeOnResize, effectiveAnchor?.element, onClose, open]);

const OPEN_NESTED_MENU_SELECTOR =
  '[data-slot="select-content"][data-state="open"], [data-slot="dropdown-menu-content"][data-state="open"], [data-slot="popover-content"][data-state="open"], [data-slot="dialog-content"][data-state="open"], [data-slot="alert-dialog-content"][data-state="open"], .seed-image-preview, .seed-preview-backdrop';
const NESTED_FLOATING_TARGET_SELECTOR =
  '[data-radix-popper-content-wrapper], [role="listbox"], [role="menu"], [role="alertdialog"], [data-slot="select-content"], [data-slot="dropdown-menu-content"], [data-slot="popover-content"], [data-slot="dialog-content"], [data-slot="alert-dialog-content"], .seed-dialog-overlay, .seed-dialog-content, [data-sonner-toaster], .seed-image-preview, .seed-preview-backdrop';

  useEffect(() => {
    if (!open || !closeOnEscape || typeof window === 'undefined') return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (
        (event.target instanceof Element &&
          event.target.closest(NESTED_FLOATING_TARGET_SELECTOR)) ||
        document.querySelector(OPEN_NESTED_MENU_SELECTOR)
      ) {
        return;
      }
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [closeOnEscape, onClose, open]);

  useEffect(() => {
    if (!open || typeof window === 'undefined') return;
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && dialogRef.current?.contains(target)) return;
      if (target instanceof Node && effectiveAnchor?.element?.contains(target)) return;
      if (target instanceof Element && target.closest(NESTED_FLOATING_TARGET_SELECTOR)) {
        return;
      }
      // When a nested Radix Select or DropdownMenu is open inside this popover, Radix sets
      // `pointer-events: none` on `document.body`, causing clicks inside the popover to land on
      // `<html>` instead of the popover node. Let the nested menu dismiss without closing us.
      if (document.querySelector(OPEN_NESTED_MENU_SELECTOR)) {
        return;
      }
      const rect = dialogRef.current?.getBoundingClientRect();
      if (
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        event.clientX >= rect.left &&
        event.clientX <= rect.right &&
        event.clientY >= rect.top &&
        event.clientY <= rect.bottom
      ) {
        return;
      }
      onClose();
    };
    const handleWindowBlur = () => {
      if (document.activeElement?.tagName === 'IFRAME') {
        onClose();
      }
    };
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('blur', handleWindowBlur);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('blur', handleWindowBlur);
    };
  }, [effectiveAnchor?.element, onClose, open]);

  useLayoutEffect(() => {
    currentWidthRef.current = activeWidth;
  }, [activeWidth]);

  useLayoutEffect(() => {
    prevGeomRef.current = { open, align, viewportWidth, anchorKey };
  }, [open, align, viewportWidth, anchorKey]);

  useLayoutEffect(() => {
    if (shouldSnapWidth) {
      currentWidthRef.current = targetWidth;
      setAnimatedWidth((prev) => (prev === targetWidth ? prev : targetWidth));
      return;
    }

    const from = currentWidthRef.current;
    const delta = targetWidth - from;
    if (Math.abs(delta) < 0.5) {
      currentWidthRef.current = targetWidth;
      setAnimatedWidth((prev) => (prev === targetWidth ? prev : targetWidth));
      return;
    }

    const durationMs = 180;
    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    let rafId = 0;
    let cancelled = false;

    const tick = (now: number) => {
      if (cancelled) return;
      const elapsed = Math.max(0, now - startTime);
      const t = Math.min(1, elapsed / durationMs);
      const eased = 1 - Math.pow(1 - t, 3);
      const nextWidth = t >= 1 ? targetWidth : Math.round(from + delta * eased);
      currentWidthRef.current = nextWidth;
      setAnimatedWidth((prev) => (prev === nextWidth ? prev : nextWidth));
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      cancelled = true;
      if (typeof cancelAnimationFrame !== 'undefined' && rafId) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [shouldSnapWidth, targetWidth]);

  useLayoutEffect(() => {
    if (!open) return;
    const node = contentRef.current;
    if (!node) return;
    const measure = () => {
      const next = Math.max(48, Math.round(node.offsetHeight || node.getBoundingClientRect().height || 200));
      setBodyHeight((prev) => (prev === next ? prev : next));
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const node = contentRef.current;
    if (!node) return;
    const next = Math.max(48, Math.round(node.offsetHeight || node.getBoundingClientRect().height || 200));
    setBodyHeight((prev) => (prev === next ? prev : next));
  }, [open, activeWidth]);

  const effectiveCaretWidth = Math.max(8, caretWidth);
  const effectiveCaretHeight = Math.max(4, caretHeight);
  const caretH = showCaret ? effectiveCaretHeight : 0;
  const effectiveEdgeInset = Math.max(4, viewportEdgeInset);
  const minViewportClamp = Math.min(12, effectiveEdgeInset);
  const topPx = resolvedAnchor
    ? Math.round(resolvedAnchor.bottom + (showCaret ? 2 : 8))
    : showCaret
      ? 44
      : 52;
  const desiredLeft =
    align === 'center' && resolvedAnchor
      ? Math.round(resolvedAnchor.left + resolvedAnchor.width / 2 - activeWidth / 2)
      : align === 'anchor' && resolvedAnchor
        ? Math.round(resolvedAnchor.right - activeWidth)
        : viewportWidth - activeWidth - effectiveEdgeInset;
  const leftPx = Math.max(minViewportClamp, Math.min(viewportWidth - activeWidth - minViewportClamp, desiredLeft));
  const rawCaretX = resolvedAnchor
    ? Math.round(resolvedAnchor.left + resolvedAnchor.width / 2 - leftPx)
    : activeWidth - 48;
  const caretX = showCaret
    ? clampPopoverCaretX(rawCaretX, activeWidth, radius, effectiveCaretWidth, caretEdgeClearance)
    : null;
  const totalHeight = bodyHeight + caretH;
  const transformOriginX = caretX ?? Math.max(24, activeWidth - 36);

  const path = useMemo(
    () =>
      buildGlassPopoverPath(
        activeWidth,
        bodyHeight,
        radius,
        caretX,
        effectiveCaretWidth,
        effectiveCaretHeight,
        caretEdgeClearance,
      ),
    [activeWidth, bodyHeight, radius, caretX, effectiveCaretWidth, effectiveCaretHeight, caretEdgeClearance],
  );

  const hasHeader = title !== undefined || headerLeft !== undefined || headerRight !== undefined;
  const label = ariaLabel ?? (typeof title === 'string' ? title : 'Popover');
  const cssClipPath = `path("${path}")`;
  const backdropFilterValue =
    resolvedAppearance === 'dark' ? 'blur(24px) saturate(1.75)' : 'blur(24px) saturate(1.85)';

  // Keep Layer 1 (backdrop-filter) & Layer 3 (outer shell) strictly at opacity 1 so Chromium Viz
  // never disables backdrop-filter over the workbench OOPIF during expand/collapse transitions.
  const contentFade = reducedMotion
    ? {
        initial: false as const,
        animate: { opacity: 1 },
        exit: { opacity: 0, transition: { duration: 0 } },
        transition: { duration: 0 },
      }
    : {
        initial: { opacity: 0 },
        animate: { opacity: 1, transition: { duration: 0.11, ease: 'easeOut' as const } },
        exit: { opacity: 0, transition: { duration: 0.1, ease: [0.4, 0, 1, 1] as const } },
      };

  const popoverContent = (
    <AnimatePresence onExitComplete={onExitComplete}>
        {open && (
          <motion.div
            ref={dialogRef}
            key="liquid-glass-popover"
            role="dialog"
            aria-label={label}
            initial={reducedMotion ? false : { scale: 0.28, y: -2 }}
            animate={{ scale: 1, y: 0 }}
            exit={
              reducedMotion
                ? { transition: { duration: 0 } }
                : { scale: 0.1, y: -2, transition: { duration: 0.16, ease: [0.4, 0, 0.2, 1] } }
            }
            transition={
              reducedMotion
                ? { duration: 0 }
                : { type: 'spring', stiffness: 480, damping: 32, mass: 0.78 }
            }
            style={{
              top: topPx,
              left: leftPx,
              width: activeWidth,
              transformOrigin: `${transformOriginX}px 0px`,
            }}
            className="fixed z-50 [-webkit-app-region:no-drag]"
          >
            {/* Shared SVG defs: single-path exterior drop shadow filter */}
            <svg width="0" height="0" aria-hidden="true" focusable="false" className="pointer-events-none absolute">
              <defs>
                <filter
                  id={shadowId}
                  x="-30%"
                  y="-30%"
                  width="160%"
                  height="160%"
                  colorInterpolationFilters="sRGB"
                >
                  <feDropShadow
                    dx="0"
                    dy="14"
                    stdDeviation="16"
                    floodColor="#0f172a"
                    floodOpacity={resolvedAppearance === 'dark' ? '0.46' : '0.13'}
                    result="s1"
                  />
                  <feDropShadow
                    dx="0"
                    dy="3"
                    stdDeviation="4"
                    floodColor="#0f172a"
                    floodOpacity={resolvedAppearance === 'dark' ? '0.28' : '0.07'}
                    result="s2"
                  />
                  <feMerge result="shadows">
                    <feMergeNode in="s1" />
                    <feMergeNode in="s2" />
                  </feMerge>
                  <feComposite in="shadows" in2="SourceAlpha" operator="out" />
                </filter>
              </defs>
            </svg>

            {/* Layer 0: Exterior drop shadow conforming seamlessly around caret + all 4 corners */}
            <motion.svg
              aria-hidden="true"
              width={activeWidth}
              height={totalHeight}
              viewBox={`0 0 ${activeWidth} ${totalHeight}`}
              className="pointer-events-none absolute inset-0 overflow-visible"
              style={{ zIndex: 0 }}
              {...contentFade}
            >
              <path d={path} fill="#000" filter={`url(#${shadowId})`} />
            </motion.svg>

            {/* Layer 1: Unified GPU frosted glass backdrop clipped via pure CSS path() (always opacity 1) */}
            <div
              aria-hidden="true"
              data-slot="liquid-glass-backdrop"
              className="pointer-events-none absolute top-0 left-0"
              style={{
                zIndex: 1,
                width: activeWidth,
                height: totalHeight,
                clipPath: cssClipPath,
                WebkitClipPath: cssClipPath,
                backdropFilter: backdropFilterValue,
                WebkitBackdropFilter: backdropFilterValue,
                background:
                  resolvedAppearance === 'dark'
                    ? 'linear-gradient(180deg, rgba(36, 38, 44, 0.78) 0%, rgba(26, 28, 34, 0.68) 55%, rgba(32, 34, 40, 0.74) 100%)'
                    : 'linear-gradient(180deg, rgba(255, 255, 255, 0.74) 0%, rgba(250, 252, 255, 0.62) 52%, rgba(255, 255, 255, 0.70) 100%)',
              }}
            />

            {/* Layer 2: Non-collapsing caret spacer + foreground content directly seated on glass */}
            <motion.div
              className={cn('relative text-foreground', className)}
              style={{ zIndex: 2, paddingTop: caretH }}
              {...contentFade}
            >
              <div ref={contentRef} className="overflow-hidden" style={{ borderRadius: radius }}>
                {hasHeader && (
                  <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] px-4 py-2.5 dark:border-white/[0.08]">
                    <div className="flex min-w-0 items-center gap-2">
                      {headerLeft}
                      {title !== undefined && (
                        <span className="truncate text-[13px] font-semibold text-foreground">
                          {title}
                        </span>
                      )}
                    </div>
                    {headerRight && <div className="flex shrink-0 items-center gap-0.5">{headerRight}</div>}
                  </div>
                )}
                <div className={cn('p-3.5', bodyClassName)}>{children}</div>
              </div>
            </motion.div>

            {/* Layer 3: Continuous single-path inner bezel glow, specular highlight & unbroken contour */}
            <svg
              aria-hidden="true"
              data-slot="liquid-glass-popover-shell"
              width={activeWidth}
              height={totalHeight}
              viewBox={`0 0 ${activeWidth} ${totalHeight}`}
              className="pointer-events-none absolute inset-0 overflow-visible"
              style={{ zIndex: 3 }}
            >
              <defs>
                <clipPath id={clipId} clipPathUnits="userSpaceOnUse">
                  <path d={path} />
                </clipPath>
                <linearGradient id={bezelGradId} x1="0%" y1="0%" x2="100%" y2="100%">
                  <stop
                    offset="0%"
                    stopColor={resolvedAppearance === 'dark' ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.94)'}
                  />
                  <stop
                    offset="45%"
                    stopColor={resolvedAppearance === 'dark' ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.28)'}
                  />
                  <stop
                    offset="100%"
                    stopColor={resolvedAppearance === 'dark' ? 'rgba(255,255,255,0.16)' : 'rgba(255,255,255,0.78)'}
                  />
                </linearGradient>
                <linearGradient id={rimGradId} x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop
                    offset="0%"
                    stopColor={resolvedAppearance === 'dark' ? 'rgba(255,255,255,0.28)' : 'rgba(255,255,255,0.98)'}
                  />
                  <stop
                    offset="100%"
                    stopColor={resolvedAppearance === 'dark' ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.45)'}
                  />
                </linearGradient>
              </defs>
              <path
                d={path}
                fill="none"
                clipPath={`url(#${clipId})`}
                stroke={`url(#${bezelGradId})`}
                strokeWidth={6}
                opacity={resolvedAppearance === 'dark' ? 0.52 : 0.78}
              />
              <path
                d={path}
                fill="none"
                clipPath={`url(#${clipId})`}
                stroke={`url(#${rimGradId})`}
                strokeWidth={2}
              />
              <path
                d={path}
                fill="none"
                stroke={resolvedAppearance === 'dark' ? 'rgba(255, 255, 255, 0.18)' : 'rgba(15, 23, 42, 0.14)'}
                strokeWidth={1}
              />
            </svg>
          </motion.div>
        )}
      </AnimatePresence>
  );

  return typeof document !== 'undefined' ? createPortal(popoverContent, document.body) : popoverContent;
}

/**
 * Borderless translucent grouping surface designed for nesting inside `LiquidGlassSurface`
 * without heavy opaque cards blocking the glass material.
 */
export function LiquidGlassSection({
  divided = false,
  padded = true,
  className,
  children,
}: {
  divided?: boolean;
  padded?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      data-slot="liquid-glass-section"
      className={cn(
        'rounded-[14px] bg-black/[0.03] dark:bg-white/[0.055]',
        divided && 'divide-y divide-black/[0.06] dark:divide-white/[0.08]',
        padded && 'p-3.5',
        className,
      )}
    >
      {children}
    </div>
  );
}

export type LiquidGlassButtonProps = {
  size?: 'default' | 'sm' | 'xs';
  variant?: GlassButtonProps['variant'];
  shape?: GlassButtonProps['shape'];
  fullWidth?: boolean;
  tint?: string;
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  onClick?: MouseEventHandler<HTMLElement>;
  type?: GlassButtonProps['type'];
  ariaLabel?: string;
  'aria-label'?: string;
  title?: string;
};

/**
 * Client-side Liquid Glass capsule/circle/rounded button backed by `glassy-liquid` and calibrated
 * to the client's 3-tier `36px / 32px / 28px` control scale.
 */
export function LiquidGlassButton({
  size = 'default',
  variant = 'glass',
  shape = 'capsule',
  fullWidth = false,
  tint,
  disabled = false,
  className,
  style,
  children,
  onClick,
  type = 'button',
  ariaLabel,
  'aria-label': ariaLabelAttr,
  title,
}: LiquidGlassButtonProps) {
  const reducedMotion = useReducedMotion();
  const resolvedAppearance = useResolvedGlassAppearance();
  const glassSize: GlassButtonProps['size'] = size === 'xs' || size === 'sm' ? 'small' : 'medium';

  const horizontalPadding =
    shape === 'circle' ? '0px' : size === 'xs' ? '10px' : size === 'sm' ? '12px' : '14px';
  const heightPx = size === 'xs' ? '28px' : size === 'sm' ? '32px' : '36px';
  const fontSizePx = size === 'xs' || size === 'sm' ? '12px' : '13px';

  const metricsStyle: CSSProperties = {
    '--glass-button-height': heightPx,
    '--glass-button-padding': horizontalPadding,
    '--glass-button-font-size': fontSizePx,
  } as CSSProperties;

  return (
    <GlassButton
      variant={variant}
      size={glassSize}
      shape={shape}
      appearance={resolvedAppearance}
      interactive={reducedMotion ? false : true}
      disabled={disabled}
      {...(tint !== undefined ? { tint } : {})}
      {...(variant === 'plain' ? { shadow: false } : {})}
      type={type}
      onClick={onClick}
      aria-label={ariaLabelAttr ?? ariaLabel}
      title={title}
      className={cn(fullWidth && 'w-full', className)}
      style={
        {
          '--glass-accent': 'var(--seed-accent)',
          '--glass-font': 'var(--app-font-sans)',
          ...(fullWidth
            ? { display: 'flex', width: '100%', boxSizing: 'border-box' }
            : {}),
          ...metricsStyle,
          ...style,
        } as CSSProperties
      }
    >
      {children}
    </GlassButton>
  );
}

export type LiquidGlassSegmentedProps = {
  value?: string;
  onValueChange?: (value: string) => void;
  size?: 'default' | 'sm';
  disabled?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  'aria-label'?: string;
};

/**
 * Client-side Liquid Glass segmented control wrapping `glassy-liquid`'s native `GlassSegmented`
 * with draggable magnifying glass lens and automatic theme appearance sync.
 */
export function LiquidGlassSegmented({
  value,
  onValueChange,
  size = 'default',
  className,
  style,
  children,
  'aria-label': ariaLabel,
}: LiquidGlassSegmentedProps) {
  const reducedMotion = useReducedMotion();
  const resolvedAppearance = useResolvedGlassAppearance();

  return (
    <GlassSegmented
      value={value}
      onValueChange={onValueChange}
      appearance={resolvedAppearance}
      interactive={reducedMotion ? false : true}
      aria-label={ariaLabel}
      className={className}
      style={
        {
          '--glass-segmented-height': size === 'sm' ? '30px' : '36px',
          '--glass-font': 'var(--app-font-sans)',
          fontSize: size === 'sm' ? '12px' : '13px',
          ...style,
        } as CSSProperties
      }
    >
      {children}
    </GlassSegmented>
  );
}

export type LiquidGlassSegmentProps = GlassItemProps & {
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
};

/**
 * Single option inside `LiquidGlassSegmented`.
 */
export function LiquidGlassSegment({
  value,
  disabled,
  className,
  style,
  children,
}: LiquidGlassSegmentProps) {
  return (
    <GlassSegment value={value} disabled={disabled} className={className} style={style}>
      {children}
    </GlassSegment>
  );
}

export type { GlassSelectorProps };
