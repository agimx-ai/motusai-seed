// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { DataTable, type ColumnDef } from '../patterns/DataTable';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './table';

describe('Table and DataTable container border attributes', () => {
  afterEach(() => {
    cleanup();
  });

  it('marks Table wrapper with data-slot="table-container" and data-bordered="true" by default', () => {
    const { container } = render(
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>SKU</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>A001</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );

    const wrapper = container.querySelector('[data-slot="table-container"]');
    expect(wrapper).not.toBeNull();
    expect(wrapper?.getAttribute('data-bordered')).toBe('true');
    expect(wrapper?.className).toContain('rounded-lg');
    expect(wrapper?.className).toContain('border');
    expect(wrapper?.className).toContain('border-border');
  });

  it('sets data-bordered="false" and omits border classes when bordered={false}', () => {
    const { container } = render(
      <Table bordered={false}>
        <TableHeader>
          <TableRow>
            <TableHead>SKU</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>A001</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    );

    const wrapper = container.querySelector('[data-slot="table-container"]');
    expect(wrapper).not.toBeNull();
    expect(wrapper?.getAttribute('data-bordered')).toBe('false');
    expect(wrapper?.className).not.toContain('border-border');
  });

  it('forwards DataTable bordered prop to table-container', () => {
    type Row = { sku: string };
    const columns: ColumnDef<Row, unknown>[] = [{ accessorKey: 'sku', header: 'SKU' }];
    const { container, rerender } = render(<DataTable columns={columns} data={[{ sku: 'A001' }]} />);

    expect(container.querySelector('[data-slot="table-container"]')?.getAttribute('data-bordered')).toBe('true');

    rerender(<DataTable columns={columns} data={[{ sku: 'A001' }]} bordered={false} />);
    expect(container.querySelector('[data-slot="table-container"]')?.getAttribute('data-bordered')).toBe('false');
  });
});
