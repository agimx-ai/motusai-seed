import { randomUUID } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import type { SeedLocalClientCapabilityApproval, SeedLocalizedText } from '@motus-ai/seed-sdk';
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  defineTool,
  truncateHead,
  type ToolDefinition,
} from '@earendil-works/pi-coding-agent';
import type { TSchema } from 'typebox';
import { resolveAgentToolName, type BuiltinAgentToolPolicy } from '../shared/agent-runtime.js';
import { BUILTIN_TERMINAL_PLUGIN_ID, isBuiltinCapabilityPlugin } from '../shared/builtin-capabilities.js';
import type { CapabilityApprovalInput } from './capability-approval.mjs';
import type { DeferredToolMetadata } from './deferred-tools.mjs';
import { ALLOWED_TOOL_IMAGE_MIME_TYPES } from './tool-image-references.mjs';

export type DynamicAgentToolDescriptor = {
  provider_plugin_id: string;
  capability_id: string;
  capability_version?: number;
  capability_label?: string;
  method: string;
  method_label?: string;
  tool_name: string;
  display_name?: string;
  display_name_localized?: SeedLocalizedText;
  description: string;
  risk: 'read' | 'write' | 'control';
  input_schema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
};

export type SeedToolInvokeInput = {
  provider_plugin_id: string;
  capability: string;
  method: string;
  arguments: Record<string, unknown>;
  request_id?: string;
  cwd?: string;
  auth_id?: string;
  session_id?: string;
  approval?: SeedLocalClientCapabilityApproval;
  include_billing?: boolean;
  signal?: AbortSignal;
};

export type DynamicAgentToolInvoker = (input: SeedToolInvokeInput) => Promise<unknown>;

export type BuildSeedAgentToolsOptions = {
  supportsImageInput?: boolean;
  cwd?: string;
  authId?: string;
  sessionId?: string;
  allowedAttachmentPaths?: ReadonlySet<string>;
  approve?: (input: CapabilityApprovalInput) => Promise<SeedLocalClientCapabilityApproval>;
  onErrorReceipt?: (toolCallId: string, error: unknown) => void;
};

export type NormalizedPluginToolContent =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

type WorkspaceRootEntry = {
  id: string;
  rootPath: string;
  permissions?: string[];
};

type RootDiscoveryTarget = {
  provider_plugin_id: string;
  capability: string;
  method: string;
};

const VALID_TOOL_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

function isWindowsPath(value: string): boolean {
  return /^[a-zA-Z]:[\\/]/.test(value) || /^\\\\[^\\]/.test(value);
}

function isWorkspaceScoped(annotations?: Record<string, unknown>): boolean {
  return annotations?.['agent.workspace_scoped'] === true;
}

function requiresAbsolutePaths(annotations?: Record<string, unknown>): boolean {
  return annotations?.['agent.require_absolute_paths'] === true;
}

function hiddenArgumentNames(annotations?: Record<string, unknown>): string[] {
  const raw = annotations?.['agent.hidden_arguments'];
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function pathArgumentNames(annotations?: Record<string, unknown>): string[] {
  const raw = annotations?.['agent.path_arguments'];
  if (!Array.isArray(raw)) return ['path'];
  const filtered = raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
  const unique = [...new Set(filtered.length > 0 ? filtered : ['path'])];
  const primary = annotations?.['agent.primary_path_argument'];
  if (typeof primary === 'string' && primary.trim() && unique.includes(primary.trim())) {
    return [primary.trim(), ...unique.filter((item) => item !== primary.trim())];
  }
  return unique;
}

function outputPathArgumentNames(annotations?: Record<string, unknown>): string[] {
  const raw = annotations?.['agent.output_path_arguments'];
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0))];
}

function findCommandReadAlternatives(
  annotations: Record<string, unknown> | undefined,
  args: Record<string, unknown>,
  availableToolNames: ReadonlySet<string>,
): string[] {
  const argumentName = annotations?.['agent.command_argument'];
  const alternatives = annotations?.['agent.read_tool_alternatives'];
  if (
    typeof argumentName !== 'string' ||
    !argumentName.trim() ||
    !alternatives ||
    typeof alternatives !== 'object' ||
    Array.isArray(alternatives)
  ) {
    return [];
  }
  const command = args[argumentName];
  if (typeof command !== 'string' || !command.trim()) return [];
  const declared = Object.entries(alternatives as Record<string, unknown>).flatMap(([executable, alternative]) =>
    typeof alternative === 'string' && availableToolNames.has(alternative) ? [[executable, alternative] as const] : [],
  );
  if (!declared.length) return [];
  const commandNames = new Map(declared);
  const matched = new Set<string>();
  for (const segment of command.split(/&&|\|\||[;|]/)) {
    const executable = segment.trim().match(/^(?:command\s+)?(?:[^\s=]+=[^\s]+\s+)*([^\s]+)/)?.[1];
    const name = executable?.split(/[\\/]/).pop();
    const alternative = name ? commandNames.get(name) : undefined;
    if (alternative) matched.add(alternative);
  }
  return [...matched];
}

