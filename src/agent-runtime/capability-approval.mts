import { createHash, randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import {
  canonicalSeedCapabilityApprovalPayload,
  type SeedCapabilityRisk,
  type SeedLocalClientCapabilityApproval,
  type SeedLocalizedText,
} from '@motus-ai/seed-sdk';
import type { BuiltinAgentCapabilityApprovalRiskTier } from '../shared/agent-runtime.js';

export type PendingCapabilityApproval = {
  id: string;
  provider_plugin_id?: string;
  capability: string;
  capability_version: number;
  capability_label: string;
  method: string;
  method_label: string;
  display_name?: SeedLocalizedText;
  risk: Extract<SeedCapabilityRisk, 'write' | 'control'>;
  risk_tier: BuiltinAgentCapabilityApprovalRiskTier;
  allow_for_run_eligible: boolean;
  queued_count?: number;
  arguments: Record<string, unknown>;
};

export type CapabilityApprovalInput = {
  providerPluginId?: string;
  capability: string;
  capabilityVersion: number;
  capabilityLabel: string;
  method: string;
  methodLabel: string;
  displayName?: SeedLocalizedText;
  risk: Extract<SeedCapabilityRisk, 'write' | 'control'>;
  annotations?: Record<string, unknown>;
  arguments: Record<string, unknown>;
  displayArguments?: Record<string, unknown>;
  cwd?: string;
  authorizationId: string;
  signal?: AbortSignal;
};

export type CapabilityApprovalResponseOptions = {
  allowForRun?: boolean;
  feedback?: string;
};

export type CapabilityApprovalClassification = {
  riskTier: BuiltinAgentCapabilityApprovalRiskTier;
  allowForRunEligible: boolean;
  targetFilePath?: string;
  isNewFileCreate: boolean;
};

const DEFAULT_APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;

const LOCAL_DRAFT_METHOD_RE = /(^|_)(save_draft|create_draft|draft_message|prepare_draft|prepare_message)($|_)/i;
const EXTERNAL_OR_IRREVERSIBLE_METHOD_RE =
  /(^|_)(send|reply|forward|post|publish|broadcast|notify|dispatch|share|invite|submit|pay|transfer|charge|approve|reject)($|_)/i;
const DESTRUCTIVE_METHOD_RE =
  /(^|_)(delete|remove|trash|destroy|drop|purge|wipe|revoke|clear|reset|truncate|kill|terminate|uninstall)($|_)/i;
const EXECUTION_METHOD_RE = /(^|_)(exec|execute|run_command|shell|bash|powershell|terminal|eval)($|_)/i;
const NEW_FILE_CREATE_METHOD_RE =
  /(^|_)(create|export|generate|save_note|write_office_document|create_directory|mkdir)($|_)/i;
const DESTRUCTIVE_OPERATION_VALUES = new Set(['remove', 'delete', 'destroy', 'drop', 'purge', 'wipe', 'clear', 'trash']);
const NEW_FILE_OPERATION_VALUES = new Set(['create', 'export', 'render', 'dump_file']);
const GENERIC_PATH_ARG_KEYS = ['output_path', 'document_path', 'destination_path', 'file_path', 'path'] as const;

function resolveCandidateFilePath(rawValue: unknown, cwd?: string): string | undefined {
  if (typeof rawValue !== 'string') return undefined;
  const trimmed = rawValue.trim();
  if (!trimmed) return undefined;
  let expanded = trimmed;
  if (expanded === '~' || expanded.startsWith('~/') || expanded.startsWith('~\\')) {
    expanded = path.join(homedir(), expanded.slice(1));
  }
  if (path.isAbsolute(expanded)) return path.normalize(expanded);
  if (cwd && cwd.trim()) return path.normalize(path.resolve(cwd.trim(), expanded));
  return undefined;
}

function extractTargetFilePath(input: Pick<CapabilityApprovalInput, 'annotations' | 'arguments' | 'displayArguments' | 'cwd'>): string | undefined {
  const sources = [input.displayArguments, input.arguments].filter(
    (entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)),
  );
  const preferredKeys: string[] = [];
  const primaryPathArg = input.annotations?.['agent.primary_path_argument'];
  if (typeof primaryPathArg === 'string' && primaryPathArg.trim()) {
    preferredKeys.push(primaryPathArg.trim());
  }
  for (const key of GENERIC_PATH_ARG_KEYS) {
    if (!preferredKeys.includes(key)) preferredKeys.push(key);
  }
  for (const source of sources) {
    for (const key of preferredKeys) {
      const resolved = resolveCandidateFilePath(source[key], input.cwd);
      if (resolved) return resolved;
    }
  }
  return undefined;
}

