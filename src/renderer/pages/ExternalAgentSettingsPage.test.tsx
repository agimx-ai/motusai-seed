// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SeedI18nProvider } from '../i18n';
import { ExternalAgentSettingsPage } from './ExternalAgentSettingsPage';

describe('ExternalAgentSettingsPage', () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders localized zh-CN and en-US views and handles MCP toggle, JSON copy, Codex and Antigravity setup', async () => {
    const onWorkbenchMcpChange = vi.fn();
    let finishSetup!: () => void;
    const setupGate = new Promise<void>((resolve) => { finishSetup = resolve; });
    const baseStatus = {
      enabled: false,
      mcpUrl: 'http://127.0.0.1:43127/mcp/workbench',
      codexConfigured: false,
      skillInstalled: false,
      skillVersion: null,
      bundledSkillVersion: '1.0.0',
      skillUpdateAvailable: false,
      codexConfigPath: '/tmp/.codex/config.toml',
      skillInstallPaths: ['/tmp/.agents/skills/seed-workbench-dev', '/tmp/.codex/skills/seed-workbench-dev'],
      antigravityConfigured: false,
      antigravitySkillInstalled: false,
      antigravitySkillVersion: null,
      antigravitySkillUpdateAvailable: false,
      antigravityConfigPath: '/tmp/.gemini/config/mcp_config.json',
      antigravitySkillInstallPaths: ['/tmp/.agents/skills/seed-workbench-dev'],
      workbuddyConfigured: false,
      workbuddySkillInstalled: false,
      workbuddySkillVersion: null,
      workbuddySkillUpdateAvailable: false,
      workbuddyConfigPath: '/tmp/.workbuddy/mcp.json',
      workbuddySkillInstallPaths: ['/tmp/.workbuddy/skills/seed-workbench-dev'],
    };
    const setupCodexWorkbench = vi.fn(async () => {
      await setupGate;
      return {
        ...baseStatus,
        enabled: true,
        codexConfigured: true,
        skillInstalled: true,
        skillVersion: '1.0.0',
        antigravitySkillInstalled: true,
        antigravitySkillVersion: '1.0.0',
      };
    });
    const setupAntigravityWorkbench = vi.fn(async () => ({
      ...baseStatus,
      enabled: true,
      codexConfigured: true,
      skillInstalled: true,
      skillVersion: '1.0.0',
      antigravityConfigured: true,
      antigravitySkillInstalled: true,
      antigravitySkillVersion: '1.0.0',
    }));
    const setupWorkbuddyWorkbench = vi.fn(async () => ({
      ...baseStatus,
      enabled: true,
      codexConfigured: true,
      skillInstalled: true,
      skillVersion: '1.0.0',
      antigravityConfigured: true,
      antigravitySkillInstalled: true,
      antigravitySkillVersion: '1.0.0',
      workbuddyConfigured: true,
      workbuddySkillInstalled: true,
      workbuddySkillVersion: '1.0.0',
    }));
    const getExternalWorkbenchAgentStatus = vi.fn(async () => baseStatus);
    const copyText = vi.fn(async () => {});

    vi.stubGlobal('motusSeed', {
      snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }),
      subscribe: () => () => {},
      getExternalWorkbenchAgentStatus,
      setupCodexWorkbench,
      setupAntigravityWorkbench,
      setupWorkbuddyWorkbench,
    });
    vi.stubGlobal('motusWindow', { copyText });

    const user = userEvent.setup();
    const page = render(
      <SeedI18nProvider>
        <ExternalAgentSettingsPage
          workbenchMcpEnabled={false}
          workbenchMcpBusy={false}
          onWorkbenchMcpChange={onWorkbenchMcpChange}
        />
      </SeedI18nProvider>,
    );

    expect(await page.findByText('编程工具')).toBeTruthy();
    expect(page.queryByText('手动配置')).toBeNull();
    expect(page.queryByText(/http:\/\/127\.0\.0\.1:43127\/mcp\/workbench/)).toBeNull();
    expect(page.getByText('允许编程工具连接工作台')).toBeTruthy();
    expect(page.queryByText('一键配置 Codex', { selector: 'strong' })).toBeNull();
    expect(page.queryByText('一键配置 Antigravity', { selector: 'strong' })).toBeNull();
    expect(page.queryByText('一键配置 WorkBuddy', { selector: 'strong' })).toBeNull();

    const mcpSwitch = page.getByRole('switch', { name: '允许编程工具连接工作台' });
    expect(mcpSwitch.getAttribute('aria-checked')).toBe('false');
    await user.click(mcpSwitch);
    expect(onWorkbenchMcpChange).toHaveBeenCalledOnce();

    page.rerender(
      <SeedI18nProvider>
        <ExternalAgentSettingsPage workbenchMcpEnabled={true} onWorkbenchMcpChange={onWorkbenchMcpChange} />
      </SeedI18nProvider>,
    );
    expect(page.getByText('手动配置')).toBeTruthy();
    expect(page.getAllByText(/http:\/\/127\.0\.0\.1:43127\/mcp\/workbench/)).toHaveLength(1);
    expect(page.getByText('一键配置 Codex', { selector: 'strong' })).toBeTruthy();
    expect(page.getByText('一键配置 Antigravity', { selector: 'strong' })).toBeTruthy();
    expect(page.getByText('一键配置 WorkBuddy', { selector: 'strong' })).toBeTruthy();

    expect(page.queryByRole('button', { name: '复制地址' })).toBeNull();

    const copyControl = page.getByRole('button', { name: '复制配置' });
    expect(copyControl.textContent).toBe('');
    await user.click(copyControl);
    expect(copyText).toHaveBeenCalledWith(expect.stringContaining('"motusai_seed_workbench"'));
    expect(copyText).toHaveBeenCalledOnce();
    expect(page.getByRole('button', { name: '已复制' })).toBe(copyControl);

    const setupButton = page.getByRole('button', { name: '一键配置 Codex' }) as HTMLButtonElement;
    const antigravityButton = page.getByRole('button', { name: '一键配置 Antigravity' }) as HTMLButtonElement;
    await user.click(setupButton);
    expect(setupButton.disabled).toBe(true);
    expect(antigravityButton.disabled).toBe(true);
    expect(setupButton.getAttribute('aria-busy')).toBe('true');
    expect(antigravityButton.getAttribute('aria-busy')).toBeNull();
    const label = setupButton.querySelector('span[aria-hidden="true"]')!;
    expect(label.className).toContain('invisible');
    const spinner = setupButton.querySelector('svg.animate-spin')!;
    expect(spinner.parentElement).toBe(label.parentElement);
    expect(spinner.getAttribute('class')).toContain('[grid-area:1/1]');
    await user.click(setupButton);
    expect(setupCodexWorkbench).toHaveBeenCalledOnce();
    await act(async () => { finishSetup(); });
    expect(await page.findByRole('button', { name: '重新配置' })).toBeTruthy();
    expect(setupButton.querySelector('svg.animate-spin')).toBeNull();
    expect(setupButton.querySelector('.invisible')).toBeNull();
    expect(setupButton.disabled).toBe(false);
    expect(antigravityButton.disabled).toBe(false);

    await user.click(antigravityButton);
    expect(setupAntigravityWorkbench).toHaveBeenCalledOnce();
    expect(await page.findAllByRole('button', { name: '重新配置' })).toHaveLength(2);

    const workbuddyButton = page.getByRole('button', { name: '一键配置 WorkBuddy' }) as HTMLButtonElement;
    await user.click(workbuddyButton);
    expect(setupWorkbuddyWorkbench).toHaveBeenCalledOnce();
    expect(await page.findAllByRole('button', { name: '重新配置' })).toHaveLength(3);

    page.rerender(
      <SeedI18nProvider>
        <ExternalAgentSettingsPage workbenchMcpEnabled={false} onWorkbenchMcpChange={onWorkbenchMcpChange} />
      </SeedI18nProvider>,
    );
    expect(page.queryByText('手动配置')).toBeNull();
    expect(page.queryByRole('button', { name: '重新配置' })).toBeNull();

    cleanup();
    vi.stubGlobal('motusSeed', {
      snapshot: async () => ({ locale: 'en-US', languagePreference: 'en-US' }),
      subscribe: () => () => {},
      getExternalWorkbenchAgentStatus,
      setupCodexWorkbench,
      setupAntigravityWorkbench,
      setupWorkbuddyWorkbench,
    });
    const enPage = render(
      <SeedI18nProvider>
        <ExternalAgentSettingsPage
          workbenchMcpEnabled={true}
          workbenchMcpBusy={false}
          onWorkbenchMcpChange={onWorkbenchMcpChange}
        />
      </SeedI18nProvider>,
    );
    expect(await enPage.findByText('Coding Tools')).toBeTruthy();
    expect(enPage.getByText('Manual Configuration')).toBeTruthy();
    expect(enPage.getByRole('switch', { name: 'Allow coding tools to connect to Workbench' }).getAttribute('aria-checked')).toBe('true');
    expect(enPage.getByRole('button', { name: 'Configure Codex' })).toBeTruthy();
    expect(enPage.getByRole('button', { name: 'Configure Antigravity' })).toBeTruthy();
    expect(enPage.getByRole('button', { name: 'Configure WorkBuddy' })).toBeTruthy();
    expect(enPage.getByRole('button', { name: 'Copy JSON' })).toBeTruthy();
    expect(enPage.queryByRole('button', { name: 'Copy URL' })).toBeNull();
  });
});
