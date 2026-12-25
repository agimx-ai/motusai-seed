import { Check, CircleStop, Loader2, Maximize2, Pencil, ShieldAlert, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  cn,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  Tooltip,
} from '@motus-ai/seed-sdk/react';
import type { BuiltinAgentPendingCapabilityApproval } from '../../../shared/agent-runtime';
import { resolveSeedLocalizedText } from '../../../shared/plugin-manifest';
import { usePluginToolMeta } from './ai-elements/tool-presentation';

export type CapabilityApprovalDecision = {
  allowed: boolean;
  allowForRun?: boolean;
  feedback?: string;
};

type WorkbenchCapabilityApprovalCardProps = {
  approval: BuiltinAgentPendingCapabilityApproval;
  compact?: boolean;
  embedded?: boolean;
  submitting?: boolean;
  resolvedTheme?: 'light' | 'dark';
  onRespond: (decision: CapabilityApprovalDecision) => void;
  onStop?: () => void;
};

type HumanMetaRow = {
  key: string;
  label: string;
  value: string;
  secondary?: string;
};

type HumanApprovalPreview = {
  metaRows: HumanMetaRow[];
  bodyText: string;
  bodyLabel: string;
};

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

const SKIPPED_TECHNICAL_KEYS = new Set([
  'root_id',
  'prepared_id',
  'account_id',
  'request_id',
  'reply_to_message_id',
  'expected_sha256',
  'expected_hash',
  'timeout_ms',
  'auth_id',
  'session_id',
  'id',
  'uid',
  'create_only',
  'shift',
  'index',
  'element_type',
  'node_path',
  'parent_path',
  'after_path',
  'before_path',
  'second_path',
  'tab_id',
  'ref',
  'clear_first',
  'credential_id',
]);

const BODY_CONTENT_KEYS = ['text', 'body', 'content', 'markdown', 'message', 'summary', 'description', 'note'] as const;

const PATH_KEYS = new Set([
  'document_path',
  'output_path',
  'destination_path',
  'file_path',
  'path',
  'source_path',
  'from_path',
]);

const META_KEY_LABELS_ZH: Record<string, string> = {
  to: '收件人',
  recipients: '收件人',
  cc: '抄送',
  bcc: '密送',
  subject: '主题',
  title: '标题',
  document_path: '文件',
  output_path: '输出文件',
  destination_path: '目标位置',
  file_path: '文件',
  path: '位置',
  source_path: '源文件',
  from_path: '原位置',
  operation: '操作',
  action: '动作',
  room: '会话',
  room_name: '会话',
  channel: '频道',
  target: '对象',
  recipient: '接收人',
  command: '指令',
  cmd: '指令',
  url: '链接',
  folder: '目录',
  directory: '目录',
  find: '查找',
  replace: '替换为',
};

const META_KEY_LABELS_EN: Record<string, string> = {
  to: 'To',
  recipients: 'To',
  cc: 'Cc',
  bcc: 'Bcc',
  subject: 'Subject',
  title: 'Title',
  document_path: 'File',
  output_path: 'Output',
  destination_path: 'Destination',
  file_path: 'File',
  path: 'Location',
  source_path: 'Source',
  from_path: 'From',
  operation: 'Action',
  action: 'Action',
  room: 'Room',
  room_name: 'Room',
  channel: 'Channel',
  target: 'Target',
  recipient: 'Recipient',
  command: 'Command',
  cmd: 'Command',
  url: 'Link',
  folder: 'Folder',
  directory: 'Directory',
  find: 'Find',
  replace: 'Replace with',
};

const OPERATION_LABELS_ZH: Record<string, string> = {
  create: '新建文件',
  add: '追加内容',
  set: '更新内容',
  batch: '写入文档内容',
  remove: '删除内容',
  merge: '套用模板生成',
  move: '移动内容',
  swap: '调整顺序',
  export: '导出文件',
  render: '渲染输出',
  import: '导入内容',
  extract: '提取内容',
  click: '点击按钮',
  double_click: '双击元素',
  fill: '填写表单',
  type: '输入内容',
  select: '选择选项',
  upload: '上传文件',
};