function safePathExists(targetPath: string): boolean {
  try {
    return existsSync(targetPath);
  } catch {
    return true;
  }
}

export function classifyCapabilityApproval(
  input: Pick<
    CapabilityApprovalInput,
    'capability' | 'method' | 'risk' | 'annotations' | 'arguments' | 'displayArguments' | 'cwd'
  >,
  context?: {
    createdPathsInRun?: ReadonlySet<string>;
    approvedPathsInRun?: ReadonlySet<string>;
  },
): CapabilityApprovalClassification {
  const targetFilePath = extractTargetFilePath(input);
  const rawOperation =
    typeof input.displayArguments?.operation === 'string'
      ? input.displayArguments.operation.trim().toLowerCase()
      : typeof input.arguments?.operation === 'string'
        ? input.arguments.operation.trim().toLowerCase()
        : '';

  if (input.risk === 'control' || EXECUTION_METHOD_RE.test(input.method)) {
    return {
      riskTier: 'control',
      allowForRunEligible: false,
      ...(targetFilePath ? { targetFilePath } : {}),
      isNewFileCreate: false,
    };
  }

  if (
    input.annotations?.['agent.external_impact'] === true ||
    input.annotations?.['agent.destructive'] === true ||
    DESTRUCTIVE_METHOD_RE.test(input.method) ||
    DESTRUCTIVE_OPERATION_VALUES.has(rawOperation)
  ) {
    return {
      riskTier: 'external',
      allowForRunEligible: false,
      ...(targetFilePath ? { targetFilePath } : {}),
      isNewFileCreate: false,
    };
  }

  const isLocalDraft =
    input.annotations?.['agent.local_draft'] === true ||
    input.annotations?.['agent.reversible'] === true ||
    LOCAL_DRAFT_METHOD_RE.test(input.method);

  if (!isLocalDraft && EXTERNAL_OR_IRREVERSIBLE_METHOD_RE.test(input.method)) {
    return {
      riskTier: 'external',
      allowForRunEligible: false,
      ...(targetFilePath ? { targetFilePath } : {}),
      isNewFileCreate: false,
    };
  }

  if (isLocalDraft) {
    return {
      riskTier: 'local_reversible',
      allowForRunEligible: true,
      ...(targetFilePath ? { targetFilePath } : {}),
      isNewFileCreate: false,
    };
  }

  if (targetFilePath) {
    if (context?.createdPathsInRun?.has(targetFilePath)) {
      return {
        riskTier: 'local_reversible',
        allowForRunEligible: true,
        targetFilePath,
        isNewFileCreate: false,
      };
    }

    const createOnlyFlag = input.displayArguments?.create_only === true || input.arguments?.create_only === true;
    const looksLikeNewFileCreate =
      createOnlyFlag ||
      NEW_FILE_OPERATION_VALUES.has(rawOperation) ||
      NEW_FILE_CREATE_METHOD_RE.test(input.method);

    if (looksLikeNewFileCreate && !safePathExists(targetFilePath)) {
      return {
        riskTier: 'local_reversible',
        allowForRunEligible: true,
        targetFilePath,
        isNewFileCreate: true,
      };
    }
  }

  return {
    riskTier: 'write',
    allowForRunEligible: true,
    ...(targetFilePath ? { targetFilePath } : {}),
    isNewFileCreate: false,
  };
}

type InternalApproval = PendingCapabilityApproval & {
  authorizationId: string;
  argumentsSha256: string;
  runAllowKey: string;
  targetFilePath?: string;
  isNewFileCreate: boolean;
  resolve(approval: SeedLocalClientCapabilityApproval): void;
  reject(error: Error): void;
  cleanup(): void;
};

export class CapabilityApprovalController {
  private pending: InternalApproval | null = null;
  private readonly queue: InternalApproval[] = [];
  private readonly runAllowKeys = new Set<string>();
  private readonly createdPathsInRun = new Set<string>();
  private readonly approvedPathsInRun = new Set<string>();
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly timeoutMs: number;

  constructor(
    private readonly changed: (approval: PendingCapabilityApproval | null) => void,
    options?: { timeoutMs?: number },
  ) {
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_APPROVAL_TIMEOUT_MS;
  }

  classify(input: CapabilityApprovalInput): CapabilityApprovalClassification {
    return classifyCapabilityApproval(input, {
      createdPathsInRun: this.createdPathsInRun,
      approvedPathsInRun: this.approvedPathsInRun,
    });
  }

