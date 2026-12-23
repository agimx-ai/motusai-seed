import { FileText, Paperclip, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Tooltip } from '@motus-ai/seed-sdk/react';
import type { WorkbenchAttachmentDraft } from '../workbench/workbench-attachments';

type FileBadgeStyle = {
  label: string;
  cls: string;
};

function getFileBadge(name: string, kind: WorkbenchAttachmentDraft['attachment']['kind']): FileBadgeStyle {
  if (kind === 'image') {
    return { label: 'IMG', cls: 'bg-sky-500/14 text-sky-700 dark:text-sky-300' };
  }
  const dot = name.lastIndexOf('.');
  const ext = dot >= 0 ? name.slice(dot + 1).toUpperCase() : '';
  if (ext === 'PDF') return { label: 'PDF', cls: 'bg-rose-500/14 text-rose-700 dark:text-rose-300' };
  if (ext === 'XLSX' || ext === 'XLS' || ext === 'CSV' || ext === 'TSV') {
    return { label: ext, cls: 'bg-emerald-500/14 text-emerald-700 dark:text-emerald-300' };
  }
  if (ext === 'DOCX' || ext === 'DOC') {
    return { label: ext, cls: 'bg-blue-500/14 text-blue-700 dark:text-blue-300' };
  }
  if (ext === 'PPTX' || ext === 'PPT') {
    return { label: ext, cls: 'bg-orange-500/14 text-orange-700 dark:text-orange-300' };
  }
  if (ext === 'ZIP' || ext === 'TAR' || ext === 'GZ') {
    return { label: ext, cls: 'bg-amber-500/14 text-amber-700 dark:text-amber-300' };
  }
  if (ext && ext.length <= 5) {
    return { label: ext, cls: 'bg-zinc-500/14 text-zinc-700 dark:text-zinc-300' };
  }
  return { label: 'FILE', cls: 'bg-zinc-500/14 text-zinc-700 dark:text-zinc-300' };
}

function formatFileSize(bytes?: number): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function MiniSnapshotFace({ item }: { item: WorkbenchAttachmentDraft }) {
  const name = item.attachment.name || '文件';
  const badge = getFileBadge(name, item.attachment.kind);

  if (item.previewUrl) {
    return (
      <img
        src={item.previewUrl}
        alt={name}
        draggable={false}
        className="h-full w-full rounded-[9px] object-cover select-none"
      />
    );
  }

  return (
    <div className="flex h-full w-full flex-col justify-between rounded-[9px] bg-gradient-to-b from-white to-zinc-50/95 p-1.5 text-left dark:from-zinc-800 dark:to-zinc-900">
      <div className="flex items-center justify-between gap-1">
        <span className={`inline-flex rounded-[4px] px-1 py-[1px] font-mono text-[8px] font-semibold leading-none ${badge.cls}`}>
          {badge.label}
        </span>
        <FileText size={9} className="shrink-0 text-muted-foreground/50" />
      </div>
      {item.previewText ? (
        <p className="m-0 line-clamp-2 font-mono text-[6.5px] leading-[1.3] text-muted-foreground/75">
          {item.previewText}
        </p>
      ) : (
        <div className="space-y-[3px] px-0.5 py-0.5" aria-hidden="true">
          <div className="h-[2.5px] w-[82%] rounded-full bg-foreground/12" />
          <div className="h-[2.5px] w-[64%] rounded-full bg-foreground/10" />
        </div>
      )}
      <div className="truncate text-[8.5px] font-medium leading-tight text-foreground/85">
        {name}
      </div>
    </div>
  );
}

/**
 * Floating miniature file snapshot held at Bloub's upper-left shoulder.
 * - While dragging files over the stage (with 0 attached yet): shows a subtle catch landing slot.
 * - With 1 file: crisp tilted rounded thumbnail / miniature doc card + hover remove button.
 * - With 2+ files: fanned micro-stack with count badge; click opens a compact inspect/remove tray.
 */
