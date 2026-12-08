import { createHash, randomUUID } from 'node:crypto';
import {
  defineTool,
  type ExtensionAPI,
  type ExtensionFactory,
  type SessionManager,
} from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import type {
  BuiltinAgentGoalRequest,
  BuiltinAgentGoalState,
} from '../shared/agent-runtime.js';

export const GOAL_ENTRY_TYPE = 'motusai.goal.v1';
export const GOAL_TOOL_NAME = 'update_goal_progress';

const MAX_TURNS = 100;
const MAX_CONTINUATIONS = 20;
const MAX_UNPRODUCTIVE_CONTINUATIONS = 3;

export function normalizeGoalRequest(goal: unknown, resume: unknown): BuiltinAgentGoalRequest | undefined {
  if (resume !== undefined && typeof resume !== 'boolean') {
    throw new Error('resume_goal must be a boolean.');
  }
  if (goal !== undefined && typeof goal !== 'boolean') {
    throw new Error('goal must be a boolean.');
  }
  if (goal === true && resume === true) {
    throw new Error('Cannot start and resume a Goal together.');
  }
  if (resume === true) return { kind: 'resume' };
  return goal ? { kind: 'start' } : undefined;
}

export function extractLatestGoalState(
  sessionManager: Pick<SessionManager, 'getBranch' | 'getEntries'>,
): BuiltinAgentGoalState | null {
  const entries =
    typeof sessionManager.getBranch === 'function' ? sessionManager.getBranch() : sessionManager.getEntries();
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry?.type === 'custom' && entry.customType === GOAL_ENTRY_TYPE && entry.data) {
      return structuredClone(entry.data as BuiltinAgentGoalState);
    }
  }
  return null;
}

export function persistCancelledGoal(sessionManager: SessionManager): BuiltinAgentGoalState | null {
  const current = extractLatestGoalState(sessionManager);
  if (!current) return null;
  if (current.status === 'completed' || current.status === 'cancelled') {
    return current;
  }
  const cancelled: BuiltinAgentGoalState = {
    ...current,
    status: 'cancelled',
    reason: 'user_cancelled',
    updated_at: new Date().toISOString(),
  };
  sessionManager.appendCustomEntry(GOAL_ENTRY_TYPE, cancelled);
  return structuredClone(cancelled);
}

/**
 * Pi extension managing autonomous Goal mode execution, acceptance criteria tracking,
 * progress guards, and persisted branch state.
 */
export class GoalExtension {
  private pi: ExtensionAPI | undefined;
  private state: BuiltinAgentGoalState | null = null;
  private sessionId = '';
  private engaged = false;
  private progress = false;
  private unproductive = 0;
  private observedResults = new Set<string>();
  private pendingToolArgs = new Map<string, unknown>();

  constructor(private readonly changed: (state: BuiltinAgentGoalState) => void) {}

  current(): BuiltinAgentGoalState | null {
    return this.state ? structuredClone(this.state) : null;
  }

