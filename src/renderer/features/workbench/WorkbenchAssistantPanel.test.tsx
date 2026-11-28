// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../../i18n/resources';
import type { WorkbenchCanvasSelection } from './workbench-canvas-context';
import { WorkbenchAssistantPanel } from './WorkbenchAssistantPanel';

function setupMockBridge() {
  const workbenchVoiceStart = vi.fn(async () => ({ sessionId: 'voice-sess-1' }));
  const workbenchVoiceStop = vi.fn(async () => ({ text: '把这个表格改成折线图', durationMs: 2400 }));
  const workbenchVoiceCancel = vi.fn(async () => ({ ok: true as const }));
  Object.defineProperty(window, 'motusSeed', {
    configurable: true,
    value: {
      workbenchBuildSession: vi.fn(async () => ({
        context_id: 'workbench-copilot:app-32n3d5a',
        session_id: 'sess-1',
        messages: [],
      })),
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

function renderPanel(props: {
  profile: 'workbench-copilot' | 'workbench-build';
  open: boolean;
  onOpenChange?: (next: boolean) => void;
  voiceTriggerSeq?: number;
}) {
  const i18n = i18next.createInstance();
  void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
  return render(
    <I18nextProvider i18n={i18n}>
      <WorkbenchAssistantPanel
        appId="app-32n3d5a"
        appName="渠道填报工作台"
        profile={props.profile}
        resolvedTheme="dark"
        open={props.open}
        onOpenChange={props.onOpenChange ?? vi.fn()}
        voiceTriggerSeq={props.voiceTriggerSeq}
      />
    </I18nextProvider>,
  );
}

describe('WorkbenchAssistantPanel dual-mode layout', () => {
  beforeEach(() => {
    setupMockBridge();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders a minimal bottom-right circular launcher when workbench-copilot is closed', () => {
    const onOpenChange = vi.fn();
    renderPanel({ profile: 'workbench-copilot', open: false, onOpenChange });

    const launcher = screen.getByRole('button', { name: '打开工作台业务助手' });
    expect(launcher).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('complementary')).toBeNull();

    fireEvent.click(launcher);
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it('renders an integrated bottom-right floating corner card when workbench-copilot is open', () => {
    const onOpenChange = vi.fn();
    renderPanel({ profile: 'workbench-copilot', open: true, onOpenChange });

    expect(screen.getByRole('complementary', { name: '工作台业务助手' })).toBeTruthy();
    expect(screen.getByPlaceholderText('提问查数，或拖入 Excel / 文档让我代填…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开工作台业务助手' })).toBeNull();

    const minimizeBtn = screen.getByRole('button', { name: '收起' });
    fireEvent.click(minimizeBtn);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('renders docked Studio builder panel without duplicate element picker button in workbench-build mode', () => {
    const onOpenChange = vi.fn();
    renderPanel({ profile: 'workbench-build', open: true, onOpenChange });

    expect(screen.getByRole('complementary', { name: 'AI 构建助手' })).toBeTruthy();
    expect(screen.getByText('构建助手')).toBeTruthy();
    expect(screen.getByRole('textbox')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '点选或框选画布区域' })).toBeNull();
    expect(screen.queryByRole('button', { name: '打开工作台业务助手' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '收起构建助手' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('supports Listening mode and populates transcript in Edit mode docked card', async () => {
    const bridge = setupMockBridge();
    renderPanel({ profile: 'workbench-build', open: true });

    fireEvent.click(screen.getByRole('button', { name: '语音输入' }));
    await waitFor(() => expect(bridge.workbenchVoiceStart).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Listening...')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '完成语音输入' }));
    await waitFor(() => expect(bridge.workbenchVoiceStop).toHaveBeenCalledWith('voice-sess-1'));
    const textbox = (await screen.findByRole('textbox')) as HTMLTextAreaElement;
    expect(textbox.value).toBe('把这个表格改成折线图');

    fireEvent.click(screen.getByRole('button', { name: '语音输入' }));
    await waitFor(() => expect(bridge.workbenchVoiceStart).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Listening...')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '取消语音输入' }));
    await waitFor(() => expect(bridge.workbenchVoiceCancel).toHaveBeenCalledWith('voice-sess-1'));
    expect(screen.queryByText('Listening...')).toBeNull();
  });

  it('auto-opens workbench-copilot corner card and starts voice when shortcut triggers while closed', async () => {
    const bridge = setupMockBridge();
    const onOpenChange = vi.fn();
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-32n3d5a"
          appName="渠道填报工作台"
          profile="workbench-copilot"
          resolvedTheme="dark"
          open={false}
          onOpenChange={onOpenChange}
          voiceTriggerSeq={0}
        />
      </I18nextProvider>,
    );

    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-32n3d5a"
          appName="渠道填报工作台"
          profile="workbench-copilot"
          resolvedTheme="dark"
          open={false}
          onOpenChange={onOpenChange}
          voiceTriggerSeq={1}
        />
      </I18nextProvider>,
    );

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(true));
    expect(bridge.workbenchVoiceStart).toHaveBeenCalledTimes(1);
  });

  it('opens the file picker directly when clicking the + button without showing a menu', () => {
    const clickSpy = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});

    renderPanel({ profile: 'workbench-build', open: true });
    fireEvent.click(screen.getByRole('button', { name: '上传参考图或文件' }));
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('引用企业数据集 (@)')).toBeNull();

    cleanup();
    renderPanel({ profile: 'workbench-copilot', open: true });
    fireEvent.click(screen.getByRole('button', { name: '上传参考图或文件' }));
    expect(clickSpy).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('引用企业数据集 (@)')).toBeNull();

    clickSpy.mockRestore();
  });

  it('aggregates multiple selections into an annotation pill with hover preview, focus/edit, remove, and direct send', () => {
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const onSubmitWithSelections = vi.fn();
    const onFocusSelection = vi.fn();
    const onRemoveSelection = vi.fn();
    const onClearSelections = vi.fn();
    const selections: WorkbenchCanvasSelection[] = [
      {
        id: 'sel-1',
        mode: 'element',
        label: '筛选条件',
        selector: 'section.filters',
        tagName: 'section',
        textSnippet: '筛选条件',
        className: '',
        rect: { x: 20, y: 80, width: 400, height: 100, viewportWidth: 1200, viewportHeight: 800 },
        htmlSnippet: '',
        comment: '默认收起高级筛选',
      },
      {
        id: 'sel-2',
        mode: 'region',
        label: '明细表格',
        selector: '',
        tagName: 'region',
        textSnippet: '',
        className: '',
        rect: { x: 20, y: 220, width: 800, height: 300, viewportWidth: 1200, viewportHeight: 800 },
        htmlSnippet: '',
        comment: '表头吸顶',
      },
    ];

    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-32n3d5a"
          profile="workbench-build"
          resolvedTheme="dark"
          open
          onOpenChange={vi.fn()}
          canvasSelections={selections}
          onFocusSelection={onFocusSelection}
          onRemoveSelection={onRemoveSelection}
          onClearSelections={onClearSelections}
          onSubmitWithSelections={onSubmitWithSelections}
        />
      </I18nextProvider>,
    );

    const pillButton = screen.getByRole('button', { name: '2 条注释' });
    expect(pillButton).toBeTruthy();

    fireEvent.mouseEnter(pillButton);
    expect(screen.getByText('筛选条件')).toBeTruthy();
    expect(screen.getByText('明细表格')).toBeTruthy();
    expect(screen.getByText('默认收起高级筛选')).toBeTruthy();
    expect(screen.getByText('表头吸顶')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '编辑注释 1' }));
    expect(onFocusSelection).toHaveBeenCalledWith('sel-1');

    fireEvent.mouseEnter(pillButton);
    fireEvent.click(screen.getByRole('button', { name: '删除注释 2' }));
    expect(onRemoveSelection).toHaveBeenCalledWith('sel-2');

    const sendBtn = screen.getByRole('button', { name: '发送' }) as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(false);
    fireEvent.click(sendBtn);
    expect(onSubmitWithSelections).toHaveBeenCalledWith(selections);
  });

  it('uses global ModelPicker in build composer while preserving copilot header Select', async () => {
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-build:app-32n3d5a',
          session_id: 'sess-1',
          messages: [],
        })),
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [
            {
              id: 'claude-sonnet-4',
              name: 'Claude Sonnet 4',
              provider: 'anthropic',
              is_default: true,
              thinking_levels: ['off', 'medium'],
              input_modalities: ['text', 'image'],
            },
            {
              id: 'deepseek-chat',
              name: 'DeepSeek Chat',
              provider: 'deepseek',
              is_default: false,
              thinking_levels: ['off'],
              input_modalities: ['text'],
            },
          ],
          custom_profiles: [],
          default_model_profile_id: 'claude-sonnet-4',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'voice-sess-1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const { container } = renderPanel({ profile: 'workbench-build', open: true });
    await waitFor(() => {
      expect(container.querySelector('[data-slot="model-picker"]')).toBeTruthy();
    });
    expect(screen.getByRole('button', { name: '默认模型: 默认模型' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '默认模型: 默认模型' }));
    fireEvent.click(screen.getByRole('option', { name: /DeepSeek Chat/ }));
    expect(screen.getByRole('button', { name: '默认模型: DeepSeek Chat' })).toBeTruthy();

    cleanup();
    const copilotRender = renderPanel({ profile: 'workbench-copilot', open: true });
    await waitFor(() => {
      expect(screen.getByRole('combobox', { name: '默认模型' })).toBeTruthy();
    });
    expect(copilotRender.container.querySelector('[data-slot="model-picker"]')).toBeNull();
  });
});
