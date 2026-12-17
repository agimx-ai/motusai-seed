// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkbenchScopePicker, type OrgDirectory } from './WorkbenchScopePicker';

afterEach(() => {
  cleanup();
});

function buildHierarchicalDirectory(): OrgDirectory {
  return {
    organization_name: '爱索尔 VPN',
    current_user_id: 'u-self',
    unassigned_members: [],
    departments: [
      {
        id: 'dept-enrich',
        parent_id: null,
        name: 'ENRICH',
        full_path: 'ENRICH',
        member_count: 4,
        members: [
          { id: 'u-kelvin', username: 'kelvin', display_name: 'kelvin', department: 'ENRICH', role: 'admin' },
          { id: 'u-luhao', username: 'luhao', display_name: '卢浩', department: 'ENRICH', role: 'admin' },
          { id: 'u-self', username: 'linshuji', display_name: '林书记', department: 'ENRICH', role: 'admin' },
          { id: 'u-chen', username: 'chenshubin', display_name: '陈淑斌', department: 'ENRICH', role: 'admin' },
        ],
      },
      {
        id: 'dept-epl',
        parent_id: null,
        name: 'EPL',
        full_path: 'EPL',
        member_count: 1,
        members: [
          { id: 'u-gangsong', username: 'gangsong', display_name: 'gangsong', department: 'EPL', role: 'user' },
        ],
      },
      {
        id: 'dept-plan',
        parent_id: 'dept-epl',
        name: '计划',
        full_path: 'EPL / 计划',
        member_count: 3,
        members: [
          { id: 'u-hailong', username: 'hailong', display_name: 'Hai Long', department: '计划', role: 'admin' },
          { id: 'u-silvia', username: 'silvia', display_name: 'Silvia Zeng', department: '计划', role: 'user' },
          { id: 'u-xuchong', username: 'xuchong', display_name: 'Xuchong Tan', department: '计划', role: 'user' },
        ],
      },
      {
        id: 'dept-it',
        parent_id: 'dept-epl',
        name: 'IT',
        full_path: 'EPL / IT',
        member_count: 0,
        members: [],
      },
    ],
  };
}

describe('WorkbenchScopePicker recursive org tree', () => {
  it('renders nested sub-departments under parent with deduplicated subtree member counts', () => {
    render(
      <WorkbenchScopePicker
        directory={buildHierarchicalDirectory()}
        loading={false}
        initialDepartments={[]}
        initialUserIds={[]}
        saving={false}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const eplRow = screen.getByRole('button', { name: '勾选部门 EPL' }).parentElement as HTMLElement;
    const eplContainer = eplRow.parentElement as HTMLElement;

    // EPL total count includes direct member gangsong (1) + 计划 (3) + IT (0) = 4
    expect(within(eplRow).getByText('4')).toBeTruthy();

    // Child departments 计划 and IT are nested inside EPL's container (not root siblings)
    expect(within(eplContainer).getByRole('button', { name: '勾选部门 计划' })).toBeTruthy();
    expect(within(eplContainer).getByRole('button', { name: '勾选部门 IT' })).toBeTruthy();

    const planRow = screen.getByRole('button', { name: '勾选部门 计划' }).parentElement as HTMLElement;
    const itRow = screen.getByRole('button', { name: '勾选部门 IT' }).parentElement as HTMLElement;
    expect(within(planRow).getByText('3')).toBeTruthy();
    expect(within(itRow).getByText('0')).toBeTruthy();
  });

  it('cascades parent department selection, displays human names, and submits canonical IDs', () => {
    const onConfirm = vi.fn();
    render(
      <WorkbenchScopePicker
        directory={buildHierarchicalDirectory()}
        loading={false}
        initialDepartments={['计划']}
        initialUserIds={['u-hailong']}
        saving={false}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    // Legacy name '计划' is normalized and shows name + full path in the right pane
    expect(screen.getByText('EPL / 计划')).toBeTruthy();
    expect(screen.getByRole('button', { name: '移除部门 计划' })).toBeTruthy();

    // Now select parent department EPL
    fireEvent.click(screen.getByRole('button', { name: '勾选部门 EPL' }));

    // Child department 计划 checkbox becomes inherited/disabled and shows '已含'
    const planCheckboxBtn = screen.getByRole('button', { name: '勾选部门 计划' }) as HTMLButtonElement;
    expect(planCheckboxBtn.disabled).toBe(true);
    expect(within(planCheckboxBtn.parentElement as HTMLElement).getByText('已含')).toBeTruthy();

    // Right pane now shows EPL (human name, not 'dept-epl') and pruned redundant child '计划' & 'u-hailong'
    expect(screen.getByRole('button', { name: '移除部门 EPL' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '移除部门 计划' })).toBeNull();
    expect(screen.queryByRole('button', { name: '移除成员 Hai Long' })).toBeNull();
    expect(screen.queryByText('dept-epl')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '确定' }));
    expect(onConfirm).toHaveBeenCalledWith({
      departments: ['dept-epl'],
      userIds: [],
    });
  });

  it('preserves parent hierarchy and reveals matching sub-departments when searching', () => {
    render(
      <WorkbenchScopePicker
        directory={buildHierarchicalDirectory()}
        loading={false}
        initialDepartments={[]}
        initialUserIds={[]}
        saving={false}
        onCancel={vi.fn()}
        onConfirm={vi.fn()}
      />,
    );

    const searchInput = screen.getByPlaceholderText('搜索成员或部门');
    fireEvent.change(searchInput, { target: { value: 'Silvia' } });

    expect(screen.getByRole('button', { name: '勾选部门 EPL' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '勾选部门 计划' })).toBeTruthy();
    expect(screen.getByText('Silvia Zeng')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '勾选部门 ENRICH' })).toBeNull();
    expect(screen.queryByRole('button', { name: '勾选部门 IT' })).toBeNull();
  });

  it('remains compatible with legacy flat directories lacking id and parent_id', () => {
    const onConfirm = vi.fn();
    render(
      <WorkbenchScopePicker
        directory={{
          organization_name: 'Legacy Org',
          current_user_id: 'u-1',
          unassigned_members: [],
          departments: [
            {
              name: '财务部',
              members: [
                { id: 'u-2', username: 'alice', display_name: 'Alice', department: '财务部', role: 'user' },
              ],
            },
          ],
        }}
        loading={false}
        initialDepartments={[]}
        initialUserIds={[]}
        saving={false}
        onCancel={vi.fn()}
        onConfirm={onConfirm}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '勾选部门 财务部' }));
    fireEvent.click(screen.getByRole('button', { name: '确定' }));
    expect(onConfirm).toHaveBeenCalledWith({
      departments: ['财务部'],
      userIds: [],
    });
  });
});