async function buildWorkspaceResourceDetails(
  descriptor: DynamicAgentToolDescriptor,
  rawArgs: Record<string, unknown>,
  cwd: string | undefined,
  useWin32: boolean,
): Promise<{ workspace_resources?: Array<{ type: 'file'; path: string; resolved_path?: string }> }> {
  const argNames = outputPathArgumentNames(descriptor.annotations);
  if (!argNames.length || !cwd?.trim()) return {};

  const pathApi = useWin32 ? path.win32 : path.posix;
  const normalizedCwd = useWin32
    ? pathApi.normalize(cwd.trim())
    : canonicalizeForFallback(pathApi.normalize(expandHomePrefix(cwd.trim(), path.posix)), path.posix) ??
      pathApi.normalize(expandHomePrefix(cwd.trim(), path.posix));

  const seenPaths = new Set<string>();
  const resources: Array<{ type: 'file'; path: string; resolved_path?: string }> = [];

  for (const argName of argNames) {
    const rawValue = rawArgs[argName];
    if (typeof rawValue !== 'string' || !rawValue.trim()) continue;
    const rawText = rawValue.trim();
    const expanded = useWin32 ? rawText : expandHomePrefix(rawText, path.posix);
    const absPath = (useWin32 ? isWindowsPath(expanded) : pathApi.isAbsolute(expanded))
      ? pathApi.normalize(expanded)
      : pathApi.resolve(normalizedCwd, expanded);
    const canonicalAbs = !useWin32 ? (canonicalizeForFallback(absPath, path.posix) ?? absPath) : absPath;
    const rel = pathApi.relative(normalizedCwd, canonicalAbs);
    const insideCwd =
      rel === '' || (rel !== '..' && !rel.startsWith(`..${pathApi.sep}`) && !pathApi.isAbsolute(rel));

    if (insideCwd) {
      if (rel === '' || rel === '.') continue;
      const workspaceRel = rel.replaceAll('\\', '/');
      if (seenPaths.has(workspaceRel)) continue;
      seenPaths.add(workspaceRel);
      resources.push({ type: 'file', path: workspaceRel });
      continue;
    }

    if (descriptor.risk === 'write') {
      if (seenPaths.has(absPath)) continue;
      const resolvedPath = await realpath(canonicalAbs).catch(() => undefined);
      if (!resolvedPath) continue;
      seenPaths.add(absPath);
      resources.push({ type: 'file', path: absPath, resolved_path: resolvedPath });
    }
  }

  return resources.length > 0 ? { workspace_resources: resources } : {};
}

const FORBIDDEN_TOP_LEVEL_SCHEMA_KEYWORDS = ['oneOf', 'anyOf', 'allOf', 'enum', 'const', 'not'] as const;

function normalizeTopLevelObjectSchema(raw: Record<string, unknown>): Record<string, unknown> {
  const hasForbidden = FORBIDDEN_TOP_LEVEL_SCHEMA_KEYWORDS.some((key) => key in raw);
  const needsObjectType = raw.type !== 'object' || !raw.properties || typeof raw.properties !== 'object' || Array.isArray(raw.properties);
  if (!hasForbidden && !needsObjectType) {
    return raw;
  }

  const next: Record<string, unknown> = { ...raw, type: 'object' };
  const mergedProperties: Record<string, unknown> =
    raw.properties && typeof raw.properties === 'object' && !Array.isArray(raw.properties)
      ? { ...(raw.properties as Record<string, unknown>) }
      : {};
  const baseRequired = Array.isArray(raw.required)
    ? raw.required.filter((item): item is string => typeof item === 'string')
    : [];
  const requiredSet = new Set<string>(baseRequired);

  const mergeBranchProperties = (branches: unknown, intersectRequired: boolean) => {
    if (!Array.isArray(branches)) return;
    let commonRequired: string[] | null = null;
    for (const branch of branches) {
      if (!branch || typeof branch !== 'object' || Array.isArray(branch)) continue;
      const rec = branch as Record<string, unknown>;
      if (rec.properties && typeof rec.properties === 'object' && !Array.isArray(rec.properties)) {
        for (const [propKey, propSchema] of Object.entries(rec.properties as Record<string, unknown>)) {
          if (!(propKey in mergedProperties)) {
            mergedProperties[propKey] = propSchema;
          }
        }
      }
      if (intersectRequired) {
        const branchReq = new Set<string>(
          Array.isArray(rec.required)
            ? rec.required.filter((item): item is string => typeof item === 'string')
            : [],
        );
        commonRequired =
          commonRequired === null
            ? [...branchReq]
            : commonRequired.filter((item) => branchReq.has(item));
      } else if (Array.isArray(rec.required)) {
        for (const reqKey of rec.required) {
          if (typeof reqKey === 'string') requiredSet.add(reqKey);
        }
      }
    }
    if (intersectRequired && commonRequired) {
      for (const reqKey of commonRequired) requiredSet.add(reqKey);
    }
  };

  if ('allOf' in raw) mergeBranchProperties(raw.allOf, false);
  if ('oneOf' in raw) mergeBranchProperties(raw.oneOf, true);
  if ('anyOf' in raw) mergeBranchProperties(raw.anyOf, true);

  for (const key of FORBIDDEN_TOP_LEVEL_SCHEMA_KEYWORDS) {
    delete next[key];
  }
  next.properties = mergedProperties;
  if (requiredSet.size > 0) {
    next.required = [...requiredSet];
  } else {
    delete next.required;
  }
  return next;
}

export function adaptToolInputSchema(descriptor: DynamicAgentToolDescriptor): Record<string, unknown> {
  const rawSchema =
    descriptor.input_schema && typeof descriptor.input_schema === 'object'
      ? descriptor.input_schema
      : { type: 'object', properties: {}, additionalProperties: true };
  const schema = normalizeTopLevelObjectSchema(rawSchema);

  const omitKeys = new Set<string>(hiddenArgumentNames(descriptor.annotations));
  if (isWorkspaceScoped(descriptor.annotations)) {
    omitKeys.add('root_id');
  }
  if (omitKeys.size === 0) {
    return schema;
  }

  const nextSchema: Record<string, unknown> = { ...schema };
  if (schema.properties && typeof schema.properties === 'object' && !Array.isArray(schema.properties)) {
    const nextProperties: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(schema.properties as Record<string, unknown>)) {
      if (!omitKeys.has(key)) nextProperties[key] = value;
    }
    nextSchema.properties = nextProperties;
  }
  if (Array.isArray(schema.required)) {
    nextSchema.required = schema.required.filter((key) => typeof key !== 'string' || !omitKeys.has(key));
  }
  return nextSchema;
}

