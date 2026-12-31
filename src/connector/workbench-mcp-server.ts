import { createMcpHandler, fromJsonSchema, McpServer } from '@modelcontextprotocol/server';
import type { WorkbenchExternalDebugSource } from '../shared/workbench';

export type WorkbenchMcpInvoker = (
  operation: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<unknown>;

const ACRONYM_WORDS = new Set(['cli', 'mcp', 'ide', 'ai', 'sdk', 'ui']);

/**
 * Formats an arbitrary MCP client identifier into a human-readable display label
 * without hardcoding a closed list of client products.
 */
export function formatExternalDebugClientLabel(rawName: string): string {
  const trimmed = rawName.trim();
  if (!trimmed) return '';
  // Preserve names that already use spaces or intentional mixed case (e.g. "Claude Code", "Codex").
  const formatted = /[\sA-Z]/.test(trimmed)
    ? trimmed
    : trimmed
        .split(/[-_./]+/)
        .filter(Boolean)
        .map((word) => {
          const lower = word.toLowerCase();
          if (ACRONYM_WORDS.has(lower)) return lower.toUpperCase();
          return `${lower.charAt(0).toUpperCase()}${lower.slice(1)}`;
        })
        .join(' ');
  const cleaned = formatted.replace(/(?:[\s._-]+mcp(?:[\s._-]+(?:client|host|bridge))?)$/i, '').trim();
  return cleaned || formatted;
}

/**
 * Resolves dynamic caller identity from MCP initialize `clientInfo` or optional headers.
 */
export function resolveExternalDebugSource(
  clientInfo?: { name?: string; version?: string },
  headers?: Headers,
): WorkbenchExternalDebugSource {
  const headerName = headers?.get('x-seed-client-name')?.trim();
  const headerLabel = headers?.get('x-seed-client-label')?.trim();
  const rawName = headerName || clientInfo?.name?.trim() || '';
  const label = headerLabel || (rawName ? formatExternalDebugClientLabel(rawName) : '');
  const version = headers?.get('x-seed-client-version')?.trim() || clientInfo?.version?.trim() || '';
  return {
    ...(rawName ? { id: rawName } : {}),
    ...(label ? { label } : {}),
    ...(version ? { version } : {}),
    transport: 'mcp',
  };
}

type McpToolDef = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  readOnlyHint: boolean;
  destructiveHint: boolean;
  execute: (
    args: Record<string, unknown>,
    signal?: AbortSignal,
    source?: WorkbenchExternalDebugSource,
  ) => Promise<{
    content: Array<
      | { type: 'text'; text: string }
      | { type: 'image'; data: string; mimeType: string }
    >;
    isError?: boolean;
  }>;
};

function textResult(value: unknown) {
  return {
    content: [
      {
        type: 'text' as const,
        text: typeof value === 'string' ? value : JSON.stringify(value ?? null, null, 2),
      },
    ],
  };
}

