import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import {
  ArrowDownUp,
  Camera,
  Clock3,
  Download,
  Globe,
  Keyboard,
  ListFilter,
  MousePointerClick,
  ShieldCheck,
  Table2,
} from 'lucide-react';
import type {
  BrowserPlaybookStep,
  BrowserPlaybookStepSnapshot,
} from '../../../shared/browser-work';

function getActionAccent(action: BrowserPlaybookStep['action']) {
  if (action === 'extract') {
    return {
      border: 'border-emerald-500',
      bg: 'bg-emerald-500/18',
      dot: 'bg-emerald-500',
      ring: 'shadow-[0_0_0_2px_rgba(16,185,129,0.28)]',
    };
  }
  if (action === 'fill' || action === 'select') {
    return {
      border: 'border-blue-500',
      bg: 'bg-blue-500/16',
      dot: 'bg-blue-500',
      ring: 'shadow-[0_0_0_2px_rgba(59,130,246,0.28)]',
    };
  }
  return {
    border: 'border-red-500',
    bg: 'bg-red-500/16',
    dot: 'bg-red-500',
    ring: 'shadow-[0_0_0_2px_rgba(239,68,68,0.28)]',
  };
}

export function getStepActionLabel(action: BrowserPlaybookStep['action'], t: TFunction): string {
  switch (action) {
    case 'navigate':
      return t('browserWork.stepActions.navigate');
    case 'click':
      return t('browserWork.stepActions.click');
    case 'fill':
      return t('browserWork.stepActions.fill');
    case 'select':
      return t('browserWork.stepActions.select');
    case 'press_key':
      return t('browserWork.stepActions.press_key');
    case 'scroll':
      return t('browserWork.stepActions.scroll');
    case 'extract':
      return t('browserWork.stepActions.extract');
    case 'capture_long_screenshot':
      return t('browserWork.stepActions.capture_long_screenshot');
    case 'save_media':
      return t('browserWork.stepActions.save_media');
    case 'wait_for':
      return t('browserWork.stepActions.wait_for');
    case 'wait_download':
      return t('browserWork.stepActions.wait_download');
    case 'handover_login':
      return t('browserWork.stepActions.handover_login');
    default:
      return t('browserWork.stepActions.default');
  }
}

function ActionFallbackIcon({ action, size }: { action: BrowserPlaybookStep['action']; size: number }) {
  switch (action) {
    case 'navigate':
      return <Globe size={size} strokeWidth={1.7} />;
    case 'fill':
    case 'press_key':
      return <Keyboard size={size} strokeWidth={1.7} />;
    case 'select':
      return <ListFilter size={size} strokeWidth={1.7} />;
    case 'extract':
      return <Table2 size={size} strokeWidth={1.7} />;
    case 'scroll':
      return <ArrowDownUp size={size} strokeWidth={1.7} />;
    case 'capture_long_screenshot':
      return <Camera size={size} strokeWidth={1.7} />;
    case 'wait_for':
      return <Clock3 size={size} strokeWidth={1.7} />;
    case 'wait_download':
    case 'save_media':
      return <Download size={size} strokeWidth={1.7} />;
    case 'handover_login':
      return <ShieldCheck size={size} strokeWidth={1.7} />;
    default:
      return <MousePointerClick size={size} strokeWidth={1.7} />;
  }
}

export function PlaybookStepThumbnail({
  step,
  snapshot,
  size = 'md',
  className = '',
}: {
  step: BrowserPlaybookStep;
  snapshot?: BrowserPlaybookStepSnapshot;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const { t } = useTranslation();
  const isRedacted = snapshot?.redacted_reason === 'password' || step.action === 'handover_login';
  const iconSize = size === 'lg' ? 28 : size === 'sm' ? 16 : 18;

  if (isRedacted) {
    return (
      <div
        className={`relative flex aspect-[16/10] w-full flex-col items-center justify-center gap-1.5 overflow-hidden rounded-lg border border-blue-500/25 bg-blue-500/[0.06] px-2 text-center text-blue-700 dark:border-blue-400/25 dark:bg-blue-400/[0.08] dark:text-blue-300 ${className}`}
      >
        <ShieldCheck size={iconSize} strokeWidth={1.8} />
        <span className={size === 'lg' ? 'text-[13px] font-medium' : 'text-[10.5px] font-medium leading-tight'}>
          {t('browserWork.stepActions.passwordHidden')}
        </span>
      </div>
    );
  }

  if (snapshot?.data_url) {
    const vp = snapshot.viewport;
    const rect = snapshot.rect;
    const hasHighlight =
      Boolean(rect && vp && vp.width > 0 && vp.height > 0 && (rect.width > 0 || rect.height > 0));
    const accent = getActionAccent(step.action);

    let boxStyle: React.CSSProperties | undefined;
    if (hasHighlight && rect && vp) {
      const leftPct = Math.max(0, Math.min(98, (rect.x / vp.width) * 100));
      const topPct = Math.max(0, Math.min(98, (rect.y / vp.height) * 100));
      const widthPct = Math.max(2, Math.min(100 - leftPct, (rect.width / vp.width) * 100));
      const heightPct = Math.max(2.8, Math.min(100 - topPct, (rect.height / vp.height) * 100));
      boxStyle = {
        left: `${leftPct.toFixed(2)}%`,
        top: `${topPct.toFixed(2)}%`,
        width: `${widthPct.toFixed(2)}%`,
        height: `${heightPct.toFixed(2)}%`,
      };
    }

    // Match the exact captured viewport aspect ratio inside the 16:10 frame so percentage
    // highlight coordinates align pixel-for-pixel with zero letterbox drift.
    const FRAME_ASPECT = 16 / 10;
    const vpAspect = vp && vp.width > 0 && vp.height > 0 ? vp.width / vp.height : null;
    const stageStyle: React.CSSProperties =
      vpAspect === null
        ? { width: '100%', height: '100%' }
        : vpAspect < FRAME_ASPECT
          ? { height: '100%', aspectRatio: `${vp!.width} / ${vp!.height}` }
          : { width: '100%', aspectRatio: `${vp!.width} / ${vp!.height}` };

    return (
      <div
        className={`relative flex aspect-[16/10] w-full items-center justify-center overflow-hidden rounded-lg border border-border/65 bg-muted/45 dark:bg-black/35 ${className}`}
      >
        <div className="relative shrink-0 overflow-hidden" style={stageStyle}>
          <img
            src={snapshot.data_url}
            alt={step.intent}
            draggable={false}
            className={`block h-full w-full select-none ${
              vpAspect !== null ? 'object-fill' : 'object-cover object-top'
            }`}
          />
          {boxStyle && (
            <div
              aria-hidden="true"
              style={boxStyle}
              className={`pointer-events-none absolute rounded-[3px] border-[1.5px] ${accent.border} ${accent.bg} ${accent.ring}`}
            >
              <span
                className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white/90 ${accent.dot} ${
                  size === 'lg' ? 'size-2.5' : 'size-1.5'
                }`}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative flex aspect-[16/10] w-full flex-col items-center justify-center gap-1 overflow-hidden rounded-lg border border-dashed border-border/75 bg-muted/35 px-2 text-center text-muted-foreground ${className}`}
    >
      <ActionFallbackIcon action={step.action} size={iconSize} />
      <span className={size === 'lg' ? 'text-[12.5px]' : 'text-[10.5px]'}>
        {t('browserWork.stepActions.stepSuffix', { action: getStepActionLabel(step.action, t) })}
      </span>
    </div>
  );
}