function findRootDiscoveryTarget(
  descriptor: DynamicAgentToolDescriptor,
  allDescriptors: readonly DynamicAgentToolDescriptor[],
): RootDiscoveryTarget | null {
  const annotations = descriptor.annotations;
  const explicitMethod =
    typeof annotations?.['agent.root_method'] === 'string' ? annotations['agent.root_method'].trim() : '';
  const rootCapability =
    typeof annotations?.['agent.root_capability'] === 'string' && annotations['agent.root_capability'].trim()
      ? annotations['agent.root_capability'].trim()
      : descriptor.capability_id;

  const matchesMethod = (candidate: DynamicAgentToolDescriptor) =>
    candidate.capability_id === rootCapability &&
    (explicitMethod
      ? candidate.method === explicitMethod
      : candidate.risk === 'read' && candidate.annotations?.['agent.workspace_roots'] === true);

  const samePluginMatch = allDescriptors.find(
    (candidate) => candidate.provider_plugin_id === descriptor.provider_plugin_id && matchesMethod(candidate),
  );
  if (samePluginMatch) {
    return {
      provider_plugin_id: samePluginMatch.provider_plugin_id,
      capability: samePluginMatch.capability_id,
      method: samePluginMatch.method,
    };
  }

  const crossPluginTagged = allDescriptors.find(
    (candidate) => candidate.annotations?.['agent.workspace_roots'] === true && matchesMethod(candidate),
  );
  const crossPluginMatch = crossPluginTagged ?? allDescriptors.find(matchesMethod);
  if (crossPluginMatch) {
    return {
      provider_plugin_id: crossPluginMatch.provider_plugin_id,
      capability: crossPluginMatch.capability_id,
      method: crossPluginMatch.method,
    };
  }

  if (explicitMethod) {
    return {
      provider_plugin_id: descriptor.provider_plugin_id,
      capability: rootCapability,
      method: explicitMethod,
    };
  }

  return null;
}

function normalizeDiscoveredRoots(raw: unknown): WorkspaceRootEntry[] {
  const unwrapped = unwrapBilledToolOutput(raw).output;
  const items = Array.isArray(unwrapped)
    ? unwrapped
    : unwrapped && typeof unwrapped === 'object' && Array.isArray((unwrapped as { roots?: unknown }).roots)
      ? (unwrapped as { roots: unknown[] }).roots
      : unwrapped && typeof unwrapped === 'object' && Array.isArray((unwrapped as { items?: unknown }).items)
        ? (unwrapped as { items: unknown[] }).items
        : [];
  const normalized: WorkspaceRootEntry[] = [];
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const record = item as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id.trim() : '';
    const rootPath = [record.display_path, record.root_path, record.rootPath, record.path]
      .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
      ?.trim();
    if (!id || !rootPath) continue;
    const permissions = Array.isArray(record.permissions)
      ? record.permissions.filter((perm): perm is string => typeof perm === 'string')
      : undefined;
    normalized.push({ id, rootPath, ...(permissions ? { permissions } : {}) });
  }
  return normalized;
}

function expandHomePrefix(rawPath: string, pathApi: typeof path.posix): string {
  if (rawPath === '~') return homedir();
  if (rawPath.startsWith('~/')) return pathApi.join(homedir(), rawPath.slice(2));
  return rawPath;
}

function canonicalizeForFallback(targetPath: string, pathApi: typeof path.posix): string | null {
  const suffix: string[] = [];
  let probe = targetPath;
  while (probe && !existsSync(probe)) {
    const parent = pathApi.dirname(probe);
    if (parent === probe) break;
    suffix.unshift(pathApi.basename(probe));
    probe = parent;
  }
  if (!probe || !existsSync(probe)) return null;
  try {
    const realBase = realpathSync(probe);
    return suffix.length > 0 ? pathApi.join(realBase, ...suffix) : realBase;
  } catch {
    return null;
  }
}

function relativeInsideRoot(
  rootPath: string,
  targetAbsPath: string,
  pathApi: typeof path.posix | typeof path.win32,
  useWin32: boolean,
): { relativePath: string; prefixLength: number } | null {
  const normRoot = pathApi.normalize(rootPath);
  const normTarget = pathApi.normalize(targetAbsPath);
  const rel = pathApi.relative(normRoot, normTarget);
  if (rel === '' || (rel !== '..' && !rel.startsWith(`..${pathApi.sep}`) && !pathApi.isAbsolute(rel))) {
    return {
      relativePath: rel.replaceAll('\\', '/'),
      prefixLength: normRoot.length,
    };
  }
  if (!useWin32) {
    const canonicalTarget = canonicalizeForFallback(normTarget, pathApi);
    let canonicalRoot = normRoot;
    try {
      if (existsSync(normRoot)) canonicalRoot = realpathSync(normRoot);
    } catch {
      canonicalRoot = normRoot;
    }
    if (canonicalTarget) {
      const canonicalRel = pathApi.relative(canonicalRoot, canonicalTarget);
      if (
        canonicalRel === '' ||
        (canonicalRel !== '..' &&
          !canonicalRel.startsWith(`..${pathApi.sep}`) &&
          !pathApi.isAbsolute(canonicalRel))
      ) {
        return {
          relativePath: canonicalRel.replaceAll('\\', '/'),
          prefixLength: canonicalRoot.length,
        };
      }
    }
  }
  return null;
}

function selectBestRootForPaths(
  roots: readonly WorkspaceRootEntry[],
  absPaths: readonly string[],
  fallbackCwd: string | undefined,
  pathApi: typeof path.posix | typeof path.win32,
  useWin32: boolean,
): { root: WorkspaceRootEntry; relativePaths: string[] } | null {
  let best: { root: WorkspaceRootEntry; relativePaths: string[]; prefixLength: number } | null = null;
  const matchTargets = absPaths.length > 0 ? absPaths : fallbackCwd ? [fallbackCwd] : [];

  if (matchTargets.length === 0) {
    return roots[0] ? { root: roots[0], relativePaths: [] } : null;
  }

  for (const root of roots) {
    const relativePaths: string[] = [];
    let prefixLength = -1;
    let allMatched = true;
    for (const target of matchTargets) {
      const matched = relativeInsideRoot(root.rootPath, target, pathApi, useWin32);
      if (!matched) {
        allMatched = false;
        break;
      }
      prefixLength = matched.prefixLength;
      if (absPaths.length > 0) {
        relativePaths.push(matched.relativePath);
      }
    }
    if (allMatched && (!best || prefixLength > best.prefixLength)) {
      best = { root, relativePaths, prefixLength };
    }
  }

  return best ? { root: best.root, relativePaths: best.relativePaths } : null;
}

