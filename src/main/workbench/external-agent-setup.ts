import fs from 'node:fs';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { join, resolve } from 'node:path';
import type { ExternalWorkbenchAgentStatus } from '../../shared/contracts';
import { seedLocalWorkbenchMcpUrl } from '../../shared/local-api';

export const WORKBENCH_SKILL_NAME = 'seed-workbench-dev';
export const WORKBENCH_SKILL_VERSION = '1.0.2';
export const CODEX_MCP_SERVER_KEY = 'motusai_seed_workbench';

/**
 * Resolves the bundled `seed-workbench-dev` skill directory across dev, built electron,
 * and packaged production (`process.resourcesPath/agent-skills`) layouts.
 */
export function resolveBundledWorkbenchSkillDir(overrideDir?: string): string {
  if (overrideDir) return resolve(overrideDir);
  const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
  const candidates = [
    ...(resourcesPath ? [join(resourcesPath, 'agent-skills', WORKBENCH_SKILL_NAME)] : []),
    resolve(process.cwd(), 'resources', 'agent-plugin', 'skills', WORKBENCH_SKILL_NAME),
    resolve(__dirname, '..', '..', '..', 'resources', 'agent-plugin', 'skills', WORKBENCH_SKILL_NAME),
    resolve(__dirname, '..', '..', '..', '..', 'resources', 'agent-plugin', 'skills', WORKBENCH_SKILL_NAME),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(join(candidate, 'SKILL.md'))) {
      return candidate;
    }
  }
  return candidates[candidates.length - 1]!;
}

/**
 * Extracts `version` from YAML frontmatter of a `SKILL.md` file if present.
 */
export function parseSkillVersion(skillMd: string | null | undefined): string | null {
  if (!skillMd) return null;
  const match = skillMd.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match?.[1]) return null;
  const verMatch = match[1].match(/^\s*version:\s*["']?([^\s"']+)["']?/m);
  return verMatch?.[1]?.trim() || null;
}

/**
 * Checks whether `[mcp_servers.motusai_seed_workbench]` is configured with the expected MCP URL.
 */
export function isCodexConfigConfigured(tomlContent: string, mcpUrl = seedLocalWorkbenchMcpUrl): boolean {
  if (!tomlContent.trim()) return false;
  const lines = tomlContent.replace(/\r\n/g, '\n').split('\n');
  const sectionHeader = `[mcp_servers.${CODEX_MCP_SERVER_KEY}]`;
  let inTargetSection = false;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('[')) {
      inTargetSection = trimmed === sectionHeader;
      continue;
    }
    if (!inTargetSection) continue;
    const urlMatch = trimmed.match(/^url\s*=\s*["']([^"']+)["']/);
    if (urlMatch?.[1] === mcpUrl) {
      return true;
    }
  }
  return false;
}

/**
 * Idempotently inserts or updates `[mcp_servers.motusai_seed_workbench]` inside `~/.codex/config.toml`
 * while preserving every existing table, key, and comment outside that section.
 */
export function mergeCodexConfigToml(existingToml: string, mcpUrl = seedLocalWorkbenchMcpUrl): string {
  const normalized = existingToml.replace(/\r\n/g, '\n');
  const sectionHeader = `[mcp_servers.${CODEX_MCP_SERVER_KEY}]`;
  const targetBlockLines = [
    sectionHeader,
    `url = ${JSON.stringify(mcpUrl)}`,
  ];

  const lines = normalized.length ? normalized.split('\n') : [];
  // Strip trailing empty line split artifact before processing
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }

  const startIdx = lines.findIndex((line) => line.trim() === sectionHeader);
  if (startIdx >= 0) {
    let endIdx = lines.length;
    for (let i = startIdx + 1; i < lines.length; i += 1) {
      if (lines[i]!.trim().startsWith('[')) {
        endIdx = i;
        break;
      }
    }
    // Preserve one blank separator if there is a following table section.
    const trailingSpacer = endIdx < lines.length ? [''] : [];
    const nextLines = [
      ...lines.slice(0, startIdx),
      ...targetBlockLines,
      ...trailingSpacer,
      ...lines.slice(endIdx),
    ];
    return `${nextLines.join('\n')}\n`;
  }

  const prefix = lines.length > 0 ? [...lines, ''] : [];
  return `${[...prefix, ...targetBlockLines].join('\n')}\n`;
}

