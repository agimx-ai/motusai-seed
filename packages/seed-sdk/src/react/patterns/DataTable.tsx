import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from '@tanstack/react-table';
import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react';
import { useState } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../primitives/table';
import { cn } from '../primitives/utils';

export type { ColumnDef } from '@tanstack/react-table';

export function DataTable<TData>({
  columns,
  data,
  emptyText = '暂无数据',
  stickyHeader = false,
  bordered = true,
  sortable = false,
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
  containerClassName?: string;
  onRowClick?: (row: TData) => void;
  getRowId?: (row: TData, index: number) => string;
}) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const table = useReactTable({
    data,
    columns,
    state: sortable ? { sorting } : undefined,
    onSortingChange: sortable ? setSorting : undefined,
    getCoreRowModel: getCoreRowModel(),
    ...(sortable ? { getSortedRowModel: getSortedRowModel() } : {}),
    getRowId,
  });

  return (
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
              {emptyText}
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
  );
}
