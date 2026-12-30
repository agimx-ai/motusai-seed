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

  it('renders status, versions, and actions in zh-CN and en-US for detected, outdated, up-to-date, and uninstalled tools', async () => {
    const onWorkbenchMcpChange = vi.fn();
    let finishSetup!: () => void;
    const setupGate = new Promise<void>((resolve) => {
      finishSetup = resolve;
    });
    const baseStatus = {
      enabled: true,
      mcpUrl: 'http://127.0.0.1:43127/mcp/workbench',
      codexDetected: true,
      codexConfigured: false,
      skillInstalled: false,
      skillVersion: null,
      bundledSkillVersion: '1.3.0',
      skillUpdateAvailable: false,
      codexConfigPath: '/tmp/.codex/config.toml',
      skillInstallPaths: ['/tmp/.agents/skills/seed-workbench-dev', '/tmp/.codex/skills/seed-workbench-dev'],
      antigravityDetected: true,
      antigravityConfigured: true,
      antigravitySkillInstalled: true,
      antigravitySkillVersion: '1.2.0',
      antigravitySkillUpdateAvailable: true,
      antigravityConfigPath: '/tmp/.gemini/config/mcp_config.json',
      antigravitySkillInstallPaths: ['/tmp/.agents/skills/seed-workbench-dev'],
      workbuddyDetected: false,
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
        codexConfigured: true,
        skillInstalled: true,
        skillVersion: '1.3.0',
        antigravitySkillVersion: '1.3.0',
        antigravitySkillUpdateAvailable: false,
      };
    });
    const setupAntigravityWorkbench = vi.fn(async () => ({
      ...baseStatus,
      codexConfigured: true,
      skillInstalled: true,
      skillVersion: '1.3.0',
      antigravityConfigured: true,
      antigravitySkillInstalled: true,
      antigravitySkillVersion: '1.3.0',
      antigravitySkillUpdateAvailable: false,
    }));
    const setupWorkbuddyWorkbench = vi.fn(async () => ({
      ...baseStatus,
      codexConfigured: true,
      skillInstalled: true,
      skillVersion: '1.3.0',
      antigravityConfigured: true,
      antigravitySkillInstalled: true,
      antigravitySkillVersion: '1.3.0',
      antigravitySkillUpdateAvailable: false,
      workbuddyConfigured: true,
      workbuddySkillInstalled: true,
      workbuddySkillVersion: '1.3.0',
      workbuddySkillUpdateAvailable: false,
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
    expect(page.queryByText('Codex', { selector: 'strong' })).toBeNull();

    const mcpSwitch = page.getByRole('switch', { name: '允许编程工具连接工作台' });
    expect(mcpSwitch.getAttribute('aria-checked')).toBe('false');
    await user.click(mcpSwitch);
    expect(onWorkbenchMcpChange).toHaveBeenCalledOnce();

    page.rerender(
      <SeedI18nProvider>
        <ExternalAgentSettingsPage workbenchMcpEnabled={true} onWorkbenchMcpChange={onWorkbenchMcpChange} />
      </SeedI18nProvider>,
    );

    expect(await page.findByText('已检测到本机安装，待配置')).toBeTruthy();
    expect(page.getByText('有新版本可用（v1.2.0 → v1.3.0）')).toBeTruthy();
    expect(page.getByText('未检测到本机安装')).toBeTruthy();
    expect(page.getByText('Codex', { selector: 'strong' })).toBeTruthy();
    expect(page.getByText('Antigravity', { selector: 'strong' })).toBeTruthy();
    expect(page.getByText('WorkBuddy', { selector: 'strong' })).toBeTruthy();

    const copyControl = page.getByRole('button', { name: '复制配置' });
    expect(copyControl.textContent).toBe('');
    await user.click(copyControl);
    expect(copyText).toHaveBeenCalledWith(expect.stringContaining('"motusai_seed_workbench"'));
    expect(copyText).toHaveBeenCalledOnce();
    expect(page.getByRole('button', { name: '已复制' })).toBe(copyControl);

    // Detected & unconfigured Codex shows primary "立即配置"
    const setupButton = page.getByRole('button', { name: 'Codex · 立即配置' }) as HTMLButtonElement;
    // Outdated Antigravity shows primary "更新配置"
    const updateButton = page.getByRole('button', { name: 'Antigravity · 更新配置' }) as HTMLButtonElement;
    // Uninstalled WorkBuddy shows outline "手动配置"
    const manualButton = page.getByRole('button', { name: 'WorkBuddy · 手动配置' }) as HTMLButtonElement;
    expect(updateButton.textContent).toBe('更新配置');
    expect(manualButton.textContent).toBe('手动配置');

    await user.click(setupButton);
    expect(setupButton.disabled).toBe(true);
    expect(updateButton.disabled).toBe(true);
    expect(setupButton.getAttribute('aria-busy')).toBe('true');
    await user.click(setupButton);
    expect(setupCodexWorkbench).toHaveBeenCalledOnce();

    await act(async () => {
      finishSetup();
    });

    // After setup, Codex and Antigravity both show "已是最新" + subtle reapply icon button
    expect(await page.findAllByText('已配置 · Skill v1.3.0 已是最新')).toHaveLength(2);
    expect(page.getAllByText('已是最新')).toHaveLength(2);
    const reapplyAntigravity = page.getByRole('button', { name: 'Antigravity · 重新写入配置' });
    await user.click(reapplyAntigravity);
    expect(setupAntigravityWorkbench).toHaveBeenCalledOnce();

    await user.click(manualButton);
    expect(setupWorkbuddyWorkbench).toHaveBeenCalledOnce();
    expect(await page.findAllByText('已是最新')).toHaveLength(3);

    page.rerender(
      <SeedI18nProvider>
        <ExternalAgentSettingsPage workbenchMcpEnabled={false} onWorkbenchMcpChange={onWorkbenchMcpChange} />
      </SeedI18nProvider>,
    );
    expect(page.queryByText('Codex', { selector: 'strong' })).toBeNull();
    expect(page.queryByText('已是最新')).toBeNull();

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
    expect(await enPage.findByText('Detected on this device, not configured yet')).toBeTruthy();
    expect(enPage.getByText('Update available (v1.2.0 → v1.3.0)')).toBeTruthy();
    expect(enPage.getByText('Not detected on this device')).toBeTruthy();
    expect(enPage.getByRole('button', { name: 'Codex · Configure' })).toBeTruthy();
    expect(enPage.getByRole('button', { name: 'Antigravity · Update' })).toBeTruthy();
    expect(enPage.getByRole('button', { name: 'WorkBuddy · Configure manually' })).toBeTruthy();
    expect(enPage.getByRole('button', { name: 'Copy JSON' })).toBeTruthy();
  });
});
