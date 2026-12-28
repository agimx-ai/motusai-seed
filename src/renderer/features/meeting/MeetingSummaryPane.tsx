import { toast } from '@motus-ai/seed-sdk';
import { Tooltip } from '@motus-ai/seed-sdk/react';
import {
  AlertCircle,
  BookmarkPlus,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  FolderSearch,
  GitBranch,
  List,
  Loader2,
  Plug,
  RefreshCw,
  Settings,
  Sparkles,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { getLiquidGlassFloatingStyle, useResolvedGlassAppearance } from '../../components/LiquidGlass';
import { copyTextToClipboard } from '../../lib/clipboard';
import { userFacingErrorMessage } from '../../lib/errors';
import type {
  MeetingDetail,
  MeetingExporterTarget,
  MeetingExportRecord,
  MeetingSummary,
} from '../../../shared/meeting';

export function resolveActiveExportTarget(
  exportsList: MeetingExportRecord[],
  availableExporters: MeetingExporterTarget[],
  globalPreferred: string,
): string {
  const isUsable = (key: string) =>
    key === 'markdown' || availableExporters.some((item) => item.target_key === key);

  // exportsList is ordered by exported_at DESC from the store.
  const latestSucceeded = exportsList.find((item) => item.status === 'succeeded' && isUsable(item.target_key));
  if (latestSucceeded) return latestSucceeded.target_key;

  const latestAttempt = exportsList.find((item) => isUsable(item.target_key));
  if (latestAttempt) return latestAttempt.target_key;

  if (globalPreferred && isUsable(globalPreferred)) return globalPreferred;
  return 'markdown';
}

function formatClipboardTime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  if (hours > 0) {
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function buildCopyText(detail: MeetingDetail): string {
  const lines: string[] = [`# ${detail.meeting.title.trim() || '未命名面聊'}`, ''];
  const summary = detail.meeting.summary;
  if (summary) {
    lines.push('## 智能总结', '');
    if (summary.overview.trim()) lines.push(summary.overview.trim(), '');
    for (const topic of summary.topics) {
      if (!topic.heading.trim()) continue;
      lines.push(`### ${topic.heading.trim()}`, '');
      for (const item of topic.items) {
        const label = item.label.trim();
        const body = item.detail.trim();
        if (label && body) lines.push(`- **${label}**：${body}`);
        else if (label || body) lines.push(`- ${label || body}`);
      }
      lines.push('');
    }
    if (summary.action_items.length > 0) {
      lines.push('### 待办事项', '');
      for (const action of summary.action_items) {
        const check = action.done ? 'x' : ' ';
        const owner = action.owner?.trim() ? ` (${action.owner.trim()})` : '';
        lines.push(`- [${check}] ${action.text.trim()}${owner}`);
      }
      lines.push('');
    }
  }
  if (detail.segments.length > 0) {
    lines.push('## 逐字转写', '');
    for (const seg of detail.segments) {
      lines.push(`**${seg.speaker_name}** · \`${formatClipboardTime(seg.start_ms)}\``);
      lines.push(seg.text.trim());
      if (seg.translated_text?.trim()) lines.push(`> ${seg.translated_text.trim()}`);
      lines.push('');
    }
  }
  return lines.join('\n').trimEnd();
}

type MeetingSummaryPaneProps = {
  detail: MeetingDetail;
  summarizing: boolean;
  readOnly?: boolean;
  onSaveToLocal?: () => void;
  savingToLocal?: boolean;
  exporters: MeetingExporterTarget[];
  exportingTargetKey: string | null;
  preferredExportTarget: string;
  onUpdateSummary: (summary: MeetingSummary) => void;
  onGenerateSummary: () => void;
  onExportToPlugin: (targetKey: string) => void;
  onExportMarkdown: () => void;
  onSelectExportTarget?: (target: string) => void;
  onOpenExternalUrl: (url: string) => void;
  onRevealFile: (path: string) => void;
  onOpenPlugin: (pluginId?: string) => void;
};

export function MeetingSummaryPane({
  detail,
  summarizing,
  readOnly = false,
  onSaveToLocal,
  savingToLocal = false,
  exporters,
  exportingTargetKey,
  preferredExportTarget,
  onUpdateSummary,
  onGenerateSummary,
  onExportToPlugin,
  onExportMarkdown,
  onOpenExternalUrl,
  onRevealFile,
  onOpenPlugin,
}: MeetingSummaryPaneProps) {
  const { t } = useTranslation();
  const glassAppearance = useResolvedGlassAppearance();
  const floatingGlassPillStyle = useMemo(
    () => getLiquidGlassFloatingStyle(glassAppearance, 'pill'),
    [glassAppearance],
  );
  const floatingGlassPanelStyle = useMemo(
    () => getLiquidGlassFloatingStyle(glassAppearance, 'panel'),
    [glassAppearance],
  );
  const { meeting } = detail;
  const isGenerating = (summarizing || meeting.status === 'stopping') && !meeting.summary;
  const [viewMode, setViewMode] = useState<'tree' | 'outline'>('tree');
  const [copied, setCopied] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

  const handleCopy = async () => {
    const text = buildCopyText(detail);
    try {
      await copyTextToClipboard(text);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 1500);
    } catch {
      toast.error(t('meeting.export.copyFailed'));
    }
  };

  const exporterByKey = new Map(exporters.map((item) => [item.target_key, item]));
  const exportRecordByKey = new Map(meeting.exports.map((item) => [item.target_key, item]));

  const toggleActionDone = (idx: number) => {
    if (readOnly || !meeting.summary) return;
    const nextSummary: MeetingSummary = {
      ...meeting.summary,
      action_items: meeting.summary.action_items.map((item, i) =>
        i === idx ? { ...item, done: !item.done } : item,
      ),
    };
    onUpdateSummary(nextSummary);
  };

  return (
    <aside className="relative flex h-full min-h-0 w-full min-w-0 flex-1 flex-col border-l border-black/[0.06] bg-white dark:border-white/[0.08] dark:bg-[var(--seed-canvas-bg)]">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between gap-2 px-6 pt-4 pb-3">
        <h2 className="text-[15.5px] font-semibold text-foreground">{t('meeting.summary.title')}</h2>

        {/* Top-right segmented view toggle (Logic Tree <-> Outline List) & Regenerate */}
        <div className="flex items-center gap-1.5">
          {meeting.summary && (
            <div className="inline-flex items-center rounded-xl border border-black/[0.08] bg-black/[0.02] p-0.5 dark:border-white/[0.1] dark:bg-white/[0.04]">
              <Tooltip content={t('meeting.summary.viewTree')} side="bottom">
                <button
                  type="button"
                  onClick={() => setViewMode('tree')}
                  aria-label={t('meeting.summary.viewTree')}
                  className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                    viewMode === 'tree'
                      ? 'bg-white text-teal-600 shadow-xs dark:bg-zinc-800 dark:text-teal-400'
                      : 'text-foreground/50 hover:text-foreground'
                  }`}
                >
                  <GitBranch size={14} />
                </button>
              </Tooltip>
              <Tooltip content={t('meeting.summary.viewOutline')} side="bottom">
                <button
                  type="button"
                  onClick={() => setViewMode('outline')}
                  aria-label={t('meeting.summary.viewOutline')}
                  className={`flex h-7 w-7 items-center justify-center rounded-lg transition-colors ${
                    viewMode === 'outline'
                      ? 'bg-white text-blue-600 shadow-xs dark:bg-zinc-800 dark:text-blue-400'
                      : 'text-foreground/50 hover:text-foreground'
                  }`}
                >
                  <List size={14} />
                </button>
              </Tooltip>
            </div>
          )}

          {!readOnly && (
            <Tooltip
              content={meeting.summary ? t('meeting.summary.regenerate') : t('meeting.summary.generateNow')}
              side="bottom"
            >
              <span className="inline-flex">
                <button
                  type="button"
                  disabled={summarizing || meeting.status === 'stopping'}
                  onClick={onGenerateSummary}
                  className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-black/[0.08] bg-white px-2.5 text-[12px] font-medium text-foreground/80 transition-colors hover:bg-black/[0.03] disabled:opacity-50 dark:border-white/[0.1] dark:bg-zinc-900"
                >
                  {summarizing || meeting.status === 'stopping' ? (
                    <Loader2 size={13} className="animate-spin" />
                  ) : (
                    <RefreshCw size={13} />
                  )}
                  <span>{meeting.summary ? t('meeting.summary.regenerate') : t('meeting.summary.generateNow')}</span>
                </button>
              </span>
            </Tooltip>
          )}
        </div>
      </div>

      {/* Main Content */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 pb-24">
        <div className="grid gap-5">
          {isGenerating && (
            <div className="flex items-center gap-2.5 rounded-2xl border border-teal-500/20 bg-teal-500/[0.07] px-4 py-4 text-[13.5px] text-teal-700 dark:text-teal-300">
              <Loader2 size={16} className="animate-spin" />
              <span>{t('meeting.summary.generating')}</span>
            </div>
          )}

          {!isGenerating && !meeting.summary && (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-black/[0.08] px-4 py-12 text-center dark:border-white/[0.08]">
              <Sparkles size={20} className="mb-2 text-teal-500/75" />
              <p className="text-[13px] text-foreground/60">{t('meeting.summary.emptyHint')}</p>
            </div>
          )}

          {meeting.summary && viewMode === 'tree' && (
            <div className="grid gap-5">
              {meeting.summary.overview && (
                <p className="text-[13.5px] leading-relaxed text-foreground/75">{meeting.summary.overview}</p>
              )}

              {meeting.summary.topics.map((topic, tIdx) => (
                <div key={tIdx} className="grid gap-2">
                  {/* Root Tree Title Pill */}
                  <div className="inline-flex w-fit rounded-xl bg-teal-500/14 px-3.5 py-2 text-[14px] font-medium text-teal-800 dark:bg-teal-400/15 dark:text-teal-200">
                    {topic.heading}
                  </div>
                  <div className="ml-4 grid gap-2.5 border-l-2 border-teal-500/25 pl-4">
                    {topic.items.map((item, iIdx) => (
                      <div
                        key={iIdx}
                        className="relative rounded-xl bg-teal-500/[0.07] px-4 py-3 text-[13.5px] leading-relaxed text-foreground/90 dark:bg-teal-500/[0.11]"
                      >
                        <span
                          aria-hidden="true"
                          className="absolute top-1/2 -left-4 h-[2px] w-4 -translate-y-1/2 bg-teal-500/25"
                        />
                        <span className="font-semibold text-foreground">{item.label}：</span>
                        <span className="text-foreground/85">{item.detail}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}

              {meeting.summary.action_items.length > 0 && (
                <div className="rounded-2xl border border-black/[0.06] bg-black/[0.02] p-4 dark:border-white/[0.08] dark:bg-white/[0.03]">
                  <h3 className="mb-2.5 text-[13px] font-semibold text-foreground">
                    {t('meeting.summary.actionItems')}
                  </h3>
                  <div className="grid gap-2">
                    {meeting.summary.action_items.map((item, idx) => (
                      <label
                        key={idx}
                        className={`flex items-start gap-2.5 text-[13px] text-foreground/85 ${readOnly ? '' : 'cursor-pointer'}`}
                      >
                        <input
                          type="checkbox"
                          disabled={readOnly}
                          checked={Boolean(item.done)}
                          onChange={() => toggleActionDone(idx)}
                          className="mt-1 h-4 w-4 accent-teal-600 disabled:cursor-default"
                        />
                        <span className={item.done ? 'line-through text-foreground/45' : ''}>
                          {item.text}
                          {item.owner && (
                            <span className="ml-1.5 rounded-md bg-black/[0.05] px-1.5 py-0.5 text-[11.5px] text-foreground/60 dark:bg-white/[0.08]">
                              {item.owner}
                            </span>
                          )}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {meeting.summary && viewMode === 'outline' && (
            <div className="grid gap-4 text-[13.5px] leading-relaxed text-foreground/90">
              {meeting.summary.overview && (
                <div className="rounded-xl bg-black/[0.025] p-3.5 text-foreground/80 dark:bg-white/[0.04]">
                  {meeting.summary.overview}
                </div>
              )}
              {meeting.summary.topics.map((topic, tIdx) => (
                <div key={tIdx} className="grid gap-1.5">
                  <h3 className="text-[14.5px] font-semibold text-foreground">
                    {tIdx + 1}. {topic.heading}
                  </h3>
                  <ul className="grid list-disc gap-1.5 pl-5">
                    {topic.items.map((item, iIdx) => (
                      <li key={iIdx}>
                        <span className="font-medium text-foreground">{item.label}：</span>
                        <span className="text-foreground/80">{item.detail}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {meeting.summary.action_items.length > 0 && (
                <div className="grid gap-1.5 border-t border-black/[0.06] pt-2 dark:border-white/[0.08]">
                  <h3 className="text-[14px] font-semibold text-foreground">
                    {t('meeting.summary.actionItems')}
                  </h3>
                  {meeting.summary.action_items.map((item, idx) => (
                    <label key={idx} className={`flex items-start gap-2 text-[13px] ${readOnly ? '' : 'cursor-pointer'}`}>
                      <input
                        type="checkbox"
                        disabled={readOnly}
                        checked={Boolean(item.done)}
                        onChange={() => toggleActionDone(idx)}
                        className="mt-1 h-4 w-4 accent-blue-600 disabled:cursor-default"
                      />
                      <span className={item.done ? 'line-through text-foreground/45' : ''}>
                        {item.text}
                        {item.owner ? ` (${item.owner})` : ''}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}
          {meeting.exports.length > 0 && (
            <div className="border-t border-black/[0.06] pt-3.5 dark:border-white/[0.08]">
              <div className="flex flex-wrap items-center gap-1.5">
                {meeting.exports.map((record) => {
                  const available = exporterByKey.has(record.target_key);
                  const isBusy = exportingTargetKey === record.target_key;
                  if (record.status === 'failed') {
                    return (
                      <div
                        key={record.target_key}
                        className="inline-flex items-center gap-1.5 rounded-full border border-rose-500/20 bg-rose-500/[0.07] px-2.5 py-1 text-[11.5px] text-rose-600 dark:text-rose-300"
                      >
                        <Tooltip
                          content={
                            record.error_message
                              ? userFacingErrorMessage(record.error_message)
                              : t('meeting.export.failed')
                          }
                        >
                          <span className="inline-flex items-center gap-1.5">
                            <AlertCircle size={12} />
                            <span>{record.target_label}</span>
                          </span>
                        </Tooltip>
                        {available && (
                          <Tooltip content={t('meeting.export.retry')}>
                            <span className="inline-flex">
                              <button
                                type="button"
                                disabled={Boolean(exportingTargetKey)}
                                onClick={() => onExportToPlugin(record.target_key)}
                                aria-label={t('meeting.export.retry')}
                                className="ml-0.5 cursor-pointer rounded-full p-0.5 hover:bg-rose-500/15 disabled:opacity-50"
                              >
                                {isBusy ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
                              </button>
                            </span>
                          </Tooltip>
                        )}
                      </div>
                    );
                  }
                  return (
                    <div
                      key={record.target_key}
                      className="inline-flex items-center gap-1.5 rounded-full bg-black/[0.035] px-2.5 py-1 text-[11.5px] text-foreground/75 dark:bg-white/[0.06]"
                    >
                      <CheckCircle2 size={12} className="text-emerald-600 dark:text-emerald-400" />
                      <span>{record.target_label}</span>
                      {record.external_url && (
                        <Tooltip content={t('meeting.export.openTarget')}>
                          <button
                            type="button"
                            onClick={() => onOpenExternalUrl(record.external_url!)}
                            aria-label={t('meeting.export.openTarget')}
                            className="cursor-pointer rounded-full p-0.5 text-foreground/45 transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.1]"
                          >
                            <ExternalLink size={11} />
                          </button>
                        </Tooltip>
                      )}
                      {record.local_path && (
                        <Tooltip content={t('meeting.export.revealFile')}>
                          <button
                            type="button"
                            onClick={() => onRevealFile(record.local_path!)}
                            aria-label={t('meeting.export.revealFile')}
                            className="cursor-pointer rounded-full p-0.5 text-foreground/45 transition-colors hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.1]"
                          >
                            <FolderSearch size={11} />
                          </button>
                        </Tooltip>
                      )}
                      {available && (
                        <Tooltip content={t('meeting.export.resync')}>
                          <span className="inline-flex">
                            <button
                              type="button"
                              disabled={Boolean(exportingTargetKey)}
                              onClick={() => onExportToPlugin(record.target_key)}
                              aria-label={t('meeting.export.resync')}
                              className="cursor-pointer rounded-full p-0.5 text-foreground/45 transition-colors hover:bg-black/[0.06] hover:text-foreground disabled:opacity-40 dark:hover:bg-white/[0.1]"
                            >
                              {isBusy ? <Loader2 size={11} className="animate-spin" /> : <RefreshCw size={11} />}
                            </button>
                          </span>
                        </Tooltip>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Floating Liquid Glass Action Capsule matching the left waveform player */}
      <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 px-6">
        <div
          style={floatingGlassPillStyle}
          className="pointer-events-auto flex h-12 items-center justify-between gap-2 rounded-full px-2 text-foreground"
        >
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-medium text-foreground/75 transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
          >
            {copied ? <Check size={13} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={13} />}
            <span>{copied ? t('meeting.export.copied') : t('meeting.export.copy')}</span>
          </button>

          {readOnly ? (
            onSaveToLocal ? (
              <button
                type="button"
                disabled={savingToLocal}
                onClick={onSaveToLocal}
                className="inline-flex h-8 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-foreground px-3.5 text-[12px] font-medium text-background shadow-xs transition-opacity hover:opacity-90 disabled:opacity-60"
              >
                {savingToLocal ? <Loader2 size={13} className="animate-spin" /> : <BookmarkPlus size={13} />}
                <span>{t('meeting.share.saveToLocal')}</span>
              </button>
            ) : null
          ) : (() => {
            const activeTarget = resolveActiveExportTarget(meeting.exports, exporters, preferredExportTarget);
            const selectedExporter =
              activeTarget === 'markdown'
                ? null
                : (exporters.find((item) => item.target_key === activeTarget) ?? null);
            const markdownRec = exportRecordByKey.get('markdown');
            const primaryLabel = selectedExporter
              ? t('meeting.export.exportToTarget', { target: selectedExporter.label })
              : t('meeting.export.exportMarkdown');
            const isPrimaryBusy = Boolean(selectedExporter && exportingTargetKey === selectedExporter.target_key);

            return (
              <div ref={menuRef} className="relative shrink-0">
                <div className="inline-flex h-8 items-stretch overflow-hidden rounded-full bg-foreground text-background shadow-xs">
                  <button
                    type="button"
                    disabled={Boolean(exportingTargetKey)}
                    onClick={() => {
                      if (selectedExporter) onExportToPlugin(selectedExporter.target_key);
                      else onExportMarkdown();
                    }}
                    className="inline-flex cursor-pointer items-center gap-1.5 px-3 text-[12px] font-medium transition-opacity hover:opacity-90 disabled:opacity-60"
                  >
                    {isPrimaryBusy ? (
                      <Loader2 size={13} className="animate-spin" />
                    ) : selectedExporter ? (
                      (() => {
                        const selectedIconUrl =
                          glassAppearance === 'dark'
                            ? selectedExporter.provider_icon_dark_data_url || selectedExporter.provider_icon_data_url
                            : selectedExporter.provider_icon_data_url;
                        return selectedIconUrl ? (
                          <img
                            src={selectedIconUrl}
                            alt=""
                            className="h-3.5 w-3.5 shrink-0 rounded-xs object-contain"
                          />
                        ) : null;
                      })()
                    ) : (
                      <Download size={13} />
                    )}
                    <span className="max-w-[160px] truncate">{primaryLabel}</span>
                  </button>
                  <span aria-hidden="true" className="my-1.5 w-px bg-background/20" />
                  <button
                    type="button"
                    disabled={Boolean(exportingTargetKey)}
                    onClick={() => setMenuOpen((open) => !open)}
                    aria-label={t('meeting.export.chooseTarget')}
                    aria-expanded={menuOpen}
                    className="inline-flex cursor-pointer items-center justify-center px-2 transition-colors hover:bg-white/10 disabled:opacity-60 dark:hover:bg-black/10"
                  >
                    <ChevronDown
                      size={13}
                      className={`transition-transform ${menuOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                </div>

                {menuOpen && (
                  <div
                    style={floatingGlassPanelStyle}
                    className="absolute right-0 bottom-12 z-30 w-64 rounded-2xl p-1.5 text-foreground"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onExportMarkdown();
                      }}
                      className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <Download size={14} className="shrink-0 text-foreground/65" />
                        <span className="truncate font-medium">{t('meeting.export.exportMarkdown')}</span>
                        {markdownRec?.status === 'succeeded' && (
                          <Tooltip content={t('meeting.export.synced')}>
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"
                              aria-label={t('meeting.export.synced')}
                            />
                          </Tooltip>
                        )}
                      </div>
                      {activeTarget === 'markdown' && (
                        <Check size={14} className="shrink-0 text-foreground" />
                      )}
                    </button>

                    {exporters.map((exporter) => {
                      const rec = exportRecordByKey.get(exporter.target_key);
                      const isSelected = activeTarget === exporter.target_key;
                      return (
                        <button
                          key={exporter.target_key}
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            onExportToPlugin(exporter.target_key);
                          }}
                          className="group flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[12.5px] text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            {(() => {
                              const exporterIconUrl =
                                glassAppearance === 'dark'
                                  ? exporter.provider_icon_dark_data_url || exporter.provider_icon_data_url
                                  : exporter.provider_icon_data_url;
                              return exporterIconUrl ? (
                                <img
                                  src={exporterIconUrl}
                                  alt=""
                                  className="h-4 w-4 shrink-0 rounded object-contain"
                                />
                              ) : (
                                <Plug size={13} className="shrink-0 text-foreground/55" />
                              );
                            })()}
                            <span className="truncate font-medium">{exporter.label}</span>
                            {rec?.status === 'succeeded' ? (
                              <Tooltip content={t('meeting.export.synced')}>
                                <span
                                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500"
                                  aria-label={t('meeting.export.synced')}
                                />
                              </Tooltip>
                            ) : rec?.status === 'failed' ? (
                              <Tooltip content={t('meeting.export.failed')}>
                                <span
                                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-rose-500"
                                  aria-label={t('meeting.export.failed')}
                                />
                              </Tooltip>
                            ) : null}
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            <Tooltip content={t('meeting.export.configurePlugin')}>
                              <span
                                role="button"
                                tabIndex={0}
                                aria-label={t('meeting.export.configurePlugin')}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  setMenuOpen(false);
                                  onOpenPlugin(exporter.provider_plugin_id);
                                }}
                                onKeyDown={(event) => {
                                  if (event.key === 'Enter' || event.key === ' ') {
                                    event.preventDefault();
                                    event.stopPropagation();
                                    setMenuOpen(false);
                                    onOpenPlugin(exporter.provider_plugin_id);
                                  }
                                }}
                                className="flex h-5 w-5 items-center justify-center rounded text-foreground/40 opacity-0 transition-opacity group-hover:opacity-100 hover:bg-black/[0.06] hover:text-foreground dark:hover:bg-white/[0.1]"
                              >
                                <Settings size={12} />
                              </span>
                            </Tooltip>
                            {isSelected && (
                              <Check size={14} className="shrink-0 text-foreground" />
                            )}
                          </div>
                        </button>
                      );
                    })}

                    <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        onOpenPlugin();
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] text-foreground/65 transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                    >
                      <Plug size={12} />
                      <span>{t('meeting.export.browseMorePlugins')}</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      </div>
    </aside>
  );
}
