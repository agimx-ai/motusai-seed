import { defineTool, type SessionManager, type ToolDefinition } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type { BuiltinAgentExecutionModeTransition } from '../shared/agent-runtime.js';

export const WORK_MODE_REQUEST_TOOL_NAME = 'request_work_mode';
export const EXECUTION_MODE_TRANSITION_ENTRY_TYPE = 'motusai.execution-mode-transition.v1';
export const EXECUTION_MODE_TURN_ENTRY_TYPE = 'motusai.execution-mode.v1';

export const CHAT_MODE_UPGRADE_GUIDANCE = [
  '当前处于聊天模式（仅可用聊天模式工具，不能直接读写 Vault／工作区文件、执行命令或操作电脑）。',
  `当用户的请求需要读写本地或 Vault／工作区文件、执行终端命令、操作电脑或其他仅工作模式可用的工具时，必须调用 ${WORK_MODE_REQUEST_TOOL_NAME} 请求用户授权切换到工作模式，不要直接告诉用户缺少工具或让用户手动切换模式。`,
  '每次请求最多申请一次；若用户同意，将在同一轮自动解锁完整工作工具继续完成任务；若用户拒绝，保持聊天模式并用现有能力尽力回答。',
].join('\n');

const WorkModeRequestParameters = Type.Object({
  reason: Type.String(),
});

export function extractLatestExecutionModeTransition(
  sessionManager: Pick<SessionManager, 'getBranch' | 'getEntries'>,
): BuiltinAgentExecutionModeTransition | null {
  const entries =
    typeof sessionManager.getBranch === 'function' ? sessionManager.getBranch() : sessionManager.getEntries();
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry?.type !== 'custom' || entry.customType !== EXECUTION_MODE_TRANSITION_ENTRY_TYPE) continue;
    const data = entry.data as Omit<BuiltinAgentExecutionModeTransition, 'id'> | undefined;
    if (
      data?.execution_mode === 'agent' &&
      typeof data.run_id === 'string' &&
      data.run_id &&
      typeof data.user_timestamp === 'number'
    ) {
      return {
        id: entry.id,
        run_id: data.run_id,
        user_timestamp: data.user_timestamp,
        execution_mode: 'agent',
      };
    }
  }
  return null;
}

export function buildWorkModeRequestTool(
  requestSwitch: (toolCallId: string, reason: string, signal?: AbortSignal) => Promise<boolean>,
): ToolDefinition {
  let attempted = false;

  return defineTool({
    name: WORK_MODE_REQUEST_TOOL_NAME,
    label: 'Request Work Mode',
    description:
      '聊天模式的工作升级入口。当原请求需要 Vault／工作区文件读写、命令执行、电脑操作或其他仅工作模式可用的工具时，必须调用本工具请求用户同意，不要直接回复没有工具。用户同意后会在同一轮继续原任务。',
    promptSnippet:
      '原请求需要 Vault／工作区文件、命令、电脑操作或其他工作工具时，必须使用 request_work_mode 申请切换，不要仅告知用户当前没有工具。',
    promptGuidelines: [
      '当前在聊天模式且原请求需要 Vault／工作区文件读取或写入、命令执行、电脑操作或其他仅工作模式提供的工具时，必须使用 request_work_mode。',
      '不要因为聊天模式当前没有所需工具，就直接声称无法完成、让用户上传／粘贴内容，或让用户自行切换模式；应先调用本工具。',
      '解释、推理、网络检索以及聊天模式已有工具能够完成的任务，不要申请切换。',
      'reason 应简短、具体地说明继续完成当前请求需要做什么工作，不要泛泛描述能力。',
      '每轮最多申请一次；如果用户拒绝，保持聊天模式并不要再次申请。',
    ],
    parameters: WorkModeRequestParameters,
    executionMode: 'sequential',
    execute: async (toolCallId, params, signal) => {
      if (attempted) {
        throw new Error('Work mode has already been requested in this turn.');
      }
      if (signal?.aborted) {
        throw signal.reason instanceof Error ? signal.reason : new Error('Operation aborted');
      }
      const rawReason =
        params && typeof params === 'object' && !Array.isArray(params)
          ? (params as { reason?: unknown }).reason
          : '';
      const reason = typeof rawReason === 'string' ? rawReason.trim() : '';
      if (!reason) {
        throw new Error('A reason is required to request work mode.');
      }
      attempted = true;
      const allowed = await requestSwitch(toolCallId, reason, signal);
      const executionMode: 'agent' | 'chat' = allowed ? 'agent' : 'chat';
      return {
        content: [
          {
            type: 'text' as const,
            text: allowed
              ? 'User approved switching to Work mode. Continue the original task with the available Work tools.'
              : 'User chose to stay in Chat mode. Do not request Work mode again in this turn.',
          },
        ],
        details: { allowed, execution_mode: executionMode },
      };
    },
  });
}
