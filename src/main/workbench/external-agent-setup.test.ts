import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  CODEX_MCP_SERVER_KEY,
  WORKBENCH_SKILL_NAME,
  WORKBENCH_SKILL_VERSION,
  getExternalAgentIntegrationStatus,
  isCodexConfigConfigured,
  mergeCodexConfigToml,
  parseSkillVersion,
  setupCodexWorkbenchIntegration,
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
});
