import { describe, expect, it } from 'vitest';
import { buildPaginationItems } from '../../../../packages/seed-sdk/src/react/primitives/pagination.js';
import { WORKBENCH_UI_CATALOG_MD, WORKBENCH_UI_DTS } from '../../../../packages/seed-sdk/src/workbench/runtime-docs.js';
import { DataTable, Pagination } from '../../../../packages/seed-sdk/src/workbench/ui.js';

describe('workbench unified pagination & DataTable pagination support', () => {
  it('computes compact pagination items across edge and middle pages', () => {
    expect(buildPaginationItems(1, 0)).toEqual([1]);
    expect(buildPaginationItems(1, 1)).toEqual([1]);
    expect(buildPaginationItems(3, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(buildPaginationItems(-4, 7)).toEqual([1, 2, 3, 4, 5, 6, 7]);

    expect(buildPaginationItems(1, 20)).toEqual([1, 2, 3, 4, 5, 'ellipsis-right', 20]);
    expect(buildPaginationItems(3, 20)).toEqual([1, 2, 3, 4, 5, 'ellipsis-right', 20]);
    expect(buildPaginationItems(4, 20)).toEqual([1, 'ellipsis-left', 3, 4, 5, 'ellipsis-right', 20]);
    expect(buildPaginationItems(10, 20)).toEqual([1, 'ellipsis-left', 9, 10, 11, 'ellipsis-right', 20]);
    expect(buildPaginationItems(18, 20)).toEqual([1, 'ellipsis-left', 16, 17, 18, 19, 20]);
    expect(buildPaginationItems(99, 20)).toEqual([1, 'ellipsis-left', 16, 17, 18, 19, 20]);
  });

  it('exposes Pagination and DataTable pagination types in @workbench/ui and runtime docs', () => {
    expect(typeof Pagination).toBe('function');
    expect(typeof DataTable).toBe('function');
    expect(WORKBENCH_UI_DTS).toContain('export type PaginationProps');
    expect(WORKBENCH_UI_DTS).toContain('export function Pagination(props: PaginationProps): ReactNode;');
    expect(WORKBENCH_UI_DTS).toContain('export type DataTablePaginationConfig');
    expect(WORKBENCH_UI_DTS).toContain('pagination?: boolean | DataTablePaginationConfig;');
    expect(WORKBENCH_UI_CATALOG_MD).toContain('Pagination');
  });
});
