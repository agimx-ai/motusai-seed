import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CanvasCommentPill } from '../../components/CanvasCommentPill';
import type { WorkbenchCanvasSelection } from './workbench-canvas-context';

type WorkbenchCanvasCommentOverlayProps = {
  selections: readonly WorkbenchCanvasSelection[];
  activeSelectionId: string | null;
  variant?: 'annotation' | 'reference';
  resolvedTheme: 'light' | 'dark';
  previewScale?: number;
  voiceShortcutLabel?: string;
  onActiveSelectionChange: (id: string | null) => void;
  onUpdateComment: (id: string, comment: string) => void;
  onRemoveSelection: (id: string) => void;
};

/**
 * Floating blue teardrop comment pins and shared frosted voice-enabled comment pill
 * rendered over the sandboxed workbench viewport for multi-region inspection.
 */
export function WorkbenchCanvasCommentOverlay({
  selections,
  activeSelectionId,
  variant = 'annotation',
  resolvedTheme,
  previewScale = 1,
  voiceShortcutLabel,
  onActiveSelectionChange,
  onUpdateComment,
  onRemoveSelection,
}: WorkbenchCanvasCommentOverlayProps) {
  const { t } = useTranslation();
  const isReference = variant === 'reference';
  const indexedVisualSelections = selections
    .map((item, idx) => ({ item, index: idx + 1 }))
    .filter(({ item }) => item.mode !== 'entity');
  const containerRef = useRef<HTMLDivElement>(null);
  const voiceActiveRef = useRef(false);
  const [containerSize, setContainerSize] = useState<{ width: number; height: number }>({
    width: 1200,
    height: 800,
  });

  const activeSelection =
    indexedVisualSelections.find(({ item }) => item.id && item.id === activeSelectionId)?.item ?? null;

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => {
      const width = Math.max(240, el.clientWidth);
      const height = Math.max(200, el.clientHeight);
      setContainerSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  if (indexedVisualSelections.length === 0) return null;

  const safeScale = previewScale > 0.2 && Number.isFinite(previewScale) ? previewScale : 1;
  const inverseZoom = safeScale !== 1 ? 1 / safeScale : undefined;

  return (
    <div
      ref={containerRef}
      className="pointer-events-none absolute inset-0 z-20 overflow-visible"
    >
      {activeSelection && (
        <div
          data-canvas-comment-backdrop="true"
          aria-hidden="true"
          onPointerDown={(event) => {
            event.preventDefault();
            event.stopPropagation();
          }}
          onClick={(event) => {
            event.stopPropagation();
            if (!voiceActiveRef.current && activeSelection.id) {
              onUpdateComment(activeSelection.id, (activeSelection.comment ?? '').trim());
              onActiveSelectionChange(null);
            }
          }}
          className="pointer-events-auto absolute inset-0 z-0"
        />
      )}
      {indexedVisualSelections.map(({ item, index }) => {
        if (!item.id || item.visible === false) return null;
        const isActive = item.id === activeSelectionId;
        const hasComment = Boolean(item.comment?.trim());

        const anchorX = item.anchor?.x ?? item.rect.x + Math.min(28, item.rect.width * 0.25);
        const anchorY = item.anchor?.y ?? item.rect.y + Math.min(24, item.rect.height * 0.35);
        const pinX = Math.max(18, Math.min(containerSize.width - 18, anchorX));
        const pinY = Math.max(18, Math.min(containerSize.height - 18, anchorY));

        const estPillW = 310 * (inverseZoom ?? 1);
        const estPillH = 54 * (inverseZoom ?? 1);
        const openLeft = pinX + estPillW + 24 > containerSize.width && pinX > estPillW + 20;
        const clampedTop = Math.max(10 + estPillH / 2, Math.min(containerSize.height - 10 - estPillH / 2, pinY));

        return (
          <div
            key={item.id}
            data-canvas-comment-pin={item.id}
            className={`pointer-events-none absolute ${isActive ? 'z-30' : 'z-10'}`}
            style={{ left: `${pinX}px`, top: `${pinY}px` }}
          >
            {/* Blue Teardrop Pin */}
            <div
              className="pointer-events-auto relative -translate-x-1/2 -translate-y-1/2"
              style={inverseZoom ? { zoom: inverseZoom } : undefined}
            >
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onActiveSelectionChange(isActive ? null : item.id!);
                }}
                aria-label={
                  hasComment
                    ? t('workbench.commentOverlay.selectionAriaWithComment', {
                        index,
                        label: item.label,
                        comment: item.comment,
                        defaultValue: `选区 ${index}：${item.label}（${item.comment}）`,
                      })
                    : t('workbench.commentOverlay.selectionAria', {
                        index,
                        label: item.label,
                        defaultValue: `选区 ${index}：${item.label}`,
                      })
                }
                aria-expanded={isActive}
                title={
                  hasComment
                    ? `${item.label}：${item.comment}`
                    : isReference
                      ? t('workbench.commentOverlay.clickToAddNote', {
                          label: item.label,
                          defaultValue: `${item.label} · 点击补充说明`,
                        })
                      : t('workbench.commentOverlay.clickToComment', {
                          label: item.label,
                          defaultValue: `${item.label} · 点击添加评论`,
                        })
                }
                className={`group relative grid h-7 w-7 cursor-pointer place-items-center rounded-full rounded-bl-[4px] border-2 border-white bg-[#2b92ff] text-[11px] font-semibold text-white shadow-[0_6px_18px_-3px_rgba(43,146,255,0.58)] transition-transform hover:scale-105 ${
                  isActive ? 'scale-110 ring-2 ring-[#2b92ff]/35' : ''
                }`}
              >
                <span className="tabular-nums leading-none">{index}</span>
              </button>
            </div>

            {/* Active Shared Frosted Pill Comment Composer */}
            {isActive && (
              <div
                className="pointer-events-auto absolute z-30"
                style={{
                  top: `${clampedTop - pinY}px`,
                  ...(openLeft
                    ? { right: `${18 * (inverseZoom ?? 1)}px` }
                    : { left: `${18 * (inverseZoom ?? 1)}px` }),
                  transform: 'translateY(-50%)',
                }}
              >
                <CanvasCommentPill
                  selectionId={item.id}
                  index={index}
                  label={item.label}
                  comment={item.comment ?? ''}
                  variant={variant}
                  resolvedTheme={resolvedTheme}
                  inverseZoom={inverseZoom}
                  voiceShortcutLabel={voiceShortcutLabel}
                  onChangeComment={(next) => onUpdateComment(item.id!, next)}
                  onSaveAndClose={(trimmed) => {
                    onUpdateComment(item.id!, trimmed);
                    onActiveSelectionChange(null);
                  }}
                  onCancel={() => onActiveSelectionChange(null)}
                  onRemove={() => onRemoveSelection(item.id!)}
                  onVoiceActiveChange={(active) => {
                    voiceActiveRef.current = active;
                  }}
                />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
