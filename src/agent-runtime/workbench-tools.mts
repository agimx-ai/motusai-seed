import { defineTool, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import {
  WORKBENCH_COPILOT_MAX_INSTRUCTIONS_CHARS,
  type WorkbenchCopilotConfig,
} from '@motus-ai/seed-sdk/workbench/contracts';
import { formatWorkbenchCopilotSharedContext } from '@motus-ai/seed-sdk/workbench-copilot';
import {
  PRESENT_PLAN_APPROVE_VALUE,
  PRESENT_PLAN_DECISION_QUESTION_ID,
  PRESENT_PLAN_REVISE_VALUE,
  type BuiltinAgentQuestionAnswer,
  type BuiltinAgentQuestionItem,
  type WorkbenchStepItem,
  type WorkbenchStepStatus,
} from '../shared/agent-runtime.js';

export type WorkbenchHostInvoker = (operation: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;

export type WorkbenchReferenceScopeEntry = {
  refId: string;
  source: 'local' | 'cloud';
  appId?: string;
  cloudWorkbenchId?: string;
  providerPluginId?: string;
  name: string;
  permission: 'owner' | 'allow_fork' | 'view_only';
  access: 'full_source' | 'data_and_api_only';
  datasets?: string[];
  managedCollectionKeys?: string[];
};

export function resolveReferencedProviderPluginId(
  datasetOrTableKey: string,
  references?: readonly WorkbenchReferenceScopeEntry[],
): string | undefined {
  const key = datasetOrTableKey.trim();
  if (!key || !references?.length) return undefined;
  for (const ref of references) {
    if (!ref.providerPluginId) continue;
    if (ref.datasets?.includes(key) || ref.managedCollectionKeys?.includes(key)) {
      return ref.providerPluginId;
    }
  }
  return undefined;
}

export type InteractiveQuestionRequest = {
  kind?: 'questions' | 'plan';
  title?: string;
  plan_summary?: string;
  plan_markdown?: string;
  plan_steps?: string[];
  questions: BuiltinAgentQuestionItem[];
  toolCallId?: string;
};

export type InteractiveQuestionHandler = (
  request: InteractiveQuestionRequest,
  signal?: AbortSignal,
) => Promise<BuiltinAgentQuestionAnswer>;

export {
  PRESENT_PLAN_APPROVE_VALUE,
  PRESENT_PLAN_DECISION_QUESTION_ID,
  PRESENT_PLAN_REVISE_VALUE,
};

const LEGACY_PRESENT_PLAN_APPROVE_LABEL = '确认并开始构建';
const LEGACY_PRESENT_PLAN_REVISE_LABEL = '补充修改意见';

export function buildPresentPlanFallbackQuestions(): BuiltinAgentQuestionItem[] {
  return [
    {
      id: PRESENT_PLAN_DECISION_QUESTION_ID,
      question: 'Proceed with this build plan?',
      allow_other: true,
      options: [
        { label: PRESENT_PLAN_APPROVE_VALUE },
        { label: PRESENT_PLAN_REVISE_VALUE },
      ],
    },
  ];
}

function formatToolJson(value: unknown): string {
  const raw = JSON.stringify(value, null, 2) ?? 'null';
  return raw.length > 24_000 ? `${raw.slice(0, 24_000)}\n...[truncated]` : raw;
}

const DATASET_QUERY_MAX_JSON_CHARS = 48_000;

function formatDatasetQueryToolJson(value: unknown): string {
  const compact = JSON.stringify(value) ?? 'null';
  if (compact.length <= DATASET_QUERY_MAX_JSON_CHARS) {
    return compact;
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (Array.isArray(record.rows)) {
      const allRows = record.rows;
      let low = 0;
      let high = allRows.length;
      let bestJson = '';
      while (low <= high) {
        const mid = (low + high) >> 1;
        const candidate = JSON.stringify({
          ...record,
          rows: allRows.slice(0, mid),
          output_truncated: true,
          returned_rows_in_output: mid,
          omitted_rows_in_output: allRows.length - mid,
          pagination_hint:
            'Output size cap reached for this page; re-query with a smaller page_size (e.g. 100) and paginate via page=2, 3... or narrow select/group_by columns.',
        });
        if (candidate.length <= DATASET_QUERY_MAX_JSON_CHARS) {
          bestJson = candidate;
          low = mid + 1;
        } else {
          high = mid - 1;
        }
      }
      if (bestJson) {
        return bestJson;
      }
    }
  }
  return compact.length > DATASET_QUERY_MAX_JSON_CHARS
    ? `${compact.slice(0, DATASET_QUERY_MAX_JSON_CHARS)}\n...[truncated]`
    : compact;
}

const INSPECT_MAX_JSON_CHARS = 48_000;
const INSPECT_INLINE_FILE_LIMIT = 8_000;

function formatInspectToolResult(value: unknown): string {
  const raw = JSON.stringify(value, null, 2) ?? 'null';
  if (raw.length <= INSPECT_MAX_JSON_CHARS || !value || typeof value !== 'object') {
    return raw;
  }

  const clone: Record<string, unknown> = { ...(value as Record<string, unknown>) };
  const rawApp = clone.app;
  if (rawApp && typeof rawApp === 'object') {
    const appClone: Record<string, unknown> = { ...(rawApp as Record<string, unknown>) };
    const replaceOversizedFiles = (bucketKey: 'files' | 'stagingFiles', sourceHint: 'auto' | 'staging') => {
      const bucket = appClone[bucketKey];
      if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return;
      const nextBucket: Record<string, string> = {};
      for (const [rel, content] of Object.entries(bucket as Record<string, unknown>)) {
        if (typeof content === 'string' && content.length > INSPECT_INLINE_FILE_LIMIT) {
          const lineCount = content.replace(/\r\n/g, '\n').split('\n').length;
          nextBucket[rel] =
            `[Omitted from workbench_inspect (${content.length} chars, ${lineCount} lines). Call workbench_read_file({ path: ${JSON.stringify(rel)}, source: "${sourceHint}", startLine: 1, endLine: 400 }) to read completely without truncation.]`;
        } else if (typeof content === 'string') {
          nextBucket[rel] = content;
        }
      }
      appClone[bucketKey] = nextBucket;
    };
    replaceOversizedFiles('files', 'auto');
    replaceOversizedFiles('stagingFiles', 'staging');
    clone.app = appClone;
  }

  return JSON.stringify(clone, null, 2) ?? raw;
}

function resolveScopedAppId(boundAppId: string, requested?: string, required = true): string {
  const candidate = requested?.trim() || '';
  if (boundAppId) {
    if (candidate && candidate !== boundAppId) {
      throw Object.assign(
        new Error(`Cross-app workbench access denied: session is locked to "${boundAppId}", cannot access "${candidate}".`),
        { code: 'workbench_app_scope_violation' },
      );
    }
    return boundAppId;
  }
  if (required && !candidate) {
    throw Object.assign(new Error('Missing required workbench appId.'), { code: 'invalid_argument' });
  }
  return candidate;
}

type ReadableWorkbenchTarget =
  | { kind: 'current'; appId: string }
  | { kind: 'reference'; ref: WorkbenchReferenceScopeEntry };

function findReferencedWorkbench(
  candidate: string,
  references: readonly WorkbenchReferenceScopeEntry[] | undefined,
): WorkbenchReferenceScopeEntry | undefined {
  if (!candidate || !references?.length) return undefined;
  return references.find(
    (ref) =>
      ref.appId === candidate ||
      ref.cloudWorkbenchId === candidate ||
      ref.refId === candidate,
  );
}

function resolveReadableReference(
  boundAppId: string,
  requested: string | undefined,
  references: readonly WorkbenchReferenceScopeEntry[] | undefined,
  required = true,
): ReadableWorkbenchTarget {
  const candidate = requested?.trim() || '';
  if (boundAppId) {
    if (!candidate || candidate === boundAppId) {
      return { kind: 'current', appId: boundAppId };
    }
    const matched = findReferencedWorkbench(candidate, references);
    if (!matched) {
      throw Object.assign(
        new Error(`Cross-app workbench access denied: session is locked to "${boundAppId}", cannot access "${candidate}".`),
        { code: 'workbench_app_scope_violation' },
      );
    }
    if (matched.access !== 'full_source') {
      throw Object.assign(
        new Error(`Referenced workbench "${matched.name}" only grants data_and_api_only access; source code cannot be read.`),
        { code: 'reference_source_forbidden' },
      );
    }
    return { kind: 'reference', ref: matched };
  }
  const matched = findReferencedWorkbench(candidate, references);
  if (matched) {
    if (matched.access !== 'full_source') {
      throw Object.assign(
        new Error(`Referenced workbench "${matched.name}" only grants data_and_api_only access; source code cannot be read.`),
        { code: 'reference_source_forbidden' },
      );
    }
    return { kind: 'reference', ref: matched };
  }
  return { kind: 'current', appId: resolveScopedAppId('', candidate, required) };
}

function resolveReadOnlyDataScope(
  boundAppId: string,
  requestedAppId: string | undefined,
  references: readonly WorkbenchReferenceScopeEntry[] | undefined,
): { appId: string; refProviderPluginId?: string } {
  const candidate = requestedAppId?.trim() || '';
  if (!boundAppId || !candidate || candidate === boundAppId) {
    return { appId: resolveScopedAppId(boundAppId, requestedAppId, false) };
  }
  const matched = findReferencedWorkbench(candidate, references);
  if (matched) {
    return {
      appId: boundAppId,
      ...(matched.providerPluginId ? { refProviderPluginId: matched.providerPluginId } : {}),
    };
  }
  throw Object.assign(
    new Error(`Cross-app workbench access denied: session is locked to "${boundAppId}", cannot access "${candidate}".`),
    { code: 'workbench_app_scope_violation' },
  );
}

/**
 * Shared zero-copy local file inspection tools (`workbench_list_local_file`, `workbench_read_local_file`)
 * that read user-attached or authorized local paths directly from disk without copying into a staging folder.
 */
export function buildWorkbenchLocalFileTools(invoke: WorkbenchHostInvoker, supportsImageInput: boolean): ToolDefinition[] {
  const callTool = async (operation: Record<string, unknown>, signal?: AbortSignal) => {
    const result = await invoke(operation, signal);
    return {
      content: [{ type: 'text' as const, text: formatToolJson(result) }],
      details: result,
    };
  };

  return [
    defineTool({
      name: 'workbench_list_local_file',
      label: 'Inspect Local File or Folder',
      description:
        'Inspect metadata or entries of a local file or folder directly on disk without copying (directory entries, .zip archive entries, .xlsx sheets & column headers, or line/page summary for .docx/.pdf/text/media files). Only call this with real absolute paths listed under [Attached local files ...]; NEVER call it for inline vision images or clipboard screenshots.',
      parameters: Type.Object({
        path: Type.String({ description: 'Absolute local file or directory path from [Attached local files ...] or workspace.' }),
        entryPath: Type.Optional(Type.String({ description: 'Optional relative folder prefix inside a .zip archive.' })),
        limit: Type.Optional(Type.Number({ description: 'Maximum entries to list for directories or .zip archives (default 100, max 200).' })),
      }),
      execute: async (_id, params, signal) => callTool({ type: 'local_file.list', ...params }, signal),
    }),
    defineTool({
      name: 'workbench_read_local_file',
      label: 'Read Local File',
      description:
        'Read bounded slices directly from a local file on disk: paginated text/code/CSV lines (including inside .docx/.pdf/.zip), paginated rows from an .xlsx worksheet, or a local image file. Only call this for real absolute paths from [Attached local files ...] — NEVER call it for inline vision images or clipboard screenshots already embedded in the message.',
      parameters: Type.Object({
        path: Type.String({ description: 'Absolute local file path on disk.' }),
        entryPath: Type.Optional(Type.String({ description: 'Relative file path inside a .zip archive (required when reading a .zip file).' })),
        sheet: Type.Optional(Type.String({ description: 'Worksheet name inside an .xlsx workbook (defaults to the first sheet).' })),
        offset: Type.Optional(Type.Number({ description: '0-based start line (text/.docx/.pdf/zip) or 0-based start data row (.xlsx).' })),
        limit: Type.Optional(Type.Number({ description: 'Max lines (default 200, max 400) or max .xlsx rows (default 50, max 100).' })),
      }),
      execute: async (_id, params, signal) => {
        const result = await invoke({ type: 'local_file.read', ...params }, signal);
        if (result && typeof result === 'object' && (result as { kind?: unknown }).kind === 'image') {
          const img = result as {
            path?: unknown;
            name?: unknown;
            entryPath?: unknown;
            mimeType?: unknown;
            data?: unknown;
            size?: unknown;
          };
          if (typeof img.data === 'string' && img.data && typeof img.mimeType === 'string' && img.mimeType) {
            const summary = {
              kind: 'image',
              path: img.path,
              name: img.name,
              ...(img.entryPath !== undefined ? { entryPath: img.entryPath } : {}),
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
                    ...summary,
                    kind: 'image_unsupported',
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

export function normalizeAskUserParams(raw: unknown): {
  title?: string;
  questions: BuiltinAgentQuestionItem[];
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const params = raw as {
    title?: unknown;
    questions?: Array<{
      id?: unknown;
      question?: unknown;
      multi_select?: unknown;
      allow_other?: unknown;
      options?: Array<string | { label?: unknown; description?: unknown }>;
    }>;
  };
  const title = typeof params.title === 'string' && params.title.trim() ? params.title.trim() : undefined;
  const normalized: BuiltinAgentQuestionItem[] = [];
  const rawQuestions = Array.isArray(params.questions) ? params.questions.slice(0, 3) : [];
  for (const [idx, item] of rawQuestions.entries()) {
    if (!item || typeof item !== 'object') continue;
    const questionText = typeof item.question === 'string' ? item.question.trim() : '';
    if (!questionText) continue;
    const rawOptions = Array.isArray(item.options) ? item.options : [];
    const options = rawOptions
      .map((opt) => ({
        label:
          typeof opt === 'string'
            ? opt.trim()
            : opt && typeof opt === 'object' && typeof opt.label === 'string'
              ? opt.label.trim()
              : '',
      }))
      .filter((opt) => Boolean(opt.label))
      .slice(0, 3);
    if (options.length < 2) continue;
    normalized.push({
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `q${idx + 1}`,
      question: questionText,
      ...(item.multi_select ? { multi_select: true } : {}),
      allow_other: item.allow_other !== false,
      options,
    });
  }
  if (!normalized.length) return null;
  return { ...(title ? { title } : {}), questions: normalized };
}

export function formatAskUserToolPayload(answer: BuiltinAgentQuestionAnswer): {
  status: 'skipped' | 'answered';
  question_id: string;
  answers: BuiltinAgentQuestionAnswer['answers'];
} {
  return {
    status: answer.skipped ? 'skipped' : 'answered',
    question_id: answer.question_id,
    answers: answer.answers,
  };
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
      'Ask the user 1-3 concise multiple-choice clarification questions when a request is genuinely ambiguous and the missing decision meaningfully changes the outcome (scope, primary columns/metrics, dataset binding, workflow, or confirming an irreversible action). Provide 2-3 high-signal options per question (max 3 for both single- and multi-select; never add a manual "Other" option since the UI provides a custom input), with the recommended option first. Skip calling this tool when intent is already clear.',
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
              label: Type.String({ description: 'Concise single-line option text; put recommended choice first.' }),
            }),
            { minItems: 2, maxItems: 3 },
          ),
        }),
        { minItems: 1, maxItems: 3 },
      ),
    }),
    execute: async (toolCallId, params, signal) => {
      const normalized = normalizeAskUserParams(params);
      if (!normalized) {
        throw new Error('ask_user requires at least one valid question with at least 2 non-empty options.');
      }

      const answer = await askUser(
        {
          kind: 'questions',
          ...(normalized.title ? { title: normalized.title } : {}),
          questions: normalized.questions,
          toolCallId,
        },
        signal,
      );
      const payload = formatAskUserToolPayload(answer);
      return {
        content: [{ type: 'text' as const, text: formatToolJson(payload) }],
        details: payload,
      };
    },
  });
}