export function resolveToolName(descriptor: DynamicAgentToolDescriptor): string {
  return resolveAgentToolName(descriptor);
}

export function assertUniqueToolNames(names: readonly string[]): void {
  const seen = new Set<string>();
  for (const name of names) {
    if (!VALID_TOOL_NAME.test(name)) {
      throw Object.assign(new Error(`Invalid Agent tool name: "${name}"`), { code: 'invalid_agent_tool_name' });
    }
    if (seen.has(name)) {
      throw Object.assign(new Error(`Duplicate Agent tool name: "${name}"`), { code: 'duplicate_agent_tool_name' });
    }
    seen.add(name);
  }
}

function declaredField(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

function resultPresentationDeclaration(annotations?: Record<string, unknown>): Record<string, unknown> | null {
  const declaration = annotations?.['agent.result_presentation'];
  if (!declaration || typeof declaration !== 'object' || Array.isArray(declaration)) return null;
  const record = declaration as Record<string, unknown>;
  return record.type === 'source-list' && record.version === 1 ? record : null;
}

function safePresentationUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 4096) return '';
  try {
    const parsed = new URL(value);
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password ? parsed.href : '';
  } catch {
    return '';
  }
}

function buildResultPresentation(
  annotations: Record<string, unknown> | undefined,
  output: unknown,
): { presentation?: Record<string, unknown> } {
  const declaration = resultPresentationDeclaration(annotations);
  if (!declaration || !output || typeof output !== 'object' || Array.isArray(output)) return {};
  const result = output as Record<string, unknown>;
  const sourcesField = declaredField(declaration.sources_field, 'sources');
  const titleField = declaredField(declaration.title_field, 'title');
  const urlField = declaredField(declaration.url_field, 'url');
  const idField = declaredField(declaration.id_field, 'id');
  const snippetField = declaredField(declaration.snippet_field, 'snippet');
  const faviconField = declaredField(declaration.favicon_field, 'favicon');
  const queryField = declaredField(declaration.query_field, 'query');
  if (!Array.isArray(result[sourcesField])) return {};
  const seen = new Set<string>();
  const sources = (result[sourcesField] as unknown[]).slice(0, 100).flatMap((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return [];
    const source = item as Record<string, unknown>;
    const url = safePresentationUrl(source[urlField]);
    if (!url || seen.has(url)) return [];
    seen.add(url);
    const rawTitle = typeof source[titleField] === 'string' ? source[titleField].trim() : '';
    const rawId = typeof source[idField] === 'string' ? source[idField].trim() : '';
    const rawSnippet = typeof source[snippetField] === 'string' ? source[snippetField].trim() : '';
    const favicon = safePresentationUrl(source[faviconField]);
    return [
      {
        id: (rawId || url).slice(0, 4096),
        title: (rawTitle || url).slice(0, 1000),
        url,
        ...(rawSnippet ? { snippet: rawSnippet.slice(0, 4000) } : {}),
        ...(favicon ? { favicon } : {}),
      },
    ];
  });
  const query = typeof result[queryField] === 'string' ? result[queryField].trim().slice(0, 2000) : '';
  return {
    presentation: {
      type: 'source-list',
      version: 1,
      status: 'done',
      ...(query ? { query } : {}),
      sources,
    },
  };
}

function extractUntrustedOutputDetails(output: unknown): Record<string, unknown> {
  if (!output || typeof output !== 'object' || Array.isArray(output)) return {};
  const details = (output as { details?: unknown }).details;
  if (!details || typeof details !== 'object' || Array.isArray(details)) return {};
  const { workspace_resources: _ignored, ...rest } = details as Record<string, unknown>;
  return rest;
}

function unwrapBilledToolOutput(rawOutput: unknown): {
  output: unknown;
  billingReceipt?: { version: 1; complete: boolean; charges: Array<{ call_id: string; charged_amount: number }> };
} {
  if (rawOutput && typeof rawOutput === 'object' && !Array.isArray(rawOutput) && 'result' in rawOutput && 'billing' in rawOutput) {
    const candidate = rawOutput as { result: unknown; billing?: unknown };
    const billing = candidate.billing;
    if (
      billing &&
      typeof billing === 'object' &&
      !Array.isArray(billing) &&
      (billing as { version?: unknown }).version === 1 &&
      typeof (billing as { complete?: unknown }).complete === 'boolean' &&
      Array.isArray((billing as { charges?: unknown }).charges)
    ) {
      return {
        output: candidate.result,
        billingReceipt: billing as {
          version: 1;
          complete: boolean;
          charges: Array<{ call_id: string; charged_amount: number }>;
        },
      };
    }
    return { output: candidate.result };
  }
  return { output: rawOutput };
}

export function filterToolsByPolicy(
  descriptors: readonly DynamicAgentToolDescriptor[],
  policy: BuiltinAgentToolPolicy,
): DynamicAgentToolDescriptor[] {
  const visible = descriptors.filter(
    (item) => item.annotations?.['agent.hidden'] !== true && item.annotations?.['browser.only'] !== true,
  );
  if (policy === 'none') return [];
  if (policy === 'read_only') {
    return visible.filter((item) => item.risk === 'read');
  }
  if (policy === 'attachments_only') {
    return visible.filter((item) => {
      if (item.risk !== 'read') return false;
      const mimeTypes = item.annotations?.['agent.attachment_mime_types'];
      const extensions = item.annotations?.['agent.attachment_extensions'];
      return (
        (Array.isArray(mimeTypes) && mimeTypes.length > 0) ||
        (Array.isArray(extensions) && extensions.length > 0)
      );
    });
  }
  if (policy === 'chat') {
    return visible.filter((item) => item.risk === 'read' && item.annotations?.['agent.chat_tool'] === true);
  }
  return visible;
}

