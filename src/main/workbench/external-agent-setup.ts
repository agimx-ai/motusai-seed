import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import { join, resolve } from 'node:path';
import type { ExternalWorkbenchAgentStatus } from '../../shared/contracts';
import { seedLocalWorkbenchMcpUrl } from '../../shared/local-api';

export const WORKBENCH_SKILL_NAME = 'seed-workbench-dev';
export const WORKBENCH_SKILL_VERSION = '1.4.0';
export const CODEX_MCP_SERVER_KEY = 'motusai_seed_workbench';

export type ExternalAgentId = 'codex' | 'antigravity' | 'workbuddy';

export type ExternalAgentDetection = Record<ExternalAgentId, boolean>;

export type ExternalAgentDetectionOptions = {
  homeDir?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** Optional override for OS application install roots (defaults to OS standard locations; pass `[]` in isolated tests). */
  appRoots?: string[];
};

export type ExternalAgentSyncResult = {
  status: ExternalWorkbenchAgentStatus;
  synced: ExternalAgentId[];
  errors: Array<{ agent: ExternalAgentId; message: string }>;
};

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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Checks whether `mcpServers.motusai_seed_workbench` is configured inside Antigravity's
 * global `~/.gemini/config/mcp_config.json` with the expected Streamable HTTP URL.
 */
export function isAntigravityConfigConfigured(jsonContent: string, mcpUrl = seedLocalWorkbenchMcpUrl): boolean {
  if (!jsonContent.trim()) return false;
  try {
    const parsed: unknown = JSON.parse(jsonContent);
    if (!isPlainObject(parsed)) return false;
    const servers = parsed.mcpServers;
    if (!isPlainObject(servers)) return false;
    const entry = servers[CODEX_MCP_SERVER_KEY];
    if (!isPlainObject(entry) || entry.disabled === true) return false;
    return entry.url === mcpUrl || entry.serverUrl === mcpUrl;
  } catch {
    return false;
  }
}

/**
 * Idempotently inserts or updates `mcpServers.motusai_seed_workbench` inside
 * `~/.gemini/config/mcp_config.json` while preserving all unrelated keys and servers.
 */
export function mergeAntigravityMcpConfig(existingJson: string, mcpUrl = seedLocalWorkbenchMcpUrl): string {
  const invalidMsg = 'Antigravity 配置文件 mcp_config.json 不是有效的 JSON 对象，请先检查修复后再重试。';
  let root: Record<string, unknown> = {};
  if (existingJson.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existingJson);
    } catch {
      throw new Error(invalidMsg);
    }
    if (!isPlainObject(parsed)) {
      throw new Error(invalidMsg);
    }
    root = { ...parsed };
  }

  let servers: Record<string, unknown> = {};
  if (root.mcpServers !== undefined) {
    if (!isPlainObject(root.mcpServers)) {
      throw new Error(invalidMsg);
    }
    servers = { ...root.mcpServers };
  }

  const currentEntry = servers[CODEX_MCP_SERVER_KEY];
  const nextEntry: Record<string, unknown> = {};
  if (isPlainObject(currentEntry)) {
    for (const [key, value] of Object.entries(currentEntry)) {
      if (key === 'serverUrl' || key === 'disabled') continue;
      nextEntry[key] = value;
    }
  }
  nextEntry.url = mcpUrl;
  servers[CODEX_MCP_SERVER_KEY] = nextEntry;
  root.mcpServers = servers;

  return `${JSON.stringify(root, null, 2)}\n`;
}

function skillTargetPaths(homeDir: string): string[] {
  return [
    join(homeDir, '.agents', 'skills', WORKBENCH_SKILL_NAME),
    join(homeDir, '.codex', 'skills', WORKBENCH_SKILL_NAME),
  ];
}

function antigravitySkillTargetPaths(homeDir: string): string[] {
  return [join(homeDir, '.agents', 'skills', WORKBENCH_SKILL_NAME)];
}

function workbuddySkillTargetPaths(homeDir: string): string[] {
  return [join(homeDir, '.workbuddy', 'skills', WORKBENCH_SKILL_NAME)];
}

/**
 * Checks whether `mcpServers.motusai_seed_workbench` is configured inside WorkBuddy's
 * global `~/.workbuddy/mcp.json` with the expected Streamable HTTP URL.
 * WorkBuddy serializes Streamable HTTP servers without `type` (only `sse` sets `type: 'sse'`),
 * so we accept omitted `type` as well as explicit `http` / `streamable-http` / `streamableHttp`.
 */
