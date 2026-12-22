import type {
  WorkbenchCopilotContext,
  WorkbenchCopilotFilter,
  WorkbenchCopilotHostAdapter,
  WorkbenchCopilotMutationProposal,
  WorkbenchCopilotSort,
  WorkbenchCopilotToolSpec,
} from './contracts.js';

const MAX_TOOL_OUTPUT_CHARS = 24_000;

function formatToolResultJson(value: unknown): string {
  const raw = JSON.stringify(value) ?? 'null';
  if (raw.length <= MAX_TOOL_OUTPUT_CHARS) return raw;
  return `${raw.slice(0, MAX_TOOL_OUTPUT_CHARS)}...[truncated]`;
}

export function buildWorkbenchCopilotToolSpecs(ctx: WorkbenchCopilotContext): WorkbenchCopilotToolSpec[] {
  const tools: WorkbenchCopilotToolSpec[] = [
    {
      name: 'inspect_workbench_schema',
      description:
        'Inspect the workbench metadata, managed collections (exact collection keys and field names), authorized enterprise datasets, and available cloud functions.',
      parameters: {
        type: 'object',
        properties: {},
        additionalProperties: false,
      },
    },
    {
      name: 'query_collection_records',
      description:
        'Read and filter records from a workbench managed collection (business table). Use this to answer factual questions, check dates/statuses/orders, or inspect a record before proposing a mutation receipt.',
      parameters: {
        type: 'object',
        properties: {
          collection: {
            type: 'string',
            description: 'Exact managed collection key from Managed Collections (e.g. "production_orders" or "wb_xxxx.orders").',
          },
          search: {
            type: 'string',
            description: 'Optional keyword search across text fields.',
          },
          filters: {
            type: 'array',
            description: 'Optional structured field filters.',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                op: {
                  type: 'string',
                  enum: [
                    'eq',
                    'neq',
                    'gt',
                    'gte',
                    'lt',
                    'lte',
                    'in',
                    'not_in',
                    'contains',
                    'not_contains',
                    'starts_with',
                    'between',
                    'is_null',
                    'is_not_null',
                  ],
                },
                value: {},
              },
              required: ['field', 'op'],
            },
          },
          sort: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                direction: { type: 'string', enum: ['asc', 'desc'] },
              },
              required: ['field'],
            },
          },
          page: { type: 'number', description: '1-based page number (default 1).' },
          pageSize: { type: 'number', description: 'Rows per page (1-200, default 50).' },
        },
        required: ['collection'],
      },
    },
  ];

  if (ctx.datasets?.length || ctx.boundDatasets?.length) {
    tools.push({
      name: 'query_enterprise_dataset',
      description:
        'Run read-only structured queries or aggregations on an authorized enterprise dataset bound to this workbench.',
      parameters: {
        type: 'object',
        properties: {
          datasetId: { type: 'string', description: 'Exact authorized enterprise dataset ID.' },
          select: { type: 'array', items: { type: 'string' } },
          search: {
            type: 'object',
            properties: {
              text: { type: 'string' },
              fields: { type: 'array', items: { type: 'string' } },
            },
            required: ['text'],
          },
          filters: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                op: { type: 'string' },
                value: {},
              },
              required: ['field', 'op'],
            },
          },
          groupBy: { type: 'array', items: { type: 'string' } },
          metrics: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                as: { type: 'string' },
                fn: { type: 'string', enum: ['count', 'count_distinct', 'sum', 'avg', 'min', 'max'] },
                field: { type: 'string' },
              },
              required: ['as', 'fn'],
            },
          },
          sort: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                field: { type: 'string' },
                direction: { type: 'string', enum: ['asc', 'desc'] },
              },
              required: ['field'],
            },
          },
          page: { type: 'number' },
          pageSize: { type: 'number' },
        },
        required: ['datasetId'],
      },
    });
  }

  if (ctx.functions?.length) {
    tools.push({
      name: 'invoke_workbench_function',
      description: 'Invoke a read-only workbench cloud function endpoint to fetch computed metrics or domain lookups.',
      parameters: {
        type: 'object',
        properties: {
          slug: { type: 'string', description: 'Exact workbench function slug.' },
          action: { type: 'string', description: 'Optional endpoint action name.' },
          input: { type: 'object', description: 'Optional JSON payload for the function.' },
        },
        required: ['slug'],
      },
    });
  }

  if ((ctx.mode === 'workmate_org' || ctx.mode === 'workmate_cross_org') && !ctx.readOnly) {
    tools.push({
      name: 'propose_mutation_receipt',
      description:
        'Create a human-confirmable receipt card for either (A) creating/updating/deleting a record in a workbench managed collection (with real before→after Diff; ALWAYS call `query_collection_records` first to verify exact recordId and valid enum values), OR (B) executing a mutating/side-effect workbench cloud function (`operation: "function_call"`). NEVER call this for read-only questions.',
      parameters: {
        type: 'object',
        properties: {
          operation: {
            type: 'string',
            enum: ['create', 'update', 'delete', 'function_call'],
            description:
              'Mutation operation type: create/update/delete for collection records, or function_call for a mutating workbench cloud function.',
          },
          collection: {
            type: 'string',
            description: 'Exact managed collection key (required for create/update/delete).',
          },
          recordId: {
            type: 'string',
            description: 'Exact primary ID (`id`) of the target record for update/delete.',
          },
          matchField: {
            type: 'string',
            description: 'Optional unique business key field (e.g. "order_no") if recordId is not known.',
          },
          matchValue: {
            description: 'Value of matchField to locate the exact target record.',
          },
          patch: {
            type: 'object',
            description: 'Fields to create or update (key-value map using exact collection field names).',
          },
          functionSlug: {
            type: 'string',
            description: 'Exact workbench cloud function slug (required when operation is "function_call").',
          },
          functionAction: {
            type: 'string',
            description: 'Endpoint action name on the cloud function (used when operation is "function_call").',
          },
          functionInput: {
            type: 'object',
            description: 'JSON input payload for the cloud function (used when operation is "function_call").',
          },
          summary: {
            type: 'string',
            description:
              'Short, crisp action title for the receipt card (e.g. "调整 MO-26041 计划交期" or "同步交期至 ERP"). Do not repeat full before/after values or long prose here — those belong in structured diff and chat reply.',
          },
          reason: {
            type: 'string',
            description: 'Optional brief explanation of why this change is requested.',
          },
        },
        required: ['operation', 'summary'],
      },
    });
  }

  return tools;
}

