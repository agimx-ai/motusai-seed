import { BrainCircuit, Check, ChevronsUpDown, LoaderCircle, Search } from 'lucide-react';
import {
  AnimatePresence,
  animate,
  motion,
  type AnimationPlaybackControls,
  type Transition,
  type Variants,
} from 'motion/react';
import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../primitives/utils';
import { Tooltip } from '../primitives/tooltip';
import { usePluginStyleScope } from '../style-scope';
import { useReducedMotion } from '../use-reduced-motion';
import { DiscreteSlider } from './DiscreteSlider';
import { ThemedIcon } from './ThemedIcon';

export type PickerModelCapability = {
  id: string;
  label: string;
  icon?: React.ReactNode;
};

export type PickerModel = {
  id: string;
  name: string;
  provider?: string;
  icon?: React.ReactNode;
  iconDataUrl?: string;
  iconDarkDataUrl?: string;
  badge?: React.ReactNode;
  trailingMeta?: React.ReactNode;
  pricingSummary?: React.ReactNode;
  description?: string;
  capabilities?: readonly PickerModelCapability[];
  thinkingLevels?: readonly string[];
  defaultThinkingLevel?: string;
};

/**
 * Resolves the active thinking level for a model, preferring the existing valid level,
 * otherwise 'medium' (balanced default), Cloud default_effort, or the middle non-off level.
 */
export function resolvePreferredThinkingLevel(
  levels: readonly string[] | undefined,
  currentValue?: string,
  defaultEffort?: string | null,
): string {
  if (!levels || levels.length <= 1) return '';
  if (currentValue && levels.includes(currentValue)) return currentValue;
  if (levels.includes('medium')) return 'medium';
  if (defaultEffort && levels.includes(defaultEffort)) return defaultEffort;
  const nonOff = levels.filter((lvl) => lvl && lvl !== 'off' && lvl !== 'none');
  if (nonOff.length > 0) {
    return nonOff[Math.floor((nonOff.length - 1) / 2)];
  }
  return '';
}

export type ModelPickerThinkingLabels = {
  label: string;
  default: string;
  unselected: string;
  unsupported: string;
  levels: Record<string, string>;
};

const DEFAULT_THINKING_LABELS: ModelPickerThinkingLabels = {
  label: '思考等级',
  default: '默认',
  unselected: '未选择思考等级',
  unsupported: '此模型不支持调整思考等级',
  levels: {
    off: '关闭',
    minimal: '极低',
    low: '低',
    medium: '中',
    high: '高',
    xhigh: '极高',
    max: '最高',
  },
};

type Phase = 'closed' | 'open' | 'closing';
type Point = { x: number; y: number };