export function isWorkbuddyConfigConfigured(jsonContent: string, mcpUrl = seedLocalWorkbenchMcpUrl): boolean {
  if (!jsonContent.trim()) return false;
  try {
    const parsed: unknown = JSON.parse(jsonContent);
    if (!isPlainObject(parsed)) return false;
    const servers = parsed.mcpServers;
    if (!isPlainObject(servers)) return false;
    const entry = servers[CODEX_MCP_SERVER_KEY];
    if (!isPlainObject(entry) || entry.disabled === true) return false;
    const validType =
      entry.type === undefined ||
      entry.type === 'http' ||
      entry.type === 'streamable-http' ||
      entry.type === 'streamableHttp';
    return validType && entry.url === mcpUrl;
  } catch {
    return false;
  }
}

/**
 * Idempotently inserts or updates `mcpServers.motusai_seed_workbench` inside
 * `~/.workbuddy/mcp.json` using WorkBuddy's strict JSON schema while preserving unrelated keys.
 */
export function mergeWorkbuddyMcpConfig(existingJson: string, mcpUrl = seedLocalWorkbenchMcpUrl): string {
  const invalidMsg = 'WorkBuddy 配置文件 mcp.json 不是有效的 JSON 对象，请先检查修复后再重试。';
  let root: Record<string, unknown> = {};
  if (existingJson.trim()) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(existingJson);
    } catch {
      throw new Error(invalidMsg);
    }
    if (!isPlainObject(parsed)) {
      throw new Error(invalidMsg);
    }
    root = { ...parsed };
  }

  let servers: Record<string, unknown> = {};
  if (root.mcpServers !== undefined) {
    if (!isPlainObject(root.mcpServers)) {
      throw new Error(invalidMsg);
    }
    servers = { ...root.mcpServers };
  }

  const currentEntry = servers[CODEX_MCP_SERVER_KEY];
  const nextEntry: Record<string, unknown> = {};
  if (isPlainObject(currentEntry)) {
    for (const [key, value] of Object.entries(currentEntry)) {
      if (key === 'disabled' || key === 'type') continue;
      nextEntry[key] = value;
    }
  }
  nextEntry.url = mcpUrl;
  servers[CODEX_MCP_SERVER_KEY] = nextEntry;
  root.mcpServers = servers;

  return `${JSON.stringify(root, null, 2)}\n`;
}

async function computeDirectoryDigest(rootDir: string): Promise<string | null> {
  if (!fs.existsSync(rootDir)) return null;
  const hash = createHash('sha256');
  const walk = async (currentDir: string, relPrefix: string): Promise<void> => {
    const entries = await readdir(currentDir, { withFileTypes: true });
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === '.DS_Store') continue;
      const fullPath = join(currentDir, entry.name);
      const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        await walk(fullPath, relPath);
      } else if (entry.isFile()) {
        hash.update(`file:${relPath}\0`);
        hash.update(await readFile(fullPath));
        hash.update('\0');
      }
    }
  };
  try {
    await walk(rootDir, '');
    return hash.digest('hex');
  } catch {
    return null;
  }
}

function hasCommandInPath(
  commands: readonly string[],
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
): boolean {
  const rawPath = env.PATH ?? env.Path ?? '';
  if (!rawPath) return false;
  const delimiter = platform === 'win32' ? ';' : ':';
  const extensions = platform === 'win32' ? ['', '.exe', '.cmd', '.bat'] : [''];
  const dirs = rawPath
    .split(delimiter)
    .map((entry) => entry.trim().replace(/^"(.*)"$/, '$1'))
    .filter(Boolean);
  for (const dir of dirs) {
    for (const cmd of commands) {
      for (const ext of extensions) {
        if (fs.existsSync(join(dir, `${cmd}${ext}`))) {
          return true;
        }
      }
    }
  }
  return false;
}

function anyPathExists(paths: readonly string[]): boolean {
  return paths.some((candidate) => Boolean(candidate) && fs.existsSync(candidate));
}

/**
 * Detects whether Codex, Antigravity, or WorkBuddy are installed on this machine
 * using fast local directory, app-bundle, and PATH checks (never spawns subprocesses).
 */