  readonly factory: ExtensionFactory = (pi) => {
    pi.on('session_start', (_event, ctx) => {
      this.pi = pi;
      const id = ctx.sessionManager.getSessionId();
      if (this.sessionId === id) return;
      this.sessionId = id;
      this.state = extractLatestGoalState(ctx.sessionManager);
      if (!this.engaged && this.state?.status === 'running') {
        this.pause('interrupted');
      }
    });

    pi.on('before_agent_start', (event) => {
      if (this.state?.status !== 'running') return;
      return {
        systemPrompt: `${event.systemPrompt}\n\nGOAL MODE\n${this.context()}${this.setupInstructions()}\nWork autonomously toward the objective within these boundaries and existing permissions. Choose your own steps. Verify every acceptance criterion with concrete results; report checks and evidence using ${GOAL_TOOL_NAME}. Evidence must describe observed results, not intentions or promises about future work. Do not mark an execution-wide restriction passed before the work is finished. Mark completed only when all criteria are passed. Do not claim success from intention alone. If a real dependency or user decision prevents progress, report blocked with the exact reason. A prose reply saying you are blocked or stopped does not change the Goal state: successfully record blocked through the tool before ending. If an update is rejected, no state changed; follow the tool's recovery instructions instead of repeating the rejected call or assuming it succeeded. Never broaden authorization. A pause or stop must stop execution.`,
      };
    });

    pi.on('tool_execution_start', (event) => {
      if (this.state?.status === 'running') {
        this.pendingToolArgs.set(event.toolCallId, (event as { args?: unknown }).args);
      }
    });

    pi.on('tool_execution_end', (event) => {
      const args = this.pendingToolArgs.get(event.toolCallId);
      this.pendingToolArgs.delete(event.toolCallId);
      if (this.state?.status !== 'running' || event.toolName === GOAL_TOOL_NAME) return;
      const resultKey = createHash('sha256')
        .update(JSON.stringify([event.toolName, args, event.result]))
        .digest('hex');
      if (!event.isError && !this.observedResults.has(resultKey)) {
        this.observedResults.add(resultKey);
        this.progress = true;
      }
    });

    pi.on('tool_call', (_event, ctx) => {
      if (this.state && this.state.status !== 'running' && this.engaged) {
        ctx.abort();
        return { block: true, reason: 'Goal execution is stopped. Wait for explicit user resume.' };
      }
    });

    pi.on('turn_end', (_event, ctx) => {
      if (this.state?.status !== 'running') return;
      this.state.turns += 1;
      if (this.state.turns >= MAX_TURNS) {
        this.pause('limit_reached');
        ctx.abort();
      } else {
        this.persist();
      }
    });

    pi.on('agent_end', (event, ctx) => {
      if (this.state?.status !== 'running' || !this.engaged) return;
      const last = [...event.messages].reverse().find((message) => message.role === 'assistant');
      if (ctx.signal?.aborted || (last?.role === 'assistant' && last.stopReason === 'aborted')) {
        this.pause('interrupted');
        return;
      }
      if (last?.role === 'assistant' && last.stopReason === 'error') return;
      if (ctx.hasPendingMessages()) return;
      this.unproductive = this.progress ? 0 : this.unproductive + 1;
      this.progress = false;
      if (this.state.continuations >= MAX_CONTINUATIONS) {
        this.pause('limit_reached');
        return;
      }
      if (this.unproductive >= MAX_UNPRODUCTIVE_CONTINUATIONS) {
        this.pause('no_progress');
        return;
      }
      this.state.continuations += 1;
      this.persist();
      pi.sendMessage(
        {
          customType: 'motusai.goal.continue',
          content: `Continue the active Goal. ${this.context()}${this.setupInstructions()}\nTake the next useful action, verify the remaining criteria, or use ${GOAL_TOOL_NAME} to report a real blocker. Rejected updates did not change this persisted state; correct them before claiming the Goal has stopped. Do not repeat a progress-only reply.`,
          display: false,
        },
        { deliverAs: 'followUp', triggerTurn: true },
      );
    });

    pi.on('agent_settled', () => {
      if (this.state?.status === 'running') {
        this.pause('model_error');
      }
      this.engaged = false;
    });

    pi.on('session_shutdown', (event) => {
      if (event.reason === 'reload') return;
      this.pause('interrupted');
      this.engaged = false;
    });
  };

  start(objective: string) {
    if (this.state && !['completed', 'cancelled'].includes(this.state.status)) {
      throw new Error('Resume or cancel the current Goal before starting another.');
    }
    if (!objective.trim() || objective.length > 20_000) {
      throw new Error('Goal objective must contain 1–20000 characters.');
    }
    this.state = {
      id: randomUUID(),
      objective: objective.trim(),
      boundaries: [],
      criteria: [],
      status: 'running',
      reason: null,
      detail: '',
      turns: 0,
      continuations: 0,
      updated_at: '',
    };
    this.engaged = true;
    this.progress = false;
    this.unproductive = 0;
    this.observedResults.clear();
    this.pendingToolArgs.clear();
    this.persist();
  }

