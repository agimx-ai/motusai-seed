import type { TFunction } from 'i18next';
import {
  Archive,
  BookOpen,
  Camera,
  Clock,
  CloudUpload,
  Compass,
  Database,
  Eye,
  FileCode2,
  FileDown,
  FileText,
  FlaskConical,
  Folder,
  FolderSearch,
  GitBranch,
  Globe,
  HardDriveDownload,
  HardDriveUpload,
  HelpCircle,
  History,
  Layers,
  ListChecks,
  Mail,
  MapPin,
  MousePointerClick,
  Package,
  Rocket,
  ScrollText,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Table2,
  TableProperties,
  Terminal,
  Trash2,
  Wrench,
} from 'lucide-react';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { SeedAgentToolMeta } from '../../../../shared/contracts';
import { detectOsFilePermissionError } from '../../../../shared/os-file-permission';
import { resolveSeedLocalizedText, type SeedLocalizedText } from '../../../../shared/plugin-manifest';

export type PluginToolIconSource = {
  id: string;
  iconDataUrl?: string;
  iconDarkDataUrl?: string;
};

export type PluginToolIconMap = Record<string, { light?: string; dark?: string }>;

export type PluginToolPresentationContextValue = {
  displayNames?: Record<string, SeedLocalizedText>;
  toolMeta?: Record<string, SeedAgentToolMeta>;
  pluginIconsById?: PluginToolIconMap;
};

const PluginToolDisplayNamesContext = createContext<Record<string, SeedLocalizedText> | undefined>(undefined);
const PluginToolMetaContext = createContext<{
  toolMeta?: Record<string, SeedAgentToolMeta>;
  pluginIconsById?: PluginToolIconMap;
}>({});
const WorkbenchDeveloperModeContext = createContext<boolean>(false);

/**
 * Provides localized `display_name` metadata and generic icon metadata declared by authorized
 * plugins and built-in capabilities so workbench tool timelines stay human-readable without hardcoding tool names.
 */
export function PluginToolDisplayNamesProvider({
  displayNames,
  toolMeta,
  plugins,
  developerMode = false,
  children,
}: {
  displayNames?: Record<string, SeedLocalizedText>;
  toolMeta?: Record<string, SeedAgentToolMeta>;
  plugins?: PluginToolIconSource[];
  developerMode?: boolean;
  children: ReactNode;
}) {
  const pluginIconsById = useMemo<PluginToolIconMap | undefined>(() => {
    if (!plugins?.length) return undefined;
    const map: PluginToolIconMap = {};
    for (const plugin of plugins) {
      if (!plugin.id || (!plugin.iconDataUrl && !plugin.iconDarkDataUrl)) continue;
      map[plugin.id] = {
        ...(plugin.iconDataUrl ? { light: plugin.iconDataUrl } : {}),
        ...(plugin.iconDarkDataUrl ? { dark: plugin.iconDarkDataUrl } : {}),
      };
    }
    return Object.keys(map).length > 0 ? map : undefined;
  }, [plugins]);

  const metaValue = useMemo(
    () => ({
      ...(toolMeta ? { toolMeta } : {}),
      ...(pluginIconsById ? { pluginIconsById } : {}),
    }),
    [pluginIconsById, toolMeta],
  );

  return (
    <PluginToolDisplayNamesContext.Provider value={displayNames}>
      <PluginToolMetaContext.Provider value={metaValue}>
        <WorkbenchDeveloperModeContext.Provider value={Boolean(developerMode)}>
          {children}
        </WorkbenchDeveloperModeContext.Provider>
      </PluginToolMetaContext.Provider>
    </PluginToolDisplayNamesContext.Provider>
  );
}

/**
 * Reads localized display names for dynamic plugin/capability agent tools from the host snapshot.
 */
export function usePluginToolDisplayNames(): Record<string, SeedLocalizedText> | undefined {
  return useContext(PluginToolDisplayNamesContext);
}

/**
 * Reads generic icon and provider-plugin metadata for dynamic plugin/capability agent tools.
 */