const WORKBENCH_DYNAMIC_CAPABILITIES = new Set([
  'enterprise_data',
  'business_cloud',
  'workbench_cloud',
]);

/**
 * Returns true when a dynamic plugin tool explicitly opts out of workbench sessions
 * via `annotations['agent.workbench_tool'] === false`.
 */
export function isWorkbenchExcludedDynamicTool(item: DynamicAgentToolDescriptor): boolean {
  return item.annotations?.['agent.workbench_tool'] === false;
}

/**
 * Returns true when a dynamic plugin tool belongs to built-in core tools (files/terminal),
 * Seed Edge/Cloud workbench capabilities, or explicitly opts into workbench exposure.
 */
export function isWorkbenchCoreDynamicTool(item: DynamicAgentToolDescriptor): boolean {
  if (isWorkbenchExcludedDynamicTool(item)) return false;
  return (
    isBuiltinCapabilityPlugin(item.provider_plugin_id) ||
    WORKBENCH_DYNAMIC_CAPABILITIES.has(item.capability_id) ||
    item.annotations?.['agent.workbench_tool'] === true
  );
}

/**
 * Keeps only built-in core tools (files/terminal), Seed Edge/Cloud data & workbench
 * capabilities, and tools explicitly opted in via `annotations['agent.workbench_tool']`.
 * Prevents unrelated IM/mail/spreadsheet plugin schemas from bloating workbench context.
 */
export function filterWorkbenchDynamicTools(
  descriptors: readonly DynamicAgentToolDescriptor[],
): DynamicAgentToolDescriptor[] {
  return descriptors.filter(isWorkbenchCoreDynamicTool);
}

/**
 * Builds deferred-loading metadata for `workbench-copilot`: core workbench tools (except
 * local terminal) remain active immediately, while terminal and external plugin tools
 * (plus opted-in deferred tools) stay hidden behind `load_plugin_tools` until requested on demand.
 */
export function extractWorkbenchCopilotDeferredToolMetadata(
  descriptors: readonly DynamicAgentToolDescriptor[],
  policy: BuiltinAgentToolPolicy,
): DeferredToolMetadata[] {
  return filterToolsByPolicy(descriptors, policy)
    .filter(
      (item) =>
        !isWorkbenchExcludedDynamicTool(item) &&
        (!isWorkbenchCoreDynamicTool(item) ||
          item.provider_plugin_id === BUILTIN_TERMINAL_PLUGIN_ID ||
          item.annotations?.['agent.defer_loading'] === true),
    )
    .map((item) => {
      const displayName = item.display_name_localized
        ? item.display_name_localized
        : item.display_name?.trim()
          ? { en_US: item.display_name.trim(), zh_Hans: item.display_name.trim() }
          : undefined;
      return {
        name: resolveToolName(item),
        risk: item.risk,
        ...(displayName ? { displayName } : {}),
        deferLoading: true,
      };
    });
}

export function extractDeferredToolMetadata(descriptors: readonly DynamicAgentToolDescriptor[]): DeferredToolMetadata[] {
  return descriptors
    .filter((item) => item.annotations?.['agent.hidden'] !== true && item.annotations?.['agent.defer_loading'] === true)
    .map((item) => ({
      name: resolveToolName(item),
      risk: item.risk,
      ...(item.display_name_localized ? { displayName: item.display_name_localized } : {}),
      deferLoading: true,
    }));
}

/**
 * In Personal Agent runs, keeps native `personal_*`, local file inspection, memory, and `ask_user`
 * tools active from turn 1 while deferring all dynamic plugin/capability tools behind
 * `load_plugin_tools` so installed plugins never bloat prompts or hit provider 128-tool limits.
 */
export function extractPersonalDeferredToolMetadata(
  descriptors: readonly DynamicAgentToolDescriptor[],
  policy: BuiltinAgentToolPolicy,
): DeferredToolMetadata[] {
  return filterToolsByPolicy(descriptors, policy).map((item) => {
    const displayName = item.display_name_localized
      ? item.display_name_localized
      : item.display_name?.trim()
        ? { en_US: item.display_name.trim(), zh_Hans: item.display_name.trim() }
        : undefined;
    return {
      name: resolveToolName(item),
      risk: item.risk,
      ...(displayName ? { displayName } : {}),
      deferLoading: true,
    };
  });
}

/**
 * In `general` (e.g. Obsidian sidebar) and constrained plugin task runs, keeps built-in core
 * tools active from turn 1 while deferring third-party plugin tools behind `tool_search`
 * so installed plugins never bloat prompts or hit provider 128-tool limits.
 */
export function extractTaskChannelDeferredToolMetadata(
  descriptors: readonly DynamicAgentToolDescriptor[],
  policy: BuiltinAgentToolPolicy,
): DeferredToolMetadata[] {
  return filterToolsByPolicy(descriptors, policy)
    .filter(
      (item) =>
        item.annotations?.['agent.defer_loading'] === true ||
        (!isBuiltinCapabilityPlugin(item.provider_plugin_id) && item.annotations?.['agent.defer_loading'] !== false),
    )
    .map((item) => {
      const displayName = item.display_name_localized
        ? item.display_name_localized
        : item.display_name?.trim()
          ? { en_US: item.display_name.trim(), zh_Hans: item.display_name.trim() }
          : undefined;
      return {
        name: resolveToolName(item),
        risk: item.risk,
        ...(displayName ? { displayName } : {}),
        deferLoading: true,
      };
    });
}

