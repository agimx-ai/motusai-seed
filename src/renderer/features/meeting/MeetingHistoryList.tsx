import { toast } from '@motus-ai/seed-sdk';
import { Tooltip } from '@motus-ai/seed-sdk/react';
import { ArrowUpRight, Check, FileAudio, FileText, Mic, Plug, Trash2, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { MeetingExporterTarget, MeetingRecord } from '../../../shared/meeting';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { getLiquidGlassFloatingStyle, useResolvedGlassAppearance } from '../../components/LiquidGlass';
import {
  formatMeetingDisplayTitleParts,
  formatMeetingDuration,
  formatMeetingListTime,
  resolveMeetingDayGroup,
} from './meeting-format';

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.oga', '.opus', '.webm']);

function hasAudioExt(name: string): boolean {
  const dot = name.lastIndexOf('.');
  if (dot < 0) return false;
  return AUDIO_EXTENSIONS.has(name.slice(dot).toLowerCase());
}

function isMeetingLive(item: MeetingRecord): boolean {
  return item.status === 'recording' || item.status === 'paused';
}

type MeetingHistoryListProps = {
  items: MeetingRecord[];
  exporters?: MeetingExporterTarget[];
  query: string;
  onSelect: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
  onBatchDelete?: (ids: string[]) => Promise<void>;
  onOpenExternalUrl: (url: string) => void;
  onRevealFile: (filePath: string) => void;
  onImportAudioFile: (filePath: string) => void;
};

export function MeetingHistoryList({
  items,
  exporters = [],
  query,
  onSelect,
  onDelete,
  onBatchDelete,
  onOpenExternalUrl,
  onRevealFile,
  onImportAudioFile,
}: MeetingHistoryListProps) {
  const { t, i18n } = useTranslation();
  const glassAppearance = useResolvedGlassAppearance();
  const exporterLookup = useMemo(() => {
    const byKey = new Map<string, MeetingExporterTarget>();
    const byPluginId = new Map<string, MeetingExporterTarget>();
    for (const exporter of exporters) {
      byKey.set(exporter.target_key, exporter);
      if (!byPluginId.has(exporter.provider_plugin_id)) {
        byPluginId.set(exporter.provider_plugin_id, exporter);
      }
    }
    return { byKey, byPluginId };
  }, [exporters]);
  const floatingGlassPillStyle = useMemo(
    () => getLiquidGlassFloatingStyle(glassAppearance, 'pill'),
    [glassAppearance],
  );
  const [pendingSingleDelete, setPendingSingleDelete] = useState<{ id: string; title: string } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const lastAnchorIdRef = useRef<string | null>(null);

  const groups = useMemo(() => {
    const now = new Date();
    const labels = {
      today: t('meeting.groups.today'),
      yesterday: t('meeting.groups.yesterday'),
      earlier: t('meeting.groups.earlier'),
    };
    const grouped: Array<{ key: string; label: string; items: MeetingRecord[] }> = [];
    const byKey = new Map<string, { key: string; label: string; items: MeetingRecord[] }>();
    for (const item of items) {
      const info = resolveMeetingDayGroup(item.created_at, i18n.language, labels, now);
      let bucket = byKey.get(info.key);
      if (!bucket) {
        bucket = { key: info.key, label: info.label, items: [] };
        byKey.set(info.key, bucket);
        grouped.push(bucket);
      }
      bucket.items.push(item);
    }
    return grouped;
  }, [items, i18n.language, t]);

  const orderedSelectableIds = useMemo(
    () => groups.flatMap((group) => group.items.filter((item) => !isMeetingLive(item)).map((item) => item.id)),
    [groups],
  );

  const selectableIdSet = useMemo(() => new Set(orderedSelectableIds), [orderedSelectableIds]);
  const selectionMode = selectedIds.size > 0;
  const allSelected =
    orderedSelectableIds.length > 0 && orderedSelectableIds.every((id) => selectedIds.has(id));

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (selectableIdSet.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
    if (lastAnchorIdRef.current && !selectableIdSet.has(lastAnchorIdRef.current)) {
      lastAnchorIdRef.current = null;
    }
  }, [selectableIdSet]);

  useEffect(() => {
    if (!selectionMode || batchConfirmOpen || deleting) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setSelectedIds(new Set());
      lastAnchorIdRef.current = null;
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectionMode, batchConfirmOpen, deleting]);

  const toggleSelectItem = (id: string, shiftKey = false) => {
    if (!selectableIdSet.has(id)) return;
    const anchorId = lastAnchorIdRef.current;
    lastAnchorIdRef.current = id;
    setPendingSingleDelete(null);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (shiftKey && anchorId && selectableIdSet.has(anchorId)) {
        const start = orderedSelectableIds.indexOf(anchorId);
        const end = orderedSelectableIds.indexOf(id);
        if (start >= 0 && end >= 0) {
          const [from, to] = start < end ? [start, end] : [end, start];
          for (let i = from; i <= to; i += 1) {
            next.add(orderedSelectableIds[i]!);
          }
          return next;
        }
      }
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleToggleAll = () => {
    if (allSelected) {
      setSelectedIds(new Set());
      lastAnchorIdRef.current = null;
    } else {
      setSelectedIds(new Set(orderedSelectableIds));
    }
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
    lastAnchorIdRef.current = null;
    setBatchConfirmOpen(false);
  };

  const handleConfirmDelete = async () => {
    if (pendingSingleDelete) {
      const targetId = pendingSingleDelete.id;
      setDeleting(true);
      try {
        await onDelete(targetId);
        setPendingSingleDelete(null);
      } finally {
        setDeleting(false);
      }
      return;
    }

    const ids = Array.from(selectedIds);
    if (ids.length === 0) {
      setBatchConfirmOpen(false);
      return;
    }
    setDeleting(true);
    try {
      if (onBatchDelete) {
        await onBatchDelete(ids);
      } else {
        for (const id of ids) {
          await onDelete(id);
        }
      }
      clearSelection();
    } finally {
      setDeleting(false);
    }
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer?.types?.includes('Files')) return;
    event.preventDefault();
    event.stopPropagation();
    if (!dragActive) setDragActive(true);
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!event.dataTransfer?.files?.length) return;
    event.preventDefault();
    event.stopPropagation();
    setDragActive(false);
    const file = Array.from(event.dataTransfer.files).find((candidate) => hasAudioExt(candidate.name));
    if (!file) {
      toast.warning(t('meeting.dropAudioInvalid'));
      return;
    }
    const path = window.motusWindow?.getPathForFile?.(file);
    if (!path) {
      toast.warning(t('meeting.dropAudioInvalid'));
      return;
    }
    onImportAudioFile(path);
  };

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className={`relative flex w-full min-w-0 flex-1 flex-col px-7 pt-2.5 ${selectionMode ? 'pb-24' : 'pb-6'}`}
    >
      {dragActive && (
        <div className="pointer-events-none absolute inset-4 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-blue-500/45 bg-blue-500/[0.06] backdrop-blur-xs">
          <FileAudio size={24} className="mb-2 text-blue-600 dark:text-blue-400" />
          <p className="text-[13.5px] font-medium text-blue-700 dark:text-blue-300">{t('meeting.dropAudioHint')}</p>
        </div>
      )}

      <div className="mx-auto flex w-full min-w-0 max-w-4xl flex-1 flex-col">
        {items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center py-24 text-center">
            <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-2xl bg-black/[0.04] text-foreground/40 dark:bg-white/[0.06]">
              <Mic size={20} />
            </div>
            <p className="text-[14.5px] font-medium text-foreground/80">
              {query.trim() ? t('meeting.emptySearch') : t('meeting.emptyTitle')}
            </p>
            <p className="mt-1 text-[12.5px] text-foreground/50">
              {query.trim() ? '' : t('meeting.emptyDropHint')}
            </p>
          </div>
        ) : (
          <div className="grid min-w-0 grid-cols-1 gap-5">
            {groups.map((group) => (
              <section key={group.key} className="grid min-w-0 grid-cols-1 gap-1.5">
                <h2 className="px-1 text-[11.5px] font-medium tracking-wide text-foreground/45">
                  {group.label}
                </h2>

                <div className="divide-y divide-border/70 overflow-hidden rounded-[var(--radius-card)] border border-border bg-card">
                  {group.items.map((item) => {
                    const isLive = isMeetingLive(item);
                    const isSelected = selectedIds.has(item.id);
                    const titleParts = formatMeetingDisplayTitleParts(item.title, item.created_at, i18n.language, {
                      today: t('meeting.groups.today'),
                      yesterday: t('meeting.groups.yesterday'),
                      untitled: t('meeting.untitled'),
                    });
                    const displayTitle = titleParts.timeSuffix
                      ? `${titleParts.primary} ${titleParts.timeSuffix}`
                      : titleParts.primary;
                    const timeLabel = formatMeetingListTime(item.created_at, { includeDate: false });
                    const fullDateTime = formatMeetingListTime(item.created_at, { includeDate: true });
                    const durationLabel =
                      item.duration_ms > 0 ? formatMeetingDuration(item.duration_ms, i18n.language) : null;
                    const titleIncludesTime = Boolean(timeLabel && displayTitle.trim().endsWith(timeLabel));
                    const showMetaTime = Boolean(timeLabel && !titleIncludesTime);
                    const summaryText = item.summary?.overview?.trim() || '';
                    const succeededExports = item.exports.filter((exp) => exp.status === 'succeeded');
                    const visibleExports = succeededExports.slice(0, 2);
                    const overflowExports = succeededExports.length - visibleExports.length;

                    const handleRowActivate = (shiftKey: boolean) => {
                      if (selectionMode && !isLive) {
                        toggleSelectItem(item.id, shiftKey);
                        return;
                      }
                      onSelect(item.id);
                    };

                    return (
                      <div
                        key={item.id}
                        data-selected={isSelected || undefined}
                        onClick={(event) => handleRowActivate(event.shiftKey)}
                        className={`group flex min-w-0 cursor-pointer items-center justify-between gap-4 px-4 py-3 transition-colors ${
                          isSelected
                            ? 'bg-black/[0.045] hover:bg-black/[0.06] dark:bg-white/[0.07] dark:hover:bg-white/[0.09]'
                            : 'hover:bg-black/[0.028] dark:hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-3">
                          {isLive ? (
                            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-blue-500/15 text-blue-600 dark:text-blue-400">
                              <Mic size={14} />
                            </span>
                          ) : (
                            <div className="relative h-7 w-7 shrink-0">
                              <span
                                aria-hidden="true"
                                className={`flex h-7 w-7 items-center justify-center rounded-lg bg-black/[0.04] text-foreground/50 transition-opacity dark:bg-white/[0.06] ${
                                  selectionMode || isSelected
                                    ? 'opacity-0'
                                    : 'group-hover:opacity-0 group-has-[button[role="checkbox"]:focus-visible]:opacity-0'
                                }`}
                              >
                                <Mic size={14} />
                              </span>
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={isSelected}
                                aria-label={t('meeting.batch.selectItem', { title: displayTitle })}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  toggleSelectItem(item.id, event.shiftKey);
                                }}
                                className={`absolute inset-0 flex cursor-pointer items-center justify-center rounded-lg transition-opacity focus-visible:opacity-100 focus-visible:outline-none ${
                                  selectionMode || isSelected
                                    ? 'opacity-100'
                                    : 'opacity-0 group-hover:opacity-100'
                                }`}
                              >
                                <span
                                  className={`flex h-[18px] w-[18px] items-center justify-center rounded-[6px] border transition-colors ${
                                    isSelected
                                      ? 'border-foreground bg-foreground text-background'
                                      : 'border-black/25 bg-background hover:border-foreground/55 dark:border-white/30'
                                  }`}
                                >
                                  {isSelected && <Check size={11.5} strokeWidth={2.8} aria-hidden="true" />}
                                </span>
                              </button>
                            </div>
                          )}

                          <div className="min-w-0 flex-1">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <button
                                type="button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  handleRowActivate(event.shiftKey);
                                }}
                                className="inline-flex min-w-0 cursor-pointer items-baseline gap-1.5 text-left focus-visible:underline focus-visible:outline-none"
                              >
                                <span className="min-w-0 truncate text-[13.5px] font-medium text-foreground">
                                  {titleParts.primary}
                                </span>
                                {titleParts.timeSuffix && (
                                  <span className="shrink-0 text-[12px] font-normal text-foreground/45 tabular-nums">
                                    {titleParts.timeSuffix}
                                  </span>
                                )}
                              </button>
                              {isLive && (
                                <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-500/12 px-2 py-0.5 text-[10.5px] font-medium text-blue-600 dark:text-blue-400">
                                  <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-500" />
                                  {t(`meeting.status.${item.status}`)}
                                </span>
                              )}
                              {!isLive && item.cloud?.is_actively_shared && (
                                <Tooltip content={t('meeting.share.publishedBadgeTooltip')}>
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#007aff]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#007aff] dark:bg-[#0a84ff]/15 dark:text-[#0a84ff]">
                                    <Users size={10} />
                                    <span>{t('meeting.share.publishedShort')}</span>
                                  </span>
                                </Tooltip>
                              )}
                              {!selectionMode &&
                                visibleExports.map((exp) => {
                                  const canOpen = Boolean(exp.external_url || exp.local_path);
                                  const exporter =
                                    exporterLookup.byKey.get(exp.target_key) ??
                                    exporterLookup.byPluginId.get(exp.provider_plugin_id);
                                  const pluginIconUrl =
                                    glassAppearance === 'dark'
                                      ? exporter?.provider_icon_dark_data_url || exporter?.provider_icon_data_url
                                      : exporter?.provider_icon_data_url;
                                  const isBuiltinMarkdown =
                                    exp.target_key === 'markdown' || exp.provider_plugin_id === 'builtin';
                                  return (
                                    <Tooltip
                                      key={exp.target_key}
                                      content={canOpen ? t('meeting.export.openTarget') : exp.target_label}
                                    >
                                      <span className="inline-flex shrink-0">
                                        <button
                                          type="button"
                                          disabled={!canOpen}
                                          onClick={(event) => {
                                            event.stopPropagation();
                                            if (exp.external_url) onOpenExternalUrl(exp.external_url);
                                            else if (exp.local_path) onRevealFile(exp.local_path);
                                          }}
                                          className="inline-flex cursor-pointer items-center gap-1 rounded-full border border-black/[0.07] bg-black/[0.03] px-1.5 py-0.5 text-[10.5px] font-medium text-foreground/75 transition-colors hover:bg-black/[0.06] hover:text-foreground disabled:cursor-default disabled:hover:bg-black/[0.03] disabled:hover:text-foreground/75 dark:border-white/[0.10] dark:bg-white/[0.06] dark:text-foreground/80 dark:hover:bg-white/[0.11] dark:hover:text-foreground dark:disabled:hover:bg-white/[0.06]"
                                        >
                                          {pluginIconUrl ? (
                                            <img
                                              src={pluginIconUrl}
                                              alt=""
                                              className="h-3.5 w-3.5 shrink-0 rounded-[3px] object-contain"
                                            />
                                          ) : isBuiltinMarkdown ? (
                                            <FileText size={10.5} className="shrink-0 text-foreground/50" />
                                          ) : (
                                            <Plug size={10.5} className="shrink-0 text-foreground/50" />
                                          )}
                                          <span className="max-w-[84px] truncate">{exp.target_label}</span>
                                          {canOpen && <ArrowUpRight size={11} className="shrink-0 text-foreground/45" />}
                                        </button>
                                      </span>
                                    </Tooltip>
                                  );
                                })}
                              {!selectionMode && overflowExports > 0 && (
                                <span className="shrink-0 rounded-full border border-black/[0.07] bg-black/[0.03] px-1.5 py-0.5 text-[10px] font-medium text-foreground/60 dark:border-white/[0.10] dark:bg-white/[0.06] dark:text-foreground/65">
                                  +{overflowExports}
                                </span>
                              )}
                            </div>
                            {(showMetaTime || summaryText) && (
                              <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-foreground/50">
                                {showMetaTime && (
                                  <span className="shrink-0 tabular-nums text-foreground/45">{timeLabel}</span>
                                )}
                                {showMetaTime && summaryText && (
                                  <span aria-hidden="true" className="shrink-0 text-foreground/25">
                                    ·
                                  </span>
                                )}
                                {summaryText && <span className="min-w-0 truncate">{summaryText}</span>}
                              </p>
                            )}
                          </div>
                        </div>

                        <div
                          className="flex shrink-0 items-center text-[12px] text-foreground/45"
                          onClick={(event) => event.stopPropagation()}
                        >
                          {selectionMode ? (
                            durationLabel ? (
                              <span className="tabular-nums" title={fullDateTime || undefined}>
                                {durationLabel}
                              </span>
                            ) : null
                          ) : (
                            <div className="group/slot grid shrink-0 items-center justify-items-end">
                              {durationLabel && (
                                <span
                                  title={fullDateTime || undefined}
                                  className="col-start-1 row-start-1 tabular-nums transition-opacity group-hover:pointer-events-none group-hover:opacity-0 group-has-[button:focus-visible]/slot:pointer-events-none group-has-[button:focus-visible]/slot:opacity-0"
                                >
                                  {durationLabel}
                                </span>
                              )}
                              <Tooltip content={t('meeting.delete')}>
                                <button
                                  type="button"
                                  onClick={() => setPendingSingleDelete({ id: item.id, title: displayTitle })}
                                  aria-label={t('meeting.delete')}
                                  className="pointer-events-none col-start-1 row-start-1 flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg text-foreground/40 opacity-0 transition-all group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100 hover:bg-rose-500/10 hover:text-rose-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500/30"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </Tooltip>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {selectionMode && (
        <div className="pointer-events-none sticky bottom-5 z-20 mt-auto flex justify-center pt-4">
          <div
            role="toolbar"
            aria-label={t('meeting.batch.selectedCount', { count: selectedIds.size })}
            style={floatingGlassPillStyle}
            className="pointer-events-auto inline-flex h-11 items-center gap-1 rounded-full px-2 text-[12.5px] text-foreground"
          >
            <span className="px-2.5 font-medium tabular-nums">
              {t('meeting.batch.selectedCount', { count: selectedIds.size })}
            </span>
            <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-black/[0.10] dark:bg-white/[0.14]" />
            <button
              type="button"
              onClick={handleToggleAll}
              className="h-7 cursor-pointer rounded-full px-2.5 font-medium text-foreground/75 transition-colors hover:bg-black/[0.055] hover:text-foreground dark:hover:bg-white/[0.10]"
            >
              {allSelected ? t('meeting.batch.deselectAll') : t('meeting.batch.selectAll')}
            </button>
            <button
              type="button"
              onClick={clearSelection}
              className="h-7 cursor-pointer rounded-full px-2.5 font-medium text-foreground/75 transition-colors hover:bg-black/[0.055] hover:text-foreground dark:hover:bg-white/[0.10]"
            >
              {t('meeting.cancel')}
            </button>
            <button
              type="button"
              onClick={() => setBatchConfirmOpen(true)}
              className="ml-0.5 inline-flex h-7 cursor-pointer items-center gap-1 rounded-full bg-rose-600 px-3 font-medium text-white transition-colors hover:bg-rose-500 dark:bg-rose-500 dark:hover:bg-rose-400"
            >
              <Trash2 size={12.5} aria-hidden="true" />
              <span>{t('meeting.batch.deleteCount', { count: selectedIds.size })}</span>
            </button>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={Boolean(pendingSingleDelete) || batchConfirmOpen}
        title={
          pendingSingleDelete
            ? t('meeting.deleteConfirmTitle', { title: pendingSingleDelete.title })
            : t('meeting.batch.confirmTitle', { count: selectedIds.size })
        }
        description={
          pendingSingleDelete ? t('meeting.deleteConfirmDesc') : t('meeting.batch.confirmDesc')
        }
        icon={
          <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-destructive/10 text-destructive">
            <Trash2 size={17} strokeWidth={1.8} />
          </span>
        }
        tone="danger"
        confirmLabel={
          pendingSingleDelete
            ? t('meeting.delete')
            : t('meeting.batch.deleteCount', { count: selectedIds.size })
        }
        cancelLabel={t('meeting.cancel')}
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => {
          if (deleting) return;
          setPendingSingleDelete(null);
          setBatchConfirmOpen(false);
        }}
      />
    </div>
  );
}
