import { defineTool, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

export type WorkbenchHostInvoker = (operation: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;

function formatToolJson(value: unknown): string {
  const raw = JSON.stringify(value, null, 2) ?? 'null';
  return raw.length > 24_000 ? `${raw.slice(0, 24_000)}\n...[truncated]` : raw;
}

/**
 * Builds the 8 dedicated build-time tools attached ONLY to the `workbench-build` profile.
 * Agents never get arbitrary shell/filesystem access; all mutations go through Staging -> Verify -> Publish.
 */
export function buildWorkbenchBuildTools(invoke: WorkbenchHostInvoker): ToolDefinition[] {
  const callTool = async (operation: Record<string, unknown>, signal?: AbortSignal) => {
    const result = await invoke(operation, signal);
    return {
      content: [{ type: 'text' as const, text: formatToolJson(result) }],
      details: result,
    };
  };

  return [
    defineTool({
      name: 'workbench_create_app',
      label: 'Create Workbench App',
      description:
        'Scaffold a new workbench micro-app from one of the 4 verified templates (data-dashboard, crud-table, split-workspace, blank). Always start new apps with this tool.',
      parameters: Type.Object({
        id: Type.String({ description: 'Lowercase kebab-case app id, e.g. workshop-quality-daily.' }),
        name: Type.String({ description: 'Human-readable display name for the app.' }),
        description: Type.Optional(Type.String({ description: 'Brief description of the app purpose.' })),
        icon: Type.Optional(Type.String({ description: 'Lucide icon name in kebab-case, e.g. bar-chart-3.' })),
        template: Type.Optional(
          Type.Union([
            Type.Literal('data-dashboard'),
            Type.Literal('crud-table'),
            Type.Literal('split-workspace'),
            Type.Literal('blank'),
          ]),
        ),
        datasets: Type.Optional(Type.Array(Type.String())),
        capabilities: Type.Optional(Type.Array(Type.String())),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'app.create', ...params }, signal),
    }),
    defineTool({
      name: 'workbench_inspect',
      label: 'Inspect Workbench App',
      description:
        'Read workbench.json, current app source files, SQLite DDL + masked sample rows, recent git commits, lastRuntimeError, and optionally _runtime/data-catalog.md and _runtime/ui-catalog.md.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        includeCatalog: Type.Optional(Type.Boolean()),
        includeUiCatalog: Type.Optional(Type.Boolean()),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'app.inspect', ...params }, signal),
    }),
    defineTool({
      name: 'workbench_write_staging',
      label: 'Write Workbench Staging Files',
      description:
        'Write incremental source edits (App.tsx, schema.ts, meta.json, components/*.tsx) into .staging/<appId>/. Automatically compiles and hot-reloads a live sandbox preview on every valid call (zero Git commits). For new apps, ALWAYS call this in 2-3 incremental stages (Stage 1: App.tsx shell + first real component + lightweight <section data-section="..."> stubs for remaining components/*.tsx; Stage 2+: replace stubs with full implementations) so the live UI grows piece by piece.',
      parameters: Type.Object({
        appId: Type.String(),
        files: Type.Record(Type.String(), Type.String(), {
          description:
            'Map of relative file path (e.g. "App.tsx", "schema.ts", "components/MetricsSection.tsx") to full file contents.',
        }),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'staging.write', appId: params.appId, files: params.files }, signal),
    }),
    defineTool({
      name: 'workbench_verify',
      label: 'Verify & Compile Workbench App',
      description:
        'Run meta validation, security/cache_policy static checks, TypeScript typecheck, esbuild bundling, Tailwind CSS build, and SQLite schema diff on staging before publishing.',
      parameters: Type.Object({
        appId: Type.String(),
        runTypecheck: Type.Optional(Type.Boolean()),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'app.verify', appId: params.appId, target: 'staging', runTypecheck: params.runTypecheck ?? true }, signal),
    }),
    defineTool({
      name: 'workbench_publish',
      label: 'Publish Workbench App',
      description:
        'Verify staging, back up SQLite on schema change, apply safe migrations, atomically publish apps/<appId>/, create a Git commit, and push HMR to the live sandbox iframe.',
      parameters: Type.Object({
        appId: Type.String(),
        commitMessage: Type.Optional(Type.String()),
        userIntent: Type.Optional(Type.String()),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'app.publish', ...params }, signal),
    }),
    defineTool({
      name: 'workbench_git_log',
      label: 'Workbench Git Log',
      description: 'List recent Git commits for the workbench or a specific app.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        limit: Type.Optional(Type.Number()),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'git.log', ...params }, signal),
    }),
    defineTool({
      name: 'workbench_git_diff',
      label: 'Workbench Git Diff',
      description: 'Compare current published source files of an app against a commit OID.',
      parameters: Type.Object({
        appId: Type.String(),
        oid: Type.Optional(Type.String()),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'git.diff', ...params }, signal),
    }),
    defineTool({
      name: 'workbench_git_revert',
      label: 'Revert Workbench App Code',
      description: 'Restore an app source tree to a previous commit OID while preserving local SQLite data.',
      parameters: Type.Object({
        appId: Type.String(),
        oid: Type.String(),
        restoreData: Type.Optional(Type.Boolean()),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'git.revert', ...params }, signal),
    }),
  ];
}