export function normalizePresentPlanParams(raw: unknown): {
  title: string;
  summary?: string;
  plan_markdown: string;
  steps?: string[];
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const params = raw as {
    title?: unknown;
    summary?: unknown;
    plan_markdown?: unknown;
    steps?: unknown;
  };
  const title = typeof params.title === 'string' ? params.title.trim() : '';
  const planMarkdown = typeof params.plan_markdown === 'string' ? params.plan_markdown.trim() : '';
  if (!title || !planMarkdown) return null;
  const summary = typeof params.summary === 'string' && params.summary.trim() ? params.summary.trim() : undefined;
  const rawSteps = Array.isArray(params.steps) ? params.steps.slice(0, 12) : [];
  const steps = rawSteps
    .map((item) => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean);
  return {
    title,
    ...(summary ? { summary } : {}),
    plan_markdown: planMarkdown,
    ...(steps.length > 0 ? { steps } : {}),
  };
}

export function formatPresentPlanToolPayload(answer: BuiltinAgentQuestionAnswer): {
  status: 'approved' | 'revise';
  question_id: string;
  feedback?: string;
} {
  const decisionItem =
    answer.answers.find((item) => item.question_id === PRESENT_PLAN_DECISION_QUESTION_ID) ?? answer.answers[0];
  const selected = decisionItem?.selected ?? [];
  const feedback = decisionItem?.other_text?.trim() || undefined;
  const approved =
    !answer.skipped &&
    !selected.includes(PRESENT_PLAN_REVISE_VALUE) &&
    !selected.includes(LEGACY_PRESENT_PLAN_REVISE_LABEL) &&
    (selected.includes(PRESENT_PLAN_APPROVE_VALUE) || selected.includes(LEGACY_PRESENT_PLAN_APPROVE_LABEL)) &&
    !feedback;
  return {
    status: approved ? 'approved' : 'revise',
    question_id: answer.question_id,
    ...(feedback ? { feedback } : {}),
  };
}

/**
 * Interactive plan approval tool (`present_plan`) used in `plan` build mode.
 * Suspends execution via the shared `ask_user` confirmation bridge until the user approves or requests revisions.
 */
export function buildPresentPlanTool(askUser: InteractiveQuestionHandler): ToolDefinition {
  return defineTool({
    name: 'present_plan',
    label: 'Present Build Plan',
    description:
      'Present a concise, business-friendly micro-app build plan for user confirmation before making any edits or writing files.',
    parameters: Type.Object({
      title: Type.String({ description: 'Concise Chinese or English title for the proposed build plan.' }),
      summary: Type.Optional(
        Type.String({ description: 'Optional 1-2 sentence overview of what this micro-app will achieve.' }),
      ),
      plan_markdown: Type.String({
        description:
          'Clear user-facing Markdown plan covering page sections, bound data sources/relations, and key user interactions.',
      }),
      steps: Type.Optional(
        Type.Array(Type.String({ description: 'Concise milestone step description.' }), { maxItems: 12 }),
      ),
    }),
    execute: async (toolCallId, params, signal) => {
      const normalized = normalizePresentPlanParams(params);
      if (!normalized) {
        throw new Error('present_plan requires non-empty `title` and `plan_markdown`.');
      }

      const answer = await askUser(
        {
          kind: 'plan',
          title: normalized.title,
          ...(normalized.summary ? { plan_summary: normalized.summary } : {}),
          plan_markdown: normalized.plan_markdown,
          ...(normalized.steps ? { plan_steps: normalized.steps } : {}),
          questions: buildPresentPlanFallbackQuestions(),
          toolCallId,
        },
        signal,
      );
      const basePayload = formatPresentPlanToolPayload(answer);
      const payload =
        basePayload.status === 'approved'
          ? {
              ...basePayload,
              ...(normalized.steps?.length ? { steps: normalized.steps } : {}),
              guidance:
                'Plan approved. Write tools are now unlocked. If steps are present (or this build takes 3+ steps), call workbench_update_steps immediately with step 1 marked "in_progress", update each step as you finish it, and mark every step "done" before your final reply.',
            }
          : basePayload;
      return {
        content: [{ type: 'text' as const, text: formatToolJson(payload) }],
        details: payload,
      };
    },
  });
}

export const WORKBENCH_UPDATE_STEPS_TOOL_NAME = 'workbench_update_steps';

const VALID_STEP_STATUSES = new Set<WorkbenchStepStatus>([
  'pending',
  'in_progress',
  'done',
  'skipped',
  'failed',
]);

export function normalizeWorkbenchSteps(raw: unknown): WorkbenchStepItem[] {
  if (!raw || typeof raw !== 'object') return [];
  const rawSteps = (raw as { steps?: unknown }).steps;
  if (!Array.isArray(rawSteps)) return [];
  const normalized: WorkbenchStepItem[] = [];
  for (const item of rawSteps) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { title?: unknown; status?: unknown };
    const title = typeof rec.title === 'string' ? rec.title.trim() : '';
    const status = typeof rec.status === 'string' && VALID_STEP_STATUSES.has(rec.status as WorkbenchStepStatus)
      ? (rec.status as WorkbenchStepStatus)
      : 'pending';
    if (!title) continue;
    normalized.push({ title, status });
    if (normalized.length >= 12) break;
  }
  return normalized;
}

/**
 * Lightweight, zero-side-effect progress tracker (`workbench_update_steps`) whose outputs
 * persist directly in Pi session tool results to power the live step checklist UI.
 */
export function buildWorkbenchUpdateStepsTool(): ToolDefinition {
  return defineTool({
    name: WORKBENCH_UPDATE_STEPS_TOOL_NAME,
    label: 'Update Execution Steps',
    description:
      'Publish and update an ordered build checklist (2-8 concise user-facing steps) for the live UI progress card. Call with the full updated list as each step moves from pending -> in_progress -> done. Skip for quick 1-2 tool tweaks.',
    parameters: Type.Object({
      steps: Type.Array(
        Type.Object({
          title: Type.String({ description: 'Concise 2-12 word imperative step title in the user’s language.' }),
          status: Type.Union([
            Type.Literal('pending'),
            Type.Literal('in_progress'),
            Type.Literal('done'),
            Type.Literal('skipped'),
            Type.Literal('failed'),
          ]),
        }),
        { minItems: 1, maxItems: 12 },
      ),
    }),
    execute: async (_toolCallId, params) => {
      const steps = normalizeWorkbenchSteps(params);
      if (steps.length === 0) {
        throw new Error('workbench_update_steps requires at least one step with a non-empty title.');
      }
      const completed = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
      const payload = {
        steps,
        completed,
        total: steps.length,
      };
      return {
        content: [{ type: 'text' as const, text: formatToolJson(payload) }],
        details: payload,
      };
    },
  });
}

function buildWorkbenchPageInspectionTool(
  invoke: WorkbenchHostInvoker,
  options: { supportsImageInput: boolean; boundAppId: string },
): ToolDefinition {
  const scopedAppIdParam = options.boundAppId ? Type.Optional(Type.String()) : Type.String();
  return defineTool({
    name: 'workbench_inspect_page',
    label: 'Inspect Rendered Workbench Page',
    description:
      'Inspect the currently rendered workbench micro-app inside its sandbox preview: defaults to `mode: "summary"` (fast DOM/section skeleton, active tabs/dialogs, visible tables, charts, empty states, console/runtime/RPC errors, and layout health like blank screen, 0-size charts, or horizontal overflow). Use `mode: "visual"` only when inspecting layout craft, styling, dark/light contrast, or ambiguous chart/UI appearance (auto-degrades to summary on non-vision models).',
    parameters: Type.Object({
      appId: scopedAppIdParam,
      mode: Type.Optional(Type.Union([Type.Literal('summary'), Type.Literal('visual')])),
      selector: Type.Optional(
        Type.String({
          description:
            'Optional CSS selector to inspect a specific rendered element in detail. In `mode: "visual"`, off-screen elements are temporarily scrolled into view for the screenshot and restored immediately afterward.',
        }),
      ),
    }),
    execute: async (_id, params, signal) => {
      const appId = resolveScopedAppId(options.boundAppId, params.appId, true);
      const requestedMode = params.mode === 'visual' ? 'visual' : 'summary';
      const raw = (await invoke(
        {
          type: 'page.inspect',
          appId,
          includeVisual: requestedMode === 'visual' && options.supportsImageInput,
          ...(params.selector ? { selector: params.selector } : {}),
        },
        signal,
      )) as {
        summary?: Record<string, unknown>;
        screenshot?: { data?: string; mimeType?: string; width?: number; height?: number };
      } | null;

      const summary =
        raw && typeof raw === 'object' && raw.summary && typeof raw.summary === 'object'
          ? { ...raw.summary }
          : ({ ...(raw && typeof raw === 'object' ? raw : {}) } as Record<string, unknown>);

      if (requestedMode === 'visual' && !options.supportsImageInput) {
        const prevVisual =
          summary.visual && typeof summary.visual === 'object' ? (summary.visual as Record<string, unknown>) : {};
        summary.visual = {
          ...prevVisual,
          captured: false,
          reason: 'model_unsupported',
          message:
            'The currently selected model does not support multimodal image input; returning DOM/runtime summary instead.',
        };
      }

      const screenshot = raw?.screenshot;
      if (
        options.supportsImageInput &&
        screenshot &&
        typeof screenshot.data === 'string' &&
        screenshot.data &&
        typeof screenshot.mimeType === 'string' &&
        screenshot.mimeType
      ) {
        return {
          content: [
            { type: 'text' as const, text: formatToolJson(summary) },
            { type: 'image' as const, data: screenshot.data, mimeType: screenshot.mimeType },
          ],
          details: summary,
        };
      }

      return {
        content: [{ type: 'text' as const, text: formatToolJson(summary) }],
        details: summary,
      };
    },
  });
}

