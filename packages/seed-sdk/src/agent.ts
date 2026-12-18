export type SeedAgentModel = {
  id: string;
  name: string;
  provider: string;
  model?: string;
  is_default: boolean;
  thinking_levels: string[];
  default_thinking_level?: string;
  input_modalities?: string[];
  output_modalities?: string[];
  supported_parameters?: string[];
  context_window?: number;
  max_output_tokens?: number;
  reasoning_mandatory?: boolean;
  icon_data_url?: string;
  icon_dark_data_url?: string;
  badge?: string;
  display_original_multiplier_basis_points?: number;
  display_discounted_multiplier_basis_points?: number;
  source?: 'platform' | 'organization';
  organization_id?: string;
  organization_name?: string;
  billing_type?: 'credits' | 'org_byok';
};

const VALID_THINKING_LEVELS = new Set(['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
const VALID_ICON_DATA_URL = /^data:image\/(?:svg\+xml|png|webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

function trimmedString(value: unknown, maxLength: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed && trimmed.length <= maxLength ? trimmed : undefined;
}

function stringList(value: unknown, maxItems = 32, maxLength = 64): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const normalized = trimmedString(item, maxLength);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push(normalized);
    if (out.length >= maxItems) break;
  }
  return out.length > 0 ? out : undefined;
}

function validIconDataUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 350_000) return undefined;
  return VALID_ICON_DATA_URL.test(value) ? value : undefined;
}

/**
 * Validates and normalizes a raw host `models.list` entry into a safe `SeedAgentModel`,
 * omitting absent or invalid optional fields so minimal models remain compact.
 */
export function normalizeSeedAgentModel(raw: unknown): SeedAgentModel | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const item = raw as Record<string, unknown>;
  const id = trimmedString(item.id, 200);
  const name = trimmedString(item.name, 200);
  if (!id || !name) return undefined;

  const provider = trimmedString(item.provider, 128) ?? '';
  const thinkingLevels: string[] = [];
  if (Array.isArray(item.thinking_levels)) {
    const seenLevels = new Set<string>();
    for (const rawLevel of item.thinking_levels) {
      if (typeof rawLevel !== 'string' || !VALID_THINKING_LEVELS.has(rawLevel) || seenLevels.has(rawLevel)) continue;
      seenLevels.add(rawLevel);
      thinkingLevels.push(rawLevel);
    }
  }

  const normalized: SeedAgentModel = {
    id,
    name,
    provider,
    is_default: item.is_default === true,
    thinking_levels: thinkingLevels,
  };

  const model = trimmedString(item.model, 200);
  if (model) normalized.model = model;

  if (typeof item.default_thinking_level === 'string' && VALID_THINKING_LEVELS.has(item.default_thinking_level)) {
    normalized.default_thinking_level = item.default_thinking_level;
  }

  const inputModalities = stringList(item.input_modalities);
  if (inputModalities) normalized.input_modalities = inputModalities;
  const outputModalities = stringList(item.output_modalities);
  if (outputModalities) normalized.output_modalities = outputModalities;
  const supportedParameters = stringList(item.supported_parameters);
  if (supportedParameters) normalized.supported_parameters = supportedParameters;

  if (typeof item.context_window === 'number' && Number.isFinite(item.context_window) && item.context_window > 0) {
    normalized.context_window = item.context_window;
  }
  if (typeof item.max_output_tokens === 'number' && Number.isFinite(item.max_output_tokens) && item.max_output_tokens > 0) {
    normalized.max_output_tokens = item.max_output_tokens;
  }
  if (typeof item.reasoning_mandatory === 'boolean') {
    normalized.reasoning_mandatory = item.reasoning_mandatory;
  }

  const iconDataUrl = validIconDataUrl(item.icon_data_url);
  if (iconDataUrl) normalized.icon_data_url = iconDataUrl;
  const iconDarkDataUrl = validIconDataUrl(item.icon_dark_data_url);
  if (iconDarkDataUrl) normalized.icon_dark_data_url = iconDarkDataUrl;

  const badge = trimmedString(item.badge, 80);
  if (badge) normalized.badge = badge;

  if (
    typeof item.display_original_multiplier_basis_points === 'number' &&
    Number.isFinite(item.display_original_multiplier_basis_points) &&
    item.display_original_multiplier_basis_points >= 0
  ) {
    normalized.display_original_multiplier_basis_points = item.display_original_multiplier_basis_points;
  }
  if (
    typeof item.display_discounted_multiplier_basis_points === 'number' &&
    Number.isFinite(item.display_discounted_multiplier_basis_points) &&
    item.display_discounted_multiplier_basis_points >= 0
  ) {
    normalized.display_discounted_multiplier_basis_points = item.display_discounted_multiplier_basis_points;
  }

  if (item.source === 'platform' || item.source === 'organization') {
    normalized.source = item.source;
  }
  const organizationId = trimmedString(item.organization_id, 200);
  if (organizationId) normalized.organization_id = organizationId;
  const organizationName = trimmedString(item.organization_name, 200);
  if (organizationName) normalized.organization_name = organizationName;
  if (item.billing_type === 'credits' || item.billing_type === 'org_byok') {
    normalized.billing_type = item.billing_type;
  }

  return normalized;
}

