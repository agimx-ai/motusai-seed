import { Check, CircleStop, Loader2, ShieldAlert, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn, Tooltip } from '@motus-ai/seed-sdk/react';
import type { BuiltinAgentPendingCapabilityApproval } from '../../../shared/agent-runtime';
import { resolveSeedLocalizedText } from '../../../shared/plugin-manifest';
import { usePluginToolMeta } from './ai-elements/tool-presentation';

type WorkbenchCapabilityApprovalCardProps = {
  approval: BuiltinAgentPendingCapabilityApproval;
  compact?: boolean;
  submitting?: boolean;
  resolvedTheme?: 'light' | 'dark';
  onRespond: (allowed: boolean) => void;
  onStop?: () => void;
};

const MAX_ARGUMENT_ENTRIES = 8;
const MAX_ARGUMENT_VALUE_CHARS = 180;

const INTERACTIVE_KEYBOARD_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT', 'BUTTON', 'A', 'SUMMARY']);
const INTERACTIVE_KEYBOARD_ROLES = new Set([
  'button',
  'link',
  'menuitem',
  'option',
  'tab',
  'checkbox',
  'radio',
  'switch',
]);

function isInteractiveOrEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (INTERACTIVE_KEYBOARD_TAGS.has(target.tagName)) return true;
  if (target.isContentEditable) return true;
  const role = target.getAttribute('role')?.toLowerCase();
  if (role && INTERACTIVE_KEYBOARD_ROLES.has(role)) return true;
  return Boolean(
    target.closest(
      '[contenteditable="true"], button, a, summary, [role="button"], [role="link"], [role="menuitem"], [role="option"]',
    ),
  );
}

function hasOpenModalDialog(): boolean {
  if (typeof document === 'undefined') return false;
  return Boolean(document.querySelector('[role="dialog"], [role="alertdialog"], [aria-modal="true"]'));
}

function formatApprovalArgumentValue(value: unknown): string {
  let raw: string;
  if (value === null || value === undefined) {
    raw = String(value);
  } else if (typeof value === 'string') {
    raw = value;
  } else if (typeof value === 'number' || typeof value === 'boolean') {
    raw = String(value);
  } else {
    try {
      raw = JSON.stringify(value);
    } catch {
      raw = String(value);
    }
  }
  const singleLine = raw.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= MAX_ARGUMENT_VALUE_CHARS) return singleLine;
  return `${singleLine.slice(0, MAX_ARGUMENT_VALUE_CHARS - 1)}…`;
}

/**
 * Interactive one-time plugin capability approval card rendered in the Business Copilot
 * footer slot whenever a write or control plugin tool call awaits user authorization.
 */
