import type { DiagnosticTraceContext, HostDiagnosticEvent } from './diagnostic-trace';

export const BUILTIN_AGENT_STORAGE_ID = 'builtin.agent';
export const LEGACY_AGENT_HARNESS_PLUGIN_ID = 'com.motusai.seed.agent-harness';

export type BuiltinAgentProfileId =
  | 'general'
  | 'personal'
  | 'plugin-channel'
  | 'workbench-build'
  | 'workbench-copilot'
  | 'workbench-run'
  | 'browser-work';

export type WorkbenchAssistantProfile = 'workbench-build' | 'workbench-copilot';
export type WorkbenchBuildMode = 'direct' | 'plan';

export type WorkbenchStepStatus = 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed';
export type WorkbenchStepItem = {
  title: string;
  status: WorkbenchStepStatus;
};

export const DUAL_MODEL_VIRTUAL_PROVIDER = 'seed-router';
export const DUAL_MODEL_VIRTUAL_MODEL_ID = 'planner-executor';
export const DUAL_MODEL_VIRTUAL_PROFILE_ID = `${DUAL_MODEL_VIRTUAL_PROVIDER}/${DUAL_MODEL_VIRTUAL_MODEL_ID}`;

export const PRESENT_PLAN_DECISION_QUESTION_ID = 'plan_decision';
export const PRESENT_PLAN_APPROVE_VALUE = 'approve';
export const PRESENT_PLAN_REVISE_VALUE = 'revise';

export type BuiltinAgentDualModelConfig = {
  enabled: boolean;
  planner_model_profile_id: string;
  executor_model_profile_id: string;
};

export type BuiltinAgentToolPolicy = 'default' | 'all' | 'read_only' | 'attachments_only' | 'chat' | 'none';
export type BuiltinAgentApprovalMode = 'request_approval' | 'auto_write' | 'full_access';

export type BuiltinAgentNextPrompt = {
  run_id: string;
  prompt: string;
  execution_mode: 'chat' | 'agent';
};
export type BuiltinAgentExecutionMode = 'chat' | 'agent' | 'goal';
export type BuiltinAgentCapabilityApprovalRiskTier = 'local_reversible' | 'write' | 'external' | 'control';

export type BuiltinAgentPendingCapabilityApproval = {
  id: string;
  provider_plugin_id?: string;
  capability: string;
  capability_version: number;
  capability_label: string;
  method: string;
  method_label: string;
  display_name?: { en_US: string; zh_Hans: string };
  risk: 'write' | 'control';
  risk_tier?: BuiltinAgentCapabilityApprovalRiskTier;
  allow_for_run_eligible?: boolean;
  queued_count?: number;
  arguments: Record<string, unknown>;
};
export type BuiltinAgentGoalRequest = { kind: 'start' } | { kind: 'resume' };
export type BuiltinAgentGoalCriterion = {
  description: string;
  status: 'pending' | 'passed' | 'failed';
  evidence: string;
};
export type BuiltinAgentGoalState = {
  id: string;
  objective: string;
  boundaries: string[];
  criteria: BuiltinAgentGoalCriterion[];
  status: 'running' | 'paused' | 'blocked' | 'completed' | 'cancelled';
  reason:
    | 'user_paused'
    | 'user_cancelled'
    | 'interrupted'
    | 'model_error'
    | 'limit_reached'
    | 'no_progress'
    | 'blocked'
    | null;
  detail: string;
  turns: number;
  continuations: number;
  updated_at: string;
};
export type BuiltinAgentPendingWorkModeRequest = {
  id: string;
  reason: string;
  run_id: string;
  created_at: string;
};
export type BuiltinAgentExecutionModeTransition = {
  id: string;
  run_id: string;
  user_timestamp: number;
  execution_mode: 'agent';
};
export type BuiltinAgentQuestionMode = 'interactive' | 'conversation';
export type BuiltinAgentSessionControl = 'manual' | 'agent';
export type BuiltinAgentMemoryMode = 'manual' | 'read_only' | 'off';

