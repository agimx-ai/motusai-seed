// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import type { ComponentProps } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../../i18n/resources';
import { resetWorkbenchComposerStoreForTest } from './workbench-composer-store';
import { WorkbenchNewHero } from './WorkbenchNewHero';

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

function setupHeroBridge() {
  const workbenchVoiceStart = vi.fn(async () => ({ sessionId: 'hero-voice-1' }));
  const workbenchVoiceStop = vi.fn(async () => ({ text: '创建一个季度预算看板', durationMs: 2100 }));
  const workbenchVoiceCancel = vi.fn(async () => ({ ok: true as const }));
  Object.defineProperty(window, 'motusSeed', {
    configurable: true,
    value: {
      agentSettingsSnapshot: vi.fn(async () => ({
        models: [],
        custom_profiles: [],
        default_model_profile_id: '',
        memory: { mode: 'manual', revision: 0, entries: [] },
        skills: [],
      })),
      subscribe: vi.fn(() => () => {}),
      workbenchVoiceStart,
      workbenchVoiceStop,
      workbenchVoiceCancel,
    },
  });
  return { workbenchVoiceStart, workbenchVoiceStop, workbenchVoiceCancel };
}

function renderHero(props: {
  busy?: boolean;
  voiceShortcutLabel?: string;
  voiceTriggerSeq?: number;
  onSubmitPrompt?: ComponentProps<typeof WorkbenchNewHero>['onSubmitPrompt'];
}) {
  const i18n = i18next.createInstance();
  void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
  return {
    i18n,
    ...render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchNewHero
          busy={props.busy ?? false}
          resolvedTheme="dark"
          voiceShortcutLabel={props.voiceShortcutLabel}
          voiceTriggerSeq={props.voiceTriggerSeq}
          onSubmitPrompt={props.onSubmitPrompt ?? vi.fn()}
        />
      </I18nextProvider>,
    ),
  };
}

function pastePlainText(textbox: HTMLElement, text: string) {
  fireEvent.paste(textbox, {
    clipboardData: {
      getData: (type: string) => (type === 'text/plain' ? text : ''),
      files: [],
    },
  });
}

