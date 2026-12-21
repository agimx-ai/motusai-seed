// @vitest-environment jsdom
import { TooltipProvider } from '@motus-ai/seed-sdk/react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PromptMentionListPopover } from './PromptMentionPopover';

describe('PromptMentionListPopover', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders unified shell, tabs, sections, selection checkmark, and closes on outside pointerdown', () => {
    const onActiveTabChange = vi.fn();
    const onActiveIndexChange = vi.fn();
    const onSelectAgent = vi.fn();
    const onSelectUser = vi.fn();
    const onClose = vi.fn();
    const onRefresh = vi.fn();

    render(
      <TooltipProvider>
        <PromptMentionListPopover
          open={true}
          ariaLabel="提及智能体或成员"
          tabs={[
            { id: 'all', label: '全部' },
            { id: 'workbenches', label: '智能体' },
            { id: 'users', label: '成员' },
          ]}
          activeTab="all"
          onActiveTabChange={onActiveTabChange}
          sections={[
            {
              id: 'workbenches',
              label: '智能体',
              items: [
                {
                  key: 'workbench:wb-1',
                  icon: <span data-testid="agent-icon" />,
                  label: '生产交期风险追踪',
                  meta: 'Agimx',
                  badge: 'Agent',
                  selected: true,
                  onSelect: onSelectAgent,
                },
              ],
            },
            {
              id: 'users',
              label: '成员',
              items: [
                {
                  key: 'user:u-1',
                  icon: <span data-testid="user-icon" />,
                  label: '张三',
                  meta: 'Agimx',
                  selected: false,
                  onSelect: onSelectUser,
                },
              ],
            },
          ]}
          activeIndex={0}
          onActiveIndexChange={onActiveIndexChange}
          onClose={onClose}
          onRefresh={onRefresh}
          refreshLabel="刷新成员列表"
          emptyText="暂无可提及项"
          placement="top"
        />
      </TooltipProvider>,
    );

    const panel = document.querySelector('[data-slot="mention-popover-panel"]') as HTMLElement;
    expect(panel).not.toBeNull();
    expect(panel.className).toContain('bottom-full');
    expect(panel.className).toContain('left-0 right-0');
    expect(panel.className).toContain('rounded-[16px]');

    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0]?.textContent).toContain('生产交期风险追踪');
    expect(options[0]?.textContent).toContain('Agent');
    expect(options[0]?.getAttribute('aria-selected')).toBe('true');
    expect(options[1]?.textContent).toContain('张三');

    fireEvent.mouseEnter(options[1]!);
    expect(onActiveIndexChange).toHaveBeenCalledWith(1);

    fireEvent.click(options[1]!);
    expect(onSelectUser).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '智能体' }));
    expect(onActiveTabChange).toHaveBeenCalledWith('workbenches');

    fireEvent.click(screen.getByRole('button', { name: '刷新成员列表' }));
    expect(onRefresh).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('renders empty state cleanly when no items match', () => {
    render(
      <TooltipProvider>
        <PromptMentionListPopover
          open={true}
          ariaLabel="提及智能体或成员"
          headerLabel="智能体"
          sections={[]}
          activeIndex={0}
          onActiveIndexChange={vi.fn()}
          onClose={vi.fn()}
          emptyText="未找到匹配「foo」的智能体或成员"
        />
      </TooltipProvider>,
    );

    expect(screen.getByText('未找到匹配「foo」的智能体或成员')).toBeTruthy();
    expect(screen.queryAllByRole('option')).toHaveLength(0);
  });
});