export function HomeAttachedFilesSnapshot({
  attachments,
  isDraggingFiles,
  reducedMotion,
  onRemove,
  onClearAll,
  onPickMore,
}: {
  attachments: readonly WorkbenchAttachmentDraft[];
  isDraggingFiles: boolean;
  reducedMotion: boolean;
  onRemove: (id: string) => void;
  onClearAll: () => void;
  onPickMore: () => void;
}) {
  const [trayOpen, setTrayOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (attachments.length === 0) setTrayOpen(false);
  }, [attachments.length]);

  useEffect(() => {
    if (!trayOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setTrayOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setTrayOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [trayOpen]);

  if (attachments.length === 0 && !isDraggingFiles) {
    return null;
  }

  // Subtle landing catch target at Bloub's upper-left shoulder while dragging files over stage
  if (attachments.length === 0 && isDraggingFiles) {
    return (
      <div
        data-testid="home-file-drop-target"
        className="pointer-events-none absolute -left-[62px] -top-[4px] z-20"
      >
        <div className="home-file-snapshot-enter flex h-[58px] w-[76px] -rotate-[6deg] flex-col items-center justify-center gap-1 rounded-[11px] border-2 border-dashed border-foreground/35 bg-background/85 text-muted-foreground shadow-[0_8px_22px_-8px_rgba(15,23,42,0.2)] backdrop-blur-md dark:bg-zinc-900/85">
          <Paperclip size={13} className="text-foreground/70" />
          <span className="text-[9px] font-medium text-foreground/75">松手接住</span>
        </div>
      </div>
    );
  }

  const front = attachments[attachments.length - 1]!;
  const extraCount = attachments.length - 1;
  const tooltipText =
    attachments.length === 1
      ? `${front.attachment.name} · 点击管理`
      : `已接住 ${attachments.length} 个文件 · 点击管理`;

  return (
    <div
      ref={rootRef}
      data-testid="home-attached-files-snapshot"
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="absolute -left-[62px] -top-[4px] z-20"
    >
      <div className="group relative">
        {/* Back fanned cards when 2+ files are held */}
        {extraCount >= 2 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 -rotate-[13deg] -translate-x-[3px] translate-y-[3px] rounded-[11px] border-2 border-white/95 bg-zinc-100/95 ring-1 ring-black/[0.08] shadow-sm dark:border-zinc-700/90 dark:bg-zinc-800/90 dark:ring-white/[0.14]"
          />
        )}
        {extraCount >= 1 && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 rotate-[7deg] translate-x-[4px] translate-y-[2px] rounded-[11px] border-2 border-white/95 bg-white/95 ring-1 ring-black/[0.09] shadow-sm dark:border-zinc-700/90 dark:bg-zinc-800/95 dark:ring-white/[0.14]"
          />
        )}

        <Tooltip content={tooltipText} side="top">
          <button
            type="button"
            aria-label={tooltipText}
            aria-expanded={trayOpen}
            onClick={() => setTrayOpen((v) => !v)}
            className={`relative block h-[58px] w-[76px] cursor-pointer overflow-hidden rounded-[11px] border-2 border-white bg-white p-0 ring-1 ring-black/[0.09] shadow-[0_10px_24px_-6px_rgba(15,23,42,0.2),0_2px_6px_rgba(15,23,42,0.08)] transition-all duration-300 ease-out dark:border-zinc-700 dark:bg-zinc-900 dark:ring-white/[0.15] dark:shadow-[0_12px_28px_-6px_rgba(0,0,0,0.62)] ${
              isDraggingFiles
                ? 'scale-[1.08] rotate-0 ring-2 ring-foreground/30'
                : trayOpen
                  ? 'scale-[1.04] rotate-0'
                  : '-rotate-[6deg] hover:scale-[1.06] hover:rotate-0'
            } ${reducedMotion ? '' : 'home-file-snapshot-enter'}`}
          >
            <MiniSnapshotFace item={front} />
          </button>
        </Tooltip>

        {/* Multi-file count badge */}
        {extraCount > 0 && (
          <span className="pointer-events-none absolute -bottom-1.5 -right-1.5 z-10 inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-foreground px-1 text-[9.5px] font-semibold text-background shadow-sm">
            +{extraCount}
          </span>
        )}

        {/* Quick-remove button for single file (hover/focus) */}
        {extraCount === 0 && (
          <button
            type="button"
            aria-label={`移除 ${front.attachment.name}`}
            onClick={() => onRemove(front.id)}
            className="absolute -right-1.5 -top-1.5 z-10 grid size-[18px] place-items-center rounded-full bg-foreground text-background opacity-0 shadow-sm transition-opacity hover:opacity-100 group-hover:opacity-100 focus:opacity-100"
          >
            <X size={10} strokeWidth={2.4} />
          </button>
        )}
      </div>

      {/* Compact Liquid Glass File Tray Popover — expands left of Bloub so face & greeting stay completely unobstructed */}
      {trayOpen && (
        <div
          role="dialog"
          aria-label="已接住的文件"
          className="absolute right-0 top-[68px] z-30 w-[256px] rounded-2xl border border-black/[0.08] bg-white/94 p-2.5 text-left shadow-[0_16px_38px_-10px_rgba(15,23,42,0.22),0_4px_12px_rgba(15,23,42,0.06)] backdrop-blur-xl dark:border-white/[0.12] dark:bg-zinc-900/94 dark:shadow-[0_18px_44px_-10px_rgba(0,0,0,0.65)]"
        >
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-[11.5px] font-semibold text-foreground">
              小黑手里的文件（{attachments.length}）
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => {
                  setTrayOpen(false);
                  onPickMore();
                }}
                className="inline-flex h-5 items-center gap-0.5 rounded-md px-1.5 text-[10.5px] font-medium text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
              >
                <Plus size={10.5} />
                添加
              </button>
              <button
                type="button"
                onClick={() => {
                  setTrayOpen(false);
                  onClearAll();
                }}
                aria-label="清空全部文件"
                className="inline-flex h-5 items-center gap-0.5 rounded-md px-1.5 text-[10.5px] text-muted-foreground transition-colors hover:bg-red-500/10 hover:text-red-600"
              >
                <Trash2 size={10} />
                清空
              </button>
            </div>
          </div>

          <ul className="m-0 max-h-[200px] space-y-1 overflow-y-auto p-0">
            {attachments.map((item) => {
              const badge = getFileBadge(item.attachment.name, item.attachment.kind);
              const sizeStr = formatFileSize(item.attachment.size);
              return (
                <li
                  key={item.id}
                  className="flex list-none items-center gap-2 rounded-xl bg-black/[0.03] px-2 py-1.5 dark:bg-white/[0.05]"
                >
                  {item.previewUrl ? (
                    <img
                      src={item.previewUrl}
                      alt={item.attachment.name}
                      className="size-7 shrink-0 rounded-md object-cover"
                    />
                  ) : (
                    <span
                      className={`grid size-7 shrink-0 place-items-center rounded-md font-mono text-[8.5px] font-semibold ${badge.cls}`}
                    >
                      {badge.label}
                    </span>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[11.5px] font-medium text-foreground">
                      {item.attachment.name}
                    </div>
                    {sizeStr && (
                      <div className="text-[10px] text-muted-foreground">{sizeStr}</div>
                    )}
                  </div>
                  <button
                    type="button"
                    aria-label={`移除 ${item.attachment.name}`}
                    onClick={() => onRemove(item.id)}
                    className="grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-black/[0.06] hover:text-destructive dark:hover:bg-white/[0.1]"
                  >
                    <X size={11} />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}