const OPERATION_LABELS_EN: Record<string, string> = {
  create: 'Create file',
  add: 'Append content',
  set: 'Update content',
  batch: 'Write document content',
  remove: 'Remove content',
  merge: 'Merge template',
  move: 'Move content',
  swap: 'Reorder content',
  export: 'Export file',
  render: 'Render output',
  import: 'Import content',
  extract: 'Extract content',
  click: 'Click button',
  double_click: 'Double-click element',
  fill: 'Fill form field',
  type: 'Type text',
  select: 'Select option',
  upload: 'Upload file',
};

const SEND_LIKE_METHOD_RE = /(^|_)(send|reply|forward|post|publish|broadcast|notify|dispatch)($|_)/i;
const DELETE_LIKE_METHOD_RE = /(^|_)(delete|remove|trash|destroy|drop|purge|wipe|revoke|clear)($|_)/i;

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

function normalizeDisplayMultiline(raw: string): string {
  const normalized = raw.replace(/\r\n/g, '\n');
  if (!normalized.includes('\n') && normalized.includes('\\n')) {
    return normalized.replace(/\\n/g, '\n').trim();
  }
  return normalized.trim();
}

function splitFriendlyPath(rawPath: string): { value: string; secondary?: string } {
  const clean = rawPath.trim();
  const sepIdx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  if (sepIdx <= 0 || sepIdx === clean.length - 1) return { value: clean };
  const fileName = clean.slice(sepIdx + 1);
  const dirPart = clean.slice(0, sepIdx);
  return { value: fileName, secondary: dirPart };
}

function formatScalarHumanValue(key: string, val: unknown, isZh: boolean): { value: string; secondary?: string } | null {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) {
    const scalars = val
      .filter((item) => typeof item === 'string' || typeof item === 'number')
      .map((item) => String(item).trim())
      .filter(Boolean);
    if (scalars.length === 0) return null;
    return { value: scalars.join(isZh ? '、' : ', ') };
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if (key === 'operation' || key === 'action') {
      const lower = trimmed.toLowerCase();
      const mapped = (isZh ? OPERATION_LABELS_ZH : OPERATION_LABELS_EN)[lower];
      return { value: mapped ?? trimmed };
    }
    if (PATH_KEYS.has(key)) {
      return splitFriendlyPath(trimmed);
    }
    return { value: trimmed.replace(/\s+/g, ' ') };
  }
  if (typeof val === 'number') return { value: String(val) };
  if (typeof val === 'boolean') return { value: val ? (isZh ? '是' : 'Yes') : isZh ? '否' : 'No' };
  return null;
}

function extractReadableLinesFromStructuredCommands(items: unknown[], isZh: boolean): string {
  const lines: string[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const props =
      rec.properties && typeof rec.properties === 'object' && !Array.isArray(rec.properties)
        ? (rec.properties as Record<string, unknown>)
        : null;
    const textCandidate =
      (typeof props?.text === 'string' && props.text.trim()) ||
      (typeof props?.title === 'string' && props.title.trim()) ||
      (typeof props?.value === 'string' && props.value.trim()) ||
      (typeof rec.text === 'string' && rec.text.trim()) ||
      (typeof rec.content === 'string' && rec.content.trim()) ||
      (typeof rec.newText === 'string' && rec.newText.trim()) ||
      (typeof rec.new_text === 'string' && rec.new_text.trim()) ||
      '';
    if (textCandidate) {
      lines.push(normalizeDisplayMultiline(textCandidate));
      continue;
    }
    if (Array.isArray(rec.rows) && rec.rows.length > 0) {
      lines.push(isZh ? `（包含 ${rec.rows.length} 行表格数据）` : `(${rec.rows.length} table rows)`);
    }
  }
  return lines.join('\n').trim();
}

