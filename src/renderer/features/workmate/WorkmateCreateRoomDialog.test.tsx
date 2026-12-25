// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@motus-ai/seed-sdk';
import type { WorkmateDirectory, WorkmateShareCard } from '../../../shared/workmate-contracts';
import { WorkmateCreateRoomDialog } from './WorkmateCreateRoomDialog';

const directory: WorkmateDirectory = {
  workbenches: [
    {
      id: 'wb-card-1',
      share_code: 'WM-TEAM-0001',
      org_id: 'org-1',
      org_name: 'Agimx',
      workbench_id: 'wb-risk',
      workbench_title: '生产交期风险追踪',
      workbench_icon: 'calendar-clock',
      scope: 'org',
      active: true,
      created_at: '2026-12-21T00:00:00.000Z',
      updated_at: '2026-12-21T00:00:00.000Z',
    },
  ],
  colleagues: [
    {
      user_id: 'u-1',
      name: '张工',
      username: 'zhanggong',
      avatar_url: null,
      org_id: 'org-1',
      org_name: 'Agimx',
    },
  ],
};

const externalCard: WorkmateShareCard = {
  id: 'wb-card-ext',
  share_code: 'WM-EXT9-8888',
  org_id: 'org-2',
  org_name: '华南工厂',
  workbench_id: 'wb-ext',
  workbench_title: '华南排产助手',
  workbench_icon: 'sparkles',
  scope: 'cross_org',
  active: true,
  created_at: '2026-12-21T00:00:00.000Z',
  updated_at: '2026-12-21T00:00:00.000Z',
};