/**
 * Builds the dedicated build-time tools attached ONLY to the `workbench-build` profile.
 * When `options.appId` is bound, mutating/inspection tools are hard-locked to that appId and
 * `workbench_create_app` is omitted so cross-app edits are rejected at tool execution time.
 */
export function buildWorkbenchBuildTools(
  invoke: WorkbenchHostInvoker,
  options?: {
    supportsImageInput?: boolean;
    appId?: string;
    referencedWorkbenches?: WorkbenchReferenceScopeEntry[];
  },
): ToolDefinition[] {
  const supportsImageInput = options?.supportsImageInput ?? true;
  const boundAppId = options?.appId?.trim() || '';
  const referencedWorkbenches = options?.referencedWorkbenches;
  const scopedAppIdParam = boundAppId ? Type.Optional(Type.String()) : Type.String();
  const callTool = async (operation: Record<string, unknown>, signal?: AbortSignal) => {
    const result = await invoke(operation, signal);
    return {
      content: [{ type: 'text' as const, text: formatToolJson(result) }],
      details: result,
    };
  };

  return [
    ...(boundAppId
      ? []
      : [
          defineTool({
            name: 'workbench_create_app',
            label: 'Create Workbench App',
            description:
              'Scaffold a new workbench micro-app from one of the 4 verified templates (data-dashboard, crud-table, split-workspace, blank).',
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
        ]),
    defineTool({
      name: 'workbench_inspect',
      label: 'Inspect Workbench App',
      description:
        'Read current app metadata, `fileList` with per-file `fileStats` (line/char counts), Edge Managed Collections & Cloud Functions catalog (`edgeCatalog`), pending `upstreamSync` manifest if any, recent git commits, lastRuntimeError, `_runtime/data-catalog.md`, `_runtime/ui-catalog.md`, OR exact TypeScript definitions for specific `@workbench/ui` components / `@workbench/sdk` hooks via `runtimeSymbols` (fast on-demand lookup without loading app source files). Prefer `workbench_read_file` to read complete app source files (including large files like App.tsx and upstream merge snapshots) without truncation.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        files: Type.Optional(Type.Array(Type.String({ description: 'Optional subset of relative small file paths to return contents for (e.g. ["meta.json"]). For large source files prefer workbench_read_file.' }))),
        runtimeSymbols: Type.Optional(
          Type.Array(
            Type.String({
              description:
                'Optional list of @workbench/ui component or @workbench/sdk hook/type names (e.g. ["DataTable", "Combobox", "useItems"]) to fetch exact _runtime/*.d.ts signatures on demand without loading app source files.',
            }),
          ),
        ),
        includeCatalog: Type.Optional(Type.Boolean()),
        includeUiCatalog: Type.Optional(Type.Boolean()),
      }),
      execute: async (_id, params, signal) => {
        const target = resolveReadableReference(boundAppId, params.appId, referencedWorkbenches, false);
        if (target.kind === 'reference') {
          const { ref } = target;
          const result = (await invoke(
            {
              type: 'reference.inspect',
              source: ref.source,
              ...(ref.appId ? { appId: ref.appId } : {}),
              ...(ref.cloudWorkbenchId ? { cloudWorkbenchId: ref.cloudWorkbenchId } : {}),
              ...(ref.providerPluginId ? { providerPluginId: ref.providerPluginId } : {}),
              includeSource: true,
              ...(Array.isArray(params.files) ? { files: params.files } : {}),
            },
            signal,
          )) as Record<string, unknown> | null;
          const details: Record<string, unknown> = {
            reference: {
              refId: ref.refId,
              source: ref.source,
              ...(ref.appId ? { appId: ref.appId } : {}),
              ...(ref.cloudWorkbenchId ? { cloudWorkbenchId: ref.cloudWorkbenchId } : {}),
              access: ref.access,
            },
            ...(Array.isArray(params.files) ? { files: params.files } : {}),
            ...(Array.isArray(result?.fileList) ? { fileCount: result.fileList.length } : {}),
          };
          return {
            content: [{ type: 'text' as const, text: formatInspectToolResult(result) }],
            details,
          };
        }
        const scopedAppId = target.appId;
        const result = (await invoke(
          { ...params, ...(scopedAppId ? { appId: scopedAppId } : {}), type: 'app.inspect' },
          signal,
        )) as Record<string, unknown> | null;
        const appObj =
          result && typeof result === 'object' && result.app && typeof result.app === 'object'
            ? (result.app as Record<string, unknown>)
            : null;
        const ec =
          appObj?.edgeCatalog && typeof appObj.edgeCatalog === 'object'
            ? (appObj.edgeCatalog as Record<string, unknown>)
            : null;
        const runtimeDecl =
          result &&
          typeof result === 'object' &&
          result.runtimeDeclarations &&
          typeof result.runtimeDeclarations === 'object'
            ? (result.runtimeDeclarations as Record<string, unknown>)
            : null;
        const details: Record<string, unknown> = {
          ...(appObj?.appId
            ? { app: { appId: appObj.appId } }
            : scopedAppId
              ? { app: { appId: scopedAppId } }
              : {}),
          ...(runtimeDecl && Array.isArray(runtimeDecl.requested)
            ? { runtimeDeclarations: { requested: runtimeDecl.requested } }
            : {}),
          ...(Array.isArray(params.files) ? { files: params.files } : {}),
          ...(Array.isArray(params.runtimeSymbols) ? { runtimeSymbols: params.runtimeSymbols } : {}),
          ...(Array.isArray(appObj?.fileList) ? { fileCount: appObj.fileList.length } : {}),
          ...(ec
            ? {
                managedCollectionCount: Array.isArray(ec.managed_collections)
                  ? ec.managed_collections.length
                  : 0,
                functionCount: Array.isArray(ec.functions) ? ec.functions.length : 0,
                catalogFunctionCount: Array.isArray(ec.catalog_functions) ? ec.catalog_functions.length : 0,
              }
            : {}),
        };
        return {
          content: [{ type: 'text' as const, text: formatInspectToolResult(result) }],
          details,
        };
      },
    }),
    defineTool({
      name: 'workbench_read_file',
      label: 'Read Workbench Source File',
      description:
        'Read a workbench source file completely with line numbers and explicit pagination (never silently truncated). Supports `source`: "auto" (staging if edited, else published), "staging", "published", "upstream" (upstream latest version during fork merge), and "upstream_base" (common ancestor during conflict merge).',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        path: Type.String({
          description: 'Relative file path inside the workbench app, e.g. "App.tsx" or "src/planning.js".',
        }),
        source: Type.Optional(
          Type.Union([
            Type.Literal('auto'),
            Type.Literal('staging'),
            Type.Literal('published'),
            Type.Literal('upstream'),
            Type.Literal('upstream_base'),
          ]),
        ),
        startLine: Type.Optional(Type.Number({ description: '1-based start line (default 1).' })),
        endLine: Type.Optional(
          Type.Number({ description: '1-based inclusive end line (up to 800 lines per call).' }),
        ),
      }),
      execute: async (_id, params, signal) => {
        const target = resolveReadableReference(boundAppId, params.appId, referencedWorkbenches, true);
        const op =
          target.kind === 'reference'
            ? {
                type: 'reference.read_file',
                source: target.ref.source,
                ...(target.ref.appId ? { appId: target.ref.appId } : {}),
                ...(target.ref.cloudWorkbenchId ? { cloudWorkbenchId: target.ref.cloudWorkbenchId } : {}),
                ...(target.ref.providerPluginId ? { providerPluginId: target.ref.providerPluginId } : {}),
                path: params.path,
                ...(params.startLine !== undefined ? { startLine: params.startLine } : {}),
                ...(params.endLine !== undefined ? { endLine: params.endLine } : {}),
              }
            : {
                type: 'app.read_file',
                appId: target.appId,
                path: params.path,
                ...(params.source ? { source: params.source } : {}),
                ...(params.startLine !== undefined ? { startLine: params.startLine } : {}),
                ...(params.endLine !== undefined ? { endLine: params.endLine } : {}),
              };
        const res = (await invoke(op, signal)) as {
          appId: string;
          path: string;
          source: string;
          totalLines: number;
          totalChars: number;
          startLine: number;
          endLine: number;
          hasMore: boolean;
          nextStartLine: number | null;
          lines: string[];
        };
        const width = Math.max(2, String(Math.max(res.endLine, 1)).length);
        const numbered = res.lines
          .map((line, idx) => `${String(res.startLine + idx).padStart(width, ' ')} | ${line}`)
          .join('\n');
        const header = [
          `File: ${res.path} (source: ${res.source}, lines ${res.startLine}-${res.endLine} of ${res.totalLines}, ${res.totalChars} chars)`,
          ...(res.hasMore && res.nextStartLine !== null
            ? [
                `[More lines available: call workbench_read_file({ path: ${JSON.stringify(res.path)}, source: "${res.source}", startLine: ${res.nextStartLine} })]`,
              ]
            : []),
        ].join('\n');
        const text = numbered ? `${header}\n${numbered}` : `${header}\n[Empty slice]`;
        return {
          content: [{ type: 'text' as const, text }],
          details: {
            appId: res.appId,
            path: res.path,
            source: res.source,
            startLine: res.startLine,
            endLine: res.endLine,
            totalLines: res.totalLines,
            totalChars: res.totalChars,
            hasMore: res.hasMore,
          },
        };
      },
    }),
    defineTool({
      name: 'workbench_sync_collection',
      label: 'Sync Managed Edge Collection Schema',
      description:
        'Create or evolve an Edge PostgreSQL Managed Collection (`app_data.*`) bound to this workbench. Supports `dry_run` preview and automatic non-destructive migrations (add nullable/default column, add index). Destructive changes (drop column, narrow type, drop not-null violation) return a `destructive_schema_change` diff — ALWAYS confirm with the user via `ask_user` BEFORE passing `confirm_destructive: true`.',
      parameters: Type.Object({
        appId: scopedAppIdParam,
        name: Type.String({ description: 'Snake_case collection name, e.g. production_tasks.' }),
        display_name: Type.String({ description: 'Human-readable table title.' }),
        description: Type.Optional(Type.String()),
        fields: Type.Array(
          Type.Object({
            name: Type.String(),
            label: Type.Optional(Type.String()),
            type: Type.Union([
              Type.Literal('string'),
              Type.Literal('text'),
              Type.Literal('integer'),
              Type.Literal('number'),
              Type.Literal('decimal'),
              Type.Literal('boolean'),
              Type.Literal('date'),
              Type.Literal('datetime'),
              Type.Literal('enum'),
              Type.Literal('json'),
              Type.Literal('file'),
              Type.Literal('user_ref'),
              Type.Literal('relation'),
            ]),
            nullable: Type.Optional(Type.Boolean()),
            is_unique: Type.Optional(Type.Boolean()),
            is_indexed: Type.Optional(Type.Boolean()),
            default_value: Type.Optional(Type.Any()),
            enum_values: Type.Optional(Type.Union([Type.Array(Type.String()), Type.Null()])),
            validation: Type.Optional(Type.Union([Type.Record(Type.String(), Type.Any()), Type.Null()])),
            readonly_for_non_admin: Type.Optional(Type.Boolean()),
          }),
          { minItems: 1 },
        ),
        unique_keys: Type.Optional(Type.Array(Type.Array(Type.String()))),
        enable_realtime: Type.Optional(Type.Boolean()),
        enable_soft_delete: Type.Optional(Type.Boolean()),
        dry_run: Type.Optional(Type.Boolean()),
        confirm_destructive: Type.Optional(Type.Boolean()),
      }),
      execute: async (_id, params, signal) => {
        const { appId, ...spec } = params;
        return callTool(
          { type: 'collection.sync', appId: resolveScopedAppId(boundAppId, appId), spec },
          signal,
        );
      },
    }),
    defineTool({
      name: 'workbench_get_function',
      label: 'Inspect Edge Cloud Function',
      description:
        'Read the latest TypeScript source files (`source_files`), `entry_file`, `manifest_json`, and `editable` flag for a workbench cloud function or authorized org function. Pass `summary_only: true` when you only need manifest/endpoints/file line counts instead of full source code. NEVER call this on foreign (`其他工作台`) functions just to inspect `defineEdgeExtension` syntax — use the canonical skeleton in `workbench_sync_function` directly.',
      parameters: Type.Object({
        appId: scopedAppIdParam,
        key: Type.String({
          description:
            'Function key (e.g. `wb_xxxx.plan_scheduler`, unprefixed slug `plan_scheduler`, or `org.notify`).',
        }),
        summary_only: Type.Optional(
          Type.Boolean({
            description: 'If true, omit full `source_files` content and return `source_stats` ({ lines, chars }) plus metadata/manifest.',
          }),
        ),
      }),
      execute: async (_id, params, signal) => {
        const target = resolveReadableReference(boundAppId, params.appId, referencedWorkbenches, true);
        if (target.kind === 'reference') {
          const { ref } = target;
          return callTool(
            {
              type: 'function.get',
              ...(ref.source === 'cloud' && ref.cloudWorkbenchId
                ? {
                    cloudWorkbenchId: ref.cloudWorkbenchId,
                    ...(ref.providerPluginId ? { providerPluginId: ref.providerPluginId } : {}),
                  }
                : { appId: ref.appId || ref.refId }),
              key: params.key,
              ...(params.summary_only !== undefined ? { summaryOnly: params.summary_only } : {}),
            },
            signal,
          );
        }
        return callTool(
          {
            type: 'function.get',
            appId: target.appId,
            key: params.key,
            ...(params.summary_only !== undefined ? { summaryOnly: params.summary_only } : {}),
          },
          signal,
        );
      },
    }),
    defineTool({
      name: 'workbench_sync_function',
      label: 'Deploy Workbench Cloud Function',
      description:
        'Compile and deploy a Directus-style TypeScript Cloud Function extension (`endpoints`, `hooks`, `schedules`) via `@motus-ai/edge-function-sdk` (`defineEdgeExtension`), and mirror deployed source + `function.json` into `.staging/<appId>/functions/<slug>/` (typechecked by `workbench_verify` and persisted in Git/`.seedapp`/Fork). ' +
        'Canonical skeleton:\n' +
        '```ts\n' +
        "import { defineEdgeExtension } from '@motus-ai/edge-function-sdk';\n" +
        'export default defineEdgeExtension({\n' +
        '  endpoints: {\n' +
        "    batch_import: { executionMode: 'sync', handler: async (ctx) => ctx.items.transaction((tx) => tx.upsertMany('orders', (ctx.input as any).rows ?? [], ['order_no'])) },\n" +
        "    run_job: { executionMode: 'async', handler: async (ctx) => { ctx.progress(50, '运行中'); if (ctx.signal.aborted) return { aborted: true }; ctx.progress(100, '完成'); return { ok: true }; } },\n" +
        '  },\n' +
        "  hooks: [{ name: 'calc', collection: 'orders', events: ['beforeCreate', 'beforeUpdate'], handler: (ctx) => {\n" +
        "    if (ctx.trigger.op === 'create') return { items: (ctx.trigger.items ?? []).map((r) => ({ ...r, total: Number(r.qty ?? 0) * Number(r.unit_price ?? 0) })) };\n" +
        "    const p = ctx.trigger.patch ?? {}; const m = { ...(ctx.trigger.previousItem ?? {}), ...(ctx.trigger.item ?? {}), ...p };\n" +
        "    return ('qty' in p || 'unit_price' in p || m.total == null) ? { patch: { ...p, total: Number(m.qty ?? 0) * Number(m.unit_price ?? 0) } } : { patch: p };\n" +
        '  }}],\n' +
        '});\n' +
        '```\n' +
        'Also `ctx.datasets.query/queryAll`, `ctx.excel.parse/build`, `ctx.files`, `ctx.cache`, `ctx.http`, `ctx.ai` (`embed`, `rerank`, `generateText`, `generateObject` via platform models when Edge admin enables the function `ai` permission — zero custom API keys or HTTP whitelist needed), `ctx.notify` (`wecom`/`dingtalk` REQUIRE `userIds` e.g. `[ctx.user.id]` or explicit `touser`/`userid_list`; `wecom` natively supports `file: { filename, data_base64, mime_type }` or `{ fileId }` up to 20 MB). Call `workbench_get_function` only before editing an existing function of THIS workbench. Pass `source_files` OR `source_dir`. Returns compact metadata & manifest summary.',
      parameters: Type.Object({
        appId: scopedAppIdParam,
        key: Type.String({
          description:
            'Snake_case function slug (e.g. plan_scheduler or export_report) or current-workbench prefixed key (`wb_<shortId>.<slug>`).',
        }),
        name: Type.String({ description: 'Human-readable function display name.' }),
        description: Type.Optional(Type.String()),
        entry_file: Type.Optional(
          Type.String({ description: 'Relative entry file in source_files (default "index.ts").' }),
        ),
        source_files: Type.Optional(
          Type.Record(Type.String(), Type.String(), {
            description:
              'Map of relative file paths to TypeScript/JS contents, e.g. { "index.ts": "import { defineEdgeExtension } from \'@motus-ai/edge-function-sdk\'; ..." }.',
          }),
        ),
        source_dir: Type.Optional(
          Type.String({
            description:
              'Optional staging subdirectory (relative to .staging/<appId>, defaults to `functions/<slug>`) when TypeScript files were written directly on disk.',
          }),
        ),
        execution_mode: Type.Optional(Type.Union([Type.Literal('sync'), Type.Literal('async')])),
        concurrency_mode: Type.Optional(
          Type.Union([Type.Literal('unlimited'), Type.Literal('single_flight')]),
        ),
        expose_as_agent_tool: Type.Optional(Type.Boolean()),
        enabled: Type.Optional(Type.Boolean()),
        changelog: Type.Optional(Type.String()),
      }),
      execute: async (_id, params, signal) => {
        const { appId, key, source_dir, ...spec } = params;
        const raw = (await invoke(
          {
            type: 'function.sync',
            appId: resolveScopedAppId(boundAppId, appId),
            key,
            spec,
            ...(source_dir ? { sourceDir: source_dir } : {}),
          },
          signal,
        )) as Record<string, unknown> | null;
        if (!raw || typeof raw !== 'object') {
          return { content: [{ type: 'text' as const, text: formatToolJson(raw) }], details: raw };
        }
        const fn = raw.function && typeof raw.function === 'object' ? (raw.function as Record<string, unknown>) : null;
        const ver = raw.version && typeof raw.version === 'object' ? (raw.version as Record<string, unknown>) : null;
        const compact = {
          ...(fn
            ? {
                function: {
                  id: fn.id,
                  key: fn.key,
                  name: fn.name,
                  scope: fn.scope,
                  execution_mode: fn.execution_mode,
                  concurrency_mode: fn.concurrency_mode,
                  current_version: fn.current_version,
                  enabled: fn.enabled,
                  manifest_json: fn.manifest_json,
                },
              }
            : {}),
          ...(ver
            ? {
                version: {
                  id: ver.id,
                  version: ver.version,
                  entry_file: ver.entry_file,
                  bundle_sha256: ver.bundle_sha256,
                },
              }
            : {}),
          ...(Array.isArray(raw.diagnostics) && raw.diagnostics.length ? { diagnostics: raw.diagnostics } : {}),
          ...(typeof raw.local_dir === 'string' ? { local_dir: raw.local_dir } : {}),
          ...(!fn && !ver ? raw : {}),
        };
        return { content: [{ type: 'text' as const, text: formatToolJson(compact) }], details: compact };
      },
    }),
    defineTool({
      name: 'workbench_delete_function',
      label: 'Delete Workbench Cloud Function',
      description: 'Delete an owned workbench-scoped Cloud Function.',
      parameters: Type.Object({
        appId: scopedAppIdParam,
        key: Type.String({ description: 'Function key or slug to delete.' }),
      }),
      execute: async (_id, params, signal) =>
        callTool(
          { type: 'function.delete', appId: resolveScopedAppId(boundAppId, params.appId), key: params.key },
          signal,
        ),
    }),
    defineTool({
      name: 'workbench_test_function',
      label: 'Test Workbench Cloud Function',
      description:
        'Execute a Cloud Function endpoint and inspect `run_id`, `status`, `output`, `logs`, `metrics`, and `duration_ms`. When `wait` is omitted or `true` (default), automatically waits up to 25s for `async` endpoints to finish so no manual polling is needed.',
      parameters: Type.Object({
        appId: scopedAppIdParam,
        key: Type.String({ description: 'Function key or workbench slug.' }),
        action: Type.Optional(Type.String({ description: 'Endpoint name inside manifest.endpoints (defaults to default or sole endpoint).' })),
        input: Type.Optional(Type.Record(Type.String(), Type.Any())),
        async: Type.Optional(Type.Boolean()),
        lock_key: Type.Optional(Type.String()),
        wait: Type.Optional(Type.Boolean({ description: 'Wait briefly for async runs to settle before returning (default true).' })),
      }),
      execute: async (_id, params, signal) => {
        const raw = (await invoke(
          {
            type: 'function.test',
            appId: resolveScopedAppId(boundAppId, params.appId),
            key: params.key,
            ...(params.action ? { action: params.action } : {}),
            ...(params.input ? { input: params.input } : {}),
            ...(params.async !== undefined ? { async: params.async } : {}),
            ...(params.lock_key ? { lockKey: params.lock_key } : {}),
            ...(params.wait !== undefined ? { wait: params.wait } : {}),
          },
          signal,
        )) as Record<string, unknown> | null;
        if (raw && typeof raw === 'object' && Array.isArray(raw.logs) && raw.logs.length > 20) {
          const compact = { ...raw, logs: raw.logs.slice(-20) };
          return { content: [{ type: 'text' as const, text: formatToolJson(compact) }], details: compact };
        }
        return { content: [{ type: 'text' as const, text: formatToolJson(raw) }], details: raw };
      },
    }),
    defineTool({
      name: 'workbench_list_function_runs',
      label: 'List Cloud Function Runs',
      description: 'List recent execution runs, statuses, and compact log tails for a Cloud Function (default limit 5).',
      parameters: Type.Object({
        appId: scopedAppIdParam,
        key: Type.String({ description: 'Function key or UUID.' }),
        limit: Type.Optional(Type.Number()),
      }),
      execute: async (_id, params, signal) => {
        const clampedLimit =
          typeof params.limit === 'number' && Number.isFinite(params.limit)
            ? Math.max(1, Math.min(20, Math.round(params.limit)))
            : 5;
        const raw = (await invoke(
          {
            type: 'function.runs',
            appId: resolveScopedAppId(boundAppId, params.appId),
            key: params.key,
            limit: clampedLimit,
          },
          signal,
        )) as { runs?: Array<Record<string, unknown>> } | null;
        if (raw && typeof raw === 'object' && Array.isArray(raw.runs)) {
          const compactRuns = raw.runs.slice(0, clampedLimit).map((r) => {
            const rawLogs = Array.isArray(r.logs_json) ? r.logs_json : [];
            const logsTail = rawLogs.slice(-10).map((entry) => {
              if (!entry || typeof entry !== 'object') return entry;
              const rec = entry as Record<string, unknown>;
              const msg = typeof rec.message === 'string' && rec.message.length > 160 ? `${rec.message.slice(0, 160)}…` : rec.message;
              return { ...rec, message: msg };
            });
            const outStr = r.output_json !== undefined && r.output_json !== null ? JSON.stringify(r.output_json) : '';
            const outputSummary =
              outStr.length > 600 ? `${outStr.slice(0, 600)}… (${outStr.length} chars)` : r.output_json;
            return {
              id: r.id,
              version: r.version,
              trigger_kind: r.trigger_kind,
              entry_name: r.entry_name,
              execution_mode: r.execution_mode,
              status: r.status,
              progress_pct: r.progress_pct,
              progress_message: r.progress_message,
              duration_ms: r.duration_ms,
              ...(r.error_message ? { error_message: r.error_message } : {}),
              output: outputSummary,
              logs: logsTail,
              ...(r.metrics_json ? { metrics: r.metrics_json } : {}),
            };
          });
          const compact = { runs: compactRuns };
          return { content: [{ type: 'text' as const, text: formatToolJson(compact) }], details: compact };
        }
        return { content: [{ type: 'text' as const, text: formatToolJson(raw) }], details: raw };
      },
    }),
    defineTool({
      name: 'workbench_install_packages',
      label: 'Install npm Packages',
      description:
        'Install public pure-browser npm packages (e.g. ["echarts"], ["@dnd-kit/core@^6.3.1"], ["xlsx", "dayjs"]) into this workbench micro-app without requiring local Node/npm and without running lifecycle scripts. Always call this before importing third-party packages outside the preloaded host runtime.',
      parameters: Type.Object({
        appId: scopedAppIdParam,
        packages: Type.Array(
          Type.String({
            description: 'npm package names with optional semver range or tag, e.g. "echarts" or "@xyflow/react@^12.0.0".',
          }),
          { minItems: 1 },
        ),
      }),
      execute: async (_id, params, signal) =>
        callTool(
          { type: 'packages.install', appId: resolveScopedAppId(boundAppId, params.appId), packages: params.packages },
          signal,
        ),
    }),
    defineTool({
      name: 'workbench_write_staging',
      label: 'Write Workbench Staging Files',
      description:
        'Write new files OR apply small targeted string-replacement `edits` inside the app staging directory (`App.tsx`, `meta.json`, `components/*.tsx`, `locales/*.json`). Prefer `edits` for tiny fixes (never call external `edit_file` on `.staging/*` paths!). Automatically compiles and hot-reloads the live sandbox preview on every valid call (zero Git commits).',
      parameters: Type.Object({
        appId: scopedAppIdParam,
        files: Type.Optional(
          Type.Record(Type.String(), Type.String(), {
            description:
              'Map of relative file path (e.g. "App.tsx", "components/MetricsSection.tsx") to full file contents.',
          }),
        ),
        edits: Type.Optional(
          Type.Array(
            Type.Object({
              path: Type.String({ description: 'Relative staging file path, e.g. "components/OverviewSection.tsx".' }),
              oldText: Type.String({ description: 'Exact substring currently in the staging file to replace.' }),
              newText: Type.String({ description: 'Replacement text.' }),
            }),
            { minItems: 1 },
          ),
        ),
        deleteFiles: Type.Optional(
          Type.Array(
            Type.String({
              description: 'Optional relative file paths to delete from staging (cannot delete meta.json or App.tsx).',
            }),
          ),
        ),
      }),
      execute: async (_id, params, signal) =>
        callTool(
          {
            type: 'staging.write',
            appId: resolveScopedAppId(boundAppId, params.appId),
            ...(params.files ? { files: params.files } : {}),
            ...(Array.isArray(params.edits) && params.edits.length ? { edits: params.edits } : {}),
            ...(Array.isArray(params.deleteFiles) && params.deleteFiles.length
              ? { deleteFiles: params.deleteFiles }
              : {}),
          },
          signal,
        ),
    }),
    defineTool({
      name: 'workbench_verify',
      label: 'Verify & Compile Workbench App',
      description:
        'Run meta validation, security/cache_policy/authoring guardrail static checks (no raw <select>/<table>, no unreferenced foreign wb_* tables, include_total check, valid non-hollow actions), TypeScript typecheck, esbuild bundling, and Tailwind CSS build on staging before publishing.',
      parameters: Type.Object({
        appId: scopedAppIdParam,
        runTypecheck: Type.Optional(Type.Boolean()),
      }),
      execute: async (_id, params, signal) => {
        const allowedForeignCollections = Array.from(
          new Set((referencedWorkbenches ?? []).flatMap((ref) => ref.managedCollectionKeys ?? [])),
        );
        return callTool(
          {
            type: 'app.verify',
            appId: resolveScopedAppId(boundAppId, params.appId),
            target: 'staging',
            runTypecheck: params.runTypecheck ?? true,
            ...(allowedForeignCollections.length > 0 ? { allowedForeignCollections } : {}),
          },
          signal,
        );
      },
    }),
    defineTool({
      name: 'workbench_publish',
      label: 'Publish Workbench App',
      description:
        'Verify staging, atomically publish the app, create a Git commit, and push HMR to the live sandbox iframe.',
      parameters: Type.Object({
        appId: scopedAppIdParam,
        commitMessage: Type.Optional(Type.String()),
        userIntent: Type.Optional(Type.String()),
      }),
      execute: async (_id, params, signal) => {
        const allowedForeignCollections = Array.from(
          new Set((referencedWorkbenches ?? []).flatMap((ref) => ref.managedCollectionKeys ?? [])),
        );
        return callTool(
          {
            ...params,
            type: 'app.publish',
            appId: resolveScopedAppId(boundAppId, params.appId),
            ...(allowedForeignCollections.length > 0 ? { allowedForeignCollections } : {}),
          },
          signal,
        );
      },
    }),
    defineTool({
      name: 'workbench_git_log',
      label: 'Workbench Git Log',
      description: 'List recent Git commits for the workbench or a specific app.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        limit: Type.Optional(Type.Number()),
      }),
      execute: async (_id, params, signal) => {
        const scopedAppId = resolveScopedAppId(boundAppId, params.appId, false);
        return callTool(
          { ...params, ...(scopedAppId ? { appId: scopedAppId } : {}), type: 'git.log' },
          signal,
        );
      },
    }),
    defineTool({
      name: 'workbench_git_diff',
      label: 'Workbench Git Diff',
      description: 'Compare current published source files of an app against a commit OID.',
      parameters: Type.Object({
        appId: scopedAppIdParam,
        oid: Type.Optional(Type.String()),
      }),
      execute: async (_id, params, signal) =>
        callTool(
          { ...params, type: 'git.diff', appId: resolveScopedAppId(boundAppId, params.appId) },
          signal,
        ),
    }),
    defineTool({
      name: 'workbench_git_revert',
      label: 'Revert Workbench App Code',
      description: 'Restore an app source tree to a previous commit OID while preserving Edge Managed Collection data.',
      parameters: Type.Object({
        appId: scopedAppIdParam,
        oid: Type.String(),
        restoreData: Type.Optional(Type.Boolean()),
      }),
      execute: async (_id, params, signal) =>
        callTool(
          { ...params, type: 'git.revert', appId: resolveScopedAppId(boundAppId, params.appId) },
          signal,
        ),
    }),
    ...buildWorkbenchLocalFileTools(invoke, supportsImageInput),
    defineTool({
      name: 'workbench_preview_dataset',
      label: 'Preview Enterprise Dataset',
      description:
        'Fetch a bounded read-only sample (up to 5 real rows) from either an authorized enterprise dataset OR an Edge Managed Collection (`plg_*.*`, `wb_*.*`, `org.*`) to inspect actual value formats, enums, date strings, and numeric units before writing `useItems` UI code. Only declare external enterprise datasets in `meta.json` `datasets`; NEVER add `plg_*` / `wb_*` / `org.*` managed collection keys to `meta.json` `datasets`.',
      parameters: Type.Object({
        datasetId: Type.String({
          description:
            'Dataset ID from [Referenced live enterprise datasets] / _runtime/data-catalog.md, or a Managed Collection key (`plg_*.*`, `wb_*.*`, `org.*`) from ### Edge Managed Collections & Cloud Functions.',
        }),
        providerPluginId: Type.Optional(
          Type.String({
            description: 'Optional enterprise connector plugin ID to disambiguate identical datasetId across organizations.',
          }),
        ),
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
      execute: async (_id, params, signal) => {
        const ref = params.datasetId.trim();
        const isManagedCollectionKey = /^(?:plg_[a-z0-9_]+|wb_[a-z0-9_]+|org)\.[a-z][a-z0-9_]{0,63}$/i.test(ref);
        if (isManagedCollectionKey && boundAppId) {
          const parsedLimit = Number(params.limit ?? 5);
          const boundedLimit = Number.isFinite(parsedLimit)
            ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 5)
            : 5;
          return callTool(
            {
              type: 'edge.command',
              appId: boundAppId,
              command: {
                type: 'items.query',
                collection: ref,
                query: {
                  limit: boundedLimit,
                  include_total: true,
                  ...(params.select ? { select: params.select } : {}),
                  ...(params.filters ? { filters: params.filters } : {}),
                  ...(params.sort
                    ? {
                        sort: params.sort.map((s) => ({
                          field: s.field,
                          dir: s.direction === 'desc' ? 'desc' : 'asc',
                        })),
                      }
                    : {}),
                },
              },
            },
            signal,
          );
        }
        const resolvedProvider =
          params.providerPluginId?.trim() ||
          resolveReferencedProviderPluginId(params.datasetId, referencedWorkbenches);
        return callTool(
          {
            type: 'dataset.preview',
            ...params,
            ...(resolvedProvider ? { providerPluginId: resolvedProvider } : {}),
          },
          signal,
        );
      },
    }),
    buildWorkbenchPageInspectionTool(invoke, { supportsImageInput, boundAppId }),
  ];
}