export function usePluginToolMeta(): {
  toolMeta?: Record<string, SeedAgentToolMeta>;
  pluginIconsById?: PluginToolIconMap;
} {
  return useContext(PluginToolMetaContext);
}

/**
 * Reads whether developer diagnostics (source file names, runtime symbol lists, and raw JSON drawers) are enabled.
 */
export function useWorkbenchDeveloperMode(): boolean {
  return useContext(WorkbenchDeveloperModeContext);
}

export type WorkbenchToolPresentation = {
  labelKey: string;
  iconKey: string;
  icon: ReactNode;
};

type ToolEntry = {
  labelKey: string;
  iconKey: string;
  icon: () => ReactNode;
};

const GENERIC_TOOL_ICON_MAP: Record<string, () => ReactNode> = {
  database: () => <Database size={12} />,
  search: () => <Search size={12} />,
  'file-text': () => <FileText size={12} />,
  folder: () => <Folder size={12} />,
  globe: () => <Globe size={12} />,
  terminal: () => <Terminal size={12} />,
  mail: () => <Mail size={12} />,
  send: () => <Send size={12} />,
  table: () => <Table2 size={12} />,
  'book-open': () => <BookOpen size={12} />,
  layers: () => <Layers size={12} />,
  camera: () => <Camera size={12} />,
  compass: () => <Compass size={12} />,
  archive: () => <Archive size={12} />,
  sparkles: () => <Sparkles size={12} />,
};

