import type {
  AuditCategory,
  AuditEntry,
  AuditRiskFilter,
  AuditStatusFilter,
  SeedAgentToolMeta,
  SeedCatalogPlugin,
  SeedInstalledPlugin,
} from '../../../shared/contracts';
import { activityCategory, activityRisk } from '../../../shared/activity';
import {
  BUILTIN_CAPABILITY_NAMES,
  BUILTIN_FILES_PLUGIN_ID,
  BUILTIN_TERMINAL_PLUGIN_ID,
  LEGACY_FILES_PLUGIN_ID,
  LEGACY_TERMINAL_PLUGIN_ID,
} from '../../../shared/builtin-capabilities';
import { resolveSeedLocalizedText, type SeedLocalizedText } from '../../../shared/plugin-manifest';

export { activityCategory, activityRisk };

export type ActivityPluginIconSources = {
  light: string;
  dark?: string;
};

export type ActivityIcon =
  | { kind: 'plugin-image'; light: string; dark?: string }
  | { kind: 'tool'; name: string }
  | { kind: 'category'; category: Exclude<AuditCategory, 'all'> };

export type ActivityMethodMetadata = {
  displayName?: SeedLocalizedText;
  description?: SeedLocalizedText;
  pluginName?: SeedLocalizedText;
  pluginId?: string;
  toolIcon?: string;
};

export type ActivityPluginLookup = {
  byPluginAndOperation: Map<string, ActivityMethodMetadata>;
  byOperation: Map<string, ActivityMethodMetadata>;
  byMethodName: Map<string, SeedLocalizedText>;
  pluginNameById: Map<string, SeedLocalizedText>;
  pluginIconById: Map<string, ActivityPluginIconSources>;
  toolIconByMethod: Map<string, string>;
  pluginIdByMethod: Map<string, string>;
};

export type ActivityDisplay = {
  title: string;
  pluginName: string;
  callerName: string;
  description?: string;
};

export type CollapsedActivityItem =
  | { kind: 'single'; entry: AuditEntry }
  | { kind: 'collapsed'; id: string; primary: AuditEntry; entries: AuditEntry[] };

const GENERIC_HOST_SUMMARIES = new Set([
  'Capability invocation completed.',
  'Capability invocation started.',
  'Capability invocation failed.',
]);

function isEnglishLocale(locale: string): boolean {
  return locale.toLowerCase().startsWith('en');
}

function localizedDetail(
  entry: AuditEntry,
  locale: string,
  key: 'plugin_name' | 'caller_name' | 'method_description' | 'method_display_name',
): string {
  const language = isEnglishLocale(locale) ? 'en_us' : 'zh_hans';
  const raw = entry.diagnosticDetails?.[`${key}_${language}`];
  return typeof raw === 'string' ? raw.trim() : '';
}

function isRawIdentifier(value: string): boolean {
  const trimmed = value.trim();
  return /^(?:[a-z][a-z0-9_-]*(?:\.[a-z][a-z0-9_-]*)+|[a-z][a-z0-9]*(?:_[a-z0-9]+)+)$/i.test(trimmed);
}

function isMachineGeneratedSummary(summary: string, entry: AuditEntry): boolean {
  if (!summary) return true;
  if (GENERIC_HOST_SUMMARIES.has(summary)) return true;
  if (entry.operation && summary === entry.operation.trim()) return true;
  if (entry.pluginId && summary === `${entry.pluginId} · ${entry.operation}`) return true;
  if (/^[a-z0-9_.-]+(?:\s*·\s*[a-z0-9_.-]+)+$/i.test(summary)) return true;
  return isRawIdentifier(summary);
}

function trimSentencePunctuation(text: string): string {
  return text.trim().replace(/[。.]+$/, '');
}

function extractOperationTail(operation: string): string {
  const trimmed = operation.trim();
  if (!trimmed) return '';
  const separator = trimmed.lastIndexOf('.');
  return separator > 0 && separator < trimmed.length - 1 ? trimmed.slice(separator + 1) : trimmed;
}

function humanizeOperationFallback(operation: string): string {
  return extractOperationTail(operation).replace(/_/g, ' ');
}

function normalizePluginIconSources(lightUrl?: string, darkUrl?: string): ActivityPluginIconSources | undefined {
  const light = lightUrl?.trim() || '';
  const dark = darkUrl?.trim() || '';
  if (!light && !dark) return undefined;
  if (light && dark) return { light, dark };
  return { light: light || dark };
}