/**
 * Validates and normalizes an array of raw `models.list` entries into `SeedAgentModel[]`,
 * filtering out malformed items.
 */
export function normalizeSeedAgentModels(raw: unknown): SeedAgentModel[] {
  if (!Array.isArray(raw)) return [];
  const models: SeedAgentModel[] = [];
  for (const item of raw) {
    const normalized = normalizeSeedAgentModel(item);
    if (normalized) models.push(normalized);
  }
  return models;
}

export type SeedAgentSkill = {
  id: string;
  name: string;
  description: string;
};

export type SeedAgentToolPolicy = 'default' | 'all' | 'read_only' | 'attachments_only' | 'none';
export type SeedAgentQuestionMode = 'interactive' | 'conversation';
export type SeedAgentSessionControl = 'manual' | 'agent';

export type SeedAgentSessionMessage = {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  text: string;
  created_at: string;
  run_id?: string;
  phase?: 'final';
  stop_reason?: string;
  error?: string;
  tool_name?: string;
};

export type SeedAgentRunState = {
  run_id: string;
  context_id: string;
  session_id: string;
  status: 'running' | 'completed' | 'failed' | 'cancelled';
  started_at: string;
  completed_at?: string;
  error?: string;
  event_id?: string;
};

export type SeedAgentRunEvent = {
  cursor: number;
  run_id: string;
  session_id: string;
  type:
    | 'run.started'
    | 'assistant.started'
    | 'assistant.reasoning'
    | 'assistant.delta'
    | 'assistant.message'
    | 'tool.started'
    | 'tool.completed'
    | 'run.retrying'
    | 'run.compacting'
    | 'run.compacted'
    | 'run.completed'
    | 'run.failed'
    | 'run.cancelled';
  created_at: string;
  payload: Record<string, unknown>;
};

export type SeedAgentSessionState = {
  context_id: string;
  session_id: string;
  messages: SeedAgentSessionMessage[];
  run?: SeedAgentRunState;
};

export type SeedAgentSubmitInput = {
  context_id: string;
  session_id: string;
  text: string;
  model?: string;
  thinking?: string;
  skill_ids?: string[];
  attachments?: unknown[];
  event_id?: string;
  tool_policy?: SeedAgentToolPolicy;
  mode?: 'chat' | 'task';
  question_mode?: SeedAgentQuestionMode;
  session_control?: SeedAgentSessionControl;
  cwd?: string;
};

