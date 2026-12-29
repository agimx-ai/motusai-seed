import { Tooltip } from '@motus-ai/seed-sdk/react';
import { MessageSquareText, Pencil, Quote, Trash2, X } from 'lucide-react';
import { forwardRef } from 'react';
import { useTranslation } from 'react-i18next';

export type CanvasAnnotationTrayVariant = 'annotation' | 'reference';

export type CanvasAnnotationTrayItem = {
  id?: string;
  key: string;
  index: number;
  label: string;
  tagName?: string;
  mode?: 'element' | 'region' | 'entity';
  kind?: string;
  summary?: string;
  comment?: string;
};

/**
 * Unified summary pill ("N 条注释" / "N 条引用" or single reference label) reused above
 * Workbench Builder, Workbench Business Copilot, and Delegate ("代劳") composers.
 */
export const CanvasAnnotationsSummaryPill = forwardRef<
  HTMLDivElement,
  {
    count: number;
    variant?: CanvasAnnotationTrayVariant;
    /** Optional label shown inline on the pill when `variant === 'reference'` and `count === 1`. */
    singleLabel?: string;
    /** Optional short business kind tag shown before `singleLabel` (e.g. "SKU", "订单"). */
    singleKind?: string;
    onClick?: () => void;
    onMouseEnter?: () => void;
    onMouseLeave?: () => void;
    onClearAll?: () => void;
  }
>(function CanvasAnnotationsSummaryPill(
  {
    count,
    variant = 'annotation',
    singleLabel,
    singleKind,
    onClick,
    onMouseEnter,
    onMouseLeave,
    onClearAll,
  },
  ref,
) {
  const { t } = useTranslation();
  if (count <= 0) return null;
  const isReference = variant === 'reference';
  const showSingleInline = isReference && count === 1 && Boolean(singleLabel?.trim());
  const cleanKind = singleKind?.trim();
  const clearTooltip = isReference
    ? t('workbench.assistant.clearAllReferences', '清空全部引用')
    : t('workbench.assistant.clearAllAnnotations', '清空全部注释');
  const clearAria = isReference
    ? t('workbench.assistant.clearReferencesAria', '清空引用')
    : t('workbench.assistant.clearAnnotationsAria', '清空注释');

  return (
    <div
      ref={ref}
      data-slot={isReference ? 'workbench-reference-summary-pill' : 'workbench-annotation-summary-pill'}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className="group/ann inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-muted/55 py-1 pr-1.5 pl-2.5 text-[12px] font-medium text-foreground transition-colors hover:border-border/90 hover:bg-muted"
    >
      <button
        type="button"
        onClick={onClick}
        className="flex min-w-0 cursor-pointer items-center gap-1.5 text-left focus:outline-none"
      >
        {isReference ? (
          <Quote size={12.5} className="shrink-0 text-muted-foreground" />
        ) : (
          <MessageSquareText size={13} className="shrink-0 text-muted-foreground" />
        )}
        {showSingleInline ? (
          <span className="flex min-w-0 items-center gap-1">
            {cleanKind && (
              <>
                <span className="shrink-0 text-[11px] font-medium text-muted-foreground">{cleanKind}</span>
                <span className="shrink-0 text-muted-foreground/50">·</span>
              </>
            )}
            <span className="max-w-[200px] truncate">{singleLabel!.trim()}</span>
          </span>
        ) : (
          <span className="tabular-nums">
            {isReference
              ? t('workbench.assistant.referencesCount', {
                  count,
                  defaultValue: `${count} 条引用`,
                })
              : t('workbench.assistant.annotationsCount', {
                  count,
                  defaultValue: `${count} 条注释`,
                })}
          </span>
        )}
      </button>
      {onClearAll && (
        <Tooltip content={clearTooltip}>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onClearAll();
            }}
            aria-label={clearAria}
            className="grid h-4 w-4 shrink-0 cursor-pointer place-items-center rounded-full bg-foreground/80 text-background transition-opacity hover:opacity-90"
          >
            <X size={10} strokeWidth={2.5} />
          </button>
        </Tooltip>
      )}
    </div>
  );
});

/**
 * Unified annotation / reference list preview card reused by Workbench Builder,
 * Workbench Business Copilot, and Delegate ("代劳")'s top-most `BrowserPopoverOverlay`.
 */
