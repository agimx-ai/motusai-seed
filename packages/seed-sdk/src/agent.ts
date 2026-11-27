export type SeedAgentModel = {
  id: string;
  name: string;
  provider: string;
  is_default: boolean;
  thinking_levels: string[];
  icon_data_url?: string;
  icon_dark_data_url?: string;
};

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
    | 'assistant.delta'
    | 'assistant.message'
    | 'tool.started'
    | 'tool.completed'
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
