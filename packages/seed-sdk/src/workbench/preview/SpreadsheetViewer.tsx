import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { decodeTextSmart, isCsvLikeFile } from './detect.js';
import { loadXlsxEngine } from './engine-loaders.js';

export type SpreadsheetSheetSummary = {
  name: string;
  rows: number;
  cols: number;
};

type MergeAnchor = {
  colSpan: number;
  rowSpan: number;
};

type ParsedSheetGrid = {
  name: string;
  rowCount: number;
  colCount: number;
  rows: string[][];
  mergeAnchors: Map<string, MergeAnchor>;
  mergedCovered: Set<string>;
};

export type SpreadsheetViewerProps = {
  data: ArrayBuffer | Uint8Array;
  filename?: string;
  mimeType?: string;
  initialSheet?: string;
  searchQuery: string;
  locale?: string;
  onSheetsLoaded?: (sheets: SpreadsheetSheetSummary[], activeSheet: string) => void;
};

const MAX_SHEET_ROWS = 3000;
const MAX_SHEET_COLS = 80;
const INITIAL_VISIBLE_ROWS = 400;

function columnIndexToLabel(index: number): string {
  let n = index;
  let label = '';
  while (n >= 0) {
    label = String.fromCharCode((n % 26) + 65) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
}

export function SpreadsheetViewer({
  data,
  filename,
  mimeType,
  initialSheet,
  searchQuery,
  locale,
  onSheetsLoaded,
}: SpreadsheetViewerProps) {
  const isZh = (locale ?? 'zh-CN').toLowerCase().startsWith('zh');
  const [sheets, setSheets] = useState<ParsedSheetGrid[]>([]);
  const [activeSheetName, setActiveSheetName] = useState<string>('');
  const [visibleLimit, setVisibleLimit] = useState<number>(INITIAL_VISIBLE_ROWS);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const onSheetsLoadedRef = useRef(onSheetsLoaded);
  onSheetsLoadedRef.current = onSheetsLoaded;

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    setSheets([]);
    setActiveSheetName('');
    setVisibleLimit(INITIAL_VISIBLE_ROWS);

    void (async () => {
      try {
        const XLSX = await loadXlsxEngine();
        if (cancelled) return;
        const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
        const workbook = isCsvLikeFile(mimeType, filename)
          ? XLSX.read(decodeTextSmart(bytes), { type: 'string' })
          : XLSX.read(bytes, { type: 'array' });

        const parsed: ParsedSheetGrid[] = workbook.SheetNames.map((name) => {
          const ws = workbook.Sheets[name];
          const ref = ws?.['!ref'];
          if (!ws || !ref) {
            return {
              name,
              rowCount: 0,
              colCount: 0,
              rows: [],
              mergeAnchors: new Map(),
              mergedCovered: new Set(),
            };
          }

          const range = XLSX.utils.decode_range(ref);
          const totalRows = Math.min(range.e.r + 1, MAX_SHEET_ROWS);
          const totalCols = Math.min(range.e.c + 1, MAX_SHEET_COLS);

          const mergeAnchors = new Map<string, MergeAnchor>();
          const mergedCovered = new Set<string>();
          for (const merge of ws['!merges'] ?? []) {
            if (merge.s.r >= totalRows || merge.s.c >= totalCols) continue;
            const endR = Math.min(merge.e.r, totalRows - 1);
            const endC = Math.min(merge.e.c, totalCols - 1);
            const rowSpan = endR - merge.s.r + 1;
            const colSpan = endC - merge.s.c + 1;
            if (rowSpan > 1 || colSpan > 1) {
              mergeAnchors.set(`${merge.s.r}:${merge.s.c}`, { rowSpan, colSpan });
              for (let r = merge.s.r; r <= endR; r += 1) {
                for (let c = merge.s.c; c <= endC; c += 1) {
                  if (r !== merge.s.r || c !== merge.s.c) {
                    mergedCovered.add(`${r}:${c}`);
                  }
                }
              }
            }
          }

          const rows: string[][] = [];
          for (let r = 0; r < totalRows; r += 1) {
            const row: string[] = [];
            for (let c = 0; c < totalCols; c += 1) {
              const addr = XLSX.utils.encode_cell({ r, c });
              const cell = ws[addr];
              if (!cell) {
                row.push('');
              } else if (typeof cell.w === 'string') {
                row.push(cell.w);
              } else if (cell.v !== undefined && cell.v !== null) {
                row.push(String(cell.v));
              } else {
                row.push('');
              }
            }
            rows.push(row);
          }

          return {
            name,
            rowCount: totalRows,
            colCount: totalCols,
            rows,
            mergeAnchors,
            mergedCovered,
          };
        });

        if (cancelled) return;
        const selectedName =
          (initialSheet && parsed.find((s) => s.name === initialSheet)?.name) ||
          parsed[0]?.name ||
          '';

        setSheets(parsed);
        setActiveSheetName(selectedName);
        setLoading(false);
        onSheetsLoadedRef.current?.(
          parsed.map((s) => ({ name: s.name, rows: s.rowCount, cols: s.colCount })),
          selectedName,
        );
      } catch (cause) {
        if (cancelled) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [data, filename, mimeType, initialSheet]);

  const activeSheet = useMemo(
    () => sheets.find((s) => s.name === activeSheetName) ?? sheets[0] ?? null,
    [sheets, activeSheetName],
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const indexedRows = useMemo(() => {
    if (!activeSheet) return [];
    const list = activeSheet.rows.map((cells, rowIndex) => ({ rowIndex, cells }));
    if (!normalizedQuery) return list;
    return list.filter((entry) =>
      entry.cells.some((cell) => cell.toLowerCase().includes(normalizedQuery)),
    );
  }, [activeSheet, normalizedQuery]);

  if (loading) {
    return (
      <div className="flex h-full min-h-[280px] flex-col items-center justify-center gap-2.5 text-sm text-muted-foreground">
        <Loader2 className="h-5 w-5 animate-spin text-primary" />
        <span>{isZh ? '正在解析表格数据…' : 'Parsing spreadsheet…'}</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 px-6 text-center">
        <div className="text-sm font-medium text-destructive">
          {isZh ? '表格解析失败' : 'Failed to parse spreadsheet'}
        </div>
        <div className="max-w-md text-xs text-muted-foreground">{error}</div>
      </div>
    );
  }

  if (!activeSheet) {
    return (
      <div className="flex h-full min-h-[200px] items-center justify-center text-sm text-muted-foreground">
        {isZh ? '工作簿中没有可预览的工作表' : 'No worksheets found in workbook'}
      </div>
    );
  }

  const displayedRows = indexedRows.slice(0, visibleLimit);
  const hasMore = indexedRows.length > displayedRows.length;
  const isFiltered = normalizedQuery.length > 0;

  return (
    <div data-slot="spreadsheet-preview" className="flex h-full w-full flex-col overflow-hidden bg-background">
      <div className="min-h-0 flex-1 overflow-auto">
        {activeSheet.colCount === 0 || activeSheet.rowCount === 0 ? (
          <div className="flex h-full min-h-[180px] items-center justify-center text-sm text-muted-foreground">
            {isZh ? '当前工作表为空' : 'This worksheet is empty'}
          </div>
        ) : displayedRows.length === 0 ? (
          <div className="flex h-full min-h-[180px] items-center justify-center text-sm text-muted-foreground">
            {isZh ? '未找到匹配的单元格内容' : 'No matching cells found'}
          </div>
        ) : (
          <table className="w-max min-w-full border-separate border-spacing-0 text-xs text-foreground">
            <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-sm">
              <tr>
                <th className="sticky left-0 z-20 min-w-[44px] border-b border-r border-border bg-muted px-2 py-1.5 text-center font-medium text-muted-foreground">
                  #
                </th>
                {Array.from({ length: activeSheet.colCount }, (_, colIdx) => (
                  <th
                    key={colIdx}
                    className="min-w-[96px] max-w-[320px] border-b border-r border-border px-2.5 py-1.5 text-left font-medium text-muted-foreground"
                  >
                    {columnIndexToLabel(colIdx)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {displayedRows.map(({ rowIndex, cells }) => (
                <tr key={rowIndex} className="hover:bg-muted/35">
                  <td className="sticky left-0 z-[5] border-b border-r border-border bg-muted/60 px-2 py-1.5 text-center font-mono text-[11px] text-muted-foreground">
                    {rowIndex + 1}
                  </td>
                  {cells.map((value, colIndex) => {
                    const key = `${rowIndex}:${colIndex}`;
                    if (!isFiltered && activeSheet.mergedCovered.has(key)) {
                      return null;
                    }
                    const merge = !isFiltered ? activeSheet.mergeAnchors.get(key) : undefined;
                    const highlighted = isFiltered && value.toLowerCase().includes(normalizedQuery);
                    return (
                      <td
                        key={colIndex}
                        colSpan={merge?.colSpan}
                        rowSpan={merge?.rowSpan}
                        className={`max-w-[360px] whitespace-pre-wrap break-words border-b border-r border-border/80 px-2.5 py-1.5 align-top leading-relaxed ${
                          highlighted
                            ? 'bg-primary/12 font-medium text-foreground'
                            : rowIndex === 0
                              ? 'bg-muted/25 font-medium'
                              : ''
                        }`}
                      >
                        {value}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {hasMore && (
          <div className="flex items-center justify-center border-b border-border py-3">
            <button
              type="button"
              onClick={() => setVisibleLimit((prev) => prev + INITIAL_VISIBLE_ROWS)}
              className="rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground hover:bg-accent"
            >
              {isZh
                ? `加载更多行（当前 ${displayedRows.length} / ${indexedRows.length}）`
                : `Load more rows (${displayedRows.length} / ${indexedRows.length})`}
            </button>
          </div>
        )}
      </div>

      {/* Bottom Sheet Tabs + Summary */}
      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-border bg-muted/40 px-3 py-1.5 text-xs">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" role="tablist">
          {sheets.map((sheet) => {
            const active = sheet.name === activeSheet.name;
            return (
              <button
                key={sheet.name}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setActiveSheetName(sheet.name);
                  setVisibleLimit(INITIAL_VISIBLE_ROWS);
                }}
                className={`shrink-0 rounded-md px-2.5 py-1 text-xs transition-colors ${
                  active
                    ? 'bg-background font-medium text-foreground shadow-xs border border-border'
                    : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
                }`}
              >
                {sheet.name}
              </button>
            );
          })}
        </div>
        <div className="shrink-0 text-[11px] text-muted-foreground">
          {isFiltered
            ? isZh
              ? `匹配 ${indexedRows.length} / ${activeSheet.rowCount} 行`
              : `${indexedRows.length} / ${activeSheet.rowCount} rows`
            : isZh
              ? `${activeSheet.rowCount} 行 × ${activeSheet.colCount} 列`
              : `${activeSheet.rowCount} rows × ${activeSheet.colCount} cols`}
        </div>
      </div>
    </div>
  );
}
