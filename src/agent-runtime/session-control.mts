import { randomUUID } from 'node:crypto';
import { defineTool, type ExtensionFactory } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

export type AgentSessionControl = 'manual' | 'agent';
export const sessionControlToolName = 'start_new_conversation';
export const newConversationEntryType = 'motusai.new-conversation.v1';
export type SessionTransition = { session_id: string; initial_message?: string };

export function normalizeSessionControl(value: unknown): AgentSessionControl {
  if (value === undefined || value === 'manual') return 'manual';
  if (value === 'agent') return 'agent';
  throw new Error('Session control must be manual or agent.');
}

/** Pi owns intent recognition, tool execution and its durable tool result. */
export class SessionControlExtension {
  private enabled = false;
  private transition: SessionTransition | undefined;

  begin(mode: AgentSessionControl): void {
    this.enabled = mode === 'agent';
    this.transition = undefined;
  }

  pending(): SessionTransition | undefined {
    return this.transition ? { ...this.transition } : undefined;
  }

  end(): void {
    this.enabled = false;
    this.transition = undefined;
  }

  readonly factory: ExtensionFactory = (pi) => {
    pi.on('before_agent_start', (event, ctx) => {
      const branch = ctx.sessionManager.getBranch();
      if (
        branch.some((entry) => entry.type === 'custom' && entry.customType === newConversationEntryType) &&
        !branch.some((entry) => entry.type === 'message' && entry.message.role === 'assistant')
      ) {
        return {
          systemPrompt: `${event.systemPrompt}\n\nThe user's request has already opened and switched this connected chat to this fresh conversation. No previous chat history was carried over. If the user only requested a fresh conversation, briefly confirm that it is ready; otherwise handle the new task normally. Do not create another conversation for this same request.`,
        };
      }
    });
    pi.on('tool_call', (event) => {
      if (this.transition && event.toolName !== sessionControlToolName) {
        return {
          block: true,
          reason: 'A new conversation was requested. Do not execute further work in this old conversation.',
        };
      }
    });
  };

  readonly tool = defineTool({
    name: sessionControlToolName,
    label: 'Start New Conversation',
    description:
      'Start and switch to a fresh conversation for the current connected chat, retaining old history without carrying it into the new conversation. Only use when the user explicitly requests a new conversation or a fresh context; an ordinary change of topic is not enough. Never include a summary of previous conversation in initial_message.',
    promptSnippet: 'Start a fresh conversation only on an explicit user request.',
    parameters: Type.Object(
      {
        initial_message: Type.Optional(
          Type.String({
            minLength: 1,
            maxLength: 100_000,
            description:
              'Only the new task explicitly requested by the user in the current message. Omit when the user only asks to start a new conversation.',
          }),
        ),
      },
      { additionalProperties: false },
    ),
    executionMode: 'sequential',
    execute: async (_toolCallId, parameters, signal) => {
      signal?.throwIfAborted();
      if (!this.enabled) throw new Error('Agent session control is not enabled for this request.');
      const initialMessage = parameters.initial_message?.trim();
      if (parameters.initial_message !== undefined && !initialMessage) {
        throw new Error('Initial message must not be blank.');
      }
      if (this.transition && this.transition.initial_message !== initialMessage) {
        throw new Error('Only one fresh conversation and initial task may be requested per turn.');
      }
      this.transition ||= {
        session_id: randomUUID(),
        ...(initialMessage ? { initial_message: initialMessage } : {}),
      };
      return {
        content: [
          {
            type: 'text' as const,
            text: 'The fresh-conversation request is accepted. End this turn now; the connected chat will switch after Pi settles. Do not perform the new task in this conversation.',
          },
        ],
        details: { session_id: this.transition.session_id },
      };
    },
  });
}