export function CanvasAnnotationsPreviewCard({
  items,
  variant = 'annotation',
  onFocusItem,
  onRemoveItem,
  onMouseEnter,
  onMouseLeave,
  className = '',
}: {
  items: readonly CanvasAnnotationTrayItem[];
  variant?: CanvasAnnotationTrayVariant;
  onFocusItem?: (id: string) => void;
  onRemoveItem?: (id?: string) => void;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  className?: string;
}) {
  const { t } = useTranslation();
  if (items.length === 0) return null;
  const isReference = variant === 'reference';

  return (
    <div
      role="region"
      data-slot={isReference ? 'workbench-reference-preview-card' : 'workbench-annotation-preview-card'}
      aria-label={
        isReference
          ? t('workbench.assistant.referencesPreviewAria', '引用内容预览')
          : t('workbench.assistant.annotationsPreviewAria', '选区注释预览')
      }
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={`w-full max-w-[360px] overflow-hidden rounded-xl border border-border bg-popover/98 text-popover-foreground shadow-xl backdrop-blur-xl ${className}`}
    >
      <div className="max-h-[260px] divide-y divide-border/75 overflow-y-auto">
        {items.map((item) => {
          const isEntity = item.mode === 'entity';
          const commentText = item.comment?.trim();
          const summaryText = item.summary?.trim();
          const badgeLabel = isEntity
            ? item.kind?.trim() || t('workbench.assistant.referenceKindDefault', '对象')
            : item.tagName || (item.mode === 'region' ? 'region' : 'el');
          const secondaryText = commentText || summaryText || '';
          const canFocus = Boolean(onFocusItem && item.id && !isEntity);

          return (
            <div key={item.key} className="px-3 py-2.5 transition-colors hover:bg-muted/45">
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded bg-[#2b92ff]/15 text-[10px] font-semibold text-[#007aff] tabular-nums dark:text-[#60a5fa]">
                    {item.index}
                  </span>
                  <span
                    className={`shrink-0 rounded border border-border/80 bg-muted/60 px-1.5 py-0.5 text-[10px] leading-none text-muted-foreground ${
                      isEntity ? 'font-medium' : 'font-mono'
                    }`}
                  >
                    {badgeLabel}
                  </span>
                  <span className="truncate text-[12px] font-medium text-foreground">{item.label}</span>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  {canFocus && (
                    <button
                      type="button"
                      onClick={() => onFocusItem!(item.id!)}
                      title={
                        isReference
                          ? t('workbench.assistant.editReferenceNoteTitle', '定位并补充说明')
                          : t('workbench.assistant.editAnnotationTitle', '跳转并编辑注释')
                      }
                      aria-label={
                        isReference
                          ? t('workbench.assistant.editReferenceNoteAria', {
                              index: item.index,
                              defaultValue: `定位并补充引用 ${item.index}`,
                            })
                          : t('workbench.assistant.editAnnotationAria', {
                              index: item.index,
                              defaultValue: `编辑注释 ${item.index}`,
                            })
                      }
                      className="grid h-6 w-6 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                    >
                      <Pencil size={12.5} />
                    </button>
                  )}
                  {onRemoveItem && (
                    <button
                      type="button"
                      onClick={() => onRemoveItem(item.id)}
                      title={
                        isReference
                          ? t('workbench.assistant.deleteReferenceTitle', '移除引用')
                          : t('workbench.assistant.deleteAnnotationTitle', '删除注释')
                      }
                      aria-label={
                        isReference
                          ? t('workbench.assistant.deleteReferenceAria', {
                              index: item.index,
                              defaultValue: `移除引用 ${item.index}`,
                            })
                          : t('workbench.assistant.deleteAnnotationAria', {
                              index: item.index,
                              defaultValue: `删除注释 ${item.index}`,
                            })
                      }
                      className="grid h-6 w-6 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 size={12.5} />
                    </button>
                  )}
                </div>
              </div>
              {secondaryText ? (
                <p
                  className={`mt-1.5 whitespace-pre-wrap break-words text-[12px] leading-snug ${
                    commentText ? 'text-foreground' : 'text-muted-foreground'
                  }`}
                >
                  {secondaryText}
                </p>
              ) : !isReference ? (
                <p className="mt-1.5 whitespace-pre-wrap break-words text-[12px] leading-snug italic text-muted-foreground/70">
                  {t('workbench.assistant.emptyAnnotation', '未添加评论')}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
    </div>
  );
}