const WORKBENCH_TOOL_TABLE: Record<string, ToolEntry> = {
  workbench_create_app: { labelKey: 'workbench.tools.createApp', iconKey: 'icon:sparkles', icon: () => <Sparkles size={12} /> },
  workbench_inspect: { labelKey: 'workbench.tools.inspect', iconKey: 'icon:search', icon: () => <Search size={12} /> },
  workbench_read_file: { labelKey: 'workbench.tools.readFile', iconKey: 'icon:file-text', icon: () => <FileText size={12} /> },
  workbench_inspect_page: { labelKey: 'workbench.tools.inspectPage', iconKey: 'icon:eye', icon: () => <Eye size={12} /> },
  workbench_install_packages: { labelKey: 'workbench.tools.installPackages', iconKey: 'icon:package', icon: () => <Package size={12} /> },
  workbench_write_staging: { labelKey: 'workbench.tools.writeStaging', iconKey: 'icon:file-code', icon: () => <FileCode2 size={12} /> },
  workbench_verify: { labelKey: 'workbench.tools.verify', iconKey: 'icon:shield-check', icon: () => <ShieldCheck size={12} /> },
  workbench_publish: { labelKey: 'workbench.tools.publish', iconKey: 'icon:rocket', icon: () => <Rocket size={12} /> },
  workbench_git_log: { labelKey: 'workbench.tools.gitLog', iconKey: 'icon:history', icon: () => <History size={12} /> },
  workbench_git_diff: { labelKey: 'workbench.tools.gitDiff', iconKey: 'icon:git-branch', icon: () => <GitBranch size={12} /> },
  workbench_git_revert: { labelKey: 'workbench.tools.gitRevert', iconKey: 'icon:history', icon: () => <History size={12} /> },
  workbench_list_local_file: { labelKey: 'workbench.tools.listAttachment', iconKey: 'icon:folder-search', icon: () => <FolderSearch size={12} /> },
  workbench_read_local_file: { labelKey: 'workbench.tools.readAttachment', iconKey: 'icon:file-text', icon: () => <FileText size={12} /> },
  workbench_preview_dataset: { labelKey: 'workbench.tools.previewDataset', iconKey: 'icon:database', icon: () => <Database size={12} /> },
  workbench_query_dataset: { labelKey: 'workbench.tools.queryDataset', iconKey: 'icon:database', icon: () => <Database size={12} /> },
  workbench_list_actions: { labelKey: 'workbench.tools.listActions', iconKey: 'icon:list-checks', icon: () => <ListChecks size={12} /> },
  workbench_invoke_action: { labelKey: 'workbench.tools.invokeAction', iconKey: 'icon:mouse-pointer-click', icon: () => <MousePointerClick size={12} /> },
  workbench_query_local_table: { labelKey: 'workbench.tools.queryLocalTable', iconKey: 'icon:table', icon: () => <Table2 size={12} /> },
  workbench_mutate_local_table: { labelKey: 'workbench.tools.mutateLocalTable', iconKey: 'icon:table-properties', icon: () => <TableProperties size={12} /> },
  workbench_read_kv: { labelKey: 'workbench.tools.readKv', iconKey: 'icon:hard-drive-download', icon: () => <HardDriveDownload size={12} /> },
  workbench_write_kv: { labelKey: 'workbench.tools.writeKv', iconKey: 'icon:hard-drive-upload', icon: () => <HardDriveUpload size={12} /> },
  workbench_export_file: { labelKey: 'workbench.tools.exportFile', iconKey: 'icon:file-down', icon: () => <FileDown size={12} /> },
  ask_user: { labelKey: 'workbench.tools.askUser', iconKey: 'icon:help-circle', icon: () => <HelpCircle size={12} /> },
  present_plan: { labelKey: 'workbench.tools.presentPlan', iconKey: 'icon:compass', icon: () => <Compass size={12} /> },
  workbench_update_steps: { labelKey: 'workbench.tools.updateSteps', iconKey: 'icon:list-checks', icon: () => <ListChecks size={12} /> },
  workbench_sync_collection: { labelKey: 'workbench.tools.syncCollection', iconKey: 'icon:table-properties', icon: () => <TableProperties size={12} /> },
  workbench_get_function: { labelKey: 'workbench.tools.getFunction', iconKey: 'icon:file-code', icon: () => <FileCode2 size={12} /> },
  workbench_sync_function: { labelKey: 'workbench.tools.syncFunction', iconKey: 'icon:cloud-upload', icon: () => <CloudUpload size={12} /> },
  workbench_delete_function: { labelKey: 'workbench.tools.deleteFunction', iconKey: 'icon:trash', icon: () => <Trash2 size={12} /> },
  workbench_test_function: { labelKey: 'workbench.tools.testFunction', iconKey: 'icon:flask-conical', icon: () => <FlaskConical size={12} /> },
  workbench_list_function_runs: { labelKey: 'workbench.tools.listFunctionRuns', iconKey: 'icon:history', icon: () => <History size={12} /> },
  browser_task: { labelKey: 'workbench.tools.browserTask', iconKey: 'icon:globe', icon: () => <Globe size={12} /> },
  browser_list_playbooks: { labelKey: 'workbench.tools.browserListPlaybooks', iconKey: 'icon:scroll-text', icon: () => <ScrollText size={12} /> },
  browser_run_playbook: { labelKey: 'workbench.tools.browserRunPlaybook', iconKey: 'icon:scroll-text', icon: () => <ScrollText size={12} /> },
  get_current_time: { labelKey: 'workbench.tools.getCurrentTime', iconKey: 'icon:clock', icon: () => <Clock size={12} /> },
  get_current_location: { labelKey: 'workbench.tools.getCurrentLocation', iconKey: 'icon:map-pin', icon: () => <MapPin size={12} /> },
};

function renderPluginBrandIcon(icons?: { light?: string; dark?: string }): ReactNode {
  const light = icons?.light;
  const dark = icons?.dark;
  if (!light && !dark) return null;
  if (light && dark) {
    return (
      <>
        <img src={light} alt="" aria-hidden="true" className="h-3 w-3 shrink-0 rounded-[2px] object-contain dark:hidden" />
        <img
          src={dark}
          alt=""
          aria-hidden="true"
          className="hidden h-3 w-3 shrink-0 rounded-[2px] object-contain dark:inline-block"
        />
      </>
    );
  }
  return <img src={light || dark} alt="" aria-hidden="true" className="h-3 w-3 shrink-0 rounded-[2px] object-contain" />;
}

