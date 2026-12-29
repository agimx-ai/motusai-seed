// @vitest-environment jsdom
import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../../i18n/resources';
import type { WorkbenchCanvasSelection } from './workbench-canvas-context';
import { readAssistantThinking, resetWorkbenchComposerStoreForTest } from './workbench-composer-store';
import { clearAppNextStepSuggestions } from './workbench-next-suggestion';
import { workbenchSidebar } from './workbench-sidebar-store';
import { formatCalendarTime } from './ai-elements/Message';
import {
  clampCopilotDragPosition,
  computeCopilotCardSize,
  computeCopilotCornerPosition,
  resolveNearestCopilotCorner,
  WorkbenchAssistantPanel,
} from './WorkbenchAssistantPanel';

if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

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

function pastePlainText(textbox: HTMLElement, text: string) {
  fireEvent.paste(textbox, {
    clipboardData: {
      getData: (type: string) => (type === 'text/plain' ? text : ''),
      files: [],
    },
  });
}

describe('WorkbenchAssistantPanel dual-mode layout', () => {
  beforeEach(() => {
    resetWorkbenchComposerStoreForTest();
    clearAppNextStepSuggestions('app-32n3d5a');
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
    expect(screen.getByRole('textbox', { name: '有什么需要帮忙的？' })).toBeTruthy();
    expect(screen.getByText('有什么需要帮忙的？')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开工作台业务助手' })).toBeNull();

    const minimizeBtn = screen.getByRole('button', { name: '收起' });
    fireEvent.click(minimizeBtn);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('renders docked Studio builder panel without duplicate element picker or header collapse button in workbench-build mode', () => {
    renderPanel({ profile: 'workbench-build', open: true });

    expect(screen.getByRole('complementary', { name: 'AI 构建助手' })).toBeTruthy();
    expect(screen.getByText('构建助手')).toBeTruthy();
    expect(screen.getByRole('textbox')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '点选或框选画布区域' })).toBeNull();
    expect(screen.queryByRole('button', { name: '打开工作台业务助手' })).toBeNull();
    expect(screen.queryByRole('button', { name: '收起构建助手' })).toBeNull();
  });

  it('supports inline voice dictation and populates transcript in Edit mode docked card', async () => {
    const bridge = setupMockBridge();
    renderPanel({ profile: 'workbench-build', open: true });

    fireEvent.click(screen.getByRole('button', { name: '语音输入' }));
    await waitFor(() => expect(bridge.workbenchVoiceStart).toHaveBeenCalledTimes(1));

    const stopBtn = await screen.findByRole('button', { name: '停止语音输入' });
    expect(stopBtn.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('textbox')).toBeTruthy();

    fireEvent.click(stopBtn);
    await waitFor(() => expect(bridge.workbenchVoiceStop).toHaveBeenCalledWith('voice-sess-1'));
    const textbox = await screen.findByRole('textbox');
    expect(textbox.textContent).toBe('把这个表格改成折线图');
  });

  it('auto-opens workbench-copilot corner card and starts voice when shortcut triggers while closed', async () => {
    const bridge = setupMockBridge();
    const onOpenChange = vi.fn();
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    function CopilotHarness({ voiceTriggerSeq }: { voiceTriggerSeq: number }) {
      const [open, setOpen] = useState(false);
      return (
        <I18nextProvider i18n={i18n}>
          <WorkbenchAssistantPanel
            appId="app-32n3d5a"
            appName="渠道填报工作台"
            profile="workbench-copilot"
            resolvedTheme="dark"
            open={open}
            onOpenChange={(next) => {
              onOpenChange(next);
              setOpen(next);
            }}
            voiceTriggerSeq={voiceTriggerSeq}
          />
        </I18nextProvider>
      );
    }

    const { rerender } = render(<CopilotHarness voiceTriggerSeq={0} />);

    rerender(<CopilotHarness voiceTriggerSeq={1} />);

    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(true));
    await waitFor(() => expect(bridge.workbenchVoiceStart).toHaveBeenCalledTimes(1));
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

  it('uses global ModelPicker in both build composer and copilot header with glass surface for floating copilot', async () => {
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
    expect(screen.getByRole('button', { name: '默认模型: Claude Sonnet 4' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '默认模型: Claude Sonnet 4' }));
    fireEvent.click(screen.getByRole('option', { name: /DeepSeek Chat/ }));
    expect(screen.getByRole('button', { name: '默认模型: DeepSeek Chat' })).toBeTruthy();

    cleanup();
    const copilotRender = renderPanel({ profile: 'workbench-copilot', open: true });
    await waitFor(() => {
      expect(copilotRender.container.querySelector('[data-slot="model-picker"]')).toBeTruthy();
    });
    const copilotTrigger = screen.getByRole('button', { name: '默认模型: Claude Sonnet 4' });
    fireEvent.click(copilotTrigger);
    expect(document.body.querySelector('[data-surface="glass"]')).toBeTruthy();

    // Global default model claude-sonnet-4 has thinking_levels ['off', 'medium'], showing DiscreteSlider on hover detail card
    fireEvent.pointerMove(screen.getByRole('option', { name: /Claude Sonnet 4/ }));
    const slider = screen.getByRole('slider', { name: '思考等级' });
    fireEvent.change(slider, { target: { value: '1' } });
    expect(
      copilotRender.container.querySelector('[data-slot="model-picker-thinking-badge"]')?.textContent,
    ).toBe('中');

    // Selecting DeepSeek Chat (single level ['off']) clears adjusted thinking and closes panel
    fireEvent.click(screen.getByRole('option', { name: /DeepSeek Chat/ }));
    expect(screen.getByRole('button', { name: '默认模型: DeepSeek Chat' })).toBeTruthy();
    expect(copilotRender.container.querySelector('[data-slot="model-picker-thinking-badge"]')).toBeNull();
  });

  it('renders interactive WorkbenchQuestionCard in both edit and copilot modes when a run awaits user input', async () => {
    const pendingQuestion = {
      question_id: 'q-ui-1',
      run_id: 'run-ui-1',
      title: '确认数据口径',
      questions: [
        {
          id: 'q1',
          question: '请选择统计周期',
          options: [{ label: '本月（推荐）' }, { label: '本季度' }],
        },
      ],
      created_at: '2026-11-28T00:00:00Z',
    };
    const workbenchBuildAnswerQuestion = vi.fn(async () => ({ ok: true as const }));
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-build:app-32n3d5a',
          session_id: 'sess-1',
          messages: [],
          run: {
            run_id: 'run-ui-1',
            context_id: 'workbench-build:app-32n3d5a',
            session_id: 'sess-1',
            owner_id: 'builtin.workbench',
            profile: 'workbench-build',
            status: 'running',
            started_at: '2026-11-28T00:00:00Z',
            pending_question: pendingQuestion,
          },
        })),
        workbenchBuildPoll: vi.fn(async () => ({
          run: {
            run_id: 'run-ui-1',
            context_id: 'workbench-build:app-32n3d5a',
            session_id: 'sess-1',
            owner_id: 'builtin.workbench',
            profile: 'workbench-build',
            status: 'completed',
            started_at: '2026-11-28T00:00:00Z',
            completed_at: '2026-11-28T00:00:01Z',
          },
          events: [],
          next_cursor: 0,
        })),
        workbenchBuildAnswerQuestion,
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'voice-sess-1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const buildRender = renderPanel({ profile: 'workbench-build', open: true });
    expect(await screen.findByRole('region', { name: '确认数据口径' })).toBeTruthy();
    expect(screen.queryByPlaceholderText('说说哪里想调整…')).toBeNull();
    expect(buildRender.container.querySelector('[data-slot="question-stepper"]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '本月（推荐）' }));
    fireEvent.change(screen.getByLabelText('请选择统计周期 自定义补充'), {
      target: { value: '不含退货单' },
    });
    fireEvent.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() =>
      expect(workbenchBuildAnswerQuestion).toHaveBeenCalledWith({
        runId: 'run-ui-1',
        questionId: 'q-ui-1',
        answers: [
          {
            question_id: 'q1',
            question: '请选择统计周期',
            selected: ['本月（推荐）'],
            other_text: '不含退货单',
          },
        ],
      }),
    );

    cleanup();
    renderPanel({ profile: 'workbench-copilot', open: true });
    expect(await screen.findByRole('region', { name: '确认数据口径' })).toBeTruthy();
    expect(screen.queryByPlaceholderText('有什么需要帮忙的？')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '跳过' }));

    await waitFor(() =>
      expect(workbenchBuildAnswerQuestion).toHaveBeenCalledWith({
        runId: 'run-ui-1',
        questionId: 'q-ui-1',
        answers: [],
        skipped: true,
        approvalMode: 'request_approval',
      }),
    );
  });

  it('hides redundant pending ask_user pill and planning banner while pendingQuestion card is active', async () => {
    const pendingQuestion = {
      question_id: 'q-dup-1',
      run_id: 'run-dup-1',
      tool_call_id: 'tc-ask-1',
      title: '确定工作台用途',
      questions: [
        {
          id: 'purpose',
          question: '这个工作台主要用来处理什么？',
          options: [{ label: '任务跟进' }, { label: '项目总览' }],
        },
      ],
      created_at: '2026-11-28T00:00:00Z',
    };
    let pollCalls = 0;
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-build:app-32n3d5a',
          session_id: 'sess-dup-1',
          messages: [
            {
              id: 'm-user-1',
              role: 'user',
              text: '帮我做一个工作台',
              created_at: '2026-11-28T00:00:00Z',
            },
            {
              id: 'm-asst-1',
              role: 'assistant',
              text: '',
              created_at: '2026-11-28T00:00:01Z',
              tool_calls: [
                {
                  id: 'tc-ask-1',
                  name: 'ask_user',
                  input: { title: '确定工作台用途', questions: pendingQuestion.questions },
                },
              ],
            },
          ],
          run: {
            run_id: 'run-dup-1',
            context_id: 'workbench-build:app-32n3d5a',
            session_id: 'sess-dup-1',
            owner_id: 'builtin.workbench',
            profile: 'workbench-build',
            status: 'running',
            started_at: '2026-11-28T00:00:00Z',
            pending_question: pendingQuestion,
          },
        })),
        workbenchBuildPoll: vi.fn(async () => {
          pollCalls += 1;
          if (pollCalls === 1) {
            return {
              run: {
                run_id: 'run-dup-1',
                context_id: 'workbench-build:app-32n3d5a',
                session_id: 'sess-dup-1',
                owner_id: 'builtin.workbench',
                profile: 'workbench-build',
                status: 'running',
                started_at: '2026-11-28T00:00:00Z',
                pending_question: pendingQuestion,
              },
              events: [
                {
                  cursor: 1,
                  run_id: 'run-dup-1',
                  session_id: 'sess-dup-1',
                  type: 'tool.started',
                  created_at: '2026-11-28T00:00:01Z',
                  payload: {
                    tool_call_id: 'tc-ask-1',
                    tool_name: 'ask_user',
                    input: { title: '确定工作台用途', questions: pendingQuestion.questions },
                  },
                },
                {
                  cursor: 2,
                  run_id: 'run-dup-1',
                  session_id: 'sess-dup-1',
                  type: 'question.asked',
                  created_at: '2026-11-28T00:00:01Z',
                  payload: { question: pendingQuestion },
                },
              ],
              next_cursor: 2,
            };
          }
          await new Promise((resolve) => setTimeout(resolve, 300));
          return {
            run: {
              run_id: 'run-dup-1',
              context_id: 'workbench-build:app-32n3d5a',
              session_id: 'sess-dup-1',
              owner_id: 'builtin.workbench',
              profile: 'workbench-build',
              status: 'completed',
              started_at: '2026-11-28T00:00:00Z',
              completed_at: '2026-11-28T00:00:02Z',
            },
            events: [],
            next_cursor: 2,
          };
        }),
        workbenchBuildAnswerQuestion: vi.fn(async () => ({ ok: true as const })),
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'voice-sess-1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    renderPanel({ profile: 'workbench-build', open: true });
    expect(await screen.findByRole('region', { name: '确定工作台用途' })).toBeTruthy();
    await waitFor(() => {
      expect(screen.queryByText(/等待你确认/)).toBeNull();
    });
    expect(screen.queryByText(/正在规划修改/)).toBeNull();
  });

  it('renders currentColor vector assistant SVG across build and copilot modes without empty welcome cards', () => {
    const buildRender = renderPanel({ profile: 'workbench-build', open: true });
    const buildSvgs = buildRender.container.querySelectorAll('svg[viewBox="0 0 466.73 487.04"]');
    expect(buildSvgs.length).toBe(1);
    expect(buildSvgs[0]?.getAttribute('fill')).toBe('currentColor');
    expect(screen.queryByText('告诉 AI 你想构建什么')).toBeNull();
    expect(screen.queryByText(/加一个关键词搜索框/)).toBeNull();
    buildRender.unmount();

    const launcherRender = renderPanel({ profile: 'workbench-copilot', open: false });
    expect(launcherRender.container.querySelectorAll('svg[viewBox="0 0 466.73 487.04"]').length).toBe(1);
    launcherRender.unmount();

    const cardRender = renderPanel({ profile: 'workbench-copilot', open: true });
    expect(cardRender.container.querySelectorAll('svg[viewBox="0 0 466.73 487.04"]').length).toBe(1);
    expect(screen.queryByText('工作台业务助手已就绪')).toBeNull();
    expect(screen.queryByText(/汇总当前工作台核心指标/)).toBeNull();
  });

  it('generates contextual follow-up suggestion in build mode, accepts on Tab without submitting, and dismisses on Escape', async () => {
    clearAppNextStepSuggestions('app-suggest-build');
    const workbenchBuildSubmit = vi.fn(async () => ({ run_id: 'run-next' }));
    const workbenchRunAI = vi
      .fn()
      .mockResolvedValueOnce({
        object: { suggestion: '给表格增加按状态筛选和导出 CSV' },
        raw_text: '{"suggestion":"给表格增加按状态筛选和导出 CSV"}',
      })
      .mockResolvedValueOnce({
        object: { suggestion: '补充顶部本月累计金额统计卡' },
        raw_text: '{"suggestion":"补充顶部本月累计金额统计卡"}',
      });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-build:app-suggest-build',
          session_id: 'sess-s1',
          messages: [
            { id: 'u1', role: 'user', text: '帮我加一个订单明细表格', created_at: '2026-11-29T10:00:00Z' },
            { id: 'a1', role: 'assistant', text: '已完成订单明细表格与分页展示。', created_at: '2026-11-29T10:00:05Z' },
          ],
        })),
        workbenchBuildSubmit,
        workbenchRunAI,
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'voice-sess-1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const first = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-suggest-build"
          appName="订单工作台"
          profile="workbench-build"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    await waitFor(() => expect(workbenchRunAI).toHaveBeenCalledTimes(1));
    expect(workbenchRunAI.mock.calls[0]?.[0]?.prompt).toContain('帮我加一个订单明细表格');
    expect(workbenchRunAI.mock.calls[0]?.[0]?.prompt).toContain('已完成订单明细表格与分页展示。');

    const ghost = await waitFor(() => {
      const el = first.container.querySelector('[data-slot="prompt-composer-ghost"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(ghost.textContent).toContain('给表格增加按状态筛选和导出 CSV');
    expect(ghost.textContent).toContain('Tab');

    const textbox = screen.getByRole('textbox');
    fireEvent.keyDown(textbox, { key: 'Tab' });
    await waitFor(() => {
      expect(textbox.textContent).toBe('给表格增加按状态筛选和导出 CSV');
    });
    expect(first.container.querySelector('[data-slot="prompt-composer-ghost"]')).toBeNull();
    expect(workbenchBuildSubmit).not.toHaveBeenCalled();
    first.unmount();

    resetWorkbenchComposerStoreForTest();
    clearAppNextStepSuggestions('app-suggest-build');
    const second = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-suggest-build"
          appName="订单工作台"
          profile="workbench-build"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(second.container.querySelector('[data-slot="prompt-composer-ghost"]')).toBeTruthy();
    });
    const secondBox = screen.getByRole('textbox');
    fireEvent.keyDown(secondBox, { key: 'Escape' });
    expect(secondBox.textContent).toBe('');
    expect(second.container.querySelector('[data-slot="prompt-composer-ghost"]')).toBeNull();
  });

  it('displays ghost suggestion and accepts via Tab in copilot mode', async () => {
    clearAppNextStepSuggestions('app-suggest-copilot');
    const workbenchRunAI = vi.fn(async () => ({
      object: { suggestion: '列出偏差超过 30% 的 SKU 明细' },
      raw_text: '{"suggestion":"列出偏差超过 30% 的 SKU 明细"}',
    }));

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-copilot:app-suggest-copilot',
          session_id: 'sess-c1',
          messages: [
            { id: 'u1', role: 'user', text: '统计本周各渠道销量汇总', created_at: '2026-11-29T10:00:00Z' },
            { id: 'a1', role: 'assistant', text: '本周线上渠道同比增长 18%，线下下降 5%。', created_at: '2026-11-29T10:00:05Z' },
          ],
        })),
        workbenchRunAI,
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'voice-sess-1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const rendered = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-suggest-copilot"
          appName="渠道分析工作台"
          profile="workbench-copilot"
          resolvedTheme="dark"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const ghost = await waitFor(() => {
      const el = rendered.container.querySelector('[data-slot="prompt-composer-ghost"]');
      expect(el).toBeTruthy();
      return el!;
    });
    expect(ghost.textContent).toContain('列出偏差超过 30% 的 SKU 明细');
    expect(ghost.textContent).toContain('Tab');

    const textbox = screen.getByRole('textbox');
    fireEvent.keyDown(textbox, { key: 'Tab' });
    await waitFor(() => {
      expect(textbox.textContent).toBe('列出偏差超过 30% 的 SKU 明细');
    });
    expect(rendered.container.querySelector('[data-slot="prompt-composer-ghost"]')).toBeNull();
  });

  it('supports centered presentation without docked header and preserves composer input when switching to docked', async () => {
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({ sessionKey: 's1', messages: [], run: null })),
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'voice-sess-1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-clarify"
          appName="做个看板"
          profile="workbench-build"
          presentation="centered"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const aside = screen.getByRole('complementary', { name: 'AI 构建助手' });
    expect(aside.getAttribute('data-presentation')).toBe('centered');
    expect(screen.queryByRole('button', { name: '新建对话' })).toBeNull();

    const textbox = screen.getByRole('textbox');
    pastePlainText(textbox, '加上周同比柱状图');
    expect(textbox.textContent).toBe('加上周同比柱状图');

    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-clarify"
          appName="做个看板"
          profile="workbench-build"
          presentation="docked"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    expect(aside.getAttribute('data-presentation')).toBe('docked');
    expect(screen.getByRole('button', { name: '新建对话' })).toBeTruthy();
    expect(screen.getByRole('textbox').textContent).toBe('加上周同比柱状图');
  });

  it('steps through multi-question ask card with x/n counter, auto-advances single-select, preserves answers, and supports Stop', async () => {
    const pendingQuestion = {
      question_id: 'q-multi-step',
      run_id: 'run-step-1',
      title: '确认看板方向',
      questions: [
        {
          id: 'topic',
          question: '这个看板主要展示什么内容？',
          multi_select: false,
          options: [{ label: '个人任务进度' }, { label: '项目进展' }],
        },
        {
          id: 'source',
          question: '数据从哪里来？',
          multi_select: false,
          options: [{ label: '本地手动维护' }, { label: '导入 Excel 文件' }],
        },
      ],
    };

    let runEnded = false;
    const workbenchBuildAnswerQuestion = vi.fn(async () => {
      runEnded = true;
      return { ok: true as const };
    });
    const workbenchBuildCancel = vi.fn(async () => {
      runEnded = true;
      return { ok: true as const };
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          sessionKey: 's-step',
          messages: [],
          run: {
            run_id: 'run-step-1',
            context_id: 'workbench-build:app-step',
            session_id: 's-step',
            owner_id: 'builtin.workbench',
            profile: 'workbench-build',
            status: 'running',
            started_at: '2026-11-29T00:00:00Z',
            pending_question: pendingQuestion,
          },
        })),
        workbenchBuildPoll: vi.fn(async () => {
          if (!runEnded) {
            await new Promise((r) => setTimeout(r, 40));
          }
          return {
            run: {
              run_id: 'run-step-1',
              context_id: 'workbench-build:app-step',
              session_id: 's-step',
              owner_id: 'builtin.workbench',
              profile: 'workbench-build',
              status: runEnded ? 'completed' : 'running',
              started_at: '2026-11-29T00:00:00Z',
              ...(runEnded ? { completed_at: '2026-11-29T00:00:01Z' } : { pending_question: pendingQuestion }),
            },
            events: [],
            next_cursor: 0,
          };
        }),
        workbenchBuildAnswerQuestion,
        workbenchBuildCancel,
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'v-step' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const rendered = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-step"
          appName="做个看板"
          profile="workbench-build"
          presentation="centered"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const card = await screen.findByRole('region', { name: '确认看板方向' });
    expect(card).toBeTruthy();
    expect(screen.queryByPlaceholderText('说说哪里想调整…')).toBeNull();
    expect(rendered.container.querySelector('[data-slot="question-step-counter"]')?.textContent).toBe('1 / 2');
    expect(screen.getByText('1. 这个看板主要展示什么内容？')).toBeTruthy();
    expect(screen.queryByText('2. 数据从哪里来？')).toBeNull();

    // Selecting Q1 option auto-advances to Q2
    fireEvent.click(screen.getByRole('button', { name: '个人任务进度' }));
    await waitFor(() => {
      expect(rendered.container.querySelector('[data-slot="question-step-counter"]')?.textContent).toBe('2 / 2');
    });
    expect(await screen.findByText('2. 数据从哪里来？')).toBeTruthy();

    // Back button returns to 1 / 2 with Q1 selection preserved
    fireEvent.click(screen.getByRole('button', { name: '上一题' }));
    await waitFor(() => {
      expect(rendered.container.querySelector('[data-slot="question-step-counter"]')?.textContent).toBe('1 / 2');
    });
    const q1BtnAgain = await screen.findByRole('button', { name: '个人任务进度' });
    expect(q1BtnAgain.getAttribute('aria-pressed')).toBe('true');

    // Advance forward to Q2 via bottom "下一题" button
    fireEvent.click(screen.getAllByRole('button', { name: '下一题' }).at(-1)!);
    await waitFor(() => {
      expect(rendered.container.querySelector('[data-slot="question-step-counter"]')?.textContent).toBe('2 / 2');
    });

    // Selecting Q2 option (last question) does NOT auto-submit
    fireEvent.click(await screen.findByRole('button', { name: '本地手动维护' }));
    expect(workbenchBuildAnswerQuestion).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() =>
      expect(workbenchBuildAnswerQuestion).toHaveBeenCalledWith({
        runId: 'run-step-1',
        questionId: 'q-multi-step',
        answers: [
          { question_id: 'topic', question: '这个看板主要展示什么内容？', selected: ['个人任务进度'] },
          { question_id: 'source', question: '数据从哪里来？', selected: ['本地手动维护'] },
        ],
      }),
    );
    expect(await screen.findByRole('textbox', { name: '说说哪里想调整…' })).toBeTruthy();

    // Stop button inside the Ask card cancels the active run and restores composer
    cleanup();
    runEnded = false;
    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-step"
          appName="做个看板"
          profile="workbench-build"
          presentation="centered"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );
    expect(await screen.findByRole('region', { name: '确认看板方向' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '停止' }));
    await waitFor(() => expect(workbenchBuildCancel).toHaveBeenCalledWith('run-step-1'));
    expect(await screen.findByRole('textbox', { name: '说说哪里想调整…' })).toBeTruthy();
  });

  it('shows recent chats dropdown only for workbench-copilot and supports switching, deleting, and Escape close', async () => {
    let sessions = [
      {
        session_id: 'sess-2',
        title: '总结昨日数据',
        message_count: 4,
        updated_at: new Date().toISOString(),
        is_active: true,
      },
      {
        session_id: 'sess-1',
        title: '帮我分析本周库存异常',
        message_count: 2,
        updated_at: new Date(Date.now() - 3600_000).toISOString(),
        is_active: false,
      },
    ];
    let activeSessionId = 'sess-2';

    const workbenchBuildSession = vi.fn(
      async (input?: { appId?: string; profile?: string; sessionId?: string; reset?: boolean }) => {
        if (input?.sessionId) {
          activeSessionId = input.sessionId;
          sessions = sessions.map((s) => ({ ...s, is_active: s.session_id === activeSessionId }));
        }
        return {
          context_id: 'workbench-copilot:app-32n3d5a',
          session_id: activeSessionId,
          messages:
            activeSessionId === 'sess-1'
              ? [
                  {
                    id: 'u-hist-1',
                    role: 'user' as const,
                    text: '帮我分析本周库存异常',
                    created_at: new Date().toISOString(),
                  },
                  {
                    id: 'a-hist-1',
                    role: 'assistant' as const,
                    text: '本周华东仓安全库存偏低。',
                    created_at: new Date().toISOString(),
                  },
                ]
              : [],
        };
      },
    );

    const workbenchListSessions = vi.fn(async () => ({
      context_id: 'workbench-copilot:app-32n3d5a',
      active_session_id: activeSessionId,
      sessions,
    }));

    const workbenchDeleteSession = vi.fn(async (input: { sessionId: string }) => {
      sessions = sessions.filter((s) => s.session_id !== input.sessionId);
      if (activeSessionId === input.sessionId) {
        activeSessionId = sessions[0]?.session_id ?? 'sess-fresh';
        sessions = sessions.map((s) => ({ ...s, is_active: s.session_id === activeSessionId }));
      }
      return { deleted: true, active_session_id: activeSessionId };
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        ...(window.motusSeed as Record<string, unknown>),
        workbenchBuildSession,
        workbenchListSessions,
        workbenchDeleteSession,
      },
    });

    // Build assistant must NOT show recent chats history button
    renderPanel({ profile: 'workbench-build', open: true });
    expect(screen.queryByRole('button', { name: '最近对话' })).toBeNull();
    cleanup();

    // Copilot shows recent chats history button
    renderPanel({ profile: 'workbench-copilot', open: true });
    const historyBtn = screen.getByRole('button', { name: '最近对话' });
    fireEvent.click(historyBtn);

    expect(await screen.findByText('帮我分析本周库存异常')).toBeTruthy();
    expect(screen.getByText('总结昨日数据')).toBeTruthy();
    expect(workbenchListSessions).toHaveBeenCalledWith({
      appId: 'app-32n3d5a',
      profile: 'workbench-copilot',
      limit: 20,
    });

    // Switch to sess-1
    fireEvent.click(screen.getByText('帮我分析本周库存异常'));
    await waitFor(() => {
      expect(workbenchBuildSession).toHaveBeenCalledWith({
        appId: 'app-32n3d5a',
        profile: 'workbench-copilot',
        sessionId: 'sess-1',
      });
    });
    expect(await screen.findByText('本周华东仓安全库存偏低。')).toBeTruthy();

    // Reopen, delete sess-2, and verify Escape closes dropdown without unmounting card
    fireEvent.click(screen.getByRole('button', { name: '最近对话' }));
    await screen.findByText('总结昨日数据');
    const deleteButtons = screen.getAllByRole('button', { name: '删除此对话' });
    fireEvent.click(deleteButtons[0]!);
    await waitFor(() => {
      expect(workbenchDeleteSession).toHaveBeenCalledWith({
        appId: 'app-32n3d5a',
        profile: 'workbench-copilot',
        sessionId: 'sess-2',
      });
    });
    await waitFor(() => expect(screen.queryByText('总结昨日数据')).toBeNull());

    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '最近对话' })).toBeNull());
    expect(screen.getByRole('complementary', { name: '工作台业务助手' })).toBeTruthy();
  });

  it('fades overflowing recent chat titles without horizontal scrollbars', async () => {
    const longTitle = '请直接调用 workbench_export_file 工具导出最近90天异常渠道库存明细表';
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        ...(window.motusSeed as Record<string, unknown>),
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-copilot:app-history-fade',
          session_id: 'sess-long',
          messages: [],
        })),
        workbenchListSessions: vi.fn(async () => ({
          context_id: 'workbench-copilot:app-history-fade',
          active_session_id: 'sess-long',
          sessions: [
            {
              session_id: 'sess-long',
              title: longTitle,
              message_count: 5,
              updated_at: new Date().toISOString(),
              is_active: true,
            },
          ],
        })),
      },
    });

    const PrevResizeObserver = globalThis.ResizeObserver;
    const observers: Array<{ callback: ResizeObserverCallback; targets: Element[] }> = [];
    globalThis.ResizeObserver = class MockResizeObserver {
      private record: { callback: ResizeObserverCallback; targets: Element[] };
      constructor(callback: ResizeObserverCallback) {
        this.record = { callback, targets: [] };
        observers.push(this.record);
      }
      observe(target: Element) {
        this.record.targets.push(target);
      }
      unobserve() {}
      disconnect() {}
    };

    try {
      renderPanel({ profile: 'workbench-copilot', open: true });
      fireEvent.click(screen.getByRole('button', { name: '最近对话' }));

      const titleText = await screen.findByText(longTitle);
      const dialog = screen.getByRole('dialog', { name: '最近对话' });
      const scrollContainer = dialog.querySelector('.overflow-y-auto') as HTMLElement | null;
      expect(scrollContainer).toBeTruthy();
      expect(scrollContainer?.className).toContain('overflow-x-hidden');

      const fadeViewport = titleText.closest('.seed-sidebar-label') as HTMLElement | null;
      expect(fadeViewport).toBeTruthy();
      expect(fadeViewport?.closest('.group')?.className).toContain('min-w-0');

      Object.defineProperty(fadeViewport!, 'scrollWidth', { configurable: true, value: 360 });
      Object.defineProperty(fadeViewport!, 'clientWidth', { configurable: true, value: 180 });
      act(() => {
        for (const obs of observers) {
          if (obs.targets.includes(fadeViewport!)) {
            obs.callback([], {} as ResizeObserver);
          }
        }
      });

      expect(fadeViewport?.getAttribute('data-overflowing')).toBe('true');
    } finally {
      globalThis.ResizeObserver = PrevResizeObserver;
    }
  });

  it('persists drafts and model selections independently per app and assistant profile, and preserves draft on reset', async () => {
    const models = [
      { id: 'model-1', name: 'GPT-5', provider: 'openai', supports_image_input: true },
      { id: 'model-2', name: 'Claude Opus', provider: 'anthropic', supports_image_input: true },
    ];
    const workbenchBuildSubmit = vi.fn(async () => ({
      run_id: 'run-draft-1',
      session_id: 'sess-1',
      status: 'completed' as const,
    }));
    const workbenchBuildPoll = vi.fn(async () => ({
      run: {
        run_id: 'run-draft-1',
        context_id: 'workbench-build:app-a',
        session_id: 'sess-1',
        owner_id: 'builtin.workbench',
        profile: 'workbench-build' as const,
        status: 'completed' as const,
        started_at: new Date().toISOString(),
      },
      events: [],
      next_cursor: 0,
    }));

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        ...(window.motusSeed as Record<string, unknown>),
        agentSettingsSnapshot: vi.fn(async () => ({
          models,
          custom_profiles: [],
          default_model_profile_id: 'model-1',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-build:app-a',
          session_id: 'sess-1',
          messages: [],
        })),
        workbenchBuildSubmit,
        workbenchBuildPoll,
        workbenchBuildCancel: vi.fn(async () => ({})),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container, rerender } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-a"
          appName="工作台 A"
          profile="workbench-build"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const boxA = await screen.findByRole('textbox');
    pastePlainText(boxA, '给工作台 A 增加导出');

    const pickerTrigger = (await waitFor(() => {
      const btn = container.querySelector('button[aria-label^="默认模型"]');
      expect(btn).toBeTruthy();
      return btn!;
    })) as HTMLButtonElement;
    fireEvent.click(pickerTrigger);
    fireEvent.click(await screen.findByRole('option', { name: /Claude Opus/ }));
    expect(screen.getByRole('button', { name: '默认模型: Claude Opus' })).toBeTruthy();

    // Switch to app-b -> clean composer, default model (no cross-talk!)
    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-b"
          appName="工作台 B"
          profile="workbench-build"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.getByRole('textbox').textContent).toBe('');
    });
    expect(screen.getByRole('button', { name: '默认模型: GPT-5' })).toBeTruthy();
    pastePlainText(screen.getByRole('textbox'), '工作台 B 的草稿');

    // Switch to copilot on app-a -> clean composer & independent model
    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-a"
          appName="工作台 A"
          profile="workbench-copilot"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.getByRole('textbox').textContent).toBe('');
    });
    pastePlainText(screen.getByRole('textbox'), 'Copilot 查数问题');

    // Switch back to app-a build -> both draft and Claude Opus restored
    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-a"
          appName="工作台 A"
          profile="workbench-build"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.getByRole('textbox').textContent).toBe('给工作台 A 增加导出');
    });
    expect(screen.getByRole('button', { name: '默认模型: Claude Opus' })).toBeTruthy();

    // Clicking "新建对话" keeps the in-progress draft in the input
    fireEvent.click(screen.getByRole('button', { name: '新建对话' }));
    await waitFor(() => {
      expect(screen.getByRole('textbox').textContent).toBe('给工作台 A 增加导出');
    });

    // Sending submits using the remembered model and clears draft (while retaining model)
    fireEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => {
      expect(workbenchBuildSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          appId: 'app-a',
          text: '给工作台 A 增加导出',
          model: 'model-2',
        }),
      );
    });
    await waitFor(() => {
      expect(screen.getByRole('textbox').textContent).toBe('');
    });
    expect(screen.getByRole('button', { name: '默认模型: Claude Opus' })).toBeTruthy();
  });

  it('morphs a single copilot surface between circular launcher and fixed-size card via container transform', () => {
    expect(computeCopilotCardSize(1280, 800)).toEqual({ width: 420, height: 560 });
    expect(computeCopilotCardSize(340, 480)).toEqual({ width: 308, height: 360 });
    expect(computeCopilotCardSize(240, 300)).toEqual({ width: 280, height: 320 });

    const prevW = window.innerWidth;
    const prevH = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const onOpenChange = vi.fn();

    const { container, rerender } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-morph"
          appName="渠道填报工作台"
          profile="workbench-copilot"
          resolvedTheme="light"
          open={false}
          onOpenChange={onOpenChange}
        />
      </I18nextProvider>,
    );

    const surface = container.querySelector('[data-slot="workbench-copilot-surface"]') as HTMLElement | null;
    expect(surface).toBeTruthy();
    expect(surface?.getAttribute('data-state')).toBe('closed');
    expect(screen.getByRole('button', { name: '打开工作台业务助手' })).toBeTruthy();

    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-morph"
          appName="渠道填报工作台"
          profile="workbench-copilot"
          resolvedTheme="light"
          open
          onOpenChange={onOpenChange}
        />
      </I18nextProvider>,
    );

    expect(container.querySelector('[data-slot="workbench-copilot-surface"]')).toBe(surface);
    expect(surface?.getAttribute('data-state')).toBe('open');
    const card = screen.getByRole('complementary', { name: '工作台业务助手' });
    expect(card.style.width).toBe('420px');
    expect(card.style.height).toBe('560px');

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevW });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: prevH });
  });

  it('computes 4-corner coordinates, clamps drag bounds, and projects fling velocity to nearest corner', () => {
    expect(computeCopilotCornerPosition('top-left', 1280, 800, 40, 40)).toEqual({ x: 16, y: 16 });
    expect(computeCopilotCornerPosition('top-right', 1280, 800, 40, 40)).toEqual({ x: 1224, y: 16 });
    expect(computeCopilotCornerPosition('bottom-left', 1280, 800, 420, 560)).toEqual({ x: 16, y: 224 });
    expect(computeCopilotCornerPosition('bottom-right', 1280, 800, 420, 560)).toEqual({ x: 844, y: 224 });

    expect(clampCopilotDragPosition(-50, 900, 1280, 800, 420, 560)).toEqual({ x: 8, y: 232 });
    expect(resolveNearestCopilotCorner(300, 200, 1280, 800)).toBe('top-left');
    // Slight past-center fling velocity pushes selection to bottom-left
    expect(resolveNearestCopilotCorner(660, 620, 1280, 800, -400, 100)).toBe('bottom-left');
  });

  it('supports dock toggle button in both floating and docked copilot modes', () => {
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const onToggleDock = vi.fn();

    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-dock"
          appName="渠道填报工作台"
          profile="workbench-copilot"
          presentation="floating"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
          onToggleCopilotDock={onToggleDock}
        />
      </I18nextProvider>,
    );

    const dockBtn = screen.getByRole('button', { name: '停靠到右侧' });
    fireEvent.click(dockBtn);
    expect(onToggleDock).toHaveBeenCalledTimes(1);

    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-dock"
          appName="渠道填报工作台"
          profile="workbench-copilot"
          presentation="docked"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
          onToggleCopilotDock={onToggleDock}
        />
      </I18nextProvider>,
    );

    const dockedAside = screen.getByRole('complementary', { name: '工作台业务助手' });
    expect(dockedAside.getAttribute('data-presentation')).toBe('docked');
    const undockBtn = screen.getByRole('button', { name: '转为悬浮窗' });
    fireEvent.click(undockBtn);
    expect(onToggleDock).toHaveBeenCalledTimes(2);
  });

  it('drags floating copilot header past midpoint and snaps to bottom-left corner on release', () => {
    const prevW = window.innerWidth;
    const prevH = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const onCornerChange = vi.fn();

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-drag"
          appName="渠道填报工作台"
          profile="workbench-copilot"
          presentation="floating"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
          copilotCorner="bottom-right"
          onCopilotCornerChange={onCornerChange}
        />
      </I18nextProvider>,
    );

    const surface = container.querySelector('[data-slot="workbench-copilot-surface"]') as HTMLElement;
    expect(surface.getAttribute('data-corner')).toBe('bottom-right');

    const titleEl = screen.getByText('业务助手');
    const headerDragArea = titleEl.parentElement?.parentElement as HTMLElement;

    const PtrEvent = typeof PointerEvent !== 'undefined' ? PointerEvent : MouseEvent;
    const mkEvt = (type: string, clientX: number, clientY: number) => {
      const evt = new PtrEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
      if (!('pointerId' in evt)) Object.defineProperty(evt, 'pointerId', { value: 1 });
      return evt;
    };

    fireEvent(headerDragArea, mkEvt('pointerdown', 1000, 620));
    fireEvent(window, mkEvt('pointermove', 300, 620));
    expect(container.querySelector('[data-slot="workbench-copilot-snap-preview"]')?.getAttribute('data-corner')).toBe('bottom-left');
    fireEvent(window, mkEvt('pointerup', 300, 620));

    expect(onCornerChange).toHaveBeenCalledWith('bottom-left');

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevW });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: prevH });
  });

  it('uses shared PromptComposer for workbench-copilot with multiline expand toggle and toolbar below textarea', () => {
    const { container } = renderPanel({ profile: 'workbench-copilot', open: true });

    const composerRoot = container.querySelector('[data-slot="prompt-composer"]');
    expect(composerRoot).toBeTruthy();
    // Floating copilot uses embedded variant (no outer rounded-14px bordered card shell inside footer)
    expect(composerRoot?.querySelector('.rounded-\\[14px\\]')).toBeNull();

    const textbox = screen.getByRole('textbox');
    expect(screen.queryByRole('button', { name: '展开输入框' })).toBeNull();

    let scrollHeightMock = 64;
    Object.defineProperty(textbox, 'scrollHeight', {
      configurable: true,
      get: () => scrollHeightMock,
    });

    pastePlainText(textbox, '第一行\n第二行');
    expect(screen.queryByRole('button', { name: '展开输入框' })).toBeNull();

    scrollHeightMock = 180;
    pastePlainText(textbox, '\n第三行\n第四行\n第五行\n第六行\n第七行');
    const expandBtn = screen.getByRole('button', { name: '展开输入框' });
    expect(expandBtn.getAttribute('aria-expanded')).toBe('false');

    // Bottom toolbar buttons appear after the textarea in DOM order (separate bottom row)
    const sendBtn = screen.getByRole('button', { name: '发送' });
    expect(textbox.compareDocumentPosition(sendBtn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('captures pointer and mounts pointer-events-auto drag shield when dragging collapsed launcher', () => {
    const prevW = window.innerWidth;
    const prevH = window.innerHeight;
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 800 });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const onCornerChange = vi.fn();
    const onOpenChange = vi.fn();

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-launcher-drag"
          appName="渠道填报工作台"
          profile="workbench-copilot"
          presentation="floating"
          resolvedTheme="light"
          open={false}
          onOpenChange={onOpenChange}
          copilotCorner="bottom-right"
          onCopilotCornerChange={onCornerChange}
        />
      </I18nextProvider>,
    );

    const launcher = screen.getByRole('button', { name: '打开工作台业务助手' });
    let captured = false;
    const setPointerCapture = vi.fn(() => {
      captured = true;
    });
    const hasPointerCapture = vi.fn(() => captured);
    const releasePointerCapture = vi.fn(() => {
      captured = false;
    });
    Object.assign(launcher, { setPointerCapture, hasPointerCapture, releasePointerCapture });

    const PtrEvent = typeof PointerEvent !== 'undefined' ? PointerEvent : MouseEvent;
    const mkEvt = (type: string, clientX: number, clientY: number) => {
      const evt = new PtrEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 });
      Object.defineProperty(evt, 'pointerId', { configurable: true, value: 7 });
      return evt;
    };

    fireEvent(launcher, mkEvt('pointerdown', 1240, 760));
    expect(setPointerCapture).toHaveBeenCalledWith(7);

    fireEvent(window, mkEvt('pointermove', 120, 100));
    const shield = container.querySelector('[data-slot="workbench-copilot-drag-shield"]') as HTMLElement | null;
    expect(shield).toBeTruthy();
    expect(shield?.className).toContain('pointer-events-auto');
    expect(container.querySelector('[data-slot="workbench-copilot-snap-preview"]')?.getAttribute('data-corner')).toBe('top-left');

    fireEvent(window, mkEvt('pointerup', 120, 100));
    expect(releasePointerCapture).toHaveBeenCalledWith(7);
    expect(container.querySelector('[data-slot="workbench-copilot-drag-shield"]')).toBeNull();
    expect(onCornerChange).toHaveBeenCalledWith('top-left');

    fireEvent.click(launcher);
    expect(onOpenChange).not.toHaveBeenCalled();

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: prevW });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: prevH });
  });

  it('renders hover/latest lightweight message toolbars with time and copy button (no regenerate)', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    (window.motusSeed.workbenchBuildSession as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      context_id: 'workbench-copilot:app-32n3d5a',
      session_id: 'sess-toolbar',
      messages: [
        { id: 'u1', role: 'user', text: '这是啥', created_at: '2026-12-01T08:10:00.000Z' },
        { id: 'a1', role: 'assistant', text: '第一轮回答', created_at: '2026-12-01T08:11:00.000Z' },
        { id: 'u2', role: 'user', text: '再查一下汇总', created_at: '2026-12-01T08:12:00.000Z' },
        { id: 'a2', role: 'assistant', text: '第二轮最终回答', created_at: '2026-12-01T08:13:00.000Z' },
      ],
    });

    const { container } = renderPanel({ profile: 'workbench-copilot', open: true });

    await waitFor(() => {
      expect(screen.getByText('第二轮最终回答')).toBeTruthy();
    });

    const toolbars = Array.from(container.querySelectorAll('[data-slot="message-toolbar"]')) as HTMLElement[];
    expect(toolbars).toHaveLength(4);
    expect(toolbars[0]?.className).toContain('opacity-0');
    expect(toolbars[1]?.className).toContain('opacity-0');
    expect(toolbars[2]?.className).toContain('opacity-0');
    expect(toolbars[3]?.className).toContain('opacity-80');

    for (const bar of toolbars) {
      const timeEl = bar.querySelector('time');
      expect(timeEl?.textContent).toMatch(/\d{2}:\d{2}$/);
    }

    expect(screen.queryByRole('button', { name: '重新生成' })).toBeNull();

    const copyButtons = screen.getAllByRole('button', { name: '复制消息' });
    expect(copyButtons).toHaveLength(4);
    fireEvent.click(copyButtons[3]!);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('第二轮最终回答');
      expect(screen.getByRole('button', { name: '已复制' })).toBeTruthy();
    });
  });

  it('formats Calendar Time across today, yesterday, weekday, same year, and cross-year in zh-CN and en-US', () => {
    const now = new Date(2026, 11, 1, 16, 35).getTime();
    const today = new Date(2026, 11, 1, 15, 41).getTime();
    const yesterday = new Date(2026, 10, 30, 21, 26).getTime();
    const threeDaysAgo = new Date(2026, 10, 28, 14, 3).getTime();
    const earlierThisYear = new Date(2026, 10, 10, 9, 5).getTime();
    const prevYear = new Date(2025, 11, 18, 14, 3).getTime();

    expect(formatCalendarTime(today, 'zh-CN', now).label).toBe('15:41');
    expect(formatCalendarTime(yesterday, 'zh-CN', now).label).toBe('昨天 21:26');
    expect(formatCalendarTime(threeDaysAgo, 'zh-CN', now).label).toBe('周六 14:03');
    expect(formatCalendarTime(earlierThisYear, 'zh-CN', now).label).toBe('11月10日 09:05');
    expect(formatCalendarTime(prevYear, 'zh-CN', now).label).toBe('2025年12月18日 14:03');

    expect(formatCalendarTime(today, 'en-US', now).label).toBe('15:41');
    expect(formatCalendarTime(yesterday, 'en-US', now).label).toBe('Yesterday 21:26');
    expect(formatCalendarTime(threeDaysAgo, 'en-US', now).label).toBe('Sat 14:03');
    expect(formatCalendarTime(earlierThisYear, 'en-US', now).label).toBe('Nov 10, 09:05');
    expect(formatCalendarTime(prevYear, 'en-US', now).label).toBe('Dec 18, 2025, 14:03');
  });

  it('renders inline dataset entities in exact order inside sent user bubbles without duplicate pills and copies @label text', async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          sessionKey: 'sess-inline-entity',
          run: null,
          messages: [
            {
              id: 'u-inline-1',
              role: 'user',
              created_at: '2026-12-01T08:00:00.000Z',
              text: [
                '帮我把 @[TC组套主档](dataset:oms_bom_header) 和 @[TC子件BOM明细](dataset:oms_bom_detail) 关联起来，按主档统计明细数',
                '',
                '[Referenced live enterprise datasets — bind via useDatasetQuery, declare in meta.json datasets, and inspect samples with workbench_preview_dataset]',
                '- dataset_id="oms_bom_header" name="TC组套主档" source="sql_db" cache_policy="ttl(300s)" operations=[read]',
                '- dataset_id="oms_bom_detail" name="TC子件BOM明细" source="sql_db" cache_policy="ttl(300s)" operations=[read]',
              ].join('\n'),
            },
          ],
        })),
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        workbenchListDatasets: vi.fn(async () => ({ status: 'ready', datasets: [] })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'v1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const { container } = renderPanel({ profile: 'workbench-build', open: true });

    const userBubble = await waitFor(() => {
      const msg = container.querySelector('[data-role="user"]');
      expect(msg).toBeTruthy();
      return msg!;
    });

    const chips = Array.from(userBubble.querySelectorAll('[data-inline-entity="dataset"]'));
    expect(chips.map((el) => el.textContent)).toEqual(['TC组套主档', 'TC子件BOM明细']);
    expect(userBubble.textContent).toContain('帮我把 TC组套主档 和 TC子件BOM明细 关联起来，按主档统计明细数');
    // Must not render redundant top attachment pills for inline dataset tokens
    expect(userBubble.querySelector('.lucide-file-text')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '复制消息' }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(
        '帮我把 @TC组套主档 和 @TC子件BOM明细 关联起来，按主档统计明细数',
      );
    });
  });

  it('restores dangling ask_user after restart, resumes via Pi continue, and supports stopping resumed question', async () => {
    const resumedQuestion = {
      question_id: 'resumed:tc-restart-1',
      run_id: 'resumed:sess-restart:tc-restart-1',
      tool_call_id: 'tc-restart-1',
      title: '重启后继续确认',
      questions: [
        {
          id: 'q1',
          question: '想做什么看板？',
          options: [{ label: '库存看板' }, { label: '销售看板' }],
        },
      ],
      created_at: '2026-12-01T10:00:00.000Z',
    };

    let pollCount = 0;
    const workbenchBuildSession = vi
      .fn()
      .mockResolvedValueOnce({
        context_id: 'workbench-build:app-restart',
        session_id: 'sess-restart',
        messages: [
          { id: 'u-1', role: 'user', text: '做个看板', created_at: '2026-12-01T09:59:00.000Z' },
          {
            id: 'a-1',
            role: 'assistant',
            text: '',
            tools: [{ id: 'tc-restart-1', name: 'ask_user', status: 'running', input: { title: '重启后继续确认' } }],
          },
        ],
        run: {
          run_id: 'old-crashed-run',
          context_id: 'workbench-build:app-restart',
          session_id: 'sess-restart',
          owner_id: 'builtin.workbench',
          profile: 'workbench-build',
          status: 'failed',
          started_at: '2026-12-01T09:59:00.000Z',
          completed_at: '2026-12-01T10:00:00.000Z',
        },
        pending_question: resumedQuestion,
      })
      .mockResolvedValue({
        context_id: 'workbench-build:app-restart',
        session_id: 'sess-restart',
        messages: [
          { id: 'u-1', role: 'user', text: '做个看板', created_at: '2026-12-01T09:59:00.000Z' },
          {
            id: 'a-1',
            role: 'assistant',
            text: '',
            tools: [
              {
                id: 'tc-restart-1',
                name: 'ask_user',
                status: 'completed',
                output: '{"status":"answered","summary":"想做什么看板？：库存看板"}',
              },
            ],
          },
        ],
        run: {
          run_id: 'resumed-run-99',
          context_id: 'workbench-build:app-restart',
          session_id: 'sess-restart',
          owner_id: 'builtin.workbench',
          profile: 'workbench-build',
          status: 'running',
          started_at: '2026-12-01T10:01:00.000Z',
        },
      });

    const workbenchBuildAnswerQuestion = vi.fn(async () => ({
      ok: true as const,
      resumed_run_id: 'resumed-run-99',
    }));
    const workbenchBuildPoll = vi.fn(async () => {
      pollCount += 1;
      return {
        run: {
          run_id: 'resumed-run-99',
          context_id: 'workbench-build:app-restart',
          session_id: 'sess-restart',
          owner_id: 'builtin.workbench',
          profile: 'workbench-build',
          status: 'completed',
          started_at: '2026-12-01T10:01:00.000Z',
          completed_at: '2026-12-01T10:01:02.000Z',
        },
        events: [
          {
            cursor: 1,
            type: 'run.completed',
            timestamp: '2026-12-01T10:01:02.000Z',
            data: { text: '已根据选择完成构建。' },
          },
        ],
        next_cursor: 1,
      };
    });
    const workbenchBuildCancel = vi.fn(async () => ({ ok: true as const }));

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession,
        workbenchBuildPoll,
        workbenchBuildAnswerQuestion,
        workbenchBuildCancel,
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'v-restart' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const firstRender = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-restart"
          appName="做个看板"
          profile="workbench-build"
          resolvedTheme="light"
          open={true}
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    expect(await screen.findByText('想做什么看板？')).toBeTruthy();
    fireEvent.click(screen.getByText('库存看板'));
    fireEvent.click(screen.getByRole('button', { name: '确认' }));

    await waitFor(() => {
      expect(workbenchBuildAnswerQuestion).toHaveBeenCalledWith(
        expect.objectContaining({
          runId: 'resumed:sess-restart:tc-restart-1',
          questionId: 'resumed:tc-restart-1',
          answers: [expect.objectContaining({ question_id: 'q1', selected: ['库存看板'] })],
        }),
      );
      expect(pollCount).toBeGreaterThan(0);
    });

    firstRender.unmount();

    // Verify stopping a resumed pending question calls workbenchBuildCancel and reloads session
    const workbenchBuildSessionStop = vi
      .fn()
      .mockResolvedValueOnce({
        context_id: 'workbench-build:app-stop',
        session_id: 'sess-stop',
        messages: [],
        pending_question: {
          ...resumedQuestion,
          run_id: 'resumed:sess-stop:tc-stop-1',
          question_id: 'resumed:tc-stop-1',
          tool_call_id: 'tc-stop-1',
        },
      })
      .mockResolvedValueOnce({
        context_id: 'workbench-build:app-stop',
        session_id: 'sess-stop',
        messages: [],
      });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: workbenchBuildSessionStop,
        workbenchBuildPoll: vi.fn(),
        workbenchBuildAnswerQuestion: vi.fn(),
        workbenchBuildCancel,
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'v-stop' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-stop"
          appName="做个看板"
          profile="workbench-build"
          resolvedTheme="light"
          open={true}
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    expect(await screen.findByText('想做什么看板？')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '停止' }));

    await waitFor(() => {
      expect(workbenchBuildCancel).toHaveBeenCalledWith('resumed:sess-stop:tc-stop-1');
      expect(workbenchBuildSessionStop).toHaveBeenCalledTimes(2);
    });
  });

  it('aligns horizontal message column width with footer question/input column in centered and docked modes', async () => {
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-build:app-align',
          session_id: 'sess-align',
          messages: [{ id: 'u-1', role: 'user', text: '你好', created_at: '2026-12-01T10:00:00.000Z' }],
        })),
        workbenchBuildPoll: vi.fn(),
        workbenchBuildAnswerQuestion: vi.fn(),
        workbenchBuildCancel: vi.fn(),
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'v-align' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const centered = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-align"
          appName="你好"
          profile="workbench-build"
          presentation="centered"
          resolvedTheme="dark"
          open={true}
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const userMsgBubble = await screen.findByText('你好');
    const centeredInnerColumn = userMsgBubble.closest('.max-w-\\[clamp\\(560px\\,62cqi\\,740px\\)\\]');
    expect(centeredInnerColumn).not.toBeNull();
    // Centered message column keeps px-2 inner inset while outer scroll content uses px-4 + symmetric scrollbar gutter
    expect(centeredInnerColumn?.className).toContain('px-2');
    expect(centeredInnerColumn?.className).not.toContain('px-6');
    const centeredScrollContainer = centeredInnerColumn?.closest('.overflow-y-auto');
    expect(centeredScrollContainer?.className).toContain('px-4');
    expect(centeredScrollContainer?.className).toContain('[scrollbar-gutter:stable_both-edges]');
    expect(centeredScrollContainer?.className).not.toContain('px-3');

    centered.unmount();

    const docked = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-align-docked"
          appName="你好"
          profile="workbench-build"
          presentation="docked"
          resolvedTheme="dark"
          open={true}
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const dockedText = await screen.findByText('你好');
    const dockedScroll = dockedText.closest('.overflow-y-auto');
    expect(dockedScroll?.className).toContain('px-3');
    const footerWrapper = docked.container.querySelector('[data-slot="conversation-footer"]');
    expect(footerWrapper?.className).toContain('px-3');
  });

  it('queues follow-up messages on Enter while streaming, supports editing/removing, and auto-drains after run completion unless stopped', async () => {
    let releasePoll1!: () => void;
    let releasePoll2!: () => void;
    let pollCalls = 0;

    const workbenchBuildSubmit = vi
      .fn()
      .mockResolvedValueOnce({ run_id: 'run-q-1', session_id: 'sess-q', status: 'running' })
      .mockResolvedValueOnce({ run_id: 'run-q-2', session_id: 'sess-q', status: 'running' });

    const workbenchBuildPoll = vi.fn(async ({ runId }: { runId: string }) => {
      pollCalls += 1;
      if (runId === 'run-q-1') {
        await new Promise<void>((resolve) => {
          releasePoll1 = resolve;
        });
        return {
          run: {
            run_id: 'run-q-1',
            session_id: 'sess-q',
            context_id: 'workbench-build:app-queue',
            owner_id: 'builtin.workbench',
            profile: 'workbench-build',
            status: 'completed',
            started_at: '2026-12-02T11:00:00Z',
            completed_at: '2026-12-02T11:00:03Z',
          },
          events: [
            {
              cursor: 1,
              run_id: 'run-q-1',
              session_id: 'sess-q',
              type: 'assistant.delta',
              created_at: '2026-12-02T11:00:02Z',
              payload: { delta: '第一轮已完成。' },
            },
            {
              cursor: 2,
              run_id: 'run-q-1',
              session_id: 'sess-q',
              type: 'run.completed',
              created_at: '2026-12-02T11:00:03Z',
              payload: {},
            },
          ],
          next_cursor: 2,
        };
      }
      await new Promise<void>((resolve) => {
        releasePoll2 = resolve;
      });
      return {
        run: {
          run_id: 'run-q-2',
          session_id: 'sess-q',
          context_id: 'workbench-build:app-queue',
          owner_id: 'builtin.workbench',
          profile: 'workbench-build',
          status: 'completed',
          started_at: '2026-12-02T11:00:04Z',
          completed_at: '2026-12-02T11:00:05Z',
        },
        events: [
          {
            cursor: 1,
            run_id: 'run-q-2',
            session_id: 'sess-q',
            type: 'assistant.delta',
            created_at: '2026-12-02T11:00:05Z',
            payload: { delta: '第二轮已完成。' },
          },
          {
            cursor: 2,
            run_id: 'run-q-2',
            session_id: 'sess-q',
            type: 'run.completed',
            created_at: '2026-12-02T11:00:05Z',
            payload: {},
          },
        ],
        next_cursor: 2,
      };
    });

    const workbenchBuildCancel = vi.fn(async () => ({
      run_id: 'run-q-2',
      session_id: 'sess-q',
      context_id: 'workbench-build:app-queue',
      owner_id: 'builtin.workbench',
      profile: 'workbench-build',
      status: 'cancelled',
      started_at: '2026-12-02T11:00:04Z',
    }));

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        ...(window.motusSeed as Record<string, unknown>),
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-build:app-queue',
          session_id: 'sess-q',
          messages: [],
        })),
        workbenchBuildSubmit,
        workbenchBuildPoll,
        workbenchBuildCancel,
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-queue"
          appName="排产看板"
          profile="workbench-build"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const textbox = await screen.findByRole('textbox');
    pastePlainText(textbox, '做个基础库存表');
    fireEvent.keyDown(textbox, { key: 'Enter' });

    await waitFor(() => {
      expect(workbenchBuildSubmit).toHaveBeenCalledTimes(1);
      expect(pollCalls).toBeGreaterThanOrEqual(1);
    });

    // While run-q-1 is still busy, Enter queues follow-up messages without cancelling run-q-1.
    pastePlainText(textbox, '加个导出 Excel 按钮');
    fireEvent.keyDown(textbox, { key: 'Enter' });
    pastePlainText(textbox, '顺便调整配色');
    fireEvent.keyDown(textbox, { key: 'Enter' });

    await waitFor(() => {
      expect(screen.getByText('排队中 · 2 条')).toBeTruthy();
      expect(screen.getByText('加个导出 Excel 按钮')).toBeTruthy();
      expect(screen.getByText('顺便调整配色')).toBeTruthy();
    });
    expect(workbenchBuildSubmit).toHaveBeenCalledTimes(1);
    expect(workbenchBuildCancel).not.toHaveBeenCalled();

    // Remove the second queued item, edit the first one and re-queue.
    const removeButtons = screen.getAllByRole('button', { name: '移出队列' });
    fireEvent.click(removeButtons[1]!);
    await waitFor(() => {
      expect(screen.getByText('排队中 · 1 条')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '放回输入框编辑' }));
    await waitFor(() => {
      expect(container.querySelector('[data-slot="workbench-message-queue"]')).toBeNull();
      expect(screen.getByRole('textbox').textContent).toBe('加个导出 Excel 按钮');
    });

    pastePlainText(screen.getByRole('textbox'), '（含明细）');
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByText('加个导出 Excel 按钮（含明细）')).toBeTruthy();
    });

    // Normal completion of run-q-1 auto-dispatches queued run-q-2.
    releasePoll1();
    await waitFor(() => {
      expect(workbenchBuildSubmit).toHaveBeenCalledTimes(2);
      expect(workbenchBuildSubmit).toHaveBeenLastCalledWith(
        expect.objectContaining({ text: '加个导出 Excel 按钮（含明细）' }),
      );
    });

    // Queue another message while run-q-2 is running, then click Stop -> queued item must remain unsent.
    pastePlainText(screen.getByRole('textbox'), '停止后不要自动发');
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter' });
    await waitFor(() => {
      expect(screen.getByText('停止后不要自动发')).toBeTruthy();
    });

    fireEvent.click(screen.getByRole('button', { name: '停止' }));
    releasePoll2();

    await waitFor(() => {
      expect(workbenchBuildCancel).toHaveBeenCalled();
    });
    expect(workbenchBuildSubmit).toHaveBeenCalledTimes(2);
    expect(screen.getByText('停止后不要自动发')).toBeTruthy();
    expect(screen.getByRole('button', { name: '立即发送' })).toBeTruthy();
  });

  it('steers active runs immediately via Steer action without stopping and reconciles split messages after finish', async () => {
    let releasePoll!: () => void;
    let pollReady = false;
    const workbenchBuildSubmit = vi.fn(async () => ({
      run_id: 'run-steer-ui',
      session_id: 'sess-steer',
      status: 'running',
    }));
    const workbenchBuildSteer = vi.fn(async () => ({ ok: true as const, queued: true }));
    const workbenchBuildSession = vi
      .fn()
      .mockResolvedValueOnce({
        context_id: 'workbench-build:app-steer-ui',
        session_id: 'sess-steer',
        messages: [],
      })
      .mockResolvedValueOnce({
        context_id: 'workbench-build:app-steer-ui',
        session_id: 'sess-steer',
        messages: [
          { id: 'u-1', role: 'user', text: '做销量表', created_at: '2026-12-02T11:10:00Z' },
          { id: 'a-1', role: 'assistant', text: '正在构建…', created_at: '2026-12-02T11:10:01Z' },
          { id: 'u-2', role: 'user', text: '改成按月汇总', created_at: '2026-12-02T11:10:02Z' },
          { id: 'a-2', role: 'assistant', text: '已按月汇总完成。', created_at: '2026-12-02T11:10:03Z' },
        ],
      });

    let pollStep = 0;
    const workbenchBuildPoll = vi.fn(async () => {
      pollStep += 1;
      if (pollStep === 1) {
        pollReady = true;
        await new Promise<void>((resolve) => {
          releasePoll = resolve;
        });
        return {
          run: {
            run_id: 'run-steer-ui',
            session_id: 'sess-steer',
            context_id: 'workbench-build:app-steer-ui',
            owner_id: 'builtin.workbench',
            profile: 'workbench-build',
            status: 'running',
            started_at: '2026-12-02T11:10:00Z',
          },
          events: [
            {
              cursor: 1,
              run_id: 'run-steer-ui',
              session_id: 'sess-steer',
              type: 'steering.delivered',
              created_at: '2026-12-02T11:10:02Z',
              payload: { text: '改成按月汇总' },
            },
          ],
          next_cursor: 1,
        };
      }
      return {
        run: {
          run_id: 'run-steer-ui',
          session_id: 'sess-steer',
          context_id: 'workbench-build:app-steer-ui',
          owner_id: 'builtin.workbench',
          profile: 'workbench-build',
          status: 'completed',
          started_at: '2026-12-02T11:10:00Z',
          completed_at: '2026-12-02T11:10:03Z',
        },
        events: [
          {
            cursor: 2,
            run_id: 'run-steer-ui',
            session_id: 'sess-steer',
            type: 'assistant.delta',
            created_at: '2026-12-02T11:10:03Z',
            payload: { delta: '已按月汇总完成。' },
          },
          {
            cursor: 3,
            run_id: 'run-steer-ui',
            session_id: 'sess-steer',
            type: 'run.completed',
            created_at: '2026-12-02T11:10:03Z',
            payload: {},
          },
        ],
        next_cursor: 3,
      };
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        ...(window.motusSeed as Record<string, unknown>),
        workbenchBuildSession,
        workbenchBuildSubmit,
        workbenchBuildPoll,
        workbenchBuildSteer,
        workbenchBuildCancel: vi.fn(),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-steer-ui"
          appName="销量看板"
          profile="workbench-build"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const textbox = await screen.findByRole('textbox');
    pastePlainText(textbox, '做销量表');
    fireEvent.keyDown(textbox, { key: 'Enter' });

    await waitFor(() => expect(pollReady).toBe(true));

    pastePlainText(textbox, '改成按月汇总');
    const steerBtn = await screen.findByRole('button', { name: '插话' });
    fireEvent.click(steerBtn);

    await waitFor(() => {
      expect(workbenchBuildSteer).toHaveBeenCalledWith({
        runId: 'run-steer-ui',
        text: '改成按月汇总',
      });
    });

    releasePoll();
    expect(await screen.findByText('已按月汇总完成。')).toBeTruthy();

    // After completion, session history reconciliation splits the steered user message into authoritative turns.
    await waitFor(() => {
      expect(workbenchBuildSession).toHaveBeenCalledTimes(2);
    });
  });

  it('reconciles steered session history BEFORE draining queued follow-up messages when both happen in the same run', async () => {
    const callOrder: string[] = [];
    let releasePoll!: () => void;
    let pollReady = false;
    let releaseReconcile!: () => void;

    const workbenchBuildSubmit = vi.fn(async (input: { text: string }) => {
      callOrder.push(`submit:${input.text}`);
      return {
        run_id: `run-${callOrder.filter((c) => c.startsWith('submit:')).length}`,
        session_id: 'sess-order',
        status: 'running',
      };
    });
    const workbenchBuildSteer = vi.fn(async () => ({ ok: true as const, queued: true }));
    const workbenchBuildSession = vi
      .fn()
      .mockImplementationOnce(async () => {
        callOrder.push('session:initial');
        return {
          context_id: 'workbench-build:app-steer-queue-order',
          session_id: 'sess-order',
          messages: [],
        };
      })
      .mockImplementationOnce(async () => {
        callOrder.push('session:reconcile-start');
        await new Promise<void>((resolve) => {
          releaseReconcile = resolve;
        });
        callOrder.push('session:reconcile-end');
        return {
          context_id: 'workbench-build:app-steer-queue-order',
          session_id: 'sess-order',
          messages: [
            { id: 'u-1', role: 'user', text: '做销量表', created_at: '2026-12-02T11:20:00Z' },
            { id: 'u-2', role: 'user', text: '改成按月汇总', created_at: '2026-12-02T11:20:01Z' },
            { id: 'a-2', role: 'assistant', text: '已完成按月汇总。', created_at: '2026-12-02T11:20:02Z' },
          ],
        };
      });

    let pollStep = 0;
    const workbenchBuildPoll = vi.fn(async ({ runId }: { runId: string }) => {
      if (runId === 'run-1') {
        pollStep += 1;
        if (pollStep === 1) {
          pollReady = true;
          await new Promise<void>((resolve) => {
            releasePoll = resolve;
          });
          return {
            run: {
              run_id: 'run-1',
              session_id: 'sess-order',
              context_id: 'workbench-build:app-steer-queue-order',
              owner_id: 'builtin.workbench',
              profile: 'workbench-build',
              status: 'completed',
              started_at: '2026-12-02T11:20:00Z',
              completed_at: '2026-12-02T11:20:02Z',
            },
            events: [
              {
                cursor: 1,
                run_id: 'run-1',
                session_id: 'sess-order',
                type: 'steering.delivered',
                created_at: '2026-12-02T11:20:01Z',
                payload: { text: '改成按月汇总' },
              },
              {
                cursor: 2,
                run_id: 'run-1',
                session_id: 'sess-order',
                type: 'assistant.delta',
                created_at: '2026-12-02T11:20:02Z',
                payload: { delta: '已完成按月汇总。' },
              },
              {
                cursor: 3,
                run_id: 'run-1',
                session_id: 'sess-order',
                type: 'run.completed',
                created_at: '2026-12-02T11:20:02Z',
                payload: {},
              },
            ],
            next_cursor: 3,
          };
        }
      }
      return {
        run: {
          run_id: runId,
          session_id: 'sess-order',
          context_id: 'workbench-build:app-steer-queue-order',
          owner_id: 'builtin.workbench',
          profile: 'workbench-build',
          status: 'completed',
          started_at: '2026-12-02T11:20:03Z',
          completed_at: '2026-12-02T11:20:04Z',
        },
        events: [
          {
            cursor: 1,
            run_id: runId,
            session_id: 'sess-order',
            type: 'run.completed',
            created_at: '2026-12-02T11:20:04Z',
            payload: {},
          },
        ],
        next_cursor: 1,
      };
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        ...(window.motusSeed as Record<string, unknown>),
        workbenchBuildSession,
        workbenchBuildSubmit,
        workbenchBuildPoll,
        workbenchBuildSteer,
        workbenchBuildCancel: vi.fn(),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-steer-queue-order"
          appName="秩序看板"
          profile="workbench-build"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const textbox = await screen.findByRole('textbox');
    pastePlainText(textbox, '做销量表');
    fireEvent.keyDown(textbox, { key: 'Enter' });

    await waitFor(() => expect(pollReady).toBe(true));

    // Steer first, then queue a follow-up in the same active run.
    pastePlainText(textbox, '改成按月汇总');
    fireEvent.click(await screen.findByRole('button', { name: '插话' }));
    await waitFor(() => expect(workbenchBuildSteer).toHaveBeenCalledTimes(1));

    pastePlainText(textbox, '下一步增加导出');
    fireEvent.keyDown(textbox, { key: 'Enter' });
    expect(await screen.findByText('下一步增加导出')).toBeTruthy();

    // Finish run-1 -> must trigger session reconcile first, NOT submit:下一步增加导出 yet!
    releasePoll();
    await waitFor(() => expect(callOrder).toContain('session:reconcile-start'));
    expect(workbenchBuildSubmit).toHaveBeenCalledTimes(1);

    // Completing reconciliation then drains the queued follow-up message.
    releaseReconcile();
    await waitFor(() => expect(workbenchBuildSubmit).toHaveBeenCalledTimes(2));
    expect(callOrder).toEqual([
      'session:initial',
      'submit:做销量表',
      'session:reconcile-start',
      'session:reconcile-end',
      'submit:下一步增加导出',
    ]);
  });

  it('accepts file drag-and-drop across the whole assistant panel with overlay and ignores plain-text drags', async () => {
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-panel-drop"
          appName="整面板拖拽测试"
          profile="workbench-build"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const aside = await screen.findByRole('complementary', { name: 'AI 构建助手' });

    // Non-file drag must not show the file drop overlay
    fireEvent.dragOver(aside, {
      dataTransfer: { types: ['text/plain'], files: [] },
    });
    expect(container.querySelector('[data-slot="workbench-drop-overlay"]')).toBeNull();

    // File drag over the outer aside (outside PromptComposer) activates the overlay
    const file = new File(['export const a = 1;'], 'helper.ts', { type: 'text/plain' });
    fireEvent.dragEnter(aside, {
      dataTransfer: { types: ['Files'], files: [file] },
    });
    expect(container.querySelector('[data-slot="workbench-drop-overlay"]')).toBeTruthy();

    // Dropping on the panel attaches the file once and clears the overlay
    fireEvent.drop(aside, {
      dataTransfer: { types: ['Files'], files: [file] },
    });

    await waitFor(() => {
      expect(container.querySelector('[data-slot="workbench-drop-overlay"]')).toBeNull();
      expect(screen.getAllByText('helper.ts')).toHaveLength(1);
    });
  });

  it('switches docked copilot ModelPicker to iconOnly when narrow and restores full label when widened', async () => {
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-copilot:app-narrow-header',
          session_id: 'sess-narrow-1',
          messages: [],
        })),
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [
            {
              id: 'gpt-6-luna',
              name: 'GPT-6 Luna',
              provider: 'openai',
              is_default: true,
              thinking_levels: ['off', 'medium', 'high'],
              input_modalities: ['text', 'image'],
            },
          ],
          custom_profiles: [],
          default_model_profile_id: 'gpt-6-luna',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'voice-narrow-1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const PrevResizeObserver = globalThis.ResizeObserver;
    const observers: Array<{ callback: ResizeObserverCallback; targets: Element[] }> = [];
    globalThis.ResizeObserver = class MockResizeObserver {
      private record: { callback: ResizeObserverCallback; targets: Element[] };
      constructor(callback: ResizeObserverCallback) {
        this.record = { callback, targets: [] };
        observers.push(this.record);
      }
      observe(target: Element) {
        this.record.targets.push(target);
      }
      unobserve() {}
      disconnect() {}
    };

    try {
      const i18n = i18next.createInstance();
      void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

      const { container } = render(
        <I18nextProvider i18n={i18n}>
          <WorkbenchAssistantPanel
            appId="app-narrow-header"
            appName="渠道库存分析"
            profile="workbench-copilot"
            presentation="docked"
            resolvedTheme="light"
            open
            onOpenChange={vi.fn()}
            onToggleCopilotDock={vi.fn()}
          />
        </I18nextProvider>,
      );

      await waitFor(() => {
        expect(container.querySelector('[data-slot="model-picker"]')).toBeTruthy();
      });

      const trigger = screen.getByRole('button', { name: '默认模型: GPT-6 Luna' });
      expect(trigger.getAttribute('data-icon-only')).toBe('true');
      expect(container.querySelector('[data-slot="model-picker-label"]')).toBeNull();

      const titleEl = screen.getByText('业务助手');
      const headerEl = titleEl.parentElement?.parentElement as HTMLElement;
      expect(headerEl).toBeTruthy();

      let currentHeaderWidth = 440;
      vi.spyOn(headerEl, 'getBoundingClientRect').mockImplementation(
        () =>
          ({
            width: currentHeaderWidth,
            height: 44,
            top: 0,
            left: 0,
            right: currentHeaderWidth,
            bottom: 44,
            x: 0,
            y: 0,
            toJSON: () => ({}),
          }) as DOMRect,
      );

      act(() => {
        for (const obs of observers) {
          if (obs.targets.includes(headerEl)) {
            obs.callback([], {} as ResizeObserver);
          }
        }
      });

      await waitFor(() => {
        expect(screen.getByRole('button', { name: '默认模型: GPT-6 Luna' }).getAttribute('data-icon-only')).toBeNull();
        expect(container.querySelector('[data-slot="model-picker-label"]')).toBeTruthy();
      });

      currentHeaderWidth = 340;
      act(() => {
        for (const obs of observers) {
          if (obs.targets.includes(headerEl)) {
            obs.callback([], {} as ResizeObserver);
          }
        }
      });

      await waitFor(() => {
        expect(screen.getByRole('button', { name: '默认模型: GPT-6 Luna' }).getAttribute('data-icon-only')).toBe('true');
        expect(container.querySelector('[data-slot="model-picker-label"]')).toBeNull();
      });
    } finally {
      globalThis.ResizeObserver = PrevResizeObserver;
    }
  });

  it('merges mid-turn narrative chatter and multi-step tool calls into one unified timeline and step checklist per turn', async () => {
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-build:app-multi-dur',
          session_id: 'sess-multi-dur',
          messages: [
            { id: 'u1', role: 'user', text: '帮我写一个番茄时钟', created_at: '2026-12-03T10:00:00Z' },
            {
              id: 'a0',
              role: 'assistant',
              text: '',
              tool_calls: [
                {
                  id: 'step-1',
                  name: 'workbench_update_steps',
                  input: {
                    steps: [
                      { title: '搭建页面骨架', status: 'in_progress' },
                      { title: '校验并发布', status: 'pending' },
                    ],
                  },
                },
              ],
              created_at: '2026-12-03T10:00:05Z',
            },
            {
              id: 'ts-1',
              role: 'tool',
              tool_name: 'workbench_update_steps',
              tool_call_id: 'step-1',
              tool_is_error: false,
              text: JSON.stringify({
                steps: [
                  { title: '搭建页面骨架', status: 'in_progress' },
                  { title: '校验并发布', status: 'pending' },
                ],
                completed: 0,
                total: 2,
              }),
              created_at: '2026-12-03T10:00:06Z',
            },
            {
              id: 'a1',
              role: 'assistant',
              text: '',
              tool_calls: [{ id: 'tc-1', name: 'workbench_write_staging', input: { files: { 'App.tsx': '' } } }],
              created_at: '2026-12-03T10:00:10Z',
            },
            {
              id: 't1',
              role: 'tool',
              tool_name: 'workbench_write_staging',
              tool_call_id: 'tc-1',
              tool_is_error: false,
              text: '{"written":["App.tsx"]}',
              created_at: '2026-12-03T10:01:40Z',
            },
            {
              id: 'a2',
              role: 'assistant',
              text: '明白，我来搭建番茄时钟，先做第一版骨架。',
              created_at: '2026-12-03T10:01:49Z',
            },
            {
              id: 'a3',
              role: 'assistant',
              text: '',
              tool_calls: [
                { id: 'tc-2', name: 'workbench_verify', input: { appId: 'app-multi-dur' } },
                {
                  id: 'step-2',
                  name: 'workbench_update_steps',
                  input: {
                    steps: [
                      { title: '搭建页面骨架', status: 'done' },
                      { title: '校验并发布', status: 'done' },
                    ],
                  },
                },
              ],
              created_at: '2026-12-03T10:02:00Z',
            },
            {
              id: 't2',
              role: 'tool',
              tool_name: 'workbench_verify',
              tool_call_id: 'tc-2',
              tool_is_error: false,
              text: '{"ok":true}',
              created_at: '2026-12-03T10:04:30Z',
            },
            {
              id: 'ts-2',
              role: 'tool',
              tool_name: 'workbench_update_steps',
              tool_call_id: 'step-2',
              tool_is_error: false,
              text: JSON.stringify({
                steps: [
                  { title: '搭建页面骨架', status: 'done' },
                  { title: '校验并发布', status: 'done' },
                ],
                completed: 2,
                total: 2,
              }),
              created_at: '2026-12-03T10:04:35Z',
            },
            {
              id: 'a4',
              role: 'assistant',
              text: '番茄时钟已经完成并发布。',
              created_at: '2026-12-03T10:04:42Z',
            },
          ],
          run: null,
        })),
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        workbenchListDatasets: vi.fn(async () => ({ status: 'ready', datasets: [] })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'v-1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-multi-dur"
          appName="番茄时钟"
          profile="workbench-build"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/番茄时钟已经完成并发布/)).toBeTruthy();
    });

    // Unified single-turn duration & single latest step checklist (2/2) with zero spinning loaders
    const totalButton = screen.getByRole('button', { name: '用时 4m 42s' });
    expect(totalButton).toBeTruthy();
    expect(screen.queryByRole('button', { name: '用时 1m 49s' })).toBeNull();
    expect(screen.queryByRole('button', { name: '用时 2m 53s' })).toBeNull();
    expect(screen.getAllByTestId('workbench-steps-card')).toHaveLength(1);
    expect(screen.getByTestId('workbench-steps-toggle').textContent).toContain('2/2 步');
    expect(container.querySelectorAll('.animate-spin')).toHaveLength(0);

    // Mid-turn narrative chatter is tucked inside the collapsed chain and revealed upon expansion
    expect(screen.queryByText(/明白，我来搭建番茄时钟/)).toBeNull();
    fireEvent.click(totalButton);
    expect(screen.getByText(/明白，我来搭建番茄时钟/)).toBeTruthy();
  });

  it('folds pre-ask_user narrative text into the process timeline instead of rendering it as final reply', async () => {
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-build:app-pre-ask',
          session_id: 'sess-pre-ask',
          messages: [
            { id: 'u1', role: 'user', text: '做个看板', created_at: '2026-12-03T10:00:00Z' },
            {
              id: 'a1',
              role: 'assistant',
              text: '我先向你确认两个数据口径问题。',
              tool_calls: [{ id: 'ask-1', name: 'ask_user', input: { questions: [] } }],
              created_at: '2026-12-03T10:00:05Z',
            },
            {
              id: 't1',
              role: 'tool',
              tool_name: 'ask_user',
              tool_call_id: 'ask-1',
              tool_is_error: false,
              text: JSON.stringify({ status: 'answered', answers: [{ question: '口径', answer: '按月' }] }),
              created_at: '2026-12-03T10:01:05Z',
            },
            {
              id: 'a2',
              role: 'assistant',
              text: '收到，已记录你的确认。',
              created_at: '2026-12-03T10:01:10Z',
            },
          ],
          run: null,
        })),
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        workbenchListDatasets: vi.fn(async () => ({ status: 'ready', datasets: [] })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'v-1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-pre-ask"
          appName="销售看板"
          profile="workbench-build"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText('收到，已记录你的确认。')).toBeTruthy();
    });

    // Narrative text before ask_user is folded inside the collapsed timeline, NOT visible outside
    expect(screen.queryByText('我先向你确认两个数据口径问题。')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '用时 10s' }));
    expect(screen.getByText('我先向你确认两个数据口径问题。')).toBeTruthy();
  });

  it('preserves pendingPrompt model and thinking level when agentSettingsSnapshot resolves after consumption', async () => {
    let resolveSnapshot!: (snap: unknown) => void;
    const agentSettingsSnapshot = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveSnapshot = resolve;
        }),
    );
    const workbenchBuildSubmit = vi.fn(async () => ({
      run_id: 'run-hero-handoff',
      session_id: 'sess-hero-handoff',
      status: 'completed' as const,
    }));
    const workbenchBuildPoll = vi.fn(async () => ({
      run: {
        run_id: 'run-hero-handoff',
        context_id: 'workbench-build:app-hero-handoff',
        session_id: 'sess-hero-handoff',
        owner_id: 'builtin.workbench',
        profile: 'workbench-build' as const,
        status: 'completed' as const,
        started_at: new Date().toISOString(),
      },
      events: [],
      next_cursor: 0,
    }));

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-build:app-hero-handoff',
          session_id: 'sess-hero-handoff',
          messages: [],
        })),
        workbenchBuildSubmit,
        workbenchBuildPoll,
        workbenchBuildCancel: vi.fn(async () => ({ ok: true as const })),
        agentSettingsSnapshot,
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'voice-sess-h1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-hero-handoff"
          appName="首页交接测试"
          profile="workbench-build"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
          pendingPrompt={{
            id: 'hero-handoff-1',
            text: '创建一个数据看板',
            model: 'target-model',
            thinking: 'max',
          }}
          onPendingPromptConsumed={vi.fn()}
        />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(workbenchBuildSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          appId: 'app-hero-handoff',
          model: 'target-model',
          thinking: 'max',
        }),
      );
    });
    expect(readAssistantThinking('workbench-build', 'app-hero-handoff')).toBe('max');

    await act(async () => {
      resolveSnapshot({
        models: [
          {
            id: 'default-model',
            name: 'Default Model',
            provider: 'openai',
            is_default: true,
            thinking_levels: ['low', 'medium', 'high'],
            default_thinking_level: 'high',
            input_modalities: ['text'],
          },
          {
            id: 'target-model',
            name: 'Target Model',
            provider: 'anthropic',
            is_default: false,
            thinking_levels: ['off', 'medium', 'max'],
            default_thinking_level: 'medium',
            input_modalities: ['text'],
          },
        ],
        custom_profiles: [],
        default_model_profile_id: 'default-model',
        memory: { mode: 'manual', revision: 0, entries: [] },
        skills: [],
      });
    });

    await waitFor(() => {
      expect(container.querySelector('[data-slot="model-picker"]')).toBeTruthy();
      expect(screen.getByRole('button', { name: '默认模型: Target Model' })).toBeTruthy();
    });
    expect(container.querySelector('[data-slot="model-picker-thinking-badge"]')?.textContent).toBe('最高');
    expect(readAssistantThinking('workbench-build', 'app-hero-handoff')).toBe('max');
  });

  it('switches model by pointer click in floating copilot without header drag capturing the pointer', async () => {
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({
          context_id: 'workbench-copilot:app-floating-model',
          session_id: 'sess-floating-1',
          messages: [],
        })),
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [
            {
              id: 'gpt-6-2-sol',
              name: 'GPT-6.2 Sol',
              provider: 'openai',
              is_default: true,
              thinking_levels: ['off', 'medium', 'high'],
              input_modalities: ['text'],
            },
            {
              id: 'deepseek-v4-1-flash',
              name: 'DeepSeek V4.1 Flash',
              provider: 'deepseek',
              is_default: false,
              thinking_levels: ['off', 'high', 'max'],
              input_modalities: ['text'],
            },
          ],
          custom_profiles: [],
          default_model_profile_id: 'gpt-6-2-sol',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'voice-floating-1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-floating-model"
          appName="生产进度看板"
          profile="workbench-copilot"
          presentation="floating"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-slot="model-picker"]')).toBeTruthy();
      expect(screen.getByRole('button', { name: '默认模型: GPT-6.2 Sol' })).toBeTruthy();
    });

    const titleEl = screen.getByText('业务助手');
    const headerDragArea = titleEl.parentElement?.parentElement as HTMLElement;
    const setPointerCapture = vi.fn();
    Object.assign(headerDragArea, { setPointerCapture });

    fireEvent.click(screen.getByRole('button', { name: '默认模型: GPT-6.2 Sol' }));
    const targetOption = screen.getByRole('option', { name: /DeepSeek V4.1 Flash/ });

    const PtrEvent = typeof PointerEvent !== 'undefined' ? PointerEvent : MouseEvent;
    const pointerDownEvt = new PtrEvent('pointerdown', {
      bubbles: true,
      cancelable: true,
      clientX: 900,
      clientY: 220,
      button: 0,
    });
    Object.defineProperty(pointerDownEvt, 'pointerId', { configurable: true, value: 9 });

    fireEvent(targetOption, pointerDownEvt);
    expect(setPointerCapture).not.toHaveBeenCalled();
    fireEvent.mouseDown(targetOption);
    fireEvent.click(targetOption);

    expect(screen.getByRole('button', { name: '默认模型: DeepSeek V4.1 Flash' })).toBeTruthy();
  });

  it('does not let delayed initial workbenchBuildSession response wipe out a newly dispatched pendingPrompt message', async () => {
    let resolveSession!: (val: unknown) => void;
    const workbenchBuildSession = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveSession = resolve;
        }),
    );
    const workbenchBuildSubmit = vi.fn(async () => ({
      run_id: 'run-merge-sync-1',
      session_id: 'sess-merge-sync-1',
    }));
    const workbenchBuildPoll = vi.fn(
      () =>
        new Promise((resolve) => {
          setTimeout(() => {
            resolve({
              run: {
                run_id: 'run-merge-sync-1',
                context_id: 'workbench-build:app-pending-race',
                session_id: 'sess-merge-sync-1',
                owner_id: 'builtin.workbench',
                profile: 'workbench-build' as const,
                status: 'completed' as const,
                started_at: new Date().toISOString(),
              },
              events: [],
              next_cursor: 0,
            });
          }, 50);
        }),
    );
    const onPendingPromptConsumed = vi.fn();

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession,
        workbenchBuildSubmit,
        workbenchBuildPoll,
        workbenchBuildCancel: vi.fn(async () => ({ ok: true as const })),
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
      },
    });

    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-pending-race"
          appName="合并竞态测试"
          profile="workbench-build"
          presentation="docked"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
          pendingPrompt={{
            id: 'adopt-upstream-race-1',
            autoOpen: true,
            text: '融合上游冲突文件 App.tsx',
          }}
          onPendingPromptConsumed={onPendingPromptConsumed}
        />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(onPendingPromptConsumed).toHaveBeenCalledWith('adopt-upstream-race-1');
      expect(workbenchBuildSubmit).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText('融合上游冲突文件 App.tsx')).toBeTruthy();

    resolveSession({
      context_id: 'workbench-build:app-pending-race',
      session_id: 'sess-merge-sync-1',
      messages: [],
    });

    await waitFor(() => {
      expect(workbenchBuildSession).toHaveBeenCalledTimes(1);
    });
    expect(screen.getByText('融合上游冲突文件 App.tsx')).toBeTruthy();
  });

  it('renders custom copilot identity, starter prompts, and action presentation cards for workbench-copilot', async () => {
    workbenchSidebar.resetForTest({
      loaded: true,
      activeAppId: 'app-copilot-custom',
      creatingNew: false,
    });
    workbenchSidebar.setAppCopilotConfig('app-copilot-custom', {
      name: '预排产策略助理',
      icon: 'sparkles',
      badge: '六维联审',
      placeholder: '输入排产策略或约束调整…',
      starterPrompts: [
        { label: '消设备硬冲突', prompt: '先消除 12-17 热收缩炉超载冲突' },
      ],
    });

    const workbenchBuildSubmit = vi.fn(async () => ({ run_id: 'run-starter-1' }));
    const workbenchBuildSession = vi.fn(async () => ({
      context_id: 'workbench-copilot:app-copilot-custom',
      session_id: 'sess-copilot-custom',
      messages: [] as Array<Record<string, unknown>>,
    }));
    const workbenchCopilotInvokeAction = vi.fn(async () => ({
      ok: true,
      summary: '已撤回本轮排产',
    }));

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession,
        workbenchBuildSubmit,
        workbenchBuildPoll: vi.fn(async () => ({ status: 'completed', messages: [] })),
        workbenchCopilotInvokeAction,
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
      },
    });

    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const view = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-copilot-custom"
          appName="AI 交互式预排产沙盘"
          profile="workbench-copilot"
          presentation="docked"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const aside = await screen.findByRole('complementary', { name: '预排产策略助理' });
    expect(aside.querySelector('svg.lucide-sparkles')).not.toBeNull();
    expect(screen.getByText('预排产策略助理')).toBeTruthy();
    expect(screen.getByText('六维联审').getAttribute('data-slot')).toBe('workbench-copilot-badge');
    expect(screen.getByRole('textbox', { name: '输入排产策略或约束调整…' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '消设备硬冲突' }));
    await waitFor(() => {
      expect(workbenchBuildSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          text: '先消除 12-17 热收缩炉超载冲突',
          profile: 'workbench-copilot',
        }),
      );
    });

    // Clearing config restores default identity immediately
    act(() => {
      workbenchSidebar.clearAppCopilotConfig('app-copilot-custom');
    });
    expect(await screen.findByText('业务助手')).toBeTruthy();
    expect(screen.queryByText('六维联审')).toBeNull();
    view.unmount();

    // Completed tool call with `presentation` renders inline delta & quick-action card
    workbenchBuildSession.mockResolvedValueOnce({
      context_id: 'workbench-copilot:app-copilot-custom',
      session_id: 'sess-copilot-pres',
      messages: [
        { id: 'u1', role: 'user', text: '消除设备冲突', created_at: '2026-12-12T08:00:00Z' },
        {
          id: 'a1',
          role: 'assistant',
          text: '',
          tool_calls: [{ id: 'tc-pres-1', name: 'workbench_invoke_action', input: { action: 'presched.run' } }],
          created_at: '2026-12-12T08:00:01Z',
        },
        {
          id: 't1',
          role: 'tool',
          tool_name: 'workbench_invoke_action',
          tool_call_id: 'tc-pres-1',
          tool_is_error: false,
          text: JSON.stringify({
            ok: true,
            summary: '已消除 12-17 热收缩炉超载冲突',
            presentation: {
              metrics: [{ label: '设备硬冲突', before: 1, after: 0, polarity: 'lower-is-better' }],
              actions: [{ label: '撤回本轮', action: 'presched.undo_or_reset', args: { action: 'undo' } }],
            },
          }),
          created_at: '2026-12-12T08:00:02Z',
        },
        {
          id: 'a2',
          role: 'assistant',
          text: '已完成冲突消除。',
          created_at: '2026-12-12T08:00:03Z',
        },
      ],
    });

    const cardView = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-copilot-custom"
          appName="AI 交互式预排产沙盘"
          profile="workbench-copilot"
          presentation="docked"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    expect(await screen.findByText('设备硬冲突')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '撤回本轮' }));
    await waitFor(() => {
      expect(workbenchCopilotInvokeAction).toHaveBeenCalledWith({
        appId: 'app-copilot-custom',
        action: 'presched.undo_or_reset',
        args: { action: 'undo' },
      });
    });
    cardView.unmount();

    // Floating mode collapses ModelPicker label to icon-only when custom copilot name + badge exist under narrow width
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession,
        workbenchBuildSubmit,
        workbenchBuildPoll: vi.fn(async () => ({ status: 'completed', messages: [] })),
        workbenchCopilotInvokeAction,
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [
            {
              id: 'gpt-6-luna',
              name: 'GPT-6 Luna',
              provider: 'openai',
              is_default: true,
              thinking_levels: ['off', 'medium', 'high'],
              input_modalities: ['text', 'image'],
            },
          ],
          custom_profiles: [],
          default_model_profile_id: 'gpt-6-luna',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
      },
    });
    act(() => {
      workbenchSidebar.setAppCopilotConfig('app-copilot-custom', {
        name: '预排产策略助理',
        icon: 'sparkles',
        badge: '六维联审',
      });
    });
    const floatingView = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-copilot-custom"
          appName="AI 交互式预排产沙盘"
          profile="workbench-copilot"
          presentation="floating"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );
    const titleSpan = await screen.findByTitle('预排产策略助理');
    expect(titleSpan.textContent).toBe('预排产策略助理');
    expect(screen.getByText('六维联审')).toBeTruthy();
    await waitFor(() => {
      const picker = screen.getByRole('button', { name: /默认模型.*GPT-6 Luna/ });
      expect(picker.getAttribute('data-icon-only')).toBe('true');
    });
    expect(screen.queryByText('GPT-6 Luna')).toBeNull();
    floatingView.unmount();

    workbenchSidebar.resetForTest();
  });

  it('floats the live step status pill over the scrollable conversation with pointer-events-none', async () => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const workbenchBuildSession = vi.fn().mockResolvedValue({
      context_id: 'workbench-build:app-floating-pill',
      session_id: 'sess-floating-pill',
      messages: [
        { id: 'u-1', role: 'user', text: '优化趋势图', created_at: '2026-12-13T10:00:00.000Z' },
        { id: 'a-1', role: 'assistant', text: '正在处理…', created_at: '2026-12-13T10:00:01.000Z' },
      ],
      run: {
        run_id: 'run-floating-pill',
        context_id: 'workbench-build:app-floating-pill',
        session_id: 'sess-floating-pill',
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        status: 'running',
        started_at: '2026-12-13T10:00:00.000Z',
      },
    });
    const workbenchBuildPoll = vi.fn().mockResolvedValue({
      run: {
        run_id: 'run-floating-pill',
        context_id: 'workbench-build:app-floating-pill',
        session_id: 'sess-floating-pill',
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        status: 'running',
        started_at: '2026-12-13T10:00:00.000Z',
      },
      messages: [
        { id: 'u-1', role: 'user', text: '优化趋势图', created_at: '2026-12-13T10:00:00.000Z' },
        { id: 'a-1', role: 'assistant', text: '正在处理…', created_at: '2026-12-13T10:00:01.000Z' },
      ],
    });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession,
        workbenchBuildPoll,
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [
            {
              id: 'gpt-6-luna',
              name: 'GPT-6 Luna',
              provider: 'openai',
              is_default: true,
              thinking_levels: ['off', 'medium', 'high'],
              input_modalities: ['text'],
            },
          ],
          custom_profiles: [],
          default_model_profile_id: 'gpt-6-luna',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        subscribe: vi.fn(() => () => {}),
      },
    });

    const view = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-floating-pill"
          appName="测试看板"
          profile="workbench-build"
          resolvedTheme="dark"
          open
          aiActivity={{
            active: true,
            phase: 'edit',
            label: 'AI · 正在编辑 components/TrendSection.tsx…',
            seq: 1,
          }}
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    await waitFor(() => {
      const pillWrapper = document.querySelector('[data-slot="workbench-live-step-pill"]');
      expect(pillWrapper).toBeTruthy();
      expect(pillWrapper?.textContent).toContain('AI · 正在编辑 components/TrendSection.tsx…');
      expect(pillWrapper?.className).toContain('absolute');
      expect(pillWrapper?.className).toContain('pointer-events-none');
    });

    view.unmount();
  });

  it('anchors the floating copilot launcher via pure CSS corner insets without binding ResizeObserver when closed', async () => {
    setupMockBridge();
    const PrevResizeObserver = globalThis.ResizeObserver;
    const observers: Array<{ callback: ResizeObserverCallback; targets: Element[] }> = [];
    globalThis.ResizeObserver = class MockResizeObserver {
      private record: { callback: ResizeObserverCallback; targets: Element[] };
      constructor(callback: ResizeObserverCallback) {
        this.record = { callback, targets: [] };
        observers.push(this.record);
      }
      observe(target: Element) {
        this.record.targets.push(target);
      }
      unobserve() {}
      disconnect() {}
    };

    try {
      const i18n = i18next.createInstance();
      await i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

      const view = render(
        <I18nextProvider i18n={i18n}>
          <WorkbenchAssistantPanel
            appId="app-floating-resize"
            appName="渠道经营看板"
            profile="workbench-copilot"
            presentation="floating"
            resolvedTheme="light"
            open={false}
            copilotCorner="bottom-right"
            onOpenChange={vi.fn()}
          />
        </I18nextProvider>,
      );

      const surface = view.container.querySelector('[data-slot="workbench-copilot-surface"]') as HTMLElement;
      expect(surface).toBeTruthy();
      const hostEl = surface.parentElement as HTMLElement;
      // Closed floating launcher is positioned purely via CSS corner insets (0 JS ResizeObserver on host).
      expect(observers.some((obs) => obs.targets.includes(hostEl))).toBe(false);
      expect(surface.style.right).toBe('16px');
      expect(surface.style.bottom).toBe('16px');
      expect(surface.style.left).toBe('auto');
      expect(surface.style.top).toBe('auto');
      expect(surface.style.transform).not.toContain('translateX(');

      view.rerender(
        <I18nextProvider i18n={i18n}>
          <WorkbenchAssistantPanel
            appId="app-floating-resize"
            appName="渠道经营看板"
            profile="workbench-copilot"
            presentation="floating"
            resolvedTheme="light"
            open={false}
            copilotCorner="top-left"
            onOpenChange={vi.fn()}
          />
        </I18nextProvider>,
      );

      expect(surface.style.left).toBe('16px');
      expect(surface.style.top).toBe('16px');
      expect(surface.style.right).toBe('auto');
      expect(surface.style.bottom).toBe('auto');

      // Opening attaches host ResizeObserver only while open to clamp card size cleanly.
      view.rerender(
        <I18nextProvider i18n={i18n}>
          <WorkbenchAssistantPanel
            appId="app-floating-resize"
            appName="渠道经营看板"
            profile="workbench-copilot"
            presentation="floating"
            resolvedTheme="light"
            open={true}
            copilotCorner="top-left"
            onOpenChange={vi.fn()}
          />
        </I18nextProvider>,
      );
      expect(observers.some((obs) => obs.targets.includes(hostEl))).toBe(true);

      view.unmount();
    } finally {
      globalThis.ResizeObserver = PrevResizeObserver;
    }
  });

  it('renders 3-tier conversation approval selector only for copilot, marks settings default, forwards mode on submit, and resets on new session', async () => {
    const workbenchBuildSubmit = vi.fn(async () => ({ run_id: 'run-approval-1', session_id: 'sess-1', status: 'running' as const }));
    let sessionSeq = 0;
    setupMockBridge();
    Object.assign(window.motusSeed, {
      workbenchBuildSession: vi.fn(async (input?: { reset?: boolean }) => {
        if (input?.reset || sessionSeq === 0) sessionSeq += 1;
        return {
          context_id: 'workbench-copilot:app-32n3d5a',
          session_id: `sess-${sessionSeq}`,
          messages: [],
        };
      }),
      workbenchBuildSubmit,
      workbenchBuildPoll: vi.fn(async () => ({
        run: { run_id: 'run-approval-1', status: 'completed' as const },
        events: [],
        next_cursor: 1,
      })),
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const buildView = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-32n3d5a"
          appName="渠道填报工作台"
          profile="workbench-build"
          resolvedTheme="light"
          open={true}
          defaultApprovalMode="auto_write"
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );
    expect(buildView.container.querySelector('[data-slot="workbench-approval-mode-trigger"]')).toBeNull();
    buildView.unmount();

    const view = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-32n3d5a"
          appName="渠道填报工作台"
          profile="workbench-copilot"
          presentation="docked"
          resolvedTheme="light"
          open={true}
          defaultApprovalMode="auto_write"
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const trigger = view.container.querySelector('[data-slot="workbench-approval-mode-trigger"]') as HTMLButtonElement;
    expect(trigger).toBeTruthy();
    expect(trigger.getAttribute('data-mode')).toBe('auto_write');

    fireEvent.click(trigger);
    await waitFor(() => {
      expect(document.querySelector('[data-slot="workbench-approval-mode-popover"]')).toBeTruthy();
    });

    const popover = document.querySelector('[data-slot="workbench-approval-mode-popover"]') as HTMLElement;
    expect(popover.textContent).toContain('当前会话');
    expect(popover.textContent).toContain('来自设置');
    const autoOption = popover.querySelector('[data-mode="auto_write"]') as HTMLElement;
    expect(autoOption.querySelector('[data-slot="workbench-approval-from-settings"]')?.textContent).toBe('来自设置');

    fireEvent.click(popover.querySelector('[data-mode="full_access"]') as HTMLElement);
    await waitFor(() => {
      expect(trigger.getAttribute('data-mode')).toBe('full_access');
    });

    const textbox = screen.getByRole('textbox');
    pastePlainText(textbox, '批量处理全部单据');
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => {
      expect(workbenchBuildSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          appId: 'app-32n3d5a',
          profile: 'workbench-copilot',
          approvalMode: 'full_access',
          text: '批量处理全部单据',
        }),
      );
    });

    // Resetting session drops conversation override and returns to defaultApprovalMode
    await waitFor(() => {
      const resetBtn = screen.getByRole('button', { name: '新建对话' });
      expect((resetBtn as HTMLButtonElement).disabled).toBe(false);
    });
    fireEvent.click(screen.getByRole('button', { name: '新建对话' }));
    await waitFor(() => {
      expect(trigger.getAttribute('data-mode')).toBe('auto_write');
    });

    view.unmount();
  });

  it('shows explicit retry and gateway-connect pills instead of hiding model selector when model catalog fails or is unauthenticated', async () => {
    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'zh-CN', resources: { 'zh-CN': { translation: {} } } });
    const requestNavigation = vi.fn(async () => undefined);
    const agentSettingsSnapshot = vi
      .fn()
      .mockResolvedValueOnce({
        models: [],
        model_catalog: { status: 'error', error_code: 'network_error' },
        custom_profiles: [],
        default_model_profile_id: '',
        memory: { mode: 'manual', revision: 1, entries: [] },
        skills: [],
      })
      .mockResolvedValueOnce({
        models: [
          {
            id: 'edge-deepseek',
            name: 'DeepSeek Flash',
            provider: 'seed',
            model: 'edge:deepseek',
            is_default: true,
            thinking_levels: ['off', 'medium'],
            input_modalities: ['text'],
          },
        ],
        model_catalog: { status: 'ready' },
        custom_profiles: [],
        default_model_profile_id: 'edge-deepseek',
        memory: { mode: 'manual', revision: 1, entries: [] },
        skills: [],
      });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({ messages: [] })),
        agentSettingsSnapshot,
        requestNavigation,
      },
    });

    const view = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-catalog-error"
          appName="招聘"
          profile="workbench-copilot"
          presentation="floating"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const retryPill = await screen.findByTestId('assistant-model-status-error');
    fireEvent.click(retryPill);
    await waitFor(() => {
      expect(agentSettingsSnapshot).toHaveBeenLastCalledWith({ forceRefresh: true });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('assistant-model-status-error')).toBeNull();
    });
    view.unmount();

    // Unauthenticated state shows gateway connect pill navigating to the Edge plugin
    const unauthSnapshot = vi.fn(async () => ({
      models: [],
      model_catalog: {
        status: 'unauthenticated',
        error_code: 'not_connected',
        provider_plugin_id: 'com.motusai.seed.edge.org-1',
      },
      custom_profiles: [],
      default_model_profile_id: '',
      memory: { mode: 'manual', revision: 1, entries: [] },
      skills: [],
    }));
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchBuildSession: vi.fn(async () => ({ messages: [] })),
        agentSettingsSnapshot: unauthSnapshot,
        requestNavigation,
      },
    });

    const view2 = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchAssistantPanel
          appId="app-catalog-unauth"
          appName="招聘"
          profile="workbench-copilot"
          presentation="floating"
          resolvedTheme="light"
          open
          onOpenChange={vi.fn()}
        />
      </I18nextProvider>,
    );

    const connectPill = await screen.findByTestId('assistant-model-status-unauthenticated');
    fireEvent.click(connectPill);
    await waitFor(() => {
      expect(requestNavigation).toHaveBeenCalledWith({
        destination: 'plugins',
        pluginId: 'com.motusai.seed.edge.org-1',
      });
    });
    view2.unmount();
  });
});
