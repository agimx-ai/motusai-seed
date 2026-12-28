import { toast } from '@motus-ai/seed-sdk';
import { Tooltip } from '@motus-ai/seed-sdk/react';
import { Check, CheckCircle2, Cloud, ExternalLink, FileAudio, Mic, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { MeetingRecord } from '../../../shared/meeting';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { getLiquidGlassFloatingStyle, useResolvedGlassAppearance } from '../../components/LiquidGlass';

const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.m4a', '.aac', '.flac', '.ogg', '.oga', '.opus', '.webm']);

function formatDuration(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(min).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

type DateGroupKey = 'today' | 'yesterday' | 'last7Days' | 'earlier';

function resolveDateGroup(iso: string, now: Date): DateGroupKey {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'earlier';
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / 86_400_000);
  if (diffDays <= 0) return 'today';
  if (diffDays === 1) return 'yesterday';
  if (diffDays <= 7) return 'last7Days';
  return 'earlier';
}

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
  const floatingGlassPillStyle = useMemo(
    () => getLiquidGlassFloatingStyle(glassAppearance, 'pill'),
    [glassAppearance],
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchConfirmOpen, setBatchConfirmOpen] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const lastAnchorIdRef = useRef<string | null>(null);

  const groups = useMemo(() => {
    const now = new Date();
    const buckets: Record<DateGroupKey, MeetingRecord[]> = {
      today: [],
      yesterday: [],
      last7Days: [],
      earlier: [],
    };
    for (const item of items) {
      buckets[resolveDateGroup(item.created_at, now)].push(item);
    }
    return (['today', 'yesterday', 'last7Days', 'earlier'] as const)
      .filter((key) => buckets[key].length > 0)
      .map((key) => ({ key, items: buckets[key] }));
  }, [items]);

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
    if (!selectionMode || batchConfirmOpen || batchDeleting) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setSelectedIds(new Set());
      lastAnchorIdRef.current = null;
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectionMode, batchConfirmOpen, batchDeleting]);

  const toggleSelectItem = (id: string, shiftKey = false) => {
    if (!selectableIdSet.has(id)) return;
    const anchorId = lastAnchorIdRef.current;
    lastAnchorIdRef.current = id;
    setConfirmDeleteId(null);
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

  const handleConfirmBatchDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) {
      setBatchConfirmOpen(false);
      return;
    }
    setBatchDeleting(true);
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
      setBatchDeleting(false);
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
      className={`relative flex w-full min-w-0 flex-1 flex-col px-7 pt-5 ${selectionMode ? 'pb-24' : 'pb-6'}`}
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
                  {t(`meeting.groups.${group.key}`)}
                </h2>

                <div className="divide-y divide-border/70 overflow-hidden rounded-[var(--radius-card)] border border-border bg-card">
                  {group.items.map((item) => {
                    const isLive = isMeetingLive(item);
                    const isSelected = selectedIds.has(item.id);
                    const confirming = !selectionMode && confirmDeleteId === item.id;
                    const displayTitle = item.title || t('meeting.untitled');
                    const timeLabel = new Date(item.created_at).toLocaleTimeString(i18n.language, {
                      hour: '2-digit',
                      minute: '2-digit',
                    });

                    return (
                      <div
                        key={item.id}
                        data-selected={isSelected || undefined}
                        className={`group flex min-w-0 items-center justify-between gap-3 px-4 py-3 transition-colors ${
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

                          <button
                            type="button"
                            onClick={(event) => {
                              if (selectionMode && !isLive) {
                                toggleSelectItem(item.id, event.shiftKey);
                                return;
                              }
                              onSelect(item.id);
                            }}
                            className="flex min-w-0 flex-1 cursor-pointer items-center text-left focus-visible:outline-none"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-[13.5px] font-medium text-foreground">
                                  {displayTitle}
                                </span>
                                {isLive && (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-500/12 px-2 py-0.5 text-[10.5px] font-medium text-blue-600 dark:text-blue-400">
                                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-500" />
                                    {t(`meeting.status.${item.status}`)}
                                  </span>
                                )}
                                {!isLive && item.cloud?.is_actively_shared && (
                                  <Tooltip content={t('meeting.share.publishedBadgeTooltip')}>
                                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#007aff]/10 px-1.5 py-0.5 text-[10px] font-medium text-[#007aff] dark:bg-[#0a84ff]/15 dark:text-[#0a84ff]">
                                      <Cloud size={10} />
                                      <span>{t('meeting.share.publishedShort')}</span>
                                    </span>
                                  </Tooltip>
                                )}
                              </div>
                              {item.summary?.overview && (
                                <p className="mt-0.5 truncate text-[12px] text-foreground/50">{item.summary.overview}</p>
                              )}
                            </div>
                          </button>
                        </div>

                        <div className="flex shrink-0 items-center gap-2.5 text-[12px] text-foreground/45">
                          {!confirming &&
                            !selectionMode &&
                            (() => {
                              const succeeded = item.exports.filter((exp) => exp.status === 'succeeded');
                              const visible = succeeded.slice(0, 2);
                              const overflow = succeeded.length - visible.length;
                              return (
                                <>
                                  {visible.map((exp) => {
                                    const canOpen = Boolean(exp.external_url || exp.local_path);
                                    return (
                                      <Tooltip
                                        key={exp.target_key}
                                        content={canOpen ? t('meeting.export.openTarget') : exp.target_label}
                                      >
                                        <span className="inline-flex">
                                          <button
                                            type="button"
                                            disabled={!canOpen}
                                            onClick={() => {
                                              if (exp.external_url) onOpenExternalUrl(exp.external_url);
                                              else if (exp.local_path) onRevealFile(exp.local_path);
                                            }}
                                            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] font-medium text-emerald-600 transition-colors hover:bg-emerald-500/10 disabled:cursor-default disabled:hover:bg-transparent dark:text-emerald-400"
                                          >
                                            <CheckCircle2 size={11} />
                                            <span className="max-w-[84px] truncate">{exp.target_label}</span>
                                            {canOpen && <ExternalLink size={10} />}
                                          </button>
                                        </span>
                                      </Tooltip>
                                    );
                                  })}
                                  {overflow > 0 && (
                                    <span className="rounded-md bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-600 dark:text-emerald-400">
                                      +{overflow}
                                    </span>
                                  )}
                                </>
                              );
                            })()}

                          {confirming ? (
                            <div className="flex items-center gap-1 rounded-lg bg-rose-500/10 px-2 py-0.5 text-[11.5px]">
                              <button
                                type="button"
                                disabled={deletingId === item.id}
                                onClick={async () => {
                                  setDeletingId(item.id);
                                  try {
                                    await onDelete(item.id);
                                  } finally {
                                    setDeletingId(null);
                                    setConfirmDeleteId(null);
                                  }
                                }}
                                className="cursor-pointer rounded bg-rose-600 px-1.5 py-0.5 font-medium text-white hover:bg-rose-500"
                              >
                                {t('meeting.delete')}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="cursor-pointer px-1 text-foreground/65 hover:text-foreground"
                              >
                                {t('meeting.cancel')}
                              </button>
                            </div>
                          ) : selectionMode ? (
                            <div className="flex items-center gap-2.5">
                              <span className="font-mono tabular-nums">{timeLabel}</span>
                              <span className="font-mono tabular-nums text-foreground/40">
                                {formatDuration(item.duration_ms)}
                              </span>
                            </div>
                          ) : (
                            <div className="group/slot grid shrink-0 items-center justify-items-end">
                              <div className="col-start-1 row-start-1 flex items-center gap-2.5 transition-opacity group-hover:pointer-events-none group-hover:opacity-0 group-has-[button:focus-visible]/slot:pointer-events-none group-has-[button:focus-visible]/slot:opacity-0">
                                <span className="font-mono tabular-nums">{timeLabel}</span>
                                <span className="font-mono tabular-nums text-foreground/40">
                                  {formatDuration(item.duration_ms)}
                                </span>
                              </div>
                              <Tooltip content={t('meeting.delete')}>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(item.id)}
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
        open={batchConfirmOpen}
        title={t('meeting.batch.confirmTitle', { count: selectedIds.size })}
        description={t('meeting.batch.confirmDesc')}
        icon={
          <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-destructive/10 text-destructive">
            <Trash2 size={17} strokeWidth={1.8} />
          </span>
        }
        tone="danger"
        confirmLabel={t('meeting.batch.deleteCount', { count: selectedIds.size })}
        cancelLabel={t('meeting.cancel')}
        busy={batchDeleting}
        onConfirm={() => void handleConfirmBatchDelete()}
        onCancel={() => {
          if (!batchDeleting) setBatchConfirmOpen(false);
        }}
      />
    </div>
  );
}