function formatAppAgentsSection(files?: Record<string, string>): string | null {
  const raw = files?.['AGENTS.md']?.trim();
  if (!raw) return null;
  return [
    '### App-Specific Instructions (AGENTS.md)',
    '> Project-level domain notes for this micro-app only (platform security, sandbox, and app-scope boundaries remain enforced):',
    raw,
  ].join('\n');
}

function summarizeDatasetBlock(block: string, level: 1 | 2): string {
  const lines = block.split('\n');
  const heading = lines[0] ?? '';
  const fieldStartIdx = lines.findIndex((line) => /^-\s*(字段清单|Fields)[:：]/.test(line.trim()));
  const fieldLines =
    fieldStartIdx >= 0
      ? lines.slice(fieldStartIdx + 1).filter((line) => /^\s+-\s+/.test(line))
      : [];

  const headerAndMeta = (fieldStartIdx >= 0 ? lines.slice(0, fieldStartIdx) : lines).filter((line) => {
    const t = line.trim();
    if (!t) return false;
    if (level === 2 && /^-\s*允许操作[:：]/.test(t)) return false;
    return true;
  });

  if (fieldLines.length === 0) {
    return headerAndMeta.join('\n');
  }

  if (level === 2) {
    headerAndMeta.push(`- 字段数：${fieldLines.length}（调用 \`workbench_preview_dataset\` 查看样本与字段值格式）`);
    return headerAndMeta.join('\n') || heading;
  }

  const compactFields = fieldLines.slice(0, 20).map((line) => {
    const match = line.match(/^\s+-\s+`([^`]+)`(?:（([^，）]+))?/);
    if (!match) return line.trim().replace(/^-\s*/, '');
    return match[2] ? `\`${match[1]}\`(${match[2]})` : `\`${match[1]}\``;
  });
  const suffix = fieldLines.length > 20 ? ` 等 ${fieldLines.length} 个` : '';
  headerAndMeta.push(`- 字段（${fieldLines.length}）：${compactFields.join(', ')}${suffix}`);
  return headerAndMeta.join('\n');
}

