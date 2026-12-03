import { Compass } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { cn, Tooltip } from '@motus-ai/seed-sdk/react';
import type { WorkbenchBuildMode } from '../../../shared/agent-runtime';

export type WorkbenchBuildModeToggleProps = {
  value: WorkbenchBuildMode;
  onChange: (mode: WorkbenchBuildMode) => void;
  disabled?: boolean;
  className?: string;
};

export function WorkbenchBuildModeToggle({
  value,
  onChange,
  disabled = false,
  className,
}: WorkbenchBuildModeToggleProps) {
  const { t } = useTranslation();
  const isPlan = value === 'plan';

  return (
    <Tooltip
      content={
        isPlan
          ? t('workbench.buildMode.tooltipActive', '已开启先出方案：先沟通并确认方案再动手，再次点击可关闭')
          : t('workbench.buildMode.tooltip', '开启先出方案（也可输入 /plan）：需求模糊时先提问，列好方案确认后再动手')
      }
      side="top"
    >
      <button
        type="button"
        disabled={disabled}
        aria-pressed={isPlan}
        data-testid="workbench-build-mode-trigger"
        data-build-mode={value}
        onClick={() => {
          if (!disabled) {
            onChange(isPlan ? 'direct' : 'plan');
          }
        }}
        className={cn(
          'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-[12px] font-medium transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/35',
          'disabled:pointer-events-none',
          isPlan
            ? 'text-[#007aff] hover:bg-black/[0.04] disabled:opacity-75 dark:text-[#0a84ff] dark:hover:bg-white/[0.06]'
            : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground disabled:opacity-45',
          className,
        )}
      >
        <Compass className="size-3.5 shrink-0" />
        <span className="truncate">{t('workbench.buildMode.plan', '先出方案')}</span>
      </button>
    </Tooltip>
  );
}
