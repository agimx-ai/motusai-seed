import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { SeedLocalizedText } from '@motus-ai/seed-sdk';
import {
  DUAL_MODEL_VIRTUAL_PROFILE_ID,
  type BuiltinAgentApprovalMode,
  type BuiltinAgentExecutionMode,
  type BuiltinAgentExecutionModeTransition,
  type BuiltinAgentGoalRequest,
  type BuiltinAgentGoalState,
  type BuiltinAgentModelSummary,
  type BuiltinAgentNextPrompt,
  type BuiltinAgentOperation,
  type BuiltinAgentPendingCapabilityApproval,
  type BuiltinAgentPendingQuestion,
  type BuiltinAgentPendingWorkModeRequest,
  type BuiltinAgentQuestionResponseItem,
  type BuiltinAgentRunEvent,
  type BuiltinAgentRunState,
  type BuiltinAgentSessionMessage,
  type BuiltinAgentSessionSummary,
  type BuiltinAgentSkillSummary,
} from '../../shared/agent-runtime';
import { normalizePreviewAnnotations, type PreviewAnnotation } from '../../shared/preview-annotations';

export const OBSIDIAN_BRIDGE_OWNER_ID = 'local.obsidian';
export const OBSIDIAN_BRIDGE_PROTOCOL_VERSION = 2;
export const OBSIDIAN_BRIDGE_PREVIEW_ANNOTATIONS_VERSION = 3;

const MAX_CONTEXT_FILES_BYTES = 64 * 1024;
const MAX_ATTACHMENT_BODY_BYTES = 1024 * 1024 * 1024;
const MAX_IMAGE_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ATTACHMENT_LIFETIME_MS = 24 * 60 * 60 * 1_000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const WORKSPACE_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;
const OBSIDIAN_WORKSPACE_TOOL_PROMPT = [
  '当前工作目录由调用客户端注册，是本次任务的主要工作区。',
  '只能调用当前会话真实提供的工具，不得根据提示词猜测或虚构工具名。',
  '存在适用的专用工具时应优先使用，并遵循该工具的描述、参数和错误信息；专用工具不可用时应如实说明，不得用其他高权限工具绕过。',
  '工作区文件和消息附件必须通过当前可用的对应工具读取后再基于内容回答；附件引用本身不包含文件正文。',
  '向用户交付或引用工作区笔记/文件时，必须在答复正文中用标准 Markdown 链接 [说明](<工作区相对路径>) 引用真实存在的工作区相对路径（含空格或中文的路径用尖括号 <...> 包裹）；严禁输出 file://、obsidian:// 或本地绝对路径链接（会被安全过滤器拦截为 [blocked]）；未交付的中间文件无需列出，不得臆造路径。',
].join(' ');

export type ObsidianBridgeToolMeta = {
  display_name?: SeedLocalizedText;
  provider_plugin?: {
    plugin_id: string;
    name: string;
    icon_data_url?: string;
    icon_dark_data_url?: string;
  };
};

export type ObsidianBridgeRequest =
  | {
      kind: 'http';
      method: string;
      path: string;
      query?: Record<string, string>;
      body?: Record<string, unknown>;
      raw_body_base64?: string;
      headers?: Record<string, string>;
      auth_id?: string;
    }
  | {
      kind: 'workspace.exists';
      workspace_id: string;
    };

export type ObsidianBridgeResponse = {
  status: number;
  body?: unknown;
  raw_body_base64?: string;
  headers?: Record<string, string>;
};

type ObsidianWorkspace = {
  id: string;
  path: string;
  contextFilesEnabled: boolean;
  conversationId: string;
};

type AttachmentMetadata = {
  id: string;
  auth_id: string;
  name: string;
  mime_type: string;
  size: number;
  created_at: string;
  expires_at: string;
  conversation_id?: string;
  retained_at?: string;
};

type ObsidianPromptAttachment =
  | { source: 'workspace'; name: string; mime_type: string; size: number; path: string }
  | { source: 'filesystem'; name: string; mime_type: string; size: number; path: string }
  | { source: 'temporary'; name: string; mime_type: string; size: number; attachment_id: string };

type ActiveRunInfo = {
  runId: string;
  workspaceId: string;
  conversationId: string;
  authorizationId: string;
  executionMode: BuiltinAgentExecutionMode;
  steeringMessages: string[];
  accumulatedText: string;
  assistantCreatedAt?: string;
  assistantStopReason?: string;
  assistantError?: string;
  pendingQuestion?: BuiltinAgentPendingQuestion | null;
  pendingWorkModeRequest?: { id: string; reason: string } | null;
  pendingCapabilityApproval?: BuiltinAgentPendingCapabilityApproval | null;
  goalState?: BuiltinAgentGoalState | null;
  toolArgsByCallId: Map<string, Record<string, unknown>>;
};

export type ObsidianAgentBridgeDeps = {
  agentRuntime: {
    call<T = unknown>(operation: BuiltinAgentOperation, signal?: AbortSignal): Promise<T>;
  };
  userDataPath: string;
  listToolMeta: () => Record<string, ObsidianBridgeToolMeta>;
  publishEvent: (workspaceId: string, event: Record<string, unknown>, transient?: boolean) => void;
};

class BridgeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function routeParts(pathname: string): string[] {
  return pathname
    .split('/')
    .filter(Boolean)
    .map((part) => decodeURIComponent(part));
}

function safeAttachmentName(value: string): string {
  const name =
    value
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replaceAll('\\', '/')
      .split('/')
      .pop()
      ?.trim() || '';
  if (!name || name.length > 255) {
    throw new BridgeError(400, 'invalid_attachment', 'Attachment name is invalid.');
  }
  return name;
}

function safeMimeType(value: string): string {
  const mimeType = value.split(';', 1)[0]!.trim().toLocaleLowerCase();
  if (!/^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/.test(mimeType)) {
    return 'application/octet-stream';
  }
  return mimeType;
}

function imageMimeType(name: string, mimeType: string): 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | null {
  if (mimeType === 'image/png' || mimeType === 'image/jpeg' || mimeType === 'image/webp' || mimeType === 'image/gif') {
    return mimeType;
  }
  const extension = extname(name).toLocaleLowerCase();
  if (extension === '.png') return 'image/png';
  if (extension === '.gif') return 'image/gif';
  if (extension === '.webp') return 'image/webp';
  if (extension === '.jpg' || extension === '.jpeg') return 'image/jpeg';
  return null;
}

function normalizeAttachmentsInput(value: unknown): ObsidianPromptAttachment[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new BridgeError(400, 'invalid_request', 'Attachments must be an array.');
  if (value.length > 32) throw new BridgeError(400, 'invalid_request', 'At most 32 attachments are allowed.');
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new BridgeError(400, 'invalid_request', 'Attachment is invalid.');
    }
    const input = item as Record<string, unknown>;
    const source =
      input.source === 'workspace' || input.source === 'filesystem' || input.source === 'temporary'
        ? input.source
        : null;
    const name = String(input.name || '').trim();
    const mimeType = String(input.mime_type || '').trim();
    const filePath = String(input.path || '').trim();
    const attachmentId = String(input.attachment_id || '').trim();
    const size = Number(input.size ?? 0);
    if (!source || !name || !mimeType || !Number.isSafeInteger(size) || size < 0) {
      throw new BridgeError(400, 'invalid_request', 'Attachment is incomplete.');
    }
    if (source === 'workspace') {
      if (!filePath || isAbsolute(filePath) || /(?:^|[\\/])\.\.(?:[\\/]|$)/.test(filePath)) {
        throw new BridgeError(400, 'invalid_request', 'Workspace attachment path is invalid.');
      }
      return { source, name, mime_type: mimeType, size, path: filePath };
    }
    if (source === 'filesystem') {
      if (!filePath || !isAbsolute(filePath)) {
        throw new BridgeError(400, 'invalid_request', 'Filesystem attachment path is invalid.');
      }
      return { source, name, mime_type: mimeType, size, path: filePath };
    }
    if (!UUID_PATTERN.test(attachmentId)) {
      throw new BridgeError(400, 'invalid_request', 'Temporary attachment id is invalid.');
    }
    return { source, name, mime_type: mimeType, size, attachment_id: attachmentId };
  });
}

function validateBridgeAnnotations(value: unknown): PreviewAnnotation[] {
  try {
    return normalizePreviewAnnotations(value);
  } catch (error) {
    throw new BridgeError(400, 'invalid_request', error instanceof Error ? error.message : 'Invalid preview annotation.');
  }
}

function mapPendingQuestionToObsidian(question: BuiltinAgentPendingQuestion | undefined | null) {
  if (!question) return null;
  const first = question.questions[0];
  if (!first) return null;
  return {
    id: question.question_id,
    question: first.question,
    options: (first.options || []).map((option) => ({
      label: option.label,
      ...(option.description ? { description: option.description } : {}),
    })),
    allow_custom: first.allow_other !== false || !first.options?.length,
  };
}

function normalizeObsidianGoalRequest(goal: unknown, resume: unknown): BuiltinAgentGoalRequest | undefined {
  if (resume !== undefined && typeof resume !== 'boolean') {
    throw new BridgeError(400, 'invalid_request', 'resume_goal must be a boolean.');
  }
  if (goal !== undefined && typeof goal !== 'boolean') {
    throw new BridgeError(400, 'invalid_request', 'goal must be a boolean.');
  }
  if (goal === true && resume === true) {
    throw new BridgeError(400, 'invalid_request', 'Cannot start and resume a Goal together.');
  }
  if (resume === true) return { kind: 'resume' };
  return goal ? { kind: 'start' } : undefined;
}

