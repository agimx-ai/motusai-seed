import { toast } from '@motus-ai/seed-sdk';
import { Tooltip } from '@motus-ai/seed-sdk/react';
import { CheckCircle2, ExternalLink, FileAudio, Mic, Trash2 } from 'lucide-react';
import { useMemo, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { MeetingRecord } from '../../../shared/meeting';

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

type MeetingHistoryListProps = {
  items: MeetingRecord[];
  query: string;
  onSelect: (id: string) => void;
  onDelete: (id: string) => Promise<void>;
  onOpenExternalUrl: (url: string) => void;
  onRevealFile: (filePath: string) => void;
  onImportAudioFile: (filePath: string) => void;
};

export function MeetingHistoryList({
  items,
  query,
  onSelect,
  onDelete,
  onOpenExternalUrl,
  onRevealFile,
  onImportAudioFile,
}: MeetingHistoryListProps) {
  const { t, i18n } = useTranslation();
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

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
      className="relative flex min-w-0 w-full flex-1 flex-col px-7 py-5"
    >
      {dragActive && (
        <div className="pointer-events-none absolute inset-4 z-20 flex flex-col items-center justify-center rounded-2xl border-2 border-dashed border-blue-500/45 bg-blue-500/[0.06] backdrop-blur-xs">
          <FileAudio size={24} className="mb-2 text-blue-600 dark:text-blue-400" />
          <p className="text-[13.5px] font-medium text-blue-700 dark:text-blue-300">{t('meeting.dropAudioHint')}</p>
        </div>
      )}

      <div className="mx-auto flex min-w-0 w-full max-w-4xl flex-1 flex-col">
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
          <div className="grid min-w-0 grid-cols-1 gap-6">
            {groups.map((group) => (
              <section key={group.key} className="grid min-w-0 grid-cols-1 gap-1">
                <h2 className="pb-1 text-[11.5px] font-medium tracking-wide text-foreground/45">
                  {t(`meeting.groups.${group.key}`)}
                </h2>

                <div className="divide-y divide-black/[0.04] dark:divide-white/[0.05]">
                  {group.items.map((item) => {
                    const isLive = item.status === 'recording' || item.status === 'paused';
                    const confirming = confirmDeleteId === item.id;
                    const timeLabel = new Date(item.created_at).toLocaleTimeString(i18n.language, {
                      hour: '2-digit',
                      minute: '2-digit',
                    });

                    return (
                      <div key={item.id} className="py-0.5">
                        <div className="group -mx-3 flex min-w-0 items-center justify-between gap-3 rounded-xl px-3 py-2.5 transition-colors hover:bg-black/[0.035] dark:hover:bg-white/[0.045]">
                          <button
                            type="button"
                            onClick={() => onSelect(item.id)}
                            className="flex min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <span
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${
                                isLive
                                  ? 'bg-blue-500/15 text-blue-600 dark:text-blue-400'
                                  : 'bg-black/[0.04] text-foreground/50 dark:bg-white/[0.06]'
                              }`}
                            >
                              <Mic size={14} />
                            </span>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2">
                                <span className="truncate text-[13.5px] font-medium text-foreground">
                                  {item.title || t('meeting.untitled')}
                                </span>
                                {isLive && (
                                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-500/12 px-2 py-0.5 text-[10.5px] font-medium text-blue-600 dark:text-blue-400">
                                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-blue-500" />
                                    {t(`meeting.status.${item.status}`)}
                                  </span>
                                )}
                              </div>
                              {item.summary?.overview && (
                                <p className="mt-0.5 truncate text-[12px] text-foreground/50">{item.summary.overview}</p>
                              )}
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-2.5 text-[12px] text-foreground/45">
                            {!confirming &&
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
                                  className="rounded bg-rose-600 px-1.5 py-0.5 font-medium text-white hover:bg-rose-500"
                                >
                                  {t('meeting.delete')}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="px-1 text-foreground/65 hover:text-foreground"
                                >
                                  {t('meeting.cancel')}
                                </button>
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
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