function extractDatasetIdFromBlock(block: string): string | null {
  const firstLine = block.split('\n', 1)[0] ?? '';
  const match = firstLine.match(/`([^`]+)`/);
  return match?.[1]?.trim() || null;
}

function summarizeDatasetOneLine(block: string): string {
  const lines = block.split('\n');
  const firstLine = (lines[0] ?? '').replace(/^##\s*/, '').trim();
  const match = firstLine.match(/^(.+?)\s*\(\`([^`]+)\`\)\s*$/);
  const displayName = match?.[1]?.trim() || firstLine;
  const datasetId = match?.[2]?.trim() || extractDatasetIdFromBlock(block);

  let shortDesc = '';
  for (const rawLine of lines.slice(1, 5)) {
    const t = rawLine.trim();
    if (!t || /^-\s*(允许操作|留存策略|字段|Allowed|Cache|Fields)[:：（(]/i.test(t)) continue;
    const stripped = t.replace(/^-\s*(?:描述|Description)[:：]\s*/i, '').trim();
    if (stripped) {
      shortDesc = stripped.length > 42 ? `${stripped.slice(0, 42)}…` : stripped;
      break;
    }
  }

  if (datasetId) {
    return `- \`${datasetId}\` — ${displayName}${shortDesc && shortDesc !== displayName ? `（${shortDesc}）` : ''}`;
  }
  return `- ${firstLine}${shortDesc ? `（${shortDesc}）` : ''}`;
}

function compactRelationBlocksForContext(
  relationBlocks: string[],
  prioritySet: Set<string>,
  maxChars = 4000,
): string {
  if (relationBlocks.length === 0) return '';
  const combined = relationBlocks.join('\n\n');
  if (combined.length <= maxChars) return combined;

  const lines = combined.split('\n');
  const headerLines: string[] = [];
  const bulletLines: string[] = [];
  for (const line of lines) {
    if (/^\s*-\s+/.test(line)) {
      bulletLines.push(line);
    } else if (bulletLines.length === 0) {
      headerLines.push(line);
    }
  }
  if (bulletLines.length === 0) {
    return combined.slice(0, maxChars);
  }

  const ordered =
    prioritySet.size > 0
      ? [
          ...bulletLines.filter((line) =>
            Array.from(prioritySet).some((id) => line.includes(`\`${id}.`) || line.includes(id)),
          ),
          ...bulletLines.filter(
            (line) => !Array.from(prioritySet).some((id) => line.includes(`\`${id}.`) || line.includes(id)),
          ),
        ]
      : bulletLines;

  const out: string[] = [...headerLines];
  let len = out.join('\n').length;
  let kept = 0;
  for (const line of ordered) {
    if (len + line.length + 1 > maxChars && kept > 0) break;
    out.push(line);
    len += line.length + 1;
    kept += 1;
  }
  const omitted = bulletLines.length - kept;
  if (omitted > 0) {
    out.push(`- ...（其余 ${omitted} 条跨表关联关系已省略，查询相关表后按 \`workbench_preview_dataset\` 核对）`);
  }
  return out.join('\n');
}

