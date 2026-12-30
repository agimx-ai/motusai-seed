import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CODEX_MCP_SERVER_KEY,
  WORKBENCH_SKILL_NAME,
  WORKBENCH_SKILL_VERSION,
  detectInstalledExternalAgents,
  getExternalAgentIntegrationStatus,
  isAntigravityConfigConfigured,
  isCodexConfigConfigured,
  isWorkbuddyConfigConfigured,
  mergeAntigravityMcpConfig,
  mergeCodexConfigToml,
  mergeWorkbuddyMcpConfig,
  parseSkillVersion,
  setupAntigravityWorkbenchIntegration,
  setupCodexWorkbenchIntegration,
  setupWorkbuddyWorkbenchIntegration,
  syncInstalledExternalWorkbenchAgents,
} from './external-agent-setup';

const REPO_SKILL_DIR = path.resolve(
  __dirname,
  '..',
  '..',
  '..',
  'resources',
  'agent-plugin',
  'skills',
  WORKBENCH_SKILL_NAME,
);

describe('external-agent-setup', () => {
  const tmpDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tmpDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  async function makeHomeDir() {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'seed-codex-setup-'));
    tmpDirs.push(dir);
    return dir;
  }

  it('merges Codex MCP server TOML idempotently while preserving other tables and comments', () => {
    const initial = mergeCodexConfigToml('');
    expect(initial).toBe(
      `[mcp_servers.${CODEX_MCP_SERVER_KEY}]\nurl = "http://127.0.0.1:43127/mcp/workbench"\n`,
    );
    expect(isCodexConfigConfigured(initial)).toBe(true);

    const withOtherConfig = [
      '# User Codex config',
      'model = "gpt-5.4"',
      '',
      '[mcp_servers.other_tool]',
      'url = "http://127.0.0.1:9000/mcp"',
      '',
      `[mcp_servers.${CODEX_MCP_SERVER_KEY}]`,
      'url = "http://127.0.0.1:1234/old"',
      '',
      '[projects."/tmp/demo"]',
      'trust_level = "trusted"',
      '',
    ].join('\n');

    const updated = mergeCodexConfigToml(withOtherConfig);
    expect(isCodexConfigConfigured(updated)).toBe(true);
    expect(updated).toContain('# User Codex config');
    expect(updated).toContain('[mcp_servers.other_tool]\nurl = "http://127.0.0.1:9000/mcp"');
    expect(updated).toContain('[projects."/tmp/demo"]\ntrust_level = "trusted"');
    expect(updated).not.toContain('http://127.0.0.1:1234/old');
    expect(mergeCodexConfigToml(updated)).toBe(updated);
  });

  it('parses the Chinese bundled SKILL.md frontmatter version accurately', async () => {
    const skillMd = await fs.readFile(path.join(REPO_SKILL_DIR, 'SKILL.md'), 'utf8');
    expect(parseSkillVersion(skillMd)).toBe(WORKBENCH_SKILL_VERSION);
    expect(skillMd).toContain('MotusAI Seed 工作台开发工作流');
  });

  it('installs config.toml and Chinese skill package into both ~/.agents/skills and ~/.codex/skills atomically', async () => {
    const homeDir = await makeHomeDir();

    const before = await getExternalAgentIntegrationStatus({
      enabled: false,
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
    });
    expect(before.enabled).toBe(false);
    expect(before.codexConfigured).toBe(false);
    expect(before.skillInstalled).toBe(false);

    const after = await setupCodexWorkbenchIntegration({
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
    });
    expect(after.enabled).toBe(true);
    expect(after.codexConfigured).toBe(true);
    expect(after.skillInstalled).toBe(true);
    expect(after.skillVersion).toBe(WORKBENCH_SKILL_VERSION);
    expect(after.skillUpdateAvailable).toBe(false);

    const writtenToml = await fs.readFile(path.join(homeDir, '.codex', 'config.toml'), 'utf8');
    expect(isCodexConfigConfigured(writtenToml)).toBe(true);

    for (const base of ['.agents', '.codex']) {
      const skillFile = path.join(homeDir, base, 'skills', WORKBENCH_SKILL_NAME, 'SKILL.md');
      const refFile = path.join(homeDir, base, 'skills', WORKBENCH_SKILL_NAME, 'references', 'edge-backend.md');
      const skillContent = await fs.readFile(skillFile, 'utf8');
      const refContent = await fs.readFile(refFile, 'utf8');
      expect(skillContent).toContain('标准四步工作流');
      expect(refContent).toContain('defineEdgeExtension');
    }

    // Detects outdated installed skill versions accurately
    const staleSkillPath = path.join(homeDir, '.codex', 'skills', WORKBENCH_SKILL_NAME, 'SKILL.md');
    await fs.writeFile(
      staleSkillPath,
      '---\nname: seed-workbench-dev\nversion: "0.9.0"\ndescription: old\n---\n',
      'utf8',
    );
    const staleStatus = await getExternalAgentIntegrationStatus({
      enabled: true,
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
    });
    expect(staleStatus.skillInstalled).toBe(true);
    expect(staleStatus.skillUpdateAvailable).toBe(true);
  });

  it('merges Antigravity mcp_config.json idempotently, handles legacy keys, and rejects invalid JSON', () => {
    const emptyMerged = mergeAntigravityMcpConfig('');
    expect(JSON.parse(emptyMerged)).toEqual({
      mcpServers: {
        [CODEX_MCP_SERVER_KEY]: {
          url: 'http://127.0.0.1:43127/mcp/workbench',
        },
      },
    });
    expect(isAntigravityConfigConfigured(emptyMerged)).toBe(true);

    const legacyJson = JSON.stringify({
      mcpServers: {
        [CODEX_MCP_SERVER_KEY]: {
          serverUrl: 'http://127.0.0.1:43127/mcp/workbench',
        },
      },
    });
    expect(isAntigravityConfigConfigured(legacyJson)).toBe(true);

    const disabledJson = JSON.stringify({
      mcpServers: {
        [CODEX_MCP_SERVER_KEY]: {
          url: 'http://127.0.0.1:43127/mcp/workbench',
          disabled: true,
        },
      },
    });
    expect(isAntigravityConfigConfigured(disabledJson)).toBe(false);

    const existing = JSON.stringify(
      {
        customTopLevel: true,
        mcpServers: {
          other: { command: 'node', args: ['server.js'] },
          [CODEX_MCP_SERVER_KEY]: {
            serverUrl: 'http://127.0.0.1:9999/old',
            disabled: true,
            timeout: 30,
          },
        },
      },
      null,
      2,
    );
    const updated = mergeAntigravityMcpConfig(existing);
    expect(JSON.parse(updated)).toEqual({
      customTopLevel: true,
      mcpServers: {
        other: { command: 'node', args: ['server.js'] },
        [CODEX_MCP_SERVER_KEY]: {
          timeout: 30,
          url: 'http://127.0.0.1:43127/mcp/workbench',
        },
      },
    });
    expect(mergeAntigravityMcpConfig(updated)).toBe(updated);

    expect(() => mergeAntigravityMcpConfig('{not-json')).toThrow(/mcp_config\.json/);
    expect(() => mergeAntigravityMcpConfig('[]')).toThrow(/mcp_config\.json/);
    expect(() => mergeAntigravityMcpConfig('{"mcpServers": []}')).toThrow(/mcp_config\.json/);
  });

  it('installs Antigravity config and shared ~/.agents/skills package without touching ~/.codex', async () => {
    const homeDir = await makeHomeDir();

    const before = await getExternalAgentIntegrationStatus({
      enabled: false,
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
    });
    expect(before.antigravityConfigured).toBe(false);
    expect(before.antigravitySkillInstalled).toBe(false);

    const after = await setupAntigravityWorkbenchIntegration({
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
    });
    expect(after.enabled).toBe(true);
    expect(after.antigravityConfigured).toBe(true);
    expect(after.antigravitySkillInstalled).toBe(true);
    expect(after.antigravitySkillVersion).toBe(WORKBENCH_SKILL_VERSION);
    expect(after.antigravitySkillUpdateAvailable).toBe(false);
    expect(after.codexConfigured).toBe(false);

    const configPath = path.join(homeDir, '.gemini', 'config', 'mcp_config.json');
    const writtenJson = await fs.readFile(configPath, 'utf8');
    expect(isAntigravityConfigConfigured(writtenJson)).toBe(true);

    const skillContent = await fs.readFile(
      path.join(homeDir, '.agents', 'skills', WORKBENCH_SKILL_NAME, 'SKILL.md'),
      'utf8',
    );
    expect(skillContent).toContain('标准四步工作流');

    await expect(fs.access(path.join(homeDir, '.codex'))).rejects.toThrow();

    const staleSkillPath = path.join(homeDir, '.agents', 'skills', WORKBENCH_SKILL_NAME, 'SKILL.md');
    await fs.writeFile(
      staleSkillPath,
      '---\nname: seed-workbench-dev\nversion: "0.9.0"\ndescription: old\n---\n',
      'utf8',
    );
    const staleStatus = await getExternalAgentIntegrationStatus({
      enabled: true,
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
    });
    expect(staleStatus.antigravitySkillInstalled).toBe(true);
    expect(staleStatus.antigravitySkillUpdateAvailable).toBe(true);
  });

  it('merges WorkBuddy mcp.json idempotently, accepts omitted/http type, rejects sse/disabled/invalid JSON', () => {
    const emptyMerged = mergeWorkbuddyMcpConfig('');
    expect(JSON.parse(emptyMerged)).toEqual({
      mcpServers: {
        [CODEX_MCP_SERVER_KEY]: {
          url: 'http://127.0.0.1:43127/mcp/workbench',
        },
      },
    });
    expect(isWorkbuddyConfigConfigured(emptyMerged)).toBe(true);

    const explicitHttp = JSON.stringify({
      mcpServers: {
        [CODEX_MCP_SERVER_KEY]: {
          type: 'http',
          url: 'http://127.0.0.1:43127/mcp/workbench',
        },
      },
    });
    expect(isWorkbuddyConfigConfigured(explicitHttp)).toBe(true);

    const sseEntry = JSON.stringify({
      mcpServers: {
        [CODEX_MCP_SERVER_KEY]: {
          type: 'sse',
          url: 'http://127.0.0.1:43127/mcp/workbench',
        },
      },
    });
    expect(isWorkbuddyConfigConfigured(sseEntry)).toBe(false);

    const disabledEntry = JSON.stringify({
      mcpServers: {
        [CODEX_MCP_SERVER_KEY]: {
          url: 'http://127.0.0.1:43127/mcp/workbench',
          disabled: true,
        },
      },
    });
    expect(isWorkbuddyConfigConfigured(disabledEntry)).toBe(false);

    const existing = JSON.stringify(
      {
        customTopLevel: 1,
        mcpServers: {
          other: { command: 'node', args: ['index.js'] },
          [CODEX_MCP_SERVER_KEY]: {
            type: 'sse',
            disabled: true,
            url: 'http://127.0.0.1:9999/old',
            timeout: 60,
          },
        },
      },
      null,
      2,
    );
    const updated = mergeWorkbuddyMcpConfig(existing);
    expect(JSON.parse(updated)).toEqual({
      customTopLevel: 1,
      mcpServers: {
        other: { command: 'node', args: ['index.js'] },
        [CODEX_MCP_SERVER_KEY]: {
          timeout: 60,
          url: 'http://127.0.0.1:43127/mcp/workbench',
        },
      },
    });
    expect(mergeWorkbuddyMcpConfig(updated)).toBe(updated);

    expect(() => mergeWorkbuddyMcpConfig('{bad-json')).toThrow(/mcp\.json/);
    expect(() => mergeWorkbuddyMcpConfig('[]')).toThrow(/mcp\.json/);
    expect(() => mergeWorkbuddyMcpConfig('{"mcpServers": "bad"}')).toThrow(/mcp\.json/);
  });

  it('installs WorkBuddy config and ~/.workbuddy/skills package without touching .codex, .gemini, or .agents', async () => {
    const homeDir = await makeHomeDir();

    const before = await getExternalAgentIntegrationStatus({
      enabled: false,
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
    });
    expect(before.workbuddyConfigured).toBe(false);
    expect(before.workbuddySkillInstalled).toBe(false);

    const after = await setupWorkbuddyWorkbenchIntegration({
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
    });
    expect(after.enabled).toBe(true);
    expect(after.workbuddyConfigured).toBe(true);
    expect(after.workbuddySkillInstalled).toBe(true);
    expect(after.workbuddySkillVersion).toBe(WORKBENCH_SKILL_VERSION);
    expect(after.workbuddySkillUpdateAvailable).toBe(false);
    expect(after.codexConfigured).toBe(false);
    expect(after.antigravityConfigured).toBe(false);

    const configPath = path.join(homeDir, '.workbuddy', 'mcp.json');
    const writtenJson = await fs.readFile(configPath, 'utf8');
    expect(isWorkbuddyConfigConfigured(writtenJson)).toBe(true);

    const skillContent = await fs.readFile(
      path.join(homeDir, '.workbuddy', 'skills', WORKBENCH_SKILL_NAME, 'SKILL.md'),
      'utf8',
    );
    expect(skillContent).toContain('标准四步工作流');

    await expect(fs.access(path.join(homeDir, '.codex'))).rejects.toThrow();
    await expect(fs.access(path.join(homeDir, '.gemini'))).rejects.toThrow();
    await expect(fs.access(path.join(homeDir, '.agents'))).rejects.toThrow();

    const staleSkillPath = path.join(homeDir, '.workbuddy', 'skills', WORKBENCH_SKILL_NAME, 'SKILL.md');
    await fs.writeFile(
      staleSkillPath,
      '---\nname: seed-workbench-dev\nversion: "0.9.0"\ndescription: old\n---\n',
      'utf8',
    );
    const staleStatus = await getExternalAgentIntegrationStatus({
      enabled: true,
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
    });
    expect(staleStatus.workbuddySkillInstalled).toBe(true);
    expect(staleStatus.workbuddySkillUpdateAvailable).toBe(true);
  });

  it('detects installed tools across macOS and Windows without false positives on bare ~/.gemini', async () => {
    const homeDir = await makeHomeDir();
    const appDir = await makeHomeDir();
    const binDir = await makeHomeDir();

    // Empty environment detects nothing
    expect(
      detectInstalledExternalAgents({
        homeDir,
        platform: 'darwin',
        env: { PATH: binDir },
        appRoots: [appDir],
      }),
    ).toEqual({ codex: false, antigravity: false, workbuddy: false });

    // Bare ~/.gemini (e.g. Gemini CLI only) must NOT trigger Antigravity detection
    await fs.mkdir(path.join(homeDir, '.gemini'), { recursive: true });
    expect(
      detectInstalledExternalAgents({
        homeDir,
        platform: 'darwin',
        env: { PATH: binDir },
        appRoots: [appDir],
      }).antigravity,
    ).toBe(false);

    // macOS .app bundle + PATH CLI detection
    await fs.mkdir(path.join(appDir, 'Antigravity.app'), { recursive: true });
    await fs.writeFile(path.join(binDir, 'codex'), '#!/bin/sh\n', 'utf8');
    expect(
      detectInstalledExternalAgents({
        homeDir,
        platform: 'darwin',
        env: { PATH: binDir },
        appRoots: [appDir],
      }),
    ).toEqual({ codex: true, antigravity: true, workbuddy: false });

    // Windows install folder + .cmd CLI detection
    const winHome = await makeHomeDir();
    const winLocalAppData = await makeHomeDir();
    const winBin = await makeHomeDir();
    await fs.mkdir(path.join(winLocalAppData, 'Programs', 'WorkBuddy'), { recursive: true });
    await fs.writeFile(path.join(winBin, 'agy.cmd'), '@echo off\n', 'utf8');
    expect(
      detectInstalledExternalAgents({
        homeDir: winHome,
        platform: 'win32',
        env: { PATH: winBin, LOCALAPPDATA: winLocalAppData },
      }),
    ).toEqual({ codex: false, antigravity: true, workbuddy: true });
  });

  it('auto-syncs only installed tools when enabled, auto-updates changed skill contents, skips disabled mode, and isolates broken JSON', async () => {
    const homeDir = await makeHomeDir();
    const appDir = await makeHomeDir();
    const emptyBin = await makeHomeDir();
    const detectionEnv = { PATH: emptyBin };

    // Simulate Codex (~/.codex) and Antigravity (Antigravity.app) installed; WorkBuddy NOT installed
    await fs.mkdir(path.join(homeDir, '.codex'), { recursive: true });
    await fs.mkdir(path.join(appDir, 'Antigravity.app'), { recursive: true });

    // When disabled, touches nothing
    const disabledRes = await syncInstalledExternalWorkbenchAgents({
      enabled: false,
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
      platform: 'darwin',
      env: detectionEnv,
      appRoots: [appDir],
    });
    expect(disabledRes.synced).toEqual([]);
    expect(disabledRes.errors).toEqual([]);
    expect(disabledRes.status.codexConfigured).toBe(false);
    expect(disabledRes.status.antigravityConfigured).toBe(false);

    // When enabled, configures Codex & Antigravity and leaves WorkBuddy directory untouched
    const firstSync = await syncInstalledExternalWorkbenchAgents({
      enabled: true,
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
      platform: 'darwin',
      env: detectionEnv,
      appRoots: [appDir],
    });
    expect(firstSync.synced).toEqual(['codex', 'antigravity']);
    expect(firstSync.errors).toEqual([]);
    expect(firstSync.status.codexConfigured).toBe(true);
    expect(firstSync.status.skillInstalled).toBe(true);
    expect(firstSync.status.skillUpdateAvailable).toBe(false);
    expect(firstSync.status.antigravityConfigured).toBe(true);
    expect(firstSync.status.antigravitySkillInstalled).toBe(true);
    expect(firstSync.status.antigravitySkillUpdateAvailable).toBe(false);
    expect(firstSync.status.workbuddyConfigured).toBe(false);
    await expect(fs.access(path.join(homeDir, '.workbuddy'))).rejects.toThrow();

    // Second run is a pure no-op when everything is already up to date
    const secondSync = await syncInstalledExternalWorkbenchAgents({
      enabled: true,
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
      platform: 'darwin',
      env: detectionEnv,
      appRoots: [appDir],
    });
    expect(secondSync.synced).toEqual([]);
    expect(secondSync.errors).toEqual([]);

    // Content change inside references/ (even without version bump) triggers automatic skill update
    const refPath = path.join(homeDir, '.agents', 'skills', WORKBENCH_SKILL_NAME, 'references', 'sdk-api.md');
    await fs.writeFile(refPath, '# stale reference content\n', 'utf8');
    const updatedSync = await syncInstalledExternalWorkbenchAgents({
      enabled: true,
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
      platform: 'darwin',
      env: detectionEnv,
      appRoots: [appDir],
    });
    expect(updatedSync.synced).toContain('codex');
    expect(updatedSync.status.skillUpdateAvailable).toBe(false);
    expect(updatedSync.status.antigravitySkillUpdateAvailable).toBe(false);
    expect(await fs.readFile(refPath, 'utf8')).toContain('useItems');

    // Malformed WorkBuddy mcp.json is isolated and does not block Codex/Antigravity
    await fs.mkdir(path.join(homeDir, '.workbuddy'), { recursive: true });
    await fs.writeFile(path.join(homeDir, '.workbuddy', 'mcp.json'), '{invalid-json', 'utf8');
    await fs.rm(path.join(homeDir, '.codex', 'config.toml'));
    const partialRes = await syncInstalledExternalWorkbenchAgents({
      enabled: true,
      homeDir,
      bundledSkillDir: REPO_SKILL_DIR,
      platform: 'darwin',
      env: detectionEnv,
      appRoots: [appDir],
    });
    expect(partialRes.synced).toEqual(['codex']);
    expect(partialRes.errors).toHaveLength(1);
    expect(partialRes.errors[0]?.agent).toBe('workbuddy');
    expect(partialRes.status.codexConfigured).toBe(true);
  });
});
