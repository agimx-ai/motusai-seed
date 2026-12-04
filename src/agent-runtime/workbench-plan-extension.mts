import type { ExtensionFactory } from '@earendil-works/pi-coding-agent';
import type { WorkbenchBuildMode } from '../shared/agent-runtime.js';

export const WORKBENCH_WRITE_TOOL_NAMES = new Set<string>([
  'workbench_create_app',
  'workbench_install_packages',
  'workbench_write_staging',
  'workbench_verify',
  'workbench_publish',
  'workbench_git_revert',
  'workbench_mutate_local_table',
  'workbench_write_kv',
  'workbench_invoke_action',
  'workbench_update_steps',
]);

export const WORKBENCH_PLAN_CONTEXT_CUSTOM_TYPE = 'workbench-plan-context';
export const WORKBENCH_PLAN_STATE_ENTRY_TYPE = 'workbench-plan-mode';

export function getWorkbenchPlanToolNames(allToolNames: readonly string[]): string[] {
  return [...new Set(allToolNames.filter((name) => !WORKBENCH_WRITE_TOOL_NAMES.has(name)))];
}

export function getWorkbenchExecutionToolNames(allToolNames: readonly string[]): string[] {
  return [...new Set(allToolNames.filter((name) => name !== 'present_plan'))];
}

function buildPlanInstructionText(): string {
  return [
    '[PLAN MODE ACTIVE - Read-only phase]',
    'Write, staging, verification, publish, and mutation tools are temporarily disabled.',
    'Follow this workflow strictly before making any changes:',
    '1. Inspect the active micro-app, authorized enterprise datasets/relations, and attached files using read-only tools.',
    '2. If the user request is ambiguous or open-ended (unclear target users, data sources/relations, key columns/metrics, or core workflow), call `ask_user` (1-2 concise rounds of 1-3 multiple-choice questions, 2-3 options per question, max 3 for both single- and multi-select, never add a manual "Other" option, recommended option first) to clarify requirements before planning.',
    '3. Once requirements are clear, synthesize a concise, business-friendly plan and call `present_plan` (cover page sections, bound data sources/relations, core interactions, and 3-6 milestone steps) and wait for explicit user approval.',
    '4. Do NOT write or modify code until `present_plan` returns `"status": "approved"`. Full write tools unlock automatically upon approval.',
  ].join('\n');
}

/**
 * Pi Extension implementing Plan mode for the Workbench Builder:
 * - Restricts active tools to read-only exploration + `ask_user` + `present_plan` during planning.
 * - Blocks accidental write tool invocations with `tool_call`.
 * - Unlocks full build tools via `pi.setActiveTools` when `present_plan` returns `"approved"`,
 *   persisting phase state onto the Pi session branch and pruning planning context once executing.
 */
export function createWorkbenchPlanExtension(options: {
  mode: WorkbenchBuildMode;
  allToolNames: readonly string[];
}): ExtensionFactory {
  if (options.mode === 'direct') {
    return () => {};
  }

  const activeMode = options.mode;
  const planToolNames = getWorkbenchPlanToolNames(options.allToolNames);
  const executionToolNames = getWorkbenchExecutionToolNames(options.allToolNames);

  return (pi) => {
    let phase: 'planning' | 'executing' = 'planning';

    pi.on('session_start', () => {
      if (phase === 'planning') {
        pi.setActiveTools(planToolNames);
      }
    });

    pi.on('before_agent_start', (event) => {
      if (phase !== 'planning') return;
      pi.setActiveTools(planToolNames);
      if (event.messageType === 'custom') return;
      return {
        message: {
          customType: WORKBENCH_PLAN_CONTEXT_CUSTOM_TYPE,
          content: buildPlanInstructionText(),
          display: false,
        },
      };
    });

    pi.on('tool_call', (event) => {
      if (phase === 'planning' && WORKBENCH_WRITE_TOOL_NAMES.has(event.toolName)) {
        return {
          block: true,
          reason: 'Plan mode active: call present_plan and wait for user approval before modifying files.',
        };
      }
    });

    pi.on('tool_result', (event) => {
      if (phase !== 'planning' || event.toolName !== 'present_plan' || event.isError) return;
      const details =
        event.details && typeof event.details === 'object'
          ? (event.details as { status?: unknown })
          : undefined;
      if (details?.status === 'approved') {
        phase = 'executing';
        pi.setActiveTools(executionToolNames);
        pi.appendEntry(WORKBENCH_PLAN_STATE_ENTRY_TYPE, {
          phase: 'executing',
          mode: activeMode,
          approvedAt: new Date().toISOString(),
        });
      }
    });

    pi.on('context', (event) => {
      if (phase !== 'executing') return;
      let changed = false;
      const filtered = event.messages.filter((rawMsg) => {
        if (
          rawMsg &&
          typeof rawMsg === 'object' &&
          'customType' in rawMsg &&
          (rawMsg as { customType?: unknown }).customType === WORKBENCH_PLAN_CONTEXT_CUSTOM_TYPE
        ) {
          changed = true;
          return false;
        }
        return true;
      });
      return changed ? { messages: filtered } : undefined;
    });
  };
}