/**
 * Formats `_runtime/data-catalog.md` for LLM context injection without ever silently slicing off
 * trailing datasets or the Entity Relations section.
 */
export function formatDataCatalogForContext(
  rawMarkdown: string,
  maxChars = 12000,
  options?: { priorityDatasetIds?: Iterable<string> },
): string {
  const trimmed = rawMarkdown.trim();
  if (!trimmed) return '';
  if (trimmed.length <= maxChars) return trimmed;

  const blocks = trimmed.split(/\n(?=## )/);
  const preamble = blocks[0]?.startsWith('## ') ? '' : (blocks.shift() ?? '');
  const relationBlocks: string[] = [];
  const datasetBlocks: string[] = [];

  for (const block of blocks) {
    const firstLine = block.split('\n', 1)[0] ?? '';
    if (/^## .*(Entity Relations|数据集关联关系)/i.test(firstLine)) {
      relationBlocks.push(block);
    } else {
      datasetBlocks.push(block);
    }
  }

  if (datasetBlocks.length === 0) {
    return trimmed;
  }

  const buildOutput = (level: 1 | 2) => {
    const summarizedDatasets = datasetBlocks.map((block) => summarizeDatasetBlock(block, level));
    return [
      preamble,
      ...summarizedDatasets,
      ...relationBlocks,
      '> 目录已按紧凑模式摘要以保留全部数据集与关联关系；构建或查询前请调用 `workbench_preview_dataset`（limit 3-5）查看真实样本与完整字段值格式。',
    ]
      .filter(Boolean)
      .join('\n\n');
  };

  const level1 = buildOutput(1);
  if (level1.length <= maxChars * 2) {
    return level1;
  }
  const level2 = buildOutput(2);
  if (level2.length <= Math.max(maxChars, 16000)) {
    return level2;
  }

  // Level 3: for large enterprise catalogs (e.g. 50-200+ datasets), expand only datasets bound to
  // the current workbench (or prioritized by caller) and list all others as a 1-line index.
  const prioritySet = new Set(
    Array.from(options?.priorityDatasetIds ?? [], (id) => String(id).trim()).filter(Boolean),
  );
  const priorityBlocks: string[] = [];
  const otherBlocks: string[] = [];
  for (const block of datasetBlocks) {
    const datasetId = extractDatasetIdFromBlock(block);
    if (datasetId && prioritySet.has(datasetId)) {
      priorityBlocks.push(block);
    } else {
      otherBlocks.push(block);
    }
  }

  const parts: string[] = [];
  if (preamble) parts.push(preamble);
  if (priorityBlocks.length > 0) {
    parts.push(
      [
        `### 当前工作台关联数据集详情（${priorityBlocks.length} 张）`,
        ...priorityBlocks.map((block) => summarizeDatasetBlock(block, 1)),
      ].join('\n\n'),
    );
  }
  if (otherBlocks.length > 0) {
    parts.push(
      [
        `### 其他可用企业数据集索引（共 ${otherBlocks.length} 张，按需调用 \`workbench_preview_dataset\` 查看字段与样本）`,
        otherBlocks.map((block) => summarizeDatasetOneLine(block)).join('\n'),
      ].join('\n'),
    );
  }
  const compactRelations = compactRelationBlocksForContext(relationBlocks, prioritySet, 4000);
  if (compactRelations) {
    parts.push(compactRelations);
  }
  parts.push(
    '> 企业数据目录较多，未绑定表已切换为单行索引；使用任意表前请调用 `workbench_preview_dataset`（limit 3-5）查看真实字段名与样本。',
  );
  return parts.filter(Boolean).join('\n\n');
}

export type WorkbenchLiveInspectionInput = {
  manifest?: { activeAppId?: string; apps?: Array<{ id: string; name: string }> };
  app?: {
    appId: string;
    fileList?: string[];
    files: Record<string, string>;
    ddl: string[];
    samples: Record<string, Array<Record<string, unknown>>>;
    edgeCatalog?: Record<string, unknown> | null;
    commits: Array<{ oid: string; message: string }>;
    lastRuntimeError?: { message: string; stack?: string; timestamp: string };
  } | null;
  dataCatalogMd?: string;
  uiCatalogMd?: string;
};

const UI_CATALOG_LOOKUP_HINT =
  '> 如需查阅组件完整 Props 或 SDK Hook 类型签名，可调用 `workbench_inspect({ runtimeSymbols: ["DataTable", "Combobox", "useItems"] })` 按需读取 `_runtime/*.d.ts`。';

/**
 * Formats `_runtime/ui-catalog.md` for LLM context injection with a progressive-disclosure
 * pointer to `_runtime/*.d.ts` and an explicit truncation notice whenever bounded.
 */
export function formatUiCatalogForContext(raw: string, maxChars = 6000): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.length <= maxChars) {
    return `${trimmed}\n\n${UI_CATALOG_LOOKUP_HINT}`;
  }

  const lines = trimmed.split('\n');
  const kept: string[] = [];
  let len = 0;
  for (const line of lines) {
    const nextLen = len + line.length + (kept.length > 0 ? 1 : 0);
    if (nextLen > maxChars && kept.length > 0) break;
    kept.push(line);
    len = nextLen;
  }

  const omittedLines = Math.max(0, lines.length - kept.length);
  const truncationNotice = `> [已截断：UI 目录仅展示前 ${kept.length}/${lines.length} 行（省略 ${omittedLines} 行）。请调用 \`workbench_inspect({ includeUiCatalog: true })\` 获取完整目录，或使用 \`workbench_inspect({ runtimeSymbols: [...] })\` 按需查阅指定组件类型定义。]`;
  return `${kept.join('\n')}\n\n${truncationNotice}\n${UI_CATALOG_LOOKUP_HINT}`;
}

function readMetaSummary(files?: Record<string, string>): { description?: string; datasets?: string[] } | null {
  const metaJson = files?.['meta.json'];
  if (!metaJson) return null;
  try {
    return JSON.parse(metaJson) as { description?: string; datasets?: string[] };
  } catch {
    return null;
  }
}

function mergePriorityDatasetIds(
  primary: readonly string[] | undefined,
  extra: readonly string[] | undefined,
): string[] | undefined {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const id of [...(primary ?? []), ...(extra ?? [])]) {
    const trimmed = typeof id === 'string' ? id.trim() : '';
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    merged.push(trimmed);
  }
  return merged.length > 0 ? merged : undefined;
}

/**
 * Formats session-stable context for `workbench-build` (placed in `appendSystemPrompt`
 * so Pi SDK's prefix cache stays valid across turns without re-emitting changing diffs).
 */
export function formatWorkbenchStaticContext(
  inspection: WorkbenchLiveInspectionInput,
  options?: { extraPriorityDatasetIds?: string[] },
): string {
  const parts: string[] = ['## Workbench Live Context'];
  if (inspection.app) {
    parts.push(`- Active Target App ID: ${inspection.app.appId}`);
  } else {
    const appsList = inspection.manifest?.apps?.map((a) => `${a.id} (${a.name})`).join(', ') || '(none)';
    parts.push(`- Installed Workbench Apps: ${appsList}`);
    parts.push(`- Active App ID: ${inspection.manifest?.activeAppId || '(none)'}`);
  }
  const meta = readMetaSummary(inspection.app?.files);
  const formattedCatalog = inspection.dataCatalogMd
    ? formatDataCatalogForContext(inspection.dataCatalogMd, 12000, {
        priorityDatasetIds: mergePriorityDatasetIds(meta?.datasets, options?.extraPriorityDatasetIds),
      })
    : '';
  if (formattedCatalog) {
    parts.push(`### Authorized Data Catalog\n${formattedCatalog}`);
  }
  if (inspection.uiCatalogMd) {
    const compactUi = formatUiCatalogForContext(inspection.uiCatalogMd, 6000);
    if (compactUi) parts.push(compactUi);
  }
  return parts.join('\n\n');
}