function extractHumanApprovalPreview(
  args: Record<string, unknown> | undefined,
  isZh: boolean,
): HumanApprovalPreview {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return { metaRows: [], bodyText: '', bodyLabel: isZh ? '内容预览' : 'Preview' };
  }

  const labelMap = isZh ? META_KEY_LABELS_ZH : META_KEY_LABELS_EN;
  const metaRows: HumanMetaRow[] = [];
  let bodyText = '';
  let bodyLabel = isZh ? '内容预览' : 'Preview';
  const consumedKeys = new Set<string>();

  // 1. Extract primary readable body text first so long prose gets the dedicated reading box
  for (const key of BODY_CONTENT_KEYS) {
    const val = args[key];
    if (typeof val === 'string' && val.trim()) {
      bodyText = normalizeDisplayMultiline(val);
      bodyLabel =
        key === 'message' || key === 'body' || key === 'text'
          ? isZh
            ? '正文预览'
            : 'Message preview'
          : isZh
            ? '内容预览'
            : 'Content preview';
      consumedKeys.add(key);
      break;
    }
  }

  // Fallback: extract human-readable text from structured batch_commands / edits arrays
  if (!bodyText) {
    for (const listKey of ['batch_commands', 'edits', 'replacements'] as const) {
      const listVal = args[listKey];
      if (Array.isArray(listVal) && listVal.length > 0) {
        const extracted = extractReadableLinesFromStructuredCommands(listVal, isZh);
        if (extracted) {
          bodyText = extracted;
          bodyLabel = isZh ? '写入内容预览' : 'Content preview';
        }
        consumedKeys.add(listKey);
        break;
      }
    }
  }

  // Fallback: properties.text / properties.title for single-item document edits
  if (!bodyText && args.properties && typeof args.properties === 'object' && !Array.isArray(args.properties)) {
    const props = args.properties as Record<string, unknown>;
    const candidate =
      (typeof props.text === 'string' && props.text.trim()) ||
      (typeof props.title === 'string' && props.title.trim()) ||
      (typeof props.value === 'string' && props.value.trim()) ||
      '';
    if (candidate) {
      bodyText = normalizeDisplayMultiline(candidate);
      bodyLabel = isZh ? '写入内容预览' : 'Content preview';
    }
    consumedKeys.add('properties');
  }

  // 2. Ordered well-known human metadata rows
  const preferredOrder = [
    'to',
    'recipients',
    'cc',
    'bcc',
    'room_name',
    'room',
    'channel',
    'target',
    'recipient',
    'subject',
    'title',
    'operation',
    'document_path',
    'output_path',
    'destination_path',
    'file_path',
    'path',
    'source_path',
    'from_path',
    'folder',
    'directory',
    'url',
    'command',
    'cmd',
    'find',
    'replace',
  ];

  for (const key of preferredOrder) {
    if (consumedKeys.has(key) || SKIPPED_TECHNICAL_KEYS.has(key)) continue;
    if (!(key in args)) continue;
    const formatted = formatScalarHumanValue(key, args[key], isZh);
    if (!formatted) continue;
    // If a "command" is multi-line or long, display it cleanly in the body box instead of cramping a meta row
    if ((key === 'command' || key === 'cmd') && !bodyText && (formatted.value.length > 72 || String(args[key]).includes('\n'))) {
      bodyText = normalizeDisplayMultiline(String(args[key]));
      bodyLabel = isZh ? '执行内容' : 'Command';
      consumedKeys.add(key);
      continue;
    }
    metaRows.push({
      key,
      label: labelMap[key] ?? key,
      value: formatted.value,
      ...(formatted.secondary ? { secondary: formatted.secondary } : {}),
    });
    consumedKeys.add(key);
  }

  // 3. Any remaining non-technical short scalar fields (up to 3 extra, avoiding internal noise)
  let extraCount = 0;
  for (const [key, val] of Object.entries(args)) {
    if (extraCount >= 3) break;
    if (consumedKeys.has(key) || SKIPPED_TECHNICAL_KEYS.has(key)) continue;
    if (key.endsWith('_id') || key.endsWith('_sha256') || key.endsWith('_hash')) continue;
    const formatted = formatScalarHumanValue(key, val, isZh);
    if (!formatted) continue;
    if (!bodyText && formatted.value.length > 100) {
      bodyText = normalizeDisplayMultiline(String(val));
      consumedKeys.add(key);
      continue;
    }
    const cleanLabel = labelMap[key] ?? key.replace(/_/g, ' ');
    metaRows.push({
      key,
      label: cleanLabel,
      value: formatted.value.length > 140 ? `${formatted.value.slice(0, 139)}…` : formatted.value,
    });
    consumedKeys.add(key);
    extraCount += 1;
  }

  return { metaRows, bodyText, bodyLabel };
}