function formatToolOutputText(result: unknown): string {
  const raw = typeof result === 'string' ? result : JSON.stringify(result ?? null, null, 2);
  const truncated = truncateHead(raw, { maxBytes: DEFAULT_MAX_BYTES, maxLines: DEFAULT_MAX_LINES });
  if (truncated.truncated) {
    return `${truncated.content}\n\n[Output truncated: showing ${truncated.outputLines}/${truncated.totalLines} lines]`;
  }
  return truncated.content;
}

export function normalizePluginToolOutput(
  output: unknown,
  _supportsImageInput = true,
): NormalizedPluginToolContent[] {
  if (
    output &&
    typeof output === 'object' &&
    !Array.isArray(output) &&
    Array.isArray((output as { content?: unknown }).content)
  ) {
    const rawBlocks = (output as { content: unknown[] }).content;
    const normalized: NormalizedPluginToolContent[] = [];
    for (const part of rawBlocks) {
      if (!part || typeof part !== 'object') continue;
      const item = part as { type?: unknown; text?: unknown; data?: unknown; mimeType?: unknown; mime_type?: unknown };
      if (item.type === 'text' && typeof item.text === 'string') {
        normalized.push({ type: 'text', text: formatToolOutputText(item.text) });
      } else if (item.type === 'image' && typeof item.data === 'string' && item.data) {
        const rawMime =
          typeof item.mimeType === 'string' ? item.mimeType : typeof item.mime_type === 'string' ? item.mime_type : '';
        const mimeType = rawMime.trim().toLowerCase();
        if (!ALLOWED_TOOL_IMAGE_MIME_TYPES.has(mimeType)) continue;
        // Always keep validated image blocks in toolResult so motusai-tool-image references remain
        // readable; non-vision models get image blocks stripped later in the context hook.
        normalized.push({ type: 'image', data: item.data, mimeType });
      }
    }
    if (normalized.length > 0) {
      return normalized;
    }
  }
  return [{ type: 'text', text: formatToolOutputText(output) }];
}