function normalizeObsidianExecutionMode(
  value: unknown,
  goal?: BuiltinAgentGoalRequest,
): BuiltinAgentExecutionMode {
  if (value !== undefined && value !== 'chat' && value !== 'agent' && value !== 'goal') {
    throw new BridgeError(400, 'invalid_request', 'Execution mode must be chat, agent or goal.');
  }
  if (goal && value !== undefined && value !== 'goal') {
    throw new BridgeError(400, 'invalid_request', 'Goal requests require goal execution mode.');
  }
  const mode = value ?? (goal ? 'goal' : 'agent');
  if (mode === 'goal' && !goal) {
    throw new BridgeError(400, 'invalid_request', 'Goal execution mode requires goal or resume_goal.');
  }
  return mode;
}

function toObsidianModelProfile(model: BuiltinAgentModelSummary) {
  return {
    id: model.id,
    provider: model.provider,
    model: model.model || model.id,
    display_name: model.name,
    configured: true,
    is_default: model.is_default,
    thinking_levels: model.thinking_levels,
    ...(model.default_thinking_level ? { default_thinking_level: model.default_thinking_level } : {}),
    ...(model.icon_data_url ? { icon_data_url: model.icon_data_url } : {}),
    ...(model.icon_dark_data_url ? { icon_dark_data_url: model.icon_dark_data_url } : {}),
    ...(model.badge ? { badge: model.badge } : {}),
    ...(model.source ? { source: model.source } : {}),
    ...(model.organization_id ? { organization_id: model.organization_id } : {}),
    ...(model.organization_name ? { organization_name: model.organization_name } : {}),
    ...(model.billing_type ? { billing_type: model.billing_type } : {}),
    ...(typeof model.display_original_multiplier_basis_points === 'number'
      ? { display_original_multiplier_basis_points: model.display_original_multiplier_basis_points }
      : {}),
    ...(typeof model.display_discounted_multiplier_basis_points === 'number'
      ? { display_discounted_multiplier_basis_points: model.display_discounted_multiplier_basis_points }
      : {}),
    ...(model.supported_parameters ? { supported_parameters: model.supported_parameters } : {}),
    ...(model.input_modalities || model.output_modalities
      ? {
          architecture: {
            input_modalities: model.input_modalities ?? ['text'],
            output_modalities: model.output_modalities ?? ['text'],
          },
        }
      : {}),
  };
}

function defaultThinkingLevel(model: BuiltinAgentModelSummary): string {
  const levels = model.thinking_levels.length ? model.thinking_levels : ['off'];
  if (model.default_thinking_level && levels.includes(model.default_thinking_level)) {
    return model.default_thinking_level;
  }
  return levels.includes('medium') ? 'medium' : levels[0]!;
}

/**
 * Compatibility bridge exposing Seed's built-in agent runtime over the legacy
 * `com.motusai.seed.agent-harness` local HTTP/SSE protocol for MotusAI for Obsidian.
 */
