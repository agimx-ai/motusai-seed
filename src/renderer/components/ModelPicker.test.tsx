// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelPicker, type PickerModel } from './ModelPicker';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const SAMPLE_MODELS: PickerModel[] = [
  {
    id: '__default__',
    name: '默认模型',
    description: '跟随全局默认 · Claude Sonnet 4',
  },
  {
    id: 'claude-sonnet-4',
    name: 'Claude Sonnet 4',
    provider: 'Anthropic',
    description: '支持视觉理解 · 支持深度思考',
  },
  {
    id: 'deepseek-r1',
    name: 'DeepSeek R1',
    provider: 'DeepSeek',
    description: '纯文本对话 · 支持深度思考',
  },
];

describe('ModelPicker global component', () => {
  afterEach(() => {
    cleanup();
  });

  it('opens a portal listbox in document.body, filters by search, and emits onChange', () => {
    const onChange = vi.fn();
    render(
      <ModelPicker
        models={SAMPLE_MODELS}
        value="__default__"
        onChange={onChange}
        ariaLabelPrefix="默认模型"
      />,
    );

    const trigger = screen.getByRole('button', { name: '默认模型: 默认模型' });
    expect(trigger).toBeTruthy();

    fireEvent.click(trigger);

    const listbox = screen.getByRole('listbox', { name: '默认模型' });
    expect(document.body.contains(listbox)).toBe(true);
    expect(screen.getByRole('option', { name: /Claude Sonnet 4/ })).toBeTruthy();
    expect(screen.getByRole('option', { name: /DeepSeek R1/ })).toBeTruthy();

    const searchInput = screen.getByPlaceholderText('搜索模型…');
    fireEvent.change(searchInput, { target: { value: 'deepseek' } });
    expect(screen.queryByRole('option', { name: /Claude Sonnet 4/ })).toBeNull();
    const deepseekOption = screen.getByRole('option', { name: /DeepSeek R1/ });

    fireEvent.click(deepseekOption);
    expect(onChange).toHaveBeenCalledWith('deepseek-r1');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('supports keyboard ArrowDown, Enter, and Escape navigation', () => {
    const onChange = vi.fn();
    render(<ModelPicker models={SAMPLE_MODELS} defaultValue="__default__" onChange={onChange} />);

    const trigger = screen.getByRole('button', { name: /模型: 默认模型/ });
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });

    const searchInput = screen.getByPlaceholderText('搜索模型…');
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    fireEvent.keyDown(searchInput, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('claude-sonnet-4');
    expect(screen.queryByRole('listbox')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /模型: Claude Sonnet 4/ }));
    const reopenedInput = screen.getByPlaceholderText('搜索模型…');
    fireEvent.keyDown(reopenedInput, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('prevents opening when disabled', () => {
    render(<ModelPicker models={SAMPLE_MODELS} value="__default__" disabled />);
    const trigger = screen.getByRole('button', { name: /模型: 默认模型/ }) as HTMLButtonElement;
    expect(trigger.disabled).toBe(true);
    fireEvent.click(trigger);
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('applies Liquid Glass backdrop surface styling when surfaceVariant is glass', () => {
    render(
      <ModelPicker
        models={SAMPLE_MODELS}
        value="__default__"
        surfaceVariant="glass"
        appearance="light"
        searchable={false}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /模型: 默认模型/ }));
    const surface = document.body.querySelector('[data-surface="glass"]') as HTMLDivElement | null;
    expect(surface).toBeTruthy();
    expect(String(surface?.style.backdropFilter)).toContain('blur(24px)');
    expect(screen.queryByPlaceholderText('搜索模型…')).toBeNull();
  });

  it('keeps panel open for adjustable thinking models (Option A), adjusts slider via DiscreteSlider, and closes for single-level models', () => {
    const THINKING_MODELS: PickerModel[] = [
      {
        id: 'claude-sonnet-4',
        name: 'Claude Sonnet 4',
        provider: 'Anthropic',
        thinkingLevels: ['off', 'low', 'medium', 'high'],
        description: '支持视觉理解 · 支持深度思考',
      },
      {
        id: 'deepseek-chat',
        name: 'DeepSeek Chat',
        provider: 'DeepSeek',
        thinkingLevels: ['off'],
        description: '纯文本对话',
      },
    ];
    const onChange = vi.fn();
    const onThinkingChange = vi.fn();
    render(
      <ModelPicker
        models={THINKING_MODELS}
        value="claude-sonnet-4"
        onChange={onChange}
        thinkingValue=""
        onThinkingChange={onThinkingChange}
        ariaLabelPrefix="默认模型"
      />,
    );

    const trigger = screen.getByRole('button', { name: '默认模型: Claude Sonnet 4' });
    fireEvent.click(trigger);

    const slider = screen.getByRole('slider', { name: '思考等级' }) as HTMLInputElement;
    expect(slider).toBeTruthy();

    // Pressing ArrowRight on the slider itself must not close or move the listbox highlight
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    expect(screen.getByRole('listbox')).toBeTruthy();

    // Selecting a thinking level emits onThinkingChange
    fireEvent.change(slider, { target: { value: '3' } });
    expect(onThinkingChange).toHaveBeenCalledWith('high');

    // Option A: clicking a multi-level model keeps the panel open so the user can adjust the slider
    fireEvent.click(screen.getByRole('option', { name: /Claude Sonnet 4/ }));
    expect(screen.getByRole('listbox')).toBeTruthy();

    // Clicking a single-level (non-adjustable) model automatically closes the panel
    fireEvent.click(screen.getByRole('option', { name: /DeepSeek Chat/ }));
    expect(onChange).toHaveBeenCalledWith('deepseek-chat');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('renders selected thinking level badge inside trigger button', () => {
    render(
      <ModelPicker
        models={[
          {
            id: 'claude-sonnet-4',
            name: 'Claude Sonnet 4',
            thinkingLevels: ['off', 'medium', 'high'],
          },
        ]}
        value="claude-sonnet-4"
        thinkingValue="high"
        onThinkingChange={vi.fn()}
      />,
    );

    const badge = document.querySelector('[data-slot="model-picker-thinking-badge"]');
    expect(badge?.textContent).toBe('高');
  });
});