function crossSign(p1: Point, p2: Point, p3: Point): number {
  return (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
}

/**
 * Geometric Safe Triangle (aim cone) guard between an active row pointer anchor and the
 * near edge of the hover side detail card. Prevents accidental model switches while sweeping diagonally.
 */
export function isPointInSafeTriangle(
  point: Point,
  origin: Point,
  cardRect: { left: number; right: number; top: number; bottom: number; width: number; height: number },
  side: 'left' | 'right',
  verticalPadding = 8,
): boolean {
  if (cardRect.width <= 0 || cardRect.height <= 0) {
    return false;
  }
  if (side === 'right' ? point.x <= origin.x : point.x >= origin.x) {
    return false;
  }
  const nearX = side === 'right' ? cardRect.left : cardRect.right;
  const topCorner: Point = { x: nearX, y: cardRect.top - verticalPadding };
  const bottomCorner: Point = { x: nearX, y: cardRect.bottom + verticalPadding };
  const d1 = crossSign(point, origin, topCorner);
  const d2 = crossSign(point, topCorner, bottomCorner);
  const d3 = crossSign(point, bottomCorner, origin);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

const LIGHT_GLASS_SHADOW =
  '0 0 0 0.5px rgba(15, 23, 42, 0.11), 0 18px 40px -8px rgba(15, 23, 42, 0.14), 0 4px 12px -2px rgba(15, 23, 42, 0.06)';
const DARK_GLASS_SHADOW =
  '0 0 0 0.5px rgba(255, 255, 255, 0.18), 0 22px 48px -8px rgba(0, 0, 0, 0.52), 0 4px 14px -2px rgba(0, 0, 0, 0.30)';

function getGlassPanelStyle(appearance: 'light' | 'dark'): React.CSSProperties {
  const isDark = appearance === 'dark';
  const backdropFilter = isDark ? 'blur(24px) saturate(1.75)' : 'blur(24px) saturate(1.85)';
  const background = isDark
    ? 'linear-gradient(180deg, rgba(36, 38, 44, 0.86) 0%, rgba(26, 28, 34, 0.78) 55%, rgba(32, 34, 40, 0.84) 100%)'
    : 'linear-gradient(180deg, rgba(255, 255, 255, 0.86) 0%, rgba(250, 252, 255, 0.78) 52%, rgba(255, 255, 255, 0.84) 100%)';
  const innerRim = isDark
    ? 'inset 0 1px 0 rgba(255, 255, 255, 0.16), inset 0 0 0 1px rgba(255, 255, 255, 0.07)'
    : 'inset 0 1px 0 rgba(255, 255, 255, 0.94), inset 0 0 0 1px rgba(255, 255, 255, 0.52)';
  const exteriorShadow = isDark ? DARK_GLASS_SHADOW : LIGHT_GLASS_SHADOW;

  return {
    background,
    backdropFilter,
    WebkitBackdropFilter: backdropFilter,
    boxShadow: `${innerRim}, ${exteriorShadow}`,
  };
}

function renderModelIcon(model: PickerModel): React.ReactNode {
  if (model.icon !== undefined) {
    return model.icon;
  }
  if (model.iconDataUrl) {
    return <ThemedIcon iconDataUrl={model.iconDataUrl} iconDarkDataUrl={model.iconDarkDataUrl} />;
  }
  return <BrainCircuit className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} aria-hidden="true" />;
}

const PANEL_WIDTH = 296;
const SIDE_CARD_WIDTH = 264;
const SIDE_CARD_GAP = 4;
const PANEL_RADIUS = 16;
const LIST_MAX_HEIGHT = 320;
const EDGE = 8;
const ROLL_STAGGER = 0.014;

const OPEN: Transition = { type: 'spring', duration: 0.24, bounce: 0.08 };
const CLOSE: Transition = { type: 'spring', duration: 0.2, bounce: 0 };
const SLIDE: Transition = { type: 'spring', duration: 0.2, bounce: 0.06 };
// fast and bounceless so the highlight stays under the pointer instead of trailing it
const TRACK: Transition = { type: 'spring', duration: 0.18, bounce: 0 };
const ROLL: Transition = { type: 'spring', duration: 0.26, bounce: 0.08 };
const INSTANT: Transition = { duration: 0 };

const swapVariants: Variants = {
  enter: { opacity: 0, scale: 0.5, filter: 'blur(4px)' },
  center: { opacity: 1, scale: 1, filter: 'blur(0px)' },
  exit: { opacity: 0, scale: 0.5, filter: 'blur(4px)' },
};

function escapeAttrSelector(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
    return CSS.escape(value);
  }
  return value.replace(/["\\]/g, '\\$&');
}

function RollingText({ text, roll }: { text: string; roll: boolean }) {
  const prevTextRef = useRef(text);
  const [rolling, setRolling] = useState(false);

  useEffect(() => {
    if (text === prevTextRef.current) {
      if (!roll) setRolling(false);
      return undefined;
    }
    prevTextRef.current = text;
    if (!roll) {
      setRolling(false);
      return undefined;
    }
    setRolling(true);
    const timer = setTimeout(() => setRolling(false), 320);
    return () => clearTimeout(timer);
  }, [roll, text]);

  if (!rolling) {
    return <>{text}</>;
  }

  // letters keep their identity by occurrence, so the ones two names share slide into place instead of rolling
  const seen: Record<string, number> = {};
  const letters = [...text].map((char) => {
    seen[char] = (seen[char] ?? 0) + 1;
    return { char, key: `${char}${seen[char]}` };
  });

  return (
    <span aria-hidden="true" className="relative inline-flex whitespace-pre">
      <AnimatePresence mode="popLayout" initial={false}>
        {letters.map(({ char, key }, i) => (
          <motion.span
            key={key}
            layout={roll ? 'position' : false}
            layoutDependency={text}
            initial={roll ? { opacity: 0, y: '0.7em', filter: 'blur(3px)' } : false}
            animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
            exit={{
              opacity: 0,
              y: '-0.7em',
              filter: 'blur(3px)',
              transition: roll ? { duration: 0.12 } : INSTANT,
            }}
            transition={roll ? { ...ROLL, delay: i * ROLL_STAGGER } : INSTANT}
          >
            {char}
          </motion.span>
        ))}
      </AnimatePresence>
    </span>
  );
}

function renderCapabilityTags(capabilities: readonly PickerModelCapability[]) {
  return (
    <div data-slot="model-picker-capabilities" className="flex min-h-5 flex-wrap items-center gap-1.5">
      {capabilities.map((cap) => (
        <span
          key={cap.id}
          data-slot="model-picker-capability-tag"
          className="inline-flex items-center gap-1 rounded-[6px] bg-black/[0.05] px-1.5 py-0.5 text-[11px] font-medium leading-4 text-black/60 dark:bg-white/[0.08] dark:text-white/65"
        >
          {cap.icon && (
            <span className="grid size-3 shrink-0 place-items-center opacity-80" aria-hidden="true">
              {cap.icon}
            </span>
          )}
          <span>{cap.label}</span>
        </span>
      ))}
    </div>
  );
}

export type ModelPickerProps = Omit<React.ComponentProps<'div'>, 'onChange' | 'defaultValue' | 'children'> & {
  models: PickerModel[];
  value?: string;
  defaultValue?: string;
  onChange?: (id: string) => void;
  onSelectionChange?: (modelId: string, thinkingLevel: string) => void;
  searchable?: boolean;
  disabled?: boolean;
  loading?: boolean;
  size?: 'sm' | 'md' | 'form';
  surfaceVariant?: 'solid' | 'glass';
  appearance?: 'light' | 'dark';
  thinkingValue?: string;
  onThinkingChange?: (level: string) => void;
  thinkingLabels?: ModelPickerThinkingLabels;
  iconOnly?: boolean;
  triggerClassName?: string;
  placeholder?: string;
  unavailableText?: string;
  loadingText?: string;
  searchPlaceholder?: string;
  emptyText?: string;
  ariaLabelPrefix?: string;
};

/**
 * Spring-morphed pill-to-panel model selector rendered via document.body portal so it floats
 * cleanly over clipped composer shells while folding seamlessly back onto the selected option.
 */
export function ModelPicker({
  models,
  value,
  defaultValue,
  onChange,
  onSelectionChange,
  searchable = true,
  disabled = false,
  loading = false,
  size = 'md',
  surfaceVariant = 'solid',
  appearance = 'light',
  thinkingValue,
  onThinkingChange,
  thinkingLabels,
  iconOnly = false,
  triggerClassName,
  placeholder = '选择模型',
  unavailableText = '模型不可用',
  loadingText = '正在加载列表…',
  searchPlaceholder = '搜索模型…',
  emptyText = '未找到匹配的模型',
  ariaLabelPrefix = '模型',
  className,
  ...props
}: ModelPickerProps) {
  const scope = usePluginStyleScope();
  const reduced = useReducedMotion();
  const id = useId();
  const listId = `${id}-list`;
  const [inner, setInner] = useState(defaultValue ?? models[0]?.id);
  const selectedId = value ?? inner;
  const selected =
    value !== undefined
      ? models.find((model) => model.id === value)
      : (models.find((model) => model.id === inner) ?? models[0]);

  const [phase, setPhase] = useState<Phase>('closed');
  const [foldTo, setFoldTo] = useState<string | undefined>(undefined);
  const [picked, setPicked] = useState<string | undefined>(undefined);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [detailVisible, setDetailVisible] = useState(false);
  const [sideCardSide, setSideCardSide] = useState<'left' | 'right'>('right');

  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const triggerIconRef = useRef<HTMLSpanElement>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const clipFrameRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const sideCardRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const highlightRef = useRef<HTMLDivElement>(null);
  const highlightPlacedRef = useRef(false);
  const placeRef = useRef<Point>({ x: 0, y: 0 });
  const heightRef = useRef(0);
  const runningRef = useRef<AnimationPlaybackControls[]>([]);
  const draggingSliderRef = useRef(false);
  const pointerInListRef = useRef(false);
  const pointerInCardRef = useRef(false);
  const hideDetailTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const selectedIndexRef = useRef(0);
  const aimAnchorRef = useRef<Point | null>(null);
  const aimLastXRef = useRef<number | null>(null);
  const aimSwitchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const open = phase === 'open';
  const hasThinkingHandler = Boolean(onThinkingChange || onSelectionChange);
  const isTriggerDisabled = disabled || loading || models.length === 0;
  const panelRadius = surfaceVariant === 'glass' ? 18 : PANEL_RADIUS;
  const resolvedThinkingLabels = thinkingLabels ?? DEFAULT_THINKING_LABELS;
  const selectedThinkingLevels = selected?.thinkingLevels ?? [];
  const resolvedThinkingValue = resolvePreferredThinkingLevel(
    selectedThinkingLevels,
    thinkingValue,
    selected?.defaultThinkingLevel,
  );
  const displayLabel = loading ? loadingText : selected ? selected.name : value ? unavailableText : placeholder;
  const thinkingDisplayLabel =
    hasThinkingHandler && selected && resolvedThinkingValue
      ? resolvedThinkingLabels.levels[resolvedThinkingValue] || resolvedThinkingValue
      : '';
  const iconOnlyTooltip = thinkingDisplayLabel ? `${displayLabel} · ${thinkingDisplayLabel}` : displayLabel;
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? models.filter((model) => `${model.name} ${model.provider ?? ''}`.toLowerCase().includes(q)) : models;
  }, [models, query]);
  selectedIndexRef.current = selected ? filtered.findIndex((model) => model.id === selected.id) : -1;
  const current = filtered[active];
  const showSideCard = Boolean(
    open &&
      detailVisible &&
      current &&
      (current.capabilities?.length ||
        current.description ||
        current.pricingSummary ||
        hasThinkingHandler),
  );

  const cancelAimSwitch = useCallback(() => {
    if (aimSwitchTimerRef.current !== null) {
      clearTimeout(aimSwitchTimerRef.current);
      aimSwitchTimerRef.current = null;
    }
  }, []);

  const cancelHideDetail = useCallback(() => {
    if (hideDetailTimerRef.current !== null) {
      clearTimeout(hideDetailTimerRef.current);
      hideDetailTimerRef.current = null;
    }
  }, []);

  const scheduleHideDetail = useCallback(() => {
    cancelHideDetail();
    hideDetailTimerRef.current = setTimeout(() => {
      hideDetailTimerRef.current = null;
      if (pointerInListRef.current || pointerInCardRef.current || draggingSliderRef.current) {
        return;
      }
      aimAnchorRef.current = null;
      aimLastXRef.current = null;
      setDetailVisible(false);
      if (selectedIndexRef.current >= 0) {
        setActive(selectedIndexRef.current);
      }
    }, 140);
  }, [cancelHideDetail]);

  const show = () => {
    if (isTriggerDisabled || phase !== 'closed') {
      return;
    }
    cancelHideDetail();
    cancelAimSwitch();
    aimAnchorRef.current = null;
    aimLastXRef.current = null;
    pointerInListRef.current = false;
    pointerInCardRef.current = false;
    setDetailVisible(false);
    setQuery('');
    const idx = selected ? models.indexOf(selected) : -1;
    setActive(Math.max(0, idx));
    setPhase('open');
  };

  // a mouse pick hands focus back without the keyboard ring, a keyboard one keeps it
  const close = (to: string | undefined, refocus: 'keyboard' | 'pointer' | false) => {
    if (phase !== 'open') {
      return;
    }
    cancelHideDetail();
    cancelAimSwitch();
    aimAnchorRef.current = null;
    aimLastXRef.current = null;
    pointerInListRef.current = false;
    pointerInCardRef.current = false;
    setDetailVisible(false);
    const triggerWidth = triggerRef.current?.getBoundingClientRect().width ?? 0;
    const skipMotion = reduced || triggerWidth === 0;
    setFoldTo(to);
    setPhase(skipMotion ? 'closed' : 'closing');
    if (refocus) {
      triggerRef.current?.focus({ preventScroll: true, focusVisible: refocus === 'keyboard' } as FocusOptions);
    }
  };

  const choose = (model: PickerModel, via: 'keyboard' | 'pointer') => {
    cancelAimSwitch();
    aimAnchorRef.current = null;
    aimLastXRef.current = null;
    const nextThinking = resolvePreferredThinkingLevel(
      model.thinkingLevels,
      thinkingValue,
      model.defaultThinkingLevel,
    );
    if (value === undefined) {
      setInner(model.id);
    }
    if (onSelectionChange && (model.id !== selectedId || nextThinking !== (thinkingValue ?? ''))) {
      onSelectionChange(model.id, nextThinking);
    }
    if (model.id !== selectedId) {
      onChange?.(model.id);
    }
    if (onThinkingChange && nextThinking !== (thinkingValue ?? '')) {
      onThinkingChange(nextThinking);
    }
    setPicked(model.id);
    close(model.id, via);
  };

  // a native overflow:hidden rounded viewport (clipFrameRef) expands around the chosen row and folds smoothly back onto the pill
  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    const pillIcon = triggerIconRef.current;
    const surface = surfaceRef.current;
    const clipFrame = clipFrameRef.current;
    const content = contentRef.current;
    const list = listRef.current;
    if (phase === 'closed' || !trigger || !pillIcon || !surface || !clipFrame || !content || !list) {
      return;
    }

    const triggerRect = trigger.getBoundingClientRect();
    const pillIconRect = pillIcon.getBoundingClientRect();
    const pillWidth = triggerRect.width || trigger.offsetWidth;
    const pillHeight = triggerRect.height || trigger.offsetHeight;
    const height = content.offsetHeight;
    const skipMotion = reduced || triggerRect.width === 0;

    const alignTo = (row: Element | null | undefined): Point | null => {
      const icon = row?.querySelector('[data-slot="model-picker-icon"]');
      if (!row || !icon) {
        return null;
      }
      const box = content.getBoundingClientRect();
      const rowRect = row.getBoundingClientRect();
      return {
        x: pillIconRect.left - (icon.getBoundingClientRect().left - box.left),
        y: triggerRect.top + pillHeight / 2 - (rowRect.top + rowRect.height / 2 - box.top),
      };
    };

    // Snapshot live geometry & computed styles BEFORE stopping active animations, because WAAPI
    // `control.stop()` reverts un-committed keyframes back to CSS defaults (`top: 0, left: 0, opacity: 0`).
    const surfaceRect = surface.getBoundingClientRect();
    const surfaceStyle = window.getComputedStyle(surface);
    const frameRect = clipFrame.getBoundingClientRect();
    const contentRect = content.getBoundingClientRect();
    const contentStyle = window.getComputedStyle(content);

    const startLeft = frameRect.width > 0 ? frameRect.left : placeRef.current.x;
    const startTop = frameRect.height > 0 ? frameRect.top : placeRef.current.y;
    const startWidth = frameRect.width > 0 ? frameRect.width : PANEL_WIDTH;
    const startHeight = frameRect.height > 0 ? frameRect.height : heightRef.current || height;
    const rawSurfaceRadius = Number.parseFloat(surfaceStyle.borderRadius);
    const startRadius = Number.isFinite(rawSurfaceRadius) ? rawSurfaceRadius : panelRadius;
    const rawSurfaceOpacity = Number.parseFloat(surfaceStyle.opacity);
    const startSurfaceOpacity = Number.isFinite(rawSurfaceOpacity) && rawSurfaceOpacity > 0 ? rawSurfaceOpacity : 1;
    const startContentOffsetX = frameRect.width > 0 ? contentRect.left - frameRect.left : 0;
    const startContentOffsetY = frameRect.height > 0 ? contentRect.top - frameRect.top : 0;
    const rawContentOpacity = Number.parseFloat(contentStyle.opacity);
    const startContentOpacity = Number.isFinite(rawContentOpacity) && rawContentOpacity > 0 ? rawContentOpacity : 1;

    let closingAligned: Point | null = null;
    if (phase === 'closing' && foldTo) {
      const closingRow = list.querySelector(`[data-id="${escapeAttrSelector(foldTo)}"]`);
      const rowRect = closingRow?.getBoundingClientRect();
      const listRect = list.getBoundingClientRect();
      // a row scrolled out of the list is hidden by its overflow, so folding onto it would end on an empty window
      const visible = rowRect && rowRect.top >= listRect.top - 1 && rowRect.bottom <= listRect.bottom + 1;
      closingAligned = visible ? alignTo(closingRow) : null;
    }

    runningRef.current.forEach((control) => control.stop());
    runningRef.current = [];

    if (phase === 'open') {
      const row = list.querySelector<HTMLElement>('[aria-selected="true"]');
      if (row && list.scrollHeight > list.clientHeight) {
        list.scrollTop = row.offsetTop - list.clientHeight / 2 + row.offsetHeight / 2;
      }
      const aligned = alignTo(row) ?? { x: triggerRect.left, y: triggerRect.top };
      const place = {
        x: Math.max(EDGE, Math.min(aligned.x, window.innerWidth - EDGE - PANEL_WIDTH)),
        y: Math.max(EDGE, Math.min(aligned.y, window.innerHeight - EDGE - height)),
      };
      placeRef.current = place;
      heightRef.current = height;
      const openOffsetX = place.x - triggerRect.left;
      const openOffsetY = place.y - triggerRect.top;
      (searchable ? inputRef.current : list)?.focus({ preventScroll: true });

      if (skipMotion) {
        Object.assign(surface.style, {
          left: `${place.x}px`,
          top: `${place.y}px`,
          width: `${PANEL_WIDTH}px`,
          height: `${height}px`,
          borderRadius: `${panelRadius}px`,
          opacity: '1',
        });
        Object.assign(clipFrame.style, {
          left: `${place.x}px`,
          top: `${place.y}px`,
          width: `${PANEL_WIDTH}px`,
          height: `${height}px`,
          borderRadius: `${panelRadius}px`,
        });
        content.style.transform = 'translateX(0px) translateY(0px)';
        content.style.opacity = '1';
        return;
      }

      Object.assign(surface.style, {
        left: `${triggerRect.left}px`,
        top: `${triggerRect.top}px`,
        width: `${pillWidth}px`,
        height: `${pillHeight}px`,
        borderRadius: `${pillHeight / 2}px`,
        opacity: '0',
      });
      Object.assign(clipFrame.style, {
        left: `${triggerRect.left}px`,
        top: `${triggerRect.top}px`,
        width: `${pillWidth}px`,
        height: `${pillHeight}px`,
        borderRadius: `${pillHeight / 2}px`,
      });
      content.style.transform = `translateX(${openOffsetX}px) translateY(${openOffsetY}px)`;
      content.style.opacity = '1';

      const frameKeyframes = {
        left: [triggerRect.left, place.x],
        top: [triggerRect.top, place.y],
        width: [pillWidth, PANEL_WIDTH],
        height: [pillHeight, height],
        borderRadius: [pillHeight / 2, panelRadius],
      };

      const openControls = [
        animate(surface, frameKeyframes, OPEN),
        animate(surface, { opacity: [0, 1] }, { duration: 0.08 }),
        animate(clipFrame, frameKeyframes, OPEN),
        animate(content, { x: [openOffsetX, 0], y: [openOffsetY, 0] }, OPEN),
      ];
      runningRef.current = openControls;
      Promise.all(openControls.map((control) => control.finished)).then(() => {
        if (runningRef.current === openControls) {
          const restedHeight = heightRef.current || height;
          const restedBox = {
            left: `${place.x}px`,
            top: `${place.y}px`,
            width: `${PANEL_WIDTH}px`,
            height: `${restedHeight}px`,
            borderRadius: `${panelRadius}px`,
          };
          Object.assign(surface.style, { ...restedBox, opacity: '1' });
          Object.assign(clipFrame.style, restedBox);
          content.style.transform = 'translateX(0px) translateY(0px)';
          content.style.opacity = '1';
        }
      });
      return;
    }

    if (skipMotion) {
      setPhase('closed');
      return;
    }

    // closing: anchor captured styles immediately before shrinking the native overflow:hidden clip frame back onto the pill
    const to = closingAligned ?? { x: startLeft, y: startTop };
    const endOffsetX = to.x - triggerRect.left;
    const endOffsetY = to.y - triggerRect.top;

    const startFrameBox = {
      left: `${startLeft}px`,
      top: `${startTop}px`,
      width: `${startWidth}px`,
      height: `${startHeight}px`,
      borderRadius: `${startRadius}px`,
    };
    Object.assign(surface.style, {
      ...startFrameBox,
      opacity: String(surfaceRect.width > 0 ? startSurfaceOpacity : 1),
    });
    Object.assign(clipFrame.style, startFrameBox);
    content.style.transform = `translateX(${startContentOffsetX}px) translateY(${startContentOffsetY}px)`;
    content.style.opacity = String(startContentOpacity);

    const closeFrameKeyframes = {
      left: [startLeft, triggerRect.left],
      top: [startTop, triggerRect.top],
      width: [startWidth, pillWidth],
      height: [startHeight, pillHeight],
      borderRadius: [startRadius, pillHeight / 2],
    };

    runningRef.current = [
      animate(surface, closeFrameKeyframes, CLOSE),
      animate(surface, { opacity: [startSurfaceOpacity, 0] }, { duration: 0.12, delay: 0.05 }),
      animate(clipFrame, closeFrameKeyframes, CLOSE),
      animate(content, { x: [startContentOffsetX, endOffsetX], y: [startContentOffsetY, endOffsetY] }, CLOSE),
      animate(content, { opacity: [startContentOpacity, closingAligned ? 1 : 0] }, { duration: 0.09 }),
    ];
    const finish = runningRef.current;
    Promise.all(finish.map((control) => control.finished)).then(() => {
      if (runningRef.current === finish) {
        setPhase('closed');
      }
    });
  }, [phase, foldTo, panelRadius, reduced, searchable]);

  useEffect(
    () => () => {
      runningRef.current.forEach((control) => control.stop());
      cancelHideDetail();
      cancelAimSwitch();
    },
    [cancelAimSwitch, cancelHideDetail],
  );

  const positionSideCard = useCallback(() => {
    const card = sideCardRef.current;
    if (!open || !card) {
      return;
    }
    const mainX = placeRef.current.x;
    const mainY = placeRef.current.y;
    const cardH = card.offsetHeight;
    const rightX = mainX + PANEL_WIDTH + SIDE_CARD_GAP;
    const leftX = mainX - SIDE_CARD_GAP - SIDE_CARD_WIDTH;
    let nextSide: 'left' | 'right' = 'right';
    let x = rightX;
    if (rightX + SIDE_CARD_WIDTH > window.innerWidth - EDGE && leftX >= EDGE) {
      nextSide = 'left';
      x = leftX;
    } else {
      x = Math.max(EDGE, Math.min(rightX, window.innerWidth - EDGE - SIDE_CARD_WIDTH));
    }
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    const rowRect = row?.getBoundingClientRect();
    const rawY = rowRect && rowRect.height > 0 ? rowRect.top - 10 : mainY;
    const y = Math.max(EDGE, Math.min(rawY, Math.max(EDGE, window.innerHeight - EDGE - cardH)));
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
    setSideCardSide((prev) => (prev === nextSide ? prev : nextSide));
  }, [active, open]);

  // filtering changes the panel height, so both surface and clipFrame follow it
  useEffect(() => {
    const content = contentRef.current;
    const surface = surfaceRef.current;
    const clipFrame = clipFrameRef.current;
    if (!open || !content || !surface || !clipFrame || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      const height = content.offsetHeight;
      if (height !== heightRef.current) {
        heightRef.current = height;
        positionSideCard();
        if (reduced || (triggerRef.current?.getBoundingClientRect().width ?? 0) === 0) {
          surface.style.height = `${height}px`;
          clipFrame.style.height = `${height}px`;
        } else {
          const surfaceControl = animate(surface, { height }, SLIDE);
          const frameControl = animate(clipFrame, { height }, SLIDE);
          Promise.all([surfaceControl.finished, frameControl.finished]).then(() => {
            if (phase === 'open') {
              surface.style.height = `${height}px`;
              clipFrame.style.height = `${height}px`;
            }
          });
        }
      }
    });
    observer.observe(content);
    return () => observer.disconnect();
  }, [open, phase, positionSideCard, reduced]);

  useLayoutEffect(() => {
    positionSideCard();
  }, [positionSideCard, showSideCard, active, current?.id, filtered.length, phase]);

  useEffect(() => {
    if (!open) {
      draggingSliderRef.current = false;
      return;
    }
    const clearDrag = () => {
      draggingSliderRef.current = false;
      if (!pointerInListRef.current && !pointerInCardRef.current) {
        scheduleHideDetail();
      }
    };
    const outside = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target &&
        !rootRef.current?.contains(target) &&
        !contentRef.current?.contains(target) &&
        !sideCardRef.current?.contains(target)
      ) {
        close(selected?.id, false);
      }
    };
    const resize = () => close(selected?.id, false);
    document.addEventListener('pointerdown', outside);
    window.addEventListener('pointerup', clearDrag);
    window.addEventListener('pointercancel', clearDrag);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('pointerdown', outside);
      window.removeEventListener('pointerup', clearDrag);
      window.removeEventListener('pointercancel', clearDrag);
      window.removeEventListener('resize', resize);
    };
  });

  // positioned from layout offsets, not screen rects, so zoom or scale above the picker cannot throw it off
  useLayoutEffect(() => {
    const highlight = highlightRef.current;
    const row = listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!highlight) {
      highlightPlacedRef.current = false;
      return;
    }
    const skipMotion = reduced || (highlight.offsetWidth === 0 && highlight.offsetHeight === 0);
    if (!row || phase === 'closing') {
      if (skipMotion) {
        highlight.style.opacity = '0';
      } else {
        animate(highlight, { opacity: 0 }, { duration: 0.15 });
      }
      return;
    }
    if (skipMotion) {
      highlight.style.transform = `translateY(${row.offsetTop}px)`;
      highlight.style.height = `${row.offsetHeight}px`;
      highlight.style.opacity = '1';
      highlightPlacedRef.current = true;
      return;
    }
    const target = { y: row.offsetTop, height: row.offsetHeight, opacity: 1 };
    animate(highlight, target, highlightPlacedRef.current ? TRACK : INSTANT);
    highlightPlacedRef.current = true;
  }, [active, filtered, phase, reduced]);

  useEffect(() => {
    const list = listRef.current;
    const row = list?.querySelector<HTMLElement>(`[data-index="${active}"]`);
    if (!open || !list || !row) {
      return;
    }
    if (row.offsetTop < list.scrollTop) {
      list.scrollTop = row.offsetTop - 6;
    } else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight) {
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight + 6;
    }
  }, [active, open]);

  const onPanelKey = (event: React.KeyboardEvent) => {
    const target = event.target as HTMLElement | null;
    if (target instanceof HTMLInputElement && target.type === 'range') {
      if (event.key === 'Escape') {
        event.preventDefault();
        close(selected?.id, 'keyboard');
      } else if (event.key === 'Tab') {
        close(selected?.id, false);
      }
      return;
    }
    const count = filtered.length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (count) {
        cancelHideDetail();
        cancelAimSwitch();
        aimAnchorRef.current = null;
        aimLastXRef.current = null;
        setDetailVisible(true);
        setActive((n) => (n + (event.key === 'ArrowDown' ? 1 : -1) + count) % count);
      }
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      cancelHideDetail();
      cancelAimSwitch();
      aimAnchorRef.current = null;
      aimLastXRef.current = null;
      setDetailVisible(true);
      setActive(event.key === 'Home' ? 0 : Math.max(0, count - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (current) {
        choose(current, 'keyboard');
      }
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close(selected?.id, 'keyboard');
    } else if (event.key === 'Tab') {
      close(selected?.id, false);
    }
  };

  const onTriggerKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      show();
    }
  };

  let index = -1;
  const groups: { provider?: string; items: { model: PickerModel; index: number }[] }[] = [];
  for (const model of filtered) {
    index += 1;
    const last = groups[groups.length - 1];
    if (last && last.provider === model.provider) {
      last.items.push({ model, index });
    } else {
      groups.push({ provider: model.provider, items: [{ model, index }] });
    }
  }

  // a pick already flies the row into place, so only outside changes to value roll the name
  const roll = !reduced && Boolean(selected) && selected?.id !== picked;

  const portalContent =
    phase !== 'closed' && typeof document !== 'undefined'
      ? createPortal(
          <>
            <div
              ref={surfaceRef}
              data-plugin-view-portal={scope}
              aria-hidden="true"
              data-surface={surfaceVariant}
              style={surfaceVariant === 'glass' ? getGlassPanelStyle(appearance) : undefined}
              className={
                surfaceVariant === 'glass'
                  ? 'pointer-events-none fixed top-0 left-0 z-[110] opacity-0'
                  : 'pointer-events-none fixed top-0 left-0 z-[110] border border-black/[0.08] bg-white opacity-0 shadow-[0_12px_40px_-12px_rgba(0,0,0,0.25)] dark:border-white/[0.08] dark:bg-[#1c1c1c] dark:shadow-[0_12px_40px_-12px_rgba(0,0,0,0.7)]'
              }
            />
            <div
              ref={clipFrameRef}
              data-plugin-view-portal={scope}
              data-slot="model-picker-frame"
              onPointerDown={(event) => event.stopPropagation()}
              className={cn(
                'fixed top-0 left-0 z-[110] isolate overflow-hidden [-webkit-app-region:no-drag]',
                phase === 'closing' && 'pointer-events-none',
              )}
            >
              <div
                ref={contentRef}
                data-slot="model-picker-panel"
                onKeyDown={onPanelKey}
                className="absolute top-0 left-0 flex flex-col text-black/90 dark:text-white/90"
                style={{ width: PANEL_WIDTH }}
              >
                {searchable && (
                  <div className="flex h-10 items-center gap-2 border-b border-black/[0.06] px-3.5 text-black/40 dark:border-white/[0.06] dark:text-white/40">
                    <Search className="size-3.5 shrink-0" />
                    <input
                      ref={inputRef}
                      value={query}
                      onChange={(event) => {
                        setQuery(event.target.value);
                        setActive(0);
                      }}
                      placeholder={searchPlaceholder}
                      role="combobox"
                      aria-expanded={open}
                      aria-controls={listId}
                      aria-activedescendant={current ? `${id}-option-${active}` : undefined}
                      aria-label={searchPlaceholder}
                      className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-black outline-none placeholder:text-black/35 dark:text-white dark:placeholder:text-white/35"
                    />
                  </div>
                )}

                <div
                  ref={listRef}
                  id={listId}
                  role="listbox"
                  tabIndex={searchable ? undefined : -1}
                  aria-label={ariaLabelPrefix}
                  aria-activedescendant={!searchable && current ? `${id}-option-${active}` : undefined}
                  onPointerLeave={() => {
                    pointerInListRef.current = false;
                    cancelAimSwitch();
                    scheduleHideDetail();
                  }}
                  className={cn(
                    'relative p-1.5 outline-none [scrollbar-width:none]',
                    phase === 'closing' ? 'overflow-hidden' : 'overflow-y-auto',
                  )}
                  style={{ maxHeight: LIST_MAX_HEIGHT }}
                >
                  <div
                    ref={highlightRef}
                    aria-hidden="true"
                    className="pointer-events-none absolute top-0 right-1.5 left-1.5 rounded-[10px] bg-black/[0.05] opacity-0 dark:bg-white/[0.07]"
                  />
                  {groups.map((group, g) => (
                    <div key={`${group.provider ?? ''}-${g}`} role="group" aria-label={group.provider}>
                      {group.provider && (
                        <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium text-black/35 dark:text-white/35">
                          {group.provider}
                        </div>
                      )}
                      {group.items.map(({ model, index: i }) => {
                        const isSelected = Boolean(selected && model.id === selected.id);
                        return (
                          <div
                            key={model.id}
                            id={`${id}-option-${i}`}
                            role="option"
                            aria-selected={isSelected}
                            data-id={model.id}
                            data-index={i}
                            onPointerMove={(event) => {
                              if (draggingSliderRef.current) {
                                return;
                              }
                              cancelHideDetail();
                              pointerInListRef.current = true;
                              const point: Point = { x: event.clientX, y: event.clientY };

                              if (i === active) {
                                cancelAimSwitch();
                                aimAnchorRef.current = point;
                                aimLastXRef.current = point.x;
                                setDetailVisible(true);
                                return;
                              }

                              if (showSideCard && sideCardRef.current && aimAnchorRef.current) {
                                const cardRect = sideCardRef.current.getBoundingClientRect();
                                const reversed =
                                  aimLastXRef.current !== null &&
                                  (sideCardSide === 'right'
                                    ? point.x < aimLastXRef.current - 2
                                    : point.x > aimLastXRef.current + 2);
                                if (!reversed && isPointInSafeTriangle(point, aimAnchorRef.current, cardRect, sideCardSide)) {
                                  aimLastXRef.current = point.x;
                                  cancelAimSwitch();
                                  aimSwitchTimerRef.current = setTimeout(() => {
                                    aimSwitchTimerRef.current = null;
                                    if (!pointerInCardRef.current && !draggingSliderRef.current) {
                                      setActive(i);
                                      setDetailVisible(true);
                                      aimAnchorRef.current = point;
                                      aimLastXRef.current = point.x;
                                    }
                                  }, 200);
                                  return;
                                }
                              }

                              cancelAimSwitch();
                              setActive(i);
                              setDetailVisible(true);
                              aimAnchorRef.current = point;
                              aimLastXRef.current = point.x;
                            }}
                            onMouseDown={(event) => event.preventDefault()}
                            onClick={() => choose(model, 'pointer')}
                            className={cn(
                              'relative flex h-9 cursor-pointer items-center gap-2 rounded-[10px] px-2.5 text-[13px] font-medium transition-colors',
                              i === active || model.id === foldTo
                                ? 'text-black/90 dark:text-white/90'
                                : 'text-black/65 dark:text-white/65',
                            )}
                          >
                            <span
                              data-slot="model-picker-icon"
                              className="relative grid size-4 shrink-0 place-items-center"
                            >
                              {renderModelIcon(model)}
                            </span>
                            <span className="relative flex min-w-0 flex-1 items-center gap-1.5">
                              <span className="truncate">{model.name}</span>
                              {model.badge && (
                                <span
                                  className={cn(
                                    'shrink-0 transition-opacity duration-150',
                                    phase === 'closing' && 'opacity-0',
                                  )}
                                >
                                  {model.badge}
                                </span>
                              )}
                            </span>
                            {model.trailingMeta && (
                              <span
                                data-slot="model-picker-trailing-meta"
                                className={cn(
                                  'relative shrink-0 text-[11.5px] tabular-nums transition-opacity duration-150',
                                  phase === 'closing' && 'opacity-0',
                                )}
                              >
                                {model.trailingMeta}
                              </span>
                            )}
                            <span
                              className={cn(
                                'relative grid size-3.5 shrink-0 place-items-center transition-opacity duration-150',
                                phase === 'closing' && 'opacity-0',
                              )}
                            >
                              {isSelected && <Check className="size-3.5 opacity-60" />}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ))}
                  {!filtered.length && (
                    <div className="px-2.5 py-6 text-center text-[13px] text-black/40 dark:text-white/40">{emptyText}</div>
                  )}
                </div>
              </div>
            </div>
            {showSideCard && current && (
              <div
                ref={sideCardRef}
                data-plugin-view-portal={scope}
                data-slot="model-picker-detail-card"
                data-side={sideCardSide}
                data-surface={surfaceVariant}
                onKeyDown={onPanelKey}
                onPointerDown={(event) => event.stopPropagation()}
                onPointerEnter={() => {
                  pointerInCardRef.current = true;
                  cancelHideDetail();
                  cancelAimSwitch();
                }}
                onPointerLeave={() => {
                  pointerInCardRef.current = false;
                  scheduleHideDetail();
                }}
                style={{
                  width: SIDE_CARD_WIDTH,
                  borderRadius: `${panelRadius}px`,
                  ...(surfaceVariant === 'glass' ? getGlassPanelStyle(appearance) : undefined),
                }}
                className={cn(
                  'fixed top-0 left-0 z-[111] text-black/90 [-webkit-app-region:no-drag] dark:text-white/90',
                  surfaceVariant !== 'glass' &&
                    'border border-black/[0.08] bg-white shadow-[0_12px_40px_-12px_rgba(0,0,0,0.22)] dark:border-white/[0.08] dark:bg-[#1c1c1c] dark:shadow-[0_12px_40px_-12px_rgba(0,0,0,0.68)]',
                )}
              >
                <div
                  aria-hidden="true"
                  className={cn('absolute top-0 bottom-0', sideCardSide === 'right' ? '-left-2 w-2' : '-right-2 w-2')}
                />
                <motion.div
                  key={`${current.id}:${sideCardSide}`}
                  initial={reduced ? false : { opacity: 0, x: sideCardSide === 'right' ? -6 : 6, scale: 0.98 }}
                  animate={{ opacity: 1, x: 0, scale: 1 }}
                  transition={reduced ? INSTANT : { duration: 0.16, ease: [0.2, 0.9, 0.3, 1] }}
                  className="flex flex-col gap-2.5 p-3.5"
                >
                  <div className="flex flex-col gap-1">
                    <div className="flex items-center gap-2">
                      <span className="grid size-4 shrink-0 place-items-center">{renderModelIcon(current)}</span>
                      <span className="min-w-0 truncate text-[13px] font-semibold">{current.name}</span>
                      {current.badge && <span className="shrink-0">{current.badge}</span>}
                    </div>
                    {(current.pricingSummary || current.description) && (
                      <div className="text-[11.5px] leading-4 text-black/50 dark:text-white/50">
                        {current.pricingSummary ?? current.description}
                      </div>
                    )}
                  </div>

                  {current.capabilities && current.capabilities.length > 0 && (
                    <div className="border-t border-black/[0.06] pt-2.5 dark:border-white/[0.06]">
                      {renderCapabilityTags(current.capabilities)}
                    </div>
                  )}

                  {hasThinkingHandler && (
                    <div
                      data-slot="model-picker-thinking"
                      role="group"
                      aria-label={resolvedThinkingLabels.label}
                      className="flex flex-col gap-1.5 border-t border-black/[0.06] pt-2.5 dark:border-white/[0.06]"
                      onPointerDownCapture={() => {
                        draggingSliderRef.current = true;
                      }}
                    >
                      <div className="text-[11px] font-medium text-black/45 dark:text-white/45">
                        {resolvedThinkingLabels.label}
                      </div>
                      {(current.thinkingLevels?.length ?? 0) > 1 ? (
                        <DiscreteSlider
                          key={`${current.id}:${(current.thinkingLevels ?? []).join('\0')}`}
                          label={resolvedThinkingLabels.label}
                          value={resolvePreferredThinkingLevel(
                            current.thinkingLevels,
                            current.id === selectedId ? thinkingValue : undefined,
                            current.defaultThinkingLevel,
                          )}
                          active={open}
                          options={(current.thinkingLevels ?? []).map((level) => ({
                            value: level,
                            label: resolvedThinkingLabels.levels[level] || level,
                          }))}
                          placeholder={resolvedThinkingLabels.default}
                          unselectedLabel={resolvedThinkingLabels.unselected}
                          onChange={(nextLevel) => {
                            if (current.id !== selectedId) {
                              if (value === undefined) {
                                setInner(current.id);
                              }
                              setPicked(current.id);
                            }
                            if (onSelectionChange) {
                              onSelectionChange(current.id, nextLevel);
                            } else {
                              if (current.id !== selectedId) {
                                onChange?.(current.id);
                              }
                              onThinkingChange?.(nextLevel);
                            }
                          }}
                        />
                      ) : (
                        <div className="text-[11px] text-black/45 dark:text-white/45">
                          {resolvedThinkingLabels.unsupported}
                        </div>
                      )}
                    </div>
                  )}
                </motion.div>
              </div>
            )}
          </>,
          document.body,
        )
      : null;

  return (
    <div ref={rootRef} data-slot="model-picker" className={cn('relative inline-flex min-w-0 max-w-full', className)} {...props}>
      <Tooltip
        content={
          iconOnly
            ? iconOnlyTooltip
            : phase === 'closed' && selected?.description
              ? selected.description
              : undefined
        }
        side="bottom"
      >
        <button
          ref={triggerRef}
          type="button"
          disabled={isTriggerDisabled}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-busy={loading || undefined}
          aria-label={`${ariaLabelPrefix}: ${displayLabel}`}
          data-icon-only={iconOnly ? 'true' : undefined}
          onClick={() => (open ? close(selected?.id, 'pointer') : show())}
          onKeyDown={onTriggerKey}
          className={cn(
            'flex min-w-0 max-w-full cursor-pointer items-center outline-none transition-colors focus-visible:ring-2 focus-visible:ring-black/15 disabled:pointer-events-none disabled:opacity-50 dark:focus-visible:ring-white/25',
            size === 'form'
              ? iconOnly
                ? 'h-[var(--text-input-height)] w-[var(--text-input-height)] justify-center gap-0 rounded-[var(--radius-control)] border border-input bg-card p-0 text-foreground hover:bg-muted'
                : 'h-[var(--text-input-height)] gap-2 rounded-[var(--radius-control)] border border-input bg-card px-[var(--text-input-padding-x)] text-[var(--text-input-font-size)] font-normal text-foreground hover:bg-muted'
              : size === 'sm'
                ? iconOnly
                  ? 'h-7 w-7 justify-center gap-0 rounded-full p-0 text-black/75 hover:bg-black/[0.05] hover:text-black/90 dark:text-white/75 dark:hover:bg-white/[0.07] dark:hover:text-white/90'
                  : 'h-8 max-w-[180px] gap-2 rounded-full pr-2 pl-2 text-[13px] font-medium text-black/90 hover:bg-black/[0.05] dark:text-white/90 dark:hover:bg-white/[0.07]'
                : iconOnly
                  ? 'h-8 w-8 justify-center gap-0 rounded-full p-0 text-black/75 hover:bg-black/[0.05] hover:text-black/90 dark:text-white/75 dark:hover:bg-white/[0.07] dark:hover:text-white/90'
                  : 'h-8 max-w-[230px] gap-2 rounded-full pr-2 pl-2.5 text-[13px] font-medium text-black/90 hover:bg-black/[0.05] dark:text-white/90 dark:hover:bg-white/[0.07]',
            phase !== 'closed' && 'opacity-0',
            triggerClassName,
          )}
        >
          <span ref={triggerIconRef} className="grid size-4 shrink-0 place-items-center">
            <AnimatePresence mode="popLayout" initial={false}>
              <motion.span
                key={selected?.id ?? '__empty__'}
                variants={swapVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={roll ? ROLL : INSTANT}
                className="col-start-1 row-start-1 grid size-4 place-items-center"
              >
                {iconOnly && loading ? (
                  <LoaderCircle className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
                ) : selected ? (
                  renderModelIcon(selected)
                ) : (
                  <BrainCircuit className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.8} aria-hidden="true" />
                )}
              </motion.span>
            </AnimatePresence>
          </span>
          {!iconOnly && (
            <>
              <span
                data-slot="model-picker-label"
                className="block min-w-0 truncate"
              >
                <RollingText text={displayLabel} roll={roll} />
              </span>
              {thinkingDisplayLabel && (
                <span
                  data-slot="model-picker-thinking-badge"
                  className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-[1px] text-[10.5px] font-medium leading-[14px] text-black/60 dark:bg-white/[0.1] dark:text-white/65"
                >
                  {thinkingDisplayLabel}
                </span>
              )}
              <motion.span
                className={cn('grid shrink-0 place-items-center', size === 'form' && 'ml-auto')}
                animate={{ opacity: phase === 'closed' ? (loading ? 1 : 0.45) : 0 }}
                transition={reduced || phase !== 'closed' ? INSTANT : { duration: 0.25 }}
              >
                {loading ? (
                  <LoaderCircle className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
                ) : (
                  <ChevronsUpDown className="size-3.5" />
                )}
              </motion.span>
            </>
          )}
        </button>
      </Tooltip>

      {portalContent}
    </div>
  );
}