  resume() {
    if (!this.state || !['paused', 'blocked'].includes(this.state.status)) {
      throw new Error('No paused Goal is available to resume.');
    }
    this.state.status = 'running';
    this.state.reason = null;
    this.state.detail = '';
    this.state.turns = 0;
    this.state.continuations = 0;
    this.engaged = true;
    this.progress = false;
    this.unproductive = 0;
    this.observedResults.clear();
    this.pendingToolArgs.clear();
    this.persist();
  }

  pause(reason: BuiltinAgentGoalState['reason'] = 'user_paused') {
    if (this.state?.status !== 'running') return;
    this.state.status = 'paused';
    this.state.reason = reason;
    this.persist();
  }

  cancel() {
    if (!this.state || ['completed', 'cancelled'].includes(this.state.status)) return;
    this.state.status = 'cancelled';
    this.state.reason = 'user_cancelled';
    this.persist();
  }

  private context() {
    return JSON.stringify(
      this.state && {
        objective: this.state.objective,
        boundaries: this.state.boundaries,
        acceptance_criteria: this.state.criteria.map((criterion, index) => ({ index, ...criterion })),
      },
    );
  }

  private setupInstructions() {
    if (this.state?.criteria.length) return '';
    return `\nFirst derive concise, verifiable acceptance_criteria and explicit boundaries from the user's objective and relevant conversation context. Save them once using ${GOAL_TOOL_NAME} before doing substantive work. Use status running and checks [] when no results have been verified yet. You may include checks for already observed results, or status blocked with a concrete detail if a dependency prevents work. Do not complete in this initial definition. Do not require a form or routine confirmation. Ask the user via ask_user only when a genuinely necessary detail or decision is missing; then incorporate the answer. Do not invent new requirements, permissions, publication or destructive actions. If clarification is unavailable, report blocked rather than guessing. Before criteria exist, a blocker can be recorded with checks [], status blocked and the exact reason in detail; do not refer to undefined check indexes.`;
  }

  private rejectUpdate(reason: string): never {
    const recovery = this.state?.criteria.length
      ? `Criteria and boundaries are frozen. Omit acceptance_criteria and boundaries; use only the zero-based indexes shown below. To report a blocker without recording checks, use checks: [], status: "blocked", detail: "<exact dependency or required decision>".`
      : `No acceptance criteria have been saved. Retry with acceptance_criteria (1–20 non-empty strings), optional boundaries, checks: [], status: "running", detail: "". To report a blocker before defining criteria, omit acceptance_criteria and boundaries and use checks: [], status: "blocked", detail: "<exact dependency or required decision>". Do not refer to check indexes before defining criteria.`;
    throw new Error(`${reason}\nNo Goal state was changed. ${recovery}\nPersisted Goal: ${this.context()}`);
  }

  private persist() {
    if (!this.state || !this.pi) throw new Error('Goal extension is not bound to Pi.');
    this.state.updated_at = new Date().toISOString();
    this.pi.appendEntry(GOAL_ENTRY_TYPE, this.current());
    this.changed(this.current()!);
  }

