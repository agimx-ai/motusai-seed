import { defineTool, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

export type WorkbenchHostInvoker = (operation: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;

function formatToolJson(value: unknown): string {
  const raw = JSON.stringify(value, null, 2) ?? 'null';
  return raw.length > 24_000 ? `${raw.slice(0, 24_000)}\n...[truncated]` : raw;
}

/**
 * Builds the 11 dedicated build-time tools attached ONLY to the `workbench-build` profile.
 * Agents never get arbitrary shell/filesystem access; all mutations go through Staging -> Verify -> Publish,
 * staged uploaded files are inspected read-only via attachmentId, and enterprise datasets support bounded 5-row previews.
 */
export function buildWorkbenchBuildTools(
  invoke: WorkbenchHostInvoker,
  options?: { supportsImageInput?: boolean },
): ToolDefinition[] {
  const supportsImageInput = options?.supportsImageInput ?? true;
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
        'Scaffold a new workbench micro-app from one of the 4 verified templates (data-dashboard, crud-table, split-workspace, blank). ONLY call this when no active appId exists in context or the user explicitly asks to create an additional separate micro-app; when an active appId (even a newly scaffolded blank app) is already provided in context, NEVER call this tool — build directly into that active appId using workbench_write_staging (including updated meta.json).',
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
    defineTool({
      name: 'workbench_list_attachment',
      label: 'List Staged Attachment',
      description:
        'Inspect the index of a user-uploaded staged attachment (files inside a .zip archive, sheet names & column headers of an .xlsx workbook, or line/page summary of .docx/.pdf/large text files). Always use this before reading a .zip or .xlsx.',
      parameters: Type.Object({
        attachmentId: Type.String({ description: 'The attachment_id listed in [Attached workspace files ...].' }),
        path: Type.Optional(Type.String({ description: 'Optional relative folder prefix inside a .zip archive.' })),
        limit: Type.Optional(Type.Number({ description: 'Maximum entries to list for .zip archives (default 100, max 200).' })),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'attachment.list', ...params }, signal),
    }),
    defineTool({
      name: 'workbench_read_attachment',
      label: 'Read Staged Attachment',
      description:
        'Read bounded slices from a staged attachment: paginated text/code lines (for large text/.docx/.pdf or a file inside .zip), paginated rows from an .xlsx sheet, or an image inside a .zip archive (returned as native multimodal image when supported).',
      parameters: Type.Object({
        attachmentId: Type.String({ description: 'The attachment_id listed in [Attached workspace files ...].' }),
        path: Type.Optional(Type.String({ description: 'Relative file path inside a .zip archive (required for .zip).' })),
        sheet: Type.Optional(Type.String({ description: 'Worksheet name inside an .xlsx workbook (defaults to the first sheet).' })),
        offset: Type.Optional(Type.Number({ description: '0-based start line (text/.docx/.pdf/zip) or 0-based start data row (.xlsx).' })),
        limit: Type.Optional(Type.Number({ description: 'Max lines (default 200, max 400) or max .xlsx rows (default 50, max 100).' })),
      }),
      execute: async (_id, params, signal) => {
        const result = await invoke({ type: 'attachment.read', ...params }, signal);
        if (result && typeof result === 'object' && (result as { kind?: unknown }).kind === 'image') {
          const img = result as {
            attachmentId?: unknown;
            path?: unknown;
            mimeType?: unknown;
            data?: unknown;
            size?: unknown;
          };
          if (typeof img.data === 'string' && img.data && typeof img.mimeType === 'string' && img.mimeType) {
            const summary = {
              kind: 'image',
              attachmentId: img.attachmentId,
              path: img.path,
              mimeType: img.mimeType,
              size: img.size,
            };
            if (supportsImageInput) {
              return {
                content: [
                  { type: 'text' as const, text: formatToolJson(summary) },
                  { type: 'image' as const, data: img.data, mimeType: img.mimeType },
                ],
                details: summary,
              };
            }
            return {
              content: [
                {
                  type: 'text' as const,
                  text: formatToolJson({
                    kind: 'image_unsupported',
                    attachmentId: img.attachmentId,
                    path: img.path,
                    mimeType: img.mimeType,
                    size: img.size,
                    message: 'The currently selected model does not support multimodal image input.',
                  }),
                },
              ],
              details: summary,
            };
          }
        }
        return {
          content: [{ type: 'text' as const, text: formatToolJson(result) }],
          details: result,
        };
      },
    }),
    defineTool({
      name: 'workbench_preview_dataset',
      label: 'Preview Enterprise Dataset',
      description:
        'Fetch a bounded read-only sample (up to 5 real rows) from an authorized enterprise dataset to inspect actual value formats, enums, date strings, and numeric units before writing useDatasetQuery UI code.',
      parameters: Type.Object({
        datasetId: Type.String({ description: 'Dataset ID from [Referenced live enterprise datasets] or _runtime/data-catalog.md.' }),
        limit: Type.Optional(Type.Number({ description: 'Sample rows to inspect (1-5, default 5).' })),
        select: Type.Optional(Type.Array(Type.String(), { description: 'Optional subset of field names to project.' })),
        filters: Type.Optional(
          Type.Array(
            Type.Object({
              field: Type.String(),
              op: Type.String(),
              value: Type.Any(),
            }),
          ),
        ),
        sort: Type.Optional(
          Type.Array(
            Type.Object({
              field: Type.String(),
              direction: Type.Optional(Type.Union([Type.Literal('asc'), Type.Literal('desc')])),
            }),
          ),
        ),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'dataset.preview', ...params }, signal),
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