function buildWorkbenchMcpToolDefs(invokeWorkbench: WorkbenchMcpInvoker): McpToolDef[] {
  return [
    {
      name: 'seed_workbench_list',
      title: 'List Workbench Apps',
      description:
        'List all workbench micro-apps in MotusAI Seed along with activeAppId, rootDir, and cloud binding summaries.',
      inputSchema: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
      readOnlyHint: true,
      destructiveHint: false,
      execute: async (_args, signal) => textResult(await invokeWorkbench({ type: 'dev.list_apps' }, signal)),
    },
    {
      name: 'seed_workbench_create',
      title: 'Create & Open Workbench App',
      description:
        'Create a new workbench micro-app from a built-in template and immediately open its `.staging/<appId>` workspace with live HMR watching enabled.',
      inputSchema: {
        type: 'object',
        required: ['id', 'name'],
        properties: {
          id: {
            type: 'string',
            pattern: '^[a-z][a-z0-9-]{1,47}$',
            description: 'Lowercase app slug, 2-48 chars, e.g. "production-board".',
          },
          name: { type: 'string', description: 'Human-readable Chinese or English title.' },
          description: { type: 'string' },
          icon: { type: 'string', description: 'Optional Lucide icon name in kebab-case, e.g. "layout-dashboard".' },
          template: {
            type: 'string',
            enum: ['blank', 'crud-table', 'data-dashboard', 'split-workspace'],
          },
          datasets: { type: 'array', items: { type: 'string' } },
          capabilities: { type: 'array', items: { type: 'string' } },
        },
        additionalProperties: false,
      },
      readOnlyHint: false,
      destructiveHint: false,
      execute: async (args, signal, source) =>
        textResult(
          await invokeWorkbench(
            { type: 'dev.create_and_open', ...args, ...(source ? { source } : {}) },
            signal,
          ),
        ),
    },
    {
      name: 'seed_workbench_open_workspace',
      title: 'Open Workbench Staging Workspace',
      description:
        'Prepare `.staging/<appId>` and `_runtime/*.d.ts`, start debounced file watching for instant live HMR preview in Seed, and return absolute paths (`stagingDir`, `publishedDir`, `runtimeDir`, `tsconfigPath`) so you can edit source files directly with native file tools.',
      inputSchema: {
        type: 'object',
        required: ['appId'],
        properties: {
          appId: { type: 'string', description: 'Target workbench appId.' },
          watch: { type: 'boolean', description: 'Enable live file watcher on `.staging/<appId>` (default true).' },
          focus: { type: 'boolean', description: 'Switch the Seed preview window to this workbench (default true).' },
        },
        additionalProperties: false,
      },
      readOnlyHint: false,
      destructiveHint: false,
      execute: async (args, signal, source) =>
        textResult(
          await invokeWorkbench(
            { type: 'dev.open_workspace', ...args, ...(source ? { source } : {}) },
            signal,
          ),
        ),
    },
    {
      name: 'seed_workbench_close_workspace',
      title: 'Stop Watching & Close Debug Session',
      description:
        'Stop live file watching for `.staging/<appId>` and dismiss the external debug status banner inside Seed, while keeping all edited `.staging` draft files intact on disk. Call this when finishing a draft without publishing yet or when the user asks to stop debugging.',
      inputSchema: {
        type: 'object',
        properties: {
          appId: {
            type: 'string',
            description: 'Optional workbench appId to stop debugging. Omit to close all active debug sessions.',
          },
        },
        additionalProperties: false,
      },
      readOnlyHint: false,
      destructiveHint: false,
      execute: async (args, signal) => {
        const appId = typeof args.appId === 'string' && args.appId.trim() ? args.appId.trim() : undefined;
        return textResult(
          await invokeWorkbench(
            appId ? { type: 'dev.close_workspace', appId } : { type: 'dev.close_workspace' },
            signal,
          ),
        );
      },
    },
    {
      name: 'seed_workbench_catalog',
      title: 'Get Enterprise Data & Edge Catalog',
      description:
        'Retrieve the compact authorized enterprise Data Catalog (`dataCatalogMd` with Entity Relations) and Edge Managed Collections & Cloud Functions (`edgeCatalog`). Pass optional `keyword` to filter enterprise datasets.',
      inputSchema: {
        type: 'object',
        properties: {
          appId: { type: 'string', description: 'Optional workbench appId for workbench-scoped tables & priority datasets.' },
          keyword: { type: 'string', description: 'Optional keyword to filter enterprise datasets.' },
        },
        additionalProperties: false,
      },
      readOnlyHint: true,
      destructiveHint: false,
      execute: async (args, signal) =>
        textResult(await invokeWorkbench({ type: 'dev.catalog', ...args }, signal)),
    },
    {
      name: 'seed_workbench_preview_dataset',
      title: 'Preview Enterprise Dataset Sample',
      description:
        'Preview up to 5 real sample rows and exact column names/value formats from an authorized read-only enterprise dataset before referencing it in code.',
      inputSchema: {
        type: 'object',
        required: ['datasetId'],
        properties: {
          datasetId: { type: 'string' },
          limit: { type: 'number', minimum: 1, maximum: 5 },
          select: { type: 'array', items: { type: 'string' } },
          filters: {
            type: 'array',
            items: {
              type: 'object',
              required: ['field', 'op'],
              properties: {
                field: { type: 'string' },
                op: { type: 'string' },
                value: {},
              },
            },
          },
          sort: {
            type: 'array',
            items: {
              type: 'object',
              required: ['field'],
              properties: {
                field: { type: 'string' },
                direction: { type: 'string', enum: ['asc', 'desc'] },
              },
            },
          },
        },
        additionalProperties: false,
      },
      readOnlyHint: true,
      destructiveHint: false,
      execute: async (args, signal) =>
        textResult(await invokeWorkbench({ type: 'dataset.preview', ...args }, signal)),
    },
    {
      name: 'seed_workbench_sync_collection',
      title: 'Sync Managed Edge Collection Schema',
      description:
        'Create or evolve an Edge PostgreSQL Managed Collection (`app_data.*`) bound to this workbench. Supports `dry_run` preview and non-destructive migrations. Destructive schema changes are blocked in external MCP mode and must be confirmed inside Seed.',
      inputSchema: {
        type: 'object',
        required: ['appId', 'name', 'display_name', 'fields'],
        properties: {
          appId: { type: 'string' },
          name: { type: 'string', description: 'Snake_case collection name, e.g. production_tasks.' },
          display_name: { type: 'string' },
          description: { type: 'string' },
          fields: {
            type: 'array',
            minItems: 1,
            items: {
              type: 'object',
              required: ['name', 'type'],
              properties: {
                name: { type: 'string' },
                label: { type: 'string' },
                type: {
                  type: 'string',
                  enum: [
                    'string',
                    'text',
                    'integer',
                    'number',
                    'decimal',
                    'boolean',
                    'date',
                    'datetime',
                    'enum',
                    'json',
                    'file',
                    'user_ref',
                    'relation',
                  ],
                },
                nullable: { type: 'boolean' },
                is_unique: { type: 'boolean' },
                is_indexed: { type: 'boolean' },
                default_value: {},
                enum_values: { type: ['array', 'null'], items: { type: 'string' } },
                validation: { type: ['object', 'null'] },
                readonly_for_non_admin: { type: 'boolean' },
              },
            },
          },
          unique_keys: { type: 'array', items: { type: 'array', items: { type: 'string' } } },
          enable_realtime: { type: 'boolean' },
          enable_soft_delete: { type: 'boolean' },
          dry_run: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      readOnlyHint: false,
      destructiveHint: false,
      execute: async (args, signal) => {
        if ((args as { confirm_destructive?: unknown }).confirm_destructive === true) {
          throw Object.assign(
            new Error('External MCP cannot bypass destructive schema change confirmation.'),
            { code: 'destructive_schema_blocked' },
          );
        }
        const { appId, ...spec } = args;
        return textResult(
          await invokeWorkbench({ type: 'collection.sync', appId, spec: { ...spec, confirm_destructive: false } }, signal),
        );
      },
    },
    {
      name: 'seed_workbench_get_function',
      title: 'Inspect Edge Cloud Function',
      description:
        'Read the latest TypeScript source files (`source_files`), `entry_file`, `manifest_json`, and `editable` flag for a Cloud Function before modifying it. Pass `summary_only: true` when you only need manifest & file line stats.',
      inputSchema: {
        type: 'object',
        required: ['appId', 'key'],
        properties: {
          appId: { type: 'string' },
          key: { type: 'string' },
          summary_only: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      readOnlyHint: true,
      destructiveHint: false,
      execute: async (args, signal) =>
        textResult(
          await invokeWorkbench(
            {
              type: 'function.get',
              appId: args.appId,
              key: args.key,
              ...(typeof args.summary_only === 'boolean' ? { summaryOnly: args.summary_only } : {}),
            },
            signal,
          ),
        ),
    },
    {
      name: 'seed_workbench_sync_function',
      title: 'Deploy Workbench Cloud Function',
      description:
        'Compile and deploy a TypeScript Cloud Function extension bundle (`defineEdgeExtension` from `@motus-ai/edge-function-sdk`) for this workbench, and mirror deployed `.ts` files + `function.json` into `.staging/<appId>/functions/<slug>/` (automatically typechecked by `seed_workbench_verify`, ignored by browser bundle, and tracked by Git/`.seedapp`/Fork). Supports `ctx.items`, `ctx.datasets`, `ctx.excel`, `ctx.files`, `ctx.cache`, `ctx.http`, `ctx.directory`, `ctx.badge`, `ctx.notify` (recipients required via `userIds` or `touser`/`userid_list`), and `ctx.ai` (`embed`, `rerank`, `generateText`, `generateObject` via org models when Edge admin enables the function `ai` permission). Pass `source_files` OR write multi-file `.ts` modules under `.staging/<appId>/functions/<slug>/` and pass `source_dir` (defaults to `functions/<slug>`; `function.json` provides defaults and is excluded from `source_files`).',
      inputSchema: {
        type: 'object',
        required: ['appId', 'key', 'name'],
        properties: {
          appId: { type: 'string' },
          key: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          entry_file: { type: 'string' },
          source_files: { type: 'object', additionalProperties: { type: 'string' } },
          source_dir: { type: 'string' },
          execution_mode: { type: 'string', enum: ['sync', 'async'] },
          concurrency_mode: { type: 'string', enum: ['unlimited', 'single_flight'] },
          expose_as_agent_tool: { type: 'boolean' },
          enabled: { type: 'boolean' },
          changelog: { type: 'string' },
        },
        additionalProperties: false,
      },
      readOnlyHint: false,
      destructiveHint: false,
      execute: async (args, signal) => {
        const { appId, key, source_dir, ...spec } = args;
        return textResult(
          await invokeWorkbench(
            {
              type: 'function.sync',
              appId,
              key,
              spec,
              ...(typeof source_dir === 'string' && source_dir ? { sourceDir: source_dir } : {}),
            },
            signal,
          ),
        );
      },
    },
    {
      name: 'seed_workbench_delete_function',
      title: 'Delete Workbench Cloud Function',
      description: 'Delete an owned workbench-scoped Cloud Function.',
      inputSchema: {
        type: 'object',
        required: ['appId', 'key'],
        properties: {
          appId: { type: 'string' },
          key: { type: 'string' },
        },
        additionalProperties: false,
      },
      readOnlyHint: false,
      destructiveHint: true,
      execute: async (args, signal) =>
        textResult(await invokeWorkbench({ type: 'function.delete', appId: args.appId, key: args.key }, signal)),
    },
    {
      name: 'seed_workbench_test_function',
      title: 'Test Workbench Cloud Function',
      description:
        'Execute a Cloud Function endpoint (sync or async) and return run status, output, logs, metrics, and duration_ms. When wait !== false (default), automatically waits briefly for async runs to complete.',
      inputSchema: {
        type: 'object',
        required: ['appId', 'key'],
        properties: {
          appId: { type: 'string' },
          key: { type: 'string' },
          action: { type: 'string' },
          input: { type: 'object' },
          async: { type: 'boolean' },
          lock_key: { type: 'string' },
          wait: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      readOnlyHint: false,
      destructiveHint: false,
      execute: async (args, signal) =>
        textResult(
          await invokeWorkbench(
            {
              type: 'function.test',
              appId: args.appId,
              key: args.key,
              ...(typeof args.action === 'string' ? { action: args.action } : {}),
              ...(args.input ? { input: args.input } : {}),
              ...(typeof args.async === 'boolean' ? { async: args.async } : {}),
              ...(typeof args.lock_key === 'string' ? { lockKey: args.lock_key } : {}),
              ...(typeof args.wait === 'boolean' ? { wait: args.wait } : {}),
            },
            signal,
          ),
        ),
    },
    {
      name: 'seed_workbench_list_function_runs',
      title: 'List Cloud Function Runs',
      description: 'List recent execution runs and logs for a Cloud Function.',
      inputSchema: {
        type: 'object',
        required: ['appId', 'key'],
        properties: {
          appId: { type: 'string' },
          key: { type: 'string' },
          limit: { type: 'number' },
        },
        additionalProperties: false,
      },
      readOnlyHint: true,
      destructiveHint: false,
      execute: async (args, signal) =>
        textResult(
          await invokeWorkbench(
            {
              type: 'function.runs',
              appId: args.appId,
              key: args.key,
              ...(typeof args.limit === 'number' ? { limit: args.limit } : {}),
            },
            signal,
          ),
        ),
    },
    {
      name: 'seed_workbench_install_packages',
      title: 'Install Browser npm Packages',
      description:
        'Install public pure-browser npm packages (e.g. ["echarts"], ["xlsx", "dayjs"]) into the workbench app and update `meta.json` `dependencies`.',
      inputSchema: {
        type: 'object',
        required: ['appId', 'packages'],
        properties: {
          appId: { type: 'string' },
          packages: { type: 'array', minItems: 1, items: { type: 'string' } },
        },
        additionalProperties: false,
      },
      readOnlyHint: false,
      destructiveHint: false,
      execute: async (args, signal) =>
        textResult(
          await invokeWorkbench({ type: 'packages.install', appId: args.appId, packages: args.packages }, signal),
        ),
    },
    {
      name: 'seed_workbench_preview',
      title: 'Compile & Hot-Reload Staging Preview',
      description:
        'Synchronously compile `.staging/<appId>` and push the hot-reload bundle to the live Seed sandbox iframe, returning any bundle/CSS errors immediately.',
      inputSchema: {
        type: 'object',
        required: ['appId'],
        properties: {
          appId: { type: 'string' },
        },
        additionalProperties: false,
      },
      readOnlyHint: false,
      destructiveHint: false,
      execute: async (args, signal, source) =>
        textResult(
          await invokeWorkbench(
            { type: 'dev.preview_staging', appId: args.appId, ...(source ? { source } : {}) },
            signal,
          ),
        ),
    },
    {
      name: 'seed_workbench_verify',
      title: 'Verify & Typecheck Workbench App',
      description:
        'Run meta validation, security/cache_policy static checks, TypeScript typecheck, esbuild bundling, and Tailwind CSS build on `.staging/<appId>`.',
      inputSchema: {
        type: 'object',
        required: ['appId'],
        properties: {
          appId: { type: 'string' },
          runTypecheck: { type: 'boolean' },
        },
        additionalProperties: false,
      },
      readOnlyHint: true,
      destructiveHint: false,
      execute: async (args, signal) =>
        textResult(
          await invokeWorkbench(
            {
              type: 'app.verify',
              appId: args.appId,
              target: 'staging',
              runTypecheck: args.runTypecheck ?? true,
            },
            signal,
          ),
        ),
    },
    {
      name: 'seed_workbench_inspect_page',
      title: 'Inspect Live Rendered Page & Screenshot',
      description:
        'Inspect the live rendered workbench sandbox inside Seed. Returns DOM/layout summary & runtime errors; pass `mode: "visual"` to also receive an actual rendered screenshot image.',
      inputSchema: {
        type: 'object',
        required: ['appId'],
        properties: {
          appId: { type: 'string' },
          mode: { type: 'string', enum: ['summary', 'visual'] },
          selector: { type: 'string' },
        },
        additionalProperties: false,
      },
      readOnlyHint: true,
      destructiveHint: false,
      execute: async (args, signal) => {
        const res = (await invokeWorkbench(
          {
            type: 'page.inspect',
            appId: args.appId,
            includeVisual: args.mode === 'visual',
            ...(typeof args.selector === 'string' && args.selector.trim() ? { selector: args.selector.trim() } : {}),
          },
          signal,
        )) as {
          summary?: unknown;
          screenshot?: { data?: string; mimeType?: string; width?: number; height?: number };
        };
        const content: Array<
          | { type: 'text'; text: string }
          | { type: 'image'; data: string; mimeType: string }
        > = [{ type: 'text', text: JSON.stringify(res?.summary ?? res ?? null, null, 2) }];
        if (
          typeof res?.screenshot?.data === 'string' &&
          res.screenshot.data &&
          typeof res.screenshot.mimeType === 'string' &&
          res.screenshot.mimeType
        ) {
          content.push({
            type: 'image',
            data: res.screenshot.data,
            mimeType: res.screenshot.mimeType,
          });
        }
        return { content };
      },
    },
    {
      name: 'seed_workbench_publish',
      title: 'Apply Draft to Local Workbench',
      description:
        'LOCAL-ONLY operation (never pushes to enterprise cloud): verify `.staging/<appId>`, promote the draft into the local Seed app (`apps/<appId>`), create a local Git commit, stop `.staging` watcher, and exit the debug banner. Unless the user explicitly asks to keep changes as an unapplied draft, ALWAYS call this after verification passes so changes persist when exiting edit mode.',
      inputSchema: {
        type: 'object',
        required: ['appId'],
        properties: {
          appId: { type: 'string' },
          commitMessage: { type: 'string' },
          userIntent: { type: 'string' },
        },
        additionalProperties: false,
      },
      readOnlyHint: false,
      destructiveHint: false,
      execute: async (args, signal) =>
        textResult(await invokeWorkbench({ type: 'app.publish', ...args }, signal)),
    },
    {
      name: 'seed_workbench_history',
      title: 'Workbench Git History & Revert',
      description: 'Inspect recent Git commits (`action: "log"`) or revert published code to a commit OID (`action: "revert"`).',
      inputSchema: {
        type: 'object',
        required: ['appId', 'action'],
        properties: {
          appId: { type: 'string' },
          action: { type: 'string', enum: ['log', 'revert'] },
          limit: { type: 'number', minimum: 1, maximum: 50 },
          oid: { type: 'string', description: 'Commit OID required when action is "revert".' },
        },
        additionalProperties: false,
      },
      readOnlyHint: false,
      destructiveHint: true,
      execute: async (args, signal) => {
        if (args.action === 'revert') {
          if (typeof args.oid !== 'string' || !args.oid.trim()) {
            throw Object.assign(new Error('Commit `oid` is required when action="revert".'), {
              code: 'invalid_argument',
            });
          }
          return textResult(
            await invokeWorkbench({ type: 'git.revert', appId: args.appId, oid: args.oid.trim() }, signal),
          );
        }
        return textResult(
          await invokeWorkbench(
            {
              type: 'git.log',
              appId: args.appId,
              ...(typeof args.limit === 'number' ? { limit: args.limit } : {}),
            },
            signal,
          ),
        );
      },
    },
  ];
}

const WORKBENCH_MCP_INSTRUCTIONS = [
  'MotusAI Seed Workbench MCP server for developing, previewing, verifying, and locally publishing Seed Workbench micro-apps.',
  'Follow a strict 3-tier documentation discipline — NEVER guess undocumented APIs or improvise workarounds:',
  '1) Treat local stagingDir and runtimeDir files (workbench-sdk.d.ts, workbench-ui.d.ts, data-catalog.md) and bundled seed-workbench-dev references as the primary source of truth.',
  '2) When a detail, pattern, or limit is not covered locally, consult the official developer manual at https://motusseed.com/docs/workbench and https://motusseed.com/docs/edge (AI-friendly Markdown indices: https://motusseed.com/llms-workbench.txt, https://motusseed.com/llms-edge.txt, https://motusseed.com/llms.txt; append .md or send Accept: text/markdown on any doc page).',
  '3) When a detail is not found in either local types or official docs: STOP and ask for explicit developer authorization if it involves missing platform/Edge capabilities, external API keys/allowlists, sandbox/security boundaries, or architectural trade-offs; for ordinary frontend UI/logic or when local .d.ts already defines the exact signature, you may proceed without inventing platform APIs and explicitly flag the unverified part to the developer.',
].join('\n');

/**
 * Streamable HTTP MCP endpoint (`/mcp/workbench`) exposing MotusAI Seed Workbench
 * workspace, Edge backend, live HMR preview, visual inspection, and local publish tools
 * to external Coding Agents (Codex, Claude Code, Cursor, Antigravity).
 */
export class SeedWorkbenchMcpServer {
  private readonly clientInfoBySession = new Map<string, { name?: string; version?: string }>();
  private latestInitializedClientInfo?: { name?: string; version?: string };

  private readonly handler = createMcpHandler(() => {
    const server = new McpServer(
      { name: 'MotusAI Seed Workbench', version: '1.0.0' },
      { capabilities: { tools: {} }, instructions: WORKBENCH_MCP_INSTRUCTIONS },
    );
    for (const tool of buildWorkbenchMcpToolDefs(this.invokeWorkbench)) {
      server.registerTool(
        tool.name,
        {
          title: tool.title,
          description: tool.description,
          inputSchema: fromJsonSchema<Record<string, unknown>>(tool.inputSchema),
          annotations: {
            readOnlyHint: tool.readOnlyHint,
            destructiveHint: tool.destructiveHint,
          },
        },
        async (args, context) => {
          try {
            const headers = context.http?.req?.headers;
            const sessionId = context.sessionId || headers?.get('mcp-session-id') || '';
            const serverClientInfo =
              typeof server.server?.getClientVersion === 'function' ? server.server.getClientVersion() : undefined;
            const clientVersion =
              serverClientInfo ??
              (sessionId ? this.clientInfoBySession.get(sessionId) : undefined) ??
              this.latestInitializedClientInfo;
            const source = resolveExternalDebugSource(clientVersion, headers);
            return await tool.execute((args ?? {}) as Record<string, unknown>, context.mcpReq.signal, source);
          } catch (error) {
            return {
              isError: true,
              content: [
                {
                  type: 'text',
                  text: error instanceof Error ? error.message : String(error),
                },
              ],
            };
          }
        },
      );
    }
    return server;
  });

  constructor(private readonly invokeWorkbench: WorkbenchMcpInvoker) {}

  async handle(request: Request) {
    if (request.method === 'DELETE') {
      const sessionId = request.headers.get('mcp-session-id') || '';
      if (sessionId) this.clientInfoBySession.delete(sessionId);
      return await this.handler.fetch(request);
    }
    if (request.method !== 'POST') {
      return await this.handler.fetch(request);
    }

    const bodyBuffer = await request.arrayBuffer();
    let initializedClientInfo: { name?: string; version?: string } | undefined;
    try {
      const parsed = JSON.parse(new TextDecoder().decode(bodyBuffer)) as unknown;
      const messages = Array.isArray(parsed) ? parsed : [parsed];
      for (const msg of messages) {
        if (
          msg &&
          typeof msg === 'object' &&
          (msg as { method?: unknown }).method === 'initialize' &&
          (msg as { params?: { clientInfo?: unknown } }).params?.clientInfo &&
          typeof (msg as { params: { clientInfo: unknown } }).params.clientInfo === 'object'
        ) {
          const info = (msg as { params: { clientInfo: { name?: unknown; version?: unknown } } }).params.clientInfo;
          const name = typeof info.name === 'string' && info.name.trim() ? info.name.trim() : undefined;
          const version = typeof info.version === 'string' && info.version.trim() ? info.version.trim() : undefined;
          if (name) {
            initializedClientInfo = { name, ...(version ? { version } : {}) };
          }
        }
      }
    } catch {
      // Let createMcpHandler handle malformed JSON bodies normally.
    }

    const forwardedRequest = new Request(request.url, {
      method: request.method,
      headers: request.headers,
      body: bodyBuffer,
      signal: request.signal,
    });
    const response = await this.handler.fetch(forwardedRequest);
    if (initializedClientInfo) {
      this.latestInitializedClientInfo = initializedClientInfo;
      const sessionId = response.headers.get('mcp-session-id') || '';
      if (sessionId) {
        if (this.clientInfoBySession.size >= 64) {
          const oldest = this.clientInfoBySession.keys().next().value;
          if (oldest) this.clientInfoBySession.delete(oldest);
        }
        this.clientInfoBySession.set(sessionId, initializedClientInfo);
      }
    }
    return response;
  }

  close() {
    this.clientInfoBySession.clear();
    this.latestInitializedClientInfo = undefined;
    return this.handler.close();
  }
}