/**
 * Resolves the i18n label key and icon for a built-in workbench, copilot, or plugin tool.
 * For plugin/capability tools, prioritizes the provider plugin brand icon before generic semantic icons.
 */
export function getWorkbenchToolPresentation(
  toolName: string,
  options?: {
    toolMeta?: Record<string, SeedAgentToolMeta>;
    pluginIconsById?: PluginToolIconMap;
  },
): WorkbenchToolPresentation {
  const entry = WORKBENCH_TOOL_TABLE[toolName];
  if (entry) {
    return { labelKey: entry.labelKey, iconKey: entry.iconKey, icon: entry.icon() };
  }
  const meta = options?.toolMeta?.[toolName];
  const pluginIcon = meta?.pluginId ? renderPluginBrandIcon(options?.pluginIconsById?.[meta.pluginId]) : null;
  if (pluginIcon && meta?.pluginId) {
    return { labelKey: '', iconKey: `plugin:${meta.pluginId}`, icon: pluginIcon };
  }
  const semanticIcon = meta?.icon ? GENERIC_TOOL_ICON_MAP[meta.icon] : undefined;
  if (semanticIcon && meta?.icon) {
    return { labelKey: '', iconKey: `icon:${meta.icon}`, icon: semanticIcon() };
  }
  return { labelKey: '', iconKey: 'icon:wrench', icon: <Wrench size={12} /> };
}

/**
 * Formats a localized human-readable tool title using built-in workbench i18n labels first,
 * then localized plugin/capability `display_name` metadata, falling back to `toolName`.
 */
export function formatWorkbenchToolTitle(
  toolName: string,
  t: TFunction,
  options?: {
    locale?: string;
    pluginToolDisplayNames?: Record<string, SeedLocalizedText>;
  },
): string {
  const entry = WORKBENCH_TOOL_TABLE[toolName];
  if (entry) return String(t(entry.labelKey));
  const localizedPluginName = options?.pluginToolDisplayNames?.[toolName];
  if (localizedPluginName) {
    const resolved = resolveSeedLocalizedText(localizedPluginName, options.locale || 'en-US').trim();
    if (resolved) return resolved;
    const fallback = (localizedPluginName.zh_Hans || localizedPluginName.en_US || '').trim();
    if (fallback) return fallback;
  }
  return toolName;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : null;
}

export type WorkbenchToolOutcomeSummary = {
  target: string;
  badge: string;
  summary: string;
  failed: boolean;
};

function makeOutcome(target: string, badge: string, failed = false): WorkbenchToolOutcomeSummary {
  const summary = target && badge ? `${target} · ${badge}` : target || badge;
  return { target, badge, summary, failed };
}

function extractFileBasename(rawPath: string): string {
  const normalized = rawPath.trim().replace(/[\\/]+$/, '');
  if (!normalized) return '';
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) || normalized;
}

/**
 * Produces structured target, right-aligned badge, and failure flag for a workbench tool call.
 * By default hides technical artifacts (source filenames, hashes, durations, local paths) for business users.
 */