export function formatWorkbenchLiveContext(inspection: {
  manifest?: { activeAppId?: string; apps?: Array<{ id: string; name: string }> };
  app?: {
    appId: string;
    files: Record<string, string>;
    ddl: string[];
    samples: Record<string, Array<Record<string, unknown>>>;
    commits: Array<{ oid: string; message: string }>;
    lastRuntimeError?: { message: string; stack?: string; timestamp: string };
  } | null;
  dataCatalogMd?: string;
  uiCatalogMd?: string;
}): string {
  const parts: string[] = ['## Workbench Live Context'];
  const appsList = inspection.manifest?.apps?.map((a) => `${a.id} (${a.name})`).join(', ') || '(none)';
  parts.push(`- Installed Workbench Apps: ${appsList}`);
  parts.push(`- Active App ID: ${inspection.manifest?.activeAppId || '(none)'}`);
  if (inspection.app) {
    parts.push(`- Active App Files: ${Object.keys(inspection.app.files).join(', ') || '(none)'}`);
    if (inspection.app.ddl.length) {
      parts.push(`### Current SQLite DDL\n\`\`\`sql\n${inspection.app.ddl.join('\n')}\n\`\`\``);
    }
    const sampleKeys = Object.keys(inspection.app.samples);
    if (sampleKeys.length) {
      parts.push(`### SQLite Masked Samples (up to 3 rows/table)\n\`\`\`json\n${JSON.stringify(inspection.app.samples, null, 2).slice(0, 3000)}\n\`\`\``);
    }
    if (inspection.app.commits.length) {
      parts.push(
        `### Recent Git Commits\n${inspection.app.commits
          .slice(0, 5)
          .map((c) => `- ${c.oid.slice(0, 7)} ${c.message.split('\n')[0]}`)
          .join('\n')}`,
      );
    }
    if (inspection.app.lastRuntimeError) {
      parts.push(
        `### Last Sandbox Runtime Error (${inspection.app.lastRuntimeError.timestamp})\n${inspection.app.lastRuntimeError.message}\n${inspection.app.lastRuntimeError.stack ?? ''}`,
      );
    }
  }
  if (inspection.dataCatalogMd) {
    parts.push(`### Authorized Data Catalog\n${inspection.dataCatalogMd.slice(0, 4000)}`);
  }
  if (inspection.uiCatalogMd) {
    parts.push(inspection.uiCatalogMd.slice(0, 2000));
  }
  return parts.join('\n\n');
}
