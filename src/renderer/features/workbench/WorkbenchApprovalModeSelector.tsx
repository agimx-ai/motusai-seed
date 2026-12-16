import { Check, Info, Lock, Shield, ShieldAlert } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn, Popover, PopoverContent, PopoverTrigger, Tooltip } from '@motus-ai/seed-sdk/react';
import type { BuiltinAgentApprovalMode } from '../../../shared/agent-runtime';

type WorkbenchApprovalModeSelectorProps = {
  value: BuiltinAgentApprovalMode;
  defaultMode: BuiltinAgentApprovalMode;
  disabled?: boolean;
  onChange: (mode: BuiltinAgentApprovalMode) => void;
};

const APPROVAL_OPTIONS: Array<{
  value: BuiltinAgentApprovalMode;
  labelKey: string;
  fallbackLabel: string;
  descKey: string;
  fallbackDesc: string;
  Icon: typeof Lock;
}> = [
  {
    value: 'request_approval',
    labelKey: 'workbench.approval.modeRequestApproval',
    fallbackLabel: '请求确认',
    descKey: 'workbench.approval.modeRequestApprovalDesc',
    fallbackDesc: '写入与系统控制操作前先询问你',
    Icon: Lock,
  },
  {
    value: 'auto_write',
    labelKey: 'workbench.approval.modeAutoWrite',
    fallbackLabel: '智能自动',
    descKey: 'workbench.approval.modeAutoWriteDesc',
    fallbackDesc: '写入自动执行，系统控制仍需确认',
    Icon: Shield,
  },
  {
    value: 'full_access',
    labelKey: 'workbench.approval.modeFullAccess',
    fallbackLabel: '完全放行',
    descKey: 'workbench.approval.modeFullAccessDesc',
    fallbackDesc: '所有操作直接执行，不再弹出确认',
    Icon: ShieldAlert,
  },
];

/**
 * Compact footer selector inside Business Copilot PromptComposer allowing users to override
 * plugin capability authorization mode for the current conversation only.
 */
export function WorkbenchApprovalModeSelector({
  value,
  defaultMode,
  disabled = false,
  onChange,
}: WorkbenchApprovalModeSelectorProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);

  const activeOption = APPROVAL_OPTIONS.find((item) => item.value === value) ?? APPROVAL_OPTIONS[0]!;
  const ActiveIcon = activeOption.Icon;
  const activeLabel = t(activeOption.labelKey, activeOption.fallbackLabel);
  const fromSettingsSuffix =
    value === defaultMode ? ` (${t('workbench.approval.fromSettings', '来自设置')})` : '';
  const triggerTooltip = `${t('workbench.approval.thisConversation', '当前会话')} · ${activeLabel}${fromSettingsSuffix}`;

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip content={triggerTooltip} side="top">
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={disabled}
            data-slot="workbench-approval-mode-trigger"
            data-mode={value}
            aria-label={t('workbench.approval.triggerAria', {
              mode: activeLabel,
              defaultValue: `切换当前会话授权模式（当前：${activeLabel}）`,
            })}
            aria-expanded={open}
            className={cn(
              'grid size-7 shrink-0 cursor-pointer place-items-center rounded-full transition-colors disabled:pointer-events-none disabled:opacity-40',
              value === 'full_access'
                ? 'bg-amber-500/12 text-amber-600 hover:bg-amber-500/18 dark:bg-amber-500/16 dark:text-amber-400 dark:hover:bg-amber-500/24'
                : value === 'auto_write'
                  ? 'bg-[#007aff]/10 text-[#007aff] hover:bg-[#007aff]/16 dark:bg-[#0a84ff]/16 dark:text-[#60a5fa] dark:hover:bg-[#0a84ff]/24'
                  : 'text-black/45 hover:bg-black/[0.05] hover:text-black/75 dark:text-white/45 dark:hover:bg-white/[0.07] dark:hover:text-white/80',
            )}
          >
            <ActiveIcon className="size-4" strokeWidth={1.85} />
          </button>
        </PopoverTrigger>
      </Tooltip>

      <PopoverContent
        align="start"
        side="top"
        sideOffset={6}
        data-slot="workbench-approval-mode-popover"
        className="z-[70] w-[248px] max-w-[calc(100vw-2rem)] rounded-xl border border-black/[0.08] bg-popover/98 p-1 text-popover-foreground shadow-[var(--overlay-shadow)] backdrop-blur-xl dark:border-white/[0.1]"
      >
        <div className="flex items-center gap-1 px-2 pt-1 pb-0.5 text-[11px] font-medium text-muted-foreground">
          <span>{t('workbench.approval.thisConversation', '当前会话')}</span>
          <Tooltip
            content={t(
              'workbench.approval.thisConversationHint',
              '仅对当前会话生效；新建会话或重启客户端后将恢复 Agent 设置中的默认权限',
            )}
            side="top"
          >
            <span
              aria-label={t(
                'workbench.approval.thisConversationHint',
                '仅对当前会话生效；新建会话或重启客户端后将恢复 Agent 设置中的默认权限',
              )}
              className="inline-flex size-3.5 cursor-help items-center justify-center rounded-full text-muted-foreground/75 transition-colors hover:text-foreground"
            >
              <Info className="size-3" />
            </span>
          </Tooltip>
        </div>

        <div role="menu" aria-label={t('workbench.approval.thisConversation', '当前会话')} className="space-y-0.5">
          {APPROVAL_OPTIONS.map((option) => {
            const OptionIcon = option.Icon;
            const selected = option.value === value;
            const isDefaultFromSettings = option.value === defaultMode;
            const isFullAccess = option.value === 'full_access';
            return (
              <button
                key={option.value}
                type="button"
                role="menuitemradio"
                aria-checked={selected}
                data-slot="workbench-approval-mode-option"
                data-mode={option.value}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
                className={cn(
                  'flex w-full cursor-pointer items-start gap-2 rounded-lg px-2 py-1.5 text-left transition-colors',
                  selected
                    ? 'bg-black/[0.045] dark:bg-white/[0.07]'
                    : 'hover:bg-black/[0.035] dark:hover:bg-white/[0.05]',
                )}
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    'mt-[1px] grid size-4 shrink-0 place-items-center',
                    isFullAccess && selected
                      ? 'text-amber-600 dark:text-amber-400'
                      : option.value === 'auto_write' && selected
                        ? 'text-[#007aff] dark:text-[#60a5fa]'
                        : 'text-foreground/75',
                  )}
                >
                  <OptionIcon className="size-3.5" strokeWidth={1.85} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[12px] font-medium leading-tight text-foreground">
                      {t(option.labelKey, option.fallbackLabel)}
                    </span>
                    {isDefaultFromSettings && (
                      <span
                        data-slot="workbench-approval-from-settings"
                        className="inline-flex items-center rounded-full bg-black/[0.055] px-1.5 py-[2px] text-[10px] font-normal leading-none text-muted-foreground dark:bg-white/[0.08]"
                      >
                        {t('workbench.approval.fromSettings', '来自设置')}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] leading-[1.35] text-muted-foreground">
                    {t(option.descKey, option.fallbackDesc)}
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className={cn(
                    'mt-0.5 flex size-3.5 shrink-0 items-center justify-center',
                    selected ? 'text-foreground opacity-100' : 'opacity-0',
                  )}
                >
                  <Check className="size-3.5" strokeWidth={2.2} />
                </span>
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