export function summarizeWorkbenchToolOutcome(
  toolName: string,
  input: unknown,
  output: unknown,
  isRunning: boolean,
  isError: boolean,
  t: TFunction,
  options?: { datasetDisplayNames?: Record<string, string>; developerMode?: boolean; errorText?: string },
): WorkbenchToolOutcomeSummary {
  const out = asRecord(output);
  const inp = asRecord(input);
  const datasetDisplayNames = options?.datasetDisplayNames;
  const developerMode = options?.developerMode ?? false;

  // Resolve target even while running/errored so grouped or active rows keep dataset/table context.
  const resolveDatasetTarget = () => {
    const id =
      (typeof out?.dataset_id === 'string' && out.dataset_id) ||
      (typeof inp?.datasetId === 'string' && inp.datasetId) ||
      '';
    return id ? datasetDisplayNames?.[id] || id : '';
  };

  if (isRunning || isError) {
    let target = '';
    if (toolName === 'workbench_query_dataset' || toolName === 'workbench_preview_dataset') {
      target = resolveDatasetTarget();
    } else if (toolName === 'workbench_invoke_action' && typeof inp?.action === 'string') {
      target = inp.action;
    } else if (
      (toolName === 'workbench_query_local_table' || toolName === 'workbench_mutate_local_table') &&
      typeof inp?.table === 'string'
    ) {
      target = inp.table;
    } else if (
      (toolName === 'workbench_read_kv' || toolName === 'workbench_write_kv') &&
      typeof inp?.key === 'string'
    ) {
      target = inp.key;
    } else if (toolName === 'workbench_sync_collection') {
      target =
        (typeof inp?.display_name === 'string' && inp.display_name) ||
        (typeof inp?.name === 'string' && inp.name) ||
        '';
    } else if (toolName === 'workbench_sync_function') {
      target =
        (typeof inp?.name === 'string' && inp.name) ||
        (typeof inp?.key === 'string' && inp.key) ||
        '';
    } else if (
      (toolName === 'workbench_get_function' ||
        toolName === 'workbench_delete_function' ||
        toolName === 'workbench_test_function' ||
        toolName === 'workbench_list_function_runs') &&
      typeof inp?.key === 'string'
    ) {
      target = inp.key;
    }
    const badge =
      isError && !isRunning && detectOsFilePermissionError(options?.errorText)
        ? String(t('workbench.tools.summary.osPermissionDenied'))
        : '';
    return makeOutcome(target, badge, isError);
  }

  if (toolName === 'workbench_install_packages') {
    const installedObj = asRecord(out?.installed);
    const names = installedObj
      ? Object.keys(installedObj)
      : Array.isArray(inp?.packages)
        ? inp.packages.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
        : [];
    const target = names.slice(0, 3).join(', ');
    const badge = names.length > 3 ? `+${names.length - 3}` : '';
    return makeOutcome(target, badge);
  }

  if (toolName === 'workbench_write_staging') {
    if (!developerMode) {
      return makeOutcome('', '');
    }
    const written = Array.isArray(out?.written)
      ? out.written.map(String)
      : inp?.files && typeof inp.files === 'object'
        ? Object.keys(inp.files as Record<string, unknown>)
        : [];
    return makeOutcome(written.join(', '), '');
  }

  if (toolName === 'workbench_inspect_page') {
    const health = asRecord(out?.health);
    const visual = asRecord(out?.visual);
    const consoleErrCount = typeof health?.consoleErrorCount === 'number' ? health.consoleErrorCount : 0;
    const uncaughtErrCount = typeof health?.uncaughtErrorCount === 'number' ? health.uncaughtErrorCount : 0;
    const rpcErrCount = typeof health?.rpcErrorCount === 'number' ? health.rpcErrorCount : 0;
    const zeroVisualCount = Array.isArray(health?.zeroSizedVisuals) ? health.zeroSizedVisuals.length : 0;
    const runtimeErrs = Math.max(consoleErrCount, uncaughtErrCount) + rpcErrCount;
    const boundaryFallback = health?.hasErrorBoundary === true && runtimeErrs === 0 ? 1 : 0;
    const issueCount =
      runtimeErrs +
      boundaryFallback +
      (health?.isBlank === true ? 1 : 0) +
      (health?.hasHorizontalOverflow === true ? 1 : 0) +
      zeroVisualCount;
    if (issueCount > 0) {
      return makeOutcome('', String(t('workbench.tools.summary.issuesToFix', { count: issueCount })), true);
    }
    if (visual?.captured === true) {
      return makeOutcome('', String(t('workbench.tools.summary.visualCaptured')));
    }
    if (Array.isArray(out?.sections)) {
      return makeOutcome('', String(t('workbench.tools.summary.sectionsCount', { count: out.sections.length })));
    }
    return makeOutcome('', '');
  }

  if (toolName === 'workbench_verify') {
    if (out?.ok === true) {
      const badge = developerMode
        ? typeof out.durationMs === 'number'
          ? `${out.durationMs}ms`
          : ''
        : String(t('workbench.tools.summary.verifiedOk'));
      return makeOutcome('', badge);
    }
    const issuesCount = Array.isArray(out?.issues) ? out.issues.length : 0;
    const badge = issuesCount
      ? String(t('workbench.tools.summary.issuesToFix', { count: issuesCount }))
      : String(t('workbench.tools.summary.verifyFailed'));
    return makeOutcome('', badge, true);
  }

  if (toolName === 'workbench_publish') {
    if (out?.published === true) {
      const badge = developerMode
        ? typeof out.bundleHash === 'string'
          ? `#${out.bundleHash.slice(0, 7)}`
          : 'HMR'
        : String(t('workbench.tools.summary.applied'));
      return makeOutcome('', badge);
    }
    const verify = asRecord(out?.verify);
    const issuesCount = Array.isArray(verify?.issues) ? verify.issues.length : 0;
    const badge = issuesCount
      ? String(t('workbench.tools.summary.issuesToFix', { count: issuesCount }))
      : String(t('workbench.tools.summary.waitingFix'));
    return makeOutcome('', badge, true);
  }

  if (toolName === 'workbench_read_file') {
    const filePath =
      (typeof out?.path === 'string' && out.path) || (typeof inp?.path === 'string' && inp.path) || '';
    const startLine =
      typeof out?.startLine === 'number'
        ? out.startLine
        : typeof inp?.startLine === 'number'
          ? inp.startLine
          : undefined;
    const endLine =
      typeof out?.endLine === 'number'
        ? out.endLine
        : typeof inp?.endLine === 'number'
          ? inp.endLine
          : undefined;
    const badge =
      startLine !== undefined && endLine !== undefined && endLine >= startLine
        ? `L${startLine}-${endLine}`
        : startLine !== undefined
          ? `L${startLine}+`
          : '';
    return makeOutcome(filePath, badge);
  }

  if (toolName === 'workbench_inspect') {
    if (!developerMode) {
      return makeOutcome('', '');
    }
    const app = asRecord(out?.app);
    if (typeof app?.appId === 'string' && app.appId) {
      return makeOutcome(app.appId, '');
    }
    const runtimeDecl = asRecord(out?.runtimeDeclarations);
    const requestedSymbols = Array.isArray(runtimeDecl?.requested)
      ? runtimeDecl.requested.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
      : Array.isArray(inp?.runtimeSymbols)
        ? inp.runtimeSymbols.filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
        : [];
    if (requestedSymbols.length > 0) {
      const preview = requestedSymbols.slice(0, 3).join(', ');
      const badge = requestedSymbols.length > 3 ? `+${requestedSymbols.length - 3}` : '';
      return makeOutcome(preview, badge);
    }
    return makeOutcome('', '');
  }

  if (toolName === 'workbench_create_app') {
    const meta = asRecord(out?.meta);
    return makeOutcome(typeof meta?.name === 'string' ? meta.name : '', '');
  }

  if (toolName === 'workbench_list_local_file' || toolName === 'workbench_read_local_file') {
    if (developerMode) {
      const target =
        (typeof inp?.entryPath === 'string' && inp.entryPath) ||
        (typeof inp?.sheet === 'string' && inp.sheet) ||
        (typeof out?.name === 'string' && out.name) ||
        (typeof inp?.path === 'string' && inp.path) ||
        '';
      return makeOutcome(target, '');
    }
    const rawCandidate =
      (typeof inp?.sheet === 'string' && inp.sheet) ||
      (typeof out?.name === 'string' && out.name) ||
      (typeof inp?.entryPath === 'string' && extractFileBasename(inp.entryPath)) ||
      (typeof inp?.path === 'string' && extractFileBasename(inp.path)) ||
      '';
    return makeOutcome(rawCandidate, '');
  }

  if (toolName === 'workbench_preview_dataset') {
    const target = resolveDatasetTarget();
    const count = typeof out?.returned_rows === 'number' ? out.returned_rows : undefined;
    const badge =
      count !== undefined ? String(t('workbench.tools.summary.sampleRows', { count })) : '';
    return makeOutcome(target, badge);
  }

  if (toolName === 'workbench_query_dataset') {
    const target = resolveDatasetTarget();
    const count = Array.isArray(out?.rows)
      ? out.rows.length
      : typeof out?.returned_rows === 'number'
        ? out.returned_rows
        : undefined;
    const badge =
      count !== undefined ? String(t('workbench.tools.summary.rowsCount', { count })) : '';
    return makeOutcome(target, badge);
  }

  if (toolName === 'workbench_list_actions') {
    if (Array.isArray(out?.actions)) {
      return makeOutcome(
        '',
        String(t('workbench.tools.summary.actionsCount', { count: out.actions.length })),
      );
    }
    return makeOutcome('', '');
  }

  if (toolName === 'workbench_invoke_action') {
    const action =
      (typeof out?.action === 'string' && out.action) ||
      (typeof inp?.action === 'string' && inp.action) ||
      '';
    return makeOutcome(action, '');
  }

  if (toolName === 'workbench_query_local_table') {
    const table = typeof inp?.table === 'string' ? inp.table : '';
    const count = Array.isArray(out?.rows)
      ? out.rows.length
      : Array.isArray(output)
        ? output.length
        : undefined;
    const badge =
      count !== undefined ? String(t('workbench.tools.summary.rowsCount', { count })) : '';
    return makeOutcome(table, badge);
  }

  if (toolName === 'workbench_mutate_local_table') {
    return makeOutcome(typeof inp?.table === 'string' ? inp.table : '', '');
  }

  if (toolName === 'workbench_read_kv' || toolName === 'workbench_write_kv') {
    return makeOutcome(typeof inp?.key === 'string' ? inp.key : '', '');
  }

  if (toolName === 'workbench_sync_collection') {
    const col = asRecord(out?.collection);
    const target =
      (typeof col?.display_name === 'string' && col.display_name) ||
      (typeof col?.name === 'string' && col.name) ||
      (typeof inp?.display_name === 'string' && inp.display_name) ||
      (typeof inp?.name === 'string' && inp.name) ||
      '';
    return makeOutcome(target, '');
  }

  if (toolName === 'workbench_get_function') {
    const fn = asRecord(out?.function);
    const target =
      (typeof fn?.name === 'string' && fn.name) ||
      (typeof out?.name === 'string' && out.name) ||
      (typeof inp?.key === 'string' && inp.key) ||
      '';
    return makeOutcome(target, '');
  }

  if (toolName === 'workbench_sync_function') {
    const fn = asRecord(out?.function);
    const ver = asRecord(out?.version);
    const target =
      (typeof fn?.name === 'string' && fn.name) ||
      (typeof inp?.name === 'string' && inp.name) ||
      (typeof inp?.key === 'string' && inp.key) ||
      '';
    const badge = developerMode && typeof ver?.version === 'number' ? `v${ver.version}` : '';
    return makeOutcome(target, badge);
  }

  if (toolName === 'workbench_delete_function') {
    return makeOutcome(typeof inp?.key === 'string' ? inp.key : '', '');
  }

  if (toolName === 'workbench_test_function') {
    const key = typeof inp?.key === 'string' ? inp.key : '';
    const action = typeof inp?.action === 'string' ? inp.action : '';
    const target = key ? (action ? `${key}.${action}` : key) : '';
    if (out?.status === 'failed' || out?.status === 'error' || out?.ok === false) {
      return makeOutcome(target, String(t('workbench.tools.summary.verifyFailed')), true);
    }
    const badge =
      developerMode && typeof out?.duration_ms === 'number'
        ? `${out.duration_ms}ms`
        : out?.status === 'succeeded' || out?.ok === true
          ? String(t('workbench.tools.summary.verifiedOk'))
          : '';
    return makeOutcome(target, badge);
  }

  if (toolName === 'workbench_list_function_runs') {
    const target = typeof inp?.key === 'string' ? inp.key : '';
    const badge = Array.isArray(out?.runs)
      ? String(t('workbench.tools.summary.runsCount', { count: out.runs.length }))
      : '';
    return makeOutcome(target, badge);
  }

  if (toolName === 'browser_run_playbook') {
    const pbName =
      typeof out?.playbook_name === 'string' && out.playbook_name.trim()
        ? out.playbook_name.trim()
        : typeof inp?.playbook_id === 'string'
          ? inp.playbook_id.trim()
          : '';
    const stepsExecuted = typeof out?.steps_executed === 'number' ? out.steps_executed : 0;
    const badge = stepsExecuted > 0 ? String(t('workbench.tools.summary.stepsCount', { count: stepsExecuted })) : '';
    return makeOutcome(pbName, badge);
  }

  if (toolName === 'get_current_location') {
    const status = typeof out?.status === 'string' ? out.status : '';
    if (status === 'ok') {
      const city = typeof out?.city === 'string' ? out.city.trim() : '';
      const district = typeof out?.district === 'string' ? out.district.trim() : '';
      const region = typeof out?.region === 'string' ? out.region.trim() : '';
      const country = typeof out?.country === 'string' ? out.country.trim() : '';
      const label = [city || region || country, district && district !== city ? district : ''].filter(Boolean).join(' ');
      return makeOutcome(label, '');
    }
    if (status === 'permission_denied' || status === 'service_disabled') {
      return makeOutcome('', String(t('workbench.tools.summary.osPermissionDenied')));
    }
    return makeOutcome('', '');
  }

  if (toolName === 'browser_task') {
    let host = '';
    if (typeof inp?.url === 'string' && inp.url.trim()) {
      try {
        host = new URL(inp.url.trim()).hostname.replace(/^www\./i, '');
      } catch {
        host = inp.url.trim().slice(0, 32);
      }
    }
    const stepCount = typeof out?.step_count === 'number' ? out.step_count : undefined;
    const badge =
      stepCount && stepCount > 0
        ? String(t('workbench.builder.stepsCompleted', { count: stepCount }))
        : '';
    return makeOutcome(host, badge);
  }

  if (toolName === 'workbench_export_file') {
    const fileName =
      (typeof out?.fileName === 'string' && out.fileName) ||
      (typeof inp?.filename === 'string' && inp.filename) ||
      '';
    const rowCount = typeof out?.rowCount === 'number' ? out.rowCount : undefined;
    const sheetCount = typeof out?.sheetCount === 'number' ? out.sheetCount : undefined;
    const fmt = typeof out?.format === 'string' ? out.format.toUpperCase() : typeof inp?.format === 'string' ? inp.format.toUpperCase() : '';
    const badge =
      rowCount !== undefined
        ? String(t('workbench.tools.summary.rowsCount', { count: rowCount }))
        : sheetCount !== undefined
          ? String(t('workbench.tools.summary.sheetsCount', { count: sheetCount }))
          : fmt;
    return makeOutcome(fileName, badge);
  }

  if (out) {
    const datasetCount = Array.isArray(out.datasets)
      ? out.datasets.length
      : typeof out.dataset_count === 'number'
        ? out.dataset_count
        : undefined;
    if (datasetCount !== undefined) {
      return makeOutcome('', String(t('workbench.tools.summary.datasetsCount', { count: datasetCount })));
    }
  }

  return makeOutcome('', '');
}

/**
 * Extracts a brief human-readable parameter hint (e.g. filter/group fields) for expanded sub-steps.
 */
export function formatToolSubStepHint(toolName: string, input: unknown): string {
  const inp = asRecord(input);
  if (!inp) return '';
  if (toolName === 'workbench_query_dataset') {
    const fields: string[] = [];
    if (Array.isArray(inp.filters)) {
      for (const item of inp.filters) {
        const rec = asRecord(item);
        if (typeof rec?.field === 'string' && rec.field && !fields.includes(rec.field)) {
          fields.push(rec.field);
        }
      }
    }
    if (Array.isArray(inp.group_by)) {
      for (const field of inp.group_by) {
        if (typeof field === 'string' && field && !fields.includes(field)) {
          fields.push(field);
        }
      }
    }
    return fields.slice(0, 3).join(', ');
  }
  return '';
}