/**
 * Shared human-first capability approval card used across Personal Agent Home and
 * Workbench Business Copilot whenever a write or control action awaits user sign-off.
 */
export function WorkbenchCapabilityApprovalCard({
  approval,
  compact = false,
  embedded = false,
  submitting = false,
  resolvedTheme,
  onRespond,
  onStop,
}: WorkbenchCapabilityApprovalCardProps) {
  const { t, i18n } = useTranslation();
  const { pluginIconsById } = usePluginToolMeta();
  const locale = i18n.language || 'zh-CN';
  const isZh = !locale.toLowerCase().startsWith('en');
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

  const [reviseOpen, setReviseOpen] = useState(false);
  const [reviseDraft, setReviseDraft] = useState('');
  const [fullPreviewOpen, setFullPreviewOpen] = useState(false);
  const reviseInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setReviseOpen(false);
    setReviseDraft('');
    setFullPreviewOpen(false);
  }, [approval.id]);

  useEffect(() => {
    if (reviseOpen) {
      reviseInputRef.current?.focus();
    }
  }, [reviseOpen]);

  const preview = useMemo(
    () => extractHumanApprovalPreview(approval.arguments, isZh),
    [approval.arguments, isZh],
  );

  const riskTier = approval.risk_tier ?? (approval.risk === 'control' ? 'control' : 'write');
  const isControl = riskTier === 'control';
  const isExternal = riskTier === 'external';
  const isHighRisk = isControl || isExternal;
  const allowForRunEligible = approval.allow_for_run_eligible === true && !isHighRisk;
  const queuedCount = typeof approval.queued_count === 'number' && approval.queued_count > 0 ? approval.queued_count : 0;

  const isSendLike = isExternal && SEND_LIKE_METHOD_RE.test(approval.method);
  const isDeleteLike = DELETE_LIKE_METHOD_RE.test(approval.method);

  const primaryConfirmLabel = isSendLike
    ? t('workbench.approval.confirmSend', isZh ? '确认发送' : 'Send')
    : isDeleteLike
      ? t('workbench.approval.confirmDelete', isZh ? '确认删除' : 'Delete')
      : t('workbench.approval.confirmExecute', isZh ? '确认执行' : 'Confirm');

  const warmSubtitle = isControl
    ? t('workbench.approval.subtitleControl', isZh ? '此操作涉及系统控制，确认无误后再继续' : 'This runs a system-level action. Confirm before proceeding.')
    : isExternal
      ? t('workbench.approval.subtitleExternal', isZh ? '确认后将直接生效且无法撤回，先帮你核对一遍' : 'This takes effect externally and cannot be undone.')
      : t('workbench.approval.subtitleWrite', isZh ? '先给你确认一下内容，没问题我就继续' : 'Please review before I proceed.');

  const bodyLineCount = preview.bodyText ? preview.bodyText.split('\n').length : 0;
  const isLongBody = preview.bodyText.length > 260 || bodyLineCount > 7;

  const handleSubmitRevision = () => {
    const clean = reviseDraft.trim();
    if (!clean || submitting) return;
    onRespond({ allowed: false, feedback: clean });
  };

  const keyHandlerRef = useRef<(event: KeyboardEvent) => void>(() => {});
  keyHandlerRef.current = (event: KeyboardEvent) => {
    if (submitting || event.defaultPrevented || event.isComposing) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (fullPreviewOpen || hasOpenModalDialog()) return;
    if (reviseOpen) return;
    if (isInteractiveOrEditableKeyboardTarget(event.target)) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      onRespond({ allowed: false });
      return;
    }

    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      onRespond({ allowed: true });
    }
  };

  useEffect(() => {
    const listener = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  return (
    <>
      <div
        role="region"
        aria-label={t('workbench.approval.defaultAria', isZh ? '需要你确认这一步' : 'Action confirmation required')}
        data-slot="workbench-capability-approval-card"
        className={cn(
          'flex flex-col',
          embedded
            ? 'px-4 py-3.5'
            : cn(
                'rounded-2xl border bg-card shadow-[var(--overlay-shadow)]',
                isHighRisk
                  ? 'border-amber-500/30 dark:border-amber-400/25'
                  : 'border-black/[0.08] dark:border-white/[0.1]',
                compact ? 'p-3' : 'p-4',
              ),
        )}
      >
        {/* Header: Warm Human Title + Subtle Risk/Queue Pills */}
        <div className="mb-2.5 flex items-start justify-between gap-2.5">
          <div className="flex min-w-0 items-start gap-2.5">
            {pluginIconSrc ? (
              <img
                src={pluginIconSrc}
                alt=""
                aria-hidden="true"
                className="mt-0.5 size-5 shrink-0 rounded-[5px] object-contain"
              />
            ) : (
              <span
                aria-hidden="true"
                className={cn(
                  'mt-0.5 grid size-5 shrink-0 place-items-center rounded-[6px]',
                  isControl
                    ? 'bg-red-500/12 text-red-600 dark:bg-red-500/18 dark:text-red-400'
                    : isExternal
                      ? 'bg-amber-500/14 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300'
                      : 'bg-foreground/[0.07] text-foreground/80 dark:bg-white/[0.1]',
                )}
              >
                {isHighRisk ? <ShieldAlert size={13} /> : <Sparkles size={12.5} />}
              </span>
            )}
            <div className="min-w-0">
              <div
                className={cn(
                  'truncate font-semibold leading-snug text-foreground',
                  compact ? 'text-[13px]' : 'text-[14px]',
                )}
              >
                {localizedActionName}
              </div>
              <div className="mt-0.5 text-[11.5px] leading-snug text-muted-foreground">
                {warmSubtitle}
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {queuedCount > 0 && (
              <span
                data-slot="approval-queued-badge"
                className="rounded-full bg-muted px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground"
              >
                {isZh ? `还有 ${queuedCount} 项` : `+${queuedCount} more`}
              </span>
            )}
            {isHighRisk && (
              <span
                data-slot="approval-risk-badge"
                className={cn(
                  'rounded-full px-2 py-0.5 text-[10.5px] font-medium',
                  isControl
                    ? 'bg-red-500/10 text-red-600 dark:bg-red-500/18 dark:text-red-400'
                    : 'bg-amber-500/12 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300',
                )}
              >
                {isControl
                  ? t('workbench.approval.riskControl', isZh ? '系统操作' : 'System control')
                  : t('workbench.approval.riskExternal', isZh ? '不可撤回' : 'External')}
              </span>
            )}
          </div>
        </div>

        {/* Structured Human Preview (Zero JSON, Zero Technical Params, Zero Horizontal Scroll) */}
        {(preview.metaRows.length > 0 || preview.bodyText) && (
          <div
            data-slot="approval-human-preview"
            className="mb-3 overflow-hidden rounded-xl border border-border/55 bg-muted/35 dark:border-white/[0.08] dark:bg-white/[0.035]"
          >
            {preview.metaRows.length > 0 && (
              <dl
                className={cn(
                  'space-y-1.5 px-3 py-2.5 text-[12px]',
                  preview.bodyText && 'border-b border-border/50 dark:border-white/[0.07]',
                )}
              >
                {preview.metaRows.map((row) => (
                  <div key={row.key} className="flex items-baseline gap-2.5 leading-snug">
                    <dt className="w-[52px] shrink-0 text-[11.5px] font-medium text-muted-foreground">
                      {row.label}
                    </dt>
                    <dd className="min-w-0 flex-1 break-words text-foreground/95">
                      <span className="font-medium">{row.value}</span>
                      {row.secondary && (
                        <span className="ml-1.5 break-all text-[11px] font-normal text-muted-foreground/80">
                          {row.secondary}
                        </span>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            )}

            {preview.bodyText && (
              <div className="px-3 py-2.5">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {preview.bodyLabel}
                  </span>
                  {isLongBody && (
                    <button
                      type="button"
                      onClick={() => setFullPreviewOpen(true)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <Maximize2 size={10.5} />
                      <span>{isZh ? '展开全文' : 'Full preview'}</span>
                    </button>
                  )}
                </div>
                <div
                  data-slot="approval-body-preview"
                  className={cn(
                    'overflow-x-hidden overflow-y-auto whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-foreground/90 select-text',
                    compact ? 'max-h-[180px]' : 'max-h-[240px]',
                  )}
                >
                  {preview.bodyText}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Inline 1-Line Revision Input (Shown Only When User Clicks "改一下") */}
        {reviseOpen && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              handleSubmitRevision();
            }}
            className="mb-2.5 flex items-center gap-1.5 rounded-xl border border-foreground/20 bg-background/90 px-2.5 py-1.5 shadow-xs transition-colors focus-within:border-foreground/40 dark:bg-white/[0.04]"
          >
            <input
              ref={reviseInputRef}
              type="text"
              disabled={submitting}
              value={reviseDraft}
              onChange={(event) => setReviseDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  setReviseOpen(false);
                  setReviseDraft('');
                }
              }}
              placeholder={
                isZh
                  ? '告诉小黑想怎么改，比如：语气柔和点、补充截止日期…'
                  : 'Tell me what to change before running…'
              }
              aria-label={isZh ? '修改意见' : 'Revision note'}
              className="h-7 min-w-0 flex-1 bg-transparent text-[12.5px] text-foreground outline-none placeholder:text-muted-foreground/75"
            />
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setReviseOpen(false);
                setReviseDraft('');
              }}
              className="grid size-6 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
              aria-label={isZh ? '收起修改框' : 'Close revision input'}
            >
              <X size={13} />
            </button>
            <button
              type="submit"
              disabled={submitting || !reviseDraft.trim()}
              className="inline-flex h-7 shrink-0 cursor-pointer items-center rounded-lg bg-foreground px-2.5 text-[11.5px] font-medium text-background transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-35"
            >
              {isZh ? '发给小黑改' : 'Revise'}
            </button>
          </form>
        )}

        {/* Sticky Minimalist Human Action Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div>
            {onStop && (
              <Tooltip content={t('workbench.approval.stopTooltip', isZh ? '停止本次任务' : 'Stop this run')} side="top">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onStop}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-full px-2 py-1 text-[11.5px] font-medium text-destructive/85 transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-45"
                >
                  <CircleStop size={12} />
                  {t('workbench.question.stop', isZh ? '停止' : 'Stop')}
                </button>
              </Tooltip>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-end gap-1.5">
            <button
              type="button"
              disabled={submitting}
              onClick={() => onRespond({ allowed: false })}
              className="inline-flex h-[30px] cursor-pointer items-center rounded-full px-2.5 text-[12px] font-medium text-muted-foreground transition-colors hover:bg-muted/80 hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
            >
              {t('workbench.approval.cancelWait', isZh ? '先等等' : 'Not now')}
            </button>

            <button
              type="button"
              disabled={submitting}
              onClick={() => setReviseOpen((prev) => !prev)}
              aria-expanded={reviseOpen}
              className={cn(
                'inline-flex h-[30px] cursor-pointer items-center gap-1 rounded-full border px-2.5 text-[12px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-40',
                reviseOpen
                  ? 'border-foreground/30 bg-muted/90 text-foreground'
                  : 'border-border/80 bg-background/80 text-foreground/85 hover:bg-muted/70 hover:text-foreground',
              )}
            >
              <Pencil size={11} />
              <span>{t('workbench.approval.revise', isZh ? '改一下' : 'Revise')}</span>
            </button>

            {allowForRunEligible && (
              <button
                type="button"
                disabled={submitting}
                onClick={() => onRespond({ allowed: true, allowForRun: true })}
                className="inline-flex h-[30px] cursor-pointer items-center rounded-full border border-border/80 bg-background/80 px-2.5 text-[12px] font-medium text-foreground/90 transition-colors hover:bg-muted/75 hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
              >
                {t('workbench.approval.allowForRun', isZh ? '本轮都交给你' : 'Trust for this task')}
              </button>
            )}

            <button
              type="button"
              disabled={submitting}
              onClick={() => onRespond({ allowed: true })}
              className="inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[12px] font-medium text-background shadow-xs transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-35"
            >
              {submitting ? <Loader2 size={12} className="animate-spin" /> : <Check size={12} />}
              <span>
                {submitting
                  ? t('workbench.approval.submitting', isZh ? '处理中…' : 'Working…')
                  : primaryConfirmLabel}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Full-Text Reading Modal for Long Emails / Documents */}
      <DialogRoot open={fullPreviewOpen} onOpenChange={setFullPreviewOpen}>
        <DialogContent
          hideClose
          className="flex max-h-[82vh] max-w-[640px] flex-col gap-0 overflow-hidden p-0"
        >
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-border/65 px-5 py-4">
            <div className="min-w-0">
              <DialogTitle className="m-0 truncate text-[15px] font-semibold text-foreground">
                {localizedActionName}
              </DialogTitle>
              <DialogDescription className="m-0 mt-0.5 text-[12px] text-muted-foreground">
                {warmSubtitle}
              </DialogDescription>
            </div>
            <button
              type="button"
              aria-label={isZh ? '关闭预览' : 'Close preview'}
              onClick={() => setFullPreviewOpen(false)}
              className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <X size={15} />
            </button>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {preview.metaRows.length > 0 && (
              <dl className="mb-3.5 space-y-1.5 rounded-xl bg-muted/40 px-3.5 py-2.5 text-[12.5px] dark:bg-white/[0.04]">
                {preview.metaRows.map((row) => (
                  <div key={row.key} className="flex items-baseline gap-3">
                    <dt className="w-[56px] shrink-0 text-[12px] font-medium text-muted-foreground">
                      {row.label}
                    </dt>
                    <dd className="min-w-0 flex-1 break-words text-foreground">
                      <span className="font-medium">{row.value}</span>
                      {row.secondary && (
                        <span className="ml-1.5 break-all text-[11.5px] font-normal text-muted-foreground">
                          {row.secondary}
                        </span>
                      )}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            <div className="whitespace-pre-wrap break-words text-[13.5px] leading-relaxed text-foreground/95 select-text">
              {preview.bodyText}
            </div>
          </div>

          <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border/65 px-5 py-3.5">
            <button
              type="button"
              onClick={() => setFullPreviewOpen(false)}
              className="inline-flex h-8 cursor-pointer items-center rounded-full border border-border/80 px-3.5 text-[12.5px] font-medium text-foreground transition-colors hover:bg-muted"
            >
              {isZh ? '返回卡片' : 'Close'}
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                setFullPreviewOpen(false);
                onRespond({ allowed: true });
              }}
              className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-4 text-[12.5px] font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <Check size={13} />
              <span>{primaryConfirmLabel}</span>
            </button>
          </footer>
        </DialogContent>
      </DialogRoot>
    </>
  );
}