function formatWorkbenchLiveTurnBody(inspection: WorkbenchLiveInspectionInput): string {
  if (!inspection.app) return '';
  const parts: string[] = [];
  const activeEntry = inspection.manifest?.apps?.find((a) => a.id === inspection.app!.appId);
  if (activeEntry) {
    parts.push(`- Active App: ${inspection.app.appId} (${activeEntry.name})`);
  }
  const meta = readMetaSummary(inspection.app.files);
  if (meta?.description) parts.push(`- App Purpose: ${meta.description}`);
  if (Array.isArray(meta?.datasets) && meta.datasets.length) {
    parts.push(`- Bound Datasets: ${meta.datasets.join(', ')}`);
  }
  const fileNames = inspection.app.fileList?.length
    ? inspection.app.fileList
    : Object.keys(inspection.app.files);
  parts.push(`- Active App Files: ${fileNames.join(', ') || '(none)'}`);
  const bundledPlaybooks = fileNames.filter((rel) => /^playbooks\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.ya?ml$/i.test(rel));
  if (bundledPlaybooks.length > 0) {
    const lines = bundledPlaybooks.map((rel) => {
      const slug = rel.replace(/^playbooks\//i, '').replace(/\.ya?ml$/i, '');
      return `- \`workbench:${slug}\` (${rel}) — invoke via \`browser_run_playbook({ playbook_id: "workbench:${slug}", params })\``;
    });
    parts.push(`### Bundled Delegate Playbooks (travels with .seedapp & cloud share)\n${lines.join('\n')}`);
  }
  if (inspection.app.ddl.length) {
    parts.push(`### Current Table Schema\n\`\`\`sql\n${inspection.app.ddl.join('\n')}\n\`\`\``);
  }
  const sampleKeys = Object.keys(inspection.app.samples);
  if (sampleKeys.length) {
    parts.push(
      `### Masked Samples (up to 3 rows/table)\n\`\`\`json\n${JSON.stringify(inspection.app.samples, null, 2).slice(0, 3000)}\n\`\`\``,
    );
  }
  if (inspection.app.edgeCatalog && typeof inspection.app.edgeCatalog === 'object') {
    const formatCompactSchemaSummary = (schema?: unknown, maxFields = 8): string => {
      if (!schema || typeof schema !== 'object' || Array.isArray(schema)) return '';
      const props = (schema as { properties?: unknown }).properties;
      if (!props || typeof props !== 'object' || Array.isArray(props)) return '';
      const entries = Object.entries(props as Record<string, unknown>);
      if (entries.length === 0) return '';
      const req = new Set(
        Array.isArray((schema as { required?: unknown }).required)
          ? (schema as { required: unknown[] }).required.map(String)
          : [],
      );
      const rendered = entries.slice(0, maxFields).map(([k, v]) => {
        const typeStr =
          v && typeof v === 'object' && typeof (v as { type?: unknown }).type === 'string'
            ? (v as { type: string }).type
            : 'any';
        return `${k}${req.has(k) ? '*' : ''}:${typeStr}`;
      });
      const overflow = entries.length > maxFields ? ` (+${entries.length - maxFields})` : '';
      return `{ ${rendered.join(', ')}${overflow} }`;
    };

    const managedCols = Array.isArray((inspection.app.edgeCatalog as { managed_collections?: unknown }).managed_collections)
      ? ((inspection.app.edgeCatalog as {
          managed_collections: Array<{
            key?: string;
            display_name?: string;
            scope?: string;
            owner_workbench_title?: string | null;
            owner_plugin_id?: string | null;
            owner_plugin_name?: string | null;
            default_access?: string | null;
            is_current_workbench?: boolean;
            inherited_from_upstream?: boolean;
            read_only?: boolean;
            fields?: Array<{ name?: string; type?: string }>;
          }>;
        }).managed_collections)
      : [];
    type CatalogFunctionItem = {
      key?: string;
      name?: string;
      description?: string;
      scope?: string;
      owner_workbench_id?: string | null;
      execution_mode?: string;
      expose_as_agent_tool?: boolean;
      enabled?: boolean;
      manifest_json?: {
        endpoints?: Record<
          string,
          {
            description?: string;
            execution_mode?: string;
            input_schema?: Record<string, unknown>;
            output_schema?: Record<string, unknown>;
          }
        >;
        hooks?: Array<{ name?: string; collection?: string; events?: string[] }>;
        schedules?: Record<string, { cron?: string; description?: string }>;
      };
    };
    const rawFns = Array.isArray((inspection.app.edgeCatalog as { functions?: unknown }).functions)
      ? ((inspection.app.edgeCatalog as { functions: CatalogFunctionItem[] }).functions)
      : [];
    const catalogFns = Array.isArray(
      (inspection.app.edgeCatalog as { catalog_functions?: unknown }).catalog_functions,
    )
      ? ((inspection.app.edgeCatalog as { catalog_functions: CatalogFunctionItem[] }).catalog_functions)
      : [];
    const availableKeySet = new Set(rawFns.map((f) => f.key).filter(Boolean));
    const currentWbPrefix = (() => {
      const ownCol = managedCols.find((c) => c.is_current_workbench && typeof c.key === 'string' && c.key.includes('.'));
      return ownCol?.key ? ownCol.key.slice(0, ownCol.key.indexOf('.') + 1) : '';
    })();
    const mergedFunctions = new Map<string, CatalogFunctionItem>();
    for (const f of [...rawFns, ...catalogFns]) {
      if (f.key && !mergedFunctions.has(f.key)) mergedFunctions.set(f.key, f);
    }
    const edgeFunctions = Array.from(mergedFunctions.values());
    if (managedCols.length > 0 || edgeFunctions.length > 0) {
      const collectionLines = managedCols.length
        ? managedCols.map((c) => {
            const origin =
              c.scope === 'org'
                ? '企业共享'
                : c.scope === 'plugin'
                  ? c.owner_plugin_name
                    ? `来自插件「${c.owner_plugin_name}」（可跨工作台读写，禁止建同名表覆盖）`
                    : c.owner_plugin_id
                      ? `来自插件「${c.owner_plugin_id}」（可跨工作台读写，禁止建同名表覆盖）`
                      : '来自插件（可跨工作台读写，禁止建同名表覆盖）'
                  : c.inherited_from_upstream
                    ? c.owner_workbench_title
                      ? `共享继承自「${c.owner_workbench_title}」（短表名直连，禁止同名建表覆盖）`
                      : '共享继承自上游工作台（短表名直连，禁止同名建表覆盖）'
                    : c.is_current_workbench
                      ? '本工作台'
                      : c.owner_workbench_title
                        ? `来自工作台「${c.owner_workbench_title}」`
                        : '其他工作台';
            const mode = c.read_only ? 'read-only' : 'read-write';
            const fieldSummary = Array.isArray(c.fields) && c.fields.length
              ? ` | fields: ${c.fields
                  .slice(0, 12)
                  .map((f) => `${f.name}:${f.type}`)
                  .join(', ')}${c.fields.length > 12 ? ` (+${c.fields.length - 12})` : ''}`
              : '';
            return `  - \`${c.key}\` (${c.display_name ?? c.key} · ${origin} · ${mode})${fieldSummary}`;
          })
        : ['  - (none yet — create via `workbench_sync_collection`)'];
      const functionLines = edgeFunctions.length
        ? edgeFunctions.map((f) => {
            const belongsToCurrent =
              f.scope === 'org'
                ? true
                : currentWbPrefix
                  ? String(f.key ?? '').startsWith(currentWbPrefix)
                  : availableKeySet.has(f.key);
            const origin =
              f.scope === 'org' ? '企业共享' : belongsToCurrent ? '本工作台' : '其他工作台';
            const agentTag = f.expose_as_agent_tool ? ' · AI工具' : '';
            const status = f.enabled === false ? ' · disabled' : '';
            const rawDesc = typeof f.description === 'string' ? f.description.trim().replace(/\s+/g, ' ') : '';
            const desc = rawDesc ? ` — ${rawDesc.slice(0, 120)}${rawDesc.length > 120 ? '…' : ''}` : '';
            const manifest = f.manifest_json ?? {};
            const endpointSummaries = Object.entries(manifest.endpoints ?? {}).map(([epName, ep]) => {
              const inSummary = formatCompactSchemaSummary(ep.input_schema);
              const outSummary = formatCompactSchemaSummary(ep.output_schema);
              const io = [inSummary ? `in:${inSummary}` : '', outSummary ? `out:${outSummary}` : '']
                .filter(Boolean)
                .join(' ');
              return `ep:${epName}(${ep.execution_mode ?? f.execution_mode ?? 'sync'}${io ? ` ${io}` : ''})`;
            });
            const hookSummaries = (manifest.hooks ?? []).map(
              (h) => `hook:${h.collection ?? '?'}[${Array.isArray(h.events) ? h.events.join(',') : 'all'}]`,
            );
            const scheduleSummaries = Object.entries(manifest.schedules ?? {}).map(
              ([sName, s]) => `cron:${sName}(${s.cron ?? '?'})`,
            );
            const manifestSummary = [...endpointSummaries, ...hookSummaries, ...scheduleSummaries].join(' | ');
            return `  - \`${f.key}\` (${f.name ?? f.key} · ${origin}${agentTag}${status})${desc}${manifestSummary ? ` | ${manifestSummary}` : ''}`;
          })
        : ['  - (none yet — deploy via `workbench_sync_function`)'];
      parts.push(
        [
          '### Edge Managed Collections & Cloud Functions',
          '- Collections:',
          ...collectionLines,
          '- Cloud Functions:',
          ...functionLines,
          ...(edgeFunctions.length > 0
            ? [
                '  > 修改已有工作台云函数前，请先调用 `workbench_get_function` 读取最新源码；部署后可用 `workbench_test_function` 直接试运行并查看日志。',
              ]
            : []),
        ].join('\n'),
      );
    }
  }
  if (inspection.app.commits.length) {
    parts.push(
      `### Recent Git Commits\n${inspection.app.commits
        .slice(0, 3)
        .map((c) => `- ${c.oid.slice(0, 7)} ${c.message.split('\n')[0]}`)
        .join('\n')}`,
    );
  }
  if (inspection.app.lastRuntimeError) {
    parts.push(
      `### Last Sandbox Runtime Error (${inspection.app.lastRuntimeError.timestamp})\n${inspection.app.lastRuntimeError.message}\n${inspection.app.lastRuntimeError.stack ?? ''}`,
    );
  }
  const appAgentsSection = formatAppAgentsSection(inspection.app.files);
  if (appAgentsSection) {
    parts.push(appAgentsSection);
  }
  return parts.join('\n\n');
}

export function formatWorkbenchTurnState(
  input: WorkbenchLiveInspectionInput | WorkbenchCopilotInspectionInput,
  mode: 'build' | 'copilot' = 'build',
): string {
  const body =
    mode === 'copilot'
      ? formatWorkbenchCopilotTurnBody(input as WorkbenchCopilotInspectionInput)
      : formatWorkbenchLiveTurnBody(input as WorkbenchLiveInspectionInput);
  return body ? `<workbench_turn_state>\n${body}\n</workbench_turn_state>` : '';
}

export function formatWorkbenchLiveContext(inspection: WorkbenchLiveInspectionInput): string {
  return [formatWorkbenchStaticContext(inspection), formatWorkbenchLiveTurnBody(inspection)]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Builds operational + analytical tools attached ONLY to the `workbench-copilot` profile.
 * Strictly excludes any source code mutation, build, publish, or git rollback tools.
 */
export function buildWorkbenchCopilotTools(
  invoke: WorkbenchHostInvoker,
  options?: {
    supportsImageInput?: boolean;
    appId?: string;
    referencedWorkbenches?: WorkbenchReferenceScopeEntry[];
    headless?: boolean;
  },
): ToolDefinition[] {
  const supportsImageInput = options?.supportsImageInput ?? true;
  const boundAppId = options?.appId?.trim() || '';
  const referencedWorkbenches = options?.referencedWorkbenches;
  const headless = options?.headless === true;
  const resolveAppId = (explicit?: string) => resolveScopedAppId(boundAppId, explicit, false);
  const callTool = async (operation: Record<string, unknown>, signal?: AbortSignal) => {
    const result = await invoke(operation, signal);
    return {
      content: [{ type: 'text' as const, text: formatToolJson(result) }],
      details: result,
    };
  };

  const livePageTools: ToolDefinition[] = headless
    ? []
    : [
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
      ];

  return [
    ...livePageTools,
    defineTool({
      name: 'workbench_preview_dataset',
      label: 'Preview Enterprise Dataset',
      description:
        'Fetch a bounded read-only sample (up to 5 real rows) from an authorized enterprise dataset to inspect actual column names, value formats, enums, date strings, and numeric units before querying or exporting.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        datasetId: Type.String({ description: 'Dataset ID from Authorized Data Catalog or @[dataset] mention.' }),
        providerPluginId: Type.Optional(
          Type.String({
            description: 'Optional enterprise connector plugin ID to disambiguate identical datasetId across organizations.',
          }),
        ),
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
      execute: async (_id, params, signal) => {
        const scope = resolveReadOnlyDataScope(boundAppId, params.appId, referencedWorkbenches);
        const resolvedProvider =
          params.providerPluginId?.trim() ||
          scope.refProviderPluginId ||
          resolveReferencedProviderPluginId(params.datasetId, referencedWorkbenches);
        return callTool(
          {
            type: 'dataset.preview',
            ...params,
            ...(resolvedProvider ? { providerPluginId: resolvedProvider } : {}),
            appId: scope.appId,
          },
          signal,
        );
      },
    }),
    defineTool({
      name: 'workbench_query_dataset',
      label: 'Query Enterprise Dataset',
      description:
        'Run read-only structured queries, cross-dataset SQL joins (`joins`), and aggregations (`select`, `filters`, `search`, `joins`, `group_by`, `time_buckets`, `metrics` including `count_distinct`, `having`, `sort`, `page`, `page_size`, `bypass_cache`) against authorized enterprise datasets. Use `joins` (referencing joined columns as `alias.field`) when answering questions that span multiple tables in the same SQL data source, and use `count_distinct` for distinct entity counts instead of exporting raw rows. NEVER treat a single page or `total: null` with `has_more: true` as the full count.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        datasetId: Type.String({ description: 'Dataset ID from Authorized Data Catalog or @[dataset] mention.' }),
        providerPluginId: Type.Optional(
          Type.String({
            description: 'Optional enterprise connector plugin ID to disambiguate identical datasetId across organizations.',
          }),
        ),
        select: Type.Optional(Type.Array(Type.String({ description: 'Columns to project for detail queries (use `alias.field` for joined columns).' }))),
        filters: Type.Optional(
          Type.Array(
            Type.Object({
              field: Type.String(),
              op: Type.Union(
                [
                  Type.Literal('eq'),
                  Type.Literal('neq'),
                  Type.Literal('gt'),
                  Type.Literal('gte'),
                  Type.Literal('lt'),
                  Type.Literal('lte'),
                  Type.Literal('in'),
                  Type.Literal('not_in'),
                  Type.Literal('contains'),
                  Type.Literal('not_contains'),
                  Type.Literal('starts_with'),
                  Type.Literal('between'),
                  Type.Literal('is_null'),
                  Type.Literal('is_not_null'),
                ],
                { description: 'Filter operator. Omit `value` for `is_null`/`is_not_null`; pass `[min, max]` for `between`.' },
              ),
              value: Type.Optional(Type.Any()),
            }),
          ),
        ),
        search: Type.Optional(
          Type.Object(
            {
              text: Type.String({ description: 'Keyword matched with OR LIKE across text columns.' }),
              fields: Type.Optional(Type.Array(Type.String())),
            },
            { description: 'Multi-field OR text search (e.g. match code OR name).' },
          ),
        ),
        joins: Type.Optional(
          Type.Array(
            Type.Object({
              dataset: Type.String({ description: 'Target dataset ID in the same SQL data source.' }),
              as: Type.String({ description: 'ASCII join alias matching ^[a-zA-Z_][a-zA-Z0-9_]{0,63}$ (cannot be `base`).' }),
              type: Type.Optional(
                Type.Union([Type.Literal('inner'), Type.Literal('left')], {
                  description:
                    'Join type ("inner" or "left", default "inner"). Use "inner" for required relation filters; use "left" when enriching with an optional lookup/dimension table so unmatched primary rows are preserved.',
                }),
              ),
              on: Type.Array(
                Type.Object({
                  left_field: Type.String({ description: 'Base field name or earlier join `alias.field`.' }),
                  right_field: Type.String({ description: 'Joined dataset field name.' }),
                }),
              ),
              filters: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Any()))),
            }),
            {
              description:
                'Controlled cross-dataset SQL joins within the same SQL source (max 3). Reference joined columns via `alias.field`. Also use `joins` when a base table only stores comma/semicolon-concatenated composite text while a normalized child/routing/mapping table exists in the same SQL source.',
            },
          ),
        ),
        group_by: Type.Optional(Type.Array(Type.String())),
        time_buckets: Type.Optional(
          Type.Array(
            Type.Object({
              field: Type.String(),
              bucket: Type.Union([
                Type.Literal('day'),
                Type.Literal('week'),
                Type.Literal('month'),
                Type.Literal('quarter'),
                Type.Literal('year'),
              ]),
              as: Type.String({ description: 'ASCII identifier only: ^[a-zA-Z_][a-zA-Z0-9_]{0,63}$.' }),
            }),
          ),
        ),
        metrics: Type.Optional(
          Type.Array(
            Type.Object({
              as: Type.String({ description: 'ASCII identifier only: ^[a-zA-Z_][a-zA-Z0-9_]{0,63}$ (no Chinese characters or spaces).' }),
              fn: Type.Union([
                Type.Literal('count'),
                Type.Literal('count_distinct'),
                Type.Literal('sum'),
                Type.Literal('avg'),
                Type.Literal('min'),
                Type.Literal('max'),
              ]),
              field: Type.Optional(Type.String({ description: 'Required for count_distinct/sum/avg/min/max; optional for count.' })),
            }),
          ),
        ),
        having: Type.Optional(
          Type.Array(
            Type.Object({
              field: Type.String({ description: 'Must reference an `as` alias declared in `metrics`.' }),
              op: Type.Union([
                Type.Literal('eq'),
                Type.Literal('neq'),
                Type.Literal('gt'),
                Type.Literal('gte'),
                Type.Literal('lt'),
                Type.Literal('lte'),
                Type.Literal('between'),
                Type.Literal('in'),
                Type.Literal('not_in'),
                Type.Literal('is_null'),
                Type.Literal('is_not_null'),
              ]),
              value: Type.Optional(Type.Any()),
            }),
          ),
        ),
        sort: Type.Optional(
          Type.Array(
            Type.Object({
              field: Type.String({ description: 'Dataset field, group_by field, time_buckets.as, or metrics.as alias.' }),
              direction: Type.Optional(Type.Union([Type.Literal('asc'), Type.Literal('desc')])),
            }),
          ),
        ),
        page: Type.Optional(Type.Number()),
        page_size: Type.Optional(Type.Number({ description: 'Rows per page (1-500, default 50; also capped by dataset max_page_size).' })),
        limit: Type.Optional(Type.Number({ description: 'Alias for `page_size` (1-500). Prefer `page_size`.' })),
        bypass_cache: Type.Optional(Type.Boolean({ description: 'Set true to bypass TTL cache and fetch live data.' })),
      }),
      execute: async (_id, params, signal) => {
        const { appId, datasetId, providerPluginId, limit, page_size, ...query } = params;
        const resolvedPageSize = page_size ?? limit;
        const scope = resolveReadOnlyDataScope(boundAppId, appId, referencedWorkbenches);
        const resolvedProvider =
          providerPluginId?.trim() ||
          scope.refProviderPluginId ||
          resolveReferencedProviderPluginId(datasetId, referencedWorkbenches);
        const result = await invoke(
          {
            type: 'dataset.query',
            appId: scope.appId || 'builtin.copilot',
            datasetId,
            ...(resolvedProvider ? { providerPluginId: resolvedProvider } : {}),
            query: {
              ...query,
              ...(resolvedPageSize !== undefined ? { page_size: resolvedPageSize } : {}),
            },
          },
          signal,
        );
        return {
          content: [{ type: 'text' as const, text: formatDatasetQueryToolJson(result) }],
          details: result,
        };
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
      execute: async (_id, params, signal) => {
        const scope = resolveReadOnlyDataScope(boundAppId, params.appId, referencedWorkbenches);
        const resolvedProvider =
          scope.refProviderPluginId ||
          resolveReferencedProviderPluginId(params.table, referencedWorkbenches);
        return callTool(
          {
            type: 'db.query',
            ...params,
            ...(resolvedProvider ? { providerPluginId: resolvedProvider } : {}),
            appId: scope.appId,
          },
          signal,
        );
      },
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
      name: 'workbench_export_file',
      label: 'Export Workbench File',
      description:
        'ONLY call when the user explicitly requests exporting or generating a downloadable file (`xlsx`, `csv`, `json`, `jsonl`, `docx`, `pptx`, `pdf`, `png`, `html`, `md`, `txt`) in their Downloads folder. NEVER use this tool as an intermediate data-dump / offline parsing step to answer analytical questions (especially for `no_store` datasets) — answer questions directly via `workbench_query_dataset` (with `joins` and aggregations). Prefer `datasetQuery` / `localTable` when exporting, or pass `sheets` / `rows` / `markdown` (`---` slide breaks). The UI automatically renders a clickable file card — do NOT emit `file://` or `sandbox:` Markdown links in your reply.',
      parameters: Type.Object({
        appId: Type.Optional(Type.String()),
        format: Type.Union([
          Type.Literal('xlsx'),
          Type.Literal('csv'),
          Type.Literal('json'),
          Type.Literal('jsonl'),
          Type.Literal('docx'),
          Type.Literal('pptx'),
          Type.Literal('pdf'),
          Type.Literal('png'),
          Type.Literal('html'),
          Type.Literal('md'),
          Type.Literal('txt'),
        ]),
        filename: Type.String({ description: 'Desired file name, e.g. "月度销量明细.xlsx" or "分析周报.pdf".' }),
        title: Type.Optional(Type.String({ description: 'Optional document, report, or deck title.' })),
        markdown: Type.Optional(
          Type.String({
            description:
              'Markdown content for docx/pdf/png/html/pptx/md/txt (supports headings, lists, code, GFM tables, and `---` slide breaks for pptx), or Markdown tables for xlsx/csv.',
          }),
        ),
        content: Type.Optional(Type.String({ description: 'Plain text or raw content fallback.' })),
        columns: Type.Optional(Type.Array(Type.String())),
        rows: Type.Optional(Type.Array(Type.Any())),
        datasetQuery: Type.Optional(
          Type.Object(
            {
              datasetId: Type.String(),
              select: Type.Optional(Type.Array(Type.String())),
              filters: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Any()))),
              search: Type.Optional(
                Type.Object({
                  text: Type.String(),
                  fields: Type.Optional(Type.Array(Type.String())),
                }),
              ),
              joins: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Any()))),
              group_by: Type.Optional(Type.Array(Type.String())),
              time_buckets: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Any()))),
              metrics: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Any()))),
              having: Type.Optional(Type.Array(Type.Record(Type.String(), Type.Any()))),
              sort: Type.Optional(
                Type.Array(
                  Type.Object({
                    field: Type.String(),
                    direction: Type.Optional(Type.Union([Type.Literal('asc'), Type.Literal('desc')])),
                  }),
                ),
              ),
              maxRows: Type.Optional(
                Type.Number({
                  description:
                    'Maximum rows to export (default 5000, up to 100000; larger values are automatically capped at 100000).',
                }),
              ),
            },
            { description: 'Let the host paginate and stream enterprise dataset query results directly into xlsx/csv/json.' },
          ),
        ),
        localTable: Type.Optional(
          Type.Object({
            table: Type.String(),
            where: Type.Optional(Type.Record(Type.String(), Type.Any())),
            orderBy: Type.Optional(Type.String()),
            desc: Type.Optional(Type.Boolean()),
            limit: Type.Optional(Type.Number()),
          }),
        ),
        sheets: Type.Optional(
          Type.Array(
            Type.Object({
              name: Type.String(),
              columns: Type.Optional(Type.Array(Type.String())),
              rows: Type.Optional(Type.Array(Type.Any())),
              datasetQuery: Type.Optional(Type.Record(Type.String(), Type.Any())),
              localTable: Type.Optional(Type.Record(Type.String(), Type.Any())),
            }),
            { description: 'Multi-sheet Excel workbook specification.' },
          ),
        ),
      }),
      execute: async (_id, params, signal) =>
        callTool(
          {
            type: 'export.file',
            appId: resolveAppId(params.appId),
            format: params.format,
            filename: params.filename,
            ...(params.title !== undefined ? { title: params.title } : {}),
            ...(params.markdown !== undefined ? { markdown: params.markdown } : {}),
            ...(params.content !== undefined ? { content: params.content } : {}),
            ...(params.columns !== undefined ? { columns: params.columns } : {}),
            ...(params.rows !== undefined ? { rows: params.rows } : {}),
            ...(params.datasetQuery !== undefined ? { datasetQuery: params.datasetQuery } : {}),
            ...(params.localTable !== undefined ? { localTable: params.localTable } : {}),
            ...(params.sheets !== undefined ? { sheets: params.sheets } : {}),
          },
          signal,
        ),
    }),
    ...buildWorkbenchLocalFileTools(invoke, supportsImageInput),
    ...(headless ? [] : [buildWorkbenchPageInspectionTool(invoke, { supportsImageInput, boundAppId })]),
  ];
}

