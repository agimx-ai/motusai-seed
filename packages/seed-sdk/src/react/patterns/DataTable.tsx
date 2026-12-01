import {
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Pagination } from '../primitives/pagination';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../primitives/table';
import { cn } from '../primitives/utils';
import { useSeedUiI18n } from '../i18n/index';

export type { ColumnDef } from '@tanstack/react-table';

export type DataTablePaginationConfig = {
  /** 'client' slices in-memory data automatically; 'server' pairs with external/useDatasetQuery pagination. */
  mode?: 'client' | 'server';
  /** 1-based current page (required in server mode; optional initial/controlled page in client mode). */
  page?: number;
  pageSize?: number;
  total?: number;
  pageSizeOptions?: number[];
  showQuickJumper?: boolean;
  summary?: ReactNode;
  onPageChange?: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
};

export function DataTable<TData>({
  columns,
  data,
  emptyText,
  stickyHeader = false,
  bordered = true,
  sortable = false,
  pagination,
  containerClassName,
  onRowClick,
  getRowId,
}: {
  columns: ColumnDef<TData, unknown>[];
  data: TData[];
  emptyText?: string;
  stickyHeader?: boolean;
  bordered?: boolean;
  sortable?: boolean;
  pagination?: boolean | DataTablePaginationConfig;
  containerClassName?: string;
  onRowClick?: (row: TData) => void;
  getRowId?: (row: TData, index: number) => string;
}) {
  const { t } = useSeedUiI18n();
  const resolvedEmptyText = emptyText ?? t('dataTable.emptyText');
  const [sorting, setSorting] = useState<SortingState>([]);
  const paginationConfig: DataTablePaginationConfig | null =
    pagination === true ? { mode: 'client', pageSize: 20 } : pagination && typeof pagination === 'object' ? pagination : null;
  const isServerPagination = paginationConfig?.mode === 'server';
  const isClientPagination = Boolean(paginationConfig && !isServerPagination);

  const [clientPage, setClientPage] = useState(() => Math.max(1, paginationConfig?.page ?? 1));
  const [clientPageSize, setClientPageSize] = useState(() => Math.max(1, paginationConfig?.pageSize ?? 20));

  const effectivePageSize = Math.max(
    1,
    isServerPagination ? paginationConfig?.pageSize ?? 20 : paginationConfig?.onPageSizeChange && paginationConfig.pageSize ? paginationConfig.pageSize : clientPageSize,
  );
  const totalCount = isServerPagination ? Math.max(0, paginationConfig?.total ?? data.length) : data.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / effectivePageSize));
  const effectivePage = Math.min(
    totalPages,
    Math.max(1, isServerPagination ? paginationConfig?.page ?? 1 : paginationConfig?.onPageChange && paginationConfig.page ? paginationConfig.page : clientPage),
  );

  useEffect(() => {
    if (!isClientPagination) return;
    if (clientPage > totalPages) {
      setClientPage(totalPages);
    }
  }, [clientPage, isClientPagination, totalPages]);

  const table = useReactTable({
    data,
    columns,
    state: {
      ...(sortable ? { sorting } : {}),
      ...(isClientPagination ? { pagination: { pageIndex: effectivePage - 1, pageSize: effectivePageSize } } : {}),
    },
    onSortingChange: sortable
      ? (updater) => {
          setSorting(updater);
          if (isClientPagination) {
            if (paginationConfig?.onPageChange) paginationConfig.onPageChange(1);
            else setClientPage(1);
          }
        }
      : undefined,
    getCoreRowModel: getCoreRowModel(),
    ...(sortable ? { getSortedRowModel: getSortedRowModel() } : {}),
    ...(isClientPagination ? { getPaginationRowModel: getPaginationRowModel() } : {}),
    getRowId,
  });

  const handlePageChange = (nextPage: number) => {
    const clamped = Math.min(totalPages, Math.max(1, Math.floor(nextPage)));
    if (paginationConfig?.onPageChange) {
      paginationConfig.onPageChange(clamped);
    }
    if (isClientPagination && !(paginationConfig?.onPageChange && paginationConfig.page !== undefined)) {
      setClientPage(clamped);
    }
  };

  const handlePageSizeChange = (nextSize: number) => {
    const clampedSize = Math.max(1, Math.floor(nextSize));
    if (paginationConfig?.onPageSizeChange) {
      paginationConfig.onPageSizeChange(clampedSize);
    }
    if (isClientPagination) {
      if (!(paginationConfig?.onPageSizeChange && paginationConfig.pageSize !== undefined)) {
        setClientPageSize(clampedSize);
      }
      if (!paginationConfig?.onPageChange) {
        setClientPage(1);
      }
    }
  };

  return (
    <div className="space-y-2">
      <Table bordered={bordered} containerClassName={containerClassName}>
        <TableHeader sticky={stickyHeader}>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id} className="hover:bg-transparent">
              {headerGroup.headers.map((header) => {
                const canSort = sortable && header.column.getCanSort();
                const sortDir = header.column.getIsSorted();
                const meta = header.column.columnDef.meta as { headClassName?: string } | undefined;
                return (
                  <TableHead key={header.id} className={meta?.headClassName}>
                    {header.isPlaceholder ? null : canSort ? (
                      <button
                        type="button"
                        onClick={header.column.getToggleSortingHandler()}
                        className="inline-flex cursor-pointer items-center gap-1 transition-colors hover:text-foreground"
                      >
                        {flexRender(header.column.columnDef.header, header.getContext())}
                        {sortDir === 'asc' ? (
                          <ArrowUp size={12} />
                        ) : sortDir === 'desc' ? (
                          <ArrowDown size={12} />
                        ) : (
                          <ArrowUpDown size={11} className="opacity-50" />
                        )}
                      </button>
                    ) : (
                      flexRender(header.column.columnDef.header, header.getContext())
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.length === 0 ? (
            <TableRow className="hover:bg-transparent">
              <TableCell colSpan={columns.length} className="py-12 text-center text-muted-foreground">
                {resolvedEmptyText}
              </TableCell>
            </TableRow>
          ) : (
            table.getRowModel().rows.map((row) => (
              <TableRow
                key={row.id}
                onClick={onRowClick ? () => onRowClick(row.original) : undefined}
                className={cn(onRowClick && 'cursor-pointer')}
              >
                {row.getVisibleCells().map((cell) => {
                  const meta = cell.column.columnDef.meta as { cellClassName?: string } | undefined;
                  return (
                    <TableCell key={cell.id} className={meta?.cellClassName}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      {paginationConfig && (
        <Pagination
          page={effectivePage}
          pageSize={effectivePageSize}
          total={totalCount}
          onPageChange={handlePageChange}
          onPageSizeChange={handlePageSizeChange}
          pageSizeOptions={paginationConfig.pageSizeOptions}
          showQuickJumper={paginationConfig.showQuickJumper}
          summary={paginationConfig.summary}
        />
      )}
    </div>
  );
}