export function detectInstalledExternalAgents(
  options: ExternalAgentDetectionOptions = {},
): ExternalAgentDetection {
  const homeDir = options.homeDir || os.homedir();
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const defaultAppRoots =
    platform === 'darwin'
      ? ['/Applications', join(homeDir, 'Applications')]
      : platform === 'win32'
        ? [
            ...(env.LOCALAPPDATA ? [join(env.LOCALAPPDATA, 'Programs'), env.LOCALAPPDATA] : []),
            ...(env.ProgramFiles ? [env.ProgramFiles] : []),
            ...(env.APPDATA ? [env.APPDATA] : []),
          ]
        : [];
  const appRoots = options.appRoots ?? defaultAppRoots;

  const appBundlePaths = (appName: string) =>
    platform === 'darwin'
      ? appRoots.map((root) => join(root, `${appName}.app`))
      : platform === 'win32'
        ? appRoots.map((root) => join(root, appName))
        : [];

  const codexDetected =
    anyPathExists([join(homeDir, '.codex'), ...appBundlePaths('Codex')]) ||
    hasCommandInPath(['codex'], platform, env);

  const antigravityDetected =
    anyPathExists([
      join(homeDir, '.gemini', 'antigravity'),
      join(homeDir, '.gemini', 'config', 'mcp_config.json'),
      ...appBundlePaths('Antigravity'),
    ]) || hasCommandInPath(['antigravity', 'agy'], platform, env);

  const workbuddyDetected =
    anyPathExists([join(homeDir, '.workbuddy'), ...appBundlePaths('WorkBuddy')]) ||
    hasCommandInPath(['workbuddy'], platform, env);

  return {
    codex: codexDetected,
    antigravity: antigravityDetected,
    workbuddy: workbuddyDetected,
  };
}

async function installSkillToPaths(bundledDir: string, installPaths: string[]): Promise<void> {
  if (!fs.existsSync(join(bundledDir, 'SKILL.md'))) {
    throw new Error(`未找到内置工作台开发 Skill 源文件：${bundledDir}`);
  }
  for (const destDir of installPaths) {
    await mkdir(join(destDir, '..'), { recursive: true });
    await rm(destDir, { recursive: true, force: true });
    await cp(bundledDir, destDir, { recursive: true });
  }
}

