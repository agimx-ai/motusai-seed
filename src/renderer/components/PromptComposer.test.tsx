// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PickerModel } from '@motus-ai/seed-sdk/react';
import { seedI18nResources } from '../i18n/resources';
import { PromptComposer } from './PromptComposer';

const MODELS: PickerModel[] = [
  { id: '__default__', name: '默认模型' },
  { id: 'claude-sonnet-4', name: 'Claude Sonnet 4', provider: 'Anthropic' },
];

if (typeof Element !== 'undefined' && !Element.prototype.getClientRects) {
  Element.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
}
if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
}
if (typeof Range !== 'undefined' && !Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = () =>
    ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) }) as DOMRect;
}

function setupMockVoiceBridge() {
  const workbenchVoiceStart = vi.fn(async () => ({ sessionId: 'voice-composer-1' }));
  const workbenchVoiceStop = vi.fn(async () => ({ text: '增加销售趋势图', durationMs: 1800 }));
  const workbenchVoiceCancel = vi.fn(async () => ({ ok: true as const }));
  const listeners = new Set<(event: Record<string, unknown>) => void>();
  Object.defineProperty(window, 'motusSeed', {
    configurable: true,
    value: {
      subscribe: vi.fn((fn: (event: Record<string, unknown>) => void) => {
        listeners.add(fn);
        return () => {
          listeners.delete(fn);
        };
      }),
      workbenchVoiceStart,
      workbenchVoiceStop,
      workbenchVoiceCancel,
    },
  });
  return {
    workbenchVoiceStart,
    workbenchVoiceStop,
    workbenchVoiceCancel,
    emit: (event: Record<string, unknown>) => {
      for (const listener of listeners) listener(event);
    },
  };
}