function readAnnotationString(annotations: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = annotations?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * Indexes built-in capability names, agent tool display names, and installed plugin manifests
 * so both new and historical audit records resolve to localized display names and real icons without hardcoding.
 */
export function buildActivityPluginLookup(
  plugins: readonly SeedInstalledPlugin[] = [],
  agentToolDisplayNames?: Readonly<Record<string, SeedLocalizedText>>,
  options?: {
    agentToolMeta?: Readonly<Record<string, SeedAgentToolMeta>>;
    catalogPlugins?: readonly SeedCatalogPlugin[];
  },
): ActivityPluginLookup {
  const byPluginAndOperation = new Map<string, ActivityMethodMetadata>();
  const byOperation = new Map<string, ActivityMethodMetadata>();
  const byMethodName = new Map<string, SeedLocalizedText>();
  const pluginNameById = new Map<string, SeedLocalizedText>(Object.entries(BUILTIN_CAPABILITY_NAMES));
  const pluginIconById = new Map<string, ActivityPluginIconSources>();
  const toolIconByMethod = new Map<string, string>();
  const pluginIdByMethod = new Map<string, string>();

  if (agentToolDisplayNames) {
    for (const [toolName, label] of Object.entries(agentToolDisplayNames)) {
      if (label && (label.zh_Hans?.trim() || label.en_US?.trim())) {
        byMethodName.set(toolName, label);
      }
    }
  }

  for (const plugin of plugins) {
    if (plugin.name) {
      pluginNameById.set(plugin.id, plugin.name);
    }
    const iconSources = normalizePluginIconSources(plugin.iconDataUrl, plugin.iconDarkDataUrl);
    if (iconSources) {
      pluginIconById.set(plugin.id, iconSources);
    }
    for (const capability of plugin.capabilities ?? []) {
      const providerId = capability.provider_plugin_id || plugin.id;
      for (const method of capability.methods ?? []) {
        const toolIcon = readAnnotationString(method.annotations, 'agent.tool_icon');
        const meta: ActivityMethodMetadata = {
          ...(method.display_name ? { displayName: method.display_name } : {}),
          ...(method.description ? { description: method.description } : {}),
          ...(plugin.name ? { pluginName: plugin.name } : {}),
          pluginId: providerId,
          ...(toolIcon ? { toolIcon } : {}),
        };
        const operation = `${capability.id}.${method.name}`;
        byPluginAndOperation.set(`${providerId}\0${operation}`, meta);
        if (providerId !== plugin.id) {
          byPluginAndOperation.set(`${plugin.id}\0${operation}`, meta);
        }
        if (!byOperation.has(operation)) {
          byOperation.set(operation, meta);
        }
        if (method.display_name && !byMethodName.has(method.name)) {
          byMethodName.set(method.name, method.display_name);
        }
        if (toolIcon && !toolIconByMethod.has(method.name)) {
          toolIconByMethod.set(method.name, toolIcon);
        }
        if (!pluginIdByMethod.has(method.name)) {
          pluginIdByMethod.set(method.name, providerId);
        }
      }
    }
  }

  for (const catalogPlugin of options?.catalogPlugins ?? []) {
    if (catalogPlugin.name && !pluginNameById.has(catalogPlugin.id)) {
      pluginNameById.set(catalogPlugin.id, catalogPlugin.name);
    }
    if (!pluginIconById.has(catalogPlugin.id)) {
      const iconSources = normalizePluginIconSources(catalogPlugin.iconUrl, catalogPlugin.iconDarkUrl);
      if (iconSources) {
        pluginIconById.set(catalogPlugin.id, iconSources);
      }
    }
  }

  if (options?.agentToolMeta) {
    for (const [toolName, meta] of Object.entries(options.agentToolMeta)) {
      const toolIcon = meta.icon?.trim();
      if (toolIcon && !toolIconByMethod.has(toolName)) {
        toolIconByMethod.set(toolName, toolIcon);
      }
      const pluginId = meta.pluginId?.trim();
      if (pluginId && !pluginIdByMethod.has(toolName)) {
        pluginIdByMethod.set(toolName, pluginId);
      }
    }
  }

  return {
    byPluginAndOperation,
    byOperation,
    byMethodName,
    pluginNameById,
    pluginIconById,
    toolIconByMethod,
    pluginIdByMethod,
  };
}

function findMethodMetadata(entry: AuditEntry, lookup?: ActivityPluginLookup): ActivityMethodMetadata | undefined {
  if (!lookup) return undefined;
  const candidateOps = [entry.operation];
  if (entry.capability && entry.method) {
    const combined = `${entry.capability}.${entry.method}`;
    if (combined !== entry.operation) candidateOps.push(combined);
  }
  const capabilityMethod = entry.metadata?.capability_method;
  if (entry.capability && typeof capabilityMethod === 'string' && capabilityMethod) {
    const combined = `${entry.capability}.${capabilityMethod}`;
    if (!candidateOps.includes(combined)) candidateOps.push(combined);
  }

  for (const op of candidateOps) {
    if (entry.pluginId) {
      const exact = lookup.byPluginAndOperation.get(`${entry.pluginId}\0${op}`);
      if (exact) return exact;
    }
    const providerId = entry.metadata?.provider_plugin_id;
    if (typeof providerId === 'string' && providerId) {
      const byProvider = lookup.byPluginAndOperation.get(`${providerId}\0${op}`);
      if (byProvider) return byProvider;
    }
    const fallback = lookup.byOperation.get(op);
    if (fallback) return fallback;
  }
  return undefined;
}

export function resolveActivityDisplay(
  entry: AuditEntry,
  locale: string,
  options?: {
    lookup?: ActivityPluginLookup;
    headline?: string;
    presentationText?: string;
    developerMode?: boolean;
  },
): ActivityDisplay {
  const english = isEnglishLocale(locale);
  const methodMeta = findMethodMetadata(entry, options?.lookup);
  const metadataPluginName = english ? entry.metadata?.plugin_name_en_us : entry.metadata?.plugin_name_zh_hans;
  const lookupPluginName =
    resolveSeedLocalizedText(
      entry.pluginId ? options?.lookup?.pluginNameById.get(entry.pluginId) : undefined,
      locale,
    ) || resolveSeedLocalizedText(methodMeta?.pluginName, locale);

  const resolvedPluginLabel =
    localizedDetail(entry, locale, 'plugin_name') ||
    (typeof metadataPluginName === 'string' ? metadataPluginName.trim() : '') ||
    lookupPluginName;

  const fallbackPluginId =
    entry.pluginId && (options?.developerMode || !isRawIdentifier(entry.pluginId)) ? entry.pluginId : '';

  const pluginName = resolvedPluginLabel || fallbackPluginId;

  const callerName = localizedDetail(entry, locale, 'caller_name');

  const manifestDisplayName = resolveSeedLocalizedText(methodMeta?.displayName, locale).trim();
  const detailDisplayName = localizedDetail(entry, locale, 'method_display_name');
  const methodCandidateKey = entry.method?.trim() || extractOperationTail(entry.operation);
  const toolDisplayName = resolveSeedLocalizedText(
    methodCandidateKey ? options?.lookup?.byMethodName.get(methodCandidateKey) : undefined,
    locale,
  ).trim();
  const manifestDescription = resolveSeedLocalizedText(methodMeta?.description, locale).trim();
  const detailDescription = localizedDetail(entry, locale, 'method_description');

  const resolvedDescription = detailDescription || manifestDescription || undefined;
  const rawSummary = entry.summary.trim();
  const informativeSummary = isMachineGeneratedSummary(rawSummary, entry) ? '' : rawSummary;

  const title =
    options?.headline?.trim() ||
    options?.presentationText?.trim() ||
    detailDisplayName ||
    manifestDisplayName ||
    toolDisplayName ||
    informativeSummary ||
    (resolvedDescription ? trimSentencePunctuation(resolvedDescription) : '') ||
    humanizeOperationFallback(entry.operation);

  const descriptionDiffers =
    Boolean(resolvedDescription) && trimSentencePunctuation(resolvedDescription!) !== trimSentencePunctuation(title);

  return {
    title,
    pluginName,
    callerName,
    ...(descriptionDiffers ? { description: resolvedDescription } : {}),
  };
}

function resolveBuiltinFilesToolIcon(methodName: string): string {
  switch (methodName) {
    case 'find_files':
    case 'search_files':
    case 'search_file_contents':
      return 'folder-search';
    case 'edit_file':
    case 'write_file':
      return 'file-code';
    case 'read_file':
    case 'read_file_bytes':
      return 'file-text';
    default:
      return 'folder';
  }
}

export function resolveActivityIcon(
  entry: AuditEntry,
  category: Exclude<AuditCategory, 'all'>,
  lookup?: ActivityPluginLookup,
): ActivityIcon {
  const normalizedPluginId = entry.pluginId?.trim() || '';
  const methodCandidateKey = entry.method?.trim() || extractOperationTail(entry.operation);

  const isBuiltinTerminal =
    normalizedPluginId === BUILTIN_TERMINAL_PLUGIN_ID ||
    normalizedPluginId === LEGACY_TERMINAL_PLUGIN_ID ||
    entry.operation.startsWith('terminal.');
  if (isBuiltinTerminal) {
    return { kind: 'tool', name: 'terminal' };
  }

  const isBuiltinFiles =
    normalizedPluginId === BUILTIN_FILES_PLUGIN_ID ||
    normalizedPluginId === LEGACY_FILES_PLUGIN_ID ||
    entry.operation.startsWith('files.') ||
    entry.operation.startsWith('file_bytes.');
  if (isBuiltinFiles) {
    return { kind: 'tool', name: resolveBuiltinFilesToolIcon(methodCandidateKey) };
  }

  const methodMeta = findMethodMetadata(entry, lookup);
  const metadataProviderId =
    typeof entry.metadata?.provider_plugin_id === 'string' ? entry.metadata.provider_plugin_id.trim() : '';
  const metadataPluginId = typeof entry.metadata?.plugin_id === 'string' ? entry.metadata.plugin_id.trim() : '';

  const candidatePluginIds = [
    normalizedPluginId,
    metadataProviderId,
    metadataPluginId,
    methodMeta?.pluginId?.trim() || '',
    !normalizedPluginId && methodCandidateKey ? lookup?.pluginIdByMethod.get(methodCandidateKey)?.trim() || '' : '',
  ].filter(Boolean);

  for (const pluginId of candidatePluginIds) {
    const pluginIcon = lookup?.pluginIconById.get(pluginId);
    if (pluginIcon) {
      return {
        kind: 'plugin-image',
        light: pluginIcon.light,
        ...(pluginIcon.dark ? { dark: pluginIcon.dark } : {}),
      };
    }
  }

  const declaredToolIcon =
    methodMeta?.toolIcon || (methodCandidateKey ? lookup?.toolIconByMethod.get(methodCandidateKey) : undefined);
  if (declaredToolIcon) {
    return { kind: 'tool', name: declaredToolIcon };
  }

  return { kind: 'category', category };
}

export function formatActivityDuration(durationMs?: number): string | undefined {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) return undefined;
  if (durationMs < 1_000) return `${Math.round(durationMs)}ms`;
  const totalSeconds = durationMs / 1_000;
  if (durationMs < 10_000) return `${totalSeconds.toFixed(1).replace(/\.0$/, '')}s`;
  const roundedSeconds = Math.round(totalSeconds);
  if (roundedSeconds < 60) return `${roundedSeconds}s`;
  const minutes = Math.floor(roundedSeconds / 60);
  const seconds = roundedSeconds % 60;
  return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
}