  readonly tool = defineTool({
    name: GOAL_TOOL_NAME,
    label: 'Update Goal Progress',
    description:
      'Define verifiable acceptance criteria and explicit boundaries once, without routine confirmation. The definition may include evidence-backed checks for already observed results, or a real blocker; otherwise use checks [] and status running. Complete only in a later call after all criteria have evidence. Once defined, omit acceptance_criteria and boundaries: they are frozen. A blocker always requires detail and may use checks [] even before criteria exist. Rejected calls do not change state. Never changes the objective or grants permissions.',
    parameters: Type.Object({
      acceptance_criteria: Type.Optional(
        Type.Array(Type.String({ minLength: 1, maxLength: 2000 }), {
          minItems: 1,
          maxItems: 20,
          description: 'Define once from the user objective. Omit after criteria have been saved; never redefine them.',
        }),
      ),
      boundaries: Type.Optional(
        Type.Array(Type.String({ minLength: 1, maxLength: 2000 }), {
          maxItems: 20,
          description: 'Explicit user restrictions, saved once with acceptance_criteria. Omit on later updates.',
        }),
      ),
      checks: Type.Array(
        Type.Object({
          index: Type.Integer({ minimum: 0 }),
          status: Type.Union([Type.Literal('passed'), Type.Literal('failed')]),
          evidence: Type.String({ minLength: 1, maxLength: 4000 }),
        }),
        {
          maxItems: 20,
          description:
            'Observed results only, using unique zero-based criterion indexes. Use [] if no checks are verified or a blocker is reported before defining criteria.',
        },
      ),
      status: Type.Union([Type.Literal('running'), Type.Literal('completed'), Type.Literal('blocked')]),
      detail: Type.String({ maxLength: 4000 }),
    }),
    executionMode: 'sequential',
    execute: async (_id, input, signal) => {
      if (signal?.aborted) throw new Error('Goal operation aborted.');
      if (!this.engaged || this.state?.status !== 'running') throw new Error('No active Goal.');
      let criteria = structuredClone(this.state.criteria);
      let boundaries = [...this.state.boundaries];
      if (input.acceptance_criteria !== undefined || input.boundaries !== undefined) {
        if (criteria.length) {
          this.rejectUpdate('Goal criteria and boundaries are already defined and cannot be changed.');
        }
        if (
          !input.acceptance_criteria?.length ||
          input.acceptance_criteria.length > 20 ||
          (input.boundaries?.length ?? 0) > 20 ||
          [...input.acceptance_criteria, ...(input.boundaries ?? [])].some((line) => !line.trim() || line.length > 2000)
        ) {
          this.rejectUpdate(
            'Define 1–20 non-empty acceptance criteria and up to 20 boundaries, each at most 2000 characters.',
          );
        }
        if (input.status === 'completed') {
          this.rejectUpdate(
            'Define the Goal before recording completion. Save the criteria first, then verify and complete in a later call.',
          );
        }
        criteria = input.acceptance_criteria.map((description) => ({
          description: description.trim(),
          status: 'pending',
          evidence: '',
        }));
        boundaries = (input.boundaries ?? []).map((line) => line.trim());
      }
      const indexes = new Set<number>();
      for (const check of input.checks) {
        if (!criteria[check.index] || indexes.has(check.index) || !check.evidence.trim()) {
          this.rejectUpdate(
            'Invalid or duplicate acceptance check. Each check needs an existing unique zero-based index and non-empty observed evidence.',
          );
        }
        indexes.add(check.index);
        criteria[check.index] = {
          ...criteria[check.index]!,
          status: check.status,
          evidence: check.evidence.trim(),
        };
      }
      if (
        input.status === 'completed' &&
        (!criteria.length || !criteria.every((criterion) => criterion.status === 'passed' && criterion.evidence))
      ) {
        this.rejectUpdate('Verify all acceptance criteria with concrete evidence before completing the Goal.');
      }
      if (input.status === 'blocked' && !input.detail.trim()) {
        this.rejectUpdate('Describe the blocking dependency or required user decision.');
      }
      this.progress ||= JSON.stringify(criteria) !== JSON.stringify(this.state.criteria);
      this.state.criteria = criteria;
      this.state.boundaries = boundaries;
      this.state.status = input.status;
      this.state.reason = input.status === 'blocked' ? 'blocked' : null;
      this.state.detail = input.detail.trim();
      this.persist();
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(this.current()) }],
        details: { goal: this.current() },
      };
    },
  });
}