export type WorkbenchCopilotInspectionInput = {
  appId?: string;
  manifest?: { activeAppId?: string; apps?: Array<{ id: string; name: string }> };
  app?: {
    appId: string;
    fileList?: string[];
    files?: Record<string, string>;
    ddl?: string[];
  } | null;
  copilotState?: {
    actions?: Array<{ name: string; description: string; parameters?: Record<string, unknown> }>;
    context?: Record<string, unknown>;
    copilot?: WorkbenchCopilotConfig | null;
  } | null;
  dataCatalogMd?: string;
};

/**
 * Formats session-stable context for `workbench-copilot`.
 */
export function formatWorkbenchCopilotStaticContext(
  input: WorkbenchCopilotInspectionInput,
  options?: { extraPriorityDatasetIds?: string[] },
): string {
  const parts: string[] = ['## Workbench Copilot Runtime Context'];
  const appId = input.appId || input.app?.appId || input.manifest?.activeAppId || '';
  if (appId) {
    parts.push(`- Active Target App ID: ${appId}`);
  }
  const meta = readMetaSummary(input.app?.files);
  const formattedCatalog = input.dataCatalogMd
    ? formatDataCatalogForContext(input.dataCatalogMd, 12000, {
        priorityDatasetIds: mergePriorityDatasetIds(meta?.datasets, options?.extraPriorityDatasetIds),
      })
    : '';
  if (formattedCatalog) {
    parts.push(`### Authorized Data Catalog\n${formattedCatalog}`);
  }
  return parts.join('\n\n');
}

function formatWorkbenchCopilotTurnBody(input: WorkbenchCopilotInspectionInput): string {
  const appId = input.appId || input.app?.appId || input.manifest?.activeAppId || '';
  const appEntry = input.manifest?.apps?.find((a) => a.id === appId);
  const meta = readMetaSummary(input.app?.files);
  const customCopilot = input.copilotState?.copilot ?? null;
  const rawAgentsMd = input.app?.files?.['AGENTS.md']?.trim() || null;

  const shared = formatWorkbenchCopilotSharedContext({
    workbenchId: appId,
    workbenchName: appEntry?.name || appId,
    description: meta?.description,
    mode: 'desktop',
    boundDatasets: Array.isArray(meta?.datasets) ? meta.datasets : undefined,
    registeredActions: input.copilotState?.actions,
    liveUiContext: input.copilotState?.context,
    ddl: input.app?.ddl,
    agentsMd: rawAgentsMd,
    copilotPersona: customCopilot
      ? {
          name: customCopilot.name,
          badge: customCopilot.badge,
          instructions: customCopilot.instructions?.trim().slice(0, WORKBENCH_COPILOT_MAX_INSTRUCTIONS_CHARS),
        }
      : null,
  });

  const bundledPlaybookFiles = (input.app?.fileList ?? Object.keys(input.app?.files ?? {})).filter((rel) =>
    /^playbooks\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.ya?ml$/i.test(rel),
  );
  const bundledPlaybooksSection =
    bundledPlaybookFiles.length > 0
      ? [
          '### Bundled Delegate Playbooks',
          ...bundledPlaybookFiles.map((rel) => {
            const slug = rel.replace(/^playbooks\//i, '').replace(/\.ya?ml$/i, '');
            return `- \`workbench:${slug}\` (${rel}) — run directly with \`browser_run_playbook({ playbook_id: "workbench:${slug}", params })\` (call \`browser_list_playbooks\` to inspect inputs/outputs).`;
          }),
        ].join('\n')
      : '';

  if (input.copilotState !== undefined && !input.copilotState?.actions?.length) {
    return [
      shared,
      bundledPlaybooksSection,
      '### Registered UI Actions\n- (None registered; inspect DDL/KV or query datasets directly.)',
    ]
      .filter(Boolean)
      .join('\n\n');
  }
  return [shared, bundledPlaybooksSection].filter(Boolean).join('\n\n');
}

export function formatWorkbenchCopilotContext(input: WorkbenchCopilotInspectionInput): string {
  return [formatWorkbenchCopilotStaticContext(input), formatWorkbenchCopilotTurnBody(input)]
    .filter(Boolean)
    .join('\n\n');
}