export async function getExternalAgentIntegrationStatus(options: {
  enabled: boolean;
  homeDir?: string;
  bundledSkillDir?: string;
  mcpUrl?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  appRoots?: string[];
}): Promise<ExternalWorkbenchAgentStatus> {
  const homeDir = options.homeDir || os.homedir();
  const mcpUrl = options.mcpUrl || seedLocalWorkbenchMcpUrl;
  const codexConfigPath = join(homeDir, '.codex', 'config.toml');
  const antigravityConfigPath = join(homeDir, '.gemini', 'config', 'mcp_config.json');
  const workbuddyConfigPath = join(homeDir, '.workbuddy', 'mcp.json');
  const installPaths = skillTargetPaths(homeDir);
  const antigravityInstallPaths = antigravitySkillTargetPaths(homeDir);
  const workbuddyInstallPaths = workbuddySkillTargetPaths(homeDir);
  const bundledDir = resolveBundledWorkbenchSkillDir(options.bundledSkillDir);
  const detected = detectInstalledExternalAgents({
    homeDir,
    ...(options.platform ? { platform: options.platform } : {}),
    ...(options.env ? { env: options.env } : {}),
    ...(options.appRoots ? { appRoots: options.appRoots } : {}),
  });

  const [
    codexToml,
    antigravityJson,
    workbuddyJson,
    workbuddySkillMd,
    bundledSkillMd,
    bundledDigest,
    workbuddySkillDigest,
    ...installedSkillMeta
  ] = await Promise.all([
    readFile(codexConfigPath, 'utf8').catch(() => ''),
    readFile(antigravityConfigPath, 'utf8').catch(() => ''),
    readFile(workbuddyConfigPath, 'utf8').catch(() => ''),
    readFile(join(workbuddyInstallPaths[0]!, 'SKILL.md'), 'utf8').catch(() => ''),
    readFile(join(bundledDir, 'SKILL.md'), 'utf8').catch(() => ''),
    computeDirectoryDigest(bundledDir),
    computeDirectoryDigest(workbuddyInstallPaths[0]!),
    ...installPaths.map(async (dir) => ({
      md: await readFile(join(dir, 'SKILL.md'), 'utf8').catch(() => ''),
      digest: await computeDirectoryDigest(dir),
    })),
  ]);

  const bundledSkillVersion = parseSkillVersion(bundledSkillMd) || WORKBENCH_SKILL_VERSION;
  const installedVersions = installedSkillMeta.map((entry) => parseSkillVersion(entry.md));
  const skillInstalled = installedSkillMeta.every((entry) => Boolean(entry.md.trim()));
  const skillVersion = skillInstalled ? installedVersions[0] ?? null : null;
  const skillUpdateAvailable =
    skillInstalled &&
    installedSkillMeta.some(
      (entry, index) =>
        installedVersions[index] !== bundledSkillVersion ||
        (Boolean(bundledDigest) && entry.digest !== bundledDigest),
    );

  const sharedEntry = installedSkillMeta[0];
  const antigravitySkillInstalled = Boolean(sharedEntry?.md.trim());
  const antigravitySkillVersion = antigravitySkillInstalled ? installedVersions[0] ?? null : null;
  const antigravitySkillUpdateAvailable =
    antigravitySkillInstalled &&
    (antigravitySkillVersion !== bundledSkillVersion ||
      (Boolean(bundledDigest) && sharedEntry?.digest !== bundledDigest));

  const workbuddySkillInstalled = Boolean(workbuddySkillMd.trim());
  const workbuddySkillVersion = workbuddySkillInstalled ? parseSkillVersion(workbuddySkillMd) : null;
  const workbuddySkillUpdateAvailable =
    workbuddySkillInstalled &&
    (workbuddySkillVersion !== bundledSkillVersion ||
      (Boolean(bundledDigest) && workbuddySkillDigest !== bundledDigest));

  return {
    enabled: options.enabled,
    mcpUrl,
    codexDetected: detected.codex,
    codexConfigured: isCodexConfigConfigured(codexToml, mcpUrl),
    skillInstalled,
    skillVersion,
    bundledSkillVersion,
    skillUpdateAvailable,
    codexConfigPath,
    skillInstallPaths: installPaths,
    antigravityDetected: detected.antigravity,
    antigravityConfigured: isAntigravityConfigConfigured(antigravityJson, mcpUrl),
    antigravitySkillInstalled,
    antigravitySkillVersion,
    antigravitySkillUpdateAvailable,
    antigravityConfigPath,
    antigravitySkillInstallPaths: antigravityInstallPaths,
    workbuddyDetected: detected.workbuddy,
    workbuddyConfigured: isWorkbuddyConfigConfigured(workbuddyJson, mcpUrl),
    workbuddySkillInstalled,
    workbuddySkillVersion,
    workbuddySkillUpdateAvailable,
    workbuddyConfigPath,
    workbuddySkillInstallPaths: workbuddyInstallPaths,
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

  await installSkillToPaths(bundledDir, skillTargetPaths(homeDir));

  return await getExternalAgentIntegrationStatus({
    enabled: true,
    homeDir,
    bundledSkillDir: bundledDir,
    mcpUrl,
  });
}

/**
 * Configures Google Antigravity in a single atomic user action:
 * 1) writes `mcpServers.motusai_seed_workbench` into `~/.gemini/config/mcp_config.json`
 * 2) installs/updates `seed-workbench-dev` skill into `~/.agents/skills`
 */
export async function setupAntigravityWorkbenchIntegration(options?: {
  homeDir?: string;
  bundledSkillDir?: string;
  mcpUrl?: string;
}): Promise<ExternalWorkbenchAgentStatus> {
  const homeDir = options?.homeDir || os.homedir();
  const mcpUrl = options?.mcpUrl || seedLocalWorkbenchMcpUrl;
  const configDir = join(homeDir, '.gemini', 'config');
  const configPath = join(configDir, 'mcp_config.json');
  const bundledDir = resolveBundledWorkbenchSkillDir(options?.bundledSkillDir);

  if (!fs.existsSync(join(bundledDir, 'SKILL.md'))) {
    throw new Error(`未找到内置工作台开发 Skill 源文件：${bundledDir}`);
  }

  await mkdir(configDir, { recursive: true });
  const existingJson = await readFile(configPath, 'utf8').catch(() => '');
  const nextJson = mergeAntigravityMcpConfig(existingJson, mcpUrl);
  if (nextJson !== existingJson) {
    await writeFile(configPath, nextJson, 'utf8');
  }

  await installSkillToPaths(bundledDir, antigravitySkillTargetPaths(homeDir));

  return await getExternalAgentIntegrationStatus({
    enabled: true,
    homeDir,
    bundledSkillDir: bundledDir,
    mcpUrl,
  });
}

/**
 * Configures Tencent WorkBuddy in a single atomic user action:
 * 1) writes `mcpServers.motusai_seed_workbench` into `~/.workbuddy/mcp.json`
 * 2) installs/updates `seed-workbench-dev` skill into `~/.workbuddy/skills`
 */
export async function setupWorkbuddyWorkbenchIntegration(options?: {
  homeDir?: string;
  bundledSkillDir?: string;
  mcpUrl?: string;
}): Promise<ExternalWorkbenchAgentStatus> {
  const homeDir = options?.homeDir || os.homedir();
  const mcpUrl = options?.mcpUrl || seedLocalWorkbenchMcpUrl;
  const configDir = join(homeDir, '.workbuddy');
  const configPath = join(configDir, 'mcp.json');
  const bundledDir = resolveBundledWorkbenchSkillDir(options?.bundledSkillDir);

  if (!fs.existsSync(join(bundledDir, 'SKILL.md'))) {
    throw new Error(`未找到内置工作台开发 Skill 源文件：${bundledDir}`);
  }

  await mkdir(configDir, { recursive: true });
  const existingJson = await readFile(configPath, 'utf8').catch(() => '');
  const nextJson = mergeWorkbuddyMcpConfig(existingJson, mcpUrl);
  if (nextJson !== existingJson) {
    await writeFile(configPath, nextJson, 'utf8');
  }

  await installSkillToPaths(bundledDir, workbuddySkillTargetPaths(homeDir));

  return await getExternalAgentIntegrationStatus({
    enabled: true,
    homeDir,
    bundledSkillDir: bundledDir,
    mcpUrl,
  });
}

/**
 * Automatically discovers installed external coding tools (Codex, Antigravity, WorkBuddy)
 * and idempotently configures their MCP entry + updates the bundled `seed-workbench-dev` skill
 * when workbench MCP integration is enabled.
 *
 * Uninstalled tools are left untouched (no empty directories created), and a malformed config
 * in one tool is isolated so it never blocks the remaining tools or Seed startup.
 */
export async function syncInstalledExternalWorkbenchAgents(options: {
  enabled: boolean;
  homeDir?: string;
  bundledSkillDir?: string;
  mcpUrl?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  appRoots?: string[];
}): Promise<ExternalAgentSyncResult> {
  const statusOptions = {
    enabled: options.enabled,
    ...(options.homeDir ? { homeDir: options.homeDir } : {}),
    ...(options.bundledSkillDir ? { bundledSkillDir: options.bundledSkillDir } : {}),
    ...(options.mcpUrl ? { mcpUrl: options.mcpUrl } : {}),
    ...(options.platform ? { platform: options.platform } : {}),
    ...(options.env ? { env: options.env } : {}),
    ...(options.appRoots ? { appRoots: options.appRoots } : {}),
  };
  const initialStatus = await getExternalAgentIntegrationStatus(statusOptions);
  if (!options.enabled) {
    return { status: initialStatus, synced: [], errors: [] };
  }

  const setupOptions = {
    ...(options.homeDir ? { homeDir: options.homeDir } : {}),
    ...(options.bundledSkillDir ? { bundledSkillDir: options.bundledSkillDir } : {}),
    ...(options.mcpUrl ? { mcpUrl: options.mcpUrl } : {}),
  };

  const synced: ExternalAgentId[] = [];
  const errors: Array<{ agent: ExternalAgentId; message: string }> = [];

  if (
    initialStatus.codexDetected &&
    (!initialStatus.codexConfigured || !initialStatus.skillInstalled || initialStatus.skillUpdateAvailable)
  ) {
    try {
      await setupCodexWorkbenchIntegration(setupOptions);
      synced.push('codex');
    } catch (error) {
      errors.push({
        agent: 'codex',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (
    initialStatus.antigravityDetected &&
    (!initialStatus.antigravityConfigured ||
      !initialStatus.antigravitySkillInstalled ||
      initialStatus.antigravitySkillUpdateAvailable)
  ) {
    try {
      await setupAntigravityWorkbenchIntegration(setupOptions);
      synced.push('antigravity');
    } catch (error) {
      errors.push({
        agent: 'antigravity',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  if (
    initialStatus.workbuddyDetected &&
    (!initialStatus.workbuddyConfigured ||
      !initialStatus.workbuddySkillInstalled ||
      initialStatus.workbuddySkillUpdateAvailable)
  ) {
    try {
      await setupWorkbuddyWorkbenchIntegration(setupOptions);
      synced.push('workbuddy');
    } catch (error) {
      errors.push({
        agent: 'workbuddy',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  const finalStatus = synced.length > 0 ? await getExternalAgentIntegrationStatus(statusOptions) : initialStatus;
  return { status: finalStatus, synced, errors };
}
