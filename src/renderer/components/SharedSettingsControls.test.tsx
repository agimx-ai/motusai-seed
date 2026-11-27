// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  Button,
  ComponentProvider,
  FieldLabel,
  Input,
  SearchInput,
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
});