export type BuiltinAgentProfilePolicy = {
  id: BuiltinAgentProfileId;
  allowPluginTools: boolean;
  allowMemoryWrite: boolean;
  allowMemoryRead: boolean;
  allowSessionControl: boolean;
  allowInteractiveQuestions: boolean;
  defaultToolPolicy: BuiltinAgentToolPolicy;
  systemPromptPrefix: string;
};

export type BuiltinAgentCustomProviderId =
  | 'openai'
  | 'anthropic'
  | 'google'
  | 'openrouter'
  | 'openai-completions'
  | 'dashscope'
  | 'deepseek'
  | 'xiaomi';

export type BuiltinAgentProviderId = BuiltinAgentCustomProviderId | 'seed';

export type BuiltinAgentModelProfile = {
  id: string;
  provider: BuiltinAgentProviderId;
  api_key: string;
  base_url: string;
  model: string;
  context_window?: number;
  max_output_tokens?: number;
};

export type BuiltinAgentModelSummary = {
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

export type BuiltinAgentSkillSummary = {
  id: string;
  name: string;
  description: string;
};

export type BuiltinAgentMemoryLayer = 'identity' | 'principle' | 'recent';
export type BuiltinAgentMemoryStatus = 'proposed' | 'confirmed';

export type BuiltinAgentMemoryAttachment = {
  name: string;
  kind: 'image' | 'file';
  mime_type?: string;
  thumbnail_data_url?: string;
  text_preview?: string;
  local_path?: string;
};

export type BuiltinAgentMemoryEntry = {
  id: string;
  revision: number;
  content: string;
  category: 'preference' | 'fact' | 'convention';
  layer?: BuiltinAgentMemoryLayer;
  status?: BuiltinAgentMemoryStatus;
  organization_id?: string | null;
  expires_at?: string | null;
  attachments?: BuiltinAgentMemoryAttachment[];
  locked: boolean;
  created_at: string;
  updated_at: string;
  source: { kind: 'conversation' | 'management' | 'observer'; session_id?: string; run_id?: string; pattern_key?: string };
};

export type BuiltinAgentMemoryView = {
  mode: BuiltinAgentMemoryMode;
  revision: number;
  entries: BuiltinAgentMemoryEntry[];
};

export type BuiltinAgentSessionMessage = {
  id: string;
  role: 'user' | 'assistant' | 'system' | 'tool';
  text: string;
  created_at: string;
  images?: Array<{ mime_type: string; data: string }>;
  run_id?: string;
  turn_id?: string;
  execution_mode?: BuiltinAgentExecutionMode;
  phase?: 'progress' | 'final';
  completed_at?: string;
  stop_reason?: string;
  error?: string;
  reasoning?: string;
  tool_name?: string;
  tool_call_id?: string;
  tool_is_error?: boolean;
  tool_images?: Array<{ data: string; mime_type: string; uri: string }>;
  tool_details?: Record<string, unknown>;
  tool_calls?: Array<{ id: string; name: string; input?: unknown }>;
  annotations?: unknown[];
  attachments?: unknown[];
  skill_ids?: string[];
  goal_state?: BuiltinAgentGoalState | null;
  credits_charged?: number;
  usage?: {
    input_tokens: number;
    output_tokens: number;
    cache_read_tokens: number;
    cache_write_tokens: number;
    total_tokens: number;
  };
};

export type BuiltinAgentSessionSummary = {
  session_id: string;
  title: string;
  message_count: number;
  updated_at: string;
  is_active: boolean;
  is_running?: boolean;
};

export type WorkbenchLocalFileFormat = 'directory' | 'zip' | 'xlsx' | 'docx' | 'pdf' | 'image' | 'text' | 'binary';

export type WorkbenchDatasetAttachmentField = {
  name: string;
  label: string;
  type: string;
  filterable?: boolean;
  sortable?: boolean;
  masked?: boolean;
  enum_values?: string[];
  asset?: { allowed_mime_types?: string[]; max_bytes?: number };
};

export type WorkbenchBuildAttachment =
  | {
      kind: 'image';
      name: string;
      mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
      data: string;
      size: number;
      path?: string;
    }
  | {
      kind: 'text';
      name: string;
      mimeType: string;
      content: string;
      size: number;
      path?: string;
    }
  | {
      kind: 'local_file';
      path: string;
      name: string;
      mimeType: string;
      size: number;
    }
  | {
      kind: 'dataset';
      datasetId: string;
      displayName: string;
      providerPluginId?: string;
      providerName?: string;
      description?: string;
      sourceKind?: 'sql_db' | 'rest_api' | 'wecom_smartsheet' | 'excel_import' | 'materialized' | 'managed_collection';
      collectionScope?: 'org' | 'plugin' | 'workbench';
      managedOperations?: Array<'read' | 'aggregate' | 'create' | 'update' | 'delete'>;
      cachePolicy?: { kind: 'no_store' | 'ttl' | 'allow_local'; ttl_seconds?: number };
      operations?: Array<'read' | 'aggregate'>;
      fields?: WorkbenchDatasetAttachmentField[];
      relations?: Array<{
        from_dataset_id: string;
        from_field: string;
        to_dataset_id: string;
        to_field: string;
        cardinality: 'many_to_one' | 'one_to_many' | 'one_to_one';
        label: string;
        description?: string;
      }>;
    }
  | {
      kind: 'workbench';
      source: 'local' | 'cloud';
      refId: string;
      appId?: string;
      cloudWorkbenchId?: string;
      providerPluginId?: string;
      name: string;
      description?: string;
      icon?: string;
      permission?: 'owner' | 'allow_fork' | 'view_only';
      access?: 'full_source' | 'data_and_api_only';
      datasets?: string[];
      fileList?: string[];
      fileStats?: Record<string, { lines: number; chars: number }>;
      agentsMd?: string;
      managedCollections?: Array<{
        key: string;
        displayName?: string;
        readOnly?: boolean;
        fields?: Array<{ name: string; type: string }>;
      }>;
      cloudFunctions?: Array<{
        key: string;
        name?: string;
        description?: string;
        endpoints?: string[];
      }>;
    }
  | {
      kind: 'resource';
      refId: string;
      sourceKey: string;
      providerPluginId: string;
      providerName?: string;
      tabLabel?: string;
      itemId: string;
      label: string;
      subtitle?: string;
      description?: string;
      uri?: string;
      mimeType?: string;
      content?: string;
      truncated?: boolean;
    };

export type BuiltinAgentRunStatus = 'running' | 'completed' | 'failed' | 'cancelled';

export type BuiltinAgentQuestionOption = {
  label: string;
  description?: string;
};

export type BuiltinAgentQuestionItem = {
  id: string;
  question: string;
  multi_select?: boolean;
  allow_other?: boolean;
  options: BuiltinAgentQuestionOption[];
};

export type BuiltinAgentPendingQuestion = {
  question_id: string;
  run_id: string;
  tool_call_id?: string;
  kind?: 'questions' | 'plan';
  title?: string;
  plan_summary?: string;
  plan_markdown?: string;
  plan_steps?: string[];
  questions: BuiltinAgentQuestionItem[];
  created_at: string;
};

export type BuiltinAgentQuestionResponseItem = {
  question_id: string;
  question: string;
  selected: string[];
  other_text?: string;
};

export type BuiltinAgentQuestionAnswer = {
  question_id: string;
  skipped?: boolean;
  answers: BuiltinAgentQuestionResponseItem[];
};

export type BuiltinAgentRunState = {
  run_id: string;
  context_id: string;
  session_id: string;
  owner_id: string;
  profile: BuiltinAgentProfileId;
  status: BuiltinAgentRunStatus;
  started_at: string;
  completed_at?: string;
  summary?: string;
  error?: string;
  event_id?: string;
  execution_mode?: BuiltinAgentExecutionMode;
  pending_question?: BuiltinAgentPendingQuestion;
  pending_work_mode_request?: BuiltinAgentPendingWorkModeRequest;
  pending_capability_approval?: BuiltinAgentPendingCapabilityApproval | null;
  goal?: BuiltinAgentGoalState | null;
};

export type BuiltinAgentRunEvent = {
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
    | 'tool.delta'
    | 'tool.completed'
    | 'browser_subagent.progress'
    | 'question.asked'
    | 'question.answered'
    | 'work_mode.requested'
    | 'work_mode.responded'
    | 'approval.changed'
    | 'execution_mode.changed'
    | 'goal.changed'
    | 'queue.updated'
    | 'steering.delivered'
    | 'session.title_changed'
    | 'next_prompt.changed'
    | 'run.retrying'
    | 'run.compacting'
    | 'run.compacted'
    | 'run.completed'
    | 'run.failed'
    | 'run.cancelled';
  created_at: string;
  payload: Record<string, unknown>;
};

export type BuiltinAgentModelCatalogStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'degraded'
  | 'unauthenticated'
  | 'empty'
  | 'error';

export type BuiltinAgentModelCatalogErrorCode =
  | 'not_connected'
  | 'unauthorized'
  | 'network_error'
  | 'provider_not_ready'
  | 'upstream_error';

export type BuiltinAgentModelCatalogState = {
  status: BuiltinAgentModelCatalogStatus;
  scope_key?: string;
  error_code?: BuiltinAgentModelCatalogErrorCode;
  error_message?: string;
  provider_plugin_id?: string;
  updated_at?: number;
};

export type BuiltinAgentSettingsSnapshot = {
  models: BuiltinAgentModelSummary[];
  model_catalog?: BuiltinAgentModelCatalogState;
  custom_profiles: Array<{
    id: string;
    provider: BuiltinAgentCustomProviderId;
    model: string;
    base_url: string;
    has_api_key: boolean;
    context_window?: number;
    max_output_tokens?: number;
  }>;
  default_model_profile_id: string;
  dual_model_routing?: BuiltinAgentDualModelConfig;
  browser_executor_model_profile_id?: string;
  memory: BuiltinAgentMemoryView;
  skills: BuiltinAgentSkillSummary[];
};

export type BuiltinAgentOperation =
  | { type: 'health' }
  | { type: 'models.list'; force?: boolean }
  | { type: 'settings.snapshot'; organization_id?: string | null; force_refresh?: boolean }
  | {
      type: 'models.save_custom';
      profiles: Array<{
        id?: string;
        provider: BuiltinAgentCustomProviderId;
        model: string;
        base_url?: string;
        api_key?: string;
        context_window?: number;
        max_output_tokens?: number;
      }>;
      default_profile_id?: string;
    }
  | { type: 'models.select_default'; profile_id: string }
  | {
      type: 'models.save_dual_routing';
      enabled: boolean;
      planner_model_profile_id: string;
      executor_model_profile_id: string;
    }
  | {
      type: 'models.save_browser_executor';
      executor_model_profile_id: string;
    }
  | { type: 'skills.list' }
  | { type: 'skills.remove'; id: string }
  | { type: 'memory.view'; organization_id?: string | null }
  | { type: 'memory.set_mode'; mode: BuiltinAgentMemoryMode; organization_id?: string | null }
  | {
      type: 'memory.upsert';
      id?: string;
      expected_revision?: number;
      content: string;
      category?: BuiltinAgentMemoryEntry['category'];
      layer?: BuiltinAgentMemoryLayer;
      status?: BuiltinAgentMemoryStatus;
      organization_id?: string | null;
      view_organization_id?: string | null;
      locked?: boolean;
      expires_at?: string | null;
      attachments?: BuiltinAgentMemoryAttachment[];
      source?: BuiltinAgentMemoryEntry['source'];
    }
  | { type: 'memory.confirm'; id: string; expected_revision: number; organization_id?: string | null }
  | { type: 'memory.reject'; id: string; expected_revision: number; organization_id?: string | null }
  | { type: 'memory.remove'; id: string; expected_revision: number; organization_id?: string | null }
  | { type: 'memory.clear'; expected_revision: number; organization_id?: string | null }
  | {
      type: 'sessions.open';
      owner_id: string;
      profile: BuiltinAgentProfileId;
      context_id: string;
      session_id?: string;
      reset?: boolean;
      create_new?: boolean;
      purge_previous?: boolean;
      visibility?: string;
      skill_paths?: string[];
      cwd?: string;
    }
  | {
      type: 'sessions.get';
      owner_id: string;
      context_id: string;
      session_id?: string;
    }
  | {
      type: 'sessions.list';
      owner_id: string;
      context_id: string;
      limit?: number;
      include_empty?: boolean;
    }
  | {
      type: 'sessions.rename';
      owner_id: string;
      context_id: string;
      session_id: string;
      title: string;
    }
  | {
      type: 'sessions.set_model_selection';
      owner_id: string;
      context_id: string;
      session_id: string;
      model?: string;
      thinking?: string;
    }
  | {
      type: 'sessions.search';
      owner_id: string;
      context_id: string;
      query: string;
    }
  | {
      type: 'sessions.delete';
      owner_id: string;
      context_id: string;
      session_id: string;
    }
  | {
      type: 'sessions.reset';
      owner_id: string;
      context_id: string;
      cwd?: string;
    }
  | {
      type: 'sessions.pending_questions';
      owner_id: string;
      profile?: BuiltinAgentProfileId;
    }
  | {
      type: 'sessions.read_resource';
      owner_id: string;
      context_id: string;
      session_id: string;
      uri: string;
    }
  | { type: 'contexts.list'; owner_id: string }
  | {
      type: 'contexts.delete';
      owner_id: string;
      context_id: string;
    }
  | {
      type: 'events.append';
      owner_id: string;
      context_id: string;
      session_id: string;
      event_id?: string;
      role?: 'user' | 'assistant' | 'system';
      text: string;
    }
  | {
      type: 'messages.submit';
      owner_id: string;
      profile: BuiltinAgentProfileId;
      context_id: string;
      session_id: string;
      text: string;
      model?: string;
      thinking?: string;
      skill_ids?: string[];
      attachments?: WorkbenchBuildAttachment[] | unknown[];
      event_id?: string;
      tool_policy?: BuiltinAgentToolPolicy;
      execution_mode?: BuiltinAgentExecutionMode;
      goal?: BuiltinAgentGoalRequest;
      mode?: 'chat' | 'task';
      build_mode?: WorkbenchBuildMode;
      question_mode?: BuiltinAgentQuestionMode;
      session_control?: BuiltinAgentSessionControl;
      approval_mode?: BuiltinAgentApprovalMode;
      auth_id?: string;
      annotations?: unknown[];
      browser_annotations?: import('./browser-work').BrowserElementAnnotation[];
      browser_executor_model?: string;
      browser_tab_id?: string;
      prompt_attachments?: unknown[];
      append_system_prompt?: string;
      organization_id?: string | null;
      cwd?: string;
    }
  | {
      type: 'runs.get';
      owner_id: string;
      run_id: string;
    }
  | {
      type: 'runs.wait';
      owner_id: string;
      run_id: string;
      timeout_ms?: number;
    }
  | {
      type: 'runs.events';
      owner_id: string;
      run_id: string;
      after?: number;
      wait_ms?: number;
    }
  | {
      type: 'runs.cancel';
      owner_id: string;
      run_id: string;
    }
  | {
      type: 'runs.steer';
      owner_id: string;
      run_id: string;
      text: string;
      attachments?: WorkbenchBuildAttachment[] | unknown[];
    }
  | {
      type: 'runs.answer_question';
      owner_id: string;
      run_id: string;
      question_id: string;
      answers: BuiltinAgentQuestionResponseItem[];
      skipped?: boolean;
      model?: string;
      thinking?: string;
      auth_id?: string;
      approval_mode?: BuiltinAgentApprovalMode;
      organization_id?: string | null;
    }
  | {
      type: 'runs.respond_work_mode';
      owner_id: string;
      run_id: string;
      request_id: string;
      allowed: boolean;
      auth_id?: string;
    }
  | {
      type: 'runs.respond_approval';
      owner_id: string;
      run_id: string;
      approval_id: string;
      auth_id: string;
      allowed: boolean;
      allow_for_run?: boolean;
      feedback?: string;
    }
  | {
      type: 'sessions.cancel_goal';
      owner_id: string;
      context_id: string;
      session_id?: string;
    }
  | {
      type: 'workbench.generate_object';
      owner_id: string;
      prompt: string;
      system_prompt?: string;
      json_schema?: Record<string, unknown>;
      model?: string;
      thinking?: 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
      max_tokens?: number;
      images?: Array<{
        mimeType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif';
        data: string;
      }>;
    };

export type BuiltinAgentRuntimeStartConfig = {
  dataPath: string;
  locale: string;
  appVersion: string;
};

export type BuiltinAgentRuntimeCommand =
  | { type: 'start'; config: BuiltinAgentRuntimeStartConfig }
  | { type: 'configure'; locale: string }
  | { type: 'call'; requestId: string; operation: BuiltinAgentOperation; trace?: DiagnosticTraceContext }
  | { type: 'cancel'; requestId: string }
  | {
      type: 'host.result';
      requestId: string;
      ok: boolean;
      result?: unknown;
      error?: string;
      errorCode?: string;
      errorBilling?: unknown;
    }
  | { type: 'stop' };

export type BuiltinAgentRuntimeEvent =
  | { type: 'ready'; piVersion: string }
  | {
      type: 'result';
      requestId: string;
      ok: boolean;
      result?: unknown;
      error?: string;
      errorCode?: string;
    }
  | {
      type: 'host.invoke';
      requestId: string;
      service: string;
      arguments: Record<string, unknown>;
      trace?: DiagnosticTraceContext;
    }
  | {
      type: 'run.changed';
      owner_id: string;
      run: BuiltinAgentRunState;
    }
  | {
      type: 'run.event';
      owner_id: string;
      context_id: string;
      session_id: string;
      run_id: string;
      event: BuiltinAgentRunEvent;
    }
  | { type: 'skills.changed' }
  | {
      type: 'diagnostic';
      event: string;
      message: string;
      error_name?: string;
      error_stack?: string;
    }
  | {
      type: 'host.diagnostic';
      entry: HostDiagnosticEvent;
    };

/**
 * Resolves and normalizes a plugin capability method into an OpenAI/LLM-compatible tool name
 * (`^[a-zA-Z0-9_-]+$`, max 64 chars).
 */
export function resolveAgentToolName(descriptor: {
  capability_id: string;
  method: string;
  tool_name?: string;
  annotations?: Record<string, unknown>;
}): string {
  const alias = descriptor.annotations?.['agent.tool_name'];
  const candidate =
    typeof alias === 'string' && alias.trim()
      ? alias.trim()
      : typeof descriptor.tool_name === 'string' && descriptor.tool_name.trim()
        ? descriptor.tool_name.trim()
        : `${descriptor.capability_id}_${descriptor.method}`;
  return candidate
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^[^a-zA-Z0-9]+/, '')
    .slice(0, 64);
}