describe('WorkmateCreateRoomDialog', () => {
  afterEach(() => cleanup());

  it('filters left pane, syncs selection to right pane, removes via ×, and supports invite code lookup', async () => {
    const onResolveShareCode = vi.fn().mockResolvedValue(externalCard);
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    render(
      <WorkmateCreateRoomDialog
        open
        directory={directory}
        submitting={false}
        resolveWorkbenchIcon={() => 'calendar-clock'}
        onResolveShareCode={onResolveShareCode}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    // Regression: DialogContent must stay fixed-centered (relative overrides fixed via tailwind-merge)
    const dialogEl = document.querySelector('[data-slot="dialog-content"]');
    expect(dialogEl).toBeTruthy();
    const dialogClasses = (dialogEl?.className ?? '').split(/\s+/);
    expect(dialogClasses).toContain('fixed');
    expect(dialogClasses).not.toContain('relative');

    // No manual room title field; room name is auto-generated on creation
    expect(screen.queryByPlaceholderText(/会话名称/)).toBeNull();
    // Create button is disabled until at least one participant is selected
    const createBtn = screen.getByRole('button', { name: '创建会话' });
    expect((createBtn as HTMLButtonElement).disabled).toBe(true);
    // Invite code entry is collapsed by default and expands cleanly inline
    const inviteTrigger = screen.getByRole('button', { name: '通过邀请码添加外部智能体' });
    expect(inviteTrigger).toBeTruthy();
    expect(screen.queryByPlaceholderText('输入邀请码添加外部智能体')).toBeNull();
    fireEvent.click(inviteTrigger);
    const codeInput = screen.getByPlaceholderText('输入邀请码添加外部智能体');
    const lookupBtn = screen.getByRole('button', { name: '查找' });
    expect(codeInput).toBeTruthy();
    expect(lookupBtn).toBeTruthy();

    // Search filters left pane
    const searchInput = screen.getByPlaceholderText('搜索智能体或同事');
    fireEvent.change(searchInput, { target: { value: '张工' } });
    expect(screen.queryByText('生产交期风险追踪')).toBeNull();
    expect(screen.getByText('张工')).toBeTruthy();

    // Select colleague -> appears in right pane and count updates
    fireEvent.click(screen.getByRole('button', { name: /张工/ }));
    expect(screen.getByText('已选 1 位')).toBeTruthy();

    // Clear search and select team agent
    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: /生产交期风险追踪/ }));
    expect(screen.getByText('已选 2 位')).toBeTruthy();

    // Remove colleague from right pane via ×
    fireEvent.click(screen.getByRole('button', { name: '移除 张工' }));
    expect(screen.getByText('已选 1 位')).toBeTruthy();

    // Clear all selections via 清空 and re-select team agent
    fireEvent.click(screen.getByRole('button', { name: '清空' }));
    expect((createBtn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: /生产交期风险追踪/ }));
    expect(screen.getByText('已选 1 位')).toBeTruthy();

    // Look up external agent via the expanded invite-code control
    fireEvent.change(codeInput, { target: { value: 'wm-ext9-8888' } });
    fireEvent.click(lookupBtn);

    await waitFor(() => {
      expect(onResolveShareCode).toHaveBeenCalledWith('WM-EXT9-8888');
      expect(screen.getByText('已选 2 位')).toBeTruthy();
    });

    // Submit without manual title (auto-generated server-side)
    fireEvent.click(createBtn);

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        memberUserIds: [],
        shareCodes: ['WM-TEAM-0001', 'WM-EXT9-8888'],
      });
    });
  });

  it('shows friendly error messages for short invite codes and IPC errors', async () => {
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '');
    const onResolveShareCode = vi
      .fn()
      .mockRejectedValue(
        new Error(
          "Error invoking remote method 'seed:workmate:resolve-share-card': Error: 未找到有效的邀请码。",
        ),
      );

    render(
      <WorkmateCreateRoomDialog
        open
        directory={directory}
        submitting={false}
        resolveWorkbenchIcon={() => 'calendar-clock'}
        onResolveShareCode={onResolveShareCode}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '通过邀请码添加外部智能体' }));
    const codeInput = screen.getByPlaceholderText('输入邀请码添加外部智能体');
    const lookupBtn = screen.getByRole('button', { name: '查找' });

    fireEvent.change(codeInput, { target: { value: '111' } });
    fireEvent.click(lookupBtn);
    expect(onResolveShareCode).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledWith('请输入完整的邀请码', { id: 'workmate-share-code-error' });

    fireEvent.change(codeInput, { target: { value: 'WM-0000-0000' } });
    fireEvent.click(lookupBtn);
    await waitFor(() => {
      expect(onResolveShareCode).toHaveBeenCalledWith('WM-0000-0000');
      expect(errorSpy).toHaveBeenCalledWith('未找到有效的邀请码', { id: 'workmate-share-code-error' });
    });

    errorSpy.mockRestore();
  });

  it('shows cold-start onboarding guidance and 1-click quick-enable when no team agents are enabled yet', async () => {
    const enabledCard: WorkmateShareCard = {
      id: 'wb-card-new',
      share_code: 'WM-QUICK-001',
      org_id: 'org-1',
      org_name: 'Agimx',
      workbench_id: 'wb-local-1',
      workbench_title: '生产交期风险追踪',
      workbench_icon: 'calendar-clock',
      scope: 'org',
      internal_scope: 'owner',
      active: true,
      created_at: '2026-12-24T00:00:00.000Z',
      updated_at: '2026-12-24T00:00:00.000Z',
    };
    const onQuickEnableWorkbench = vi.fn().mockResolvedValue(enabledCard);
    const onSubmit = vi.fn().mockResolvedValue(undefined);

    render(
      <WorkmateCreateRoomDialog
        open
        directory={{ colleagues: directory.colleagues, workbenches: [] }}
        submitting={false}
        resolveWorkbenchIcon={() => 'calendar-clock'}
        publishableWorkbenches={[
          { appId: 'app-1', workbenchId: 'wb-local-1', name: '生产交期风险追踪', icon: 'calendar-clock' },
        ]}
        onQuickEnableWorkbench={onQuickEnableWorkbench}
        onResolveShareCode={vi.fn()}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByText(/暂无已开启搭子的工作台/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '开启并选中' }));

    await waitFor(() => {
      expect(onQuickEnableWorkbench).toHaveBeenCalledWith(
        expect.objectContaining({ workbenchId: 'wb-local-1', name: '生产交期风险追踪' }),
      );
      expect(screen.getByText('已选 1 位')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '创建会话' }));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        memberUserIds: [],
        shareCodes: ['WM-QUICK-001'],
      });
    });
  });

  it('hides quick-enable buttons and renders read-only hint in non-member debug view', () => {
    render(
      <WorkmateCreateRoomDialog
        open
        directory={{ colleagues: [], workbenches: [] }}
        submitting={false}
        resolveWorkbenchIcon={() => 'calendar-clock'}
        publishableWorkbenches={[]}
        emptyAgentsHint="当前为跨组织调试只读视角（非该组织正式成员），暂不支持在此开启或配置搭子权限。"
        onResolveShareCode={vi.fn()}
        onClose={vi.fn()}
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.queryByRole('button', { name: '开启并选中' })).toBeNull();
    expect(screen.getByText(/跨组织调试只读视角/)).toBeTruthy();
  });
});
