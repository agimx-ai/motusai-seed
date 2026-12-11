import { createHash, randomUUID } from 'node:crypto';
import {
  canonicalSeedCapabilityApprovalPayload,
  type SeedCapabilityRisk,
  type SeedLocalClientCapabilityApproval,
  type SeedLocalizedText,
} from '@motus-ai/seed-sdk';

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
  arguments: Record<string, unknown>;
  displayArguments?: Record<string, unknown>;
  authorizationId: string;
  signal?: AbortSignal;
};

type InternalApproval = PendingCapabilityApproval & {
  authorizationId: string;
  argumentsSha256: string;
  resolve(approval: SeedLocalClientCapabilityApproval): void;
  reject(error: Error): void;
  cleanup(): void;
};

export class CapabilityApprovalController {
  private pending: InternalApproval | null = null;

  constructor(private readonly changed: (approval: PendingCapabilityApproval | null) => void) {}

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
      arguments: args,
    };
  }

  respond(id: string, authorizationId: string, allowed: boolean): boolean {
    const pending = this.pending;
    if (!pending || pending.id !== id || pending.authorizationId !== authorizationId) return false;
    this.pending = null;
    pending.cleanup();
    this.changed(null);
    if (!allowed) {
      const error = Object.assign(new Error('The user denied this capability call.'), {
        code: 'plugin_capability_denied',
      });
      pending.reject(error);
      return true;
    }
    pending.resolve({
      kind: 'local_client_human_once',
      id: pending.id,
      auth_id: pending.authorizationId,
      provider_plugin_id: pending.provider_plugin_id || '',
      capability: pending.capability,
      capability_version: pending.capability_version,
      method: pending.method,
      arguments_sha256: pending.argumentsSha256,
      approved_at: new Date().toISOString(),
    });
    return true;
  }

  cancel(message = 'The capability approval was cancelled.') {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null;
    pending.cleanup();
    this.changed(null);
    const error = new Error(message);
    error.name = 'AbortError';
    pending.reject(error);
  }

  allow(input: CapabilityApprovalInput): SeedLocalClientCapabilityApproval {
    if (!input.authorizationId) throw new Error('The active local client authorization is missing.');
    return this.grant(randomUUID(), input, this.argumentsSha256(input));
  }

  async request(input: CapabilityApprovalInput): Promise<SeedLocalClientCapabilityApproval> {
    if (this.pending) throw new Error('Another capability approval is already pending.');
    if (!input.authorizationId) throw new Error('The active local client authorization is missing.');
    if (input.signal?.aborted) {
      throw input.signal.reason instanceof Error ? input.signal.reason : new Error('Operation aborted');
    }
    const argumentsSha256 = this.argumentsSha256(input);
    return await new Promise<SeedLocalClientCapabilityApproval>((resolve, reject) => {
      const abort = () => this.cancel();
      input.signal?.addEventListener('abort', abort, { once: true });
      this.pending = {
        id: randomUUID(),
        ...(input.providerPluginId ? { provider_plugin_id: input.providerPluginId } : {}),
        capability: input.capability,
        capability_version: input.capabilityVersion,
        capability_label: input.capabilityLabel,
        method: input.method,
        method_label: input.methodLabel,
        ...(input.displayName ? { display_name: input.displayName } : {}),
        risk: input.risk,
        arguments: input.displayArguments || input.arguments,
        authorizationId: input.authorizationId,
        argumentsSha256,
        resolve,
        reject,
        cleanup: () => input.signal?.removeEventListener('abort', abort),
      };
      this.changed(this.current());
    });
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