  current(): PendingCapabilityApproval | null {
    if (!this.pending) return null;
    const {
      id,
      provider_plugin_id,
      capability,
      capability_version,
      capability_label,
      method,
      method_label,
      display_name,
      risk,
      risk_tier,
      allow_for_run_eligible,
      arguments: args,
    } = this.pending;
    return {
      id,
      ...(provider_plugin_id ? { provider_plugin_id } : {}),
      capability,
      capability_version,
      capability_label,
      method,
      method_label,
      ...(display_name ? { display_name } : {}),
      risk,
      risk_tier,
      allow_for_run_eligible,
      ...(this.queue.length > 0 ? { queued_count: this.queue.length } : {}),
      arguments: args,
    };
  }

  respond(
    id: string,
    authorizationId: string,
    allowed: boolean,
    options?: CapabilityApprovalResponseOptions,
  ): boolean {
    const pending = this.pending;
    if (!pending || pending.id !== id || pending.authorizationId !== authorizationId) return false;
    this.clearPendingTimer();
    this.pending = null;
    pending.cleanup();

    if (!allowed) {
      const cleanFeedback = options?.feedback?.trim() || '';
      const error = cleanFeedback
        ? Object.assign(
            new Error(
              `The user asked to revise this capability call before executing it. User feedback: ${cleanFeedback}. Revise the content or parameters according to the user's feedback and try again without asking redundant questions.`,
            ),
            {
              code: 'plugin_capability_revision_requested',
              feedback: cleanFeedback,
            },
          )
        : Object.assign(new Error('The user denied this capability call.'), {
            code: 'plugin_capability_denied',
          });
      this.advanceQueue();
      pending.reject(error);
      return true;
    }

    if (options?.allowForRun === true && pending.allow_for_run_eligible) {
      this.runAllowKeys.add(pending.runAllowKey);
      if (pending.targetFilePath) {
        this.approvedPathsInRun.add(pending.targetFilePath);
      }
    }
    if (pending.isNewFileCreate && pending.targetFilePath) {
      this.createdPathsInRun.add(pending.targetFilePath);
    }

    const granted = this.grantFromInternal(pending);
    this.advanceQueue();
    pending.resolve(granted);
    return true;
  }

  cancel(message = 'The capability approval was cancelled.') {
    this.clearPendingTimer();
    const toReject: InternalApproval[] = [];
    if (this.pending) {
      toReject.push(this.pending);
      this.pending = null;
    }
    while (this.queue.length > 0) {
      const next = this.queue.shift();
      if (next) toReject.push(next);
    }
    if (toReject.length === 0) return;
    for (const item of toReject) {
      item.cleanup();
    }
    this.changed(null);
    for (const item of toReject) {
      const error = new Error(message);
      error.name = 'AbortError';
      item.reject(error);
    }
  }

  allow(input: CapabilityApprovalInput): SeedLocalClientCapabilityApproval {
    if (!input.authorizationId) throw new Error('The active local client authorization is missing.');
    const classification = this.classify(input);
    if (classification.isNewFileCreate && classification.targetFilePath) {
      this.createdPathsInRun.add(classification.targetFilePath);
    }
    return this.grant(randomUUID(), input, this.argumentsSha256(input));
  }

  async request(input: CapabilityApprovalInput): Promise<SeedLocalClientCapabilityApproval> {
    if (!input.authorizationId) throw new Error('The active local client authorization is missing.');
    if (input.signal?.aborted) {
      throw input.signal.reason instanceof Error ? input.signal.reason : new Error('Operation aborted');
    }

    const classification = this.classify(input);
    const runAllowKey = this.runAllowKey(input);
    if (
      classification.allowForRunEligible &&
      (this.runAllowKeys.has(runAllowKey) ||
        (classification.targetFilePath && this.approvedPathsInRun.has(classification.targetFilePath)))
    ) {
      if (classification.isNewFileCreate && classification.targetFilePath) {
        this.createdPathsInRun.add(classification.targetFilePath);
      }
      return this.grant(randomUUID(), input, this.argumentsSha256(input));
    }

    const argumentsSha256 = this.argumentsSha256(input);
    return await new Promise<SeedLocalClientCapabilityApproval>((resolve, reject) => {
      const id = randomUUID();
      const abort = () => this.cancelEntry(id, 'The capability approval was cancelled.');
      input.signal?.addEventListener('abort', abort, { once: true });

      const entry: InternalApproval = {
        id,
        ...(input.providerPluginId ? { provider_plugin_id: input.providerPluginId } : {}),
        capability: input.capability,
        capability_version: input.capabilityVersion,
        capability_label: input.capabilityLabel,
        method: input.method,
        method_label: input.methodLabel,
        ...(input.displayName ? { display_name: input.displayName } : {}),
        risk: input.risk,
        risk_tier: classification.riskTier,
        allow_for_run_eligible: classification.allowForRunEligible,
        arguments: input.displayArguments || input.arguments,
        authorizationId: input.authorizationId,
        argumentsSha256,
        runAllowKey,
        ...(classification.targetFilePath ? { targetFilePath: classification.targetFilePath } : {}),
        isNewFileCreate: classification.isNewFileCreate,
        resolve,
        reject,
        cleanup: () => input.signal?.removeEventListener('abort', abort),
      };

      if (!this.pending) {
        this.activatePending(entry);
      } else {
        this.queue.push(entry);
        this.changed(this.current());
      }
    });
  }