export class ObsidianAgentBridge {
  private readonly attachmentsRoot: string;
  private readonly legacyAttachmentsRoot: string;
  private readonly workspaces = new Map<string, ObsidianWorkspace>();
  private readonly workspaceContextPrompts = new Map<string, string>();
  private readonly conversationModels = new Map<string, { profileId: string; thinkingLevel: string }>();
  private readonly activeRuns = new Map<string, ActiveRunInfo>();
  private readonly activeRunBySession = new Map<string, string>();
  private cleanupTimer: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: ObsidianAgentBridgeDeps) {
    this.attachmentsRoot = join(deps.userDataPath, 'agent-runtime', 'attachments');
    this.legacyAttachmentsRoot = join(deps.userDataPath, 'builtin-agent', 'obsidian-attachments');
    this.cleanupTimer = setInterval(() => void this.cleanupExpiredAttachments().catch(() => undefined), 15 * 60 * 1_000);
    this.cleanupTimer.unref?.();
  }

  dispose() {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    this.cleanupTimer = null;
    this.workspaces.clear();
    this.workspaceContextPrompts.clear();
    this.conversationModels.clear();
    this.activeRuns.clear();
    this.activeRunBySession.clear();
  }

  async handleRequest(request: ObsidianBridgeRequest): Promise<ObsidianBridgeResponse> {
    if (request.kind === 'workspace.exists') {
      return { status: this.workspaces.has(request.workspace_id) ? 200 : 404 };
    }

    try {
      const method = request.method.toUpperCase();
      const parts = routeParts(request.path);
      const query = request.query ?? {};
      const body = request.body ?? {};
      const headers = request.headers ?? {};
      const authId = request.auth_id || '';

      if (method === 'GET' && request.path === '/status') {
        const listed = (await this.deps.agentRuntime
          .call<{ models: BuiltinAgentModelSummary[] }>({ type: 'models.list', force: false })
          .catch(() => ({ models: [] }))) ?? { models: [] };
        return {
          status: 200,
          body: {
            running: true,
            protocol_version: OBSIDIAN_BRIDGE_PROTOCOL_VERSION,
            configured: listed.models.length > 0,
            workspace_count: this.workspaces.size,
          },
        };
      }

      if (!authId) {
        return this.failure(401, 'unauthorized', 'A valid authorized local client token is required.');
      }

      if (method === 'POST' && request.path === '/attachments') {
        const rawBase64 = request.raw_body_base64 || '';
        const binary = Buffer.from(rawBase64, 'base64');
        const metadata = await this.stageAttachment(
          binary,
          headers['x-seed-attachment-name'] || '',
          headers['content-type'] || '',
          authId,
        );
        return { status: 201, body: metadata };
      }

      if (method === 'GET' && parts[0] === 'attachments' && parts.length === 2) {
        const preview = await this.readAttachmentPreview(parts[1]!, authId);
        return {
          status: 200,
          raw_body_base64: preview.body.toString('base64'),
          headers: {
            'Content-Type': preview.mime_type,
            'Content-Length': String(preview.body.byteLength),
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          },
        };
      }

      if (method === 'DELETE' && parts[0] === 'attachments' && parts.length === 2) {
        return { status: 200, body: await this.removeAttachment(parts[1]!, authId) };
      }

      if (method === 'GET' && request.path === '/skills') {
        const searchQuery = (query.query || '').trim().toLocaleLowerCase();
        const result = await this.deps.agentRuntime.call<{ skills: BuiltinAgentSkillSummary[] }>({
          type: 'skills.list',
        });
        const skills = (result.skills || []).filter(
          (skill) =>
            !searchQuery ||
            `${skill.id} ${skill.name} ${skill.description}`.toLocaleLowerCase().includes(searchQuery),
        );
        return { status: 200, body: { skills } };
      }

      if (method === 'GET' && request.path === '/workspaces') {
        return {
          status: 200,
          body: [...this.workspaces.values()].map((ws) => ({
            id: ws.id,
            path: ws.path,
            context_files_enabled: ws.contextFilesEnabled,
            conversation_id: ws.conversationId,
          })),
        };
      }

      if (method === 'POST' && request.path === '/workspaces') {
        return await this.registerWorkspace(body);
      }

      if (parts[0] === 'workspaces' && parts[1]) {
        const workspaceId = parts[1];
        const workspace = this.workspaces.get(workspaceId);
        if (!workspace) {
          return this.failure(404, 'workspace_not_found', 'Workspace was not found.');
        }

        if (method === 'DELETE' && parts.length === 2) {
          this.workspaces.delete(workspaceId);
          this.workspaceContextPrompts.delete(workspaceId);
          return { status: 204 };
        }

        if (method === 'POST' && parts[2] === 'context-files' && parts[3] === 'reload' && parts.length === 4) {
          const loaded = await this.loadWorkspaceContextFiles(workspace);
          return { status: 200, body: { reloaded: true, files: loaded.files } };
        }

        if (method === 'GET' && parts[2] === 'conversations' && parts.length === 3) {
          return { status: 200, body: await this.listConversations(workspace) };
        }

        if (method === 'GET' && parts[2] === 'conversations' && parts[3] === 'search' && parts.length === 4) {
          const res = await this.deps.agentRuntime.call<{
            results: Array<{
              id: string;
              title: string;
              modified_at: string;
              message_count: number;
              snippet: string;
            }>;
          }>({
            type: 'sessions.search',
            owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
            context_id: workspace.id,
            query: String(query.query || ''),
          });
          return {
            status: 200,
            body: {
              results: (res.results || []).map((item) => ({
                ...item,
                title: item.title.trim() || 'New conversation',
              })),
            },
          };
        }

        if (method === 'POST' && parts[2] === 'conversations' && parts.length === 3) {
          const opened = await this.deps.agentRuntime.call<{ context_id: string; session_id: string }>({
            type: 'sessions.open',
            owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
            profile: 'general',
            context_id: workspace.id,
            create_new: true,
            cwd: workspace.path,
          });
          workspace.conversationId = opened.session_id;
          return { status: 201, body: { conversation_id: opened.session_id } };
        }

        const conversationId = parts[2] === 'conversations' && parts[3] ? parts[3] : '';
        if (!conversationId) {
          return this.failure(404, 'not_found', 'Route was not found.');
        }

        if (method === 'PATCH' && parts.length === 4) {
          const title = String(body.title || '');
          const renamed = await this.deps.agentRuntime.call<{ session_id: string; title: string }>({
            type: 'sessions.rename',
            owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
            context_id: workspace.id,
            session_id: conversationId,
            title,
          });
          this.deps.publishEvent(workspace.id, {
            type: 'conversation.title-changed',
            conversation_id: conversationId,
            run_id: '',
          });
          return { status: 200, body: { conversation_id: renamed.session_id, title: renamed.title } };
        }

        if (method === 'DELETE' && parts.length === 4) {
          await this.deps.agentRuntime.call({
            type: 'sessions.delete',
            owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
            context_id: workspace.id,
            session_id: conversationId,
          });
          await this.removeConversationAttachments(conversationId);
          this.conversationModels.delete(this.sessionKey(workspace.id, conversationId));
          const list = await this.listConversations(workspace);
          const nextActive = list.find((item) => item.current)?.id || list[0]?.id || workspace.conversationId;
          workspace.conversationId = nextActive;
          return { status: 204 };
        }

        if (method === 'GET' && parts[4] === 'state' && parts.length === 5) {
          return { status: 200, body: await this.getConversationSnapshot(workspace, conversationId) };
        }

        if (method === 'GET' && parts[4] === 'models' && parts.length === 5) {
          return { status: 200, body: await this.getConversationModels(workspace.id, conversationId) };
        }

        if (method === 'GET' && parts[4] === 'model' && parts.length === 5) {
          const selection = await this.resolveConversationModelSelection(workspace.id, conversationId);
          return { status: 200, body: selection };
        }

        if (method === 'POST' && parts[4] === 'model' && parts.length === 5) {
          const profileId = String(body.profile_id || '').trim();
          const switched = await this.switchConversationModel(workspace.id, conversationId, profileId);
          return { status: 200, body: switched };
        }

        if (method === 'POST' && parts[4] === 'thinking' && parts.length === 5) {
          const level = String(body.level || '').trim();
          const switched = await this.switchConversationThinking(workspace.id, conversationId, level);
          return { status: 200, body: switched };
        }

        if (method === 'POST' && parts[4] === 'messages' && parts.length === 5) {
          return await this.submitConversationMessage(workspace, conversationId, body, authId);
        }

        if (method === 'POST' && parts[4] === 'steer' && parts.length === 5) {
          const runId = String(body.run_id || '').trim();
          const text = typeof body.text === 'string' ? body.text.trim() : '';
          if (!runId) throw new BridgeError(400, 'invalid_request', 'Run id is required.');
          if (!text || text.length > 20_000) {
            throw new BridgeError(400, 'invalid_request', 'Steering text must contain 1–20000 characters.');
          }
          const runInfo = this.activeRuns.get(runId);
          if (runInfo) {
            if (runInfo.authorizationId && runInfo.authorizationId !== authId) {
              throw new BridgeError(403, 'forbidden', 'Run belongs to another local client.');
            }
            if (runInfo.pendingQuestion || runInfo.pendingWorkModeRequest || runInfo.pendingCapabilityApproval) {
              throw new BridgeError(
                409,
                'interaction_pending',
                'Finish the pending interaction before steering this conversation.',
              );
            }
          }
          await this.deps.agentRuntime.call({
            type: 'runs.steer',
            owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
            run_id: runId,
            text,
          });
          if (runInfo) {
            runInfo.steeringMessages = [...runInfo.steeringMessages, text];
            this.deps.publishEvent(workspace.id, {
              type: 'steering.changed',
              conversation_id: conversationId,
              run_id: runId,
              steering_messages: [...runInfo.steeringMessages],
            });
          }
          return {
            status: 202,
            body: { run_id: runId, steering_messages: runInfo ? [...runInfo.steeringMessages] : [text] },
          };
        }

        if (method === 'POST' && parts[4] === 'abort' && parts.length === 5) {
          const runId = this.activeRunBySession.get(this.sessionKey(workspace.id, conversationId));
          if (runId) {
            await this.deps.agentRuntime.call({
              type: 'runs.cancel',
              owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
              run_id: runId,
            });
          }
          return { status: 200, body: { aborted: true } };
        }

        if (method === 'POST' && parts[4] === 'goal' && parts[5] === 'cancel' && parts.length === 6) {
          const result = await this.deps.agentRuntime.call<{ goal: BuiltinAgentGoalState | null }>({
            type: 'sessions.cancel_goal',
            owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
            context_id: workspace.id,
            session_id: conversationId,
          });
          if (result.goal) {
            this.deps.publishEvent(workspace.id, {
              type: 'goal.changed',
              conversation_id: conversationId,
              goal: result.goal,
            });
          }
          return { status: 200, body: { goal: result.goal ?? null } };
        }

        if (method === 'POST' && parts[4] === 'questions' && parts[5] && parts[6] === 'answer' && parts.length === 7) {
          return await this.answerConversationQuestion(workspace, conversationId, parts[5], body, authId);
        }

        if (
          method === 'POST' &&
          parts[4] === 'execution-mode-requests' &&
          parts[5] &&
          parts[6] === 'respond' &&
          parts.length === 7
        ) {
          return await this.respondConversationWorkModeRequest(workspace, conversationId, parts[5], body, authId);
        }

        if (method === 'POST' && parts[4] === 'approvals' && parts[5] && parts[6] === 'respond' && parts.length === 7) {
          if (typeof body.allowed !== 'boolean') {
            throw new BridgeError(400, 'invalid_request', 'Allowed must be a boolean.');
          }
          const runId = this.activeRunBySession.get(this.sessionKey(workspace.id, conversationId));
          const activeRun = runId ? this.activeRuns.get(runId) : undefined;
          if (!runId || (activeRun && activeRun.authorizationId && activeRun.authorizationId !== authId)) {
            throw new BridgeError(
              400,
              'invalid_request',
              'Capability approval is no longer pending or belongs to another local client.',
            );
          }
          await this.deps.agentRuntime.call({
            type: 'runs.respond_approval',
            owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
            run_id: runId,
            approval_id: parts[5],
            auth_id: authId,
            allowed: body.allowed,
          });
          return { status: 200, body: { ok: true, allowed: body.allowed } };
        }
      }

      return this.failure(404, 'not_found', 'Route was not found.');
    } catch (error) {
      if (error instanceof BridgeError) {
        return this.failure(error.status, error.code, error.message);
      }
      const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'invalid_request';
      const status = code === 'agent_session_not_found' || code === 'agent_context_not_found' ? 404 : 400;
      return this.failure(status, code, error instanceof Error ? error.message : String(error));
    }
  }

  handleRunEvent(
    ownerId: string,
    contextId: string,
    sessionId: string,
    runId: string,
    event: BuiltinAgentRunEvent,
  ): void {
    if (ownerId !== OBSIDIAN_BRIDGE_OWNER_ID) return;
    if (!this.workspaces.has(contextId)) return;

    let run = this.activeRuns.get(runId);
    if (!run && event.type === 'run.started') {
      run = {
        runId,
        workspaceId: contextId,
        conversationId: sessionId,
        authorizationId: '',
        executionMode: 'agent',
        steeringMessages: [],
        accumulatedText: '',
        toolArgsByCallId: new Map(),
      };
      this.activeRuns.set(runId, run);
      this.activeRunBySession.set(this.sessionKey(contextId, sessionId), runId);
    }

    const toolMeta = this.deps.listToolMeta();

    switch (event.type) {
      case 'run.started': {
        this.deps.publishEvent(contextId, {
          type: 'run.started',
          conversation_id: sessionId,
          run_id: runId,
        });
        break;
      }
      case 'assistant.started': {
        if (run) {
          run.accumulatedText = '';
          run.assistantCreatedAt = event.created_at;
          run.assistantStopReason = undefined;
          run.assistantError = undefined;
        }
        this.deps.publishEvent(contextId, {
          type: 'assistant.started',
          conversation_id: sessionId,
          run_id: runId,
        });
        break;
      }
      case 'assistant.delta': {
        const delta = typeof event.payload.delta === 'string' ? event.payload.delta : '';
        if (!delta) break;
        if (run) run.accumulatedText += delta;
        this.deps.publishEvent(
          contextId,
          {
            type: 'assistant.delta',
            conversation_id: sessionId,
            run_id: runId,
            text: delta,
          },
          true,
        );
        break;
      }
      case 'assistant.message': {
        const fullText =
          typeof event.payload.text === 'string' ? event.payload.text : run?.accumulatedText || '';
        const createdAt =
          typeof event.payload.created_at === 'string'
            ? event.payload.created_at
            : run?.assistantCreatedAt || event.created_at;
        const completedAt =
          typeof event.payload.completed_at === 'string' ? event.payload.completed_at : event.created_at;
        const stopReason = typeof event.payload.stop_reason === 'string' ? event.payload.stop_reason : undefined;
        const errorText = typeof event.payload.error === 'string' ? event.payload.error : undefined;
        const payloadMode =
          event.payload.execution_mode === 'chat' ||
          event.payload.execution_mode === 'agent' ||
          event.payload.execution_mode === 'goal'
            ? event.payload.execution_mode
            : undefined;
        const executionMode = payloadMode ?? run?.executionMode ?? 'agent';
        if (run) {
          run.assistantStopReason = stopReason;
          run.assistantError = errorText;
        }
        if (!fullText && !errorText && stopReason !== 'aborted') break;
        this.deps.publishEvent(contextId, {
          type: 'assistant.completed',
          conversation_id: sessionId,
          run_id: runId,
          text: fullText,
          created_at: createdAt,
          completed_at: completedAt,
          execution_mode: executionMode,
          ...(run?.goalState ? { goal_state: run.goalState } : {}),
          ...(stopReason === 'aborted' ? { stop_reason: 'aborted' as const } : {}),
          ...(errorText ? { error: errorText } : {}),
        });
        break;
      }
      case 'tool.started': {
        const callId = typeof event.payload.tool_call_id === 'string' ? event.payload.tool_call_id : '';
        const toolName = typeof event.payload.tool_name === 'string' ? event.payload.tool_name : '';
        if (toolName === 'ask_user' || toolName === 'request_work_mode') break;
        const args =
          event.payload.input && typeof event.payload.input === 'object' && !Array.isArray(event.payload.input)
            ? (event.payload.input as Record<string, unknown>)
            : {};
        if (run && callId) run.toolArgsByCallId.set(callId, args);
        const meta = toolMeta[toolName];
        this.deps.publishEvent(contextId, {
          type: 'tool.started',
          conversation_id: sessionId,
          run_id: runId,
          tool: {
            id: callId,
            name: toolName,
            ...(meta?.display_name ? { display_name: meta.display_name } : {}),
            arguments: args,
            ...(meta?.provider_plugin ? { provider_plugin: meta.provider_plugin } : {}),
          },
        });
        break;
      }
      case 'tool.completed': {
        const callId = typeof event.payload.tool_call_id === 'string' ? event.payload.tool_call_id : '';
        const toolName = typeof event.payload.tool_name === 'string' ? event.payload.tool_name : '';
        if (toolName === 'ask_user' || toolName === 'request_work_mode') break;
        const args = (callId ? run?.toolArgsByCallId.get(callId) : undefined) ?? {};
        const resultText =
          typeof event.payload.result_text === 'string'
            ? event.payload.result_text
            : typeof event.payload.output === 'string'
              ? event.payload.output
              : event.payload.output !== undefined
                ? JSON.stringify(event.payload.output, null, 2)
                : '';
        const images = Array.isArray(event.payload.images) ? event.payload.images : undefined;
        const details =
          event.payload.details && typeof event.payload.details === 'object' && !Array.isArray(event.payload.details)
            ? (event.payload.details as Record<string, unknown>)
            : undefined;
        const meta = toolMeta[toolName];
        this.deps.publishEvent(contextId, {
          type: 'tool.completed',
          conversation_id: sessionId,
          run_id: runId,
          tool: {
            id: callId,
            name: toolName,
            ...(meta?.display_name ? { display_name: meta.display_name } : {}),
            arguments: args,
            result: resultText,
            ...(event.payload.is_error ? { error: true } : {}),
            ...(images?.length ? { images } : {}),
            ...(details ? { details } : {}),
            ...(meta?.provider_plugin ? { provider_plugin: meta.provider_plugin } : {}),
          },
        });
        break;
      }
      case 'question.asked': {
        const rawQuestion = event.payload.question as BuiltinAgentPendingQuestion | undefined;
        const mapped = mapPendingQuestionToObsidian(rawQuestion);
        if (run) run.pendingQuestion = rawQuestion ?? null;
        this.deps.publishEvent(contextId, {
          type: 'question.changed',
          conversation_id: sessionId,
          run_id: runId,
          question: mapped,
        });
        break;
      }
      case 'question.answered': {
        if (run) run.pendingQuestion = null;
        this.deps.publishEvent(contextId, {
          type: 'question.changed',
          conversation_id: sessionId,
          run_id: runId,
          question: null,
        });
        break;
      }
      case 'work_mode.requested': {
        const rawReq = event.payload.request as { id?: unknown; reason?: unknown } | undefined;
        const mapped =
          rawReq && typeof rawReq.id === 'string' && rawReq.id && typeof rawReq.reason === 'string'
            ? { id: rawReq.id, reason: rawReq.reason }
            : null;
        if (run) run.pendingWorkModeRequest = mapped;
        this.deps.publishEvent(contextId, {
          type: 'execution-mode-request.changed',
          conversation_id: sessionId,
          run_id: runId,
          request: mapped,
        });
        break;
      }
      case 'work_mode.responded': {
        if (run) run.pendingWorkModeRequest = null;
        this.deps.publishEvent(contextId, {
          type: 'execution-mode-request.changed',
          conversation_id: sessionId,
          run_id: runId,
          request: null,
        });
        break;
      }
      case 'approval.changed': {
        const approval =
          (event.payload.approval as BuiltinAgentPendingCapabilityApproval | null | undefined) ?? null;
        if (run) run.pendingCapabilityApproval = approval;
        this.deps.publishEvent(contextId, {
          type: 'capability-approval.changed',
          conversation_id: sessionId,
          run_id: runId,
          approval,
        });
        break;
      }
      case 'execution_mode.changed': {
        const transitionId = typeof event.payload.transition_id === 'string' ? event.payload.transition_id : '';
        if (run) run.executionMode = 'agent';
        this.deps.publishEvent(contextId, {
          type: 'execution-mode.changed',
          conversation_id: sessionId,
          run_id: runId,
          transition_id: transitionId,
          execution_mode: 'agent',
        });
        break;
      }
      case 'goal.changed': {
        if (event.payload.goal) {
          if (run) run.goalState = event.payload.goal as BuiltinAgentGoalState;
          this.deps.publishEvent(contextId, {
            type: 'goal.changed',
            conversation_id: sessionId,
            goal: event.payload.goal,
          });
        }
        break;
      }
      case 'queue.updated': {
        const steering = Array.isArray(event.payload.steering)
          ? event.payload.steering.filter((item): item is string => typeof item === 'string')
          : [];
        if (run) run.steeringMessages = steering;
        this.deps.publishEvent(contextId, {
          type: 'steering.changed',
          conversation_id: sessionId,
          run_id: runId,
          steering_messages: steering,
        });
        break;
      }
      case 'steering.delivered': {
        const delivered = typeof event.payload.text === 'string' ? event.payload.text : '';
        if (run && delivered) {
          const idx = run.steeringMessages.indexOf(delivered);
          if (idx >= 0) run.steeringMessages.splice(idx, 1);
          this.deps.publishEvent(contextId, {
            type: 'steering.changed',
            conversation_id: sessionId,
            run_id: runId,
            steering_messages: [...run.steeringMessages],
          });
        }
        break;
      }
      case 'session.title_changed': {
        this.deps.publishEvent(contextId, {
          type: 'conversation.title-changed',
          conversation_id: sessionId,
          run_id: runId,
        });
        break;
      }
      case 'next_prompt.changed': {
        this.deps.publishEvent(contextId, {
          type: 'next-prompt.changed',
          conversation_id: sessionId,
          run_id: runId,
          next_prompt: event.payload.next_prompt ?? null,
        });
        break;
      }
      case 'run.retrying': {
        this.deps.publishEvent(contextId, {
          type: 'run.retrying',
          conversation_id: sessionId,
          run_id: runId,
          attempt: typeof event.payload.attempt === 'number' ? event.payload.attempt : 1,
          max_attempts: typeof event.payload.max_attempts === 'number' ? event.payload.max_attempts : 5,
          delay_ms: typeof event.payload.delay_ms === 'number' ? event.payload.delay_ms : 500,
          ...(typeof event.payload.error === 'string' && event.payload.error ? { error: event.payload.error } : {}),
        });
        break;
      }
      case 'run.cancelled': {
        if (run?.pendingCapabilityApproval) {
          run.pendingCapabilityApproval = null;
          this.deps.publishEvent(contextId, {
            type: 'capability-approval.changed',
            conversation_id: sessionId,
            run_id: runId,
            approval: null,
          });
        }
        if (run?.pendingQuestion) {
          run.pendingQuestion = null;
          this.deps.publishEvent(contextId, {
            type: 'question.changed',
            conversation_id: sessionId,
            run_id: runId,
            question: null,
          });
        }
        if (run?.pendingWorkModeRequest) {
          run.pendingWorkModeRequest = null;
          this.deps.publishEvent(contextId, {
            type: 'execution-mode-request.changed',
            conversation_id: sessionId,
            run_id: runId,
            request: null,
          });
        }
        if (run && !run.assistantStopReason && !run.assistantError) {
          this.deps.publishEvent(contextId, {
            type: 'assistant.completed',
            conversation_id: sessionId,
            run_id: runId,
            text: run.accumulatedText,
            created_at: run.assistantCreatedAt || event.created_at,
            completed_at: event.created_at,
            execution_mode: run.executionMode || 'agent',
            stop_reason: 'aborted',
          });
        }
        this.deps.publishEvent(contextId, {
          type: 'run.completed',
          conversation_id: sessionId,
          run_id: runId,
        });
        this.cleanupFinishedRun(runId, contextId, sessionId);
        break;
      }
      case 'run.failed': {
        const errorMessage =
          typeof event.payload.error === 'string' && event.payload.error
            ? event.payload.error
            : 'Model request failed.';
        if (run?.pendingCapabilityApproval) {
          run.pendingCapabilityApproval = null;
          this.deps.publishEvent(contextId, {
            type: 'capability-approval.changed',
            conversation_id: sessionId,
            run_id: runId,
            approval: null,
          });
        }
        if (run?.pendingQuestion) {
          run.pendingQuestion = null;
          this.deps.publishEvent(contextId, {
            type: 'question.changed',
            conversation_id: sessionId,
            run_id: runId,
            question: null,
          });
        }
        if (run?.pendingWorkModeRequest) {
          run.pendingWorkModeRequest = null;
          this.deps.publishEvent(contextId, {
            type: 'execution-mode-request.changed',
            conversation_id: sessionId,
            run_id: runId,
            request: null,
          });
        }
        if (!run?.assistantError) {
          this.deps.publishEvent(contextId, {
            type: 'assistant.completed',
            conversation_id: sessionId,
            run_id: runId,
            text: run?.accumulatedText || '',
            created_at: run?.assistantCreatedAt || event.created_at,
            completed_at: event.created_at,
            execution_mode: run?.executionMode || 'agent',
            ...(run?.goalState ? { goal_state: run.goalState } : {}),
            error: errorMessage,
          });
        }
        this.deps.publishEvent(contextId, {
          type: 'run.completed',
          conversation_id: sessionId,
          run_id: runId,
        });
        this.cleanupFinishedRun(runId, contextId, sessionId);
        break;
      }
      case 'run.completed': {
        if (run?.pendingQuestion) {
          run.pendingQuestion = null;
          this.deps.publishEvent(contextId, {
            type: 'question.changed',
            conversation_id: sessionId,
            run_id: runId,
            question: null,
          });
        }
        if (run?.pendingWorkModeRequest) {
          run.pendingWorkModeRequest = null;
          this.deps.publishEvent(contextId, {
            type: 'execution-mode-request.changed',
            conversation_id: sessionId,
            run_id: runId,
            request: null,
          });
        }
        this.deps.publishEvent(contextId, {
          type: 'run.completed',
          conversation_id: sessionId,
          run_id: runId,
        });
        this.cleanupFinishedRun(runId, contextId, sessionId);
        break;
      }
      default:
        break;
    }
  }

  private cleanupFinishedRun(runId: string, contextId: string, sessionId: string) {
    this.activeRuns.delete(runId);
    const key = this.sessionKey(contextId, sessionId);
    if (this.activeRunBySession.get(key) === runId) {
      this.activeRunBySession.delete(key);
    }
  }

  private failure(status: number, code: string, message: string): ObsidianBridgeResponse {
    return { status, body: { error: { code, message } } };
  }

  private sessionKey(workspaceId: string, conversationId: string): string {
    return `${workspaceId}\0${conversationId}`;
  }

  private async registerWorkspace(body: Record<string, unknown>): Promise<ObsidianBridgeResponse> {
    const id = String(body.id || '').trim();
    const requestedPath = String(body.path || '').trim();
    if (body.context_files_enabled !== undefined && typeof body.context_files_enabled !== 'boolean') {
      throw new BridgeError(400, 'invalid_request', 'context_files_enabled must be a boolean.');
    }
    const contextFilesEnabled = body.context_files_enabled === true;
    if (!WORKSPACE_ID_PATTERN.test(id)) {
      throw new BridgeError(400, 'invalid_request', 'Workspace id is invalid.');
    }
    if (!isAbsolute(requestedPath)) {
      throw new BridgeError(400, 'invalid_request', 'Workspace path must be absolute.');
    }
    const resolvedPath = await realpath(requestedPath);
    if (!(await stat(resolvedPath)).isDirectory()) {
      throw new BridgeError(400, 'invalid_request', 'Workspace path must be a directory.');
    }
    const existing = this.workspaces.get(id);
    if (existing && existing.path !== resolvedPath) {
      throw new BridgeError(400, 'invalid_request', 'Workspace id is already registered for another path.');
    }

    const opened = await this.deps.agentRuntime.call<{ context_id: string; session_id: string }>({
      type: 'sessions.open',
      owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
      profile: 'general',
      context_id: id,
      cwd: resolvedPath,
    });

    const workspace: ObsidianWorkspace = existing
      ? {
          ...existing,
          contextFilesEnabled,
          conversationId: existing.conversationId || opened.session_id,
        }
      : {
          id,
          path: resolvedPath,
          contextFilesEnabled,
          conversationId: opened.session_id,
        };
    this.workspaces.set(id, workspace);
    await this.loadWorkspaceContextFiles(workspace);

    return {
      status: existing ? 200 : 201,
      body: {
        id: workspace.id,
        path: workspace.path,
        context_files_enabled: workspace.contextFilesEnabled,
        conversation_id: workspace.conversationId,
      },
    };
  }

  private async loadWorkspaceContextFiles(workspace: ObsidianWorkspace): Promise<{ files: string[] }> {
    if (!workspace.contextFilesEnabled) {
      this.workspaceContextPrompts.delete(workspace.id);
      return { files: [] };
    }
    const candidates = ['AGENTS.md', 'CLAUDE.md'];
    const loadedFiles: string[] = [];
    const blocks: string[] = [];
    let totalBytes = 0;

    for (const fileName of candidates) {
      const target = join(workspace.path, fileName);
      try {
        const info = await lstat(target);
        if (!info.isFile() || info.isSymbolicLink() || info.size === 0) continue;
        if (totalBytes + info.size > MAX_CONTEXT_FILES_BYTES) continue;
        const content = (await readFile(target, 'utf8')).trim();
        if (!content) continue;
        totalBytes += Buffer.byteLength(content, 'utf8');
        loadedFiles.push(fileName);
        blocks.push(`## Workspace Context: ${fileName}\n${content}`);
      } catch {
        // Ignore missing context files.
      }
    }

    if (blocks.length) {
      this.workspaceContextPrompts.set(workspace.id, blocks.join('\n\n'));
    } else {
      this.workspaceContextPrompts.delete(workspace.id);
    }
    return { files: loadedFiles };
  }

  private async listConversations(workspace: ObsidianWorkspace) {
    const result = await this.deps.agentRuntime.call<{
      context_id: string;
      active_session_id: string;
      sessions: BuiltinAgentSessionSummary[];
    }>({
      type: 'sessions.list',
      owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
      context_id: workspace.id,
      include_empty: true,
      limit: 200,
    });
    const currentId = result.active_session_id || workspace.conversationId;
    if (result.active_session_id) workspace.conversationId = result.active_session_id;
    return (result.sessions || [])
      .filter((session) => session.message_count > 0 || session.is_running || session.session_id === currentId)
      .map((session) => ({
        id: session.session_id,
        title: session.title.trim() || 'New conversation',
        modified_at: session.updated_at,
        message_count: session.message_count,
        current: session.session_id === currentId,
      }));
  }

  private projectTranscript(messages: BuiltinAgentSessionMessage[]) {
    const toolMeta = this.deps.listToolMeta();
    const argsByCallId = new Map<string, Record<string, unknown>>();
    const transcript: Array<Record<string, unknown>> = [];

    const turnIdByIndex = new Map<number, string>();
    const runIdByIndex = new Map<number, string>();
    let fallbackTurnSeq = 0;
    let currentTurnId = '';
    let currentRunId = '';

    for (let i = 0; i < messages.length; i += 1) {
      const msg = messages[i]!;
      if (msg.role === 'user') {
        fallbackTurnSeq += 1;
        currentTurnId = msg.turn_id || `turn-${fallbackTurnSeq}`;
        currentRunId = msg.run_id || '';
      } else {
        if (msg.turn_id) currentTurnId = msg.turn_id;
        if (msg.run_id && !currentRunId) currentRunId = msg.run_id;
      }
      if (currentTurnId) turnIdByIndex.set(i, currentTurnId);
      const effectiveRunId = msg.run_id || currentRunId;
      if (effectiveRunId) runIdByIndex.set(i, effectiveRunId);
    }

    const finalAssistantIndexByTurn = new Map<string, number>();
    for (let i = 0; i < messages.length; i += 1) {
      const msg = messages[i]!;
      if (msg.role !== 'assistant') continue;
      const turnId = turnIdByIndex.get(i);
      if (!turnId) continue;
      const text = msg.text || (msg.stop_reason === 'error' ? msg.error || '' : '');
      if ((text || msg.error || msg.stop_reason === 'aborted') && !msg.tool_calls?.length) {
        finalAssistantIndexByTurn.set(turnId, i);
      }
    }

    for (let i = 0; i < messages.length; i += 1) {
      const msg = messages[i]!;
      const turnId = turnIdByIndex.get(i);
      const runId = runIdByIndex.get(i);
      if (msg.role === 'user') {
        const cleanUserText = msg.text
          .replace(
            /<!--\s*motusai:attachment-context:start\s*-->[\s\S]*?<!--\s*motusai:attachment-context:end\s*-->\n*/g,
            '',
          )
          .replace(/<!--\s*motusai:selected-skills:(?:\[[^\]]*\]|[a-z0-9,-]+)\s*-->\n*/g, '')
          .replace(/^(?:\s*<skill name="[^"]+" location="[^"]+">\n[\s\S]*?\n<\/skill>\n*)+/, '')
          .trim();
        transcript.push({
          role: 'user',
          text: cleanUserText,
          created_at: msg.created_at,
          ...(turnId ? { turn_id: turnId } : {}),
          ...(runId ? { run_id: runId } : {}),
          ...(msg.execution_mode ? { execution_mode: msg.execution_mode } : {}),
          ...(msg.attachments?.length ? { attachments: msg.attachments } : {}),
          ...(msg.annotations?.length ? { annotations: msg.annotations } : {}),
          ...(msg.skill_ids?.length ? { skill_ids: msg.skill_ids } : {}),
        });
      } else if (msg.role === 'assistant') {
        for (const call of msg.tool_calls || []) {
          const args =
            call.input && typeof call.input === 'object' && !Array.isArray(call.input)
              ? (call.input as Record<string, unknown>)
              : {};
          argsByCallId.set(call.id, args);
        }
        const finalIndex = turnId ? finalAssistantIndexByTurn.get(turnId) : undefined;
        const isFinal = turnId ? finalIndex === i : !msg.tool_calls?.length;
        const isError = Boolean(msg.stop_reason === 'error' || msg.error);
        if (isError && turnId && finalIndex !== undefined && !isFinal) continue;
        const text = msg.text || (isError ? msg.error || '' : '');
        if (!text && !isError && msg.stop_reason !== 'aborted') continue;
        transcript.push({
          role: 'assistant',
          text,
          created_at: msg.created_at,
          ...(msg.completed_at ? { completed_at: msg.completed_at } : {}),
          ...(turnId ? { turn_id: turnId } : {}),
          ...(runId ? { run_id: runId } : {}),
          execution_mode: msg.execution_mode ?? 'agent',
          ...(turnId ? { phase: isFinal ? ('final' as const) : ('progress' as const) } : {}),
          ...(msg.goal_state ? { goal_state: msg.goal_state } : {}),
          ...(isFinal && msg.usage ? { usage: msg.usage } : {}),
          ...(isFinal && typeof msg.credits_charged === 'number' ? { credits_charged: msg.credits_charged } : {}),
          ...(isError ? { error: true } : {}),
          ...(msg.stop_reason === 'aborted' ? { stop_reason: 'aborted' } : {}),
        });
      } else if (msg.role === 'tool') {
        if (msg.tool_name === 'request_work_mode') continue;
        const callId = msg.tool_call_id || msg.id;
        const toolName = msg.tool_name || 'tool';
        const meta = toolMeta[toolName];
        transcript.push({
          role: 'tool',
          text: msg.text,
          created_at: msg.created_at,
          ...(turnId ? { turn_id: turnId } : {}),
          ...(runId ? { run_id: runId } : {}),
          ...(turnId ? { phase: 'progress' as const } : {}),
          ...(msg.tool_is_error ? { error: true } : {}),
          tool: {
            id: callId,
            name: toolName,
            ...(meta?.display_name ? { display_name: meta.display_name } : {}),
            arguments: argsByCallId.get(callId) ?? {},
            ...(msg.text ? { result: msg.text } : {}),
            ...(msg.tool_images?.length ? { images: msg.tool_images } : {}),
            ...(msg.tool_details ? { details: msg.tool_details } : {}),
            ...(meta?.provider_plugin ? { provider_plugin: meta.provider_plugin } : {}),
          },
        });
      }
    }

    return transcript;
  }

  private async getConversationSnapshot(workspace: ObsidianWorkspace, conversationId: string) {
    const session = await this.deps.agentRuntime.call<{
      context_id: string;
      session_id: string;
      messages: BuiltinAgentSessionMessage[];
      run?: BuiltinAgentRunState;
      pending_question?: BuiltinAgentPendingQuestion;
      pending_work_mode_request?: BuiltinAgentPendingWorkModeRequest;
      goal?: BuiltinAgentGoalState | null;
      execution_mode_transition?: BuiltinAgentExecutionModeTransition | null;
      next_prompt?: BuiltinAgentNextPrompt | null;
    }>({
      type: 'sessions.get',
      owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
      context_id: workspace.id,
      session_id: conversationId,
    });

    const activeRun =
      session.run?.status === 'running'
        ? this.activeRuns.get(session.run.run_id)
        : undefined;
    const rawQuestion = session.run?.pending_question ?? session.pending_question ?? activeRun?.pendingQuestion ?? null;
    const rawWorkModeRequest: BuiltinAgentPendingWorkModeRequest | { id: string; reason: string } | null =
      session.run?.pending_work_mode_request ??
      session.pending_work_mode_request ??
      activeRun?.pendingWorkModeRequest ??
      null;
    const rawCapabilityApproval =
      session.run?.pending_capability_approval ?? activeRun?.pendingCapabilityApproval ?? null;

    return {
      conversation_id: session.session_id,
      transcript: this.projectTranscript(session.messages || []),
      run:
        session.run?.status === 'running'
          ? { running: true, run_id: session.run.run_id, started_at: session.run.started_at }
          : { running: false, run_id: null },
      steering_messages: activeRun ? [...activeRun.steeringMessages] : [],
      question: mapPendingQuestionToObsidian(rawQuestion),
      execution_mode_request: rawWorkModeRequest
        ? { id: rawWorkModeRequest.id, reason: rawWorkModeRequest.reason }
        : null,
      execution_mode_transition: session.execution_mode_transition ?? null,
      capability_approval: rawCapabilityApproval,
      goal: session.goal ?? null,
      next_prompt: session.next_prompt ?? null,
      execution_modes: ['chat', 'agent', 'goal'],
      preview_annotations_version: OBSIDIAN_BRIDGE_PREVIEW_ANNOTATIONS_VERSION,
    };
  }

  private async listBuiltInModels(force = false): Promise<BuiltinAgentModelSummary[]> {
    const result = await this.deps.agentRuntime.call<{ models: BuiltinAgentModelSummary[] }>({
      type: 'models.list',
      force,
    });
    return (result.models || []).filter((item) => item.id !== DUAL_MODEL_VIRTUAL_PROFILE_ID);
  }

  private async resolveConversationModelSelection(workspaceId: string, conversationId: string) {
    const models = await this.listBuiltInModels();
    const key = this.sessionKey(workspaceId, conversationId);
    let saved = this.conversationModels.get(key);
    if (!saved && this.workspaces.has(workspaceId)) {
      const persisted = await this.deps.agentRuntime
        .call<{ model_profile_id?: string; thinking_level?: string }>({
          type: 'sessions.get',
          owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
          context_id: workspaceId,
          session_id: conversationId,
        })
        .catch(() => undefined);
      if (persisted?.model_profile_id || persisted?.thinking_level) {
        const hydrated = {
          profileId: persisted.model_profile_id || models.find((m) => m.is_default)?.id || models[0]?.id || '',
          thinkingLevel: persisted.thinking_level || '',
        };
        if (hydrated.profileId) {
          this.conversationModels.set(key, hydrated);
          saved = hydrated;
        }
      }
    }
    const matched =
      (saved ? models.find((m) => m.id === saved.profileId) : undefined) ??
      models.find((m) => m.is_default) ??
      models[0];

    if (!matched) {
      return {
        profile_id: '',
        thinking_level: 'off',
        thinking_levels: ['off'],
        models,
      };
    }

    const levels = matched.thinking_levels.length ? matched.thinking_levels : ['off'];
    const thinkingLevel =
      saved && saved.profileId === matched.id && levels.includes(saved.thinkingLevel)
        ? saved.thinkingLevel
        : defaultThinkingLevel(matched);

    return {
      profile_id: matched.id,
      thinking_level: thinkingLevel,
      thinking_levels: levels,
      models,
    };
  }

  private async getConversationModels(workspaceId: string, conversationId: string) {
    const { profile_id, thinking_level, thinking_levels, models } = await this.resolveConversationModelSelection(
      workspaceId,
      conversationId,
    );
    return {
      current_profile_id: profile_id,
      thinking_level,
      thinking_levels,
      profiles: models.map(toObsidianModelProfile),
    };
  }

  private async switchConversationModel(workspaceId: string, conversationId: string, profileId: string) {
    const models = await this.listBuiltInModels();
    const target = models.find((item) => item.id === profileId);
    if (!target) {
      throw new BridgeError(400, 'invalid_request', `Model profile not found: ${profileId}`);
    }
    const levels = target.thinking_levels.length ? target.thinking_levels : ['off'];
    const previous = this.conversationModels.get(this.sessionKey(workspaceId, conversationId));
    const thinkingLevel =
      previous && levels.includes(previous.thinkingLevel) ? previous.thinkingLevel : defaultThinkingLevel(target);

    this.conversationModels.set(this.sessionKey(workspaceId, conversationId), {
      profileId: target.id,
      thinkingLevel,
    });
    await this.deps.agentRuntime
      .call({
        type: 'sessions.set_model_selection',
        owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
        context_id: workspaceId,
        session_id: conversationId,
        model: target.id,
        thinking: thinkingLevel,
      })
      .catch(() => undefined);

    this.deps.publishEvent(workspaceId, {
      type: 'model.changed',
      conversation_id: conversationId,
      profile_id: target.id,
      thinking_level: thinkingLevel,
      thinking_levels: levels,
    });

    return {
      profile_id: target.id,
      thinking_level: thinkingLevel,
      thinking_levels: levels,
    };
  }

  private async switchConversationThinking(workspaceId: string, conversationId: string, level: string) {
    const selection = await this.resolveConversationModelSelection(workspaceId, conversationId);
    if (!selection.profile_id) {
      throw new BridgeError(400, 'model_not_configured', 'No configured model is available.');
    }
    if (!selection.thinking_levels.includes(level)) {
      throw new BridgeError(400, 'invalid_request', `Unsupported thinking level: ${level}`);
    }
    this.conversationModels.set(this.sessionKey(workspaceId, conversationId), {
      profileId: selection.profile_id,
      thinkingLevel: level,
    });
    await this.deps.agentRuntime
      .call({
        type: 'sessions.set_model_selection',
        owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
        context_id: workspaceId,
        session_id: conversationId,
        model: selection.profile_id,
        thinking: level,
      })
      .catch(() => undefined);
    this.deps.publishEvent(workspaceId, {
      type: 'thinking.changed',
      conversation_id: conversationId,
      level,
    });
    return { level };
  }

  private async submitConversationMessage(
    workspace: ObsidianWorkspace,
    conversationId: string,
    body: Record<string, unknown>,
    authorizationId: string,
  ): Promise<ObsidianBridgeResponse> {
    const goal = normalizeObsidianGoalRequest(body.goal, body.resume_goal);
    const executionMode = normalizeObsidianExecutionMode(body.execution_mode, goal);

    const questionMode = body.question_mode === undefined ? 'interactive' : body.question_mode;
    if (questionMode !== 'interactive' && questionMode !== 'conversation') {
      throw new BridgeError(400, 'invalid_request', 'Question mode must be interactive or conversation.');
    }

    const approvalModeRaw = body.approval_mode === undefined ? 'request_approval' : body.approval_mode;
    if (
      approvalModeRaw !== 'request_approval' &&
      approvalModeRaw !== 'auto_write' &&
      approvalModeRaw !== 'full_access'
    ) {
      throw new BridgeError(400, 'invalid_request', 'Approval mode must be request_approval, auto_write, or full_access.');
    }
    const approvalMode: BuiltinAgentApprovalMode = approvalModeRaw;

    const text = typeof body.text === 'string' ? body.text : '';
    if (goal?.kind === 'start' && !text.trim()) {
      throw new BridgeError(400, 'invalid_request', 'Goal objective must contain 1–20000 characters.');
    }
    const attachments = normalizeAttachmentsInput(body.attachments);
    const annotations = validateBridgeAnnotations(body.annotations);
    if (!text.trim() && attachments.length === 0 && annotations.length === 0) {
      throw new BridgeError(400, 'invalid_request', 'Message text, an attachment or a preview annotation is required.');
    }

    const skillIds = Array.isArray(body.skill_ids)
      ? body.skill_ids
          .map((value) => String(value))
          .filter((value) => /^[a-z][a-z0-9-]{1,63}$/.test(value))
          .slice(0, 16)
      : [];

    const validatedAttachments = await this.validatePromptAttachments(
      workspace,
      conversationId,
      attachments,
      authorizationId,
    );
    const modelSelection = await this.resolveConversationModelSelection(workspace.id, conversationId);
    if (!modelSelection.profile_id) {
      throw new BridgeError(400, 'model_not_configured', 'No configured model is available.');
    }

    const appendPrompts = [
      OBSIDIAN_WORKSPACE_TOOL_PROMPT,
      this.workspaceContextPrompts.get(workspace.id) || '',
    ]
      .filter(Boolean)
      .join('\n\n');

    workspace.conversationId = conversationId;
    const submitted = await this.deps.agentRuntime.call<{
      run_id: string;
      session_id: string;
      status: BuiltinAgentRunState['status'];
    }>({
      type: 'messages.submit',
      owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
      profile: 'general',
      context_id: workspace.id,
      session_id: conversationId,
      text: text.trim() || (annotations.length > 0 ? '请处理附带的预览标注。' : '请查看附带的文件。'),
      model: modelSelection.profile_id,
      thinking: modelSelection.thinking_level,
      ...(skillIds.length ? { skill_ids: skillIds } : {}),
      ...(validatedAttachments.length ? { prompt_attachments: validatedAttachments } : {}),
      ...(annotations.length ? { annotations } : {}),
      tool_policy: executionMode === 'chat' ? 'chat' : 'default',
      execution_mode: executionMode,
      ...(goal ? { goal } : {}),
      question_mode: questionMode,
      approval_mode: approvalMode,
      ...(authorizationId ? { auth_id: authorizationId } : {}),
      ...(appendPrompts ? { append_system_prompt: appendPrompts } : {}),
      cwd: workspace.path,
    });

    const existingActiveRun = this.activeRuns.get(submitted.run_id);
    if (existingActiveRun) {
      existingActiveRun.authorizationId = authorizationId;
      existingActiveRun.executionMode = executionMode;
    } else {
      this.activeRuns.set(submitted.run_id, {
        runId: submitted.run_id,
        workspaceId: workspace.id,
        conversationId,
        authorizationId,
        executionMode,
        steeringMessages: [],
        accumulatedText: '',
        toolArgsByCallId: new Map(),
      });
    }
    this.activeRunBySession.set(this.sessionKey(workspace.id, conversationId), submitted.run_id);

    return {
      status: 202,
      body: {
        run_id: submitted.run_id,
        conversation_id: submitted.session_id,
      },
    };
  }

  private async respondConversationWorkModeRequest(
    workspace: ObsidianWorkspace,
    conversationId: string,
    requestId: string,
    body: Record<string, unknown>,
    authorizationId: string,
  ): Promise<ObsidianBridgeResponse> {
    if (typeof body.allowed !== 'boolean') {
      throw new BridgeError(400, 'invalid_request', 'Allowed must be a boolean.');
    }

    const activeRunId = this.activeRunBySession.get(this.sessionKey(workspace.id, conversationId));
    const activeRun = activeRunId ? this.activeRuns.get(activeRunId) : undefined;
    if (activeRun && activeRun.authorizationId && activeRun.authorizationId !== authorizationId) {
      throw new BridgeError(
        400,
        'invalid_request',
        'Work mode request is no longer pending or belongs to another local client.',
      );
    }

    let targetRunId = activeRun?.pendingWorkModeRequest?.id === requestId ? activeRun.runId : '';
    let resumedExecutionMode: BuiltinAgentExecutionMode | undefined = activeRun?.executionMode;
    if (!targetRunId) {
      const session = await this.deps.agentRuntime.call<{
        run?: BuiltinAgentRunState;
        pending_work_mode_request?: BuiltinAgentPendingWorkModeRequest;
      }>({
        type: 'sessions.get',
        owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
        context_id: workspace.id,
        session_id: conversationId,
      });
      if (
        session.run?.status === 'running' &&
        session.run.pending_work_mode_request?.id === requestId
      ) {
        targetRunId = session.run.run_id;
        resumedExecutionMode = session.run.execution_mode;
      } else if (session.pending_work_mode_request?.id === requestId) {
        targetRunId = session.pending_work_mode_request.run_id;
        resumedExecutionMode = 'chat';
      }
    }

    if (!targetRunId) {
      throw new BridgeError(
        400,
        'invalid_request',
        'Work mode request is no longer pending or belongs to another local client.',
      );
    }

    const result = await this.deps.agentRuntime.call<{ ok: true; resumed_run_id?: string }>({
      type: 'runs.respond_work_mode',
      owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
      run_id: targetRunId,
      request_id: requestId,
      allowed: body.allowed,
      ...(authorizationId ? { auth_id: authorizationId } : {}),
    });

    if (activeRun && activeRun.runId === targetRunId) {
      activeRun.pendingWorkModeRequest = null;
      if (body.allowed) {
        activeRun.executionMode = 'agent';
      }
    } else if (result.resumed_run_id) {
      this.activeRuns.set(result.resumed_run_id, {
        runId: result.resumed_run_id,
        workspaceId: workspace.id,
        conversationId,
        authorizationId,
        executionMode: body.allowed ? 'agent' : (resumedExecutionMode ?? 'chat'),
        steeringMessages: [],
        accumulatedText: '',
        toolArgsByCallId: new Map(),
      });
      this.activeRunBySession.set(this.sessionKey(workspace.id, conversationId), result.resumed_run_id);
    }

    return { status: 200, body: { responded: true } };
  }

  private async answerConversationQuestion(
    workspace: ObsidianWorkspace,
    conversationId: string,
    questionId: string,
    body: Record<string, unknown>,
    authorizationId: string,
  ): Promise<ObsidianBridgeResponse> {
    const answerText = typeof body.answer === 'string' ? body.answer.trim() : '';
    if (!answerText) {
      throw new BridgeError(400, 'invalid_request', 'Question is no longer pending or the answer is empty.');
    }

    const session = await this.deps.agentRuntime.call<{
      run?: BuiltinAgentRunState;
      pending_question?: BuiltinAgentPendingQuestion;
    }>({
      type: 'sessions.get',
      owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
      context_id: workspace.id,
      session_id: conversationId,
    });

    const activeRunId = this.activeRunBySession.get(this.sessionKey(workspace.id, conversationId));
    const pendingQuestion = session.run?.pending_question ?? session.pending_question ?? null;
    if (!pendingQuestion || pendingQuestion.question_id !== questionId) {
      throw new BridgeError(400, 'invalid_request', 'Question is no longer pending or the answer is empty.');
    }

    const item = pendingQuestion.questions[0];
    const isListedOption = Boolean(item?.options?.some((option) => option.label === answerText));
    const responseItems: BuiltinAgentQuestionResponseItem[] = item
      ? [
          {
            question_id: item.id,
            question: item.question,
            selected: isListedOption ? [answerText] : [],
            ...(!isListedOption ? { other_text: answerText } : {}),
          },
        ]
      : [
          {
            question_id: questionId,
            question: '',
            selected: [],
            other_text: answerText,
          },
        ];

    const modelSelection = await this.resolveConversationModelSelection(workspace.id, conversationId);
    const result = await this.deps.agentRuntime.call<{ ok: true; resumed_run_id?: string }>({
      type: 'runs.answer_question',
      owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
      run_id: pendingQuestion.run_id || activeRunId || '',
      question_id: questionId,
      answers: responseItems,
      ...(modelSelection.profile_id ? { model: modelSelection.profile_id } : {}),
      ...(modelSelection.thinking_level ? { thinking: modelSelection.thinking_level } : {}),
      ...(authorizationId ? { auth_id: authorizationId } : {}),
    });

    if (result.resumed_run_id) {
      this.activeRuns.set(result.resumed_run_id, {
        runId: result.resumed_run_id,
        workspaceId: workspace.id,
        conversationId,
        authorizationId,
        executionMode: session.run?.execution_mode ?? 'agent',
        steeringMessages: [],
        accumulatedText: '',
        toolArgsByCallId: new Map(),
      });
      this.activeRunBySession.set(this.sessionKey(workspace.id, conversationId), result.resumed_run_id);
    }

    return { status: 200, body: { answered: true } };
  }

  private async validatePromptAttachments(
    workspace: ObsidianWorkspace,
    conversationId: string,
    attachments: ObsidianPromptAttachment[],
    authorizationId: string,
  ): Promise<ObsidianPromptAttachment[]> {
    const validated: ObsidianPromptAttachment[] = [];
    for (const attachment of attachments) {
      if (attachment.source === 'temporary') {
        const located = await this.authorizedAttachmentMetadata(attachment.attachment_id, authorizationId);
        await this.retainAttachment(located.root, located.metadata, conversationId);
        validated.push({
          source: 'temporary',
          attachment_id: located.metadata.id,
          name: located.metadata.name,
          mime_type: located.metadata.mime_type,
          size: located.metadata.size,
        });
        continue;
      }

      if (attachment.source === 'workspace') {
        const targetPath = resolve(workspace.path, attachment.path);
        const realWorkspace = await realpath(workspace.path);
        let realTarget = targetPath;
        try {
          realTarget = await realpath(targetPath);
        } catch {
          realTarget = targetPath;
        }
        const rel = relative(realWorkspace, realTarget);
        if (rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
          throw new BridgeError(400, 'invalid_attachment', 'Workspace attachment path is outside the workspace.');
        }
        validated.push({
          source: 'workspace',
          path: targetPath,
          name: attachment.name,
          mime_type: attachment.mime_type,
          size: attachment.size,
        });
        continue;
      }

      validated.push({
        source: 'filesystem',
        path: resolve(attachment.path),
        name: attachment.name,
        mime_type: attachment.mime_type,
        size: attachment.size,
      });
    }
    return validated;
  }

  private attachmentBodyPath(id: string, root = this.attachmentsRoot): string {
    return join(root, `${id}.bin`);
  }

  private attachmentMetadataPath(id: string, root = this.attachmentsRoot): string {
    return join(root, `${id}.json`);
  }

  private async retainAttachment(root: string, metadata: AttachmentMetadata, conversationId: string): Promise<void> {
    if (metadata.retained_at && metadata.conversation_id === conversationId) return;
    const next: AttachmentMetadata = {
      ...metadata,
      conversation_id: conversationId,
      retained_at: metadata.retained_at || new Date().toISOString(),
    };
    await writeFile(this.attachmentMetadataPath(metadata.id, root), JSON.stringify(next), { mode: 0o600 }).catch(
      () => undefined,
    );
  }

  private async removeConversationAttachments(conversationId: string): Promise<void> {
    for (const root of [this.attachmentsRoot, this.legacyAttachmentsRoot]) {
      const entries = await readdir(root).catch(() => []);
      const ids = new Set(
        entries.flatMap((entry) => {
          const match = /^([0-9a-f-]{36})\.json$/i.exec(entry);
          return match && UUID_PATTERN.test(match[1]!) ? [match[1]!] : [];
        }),
      );
      await Promise.all(
        [...ids].map(async (id) => {
          try {
            const metadata = JSON.parse(
              await readFile(this.attachmentMetadataPath(id, root), 'utf8'),
            ) as AttachmentMetadata;
            if (metadata.conversation_id !== conversationId) return;
            await Promise.all([
              rm(this.attachmentBodyPath(id, root), { force: true }),
              rm(this.attachmentMetadataPath(id, root), { force: true }),
            ]);
          } catch {
            // Ignore unreadable metadata files.
          }
        }),
      );
    }
  }

  private async stageAttachment(
    body: Buffer,
    rawNameHeader: string,
    rawContentType: string,
    authId: string,
  ) {
    if (!body.length) throw new BridgeError(400, 'invalid_attachment', 'Attachment is empty.');
    if (body.byteLength > MAX_ATTACHMENT_BODY_BYTES) {
      throw new BridgeError(413, 'attachment_too_large', 'Attachment is too large.');
    }
    const name = safeAttachmentName(decodeURIComponent(rawNameHeader || ''));
    const declaredMime = safeMimeType(rawContentType || '');
    const mimeType = imageMimeType(name, declaredMime) || declaredMime;
    const id = randomUUID();
    const createdAt = new Date();
    const metadata: AttachmentMetadata = {
      id,
      auth_id: authId,
      name,
      mime_type: mimeType,
      size: body.byteLength,
      created_at: createdAt.toISOString(),
      expires_at: new Date(createdAt.getTime() + ATTACHMENT_LIFETIME_MS).toISOString(),
    };
    await mkdir(this.attachmentsRoot, { recursive: true });
    await writeFile(this.attachmentBodyPath(id), body, { flag: 'wx', mode: 0o600 });
    try {
      await writeFile(this.attachmentMetadataPath(id), JSON.stringify(metadata), { flag: 'wx', mode: 0o600 });
    } catch (error) {
      await rm(this.attachmentBodyPath(id), { force: true });
      throw error;
    }
    return {
      attachment_id: metadata.id,
      name: metadata.name,
      mime_type: metadata.mime_type,
      size: metadata.size,
      created_at: metadata.created_at,
      expires_at: metadata.expires_at,
    };
  }

  private async authorizedAttachmentMetadata(
    idValue: string,
    authId: string,
  ): Promise<{ root: string; metadata: AttachmentMetadata }> {
    if (!UUID_PATTERN.test(idValue)) {
      throw new BridgeError(400, 'invalid_attachment', 'Attachment id is invalid.');
    }
    let root = '';
    let metadata: AttachmentMetadata | null = null;
    for (const candidateRoot of [this.attachmentsRoot, this.legacyAttachmentsRoot]) {
      try {
        metadata = JSON.parse(
          await readFile(this.attachmentMetadataPath(idValue, candidateRoot), 'utf8'),
        ) as AttachmentMetadata;
        root = candidateRoot;
        break;
      } catch {
        // Check next attachment root.
      }
    }
    if (!metadata) {
      throw new BridgeError(404, 'attachment_unavailable', 'Attachment is unavailable or has expired.');
    }
    if (!authId || metadata.auth_id !== authId) {
      throw new BridgeError(403, 'attachment_forbidden', 'Attachment does not belong to the authorized local client.');
    }
    if (!metadata.retained_at && Date.parse(metadata.expires_at) <= Date.now()) {
      await Promise.all([
        rm(this.attachmentBodyPath(idValue, root), { force: true }),
        rm(this.attachmentMetadataPath(idValue, root), { force: true }),
      ]);
      throw new BridgeError(404, 'attachment_unavailable', 'Attachment is unavailable or has expired.');
    }
    return { root, metadata };
  }

  private async readAttachmentPreview(idValue: string, authId: string) {
    const { root, metadata } = await this.authorizedAttachmentMetadata(idValue, authId);
    const mimeType = imageMimeType(metadata.name, metadata.mime_type);
    if (!mimeType) {
      throw new BridgeError(400, 'attachment_preview_unsupported', 'Only image attachments can be previewed.');
    }
    if (metadata.size > MAX_IMAGE_ATTACHMENT_BYTES) {
      throw new BridgeError(413, 'attachment_too_large', 'Image attachment is too large to preview.');
    }
    return {
      mime_type: mimeType,
      body: await readFile(this.attachmentBodyPath(metadata.id, root)),
    };
  }

  private async removeAttachment(idValue: string, authId: string) {
    const { root, metadata } = await this.authorizedAttachmentMetadata(idValue, authId);
    await Promise.all([
      rm(this.attachmentBodyPath(metadata.id, root), { force: true }),
      rm(this.attachmentMetadataPath(metadata.id, root), { force: true }),
    ]);
    return { removed: true, attachment_id: metadata.id };
  }

  private async cleanupExpiredAttachments() {
    for (const root of [this.attachmentsRoot, this.legacyAttachmentsRoot]) {
      const entries = await readdir(root).catch(() => []);
      const ids = new Set(
        entries.flatMap((entry) => {
          const match = /^([0-9a-f-]{36})\.(?:bin|json)$/i.exec(entry);
          return match && UUID_PATTERN.test(match[1]!) ? [match[1]!] : [];
        }),
      );
      await Promise.all(
        [...ids].map(async (id) => {
          try {
            const metadata = JSON.parse(
              await readFile(this.attachmentMetadataPath(id, root), 'utf8'),
            ) as AttachmentMetadata;
            if (metadata.retained_at || Date.parse(metadata.expires_at) > Date.now()) return;
          } catch {
            // Corrupt or incomplete attachment entry should be cleaned up.
          }
          await Promise.all([
            rm(this.attachmentBodyPath(id, root), { force: true }),
            rm(this.attachmentMetadataPath(id, root), { force: true }),
          ]);
        }),
      );
    }
  }
}
