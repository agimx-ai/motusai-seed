// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PickerModel } from './ModelPicker';
import { PromptComposer } from './PromptComposer';

const MODELS: PickerModel[] = [
  { id: '__default__', name: '默认模型' },
  { id: 'claude-sonnet-4', name: 'Claude Sonnet 4', provider: 'Anthropic' },
];

describe('PromptComposer global component', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders RareUI prompt card with textarea, attach Paperclip, adjacent ModelPicker, and submit button', () => {
    const onChange = vi.fn();
    const onAttachClick = vi.fn();
    const onModelChange = vi.fn();
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());

    const { container } = render(
      <PromptComposer
        value="生成一个季度经营看板"
        onChange={onChange}
        placeholder="Ask anything"
        onSubmit={onSubmit}
        onAttachClick={onAttachClick}
        attachLabel="上传参考图或文件"
        models={MODELS}
        modelValue="__default__"
        onModelChange={onModelChange}
        modelAriaLabelPrefix="默认模型"
        submitLabel="发送"
      />,
    );

    expect(container.querySelector('[data-slot="prompt-composer"]')).toBeTruthy();
    expect(container.querySelector('[data-slot="model-picker"]')).toBeTruthy();

    const textarea = screen.getByPlaceholderText('Ask anything') as HTMLTextAreaElement;
    expect(textarea.value).toBe('生成一个季度经营看板');
    fireEvent.change(textarea, { target: { value: '调整图表配色' } });
    expect(onChange).toHaveBeenCalledWith('调整图表配色', 6);

    fireEvent.click(screen.getByRole('button', { name: '上传参考图或文件' }));
    expect(onAttachClick).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '默认模型: 默认模型' }));
    fireEvent.click(screen.getByRole('option', { name: /Claude Sonnet 4/ }));
    expect(onModelChange).toHaveBeenCalledWith('claude-sonnet-4');

    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('renders stop icon button when streaming and allows abort click', () => {
    const onSubmit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <PromptComposer
        value=""
        onChange={vi.fn()}
        onSubmit={onSubmit}
        streaming
        stopLabel="停止生成"
      />,
    );

    const stopBtn = screen.getByRole('button', { name: '停止生成' }) as HTMLButtonElement;
    expect(stopBtn.disabled).toBe(false);
    fireEvent.click(stopBtn);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});
