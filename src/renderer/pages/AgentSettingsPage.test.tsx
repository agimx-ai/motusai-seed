// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuiltinAgentSettingsSnapshot } from '../../shared/agent-runtime';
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
  });
});
