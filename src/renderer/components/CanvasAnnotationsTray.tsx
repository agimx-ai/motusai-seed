import { Tooltip } from '@motus-ai/seed-sdk/react';
import { MessageSquareText, Pencil, Trash2, X } from 'lucide-react';
import { forwardRef } from 'react';
import { useTranslation } from 'react-i18next';

export type CanvasAnnotationTrayItem = {
  id?: string;
  key: string;
  index: number;
  label: string;
  tagName?: string;
  mode?: 'element' | 'region';
  comment?: string;
};

/**
 * Unified "N 条注释" summary pill reused above both Workbench's assistant composer
 * and Delegate ("代劳")'s floating composer.
 */
export const CanvasAnnotationsSummaryPill = forwardRef<
  HTMLDivElement,
  {
    count: number;
    onClick?: () => void;
    onMouseEnter?: () => void;
    onMouseLeave?: () => void;
    onClearAll?: () => void;
  }
>(function CanvasAnnotationsSummaryPill(
  { count, onClick, onMouseEnter, onMouseLeave, onClearAll },
  ref,
) {
  const { t } = useTranslation();
  if (count <= 0) return null;
  return (
    <div
      ref={ref}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="group/ann inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/55 py-1 pr-1.5 pl-2.5 text-[12px] font-medium text-foreground transition-colors hover:border-border/90 hover:bg-muted"
    >
      <button
        type="button"
        onClick={onClick}
        className="flex cursor-pointer items-center gap-1.5 text-left focus:outline-none"
      >
        <MessageSquareText size={13} className="shrink-0 text-muted-foreground" />
        <span className="tabular-nums">
          {t('workbench.assistant.annotationsCount', {
            count,
            defaultValue: `${count} 条注释`,
          })}
        </span>
      </button>
      {onClearAll && (
        <Tooltip content={t('workbench.assistant.clearAllAnnotations', '清空全部注释')}>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onClearAll();
            }}
            aria-label={t('workbench.assistant.clearAnnotationsAria', '清空注释')}
            className="grid h-4 w-4 cursor-pointer place-items-center rounded-full bg-foreground/80 text-background transition-opacity hover:opacity-90"
          >
            <X size={10} strokeWidth={2.5} />
          </button>
        </Tooltip>
      )}
    </div>
  );
});

/**
 * Unified annotation list preview card reused by both Workbench's inline overlay slot
 * and Delegate ("代劳")'s top-most `BrowserPopoverOverlay`.
 */
export function CanvasAnnotationsPreviewCard({
  items,
  onFocusItem,
  onRemoveItem,
  onMouseEnter,
  onMouseLeave,
  className = '',
}: {
  items: readonly CanvasAnnotationTrayItem[];
  onFocusItem?: (id: string) => void;
  onRemoveItem?: (id?: string) => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  return (
    <div
      role="region"
      aria-label={t('workbench.assistant.annotationsPreviewAria', '选区注释预览')}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={`w-full max-w-[360px] overflow-hidden rounded-xl border border-border bg-popover/98 text-popover-foreground shadow-xl backdrop-blur-xl ${className}`}
    >
      <div className="max-h-[260px] divide-y divide-border/75 overflow-y-auto">
        {items.map((item) => {
          const commentText = item.comment?.trim();
          return (
            <div key={item.key} className="px-3 py-2.5 transition-colors hover:bg-muted/45">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded bg-[#2b92ff]/15 text-[10px] font-semibold text-[#007aff] tabular-nums dark:text-[#60a5fa]">
                    {item.index}
                  </span>
                  <span className="shrink-0 rounded border border-border/80 bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] leading-none text-muted-foreground">
                    {item.tagName || (item.mode === 'region' ? 'region' : 'el')}
                  </span>
                  <span className="truncate text-[12px] font-medium text-foreground">{item.label}</span>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  {onFocusItem && item.id && (
                    <button
                      type="button"
                      onClick={() => onFocusItem(item.id!)}
                      title={t('workbench.assistant.editAnnotationTitle', '跳转并编辑注释')}
                      aria-label={t('workbench.assistant.editAnnotationAria', {
                        index: item.index,
                        defaultValue: `编辑注释 ${item.index}`,
                      })}
                      className="grid h-6 w-6 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <Pencil size={12.5} />
                    </button>
                  )}
                  {onRemoveItem && (
                    <button
                      type="button"
                      onClick={() => onRemoveItem(item.id)}
                      title={t('workbench.assistant.deleteAnnotationTitle', '删除注释')}
                      aria-label={t('workbench.assistant.deleteAnnotationAria', {
                        index: item.index,
                        defaultValue: `删除注释 ${item.index}`,
                      })}
                      className="grid h-6 w-6 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 size={12.5} />
                    </button>
                  )}
                </div>
              </div>
              <p
                className={`mt-1.5 whitespace-pre-wrap break-words text-[12px] leading-snug ${
                  commentText ? 'text-foreground' : 'italic text-muted-foreground/70'
                }`}
              >
                {commentText || t('workbench.assistant.emptyAnnotation', '未添加评论')}
              </p>
            </div>
          );
        })}
      </div>
    </div>
  );
}