export interface ToolExecutionOutcome {
  outputText: string;
  maskedFields: string[];
  mutationProposal?: WorkbenchCopilotMutationProposal;
}

export async function executeWorkbenchCopilotTool(
  adapter: WorkbenchCopilotHostAdapter,
  ctx: WorkbenchCopilotContext,
  toolName: string,
  rawArgs: Record<string, unknown>,
): Promise<ToolExecutionOutcome> {
  if (toolName === 'inspect_workbench_schema') {
    return {
      outputText: formatToolResultJson({
        workbenchId: ctx.workbenchId,
        workbenchName: ctx.workbenchName,
        description: ctx.description ?? '',
        collections: ctx.collections ?? [],
        datasets: ctx.datasets ?? [],
        functions: ctx.functions ?? [],
      }),
      maskedFields: [],
    };
  }

  if (toolName === 'query_collection_records') {
    const collection = String(rawArgs.collection ?? '').trim();
    if (!collection) {
      throw new Error('Missing required parameter: collection');
    }
    const result = await adapter.queryCollection({
      collection,
      search: typeof rawArgs.search === 'string' ? rawArgs.search : undefined,
      filters: Array.isArray(rawArgs.filters) ? (rawArgs.filters as WorkbenchCopilotFilter[]) : undefined,
      sort: Array.isArray(rawArgs.sort) ? (rawArgs.sort as WorkbenchCopilotSort[]) : undefined,
      page: typeof rawArgs.page === 'number' ? rawArgs.page : undefined,
      pageSize: typeof rawArgs.pageSize === 'number' ? rawArgs.pageSize : undefined,
    });
    return {
      outputText: formatToolResultJson(result),
      maskedFields: result.maskedFields ?? [],
    };
  }

  if (toolName === 'query_enterprise_dataset') {
    if (!adapter.queryDataset) {
      throw new Error('Enterprise dataset querying is not available in this host.');
    }
    const datasetId = String(rawArgs.datasetId ?? '').trim();
    if (!datasetId) {
      throw new Error('Missing required parameter: datasetId');
    }
    const result = await adapter.queryDataset({
      datasetId,
      select: Array.isArray(rawArgs.select) ? rawArgs.select.map(String) : undefined,
      filters: Array.isArray(rawArgs.filters) ? (rawArgs.filters as WorkbenchCopilotFilter[]) : undefined,
      search:
        rawArgs.search && typeof rawArgs.search === 'object'
          ? {
              text: String((rawArgs.search as Record<string, unknown>).text ?? ''),
              fields: Array.isArray((rawArgs.search as Record<string, unknown>).fields)
                ? ((rawArgs.search as Record<string, unknown>).fields as unknown[]).map(String)
                : undefined,
            }
          : undefined,
      groupBy: Array.isArray(rawArgs.groupBy) ? rawArgs.groupBy.map(String) : undefined,
      metrics: Array.isArray(rawArgs.metrics)
        ? (rawArgs.metrics as Array<{ as: string; fn: 'count' | 'count_distinct' | 'sum' | 'avg' | 'min' | 'max'; field?: string }>)
        : undefined,
      sort: Array.isArray(rawArgs.sort) ? (rawArgs.sort as WorkbenchCopilotSort[]) : undefined,
      page: typeof rawArgs.page === 'number' ? rawArgs.page : undefined,
      pageSize: typeof rawArgs.pageSize === 'number' ? rawArgs.pageSize : undefined,
    });
    return {
      outputText: formatToolResultJson(result),
      maskedFields: result.maskedFields ?? [],
    };
  }

  if (toolName === 'invoke_workbench_function') {
    if (!adapter.invokeFunction) {
      throw new Error('Workbench function invocation is not available in this host.');
    }
    const slug = String(rawArgs.slug ?? '').trim();
    if (!slug) {
      throw new Error('Missing required parameter: slug');
    }
    const result = await adapter.invokeFunction({
      slug,
      action: typeof rawArgs.action === 'string' ? rawArgs.action : undefined,
      input:
        rawArgs.input && typeof rawArgs.input === 'object' && !Array.isArray(rawArgs.input)
          ? (rawArgs.input as Record<string, unknown>)
          : undefined,
    });
    return {
      outputText: formatToolResultJson(result),
      maskedFields: [],
    };
  }

  if (toolName === 'propose_mutation_receipt') {
    if (ctx.readOnly) {
      throw new Error('This workmate agent is configured in read-only mode and cannot propose data mutations.');
    }
    if (!adapter.prepareMutationProposal) {
      throw new Error('Mutation receipt preparation is not available in this host.');
    }
    const operation = rawArgs.operation;
    if (
      operation !== 'create' &&
      operation !== 'update' &&
      operation !== 'delete' &&
      operation !== 'function_call'
    ) {
      throw new Error('Invalid mutation operation: expected create, update, delete, or function_call.');
    }
    const summary = String(rawArgs.summary ?? '').trim();
    if (!summary) {
      throw new Error('Missing required parameter: summary.');
    }
    if (operation === 'function_call') {
      const functionSlug = String(rawArgs.functionSlug ?? '').trim();
      if (!functionSlug) {
        throw new Error('Missing required parameter: functionSlug for function_call operation.');
      }
      const proposal = await adapter.prepareMutationProposal({
        operation,
        functionSlug,
        functionAction: typeof rawArgs.functionAction === 'string' ? rawArgs.functionAction.trim() : undefined,
        functionInput:
          rawArgs.functionInput &&
          typeof rawArgs.functionInput === 'object' &&
          !Array.isArray(rawArgs.functionInput)
            ? (rawArgs.functionInput as Record<string, unknown>)
            : undefined,
        summary,
        reason: typeof rawArgs.reason === 'string' ? rawArgs.reason : undefined,
      });
      return {
        outputText: formatToolResultJson({
          status: 'receipt_prepared',
          proposal,
        }),
        maskedFields: [],
        mutationProposal: proposal,
      };
    }
    const collection = String(rawArgs.collection ?? '').trim();
    if (!collection) {
      throw new Error('Missing required parameter: collection.');
    }
    const proposal = await adapter.prepareMutationProposal({
      operation,
      collection,
      recordId: typeof rawArgs.recordId === 'string' ? rawArgs.recordId : undefined,
      matchField: typeof rawArgs.matchField === 'string' ? rawArgs.matchField : undefined,
      matchValue: rawArgs.matchValue,
      patch:
        rawArgs.patch && typeof rawArgs.patch === 'object' && !Array.isArray(rawArgs.patch)
          ? (rawArgs.patch as Record<string, unknown>)
          : undefined,
      summary,
      reason: typeof rawArgs.reason === 'string' ? rawArgs.reason : undefined,
    });
    return {
      outputText: formatToolResultJson({
        status: 'receipt_prepared',
        proposal,
      }),
      maskedFields: [],
      mutationProposal: proposal,
    };
  }

  throw new Error(`Unknown tool: ${toolName}`);
}