export function collapseConsecutiveActivityEntries(
  entries: AuditEntry[],
  childrenByParent: Map<string, AuditEntry[]>,
  getGroupKey: (entry: AuditEntry) => string,
): CollapsedActivityItem[] {
  const items: CollapsedActivityItem[] = [];
  let pendingGroup: { entries: AuditEntry[]; key: string } | null = null;

  const flushPending = () => {
    if (!pendingGroup) return;
    if (pendingGroup.entries.length === 1) {
      items.push({ kind: 'single', entry: pendingGroup.entries[0]! });
    } else {
      const primary = pendingGroup.entries[0]!;
      items.push({
        kind: 'collapsed',
        id: `group:${primary.id}`,
        primary,
        entries: pendingGroup.entries,
      });
    }
    pendingGroup = null;
  };

  for (const entry of entries) {
    const children = entry.spanId ? visibleActivityChildren(entry.spanId, childrenByParent) : [];
    const collapsible = entry.outcome === 'allowed' && children.length === 0;
    if (!collapsible) {
      flushPending();
      items.push({ kind: 'single', entry });
      continue;
    }
    const key = `${entry.pluginId ?? ''}\0${entry.operation}\0${entry.source}\0${entry.relativePath ?? ''}\0${getGroupKey(entry)}`;
    if (pendingGroup && pendingGroup.key === key) {
      pendingGroup.entries.push(entry);
    } else {
      flushPending();
      pendingGroup = { entries: [entry], key };
    }
  }
  flushPending();
  return items;
}

