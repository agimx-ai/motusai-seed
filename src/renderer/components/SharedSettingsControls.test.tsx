// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Button,
  Combobox,
  ComponentProvider,
  DatePicker,
  FieldLabel,
  FilterChipGroup,
  Input,
  MonthPicker,
  Pagination,
  SearchInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StatusBadge,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@motus-ai/seed-sdk/react';

afterEach(cleanup);
describe('unified shadcn/ui & Studio Admin SDK presentation', () => {
  it('renders shadcn primary and disabled button styles', () => {
    render(<Button disabled>Save</Button>);
    const button = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(button.className).toContain('bg-primary');
    expect(button.dataset.slot).toBe('button');
  });

  it('renders FieldLabel help button with accessible label inside plugin scope', () => {
    render(
      <ComponentProvider pluginId="com.example.scoped">
        <FieldLabel description="Private service hint">Strategy</FieldLabel>
      </ComponentProvider>,
    );
    expect(screen.getByText('Strategy')).toBeTruthy();
    expect(screen.getByLabelText('Private service hint')).toBeTruthy();
  });

  it('renders shadcn Input, Switch, Tabs, SearchInput, and passive Studio StatusBadge', () => {
    const onToggle = vi.fn();
    const onTab = vi.fn();
    const onSearch = vi.fn();
    render(
      <>
        <Input aria-label="Name" defaultValue="Example" />
        <Switch aria-label="Enable" checked={false} onCheckedChange={onToggle} />
        <Tabs value="a" onValueChange={onTab}>
          <TabsList aria-label="Modes">
            <TabsTrigger value="a">Alpha</TabsTrigger>
            <TabsTrigger value="b">Beta</TabsTrigger>
          </TabsList>
        </Tabs>
        <SearchInput value="foo" onChange={onSearch} clearLabel="Clear" label="Search" />
        <StatusBadge status="connected">Connected</StatusBadge>
      </>,
    );
    expect(screen.getByRole('textbox', { name: 'Name' }).dataset.slot).toBe('input');
    fireEvent.click(screen.getByRole('switch', { name: 'Enable' }));
    expect(onToggle).toHaveBeenCalledWith(true);
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onSearch).toHaveBeenCalledWith('');
    expect(screen.getByText('Connected')).toBeTruthy();
  });

  it('aligns default, sm, and xs heights, typography, and horizontal padding across global controls', () => {
    const comboOpts = [{ value: 'a', label: 'Option A' }];
    const chipOpts = [{ value: 'all', label: 'All' }];
    const renderTier = (size: 'default' | 'sm' | 'xs') =>
      render(
        <div>
          <Button size={size}>Action</Button>
          <Input aria-label={`Input-${size}`} size={size} value="" onChange={() => undefined} />
          <SearchInput label={`Search-${size}`} size={size} value="" onChange={() => undefined} />
          <SearchInput
            label={`SearchLeading-${size}`}
            size={size}
            leading={<span>Filter</span>}
            value=""
            onChange={() => undefined}
          />
          <Select value="a" onValueChange={() => undefined}>
            <SelectTrigger size={size} aria-label={`Select-${size}`}>
              <SelectValue />
            </SelectTrigger>
          </Select>
          <Combobox size={size} options={comboOpts} value="a" onValueChange={() => undefined} />
          <DatePicker size={size} value="" onValueChange={() => undefined} />
          <MonthPicker size={size} value="" onValueChange={() => undefined} />
          <FilterChipGroup size={size} options={chipOpts} value="all" onChange={() => undefined} />
        </div>,
      );

    const expectations = {
      default: { h: 'h-9', minH: 'min-h-9', text: 'text-[13px]', pad: 'px-3', chipH: 'h-[28px]' },
      sm: { h: 'h-8', minH: 'min-h-8', text: 'text-xs', pad: 'px-2.5', chipH: 'h-[26px]' },
      xs: { h: 'h-7', minH: 'min-h-7', text: 'text-xs', pad: 'px-2', chipH: 'h-[22px]' },
    } as const;

    for (const size of ['default', 'sm', 'xs'] as const) {
      const exp = expectations[size];
      const { container } = renderTier(size);

      const btn = screen.getByRole('button', { name: 'Action' });
      expect(btn.className).toContain(exp.h);
      expect(btn.className).toContain(exp.text);

      const input = screen.getByLabelText(`Input-${size}`);
      expect(input.className).toContain(exp.h);
      expect(input.className).toContain(exp.text);
      expect(input.className).toContain(exp.pad);

      const searchPlain = screen.getByLabelText(`Search-${size}`);
      expect(searchPlain.parentElement?.className).toContain(exp.h);
      expect(searchPlain.className).toContain(exp.text);
      expect(searchPlain.parentElement?.className).toContain(exp.pad);

      const searchLeading = screen.getByLabelText(`SearchLeading-${size}`);
      expect(searchLeading.className).toContain(exp.text);
      expect(searchLeading.parentElement?.className).toContain(exp.h);
      expect(searchLeading.parentElement?.className).toContain(exp.pad);

      const select = container.querySelector('[data-slot="select-trigger"]') as HTMLElement;
      expect(select.className).toContain(exp.h);
      expect(select.className).toContain(exp.text);
      expect(select.className).toContain(exp.pad);

      const combobox = container.querySelector('[data-slot="combobox-trigger"]') as HTMLElement;
      expect(combobox.className).toContain(exp.minH);
      expect(combobox.className).toContain(exp.text);
      expect(combobox.className).toContain(exp.pad);

      const datePicker = container.querySelector('[data-slot="date-picker-trigger"]') as HTMLElement;
      expect(datePicker.className).toContain(exp.h);
      expect(datePicker.className).toContain(exp.text);
      expect(datePicker.className).toContain(exp.pad);

      const monthPicker = container.querySelector('[data-slot="month-picker-trigger"]') as HTMLElement;
      expect(monthPicker.className).toContain(exp.h);
      expect(monthPicker.className).toContain(exp.text);
      expect(monthPicker.className).toContain(exp.pad);

      const chip = screen.getByRole('button', { name: 'All' });
      expect(chip.parentElement?.className).toContain(exp.minH);
      expect(chip.className).toContain(exp.chipH);
      expect(chip.className).toContain(exp.text);
      expect(chip.className).toContain(exp.pad);

      cleanup();
    }
  });

  it('uses adaptive w-fit default width on SelectTrigger, allows w-full override, and omits fixed width on Pagination page-size selector', () => {
    const { container } = render(
      <div>
        <Select value="auto" onValueChange={() => undefined}>
          <SelectTrigger aria-label="Adaptive select">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="auto">自动检测</SelectItem>
          </SelectContent>
        </Select>
        <Select value="openai" onValueChange={() => undefined}>
          <SelectTrigger className="w-full" aria-label="Full select">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="openai">OpenAI</SelectItem>
          </SelectContent>
        </Select>
        <Pagination page={1} pageSize={20} total={40} onPageChange={() => undefined} onPageSizeChange={() => undefined} />
      </div>,
    );

    const adaptive = screen.getByLabelText('Adaptive select');
    const adaptiveClasses = adaptive.className.split(/\s+/);
    expect(adaptiveClasses).toContain('w-fit');
    expect(adaptiveClasses).toContain('max-w-full');
    expect(adaptiveClasses).not.toContain('w-full');

    const full = screen.getByLabelText('Full select');
    expect(full.className).toContain('w-full');

    const pageSizeTrigger = container.querySelector('[data-slot="pagination"] [data-slot="select-trigger"]') as HTMLElement;
    expect(pageSizeTrigger).toBeTruthy();
    expect(pageSizeTrigger.className).toContain('w-fit');
    expect(pageSizeTrigger.className).not.toContain('w-[96px]');
  });
});
