import type { TFunction } from 'i18next';
import {
  Database,
  FileCode2,
  FileText,
  FolderSearch,
  GitBranch,
  HardDriveDownload,
  HardDriveUpload,
  HelpCircle,
  History,
  ListChecks,
  MousePointerClick,
  Rocket,
  Search,
  ShieldCheck,
  Sparkles,
  Table2,
  TableProperties,
  Wrench,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { createContext, useContext } from 'react';
import { resolveSeedLocalizedText, type SeedLocalizedText } from '../../../../shared/plugin-manifest';

const PluginToolDisplayNamesContext = createContext<Record<string, SeedLocalizedText> | undefined>(undefined);

/**
 * Provides localized `display_name` metadata declared by authorized plugins and built-in capabilities
 * so workbench tool timelines can show human-readable labels in the active UI language.
 */
export function PluginToolDisplayNamesProvider({
  displayNames,
  children,
}: {
  displayNames?: Record<string, SeedLocalizedText>;
  children: ReactNode;
}) {
  return (
    <PluginToolDisplayNamesContext.Provider value={displayNames}>
      {children}
    </PluginToolDisplayNamesContext.Provider>
  );
}

/**
 * Reads localized display names for dynamic plugin/capability agent tools from the host snapshot.
 */
export function usePluginToolDisplayNames(): Record<string, SeedLocalizedText> | undefined {
  return useContext(PluginToolDisplayNamesContext);
}

export type WorkbenchToolPresentation = {
  labelKey: string;
  icon: ReactNode;
};

type ToolEntry = {
  labelKey: string;
  icon: () => ReactNode;
};

const WORKBENCH_TOOL_TABLE: Record<string, ToolEntry> = {
  workbench_create_app: { labelKey: 'workbench.tools.createApp', icon: () => <Sparkles size={12} /> },
  workbench_inspect: { labelKey: 'workbench.tools.inspect', icon: () => <Search size={12} /> },
  workbench_write_staging: { labelKey: 'workbench.tools.writeStaging', icon: () => <FileCode2 size={12} /> },
  workbench_verify: { labelKey: 'workbench.tools.verify', icon: () => <ShieldCheck size={12} /> },
  workbench_publish: { labelKey: 'workbench.tools.publish', icon: () => <Rocket size={12} /> },
  workbench_git_log: { labelKey: 'workbench.tools.gitLog', icon: () => <History size={12} /> },
  workbench_git_diff: { labelKey: 'workbench.tools.gitDiff', icon: () => <GitBranch size={12} /> },
  workbench_git_revert: { labelKey: 'workbench.tools.gitRevert', icon: () => <History size={12} /> },
  workbench_list_local_file: { labelKey: 'workbench.tools.listAttachment', icon: () => <FolderSearch size={12} /> },
  workbench_read_local_file: { labelKey: 'workbench.tools.readAttachment', icon: () => <FileText size={12} /> },
  workbench_preview_dataset: { labelKey: 'workbench.tools.previewDataset', icon: () => <Database size={12} /> },
  workbench_query_dataset: { labelKey: 'workbench.tools.queryDataset', icon: () => <Database size={12} /> },
  workbench_list_actions: { labelKey: 'workbench.tools.listActions', icon: () => <ListChecks size={12} /> },
  workbench_invoke_action: { labelKey: 'workbench.tools.invokeAction', icon: () => <MousePointerClick size={12} /> },
  workbench_query_local_table: { labelKey: 'workbench.tools.queryLocalTable', icon: () => <Table2 size={12} /> },
  workbench_mutate_local_table: { labelKey: 'workbench.tools.mutateLocalTable', icon: () => <TableProperties size={12} /> },
  workbench_read_kv: { labelKey: 'workbench.tools.readKv', icon: () => <HardDriveDownload size={12} /> },
  workbench_write_kv: { labelKey: 'workbench.tools.writeKv', icon: () => <HardDriveUpload size={12} /> },
  ask_user: { labelKey: 'workbench.tools.askUser', icon: () => <HelpCircle size={12} /> },
};

/**
 * Resolves the i18n label key and icon for a built-in workbench or copilot tool.
 */
export function getWorkbenchToolPresentation(toolName: string): WorkbenchToolPresentation {
  const entry = WORKBENCH_TOOL_TABLE[toolName];
  if (!entry) {
    return { labelKey: '', icon: <Wrench size={12} /> };
  }
  return { labelKey: entry.labelKey, icon: entry.icon() };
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

/**
 * Produces structured target, right-aligned badge, and failure flag for a workbench tool call.
 */
export function summarizeWorkbenchToolOutcome(
  toolName: string,
  input: unknown,
  output: unknown,
  isRunning: boolean,
  isError: boolean,
  t: TFunction,
  options?: { datasetDisplayNames?: Record<string, string> },
): WorkbenchToolOutcomeSummary {
  const out = asRecord(output);
  const inp = asRecord(input);
  const datasetDisplayNames = options?.datasetDisplayNames;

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
    }
    return makeOutcome(target, '', isError);
  }

  if (toolName === 'workbench_write_staging') {
    const written = Array.isArray(out?.written)
      ? out.written.map(String)
      : inp?.files && typeof inp.files === 'object'
        ? Object.keys(inp.files as Record<string, unknown>)
        : [];
    return makeOutcome(written.join(', '), '');
  }

  if (toolName === 'workbench_verify') {
    if (out?.ok === true) {
      return makeOutcome('', typeof out.durationMs === 'number' ? `${out.durationMs}ms` : '');
    }
    const issuesCount = Array.isArray(out?.issues) ? out.issues.length : 0;
    const badge = issuesCount
      ? String(t('workbench.tools.summary.issuesToFix', { count: issuesCount }))
      : String(t('workbench.tools.summary.verifyFailed'));
    return makeOutcome('', badge, true);
  }

  if (toolName === 'workbench_publish') {
    if (out?.published === true) {
      return makeOutcome('', typeof out.bundleHash === 'string' ? `#${out.bundleHash.slice(0, 7)}` : 'HMR');
    }
    const verify = asRecord(out?.verify);
    const issuesCount = Array.isArray(verify?.issues) ? verify.issues.length : 0;
    const badge = issuesCount
      ? String(t('workbench.tools.summary.issuesToFix', { count: issuesCount }))
      : String(t('workbench.tools.summary.waitingFix'));
    return makeOutcome('', badge, true);
  }

  if (toolName === 'workbench_inspect') {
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
    const target =
      (typeof inp?.entryPath === 'string' && inp.entryPath) ||
      (typeof inp?.sheet === 'string' && inp.sheet) ||
      (typeof out?.name === 'string' && out.name) ||
      (typeof inp?.path === 'string' && inp.path) ||
      '';
    return makeOutcome(target, '');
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