export function pluginActivityPresentation(entry: AuditEntry, locale: string) {
  const metadata = entry.metadata;
  const english = isEnglishLocale(locale);
  const pluginName = String((english ? metadata?.plugin_name_en_us : metadata?.plugin_name_zh_hans) || (english ? 'plugin' : '插件'));
  const actionLabel = String((english ? metadata?.action_label_en_us : metadata?.action_label_zh_hans) || (english ? 'management action' : '管理操作'));
  const clientName = String(metadata?.client_name || (english ? 'client' : '客户端'));
  const values = { pluginName, actionLabel, clientName };
  if (entry.operation === 'plugin.install') return { key: `activity.pluginEvent.install.${entry.outcome}`, values };
  if (entry.operation === 'plugin.uninstall') return { key: `activity.pluginEvent.uninstall.${entry.outcome}`, values };
  if (entry.operation === 'plugin.authorization') return { key: `activity.pluginEvent.authorization.${entry.outcome}`, values };
  if (entry.operation === 'plugin.runtime.start' && entry.outcome === 'failed') return { key: 'activity.pluginEvent.runtime.failed', values };
  if (entry.operation === 'settings.plugin_configuration' && entry.outcome === 'allowed') return { key: 'activity.pluginEvent.configuration.allowed', values };
  if ((entry.operation === 'local_client.authorize' || entry.operation === 'local_client.scope.grant') && entry.outcome === 'allowed') {
    return { key: 'activity.pluginEvent.client.allowed', values };
  }
  if (/^plugin\.[a-z][a-z0-9.-]+\.management\.[a-z][a-z0-9_.-]+$/.test(entry.operation)) {
    return { key: `activity.pluginEvent.management.${entry.outcome}`, values };
  }
  return null;
}