export function WorkbenchCapabilityApprovalCard({
  approval,
  compact = false,
  submitting = false,
  resolvedTheme,
  onRespond,
  onStop,
}: WorkbenchCapabilityApprovalCardProps) {
  const { t, i18n } = useTranslation();
  const { pluginIconsById } = usePluginToolMeta();
  const locale = i18n.language || 'zh-CN';
  const effectiveTheme =
    resolvedTheme ??
    (typeof document !== 'undefined' && document.documentElement.classList.contains('dark') ? 'dark' : 'light');

  const pluginIcon = approval.provider_plugin_id ? pluginIconsById?.[approval.provider_plugin_id] : undefined;
  const pluginIconSrc =
    effectiveTheme === 'dark' ? (pluginIcon?.dark ?? pluginIcon?.light) : (pluginIcon?.light ?? pluginIcon?.dark);

  const localizedActionName = useMemo(() => {
    const fromLocalized = approval.display_name ? resolveSeedLocalizedText(approval.display_name, locale, '').trim() : '';
    return fromLocalized || approval.method_label || approval.method;
  }, [approval.display_name, approval.method, approval.method_label, locale]);

  const [argumentsExpanded, setArgumentsExpanded] = useState(false);

  useEffect(() => {
    setArgumentsExpanded(false);
  }, [approval.id]);

  const allArgumentEntries = useMemo(() => {
    if (!approval.arguments || typeof approval.arguments !== 'object' || Array.isArray(approval.arguments)) {
      return [];
    }
    return Object.entries(approval.arguments);
  }, [approval.arguments]);

  const totalArgumentCount = allArgumentEntries.length;
  const argumentEntries = useMemo(
    () => (argumentsExpanded ? allArgumentEntries : allArgumentEntries.slice(0, MAX_ARGUMENT_ENTRIES)),
    [allArgumentEntries, argumentsExpanded],
  );

  const isControl = approval.risk === 'control';

  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (event: KeyboardEvent) => {
    if (submitting || event.defaultPrevented || event.isComposing) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (hasOpenModalDialog()) return;
    if (isInteractiveOrEditableKeyboardTarget(event.target)) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      onRespond(false);
      return;
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      onRespond(true);
    }
  };

  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  return (
    <div
      role="region"
      aria-label={t('workbench.approval.defaultAria', '需要确认插件操作权限')}
      data-slot="workbench-capability-approval-card"
      className={cn(
        'rounded-2xl border border-black/[0.08] bg-card shadow-[var(--overlay-shadow)] dark:border-white/[0.1]',
        compact ? 'p-3' : 'p-4',
      )}
    >
      <div className="mb-2 flex items-start justify-between gap-2.5">
        <div className="flex min-w-0 items-center gap-2">
          {pluginIconSrc ? (
            <img
              src={pluginIconSrc}
              alt=""
              aria-hidden="true"
              className="size-5 shrink-0 rounded-[5px] object-contain"
            />
          ) : (
            <span
              aria-hidden="true"
              className={cn(
                'grid size-5 shrink-0 place-items-center rounded-[6px]',
                isControl
                  ? 'bg-red-500/12 text-red-600 dark:bg-red-500/18 dark:text-red-400'
                  : 'bg-amber-500/12 text-amber-600 dark:bg-amber-500/18 dark:text-amber-400',
              )}
            >
              <ShieldAlert size={13} />
            </span>
          )}
          <div className="min-w-0">
            <div
              className={cn(
                'truncate font-semibold leading-snug text-foreground',
                compact ? 'text-[13px]' : 'text-[13.5px]',
              )}
            >
              {localizedActionName}
            </div>
            {approval.capability_label && approval.capability_label !== localizedActionName && (
              <div className="truncate text-[11px] text-muted-foreground/85">{approval.capability_label}</div>
            )}
          </div>
        </div>
        <span
          data-slot="approval-risk-badge"
          className={cn(
            'shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-medium',
            isControl
              ? 'bg-red-500/10 text-red-600 dark:bg-red-500/18 dark:text-red-400'
              : 'bg-amber-500/12 text-amber-700 dark:bg-amber-500/18 dark:text-amber-300',
          )}
        >
          {isControl
            ? t('workbench.approval.riskControl', '系统控制')
            : t('workbench.approval.riskWrite', '写入操作')}
        </span>
      </div>

      {argumentEntries.length > 0 && (
        <div
          data-slot="approval-arguments"
          className="mb-2.5 max-h-[140px] overflow-y-auto rounded-xl bg-black/[0.03] px-2.5 py-2 text-[11.5px] dark:bg-white/[0.04]"
        >
          <div className="mb-1 text-[10.5px] font-medium text-muted-foreground/75">
            {t('workbench.approval.argumentsLabel', '本次调用参数')}
          </div>
          <dl className="space-y-1">
            {argumentEntries.map(([key, val]) => (
              <div key={key} className="flex items-baseline gap-2 leading-snug">
                <dt className="shrink-0 font-mono text-[11px] text-muted-foreground">{key}:</dt>
                <dd className="min-w-0 flex-1 break-all text-foreground/90">
                  {formatApprovalArgumentValue(val)}
                </dd>
              </div>
            ))}
          </dl>
          {totalArgumentCount > MAX_ARGUMENT_ENTRIES && (
            <button
              type="button"
              onClick={() => setArgumentsExpanded((prev) => !prev)}
              className="mt-1 cursor-pointer text-[10.5px] font-medium text-primary/85 transition-colors hover:text-primary"
            >
              {argumentsExpanded
                ? t('workbench.approval.collapseArguments', '收起多余参数')
                : t('workbench.approval.expandArguments', {
                    count: totalArgumentCount - MAX_ARGUMENT_ENTRIES,
                    defaultValue: `展开查看其余 ${totalArgumentCount - MAX_ARGUMENT_ENTRIES} 项参数`,
                  })}
            </button>
          )}
        </div>
      )}

      <div className="mt-2.5 flex items-center justify-between gap-2 pt-0.5">
        <div>
          {onStop && (
            <Tooltip content={t('workbench.approval.stopTooltip', '停止本次运行')} side="top">
              <button
                type="button"
                disabled={submitting}
                onClick={onStop}
                className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-1 text-[11.5px] font-medium text-destructive/85 transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-45"
              >
                <CircleStop size={12} />
                {t('workbench.question.stop', '停止')}
              </button>
            </Tooltip>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={submitting}
            onClick={() => onRespond(false)}
            className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-1 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
          >
            <X size={12.5} />
            {t('workbench.approval.deny', '拒绝')}
          </button>

          <button
            type="button"
            disabled={submitting}
            onClick={() => onRespond(true)}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-[12px] font-medium text-primary-foreground shadow-sm transition-all hover:opacity-92 disabled:pointer-events-none disabled:opacity-35"
          >
            {submitting ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
            <span>
              {submitting
                ? t('workbench.approval.submitting', '处理中…')
                : t('workbench.approval.allowOnce', '允许一次')}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