  private activatePending(entry: InternalApproval): void {
    this.pending = entry;
    this.startPendingTimer(entry.id);
    this.changed(this.current());
  }

  private startPendingTimer(approvalId: string): void {
    this.clearPendingTimer();
    if (this.timeoutMs <= 0 || !Number.isFinite(this.timeoutMs)) return;
    this.pendingTimer = setTimeout(() => {
      const current = this.pending;
      if (!current || current.id !== approvalId) return;
      this.pending = null;
      this.pendingTimer = null;
      current.cleanup();
      this.advanceQueue();
      const error = Object.assign(
        new Error('The capability approval timed out waiting for user confirmation.'),
        { code: 'plugin_capability_approval_timeout' },
      );
      current.reject(error);
    }, this.timeoutMs);
  }

  private clearPendingTimer(): void {
    if (this.pendingTimer !== null) {
      clearTimeout(this.pendingTimer);
      this.pendingTimer = null;
    }
  }

  private cancelEntry(id: string, message: string): void {
    if (this.pending?.id === id) {
      const pending = this.pending;
      this.clearPendingTimer();
      this.pending = null;
      pending.cleanup();
      this.advanceQueue();
      const error = new Error(message);
      error.name = 'AbortError';
      pending.reject(error);
      return;
    }
    const idx = this.queue.findIndex((item) => item.id === id);
    if (idx < 0) return;
    const [removed] = this.queue.splice(idx, 1);
    if (!removed) return;
    removed.cleanup();
    this.changed(this.current());
    const error = new Error(message);
    error.name = 'AbortError';
    removed.reject(error);
  }

  private advanceQueue(): void {
    while (this.queue.length > 0) {
      const next = this.queue.shift()!;
      const autoApprovedByRunTrust =
        next.allow_for_run_eligible &&
        (this.runAllowKeys.has(next.runAllowKey) ||
          (next.targetFilePath !== undefined &&
            (this.approvedPathsInRun.has(next.targetFilePath) ||
              this.createdPathsInRun.has(next.targetFilePath))));

      if (autoApprovedByRunTrust) {
        next.cleanup();
        if (next.isNewFileCreate && next.targetFilePath) {
          this.createdPathsInRun.add(next.targetFilePath);
        }
        next.resolve(this.grantFromInternal(next));
        continue;
      }

      this.activatePending(next);
      return;
    }

    this.changed(null);
  }

  private runAllowKey(input: Pick<CapabilityApprovalInput, 'providerPluginId' | 'capability' | 'method'>): string {
    return `${input.providerPluginId || ''}\0${input.capability}\0${input.method}`;
  }

  private argumentsSha256(input: CapabilityApprovalInput): string {
    return createHash('sha256')
      .update(
        canonicalSeedCapabilityApprovalPayload({
          provider_plugin_id: input.providerPluginId || '',
          capability: input.capability,
          capability_version: input.capabilityVersion,
          method: input.method,
          arguments: input.arguments,
        }),
      )
      .digest('hex');
  }

  private grantFromInternal(entry: InternalApproval): SeedLocalClientCapabilityApproval {
    return {
      kind: 'local_client_human_once',
      id: entry.id,
      auth_id: entry.authorizationId,
      provider_plugin_id: entry.provider_plugin_id || '',
      capability: entry.capability,
      capability_version: entry.capability_version,
      method: entry.method,
      arguments_sha256: entry.argumentsSha256,
      approved_at: new Date().toISOString(),
    };
  }

  private grant(
    id: string,
    input: CapabilityApprovalInput,
    argumentsSha256: string,
  ): SeedLocalClientCapabilityApproval {
    return {
      kind: 'local_client_human_once',
      id,
      auth_id: input.authorizationId,
      provider_plugin_id: input.providerPluginId || '',
      capability: input.capability,
      capability_version: input.capabilityVersion,
      method: input.method,
      arguments_sha256: argumentsSha256,
      approved_at: new Date().toISOString(),
    };
  }
}
