// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from '@motus-ai/seed-sdk';
import i18next from 'i18next';
import type { ComponentProps } from 'react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../../i18n/resources';
import { resetWorkbenchComposerStoreForTest } from './workbench-composer-store';
import { WorkbenchNewHero } from './WorkbenchNewHero';

const originalMotusWindow = (window as { motusWindow?: unknown }).motusWindow;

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
  plugins?: ComponentProps<typeof WorkbenchNewHero>['plugins'];
  voiceShortcutLabel?: string;
  voiceTriggerSeq?: number;
  onSubmitPrompt?: ComponentProps<typeof WorkbenchNewHero>['onSubmitPrompt'];
  onImportSeedAppArchive?: ComponentProps<typeof WorkbenchNewHero>['onImportSeedAppArchive'];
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
          plugins={props.plugins}
          voiceShortcutLabel={props.voiceShortcutLabel}
          voiceTriggerSeq={props.voiceTriggerSeq}
          onSubmitPrompt={props.onSubmitPrompt ?? vi.fn()}
          onImportSeedAppArchive={props.onImportSeedAppArchive}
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
    vi.restoreAllMocks();
    if (originalMotusWindow === undefined) {
      delete (window as { motusWindow?: unknown }).motusWindow;
    } else {
      Object.defineProperty(window, 'motusWindow', { configurable: true, value: originalMotusWindow });
    }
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

    const stopBtn = await screen.findByRole('button', { name: '停止语音输入' });
    expect(stopBtn.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('textbox')).toBeTruthy();

    fireEvent.click(stopBtn);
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
    expect(await screen.findByRole('button', { name: '停止语音输入' })).toBeTruthy();
  });

  it('hides the theme strip when no workbench theme plugins are installed and defaults to follow-app', async () => {
    const onSubmitPrompt = vi.fn();
    renderHero({ onSubmitPrompt });

    expect(screen.queryAllByRole('radio')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: '更多主题' })).toBeNull();

    const textbox = screen.getByRole('textbox');
    pastePlainText(textbox, '生成实时运营看板');
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(onSubmitPrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: '生成实时运营看板',
        styleId: 'follow-app',
        workbenchTheme: { kind: 'follow-app' },
      }),
    );
  });

  it('renders only follow-app plus installed workbench theme plugins in one scrollable row and supports arrow buttons', () => {
    setupHeroBridge();
    const onSubmitPrompt = vi.fn();
    const workbenchPlugins: ComponentProps<typeof WorkbenchNewHero>['plugins'] = [
      {
        id: 'com.motusai.theme.workbench-dashboards',
        kind: 'theme',
        visibility: 'public',
        name: { en_US: 'Workbench Dashboards', zh_Hans: '工作台看板主题' },
        description: { en_US: 'Dashboards', zh_Hans: '看板主题' },
        labels: ['design'],
        version: '0.1.0',
        publisher: 'MotusAI',
        runtimeKind: 'theme',
        themes: [
          {
            id: 'executive-glass',
            name: { en_US: 'Executive Glass', zh_Hans: '商务流光' },
            scope: 'workbench',
            modes: ['light', 'dark'],
            style: 'themes/executive-glass.css',
            preview: { light: ['#f2f6fc', '#ffffff', '#2563eb'] },
          },
          {
            id: 'command-dark',
            name: { en_US: 'Command Dark', zh_Hans: '智造大屏' },
            scope: 'workbench',
            modes: ['dark'],
            style: 'themes/command-dark.css',
            preview: { dark: ['#0f172a', '#1e293b', '#38bdf8'] },
            workbench: {
              surface: 'elevated',
              density: 'compact',
              chartColors: ['#38bdf8', '#34d399'],
            },
          },
        ],
        manifestDigest: 'sha256:' + 'e'.repeat(64),
        capabilities: [],
        permissions: [],
        source: 'installed',
        publisherType: 'official',
        status: 'ready',
        enabled: true,
      },
    ];
    const { container } = renderHero({
      plugins: workbenchPlugins,
      onSubmitPrompt,
    });

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(screen.getByRole('radio', { name: '跟随客户端' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.queryByRole('radio', { name: '极简工坊' })).toBeNull();
    expect(screen.queryByRole('radio', { name: '流光玻璃' })).toBeNull();
    expect(screen.queryByRole('radio', { name: '精密分析' })).toBeNull();
    expect(screen.queryByRole('button', { name: '更多主题' })).toBeNull();

    const strip = container.querySelector('[data-slot="workbench-theme-strip"]') as HTMLDivElement | null;
    expect(strip).toBeTruthy();
    let currentLeft = 0;
    Object.defineProperty(strip!, 'scrollWidth', { configurable: true, value: 900 });
    Object.defineProperty(strip!, 'clientWidth', { configurable: true, value: 500 });
    Object.defineProperty(strip!, 'scrollLeft', {
      configurable: true,
      get: () => currentLeft,
      set: (value: number) => {
        currentLeft = value;
      },
    });
    const scrollBySpy = vi.fn((options?: ScrollToOptions) => {
      currentLeft = Math.max(0, Math.min(400, currentLeft + (options?.left ?? 0)));
      fireEvent.scroll(strip!);
    });
    strip!.scrollBy = scrollBySpy as unknown as HTMLDivElement['scrollBy'];

    fireEvent.scroll(strip!);
    expect(screen.queryByRole('button', { name: '向左查看工作台主题' })).toBeNull();
    const rightBtn = screen.getByRole('button', { name: '向右查看工作台主题' });
    fireEvent.click(rightBtn);
    expect(scrollBySpy).toHaveBeenCalledWith(expect.objectContaining({ left: 240 }));

    const leftBtn = screen.getByRole('button', { name: '向左查看工作台主题' });
    fireEvent.click(leftBtn);
    expect(scrollBySpy).toHaveBeenCalledWith(expect.objectContaining({ left: -240 }));

    const commandDark = screen.getByRole('radio', { name: '智造大屏' });
    fireEvent.click(commandDark);

    const textbox = screen.getByRole('textbox');
    pastePlainText(textbox, '搭建工厂智造大屏');
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    expect(onSubmitPrompt).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: '搭建工厂智造大屏',
        workbenchTheme: {
          kind: 'plugin',
          pluginId: 'com.motusai.theme.workbench-dashboards',
          themeId: 'command-dark',
        },
        stylePrompt: expect.stringContaining('--wb-chart-1'),
      }),
    );
  });

  it('persists hero draft across remounts, clears text on submit, and keeps sticky model/style choices', async () => {
    const models = [
      { id: 'model-a', name: 'Model Alpha', provider: 'openai', supports_image_input: true },
      { id: 'model-b', name: 'Model Beta', provider: 'anthropic', supports_image_input: false },
    ];
    const installedPlugins: ComponentProps<typeof WorkbenchNewHero>['plugins'] = [
      {
        id: 'com.motusai.theme.workbench-dashboards',
        kind: 'theme',
        visibility: 'public',
        name: { en_US: 'Workbench Dashboards', zh_Hans: '工作台看板主题' },
        description: { en_US: 'Dashboards', zh_Hans: '看板主题' },
        labels: ['design'],
        version: '0.1.0',
        publisher: 'MotusAI',
        runtimeKind: 'theme',
        themes: [
          {
            id: 'executive-glass',
            name: { en_US: 'Executive Glass', zh_Hans: '商务流光' },
            scope: 'workbench',
            modes: ['light', 'dark'],
            style: 'themes/executive-glass.css',
          },
        ],
        manifestDigest: 'sha256:' + 'f'.repeat(64),
        capabilities: [],
        permissions: [],
        source: 'installed',
        publisherType: 'official',
        status: 'ready',
        enabled: true,
      },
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
    const { container } = renderHero({ plugins: installedPlugins, onSubmitPrompt: onSubmitFirst });

    const textbox = await screen.findByRole('textbox');
    pastePlainText(textbox, '写到一半的工作台想法');
    fireEvent.click(screen.getByRole('radio', { name: '商务流光' }));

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
    renderHero({ plugins: installedPlugins, onSubmitPrompt: onSubmitSecond });

    const restoredBox = await screen.findByRole('textbox');
    expect(restoredBox.textContent).toBe('写到一半的工作台想法');
    expect(screen.getByRole('radio', { name: '商务流光' }).getAttribute('aria-checked')).toBe('true');
    expect(await screen.findByRole('button', { name: '默认模型: Model Beta' })).toBeTruthy();

    // Submit clears draft text, but preserves last model & style
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(onSubmitSecond).toHaveBeenCalledWith(
      expect.objectContaining({
        prompt: '写到一半的工作台想法',
        model: 'model-b',
        styleId: 'plugin:com.motusai.theme.workbench-dashboards:executive-glass',
      }),
    );

    cleanup();
    renderHero({ plugins: installedPlugins });
    const afterSubmitBox = await screen.findByRole('textbox');
    expect(afterSubmitBox.textContent).toBe('');
    expect(screen.getByRole('radio', { name: '商务流光' }).getAttribute('aria-checked')).toBe('true');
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

  it('routes dropped .seedapp packages to onImportSeedAppArchive without adding attachments', () => {
    setupHeroBridge();
    const getPathForFile = vi.fn(() => '/tmp/demo.seedapp');
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { getPathForFile },
    });
    const onImportSeedAppArchive = vi.fn();
    const { container } = renderHero({ onImportSeedAppArchive });

    const dropzone = container.querySelector('[data-slot="workbench-hero-dropzone"]') as HTMLElement | null;
    expect(dropzone).toBeTruthy();

    fireEvent.dragEnter(dropzone!, {
      dataTransfer: { types: ['Files'], files: [] },
    });
    const overlay = container.querySelector('[data-slot="workbench-drop-overlay"]');
    expect(overlay).toBeTruthy();
    expect(overlay?.textContent).toContain('松开添加参考附件，或导入 .seedapp 工作台');

    const seedAppFile = new File(['zip-bytes'], 'demo.seedapp', { type: 'application/zip' });
    fireEvent.drop(dropzone!, {
      dataTransfer: { types: ['Files'], files: [seedAppFile] },
    });

    expect(container.querySelector('[data-slot="workbench-drop-overlay"]')).toBeNull();
    expect(getPathForFile).toHaveBeenCalledWith(seedAppFile);
    expect(onImportSeedAppArchive).toHaveBeenCalledWith('/tmp/demo.seedapp');
    expect(screen.queryByText('demo.seedapp')).toBeNull();
  });

  it('shows an error toast and skips import when dropped .seedapp path cannot be resolved', () => {
    setupHeroBridge();
    const getPathForFile = vi.fn(() => '');
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { getPathForFile },
    });
    const errorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '');
    const onImportSeedAppArchive = vi.fn();
    const { container } = renderHero({ onImportSeedAppArchive });

    const dropzone = container.querySelector('[data-slot="workbench-hero-dropzone"]') as HTMLElement | null;
    const seedAppFile = new File(['zip-bytes'], 'missing.seedapp', { type: 'application/zip' });
    fireEvent.drop(dropzone!, {
      dataTransfer: { types: ['Files'], files: [seedAppFile] },
    });

    expect(getPathForFile).toHaveBeenCalledWith(seedAppFile);
    expect(onImportSeedAppArchive).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('missing.seedapp')).toBeNull();
  });
});