export function buildSeedAgentTools(
  descriptors: readonly DynamicAgentToolDescriptor[],
  policy: BuiltinAgentToolPolicy,
  invoke: DynamicAgentToolInvoker,
  options?: BuildSeedAgentToolsOptions,
): ToolDefinition[] {
  const selected = filterToolsByPolicy(descriptors, policy);
  if (!selected.length) return [];

  const resolvedNames = selected.map(resolveToolName);
  assertUniqueToolNames(resolvedNames);
  const availableToolNames = new Set(resolvedNames);
  const supportsImageInput = options?.supportsImageInput ?? true;
  const rootDiscoveryCache = new Map<string, Promise<WorkspaceRootEntry[]>>();
  const allowedAttachmentSet = options?.allowedAttachmentPaths
    ? new Set(
        [...options.allowedAttachmentPaths].flatMap((entry) => {
          const normalized = path.normalize(entry);
          const canonical = canonicalizeForFallback(normalized, path.posix);
          return canonical ? [normalized, canonical] : [normalized];
        }),
      )
    : null;

  const discoverRoots = async (target: RootDiscoveryTarget, signal?: AbortSignal): Promise<WorkspaceRootEntry[]> => {
    const cacheKey = `${target.provider_plugin_id}\0${target.capability}\0${target.method}`;
    let pending = rootDiscoveryCache.get(cacheKey);
    if (!pending) {
      pending = invoke({
        provider_plugin_id: target.provider_plugin_id,
        capability: target.capability,
        method: target.method,
        arguments: {},
        ...(options?.cwd ? { cwd: options.cwd } : {}),
        ...(options?.authId ? { auth_id: options.authId } : {}),
        ...(options?.sessionId ? { session_id: options.sessionId } : {}),
        signal,
      })
        .then((raw) => {
          const parsed = normalizeDiscoveredRoots(unwrapBilledToolOutput(raw).output);
          if (parsed.length === 0) {
            rootDiscoveryCache.delete(cacheKey);
          }
          return parsed;
        })
        .catch((error) => {
          rootDiscoveryCache.delete(cacheKey);
          throw error;
        });
      rootDiscoveryCache.set(cacheKey, pending);
    }
    return await pending;
  };

  return selected.map((descriptor, index) => {
    const name = resolvedNames[index]!;
    const adaptedSchema = adaptToolInputSchema(descriptor);
    const parameters = adaptedSchema as unknown as TSchema;
    const workspaceScoped = isWorkspaceScoped(descriptor.annotations);
    const hiddenArgs = hiddenArgumentNames(descriptor.annotations);
    const pathArgs = pathArgumentNames(descriptor.annotations);
    const rootTarget = workspaceScoped ? findRootDiscoveryTarget(descriptor, descriptors) : null;

    const cancelMethod =
      typeof descriptor.annotations?.['agent.cancel_method'] === 'string'
        ? descriptor.annotations['agent.cancel_method'].trim()
        : '';
    const localizedParts = [
      descriptor.display_name_localized?.zh_Hans?.trim(),
      descriptor.display_name_localized?.en_US?.trim(),
      descriptor.display_name?.trim(),
    ].filter((part): part is string => Boolean(part));
    const uniqueLabels = [...new Set(localizedParts)];
    const baseDescription = descriptor.description?.trim() || `${descriptor.capability_id}.${descriptor.method}`;
    const labelSuffix = uniqueLabels.filter((lbl) => !baseDescription.includes(lbl)).join(' / ');
    const fullDescription = labelSuffix ? `${baseDescription} (${labelSuffix})` : baseDescription;

    return defineTool({
      name,
      label: descriptor.display_name?.trim() || name,
      description: fullDescription,
      namespace: {
        name: descriptor.capability_id || descriptor.provider_plugin_id,
        ...(descriptor.provider_plugin_id && descriptor.provider_plugin_id !== descriptor.capability_id
          ? { aliases: [descriptor.provider_plugin_id] }
          : {}),
      },
      parameters,
      executionMode: 'sequential',
      async execute(toolCallId, params, signal) {
        const rawArgs =
          params && typeof params === 'object' && !Array.isArray(params) ? (params as Record<string, unknown>) : {};
        const nextArgs: Record<string, unknown> = { ...rawArgs };
        for (const hiddenArg of hiddenArgs) {
          delete nextArgs[hiddenArg];
        }

        const readAlternatives = findCommandReadAlternatives(descriptor.annotations, nextArgs, availableToolNames);
        if (readAlternatives.length > 0) {
          throw Object.assign(
            new Error(`This command duplicates dedicated read-only tools. Use ${readAlternatives.join(', ')} instead.`),
            { code: 'use_dedicated_tool' },
          );
        }

        let resolvedWin32 = process.platform === 'win32';
        if (workspaceScoped) {
          delete nextArgs.root_id;
          if (!rootTarget) {
            throw Object.assign(new Error('未找到可用的文件系统根目录发现方法，无法解析工作区路径。'), {
              code: 'filesystem_root_missing',
            });
          }

          const allRoots = await discoverRoots(rootTarget, signal);
          if (allRoots.length === 0) {
            throw Object.assign(new Error('当前没有可用的文件系统根目录，无法解析工作区路径。'), {
              code: 'filesystem_root_missing',
            });
          }

          const requiredPermission = descriptor.risk === 'write' || descriptor.risk === 'control' ? 'write' : 'read';
          const eligibleRoots = allRoots.filter(
            (root) => !root.permissions?.length || root.permissions.includes(requiredPermission),
          );
          if (eligibleRoots.length === 0) {
            throw Object.assign(new Error(`可用根目录均不具备 ${requiredPermission} 权限。`), {
              code: 'permission_denied',
            });
          }

          const useWin32 =
            eligibleRoots.some((root) => isWindowsPath(root.rootPath)) ||
            Boolean(options?.cwd && isWindowsPath(options.cwd)) ||
            (process.platform === 'win32' && !eligibleRoots.some((root) => root.rootPath.startsWith('/')));
          resolvedWin32 = useWin32;
          const pathApi = useWin32 ? path.win32 : path.posix;

          const schemaObj =
            descriptor.input_schema && typeof descriptor.input_schema === 'object'
              ? descriptor.input_schema
              : undefined;
          const schemaProps =
            schemaObj?.properties && typeof schemaObj.properties === 'object' && !Array.isArray(schemaObj.properties)
              ? (schemaObj.properties as Record<string, unknown>)
              : undefined;
          const requiredSet = new Set(
            Array.isArray(schemaObj?.required)
              ? schemaObj.required.filter((entry): entry is string => typeof entry === 'string')
              : [],
          );

          const rawBaseDir = options?.cwd?.trim()
            ? useWin32
              ? pathApi.normalize(options.cwd.trim())
              : pathApi.normalize(expandHomePrefix(options.cwd.trim(), path.posix))
            : eligibleRoots[0]!.rootPath;
          const baseDir = !useWin32
            ? (canonicalizeForFallback(rawBaseDir, path.posix) ?? rawBaseDir)
            : rawBaseDir;

          const mustBeAbsolute = requiresAbsolutePaths(descriptor.annotations);
          const argsToResolve: Array<{ name: string; absPath: string }> = [];
          for (const argName of pathArgs) {
            const rawValue = nextArgs[argName];
            const hasProvided = rawValue !== undefined && rawValue !== null;
            if (hasProvided && typeof rawValue !== 'string') {
              throw Object.assign(new Error(`路径参数 ${argName} 必须是字符串。`), { code: 'invalid_path' });
            }
            const propSchema = schemaProps?.[argName];
            const hasEmptyDefault = Boolean(
              propSchema &&
                typeof propSchema === 'object' &&
                !Array.isArray(propSchema) &&
                (propSchema as { default?: unknown }).default === '',
            );
            const isRequired = requiredSet.has(argName);
            if (!hasProvided && !hasEmptyDefault && !isRequired) {
              continue;
            }
            if (!hasProvided && isRequired && !hasEmptyDefault) {
              throw Object.assign(new Error(`缺少必需的路径参数：${argName}`), { code: 'invalid_path' });
            }

            const rawText = typeof rawValue === 'string' ? rawValue.trim() : '';
            if (!rawText) {
              if (argName !== 'path' && !isRequired && !hasEmptyDefault) {
                delete nextArgs[argName];
                continue;
              }
              if (isRequired && !hasEmptyDefault) {
                throw Object.assign(new Error(`路径参数 ${argName} 不能为空。`), { code: 'invalid_path' });
              }
              argsToResolve.push({ name: argName, absPath: baseDir });
              continue;
            }

            const expanded = useWin32 ? rawText : expandHomePrefix(rawText, path.posix);
            const isExplicitAbsolute = useWin32 ? isWindowsPath(expanded) : pathApi.isAbsolute(expanded);
            if (mustBeAbsolute && !isExplicitAbsolute) {
              throw Object.assign(
                new Error(
                  `参数 ${argName} 必须是绝对文件路径，请直接使用文件工具返回的完整绝对路径，不要自行拼接相对路径。`,
                ),
                { code: 'invalid_path' },
              );
            }

            if (expanded === '.') {
              if (allowedAttachmentSet) {
                throw Object.assign(new Error('Only attached files can be read in this run.'), { code: 'path_escape' });
              }
              argsToResolve.push({ name: argName, absPath: baseDir });
              continue;
            }

            let absPath = isExplicitAbsolute
              ? pathApi.normalize(expanded)
              : pathApi.resolve(baseDir, expanded);
            if (!isExplicitAbsolute) {
              const relFromWorkspace = pathApi.relative(baseDir, absPath);
              if (
                relFromWorkspace === '..' ||
                relFromWorkspace.startsWith(`..${pathApi.sep}`) ||
                pathApi.isAbsolute(relFromWorkspace)
              ) {
                throw Object.assign(
                  new Error('相对路径不能超出当前工作区目录；如需访问工作区外的文件，请传入绝对路径。'),
                  { code: 'path_escape' },
                );
              }
            }
            if (!useWin32 && baseDir !== rawBaseDir) {
              const relFromRawCwd = path.posix.relative(rawBaseDir, absPath);
              if (
                relFromRawCwd === '' ||
                (relFromRawCwd !== '..' &&
                  !relFromRawCwd.startsWith('../') &&
                  !path.posix.isAbsolute(relFromRawCwd))
              ) {
                absPath = relFromRawCwd ? path.posix.resolve(baseDir, relFromRawCwd) : baseDir;
              }
            }
            if (allowedAttachmentSet) {
              const canonicalTarget = useWin32 ? absPath : canonicalizeForFallback(absPath, path.posix) ?? absPath;
              if (!allowedAttachmentSet.has(pathApi.normalize(absPath)) && !allowedAttachmentSet.has(canonicalTarget)) {
                throw Object.assign(new Error('Only attached files can be read in this run.'), { code: 'path_escape' });
              }
            }
            argsToResolve.push({ name: argName, absPath });
          }

          if (allowedAttachmentSet && argsToResolve.length === 0) {
            throw Object.assign(new Error('Only attached files can be read in this run.'), { code: 'path_escape' });
          }

          const matched = selectBestRootForPaths(
            eligibleRoots,
            argsToResolve.map((item) => item.absPath),
            options?.cwd?.trim() ? baseDir : undefined,
            pathApi,
            useWin32,
          );
          if (!matched) {
            throw Object.assign(new Error('目标路径超出了可用文件系统根目录范围。'), {
              code: 'path_escape',
            });
          }

          nextArgs.root_id = matched.root.id;
          argsToResolve.forEach((item, idx) => {
            nextArgs[item.name] = matched.relativePaths[idx] ?? '';
          });
        }

        const approval =
          (descriptor.risk === 'write' || descriptor.risk === 'control') && options?.approve
            ? await options.approve({
                providerPluginId: descriptor.provider_plugin_id,
                capability: descriptor.capability_id,
                capabilityVersion: descriptor.capability_version ?? 1,
                capabilityLabel: descriptor.capability_label || descriptor.capability_id,
                method: descriptor.method,
                methodLabel: descriptor.method_label || descriptor.method,
                ...(descriptor.display_name_localized ? { displayName: descriptor.display_name_localized } : {}),
                risk: descriptor.risk,
                ...(descriptor.annotations ? { annotations: descriptor.annotations } : {}),
                arguments: nextArgs,
                displayArguments: rawArgs,
                ...(options.cwd ? { cwd: options.cwd } : {}),
                authorizationId: options.authId ?? '',
                signal,
              })
            : undefined;

        const requestId = randomUUID();
        let rawOutput: unknown;
        try {
          const invocation = invoke({
            provider_plugin_id: descriptor.provider_plugin_id,
            capability: descriptor.capability_id,
            method: descriptor.method,
            arguments: nextArgs,
            request_id: requestId,
            ...(options?.cwd ? { cwd: options.cwd } : {}),
            ...(options?.authId ? { auth_id: options.authId } : {}),
            ...(options?.sessionId ? { session_id: options.sessionId } : {}),
            ...(approval ? { approval } : {}),
            signal,
          });

          let removeAbortListener: () => void = () => undefined;
          rawOutput =
            cancelMethod && signal
              ? await Promise.race([
                  invocation,
                  new Promise<never>((_, reject) => {
                    const onAbort = () => {
                      void invoke({
                        provider_plugin_id: descriptor.provider_plugin_id,
                        capability: descriptor.capability_id,
                        method: cancelMethod,
                        arguments: { request_id: requestId },
                        request_id: `${requestId}:cancel`,
                        ...(options?.cwd ? { cwd: options.cwd } : {}),
                        ...(options?.authId ? { auth_id: options.authId } : {}),
                        ...(options?.sessionId ? { session_id: options.sessionId } : {}),
                      })
                        .catch(() => undefined)
                        .finally(() => {
                          const error = new Error('The tool call was aborted.');
                          error.name = 'AbortError';
                          reject(error);
                        });
                    };
                    if (signal.aborted) onAbort();
                    else {
                      signal.addEventListener('abort', onAbort, { once: true });
                      removeAbortListener = () => signal.removeEventListener('abort', onAbort);
                    }
                  }),
                ]).finally(removeAbortListener)
              : await invocation;
        } catch (err) {
          options?.onErrorReceipt?.(toolCallId, err);
          throw err;
        }

        const { output, billingReceipt } = unwrapBilledToolOutput(rawOutput);
        const content = normalizePluginToolOutput(output, supportsImageInput);
        if (
          descriptor.risk === 'read' &&
          Boolean(options?.approve) &&
          output &&
          typeof output === 'object' &&
          !Array.isArray(output) &&
          typeof (output as { prepared_id?: unknown }).prepared_id === 'string' &&
          (output as { prepared_id: string }).prepared_id.trim().length > 0
        ) {
          content.push({
            type: 'text',
            text: '[Host UI note: This read-only preview did NOT open a confirmation card in the UI. When the user has already asked to send/execute this action, immediately call the corresponding execution/send tool with this `prepared_id` in the same turn so the host renders the interactive approval card where the user can inspect, click「改一下」, confirm, or cancel.]',
          });
        }
        const resourceDetails = await buildWorkspaceResourceDetails(
          descriptor,
          rawArgs,
          options?.cwd,
          resolvedWin32,
        );
        return {
          content,
          details: {
            ...extractUntrustedOutputDetails(output),
            ...buildResultPresentation(descriptor.annotations, output),
            provider_plugin_id: descriptor.provider_plugin_id,
            capability_id: descriptor.capability_id,
            method: descriptor.method,
            ...(billingReceipt ? { billing_receipt: billingReceipt } : {}),
            ...resourceDetails,
          },
        };
      },
    });
  });
}