describe('PromptComposer global component', () => {
  beforeEach(() => {
    setupMockVoiceBridge();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders RareUI prompt card with textarea, attach Paperclip, adjacent ModelPicker, voice mic, and submit button', () => {
    const onChange = vi.fn();
    const onAttachClick = vi.fn();
    const onModelChange = vi.fn();
    const onSubmit = vi.fn((event: React.SubmitEvent<HTMLFormElement>) => event.preventDefault());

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
    expect(screen.getByRole('button', { name: '语音输入' })).toBeTruthy();

    const textbox = screen.getByRole('textbox', { name: 'Ask anything' });
    expect(textbox.textContent).toBe('生成一个季度经营看板');
    fireEvent.paste(textbox, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? '（加同比）' : ''),
        files: [],
      },
    });
    expect(onChange).toHaveBeenCalledWith('（加同比）生成一个季度经营看板');

    fireEvent.click(screen.getByRole('button', { name: '上传参考图或文件' }));
    expect(onAttachClick).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '默认模型: 默认模型' }));
    fireEvent.click(screen.getByRole('option', { name: /Claude Sonnet 4/ }));
    expect(onModelChange).toHaveBeenCalledWith('claude-sonnet-4');

    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('supports inline streaming voice dictation without modal replacement, Escape stop, voiceTriggerSeq, and submit-while-listening', async () => {
    const bridge = setupMockVoiceBridge();
    const onSubmit = vi.fn((event: React.SubmitEvent<HTMLFormElement>) => event.preventDefault());

    function Harness({ voiceTriggerSeq = 0, voiceEnabled = true }: { voiceTriggerSeq?: number; voiceEnabled?: boolean }) {
      const [val, setVal] = React.useState('现有需求');
      return (
        <PromptComposer
          value={val}
          onChange={setVal}
          placeholder="Ask anything"
          onSubmit={onSubmit}
          voiceTriggerSeq={voiceTriggerSeq}
          voiceEnabled={voiceEnabled}
        />
      );
    }

    const { container, rerender } = render(<Harness voiceTriggerSeq={0} />);

    fireEvent.click(screen.getByRole('button', { name: '语音输入' }));
    await waitFor(() => expect(bridge.workbenchVoiceStart).toHaveBeenCalledTimes(1));

    // Editor stays visible and editable (no modal replacement bar or X/Check buttons)
    const textbox = screen.getByRole('textbox');
    expect(textbox).toBeTruthy();
    expect(container.querySelector('[data-slot="prompt-composer-voice"]')).toBeNull();
    expect(screen.queryByRole('button', { name: '取消语音输入' })).toBeNull();
    expect(screen.queryByRole('button', { name: '完成语音输入' })).toBeNull();

    const stopBtn = await screen.findByRole('button', { name: '停止语音输入' });
    expect(stopBtn.getAttribute('aria-pressed')).toBe('true');

    // Live interim transcript streams inline as real text at the end of draft so caret trails the latest char
    act(() => {
      bridge.emit({
        type: 'workbench.voice_transcript',
        sessionId: 'voice-composer-1',
        text: '增加销售',
        confirmedText: '',
        interimText: '增加销售',
      });
    });
    expect(container.querySelector('[data-slot="voice-interim"]')?.textContent).toBe('增加销售');
    expect(textbox.textContent).toBe('现有需求增加销售');

    // Finalized sentence replaces interim range cleanly without duplicating on stop
    act(() => {
      bridge.emit({
        type: 'workbench.voice_transcript',
        sessionId: 'voice-composer-1',
        text: '增加销售趋势图',
        confirmedText: '增加销售趋势图',
        delta: '增加销售趋势图',
        interimText: '',
      });
    });
    expect(container.querySelector('[data-slot="voice-interim"]')).toBeNull();
    expect(textbox.textContent).toBe('现有需求增加销售趋势图');

    fireEvent.click(stopBtn);
    await waitFor(() => expect(bridge.workbenchVoiceStop).toHaveBeenCalledWith('voice-composer-1'));
    expect(textbox.textContent).toBe('现有需求增加销售趋势图');

    // Trigger via shortcut sequence, then stop gracefully via Escape (preserving text)
    rerender(<Harness voiceTriggerSeq={1} />);
    await waitFor(() => expect(bridge.workbenchVoiceStart).toHaveBeenCalledTimes(2));
    await screen.findByRole('button', { name: '停止语音输入' });

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(bridge.workbenchVoiceStop).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: '停止语音输入' })).toBeNull();

    // Clicking Send while listening stops voice first and submits cleanly
    fireEvent.click(screen.getByRole('button', { name: '语音输入' }));
    await waitFor(() => expect(bridge.workbenchVoiceStart).toHaveBeenCalledTimes(3));
    await screen.findByRole('button', { name: '停止语音输入' });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(bridge.workbenchVoiceStop).toHaveBeenCalledTimes(3));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));

    rerender(<Harness voiceTriggerSeq={1} voiceEnabled={false} />);
    expect(screen.queryByRole('button', { name: '语音输入' })).toBeNull();
  });

  it('renders English voice labels when locale is en-US', async () => {
    setupMockVoiceBridge();
    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'en-US', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    render(
      <I18nextProvider i18n={i18n}>
        <PromptComposer
          value=""
          onChange={vi.fn()}
          placeholder="Ask anything"
          onSubmit={(event) => event.preventDefault()}
        />
      </I18nextProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Voice input' }));
    const stopBtn = await screen.findByRole('button', { name: 'Stop voice input' });
    expect(stopBtn.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('textbox')).toBeTruthy();
  });

  it('renders stop icon button when streaming and allows abort click', () => {
    const onSubmit = vi.fn((event: React.SubmitEvent<HTMLFormElement>) => event.preventDefault());
    render(
      <PromptComposer
        value=""
        onChange={vi.fn()}
        onSubmit={onSubmit}
        streaming
        stopLabel="停止生成"
      />,
    );

    expect(screen.queryByRole('button', { name: '语音输入' })).toBeNull();
    const stopBtn = screen.getByRole('button', { name: '停止生成' }) as HTMLButtonElement;
    expect(stopBtn.disabled).toBe(false);
    fireEvent.click(stopBtn);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('renders ghost suggestion and Tab hint when input is empty and hides it once typed', () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <PromptComposer
        value=""
        onChange={onChange}
        onSubmit={(event) => event.preventDefault()}
        compact
        placeholder="默认占位"
        ghostSuggestion="帮我添加按状态筛选按钮"
      />,
    );

    const ghost = container.querySelector('[data-slot="prompt-composer-ghost"]');
    expect(ghost).toBeTruthy();
    expect(ghost?.textContent).toContain('帮我添加按状态筛选按钮');
    expect(ghost?.textContent).toContain('Tab');
    expect(container.querySelector('[data-slot="prompt-composer-placeholder-sizer"]')).toBeNull();

    rerender(
      <PromptComposer
        value="已输入内容"
        onChange={onChange}
        onSubmit={(event) => event.preventDefault()}
        compact
        placeholder="默认占位"
        ghostSuggestion="帮我添加按状态筛选按钮"
      />,
    );
    expect(container.querySelector('[data-slot="prompt-composer-ghost"]')).toBeNull();
  });

  it('reveals top-right expand toggle only when content overflows maxHeight, toggles expanded state, and collapses on Escape or submit', () => {
    const onExpandedChange = vi.fn();
    const onSubmit = vi.fn((event: React.SubmitEvent<HTMLFormElement>) => event.preventDefault());
    let scrollHeightMock = 24;
    const { container, rerender } = render(
      <PromptComposer
        value="单行文本"
        onChange={vi.fn()}
        onSubmit={onSubmit}
        onExpandedChange={onExpandedChange}
        maxHeight={120}
      />,
    );

    const textbox = screen.getByRole('textbox') as HTMLElement;
    Object.defineProperty(textbox, 'scrollHeight', {
      configurable: true,
      get: () => scrollHeightMock,
    });

    expect(container.querySelector('[data-slot="prompt-composer-expand"]')).toBeNull();

    // Non-overflowing multiline input (no scrollbar yet) must NOT show the expand toggle
    scrollHeightMock = 84;
    rerender(
      <PromptComposer
        value={'第一行\n第二行'}
        onChange={vi.fn()}
        onSubmit={onSubmit}
        onExpandedChange={onExpandedChange}
        maxHeight={120}
      />,
    );
    expect(container.querySelector('[data-slot="prompt-composer-expand"]')).toBeNull();

    // Once content exceeds maxHeight (scrollbar appears), expand toggle becomes visible
    scrollHeightMock = 180;
    rerender(
      <PromptComposer
        value={'第一行\n第二行\n第三行\n第四行\n第五行\n第六行'}
        onChange={vi.fn()}
        onSubmit={onSubmit}
        onExpandedChange={onExpandedChange}
        maxHeight={120}
      />,
    );

    const expandButton = screen.getByRole('button', { name: '展开输入框' });
    expect(expandButton.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(expandButton);

    expect(onExpandedChange).toHaveBeenCalledWith(true);
    const collapseButton = screen.getByRole('button', { name: '收起输入框' });
    expect(collapseButton.getAttribute('aria-expanded')).toBe('true');

    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(onExpandedChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole('button', { name: '展开输入框' }).getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: '展开输入框' }));
    expect(screen.getByRole('button', { name: '收起输入框' })).toBeTruthy();

    fireEvent.submit(container.querySelector('form')!);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: '展开输入框' }).getAttribute('aria-expanded')).toBe('false');
  });

  it('animates textarea height smoothly via inline pixels when expanding/collapsing and preserves height while expanded', () => {
    const onExpandTransitionEnd = vi.fn();
    let scrollHeightMock = 120;
    const { rerender } = render(
      <PromptComposer
        value=""
        onChange={vi.fn()}
        onSubmit={(event) => event.preventDefault()}
        onExpandTransitionEnd={onExpandTransitionEnd}
        maxHeight={84}
      />,
    );

    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    Object.defineProperty(textarea, 'scrollHeight', {
      configurable: true,
      get: () => scrollHeightMock,
    });
    vi.spyOn(textarea, 'getBoundingClientRect').mockImplementation(() => {
      const h = Number.parseFloat(textarea.style.height) || 84;
      return {
        width: 480,
        height: h,
        top: 0,
        left: 0,
        bottom: h,
        right: 480,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      } as DOMRect;
    });

    scrollHeightMock = 120;
    rerender(
      <PromptComposer
        value={'第一行\n第二行\n第三行\n第四行\n第五行'}
        onChange={vi.fn()}
        onSubmit={(event) => event.preventDefault()}
        onExpandTransitionEnd={onExpandTransitionEnd}
        maxHeight={84}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '展开输入框' }));
    expect(textarea.style.transition).toBe('height 260ms cubic-bezier(0.22, 1, 0.36, 1)');
    const expandedTarget = Number.parseFloat(textarea.style.height);
    expect(expandedTarget).toBeGreaterThan(84);

    const expandEnd = new Event('transitionend');
    Object.defineProperty(expandEnd, 'propertyName', { value: 'height' });
    fireEvent(textarea, expandEnd);
    expect(textarea.style.transition).toBe('');
    expect(textarea.style.height).toBe(`${expandedTarget}px`);
    expect(onExpandTransitionEnd).toHaveBeenCalledWith(true);

    // Without artificial height mocking, collapse naturally reads the preserved expanded style.height
    fireEvent.click(screen.getByRole('button', { name: '收起输入框' }));
    expect(textarea.style.transition).toBe('height 260ms cubic-bezier(0.22, 1, 0.36, 1)');
    expect(textarea.style.height).toBe('84px');

    const collapseEnd = new Event('transitionend');
    Object.defineProperty(collapseEnd, 'propertyName', { value: 'height' });
    fireEvent(textarea, collapseEnd);
    expect(textarea.style.transition).toBe('');
    expect(textarea.style.height).toBe('84px');
    expect(onExpandTransitionEnd).toHaveBeenCalledWith(false);
  });

  it('supports variant="embedded" without outer card border and caps expanded height with expandedMaxHeight', () => {
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container, rerender } = render(
      <I18nextProvider i18n={i18n}>
        <PromptComposer
          compact
          variant="embedded"
          value=""
          onChange={vi.fn()}
          onSubmit={(e) => e.preventDefault()}
          onAttachClick={vi.fn()}
          expandedMaxHeight={210}
          placeholder="Ask anything"
        />
      </I18nextProvider>,
    );

    const root = container.querySelector('[data-slot="prompt-composer"]');
    expect(root).toBeTruthy();
    expect(root?.querySelector('.rounded-\\[14px\\]')).toBeNull();
    expect(root?.querySelector('.rounded-\\[22px\\]')).toBeNull();
    expect(screen.getByRole('button', { name: '发送' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '语音输入' })).toBeTruthy();

    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    Object.defineProperty(textarea, 'scrollHeight', { configurable: true, get: () => 180 });
    rerender(
      <I18nextProvider i18n={i18n}>
        <PromptComposer
          compact
          variant="embedded"
          value={'line 1\nline 2\nline 3\nline 4\nline 5\nline 6\nline 7\nline 8'}
          onChange={vi.fn()}
          onSubmit={(e) => e.preventDefault()}
          onAttachClick={vi.fn()}
          expandedMaxHeight={210}
          placeholder="Ask anything"
        />
      </I18nextProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: '展开输入框' }));
    expect(Number.parseFloat(textarea.style.height)).toBe(210);
  });

  it('auto-resizes empty textarea to fit wrapped placeholder text without triggering the expand toggle', () => {
    let wrappedHeight = 52;
    const { container, rerender } = render(
      <PromptComposer
        compact
        maxHeight={120}
        value=""
        onChange={vi.fn()}
        onSubmit={(e) => e.preventDefault()}
        placeholder="说说「A1XH0347 · 阿芙依兰依兰香氛洗发水」想怎么改…"
      />,
    );

    const textarea = screen.getByRole('textbox') as HTMLTextAreaElement;
    const sizer = container.querySelector('[data-slot="prompt-composer-placeholder-sizer"]') as HTMLDivElement;
    expect(sizer).toBeTruthy();

    Object.defineProperty(textarea, 'scrollHeight', { configurable: true, get: () => 32 });
    Object.defineProperty(sizer, 'scrollHeight', { configurable: true, get: () => wrappedHeight });

    // Re-render with an even longer placeholder to verify height updates past single-line scrollHeight
    wrappedHeight = 72;
    rerender(
      <PromptComposer
        compact
        maxHeight={120}
        value=""
        onChange={vi.fn()}
        onSubmit={(e) => e.preventDefault()}
        placeholder="说说「A1XH0347 · 阿芙依兰依兰香氛洗发水」与「A1XH0349 · 护发素」想怎么调整布局和计算逻辑…"
      />,
    );
    expect(textarea.style.height).toBe('72px');
    expect(container.querySelector('[data-slot="prompt-composer-expand"]')).toBeNull();

    // Respect maxHeight cap
    wrappedHeight = 160;
    rerender(
      <PromptComposer
        compact
        maxHeight={120}
        value=""
        onChange={vi.fn()}
        onSubmit={(e) => e.preventDefault()}
        placeholder="超长提示文本触发 maxHeight 限制……"
      />,
    );
    expect(textarea.style.height).toBe('120px');
    expect(container.querySelector('[data-slot="prompt-composer-expand"]')).toBeNull();
  });

  it('gives compact composers two-row default breathing room without showing expand toggle and respects overrides', () => {
    const { container, rerender } = render(
      <PromptComposer
        compact
        value=""
        onChange={vi.fn()}
        onSubmit={(e) => e.preventDefault()}
        placeholder="输入修改建议"
      />,
    );

    const textbox = screen.getByRole('textbox');
    expect(textbox.getAttribute('data-slot')).toBe('prompt-rich-editor');
    expect(textbox.className).toContain('min-h-[56px]');
    expect(container.querySelector('[data-slot="prompt-composer-expand"]')).toBeNull();

    rerender(
      <PromptComposer
        compact
        value=""
        headerSlot={<div>header</div>}
        onChange={vi.fn()}
        onSubmit={(e) => e.preventDefault()}
        placeholder="输入修改建议"
      />,
    );
    expect(textbox.className).toContain('min-h-[48px]');

    rerender(
      <PromptComposer
        compact
        value=""
        textareaClassName="min-h-[72px]"
        onChange={vi.fn()}
        onSubmit={(e) => e.preventDefault()}
        placeholder="输入修改建议"
      />,
    );
    expect(textbox.className).toContain('min-h-[72px]');
    expect(textbox.className).not.toContain('min-h-[56px]');
  });

  it('switches ModelPicker to iconOnly strictly when leftSlot drops below readable chrome+label width and restores when widened', async () => {
    let leftSlotWidth = 150;
    const resizeCallbacks: ResizeObserverCallback[] = [];
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    const origRect = HTMLElement.prototype.getBoundingClientRect;
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.className.includes('overflow-hidden') && this.className.includes('flex-1')) {
        return { x: 0, y: 0, width: leftSlotWidth, height: 28, top: 0, left: 0, right: leftSlotWidth, bottom: 28, toJSON: () => ({}) } as DOMRect;
      }
      if (this.getAttribute('aria-label') === '上传附件') {
        return { x: 0, y: 0, width: 28, height: 28, top: 0, left: 0, right: 28, bottom: 28, toJSON: () => ({}) } as DOMRect;
      }
      if (this.tagName === 'BUTTON' && this.closest('[data-slot="model-picker"]')) {
        const w = this.getAttribute('data-icon-only') === 'true' ? 28 : 118;
        return { x: 0, y: 0, width: w, height: 28, top: 0, left: 0, right: w, bottom: 28, toJSON: () => ({}) } as DOMRect;
      }
      return origRect.call(this);
    });
    vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.tagName === 'BUTTON' && this.closest('[data-slot="model-picker"]')) {
        return this.getAttribute('data-icon-only') === 'true' ? 28 : 118;
      }
      if (this.getAttribute('data-slot') === 'model-picker-label') {
        return 74;
      }
      return 0;
    });
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.getAttribute('data-slot') === 'model-picker-label') {
        return 38;
      }
      return 0;
    });

    try {
      const modelsWithThinking: PickerModel[] = [
        {
          id: 'gpt-6-luna',
          name: 'GPT-6 Luna',
          provider: 'MotusAI Seed',
          thinkingLevels: ['low', 'medium', 'high'],
          defaultThinkingLevel: 'medium',
        },
      ];
      const { container } = render(
        <PromptComposer
          compact
          value=""
          onChange={vi.fn()}
          onSubmit={(e) => e.preventDefault()}
          onAttachClick={vi.fn()}
          attachLabel="上传附件"
          models={modelsWithThinking}
          modelValue="gpt-6-luna"
          onModelChange={vi.fn()}
          thinkingValue="high"
          onThinkingChange={vi.fn()}
          modelAriaLabelPrefix="默认模型"
          rightActions={<button type="button">先出方案</button>}
        />,
      );

      // chromeWidth = 118 - 38 = 80, measuredMinWidth = 80 + 32 = 112; available = 150 - 32 = 118 >= 112 -> keeps label!
      const initialTrigger = container.querySelector('[data-slot="model-picker"] button') as HTMLButtonElement;
      expect(initialTrigger).toBeTruthy();
      expect(initialTrigger.getAttribute('data-icon-only')).toBeNull();
      expect(container.querySelector('[data-slot="model-picker-label"]')?.textContent).toContain('GPT-6 Luna');

      // Narrow to 132 (available = 100 < 112) -> switches to iconOnly
      leftSlotWidth = 132;
      act(() => {
        for (const cb of resizeCallbacks) {
          cb([], {} as ResizeObserver);
        }
      });

      await waitFor(() => {
        const collapsedTrigger = container.querySelector('[data-slot="model-picker"] button') as HTMLButtonElement;
        expect(collapsedTrigger.getAttribute('data-icon-only')).toBe('true');
      });
      expect(container.querySelector('[data-slot="model-picker-label"]')).toBeNull();

      // Widen to 160 (available = 128 >= 112 + 6) -> restores label
      leftSlotWidth = 160;
      act(() => {
        for (const cb of resizeCallbacks) {
          cb([], {} as ResizeObserver);
        }
      });

      await waitFor(() => {
        const restoredTrigger = container.querySelector('[data-slot="model-picker"] button') as HTMLButtonElement;
        expect(restoredTrigger.getAttribute('data-icon-only')).toBeNull();
      });
      expect(container.querySelector('[data-slot="model-picker-label"]')?.textContent).toContain('GPT-6 Luna');
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});