export type SeedAgentService = {
  models: {
    list(signal?: AbortSignal): Promise<{ models: SeedAgentModel[] }>;
  };
  skills: {
    list(signal?: AbortSignal): Promise<{ skills: SeedAgentSkill[] }>;
  };
  sessions: {
    open(
      input: { context_id: string; reset?: boolean; visibility?: string; skill_paths?: string[]; cwd?: string },
      signal?: AbortSignal,
    ): Promise<{ context_id: string; session_id: string }>;
    get(input: { context_id: string; session_id?: string }, signal?: AbortSignal): Promise<SeedAgentSessionState>;
    reset(input: { context_id: string; cwd?: string }, signal?: AbortSignal): Promise<{ context_id: string; session_id: string }>;
    readResource(
      input: { context_id: string; session_id: string; uri: string },
      signal?: AbortSignal,
    ): Promise<{ data: string; mime_type: string; size: number; name: string }>;
  };
  contexts: {
    delete(input: { context_id: string }, signal?: AbortSignal): Promise<{ deleted: boolean }>;
  };
  events: {
    append(
      input: {
        context_id: string;
        session_id: string;
        event_id?: string;
        role?: 'user' | 'assistant' | 'system';
        text: string;
      },
      signal?: AbortSignal,
    ): Promise<{ appended: true }>;
  };
  messages: {
    submit(
      input: SeedAgentSubmitInput,
      signal?: AbortSignal,
    ): Promise<{ run_id: string; session_id: string; status: SeedAgentRunState['status'] }>;
  };
  runs: {
    get(input: { run_id: string }, signal?: AbortSignal): Promise<SeedAgentRunState>;
    wait(input: { run_id: string; timeout_ms?: number }, signal?: AbortSignal): Promise<SeedAgentRunState>;
    events(
      input: { run_id: string; after?: number; wait_ms?: number },
      signal?: AbortSignal,
    ): Promise<{ run: SeedAgentRunState; events: SeedAgentRunEvent[]; next_cursor: number }>;
    cancel(input: { run_id: string }, signal?: AbortSignal): Promise<SeedAgentRunState>;
  };
};

export function createAgentClient(
  invokeHost: (service: string, args: Record<string, unknown>) => Promise<unknown>,
  owner: AbortSignal,
): SeedAgentService {
  const call = async <T>(operation: string, payload: Record<string, unknown>, signal?: AbortSignal): Promise<T> => {
    const active = signal ? AbortSignal.any([owner, signal]) : owner;
    active.throwIfAborted();
    const result = await new Promise<unknown>((resolve, reject) => {
      const onAbort = () => reject(active.reason || new Error('Agent operation aborted.'));
      if (active.aborted) {
        onAbort();
        return;
      }
      active.addEventListener('abort', onAbort, { once: true });
      invokeHost('seed.agent', { operation, ...payload }).then(
        (value) => {
          active.removeEventListener('abort', onAbort);
          resolve(value);
        },
        (error) => {
          active.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
    active.throwIfAborted();
    return result as T;
  };

  return {
    models: {
      list: (signal) => call('models.list', {}, signal),
    },
    skills: {
      list: (signal) => call('skills.list', {}, signal),
    },
    sessions: {
      open: (input, signal) => call('sessions.open', input, signal),
      get: (input, signal) => call('sessions.get', input, signal),
      reset: (input, signal) => call('sessions.reset', input, signal),
      readResource: (input, signal) => call('sessions.read_resource', input, signal),
    },
    contexts: {
      delete: (input, signal) => call('contexts.delete', input, signal),
    },
    events: {
      append: (input, signal) => call('events.append', input, signal),
    },
    messages: {
      submit: (input, signal) => call('messages.submit', input, signal),
    },
    runs: {
      get: (input, signal) => call('runs.get', input, signal),
      wait: (input, signal) => call('runs.wait', input, signal),
      events: (input, signal) => call('runs.events', input, signal),
      cancel: (input, signal) => call('runs.cancel', input, signal),
    },
  };
}