describe('WorkbenchNewHero voice input', () => {
  beforeEach(() => {
    resetWorkbenchComposerStoreForTest();
    setupHeroBridge();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders voice input button, transcribes speech into the hero composer, and submits it', async () => {
    const bridge = setupHeroBridge();
    const onSubmitPrompt = vi.fn();
    renderHero({ onSubmitPrompt, voiceShortcutLabel: '⌘⇧V' });

    const voiceBtn = screen.getByRole('button', { name: '语音输入' });
    expect(voiceBtn.getAttribute('title')).toBeNull();
    fireEvent.focus(voiceBtn);
    const tooltipEl = await screen.findByRole('tooltip');
    expect(tooltipEl.textContent).toContain('语音输入');
    expect(tooltipEl.textContent).toContain('⌘⇧V');

    fireEvent.click(voiceBtn);
    await waitFor(() => expect(bridge.workbenchVoiceStart).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('正在聆听…')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '完成语音输入' }));
    await waitFor(() => expect(bridge.workbenchVoiceStop).toHaveBeenCalledWith('hero-voice-1'));

    const textbox = await screen.findByRole('textbox');
    expect(textbox.textContent).toBe('创建一个季度预算看板');

    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(onSubmitPrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: '创建一个季度预算看板',
      }),
    );
  });

  it('starts voice dictation on the hero page when voiceTriggerSeq increments', async () => {
    const bridge = setupHeroBridge();
    const { i18n, rerender } = renderHero({ voiceTriggerSeq: 0 });

    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchNewHero
          busy={false}
          resolvedTheme="dark"
          voiceTriggerSeq={1}
          onSubmitPrompt={vi.fn()}
        />
      </I18nextProvider>,
    );

    await waitFor(() => expect(bridge.workbenchVoiceStart).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('正在聆听…')).toBeTruthy();
  });

  it('renders 5 mini website snapshot style cards and passes selected style directive on submit', async () => {
    const onSubmitPrompt = vi.fn();
    renderHero({ onSubmitPrompt });

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(5);
    for (const radio of radios) {
      expect(radio.querySelector('svg')).toBeTruthy();
    }

    const minimalStudio = screen.getByRole('radio', { name: '极简工坊' });
    const slatePrecision = screen.getByRole('radio', { name: '精密分析' });
    expect(minimalStudio.getAttribute('aria-checked')).toBe('true');
    expect(slatePrecision.getAttribute('aria-checked')).toBe('false');

    fireEvent.click(slatePrecision);
    expect(minimalStudio.getAttribute('aria-checked')).toBe('false');
    expect(slatePrecision.getAttribute('aria-checked')).toBe('true');

    const textbox = screen.getByRole('textbox');
    pastePlainText(textbox, '生成实时运营看板');
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(onSubmitPrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: '生成实时运营看板',
        stylePrompt: expect.stringContaining('Slate Precision / 精密分析'),
      }),
    );
  });

  it('persists hero draft across remounts, clears text on submit, and keeps sticky model/style choices', async () => {
    const models = [
      { id: 'model-a', name: 'Model Alpha', provider: 'openai', supports_image_input: true },
      { id: 'model-b', name: 'Model Beta', provider: 'anthropic', supports_image_input: false },
    ];
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        agentSettingsSnapshot: vi.fn(async () => ({
          models,
          custom_profiles: [],
          default_model_profile_id: 'model-a',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(),
        workbenchVoiceStop: vi.fn(),
        workbenchVoiceCancel: vi.fn(),
      },
    });

    const onSubmitFirst = vi.fn();
    const { container } = renderHero({ onSubmitPrompt: onSubmitFirst });

    const textbox = await screen.findByRole('textbox');
    pastePlainText(textbox, '写到一半的工作台想法');
    fireEvent.click(screen.getByRole('radio', { name: '清雅青翠' }));

    const pickerTrigger = (await waitFor(() => {
      const btn = container.querySelector('button[aria-label^="默认模型"]');
      expect(btn).toBeTruthy();
      return btn!;
    })) as HTMLButtonElement;
    fireEvent.click(pickerTrigger);
    fireEvent.click(await screen.findByRole('option', { name: /Model Beta/ }));
    expect(screen.getByRole('button', { name: '默认模型: Model Beta' })).toBeTruthy();

    // Unmount and remount Hero (simulating switching away to Settings/Plugins and coming back)
    cleanup();
    const onSubmitSecond = vi.fn();
    renderHero({ onSubmitPrompt: onSubmitSecond });

    const restoredBox = await screen.findByRole('textbox');
    expect(restoredBox.textContent).toBe('写到一半的工作台想法');
    expect(screen.getByRole('radio', { name: '清雅青翠' }).getAttribute('aria-checked')).toBe('true');
    expect(await screen.findByRole('button', { name: '默认模型: Model Beta' })).toBeTruthy();

    // Submit clears draft text, but preserves last model & style
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(onSubmitSecond).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: '写到一半的工作台想法',
        model: 'model-b',
        styleId: 'sage-clarity',
      }),
    );

    cleanup();
    renderHero({});
    const afterSubmitBox = await screen.findByRole('textbox');
    expect(afterSubmitBox.textContent).toBe('');
    expect(screen.getByRole('radio', { name: '清雅青翠' }).getAttribute('aria-checked')).toBe('true');
    expect(await screen.findByRole('button', { name: '默认模型: Model Beta' })).toBeTruthy();
  });

  it('accepts file drag-and-drop across the entire hero dropzone with overlay feedback', async () => {
    setupHeroBridge();
    const { container } = renderHero({});

    const dropzone = container.querySelector('[data-slot="workbench-hero-dropzone"]') as HTMLElement | null;
    expect(dropzone).toBeTruthy();

    // Drag non-file text over the dropzone -> overlay must stay hidden
    fireEvent.dragOver(dropzone!, {
      dataTransfer: { types: ['text/plain'], files: [] },
    });
    expect(container.querySelector('[data-slot="workbench-drop-overlay"]')).toBeNull();

    // Drag a file over the outer hero background -> overlay renders
    const file = new File(['quarterly budget numbers'], 'budget.txt', { type: 'text/plain' });
    fireEvent.dragEnter(dropzone!, {
      dataTransfer: { types: ['Files'], files: [file] },
    });
    expect(container.querySelector('[data-slot="workbench-drop-overlay"]')).toBeTruthy();

    // Drop the file on the outer dropzone -> overlay disappears and file is attached once
    fireEvent.drop(dropzone!, {
      dataTransfer: { types: ['Files'], files: [file] },
    });

    await waitFor(() => {
      expect(container.querySelector('[data-slot="workbench-drop-overlay"]')).toBeNull();
      expect(screen.getAllByText('budget.txt')).toHaveLength(1);
    });
  });
});
