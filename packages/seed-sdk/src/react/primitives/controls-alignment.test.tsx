// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FilterChipGroup } from '../patterns/FilterChipGroup';
import { SearchInput } from '../patterns/SearchInput';
import { Button } from './button';
import { Input } from './input';
import { Tabs, TabsList, TabsTrigger } from './tabs';

describe('SDK control visual alignment', () => {
  afterEach(() => {
    cleanup();
  });

  it('gives TabsList a recessed segmented track with elevated active pill and supports ghost variant', () => {
    const { rerender } = render(
      <Tabs value="a">
        <TabsList size="sm" aria-label="视图切换">
          <TabsTrigger value="a">系统</TabsTrigger>
          <TabsTrigger value="b">开启</TabsTrigger>
        </TabsList>
      </Tabs>,
    );

    const list = screen.getByRole('tablist', { name: '视图切换' });
    const triggers = screen.getAllByRole('tab');
    expect(list.className).toContain('bg-muted/80');
    expect(list.className).toContain('rounded-[9px]');
    expect(list.className).toContain('h-8');
    expect(list.getAttribute('data-variant')).toBe('segmented');
    expect(triggers[0]!.className).toContain('h-full');
    expect(triggers[0]!.className).toContain('rounded-[6px]');
    expect(triggers[0]!.className).toContain('data-[state=active]:bg-background');
    expect(triggers[0]!.className).toContain('data-[state=active]:shadow-xs');
    expect(triggers[0]!.className).not.toContain('border-border');
    expect(triggers[0]!.className).toContain('px-2.5');
    expect(triggers[0]!.className).toContain('text-xs');

    rerender(
      <Tabs value="a">
        <TabsList aria-label="视图切换">
          <TabsTrigger value="a">系统</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    expect(screen.getByRole('tablist').className).toContain('h-9');
    expect(screen.getByRole('tablist').className).toContain('rounded-[10px]');
    expect(screen.getByRole('tab').className).toContain('px-3');
    expect(screen.getByRole('tab').className).toContain('text-[13px]');

    rerender(
      <Tabs value="a">
        <TabsList variant="ghost" size="xs" aria-label="排序切换">
          <TabsTrigger value="a">最新</TabsTrigger>
          <TabsTrigger value="b">热门</TabsTrigger>
        </TabsList>
      </Tabs>,
    );
    const ghostList = screen.getByRole('tablist', { name: '排序切换' });
    expect(ghostList.getAttribute('data-variant')).toBe('ghost');
    expect(ghostList.className).toContain('bg-transparent');
    expect(ghostList.className).toContain('h-7');
    expect(screen.getAllByRole('tab')[0]!.className).toContain('data-[state=active]:bg-foreground/[0.06]');
  });

  it('renders single-select FilterChipGroup as a recessed segmented control aligned with TabsList and Button', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(
      <div className="flex items-center gap-2">
        <SearchInput value="" onChange={() => {}} size="sm" placeholder="搜索" />
        <FilterChipGroup
          size="sm"
          value="all"
          onChange={onChange}
          options={[
            { value: 'all', label: '全部用途' },
            { value: 'main', label: '主品' },
          ]}
        />
        <Button variant="outline" size="sm">
          重置筛选
        </Button>
        <Input size="sm" aria-label="输入" />
      </div>,
    );

    const searchBox = screen.getByPlaceholderText('搜索').parentElement!;
    expect(searchBox.className).toContain('h-8');
    expect(searchBox.className).toContain('rounded-[9px]');

    const group = screen.getByRole('group');
    expect(group.className).toContain('bg-muted/80');
    expect(group.className).toContain('rounded-[9px]');
    expect(group.className).toContain('min-h-8');

    const active = screen.getByRole('button', { name: '全部用途' });
    const inactive = screen.getByRole('button', { name: '主品' });
    expect(active.className).toContain('rounded-[6px]');
    expect(active.className).toContain('bg-background');
    expect(active.className).toContain('shadow-xs');
    expect(active.className).not.toContain('border-border');
    expect(active.className).not.toContain('bg-primary');
    expect(inactive.className).toContain('text-muted-foreground');

    await user.click(inactive);
    expect(onChange).toHaveBeenCalledWith('main');
  });

  it('renders multi-select and danger FilterChipGroup as unified outline toggle buttons', () => {
    const { rerender } = render(
      <FilterChipGroup
        mode="multiple"
        size="sm"
        value={['a']}
        onChange={() => {}}
        options={[
          { value: 'a', label: '选项 A' },
          { value: 'b', label: '选项 B' },
        ]}
      />,
    );

    const selected = screen.getByRole('button', { name: '选项 A' });
    const unselected = screen.getByRole('button', { name: '选项 B' });
    expect(selected.className).toContain('h-8');
    expect(selected.className).toContain('rounded-md');
    expect(selected.className).toContain('shadow-xs');
    expect(selected.className).toContain('bg-primary');
    expect(unselected.className).toContain('border-input');
    expect(unselected.className).toContain('bg-background');

    rerender(
      <FilterChipGroup
        tone="danger"
        size="xs"
        value="err"
        onChange={() => {}}
        options={[{ value: 'err', label: '异常' }]}
      />,
    );
    const danger = screen.getByRole('button', { name: '异常' });
    expect(danger.className).toContain('h-7');
    expect(danger.className).toContain('rounded-md');
    expect(danger.className).toContain('text-destructive');
  });
});
