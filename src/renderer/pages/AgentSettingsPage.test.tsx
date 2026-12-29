// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DUAL_MODEL_VIRTUAL_PROFILE_ID,
  DUAL_MODEL_VIRTUAL_PROVIDER,
  type BuiltinAgentSettingsSnapshot,
} from '../../shared/agent-runtime';
import type { SeedLocale } from '../../shared/contracts';
import { SeedI18nProvider } from '../i18n';
import { AgentSettingsPage } from './AgentSettingsPage';

function makeAgentSnapshot(): BuiltinAgentSettingsSnapshot {
  return {
    default_model_profile_id: 'seed-default',
    models: [
      {
        id: 'seed-default',
        name: 'Seed Default',
        provider: 'seed',
        is_default: true,
        thinking_levels: ['off', 'medium'],
      },
    ],
    custom_profiles: [],
    memory: {
      mode: 'manual',
      revision: 1,
      entries: [],
    },
    skills: [],
  };
}

function stubSeed(locale: SeedLocale = 'zh-CN') {
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ locale, languagePreference: locale }),
    subscribe: () => () => {},
    agentSettingsSnapshot: async () => makeAgentSnapshot(),
  });
}

describe('AgentSettingsPage', () => {
  beforeEach(() => {
    stubSeed('zh-CN');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders the built-in tools section and lets users toggle built-in terminal', async () => {
    const onBuiltinTerminalChange = vi.fn();
    const user = userEvent.setup();

    const page = render(
      <SeedI18nProvider>
        <AgentSettingsPage
          builtinTerminalEnabled={true}
          builtinTerminalBusy={false}
          onBuiltinTerminalChange={onBuiltinTerminalChange}
        />
      </SeedI18nProvider>,
    );

    const toolsHeading = await page.findByText('内置工具');
    const memoryHeading = page.getByText('共享记忆');
    const skillsHeading = page.getByText('已安装 Skills');
    expect(toolsHeading.compareDocumentPosition(memoryHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(toolsHeading.compareDocumentPosition(skillsHeading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(page.queryByText('编程工具')).toBeNull();

    const toggle = page.getByRole('switch', { name: '启用内置终端' });
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    await user.click(toggle);
    expect(onBuiltinTerminalChange).toHaveBeenCalledOnce();

    page.rerender(
      <SeedI18nProvider>
        <AgentSettingsPage
          builtinTerminalEnabled={false}
          builtinTerminalBusy={true}
          onBuiltinTerminalChange={onBuiltinTerminalChange}
        />
      </SeedI18nProvider>,
    );

    expect(toggle.getAttribute('aria-checked')).toBe('false');
    await user.click(toggle);
    expect(onBuiltinTerminalChange).toHaveBeenCalledOnce();
  });

  it('renders localized English labels for built-in tools', async () => {
    stubSeed('en-US');
    const page = render(
      <SeedI18nProvider>
        <AgentSettingsPage
          builtinTerminalEnabled={true}
          onBuiltinTerminalChange={() => {}}
        />
      </SeedI18nProvider>,
    );

    expect(await page.findByText('Built-in tools')).toBeTruthy();
    expect(page.getByText('Enable built-in terminal')).toBeTruthy();
    expect(page.getByText('Browser fast executor model')).toBeTruthy();
  });

  it('hides the browser fast executor model row when delegate feature flag is disabled', async () => {
    const browserWorkGetState = vi.fn();
    vi.stubGlobal('motusSeed', {
      snapshot: async () => ({ locale: 'en-US' as SeedLocale, languagePreference: 'en-US' as SeedLocale }),
      subscribe: () => () => {},
      agentSettingsSnapshot: async () => makeAgentSnapshot(),
      browserWorkGetState,
    });

    const page = render(
      <SeedI18nProvider>
        <AgentSettingsPage
          builtinTerminalEnabled={true}
          delegateEnabled={false}
          onBuiltinTerminalChange={() => {}}
        />
      </SeedI18nProvider>,
    );

    expect(await page.findByText('Built-in tools')).toBeTruthy();
    expect(page.getByText('Enable built-in terminal')).toBeTruthy();
    expect(page.queryByText('Browser fast executor model')).toBeNull();
    expect(browserWorkGetState).not.toHaveBeenCalled();
  });

  it('filters out virtual router model from physical pickers and toggles dual model routing', async () => {
    const user = userEvent.setup();
    let currentDualRouting = {
      enabled: false,
      planner_model_profile_id: '',
      executor_model_profile_id: '',
    };
    const agentSaveDualModelRouting = vi.fn(async (input: typeof currentDualRouting) => {
      currentDualRouting = { ...input };
      return { dual_model_routing: currentDualRouting };
    });

    vi.stubGlobal('motusSeed', {
      snapshot: async () => ({ locale: 'zh-CN' as SeedLocale, languagePreference: 'zh-CN' as SeedLocale }),
      subscribe: () => () => {},
      agentSettingsSnapshot: async (): Promise<BuiltinAgentSettingsSnapshot> => ({
        ...makeAgentSnapshot(),
        models: [
          {
            id: DUAL_MODEL_VIRTUAL_PROFILE_ID,
            name: '规划 → 执行自动分模型',
            provider: DUAL_MODEL_VIRTUAL_PROVIDER,
            is_default: false,
            thinking_levels: ['off', 'medium'],
            badge: 'Auto',
          },
          ...makeAgentSnapshot().models,
        ],
        dual_model_routing: currentDualRouting,
      }),
      agentSaveDualModelRouting,
    });

    const page = render(
      <SeedI18nProvider>
        <AgentSettingsPage
          builtinTerminalEnabled={true}
          onBuiltinTerminalChange={() => {}}
        />
      </SeedI18nProvider>,
    );

    const dualToggle = await page.findByRole('switch', { name: '规划与执行分模型' });
    expect(dualToggle.getAttribute('aria-checked')).toBe('false');
    expect(page.queryByText('规划模型')).toBeNull();
    expect(page.queryByText('执行模型')).toBeNull();
    // Physical default model picker does not select virtual model
    expect(page.queryByText('规划 → 执行自动分模型')).toBeNull();

    await user.click(dualToggle);

    expect(agentSaveDualModelRouting).toHaveBeenCalledWith({
      enabled: true,
      planner_model_profile_id: 'seed-default',
      executor_model_profile_id: 'seed-default',
    });
    expect(await page.findByText('规划模型')).toBeTruthy();
    expect(page.getByText('执行模型')).toBeTruthy();
  });

  it('reloads skills when agent.skills.changed event arrives', async () => {
    const listeners = new Set<(event: { type: string }) => void>();
    let currentSkills: Array<{ id: string; name: string; description: string }> = [];
    const agentSettingsSnapshot = vi.fn(async (): Promise<BuiltinAgentSettingsSnapshot> => ({
      ...makeAgentSnapshot(),
      skills: currentSkills,
    }));
    vi.stubGlobal('motusSeed', {
      snapshot: async () => ({ locale: 'zh-CN' as SeedLocale, languagePreference: 'zh-CN' as SeedLocale }),
      subscribe: (cb: (event: { type: string }) => void) => {
        listeners.add(cb);
        return () => {
          listeners.delete(cb);
        };
      },
      agentSettingsSnapshot,
    });

    const page = render(
      <SeedI18nProvider>
        <AgentSettingsPage builtinTerminalEnabled={true} onBuiltinTerminalChange={() => {}} />
      </SeedI18nProvider>,
    );

    expect(await page.findByText('已安装 Skills')).toBeTruthy();
    expect(agentSettingsSnapshot).toHaveBeenCalledTimes(1);

    currentSkills = [{ id: 'daily-brief', name: 'daily-brief', description: 'Daily briefing skill' }];
    act(() => {
      for (const cb of listeners) {
        cb({ type: 'agent.skills.changed' });
      }
    });

    await waitFor(() => {
      expect(page.getByText('daily-brief')).toBeTruthy();
    });
    expect(agentSettingsSnapshot).toHaveBeenCalledTimes(2);
  });

  it('renders copilot default approval mode tabs and invokes onAgentApprovalModeChange', async () => {
    const user = userEvent.setup();
    vi.stubGlobal('motusSeed', {
      snapshot: async () => ({ locale: 'zh-CN' as SeedLocale, languagePreference: 'zh-CN' as SeedLocale }),
      subscribe: () => () => {},
      agentSettingsSnapshot: async () => makeAgentSnapshot(),
    });
    const onAgentApprovalModeChange = vi.fn();

    const page = render(
      <SeedI18nProvider>
        <AgentSettingsPage
          builtinTerminalEnabled={true}
          onBuiltinTerminalChange={() => {}}
          agentApprovalMode="request_approval"
          onAgentApprovalModeChange={onAgentApprovalModeChange}
        />
      </SeedI18nProvider>,
    );

    expect(await page.findByText('业务助手默认权限')).toBeTruthy();
    expect(page.getByText(/写入与系统控制操作前先询问你/)).toBeTruthy();

    await user.click(page.getByRole('tab', { name: '智能自动' }));
    expect(onAgentApprovalModeChange).toHaveBeenCalledWith('auto_write');

    await user.click(page.getByRole('tab', { name: '完全放行' }));
    expect(onAgentApprovalModeChange).toHaveBeenCalledWith('full_access');
  });

  it('submits optional context_window and max_output_tokens when adding a custom model and preserves them on save', async () => {
    const user = userEvent.setup();
    const agentSaveCustomModels = vi.fn(async () => ({ models: [] }));
    vi.stubGlobal('motusSeed', {
      snapshot: async () => ({ locale: 'zh-CN' as SeedLocale, languagePreference: 'zh-CN' as SeedLocale }),
      subscribe: () => () => {},
      agentSettingsSnapshot: async (): Promise<BuiltinAgentSettingsSnapshot> => ({
        ...makeAgentSnapshot(),
        custom_profiles: [
          {
            id: 'existing-qwen',
            provider: 'dashscope',
            model: 'qwen3.8-max',
            base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
            has_api_key: true,
            context_window: 1_000_000,
            max_output_tokens: 131_072,
          },
        ],
      }),
      agentSaveCustomModels,
    });

    const page = render(
      <SeedI18nProvider>
        <AgentSettingsPage builtinTerminalEnabled={true} onBuiltinTerminalChange={() => {}} />
      </SeedI18nProvider>,
    );

    expect(await page.findByText(/1000000 上下文 · 131072 最大输出/)).toBeTruthy();

    await user.click(page.getByRole('button', { name: '添加自定义模型' }));
    await user.type(page.getByPlaceholderText('模型名称（如 gpt-4.1-mini）'), 'qwen4-max');
    await user.type(page.getByPlaceholderText('API Key（仅加密保存于本机）'), 'sk-qwen-test');
    await user.type(page.getByPlaceholderText('上下文窗口 Tokens（可选，如 1000000）'), '1000000');
    await user.type(page.getByPlaceholderText('最大输出 Tokens（可选，如 131072）'), '262144');
    await user.click(page.getByRole('button', { name: '保存' }));

    expect(agentSaveCustomModels).toHaveBeenCalledWith({
      profiles: [
        {
          id: 'existing-qwen',
          provider: 'dashscope',
          model: 'qwen3.8-max',
          base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
          context_window: 1_000_000,
          max_output_tokens: 131_072,
        },
        expect.objectContaining({
          provider: 'openai',
          model: 'qwen4-max',
          api_key: 'sk-qwen-test',
          context_window: 1_000_000,
          max_output_tokens: 262_144,
        }),
      ],
      default_profile_id: 'seed-default',
    });
  });

  it('renders an inline refresh icon button for model catalog load error and force-refreshes on click', async () => {
    const user = userEvent.setup();
    const agentSettingsSnapshot = vi.fn(async (): Promise<BuiltinAgentSettingsSnapshot> => ({
      ...makeAgentSnapshot(),
      default_model_profile_id: '',
      models: [],
      model_catalog: {
        status: 'error',
        error_code: 'network_error',
      },
    }));
    vi.stubGlobal('motusSeed', {
      snapshot: async () => ({ locale: 'zh-CN' as SeedLocale, languagePreference: 'zh-CN' as SeedLocale }),
      subscribe: () => () => {},
      agentSettingsSnapshot,
    });

    const page = render(
      <SeedI18nProvider>
        <AgentSettingsPage builtinTerminalEnabled={true} onBuiltinTerminalChange={() => {}} />
      </SeedI18nProvider>,
    );

    const errorMessage = await page.findByText('暂时无法获取可用模型，请确认内网或 VPN 正常后重试');
    const retryButton = page.getByRole('button', { name: '重试' });
    expect(errorMessage.contains(retryButton)).toBe(true);
    expect(retryButton.textContent).toBe('');

    await user.click(retryButton);
    expect(agentSettingsSnapshot).toHaveBeenLastCalledWith({ forceRefresh: true });
    expect(agentSettingsSnapshot).toHaveBeenCalledTimes(2);
  });
});
