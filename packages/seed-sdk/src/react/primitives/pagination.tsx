import { ChevronLeft, ChevronRight, MoreHorizontal } from 'lucide-react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button } from './button';
import { Input } from './input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';
import { cn } from './utils';
import { useSeedUiI18n } from '../i18n/index';

export type PaginationItem = number | 'ellipsis-left' | 'ellipsis-right';

/**
 * Compute visible page buttons with boundary clamping and fixed 7-slot ellipsis compaction
 * for page counts greater than 7 so pagination controls do not jump horizontally.
 */
export function buildPaginationItems(currentPage: number, totalPages: number): PaginationItem[] {
  const safeTotal = Math.max(1, Math.floor(Number.isFinite(totalPages) ? totalPages : 1));
  const safeCurrent = Math.min(safeTotal, Math.max(1, Math.floor(Number.isFinite(currentPage) ? currentPage : 1)));
  if (safeTotal <= 7) {
    return Array.from({ length: safeTotal }, (_, index) => index + 1);
  }
  if (safeCurrent <= 3) {
    return [1, 2, 3, 4, 5, 'ellipsis-right', safeTotal];
  }
  if (safeCurrent >= safeTotal - 2) {
    return [1, 'ellipsis-left', safeTotal - 4, safeTotal - 3, safeTotal - 2, safeTotal - 1, safeTotal];
  }
  return [1, 'ellipsis-left', safeCurrent - 1, safeCurrent, safeCurrent + 1, 'ellipsis-right', safeTotal];
}

export type PaginationProps = {
  /** 1-based current page index. */
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  pageSizeOptions?: number[];
  showQuickJumper?: boolean;
  /** Optional left-side summary slot (e.g. selected rows / total amount). */
  summary?: ReactNode;
  disabled?: boolean;
  className?: string;
};

/**
 * Unified compact Studio Admin pagination bar with item totals, page size selector,
 * smart ellipsis navigation, and optional quick page jumper.
 */
export function Pagination({
  page,
  pageSize,
  total,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 20, 50, 100],
  showQuickJumper,
  summary,
  disabled = false,
  className,
}: PaginationProps) {
  const { t, locale } = useSeedUiI18n();
  const jumpSuffix = t('pagination.jumpSuffix');
  const safeTotal = Math.max(0, Math.floor(Number.isFinite(total) ? total : 0));
  const safePageSize = Math.max(1, Math.floor(Number.isFinite(pageSize) ? pageSize : 20));
  const totalPages = Math.max(1, Math.ceil(safeTotal / safePageSize));
  const safePage = Math.min(totalPages, Math.max(1, Math.floor(Number.isFinite(page) ? page : 1)));
  const items = useMemo(() => buildPaginationItems(safePage, totalPages), [safePage, totalPages]);

  const normalizedSizeOptions = useMemo(() => {
    const merged = new Set<number>(pageSizeOptions.filter((n) => Number.isFinite(n) && n > 0).map((n) => Math.floor(n)));
    merged.add(safePageSize);
    return Array.from(merged).sort((a, b) => a - b);
  }, [pageSizeOptions, safePageSize]);

  const jumperVisible = showQuickJumper ?? totalPages > 7;
  const [jumpInput, setJumpInput] = useState('');

  useEffect(() => {
    setJumpInput('');
  }, [safePage, safePageSize]);

  const commitJump = () => {
    const raw = jumpInput.trim();
    if (!raw) return;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return;
    const target = Math.min(totalPages, Math.max(1, Math.floor(parsed)));
    setJumpInput('');
    if (target !== safePage) {
      onPageChange(target);
    }
  };

  return (
    <div
      data-slot="pagination"
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-muted-foreground',
        className,
      )}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        {summary && <div className="text-foreground">{summary}</div>}
        <span className="tabular-nums">
          {t('pagination.summary', {
            total: safeTotal.toLocaleString(locale),
            page: safePage,
            totalPages,
          })}
        </span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {onPageSizeChange && (
          <div className="flex items-center gap-1.5">
            <Select
              value={String(safePageSize)}
              onValueChange={(next) => {
                const parsed = Number(next);
                if (Number.isFinite(parsed) && parsed > 0 && parsed !== safePageSize) {
                  onPageSizeChange(Math.floor(parsed));
                }
              }}
              disabled={disabled}
            >
              <SelectTrigger
                size="xs"
                aria-label={t('pagination.pageSizeAria')}
                className="w-[96px] tabular-nums"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {normalizedSizeOptions.map((sizeOpt) => (
                  <SelectItem key={sizeOpt} value={String(sizeOpt)}>
                    {t('pagination.perPage', { size: sizeOpt })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        )}

        <nav aria-label={t('pagination.navAria')} className="flex items-center gap-1">
          <Button
            variant="outline"
            size="icon-xs"
            disabled={disabled || safePage <= 1}
            onClick={() => onPageChange(safePage - 1)}
            aria-label={t('pagination.prevPage')}
          >
            <ChevronLeft size={14} />
          </Button>

          {items.map((item) =>
            typeof item === 'number' ? (
              <Button
                key={item}
                variant={item === safePage ? 'default' : 'ghost'}
                size="xs"
                disabled={disabled}
                onClick={() => {
                  if (item !== safePage) onPageChange(item);
                }}
                aria-current={item === safePage ? 'page' : undefined}
                aria-label={t('pagination.pageAria', { page: item })}
                className="min-w-7 px-2 tabular-nums"
              >
                {item}
              </Button>
            ) : (
              <span
                key={item}
                className="grid size-7 place-items-center text-muted-foreground select-none"
                aria-hidden="true"
              >
                <MoreHorizontal size={13} />
              </span>
            ),
          )}

          <Button
            variant="outline"
            size="icon-xs"
            disabled={disabled || safePage >= totalPages}
            onClick={() => onPageChange(safePage + 1)}
            aria-label={t('pagination.nextPage')}
          >
            <ChevronRight size={14} />
          </Button>
        </nav>

        {jumperVisible && (
          <form
            className="flex items-center gap-1"
            onSubmit={(event) => {
              event.preventDefault();
              commitJump();
            }}
          >
            <span>{t('pagination.jumpPrefix')}</span>
            <Input
              type="text"
              size="xs"
              inputMode="numeric"
              value={jumpInput}
              disabled={disabled}
              aria-label={t('pagination.jumpAria')}
              placeholder={String(safePage)}
              onChange={(event) => setJumpInput(event.target.value.replace(/[^\d]/g, ''))}
              onBlur={commitJump}
              className="w-12 px-1.5 text-center tabular-nums"
            />
            {jumpSuffix && <span>{jumpSuffix}</span>}
          </form>
        )}
      </div>
    </div>
  );
}
