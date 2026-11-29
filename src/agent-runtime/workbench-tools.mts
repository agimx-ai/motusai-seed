import { defineTool, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type {
  BuiltinAgentQuestionAnswer,
  BuiltinAgentQuestionItem,
} from '../shared/agent-runtime.js';

export type WorkbenchHostInvoker = (operation: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;

export type InteractiveQuestionHandler = (
  request: { title?: string; questions: BuiltinAgentQuestionItem[]; toolCallId?: string },
  signal?: AbortSignal,
) => Promise<BuiltinAgentQuestionAnswer>;

function formatToolJson(value: unknown): string {
  const raw = JSON.stringify(value, null, 2) ?? 'null';
  return raw.length > 24_000 ? `${raw.slice(0, 24_000)}\n...[truncated]` : raw;
}

/**
 * Shared interactive clarification tool (`ask_user`) attached to both Edit (`workbench-build`)
 * and Business Copilot (`workbench-copilot`) profiles when interactive questions are enabled.
 */
export function buildInteractiveQuestionTool(askUser: InteractiveQuestionHandler): ToolDefinition {
  return defineTool({
    name: 'ask_user',
    label: 'Ask User',
    description:
      'Ask the user 1-3 concise multiple-choice clarification questions when a request is genuinely ambiguous and the missing decision meaningfully changes the outcome (scope, primary columns/metrics, dataset binding, workflow, or confirming an irreversible action). Put the recommended option first. Skip calling this tool when intent is already clear.',
    parameters: Type.Object({
      title: Type.Optional(
        Type.String({ description: 'Optional brief heading for the clarification card, e.g. 确认构建细节.' }),
      ),
      questions: Type.Array(
        Type.Object({
          id: Type.Optional(Type.String({ description: 'Short stable identifier like q1.' })),
          question: Type.String({ description: 'Clear single question in the user language.' }),
          multi_select: Type.Optional(
            Type.Boolean({ description: 'Set true if the user can select multiple options.' }),
          ),
          allow_other: Type.Optional(
            Type.Boolean({ description: 'Whether to allow a free-text custom answer (default true).' }),
          ),
          options: Type.Array(
            Type.Object({
              label: Type.String({ description: 'Concise option label; put recommended choice first.' }),
              description: Type.Optional(Type.String({ description: 'Optional brief explanation of this choice.' })),
            }),
            { minItems: 2, maxItems: 6 },
          ),
        }),
        { minItems: 1, maxItems: 3 },
      ),
    }),
    execute: async (toolCallId, params, signal) => {
      const title = typeof params.title === 'string' && params.title.trim() ? params.title.trim() : undefined;
      const normalized: BuiltinAgentQuestionItem[] = [];
      for (const [idx, raw] of (params.questions ?? []).slice(0, 3).entries()) {
        const questionText = typeof raw.question === 'string' ? raw.question.trim() : '';
        if (!questionText) continue;
        const options = (raw.options ?? [])
          .map((opt) => ({
            label: typeof opt.label === 'string' ? opt.label.trim() : '',
            ...(typeof opt.description === 'string' && opt.description.trim()
              ? { description: opt.description.trim() }
              : {}),
          }))
          .filter((opt) => Boolean(opt.label));
        if (options.length < 2) {
          throw new Error(`Question "${questionText}" must include at least 2 non-empty options.`);
        }
        normalized.push({
          id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : `q${idx + 1}`,
          question: questionText,
          ...(raw.multi_select ? { multi_select: true } : {}),
          allow_other: raw.allow_other !== false,
          options,
        });
      }
      if (!normalized.length) {
        throw new Error('ask_user requires at least one valid question with options.');
      }

      const answer = await askUser(
        {
          ...(title ? { title } : {}),
          questions: normalized,
          toolCallId,
        },
        signal,
      );
      const payload = {
        status: answer.skipped ? 'skipped' : 'answered',
        question_id: answer.question_id,
        answers: answer.answers,
      };
      return {
        content: [{ type: 'text' as const, text: formatToolJson(payload) }],
        details: payload,
      };
    },
  });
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

/**
 * Builds operational + analytical tools attached ONLY to the `workbench-copilot` profile.
 * Strictly excludes any source code mutation, build, publish, or git rollback tools.
 */
export function buildWorkbenchCopilotTools(
  invoke: WorkbenchHostInvoker,
  options?: { supportsImageInput?: boolean; appId?: string },
): ToolDefinition[] {
  const supportsImageInput = options?.supportsImageInput ?? true;
  const boundAppId = options?.appId?.trim() || '';
  const resolveAppId = (explicit?: string) => (explicit?.trim() || boundAppId);
  const callTool = async (operation: Record<string, unknown>, signal?: AbortSignal) => {
    const result = await invoke(operation, signal);
    return {
      content: [{ type: 'text' as const, text: formatToolJson(result) }],
      details: result,
    };
  };

  return [
    defineTool({
      name: 'workbench_list_actions',
      label: 'List Workbench Actions & Live Context',
      description:
        'Read the active workbench micro-app registered UI actions (`useWorkbenchAction`) and current live screen context (`useWorkbenchContext`, such as active filters or draft counters). Call this before invoking actions.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'copilot.state.get', appId: resolveAppId(params.appId) }, signal),
    }),
    defineTool({
      name: 'workbench_invoke_action',
      label: 'Invoke Workbench UI Action',
      description:
        'Execute a semantic business action registered by the open workbench micro-app (such as setting filters, batch filling demand drafts from an uploaded spreadsheet, copying last month data, or saving drafts) so UI state updates identically to human interaction.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        action: Type.String({ description: 'Registered action name from workbench_list_actions.' }),
        args: Type.Optional(Type.Record(Type.String(), Type.Any())),
      }),
      execute: async (_id, params, signal) =>
        callTool(
          {
            type: 'copilot.action.invoke',
            appId: resolveAppId(params.appId),
            action: params.action,
            ...(params.args ? { args: params.args } : {}),
          },
          signal,
        ),
    }),
    defineTool({
      name: 'workbench_query_dataset',
      label: 'Query Enterprise Dataset',
      description:
        'Run read-only structured queries and aggregations (`filters`, `group_by`, `metrics`, `sort`, `page`, `page_size`) against authorized enterprise datasets to answer analytical questions or inspect metrics.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        datasetId: Type.String({ description: 'Dataset ID from Authorized Data Catalog or @[dataset] mention.' }),
        select: Type.Optional(Type.Array(Type.String())),
        filters: Type.Optional(
          Type.Array(
            Type.Object({
              field: Type.String(),
              op: Type.String(),
              value: Type.Any(),
            }),
          ),
        ),
        group_by: Type.Optional(Type.Array(Type.String())),
        metrics: Type.Optional(
          Type.Array(
            Type.Object({
              as: Type.String(),
              fn: Type.Union([
                Type.Literal('count'),
                Type.Literal('sum'),
                Type.Literal('avg'),
                Type.Literal('min'),
                Type.Literal('max'),
              ]),
              field: Type.Optional(Type.String()),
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
        page: Type.Optional(Type.Number()),
        page_size: Type.Optional(Type.Number({ description: 'Rows per page (1-200, default 50).' })),
      }),
      execute: async (_id, params, signal) => {
        const { appId, datasetId, ...query } = params;
        return callTool(
          {
            type: 'dataset.query',
            appId: resolveAppId(appId) || 'builtin.copilot',
            datasetId,
            query,
          },
          signal,
        );
      },
    }),
    defineTool({
      name: 'workbench_query_local_table',
      label: 'Query Local SQLite Table',
      description: 'Read rows from a local SQLite table defined by the current micro-app schema.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        table: Type.String(),
        where: Type.Optional(Type.Record(Type.String(), Type.Any())),
        orderBy: Type.Optional(Type.String()),
        desc: Type.Optional(Type.Boolean()),
        limit: Type.Optional(Type.Number()),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'db.query', ...params, appId: resolveAppId(params.appId) }, signal),
    }),
    defineTool({
      name: 'workbench_mutate_local_table',
      label: 'Mutate Local SQLite Table',
      description:
        'Insert, update, or delete a row in the current micro-app local SQLite table (only use when the app does not expose a higher-level UI action via workbench_list_actions). Never store no_store enterprise datasets here.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        op: Type.Union([Type.Literal('insert'), Type.Literal('update'), Type.Literal('delete')]),
        table: Type.String(),
        row: Type.Optional(Type.Record(Type.String(), Type.Any())),
        id: Type.Optional(Type.Union([Type.String(), Type.Number()])),
        patch: Type.Optional(Type.Record(Type.String(), Type.Any())),
      }),
      execute: async (_id, params, signal) => {
        const appId = resolveAppId(params.appId);
        if (params.op === 'insert') {
          return callTool({ type: 'db.insert', appId, table: params.table, row: params.row ?? {} }, signal);
        }
        if (params.op === 'update') {
          return callTool(
            { type: 'db.update', appId, table: params.table, id: params.id ?? '', patch: params.patch ?? {} },
            signal,
          );
        }
        return callTool({ type: 'db.delete', appId, table: params.table, id: params.id ?? '' }, signal);
      },
    }),
    defineTool({
      name: 'workbench_read_kv',
      label: 'Read App KV State',
      description: 'Read persisted KV state (such as saved drafts or user settings) for the current micro-app.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        key: Type.String(),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'kv.get', appId: resolveAppId(params.appId), key: params.key }, signal),
    }),
    defineTool({
      name: 'workbench_write_kv',
      label: 'Write App KV State',
      description:
        'Write persisted KV state for the current micro-app (fallback only when no higher-level UI action is available). Automatically notifies the open app UI to refresh.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        key: Type.String(),
        value: Type.Any(),
      }),
      execute: async (_id, params, signal) =>
        callTool({ type: 'kv.set', appId: resolveAppId(params.appId), key: params.key, value: params.value }, signal),
    }),
    defineTool({
      name: 'workbench_list_attachment',
      label: 'List Staged Attachment',
      description:
        'Inspect the index of a user-uploaded staged attachment (.xlsx sheets/columns, .zip files, or .docx/.pdf summary). Always call this before reading a .xlsx or .zip.',
      parameters: Type.Object({
        attachmentId: Type.String(),
        path: Type.Optional(Type.String()),
        limit: Type.Optional(Type.Number()),
      }),
      execute: async (_id, params, signal) => callTool({ type: 'attachment.list', ...params }, signal),
    }),
    defineTool({
      name: 'workbench_read_attachment',
      label: 'Read Staged Attachment',
      description:
        'Read paginated rows from an .xlsx worksheet, paginated text lines from .csv/.txt/.docx/.pdf/zip, or an image inside a .zip archive.',
      parameters: Type.Object({
        attachmentId: Type.String(),
        path: Type.Optional(Type.String()),
        sheet: Type.Optional(Type.String()),
        offset: Type.Optional(Type.Number()),
        limit: Type.Optional(Type.Number()),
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
  ];
}

export function formatWorkbenchCopilotContext(input: {
  appId?: string;
  manifest?: { activeAppId?: string; apps?: Array<{ id: string; name: string }> };
  app?: {
    appId: string;
    files?: Record<string, string>;
    ddl?: string[];
  } | null;
  copilotState?: {
    actions?: Array<{ name: string; description: string; parameters?: Record<string, unknown> }>;
    context?: Record<string, unknown>;
  } | null;
  dataCatalogMd?: string;
}): string {
  const parts: string[] = ['## Workbench Copilot Runtime Context'];
  const appId = input.appId || input.app?.appId || input.manifest?.activeAppId || '';
  const appEntry = input.manifest?.apps?.find((a) => a.id === appId);
  if (appId) {
    parts.push(`- Active App: ${appEntry ? `${appEntry.name} (${appId})` : appId}`);
  }
  const metaJson = input.app?.files?.['meta.json'];
  if (metaJson) {
    try {
      const parsed = JSON.parse(metaJson) as { description?: string; datasets?: string[] };
      if (parsed.description) parts.push(`- App Purpose: ${parsed.description}`);
      if (Array.isArray(parsed.datasets) && parsed.datasets.length) {
        parts.push(`- Bound Datasets: ${parsed.datasets.join(', ')}`);
      }
    } catch {
      // Ignore malformed meta.json.
    }
  }
  if (input.copilotState?.actions?.length) {
    parts.push(
      `### Registered UI Actions\n${input.copilotState.actions
        .map(
          (a) =>
            `- \`${a.name}\`: ${a.description}${a.parameters ? ` | params: ${JSON.stringify(a.parameters)}` : ''}`,
        )
        .join('\n')}`,
    );
  } else {
    parts.push('### Registered UI Actions\n- (None registered; inspect DDL/KV or query datasets directly.)');
  }
  if (input.copilotState?.context && Object.keys(input.copilotState.context).length > 0) {
    parts.push(
      `### Live UI Context\n\`\`\`json\n${JSON.stringify(input.copilotState.context, null, 2).slice(0, 3000)}\n\`\`\``,
    );
  }
  if (input.app?.ddl?.length) {
    parts.push(`### Local SQLite DDL\n\`\`\`sql\n${input.app.ddl.join('\n')}\n\`\`\``);
  }
  if (input.dataCatalogMd) {
    parts.push(`### Authorized Data Catalog\n${input.dataCatalogMd.slice(0, 5000)}`);
  }
  return parts.join('\n\n');
}