export function isAttentionEntry(entry: AuditEntry) {
  return entry.outcome === 'denied' || entry.outcome === 'failed' || entry.outcome === 'interrupted';
}

export function filterActivityEntries(
  entries: AuditEntry[],
  options: { category: AuditCategory; status: AuditStatusFilter; risk: AuditRiskFilter; query: string },
) {
  const query = options.query.trim().toLocaleLowerCase();
  return entries.filter((entry) => {
    if (options.category !== 'all' && activityCategory(entry) !== options.category) return false;
    if (options.status === 'attention' && !isAttentionEntry(entry)) return false;
    if (options.risk !== 'all' && activityRisk(entry) !== options.risk) return false;
    if (!query) return true;
    const extraDetails = entry.diagnosticDetails ? Object.values(entry.diagnosticDetails) : [];
    const extraMetadata = entry.metadata ? Object.values(entry.metadata) : [];
    return [
      entry.summary,
      entry.operation,
      entry.relativePath,
      entry.capability,
      entry.method,
      entry.errorCode,
      ...extraDetails,
      ...extraMetadata,
    ]
      .filter((value) => value !== undefined && value !== null && value !== '')
      .some((value) => String(value).toLocaleLowerCase().includes(query));
  });
}

export function groupActivityEntriesByDay(entries: AuditEntry[]) {
  const groups = new Map<string, AuditEntry[]>();
  for (const entry of entries) {
    const date = new Date(entry.timestamp);
    const key = Number.isNaN(date.getTime())
      ? 'invalid'
      : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const group = groups.get(key);
    if (group) group.push(entry);
    else groups.set(key, [entry]);
  }
  return [...groups.entries()].map(([key, items]) => ({ key, entries: items }));
}

export function activityHierarchy(entries: AuditEntry[]) {
  const spans = new Set(entries.map((entry) => entry.spanId).filter((id): id is string => Boolean(id)));
  const children = new Map<string, AuditEntry[]>();
  const roots: AuditEntry[] = [];
  for (const entry of entries) {
    if (entry.parentSpanId && spans.has(entry.parentSpanId)) {
      const siblings = children.get(entry.parentSpanId) || [];
      siblings.push(entry);
      children.set(entry.parentSpanId, siblings);
    } else roots.push(entry);
  }
  for (const siblings of children.values()) siblings.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
  return { roots, childrenByParent: children };
}

export function visibleActivityChildren(spanId: string, childrenByParent: Map<string, AuditEntry[]>): AuditEntry[] {
  return (childrenByParent.get(spanId) || []).flatMap((child) => {
    if (child.visibility !== 'technical') return [child];
    return child.spanId ? visibleActivityChildren(child.spanId, childrenByParent) : [];
  });
}

export function activityHeadline(entry: AuditEntry, children: AuditEntry[]) {
  const [method, path] = entry.operation.split(' ', 2);
  if (
    entry.recordKind !== 'span' ||
    !['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].includes(method || '') ||
    !path?.startsWith('/')
  ) {
    return undefined;
  }
  const ownEventPrefix = entry.pluginId ? `plugin.${entry.pluginId}.` : 'plugin.';
  return [...children]
    .reverse()
    .find((child) => child.recordKind === 'event' && child.operation.startsWith(ownEventPrefix) && child.summary.trim())
    ?.summary.trim();
}