function skillTargetPaths(homeDir: string): string[] {
  return [
    join(homeDir, '.agents', 'skills', WORKBENCH_SKILL_NAME),
    join(homeDir, '.codex', 'skills', WORKBENCH_SKILL_NAME),
  ];
}

export async function getExternalAgentIntegrationStatus(options: {
  enabled: boolean;
  homeDir?: string;
  bundledSkillDir?: string;
  mcpUrl?: string;
}): Promise<ExternalWorkbenchAgentStatus> {
  const homeDir = options.homeDir || os.homedir();
  const mcpUrl = options.mcpUrl || seedLocalWorkbenchMcpUrl;
  const codexConfigPath = join(homeDir, '.codex', 'config.toml');
  const installPaths = skillTargetPaths(homeDir);
  const bundledDir = resolveBundledWorkbenchSkillDir(options.bundledSkillDir);

  const [codexToml, bundledSkillMd, ...installedSkillMds] = await Promise.all([
    readFile(codexConfigPath, 'utf8').catch(() => ''),
    readFile(join(bundledDir, 'SKILL.md'), 'utf8').catch(() => ''),
    ...installPaths.map((dir) => readFile(join(dir, 'SKILL.md'), 'utf8').catch(() => '')),
  ]);

  const bundledSkillVersion = parseSkillVersion(bundledSkillMd) || WORKBENCH_SKILL_VERSION;
  const installedVersions = installedSkillMds.map((md) => parseSkillVersion(md));
  const skillInstalled = installedSkillMds.every((md) => Boolean(md.trim()));
  const skillVersion = skillInstalled ? installedVersions[0] ?? null : null;
  const skillUpdateAvailable =
    skillInstalled && installedVersions.some((ver) => ver !== bundledSkillVersion);

  return {
    enabled: options.enabled,
    mcpUrl,
    codexConfigured: isCodexConfigConfigured(codexToml, mcpUrl),
    skillInstalled,
    skillVersion,
    bundledSkillVersion,
    skillUpdateAvailable,
    codexConfigPath,
    skillInstallPaths: installPaths,
  };
}

/**
 * Configures Codex CLI / App in a single atomic user action:
 * 1) writes `[mcp_servers.motusai_seed_workbench]` into `~/.codex/config.toml`
 * 2) installs/updates `seed-workbench-dev` skill into `~/.agents/skills` and `~/.codex/skills`
 */
export async function setupCodexWorkbenchIntegration(options?: {
  homeDir?: string;
  bundledSkillDir?: string;
  mcpUrl?: string;
}): Promise<ExternalWorkbenchAgentStatus> {
  const homeDir = options?.homeDir || os.homedir();
  const mcpUrl = options?.mcpUrl || seedLocalWorkbenchMcpUrl;
  const codexDir = join(homeDir, '.codex');
  const codexConfigPath = join(codexDir, 'config.toml');
  const bundledDir = resolveBundledWorkbenchSkillDir(options?.bundledSkillDir);

  if (!fs.existsSync(join(bundledDir, 'SKILL.md'))) {
    throw new Error(`未找到内置工作台开发 Skill 源文件：${bundledDir}`);
  }

  await mkdir(codexDir, { recursive: true });
  const existingToml = await readFile(codexConfigPath, 'utf8').catch(() => '');
  const nextToml = mergeCodexConfigToml(existingToml, mcpUrl);
  if (nextToml !== existingToml) {
    await writeFile(codexConfigPath, nextToml, 'utf8');
  }

  const installPaths = skillTargetPaths(homeDir);
  for (const destDir of installPaths) {
    await mkdir(join(destDir, '..'), { recursive: true });
    await rm(destDir, { recursive: true, force: true });
    await cp(bundledDir, destDir, { recursive: true });
  }

  return await getExternalAgentIntegrationStatus({
    enabled: true,
    homeDir,
    bundledSkillDir: bundledDir,
    mcpUrl,
  });
}
