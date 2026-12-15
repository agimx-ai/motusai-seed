import { describe, expect, it, vi } from 'vitest';
import { createAgentClient, normalizeSeedAgentModel, normalizeSeedAgentModels } from './agent.js';

describe('seed-sdk agent client', () => {
  it('forwards operations through seed.agent host service', async () => {
    const invokeHost = vi.fn(async (service: string, args: Record<string, unknown>) => {
      if (args.operation === 'models.list') return { models: [{ id: 'm1', name: 'M1', provider: 'seed', is_default: true, thinking_levels: ['off'] }] };
      if (args.operation === 'sessions.open') return { context_id: args.context_id, session_id: 's1' };
      return { service, args };
    });
    const controller = new AbortController();
    const client = createAgentClient(invokeHost, controller.signal);

    const models = await client.models.list();
    expect(models.models).toHaveLength(1);
    expect(invokeHost).toHaveBeenCalledWith('seed.agent', { operation: 'models.list' });

    const opened = await client.sessions.open({ context_id: 'ctx-1', reset: true });
    expect(opened).toEqual({ context_id: 'ctx-1', session_id: 's1' });
    expect(invokeHost).toHaveBeenCalledWith('seed.agent', { operation: 'sessions.open', context_id: 'ctx-1', reset: true });

    await client.sessions.readResource({ context_id: 'ctx-1', path: 'out.txt' });
    expect(invokeHost).toHaveBeenCalledWith('seed.agent', {
      operation: 'sessions.read_resource',
      context_id: 'ctx-1',
      path: 'out.txt',
    });

    await client.runs.wait({ run_id: 'run-1', timeout_ms: 5000 });
    expect(invokeHost).toHaveBeenCalledWith('seed.agent', {
      operation: 'runs.wait',
      run_id: 'run-1',
      timeout_ms: 5000,
    });
  });

  it('aborts immediately when owner signal is aborted', async () => {
    const invokeHost = vi.fn();
    const controller = new AbortController();
    controller.abort(new Error('stopped'));
    const client = createAgentClient(invokeHost, controller.signal);
    await expect(client.skills.list()).rejects.toThrow('stopped');
    expect(invokeHost).not.toHaveBeenCalled();
  });

  it('rejects an in-flight wait immediately when caller signal aborts', async () => {
    const invokeHost = vi.fn(() => new Promise(() => {}));
    const owner = new AbortController();
    const caller = new AbortController();
    const client = createAgentClient(invokeHost, owner.signal);
    const pending = client.runs.wait({ run_id: 'run-1' }, caller.signal);
    caller.abort(new Error('caller cancelled'));
    await expect(pending).rejects.toThrow('caller cancelled');
  });

  it('normalizes agent models with rich metadata, filters invalid items, and rejects unsafe icons', () => {
    expect(
      normalizeSeedAgentModel({
        id: ' m1 ',
        name: ' Minimal ',
        thinking_levels: ['low', 'invalid', 'low', 'high'],
      }),
    ).toEqual({
      id: 'm1',
      name: 'Minimal',
      provider: '',
      is_default: false,
      thinking_levels: ['low', 'high'],
    });

    const models = normalizeSeedAgentModels([
      null,
      { id: '', name: 'Missing ID' },
      { id: 'no-name' },
      {
        id: 'seed/org:1:ds',
        name: 'DeepSeek Flash',
        provider: 'seed',
        model: 'deepseek-flash',
        is_default: true,
        thinking_levels: ['off', 'medium', 'high'],
        default_thinking_level: 'medium',
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
        supported_parameters: ['tools', 'reasoning'],
        context_window: 128_000,
        max_output_tokens: 16_384,
        reasoning_mandatory: false,
        icon_data_url: 'data:image/svg+xml;base64,PHN2Zy8+',
        icon_dark_data_url: 'https://evil.example/icon.png',
        badge: ' 折扣 ',
        display_original_multiplier_basis_points: 10_000,
        display_discounted_multiplier_basis_points: 2_500,
        source: 'organization',
        organization_id: 'org-1',
        organization_name: ' AGIMX ',
        billing_type: 'org_byok',
      },
    ]);

    expect(models).toEqual([
      {
        id: 'seed/org:1:ds',
        name: 'DeepSeek Flash',
        provider: 'seed',
        model: 'deepseek-flash',
        is_default: true,
        thinking_levels: ['off', 'medium', 'high'],
        default_thinking_level: 'medium',
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
        supported_parameters: ['tools', 'reasoning'],
        context_window: 128_000,
        max_output_tokens: 16_384,
        reasoning_mandatory: false,
        icon_data_url: 'data:image/svg+xml;base64,PHN2Zy8+',
        badge: '折扣',
        display_original_multiplier_basis_points: 10_000,
        display_discounted_multiplier_basis_points: 2_500,
        source: 'organization',
        organization_id: 'org-1',
        organization_name: 'AGIMX',
        billing_type: 'org_byok',
      },
    ]);
  });
});
