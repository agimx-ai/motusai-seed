import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { BuiltinAgentModelCatalogState } from '../shared/agent-runtime.js';
import { BuiltinMemoryStore } from './memory-store.mjs';
import { hostedProfileId, normalizeBrainConfig } from './model-settings.mjs';
import { BuiltinAgentSessionEngine } from './session-engine.mjs';
import { BuiltinSkillRegistry } from './skill-registry.mjs';

function makeFakeModelRuntime(models: Record<string, { id: string; name: string }>) {
  return {
    getModel: vi.fn((provider: string, id: string) => {
      if (provider !== 'seed') return undefined;
      const hit = models[id];
      if (!hit) return undefined;
      return {
        provider: 'seed',
        id: hit.id,
        name: hit.name,
        api: 'openai-completions',
        input: ['text'],
        contextWindow: 128_000,
        maxTokens: 8_192,
      };
    }),
  } as unknown as ModelRuntime;
}

describe('BuiltinAgentSessionEngine model self-healing and error differentiation', () => {
  const dirs: string[] = [];

  afterEach(async () => {
    while (dirs.length) {
      const dir = dirs.pop()!;
      await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  });

  async function createEngine(options: {
    getConfig: () => ReturnType<typeof normalizeBrainConfig>;
    getModelRuntime: (opts?: { forceRefresh?: boolean }) => Promise<ModelRuntime>;
    getCatalogState?: () => BuiltinAgentModelCatalogState | undefined;
  }) {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-model-heal-'));
    dirs.push(dataPath);
    const memory = new BuiltinMemoryStore(join(dataPath, 'memory', 'state.json'));
    await memory.initialize('off');
    const skills = new BuiltinSkillRegistry(dataPath);
    await skills.initialize();
    const engine = new BuiltinAgentSessionEngine(
      dataPath,
      options.getConfig,
      options.getModelRuntime,
      memory,
      skills,
      () => undefined,
      async () => [],
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      options.getCatalogState,
    );
    await engine.initialize();
    return { engine, dataPath };
  }

  it('force-refreshes model runtime and succeeds when initial model list was empty', async () => {
    let config = normalizeBrainConfig({}, []);
    const fakeEmpty = makeFakeModelRuntime({});
    const fakeReady = makeFakeModelRuntime({
      'edge:deepseek': { id: 'edge:deepseek', name: 'DeepSeek' },
    });
    const getModelRuntime = vi.fn(async (opts?: { forceRefresh?: boolean }) => {
      if (opts?.forceRefresh) {
        config = normalizeBrainConfig({}, [{ model_id: 'edge:deepseek' }]);
        return fakeReady;
      }
      return fakeEmpty;
    });

    const { engine, dataPath } = await createEngine({
      getConfig: () => config,
      getModelRuntime,
      getCatalogState: () => ({ status: config.model_profiles.length > 0 ? 'ready' : 'error' }),
    });
    const opened = await engine.openSession({
      owner_id: 'builtin.workbench',
      profile: 'workbench-copilot',
      context_id: 'ctx-1',
      cwd: dataPath,
    });

    const contextKey = Reflect.get(engine, 'contextKey').bind(engine);
    const prepare = Reflect.get(engine, 'prepareSessionRun').bind(engine);
    const prepared = await prepare(
      Reflect.get(engine, 'contexts').get(contextKey('builtin.workbench', 'ctx-1')),
      {
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        session_id: opened.session_id,
        model: 'edge:stale-other-org',
      },
    );

    expect(getModelRuntime).toHaveBeenCalledWith({ forceRefresh: true });
    expect(prepared.model.id).toBe('edge:deepseek');
  });

  it('falls back to the current org default model when requested model belongs to another org', async () => {
    const config = normalizeBrainConfig({}, [{ model_id: 'edge:org-b-default' }]);
    const runtime = makeFakeModelRuntime({
      'edge:org-b-default': { id: 'edge:org-b-default', name: 'Org B Default' },
    });
    const getModelRuntime = vi.fn(async () => runtime);

    const { engine, dataPath } = await createEngine({
      getConfig: () => config,
      getModelRuntime,
      getCatalogState: () => ({ status: 'ready' }),
    });
    const opened = await engine.openSession({
      owner_id: 'builtin.workbench',
      profile: 'workbench-copilot',
      context_id: 'ctx-2',
      cwd: dataPath,
    });

    const contextKey = Reflect.get(engine, 'contextKey').bind(engine);
    const prepare = Reflect.get(engine, 'prepareSessionRun').bind(engine);
    const prepared = await prepare(
      Reflect.get(engine, 'contexts').get(contextKey('builtin.workbench', 'ctx-2')),
      {
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        session_id: opened.session_id,
        model: hostedProfileId('edge:org-a-old'),
      },
    );

    expect(getModelRuntime).toHaveBeenCalledWith({ forceRefresh: true });
    expect(prepared.model.id).toBe('edge:org-b-default');
  });

  it('throws specific error codes and messages for unauthenticated, error, loading, and empty states', async () => {
    let catalogState: BuiltinAgentModelCatalogState = { status: 'unauthenticated', error_code: 'not_connected' };
    const { engine, dataPath } = await createEngine({
      getConfig: () => normalizeBrainConfig({}, []),
      getModelRuntime: async () => makeFakeModelRuntime({}),
      getCatalogState: () => catalogState,
    });
    const opened = await engine.openSession({
      owner_id: 'builtin.workbench',
      profile: 'workbench-copilot',
      context_id: 'ctx-3',
      cwd: dataPath,
    });
    const contextKey = Reflect.get(engine, 'contextKey').bind(engine);
    const ctx = Reflect.get(engine, 'contexts').get(contextKey('builtin.workbench', 'ctx-3'));
    const prepare = Reflect.get(engine, 'prepareSessionRun').bind(engine);

    await expect(
      prepare(ctx, { owner_id: 'builtin.workbench', profile: 'workbench-copilot', session_id: opened.session_id }),
    ).rejects.toMatchObject({ code: 'edge_not_connected' });

    catalogState = { status: 'unauthenticated', error_code: 'unauthorized' };
    await expect(
      prepare(ctx, { owner_id: 'builtin.workbench', profile: 'workbench-copilot', session_id: opened.session_id }),
    ).rejects.toMatchObject({ code: 'edge_unauthorized' });

    catalogState = { status: 'error', error_code: 'network_error' };
    await expect(
      prepare(ctx, { owner_id: 'builtin.workbench', profile: 'workbench-copilot', session_id: opened.session_id }),
    ).rejects.toMatchObject({ code: 'edge_models_unavailable' });

    catalogState = { status: 'loading', error_code: 'provider_not_ready' };
    await expect(
      prepare(ctx, { owner_id: 'builtin.workbench', profile: 'workbench-copilot', session_id: opened.session_id }),
    ).rejects.toMatchObject({ code: 'models_loading' });

    catalogState = { status: 'empty' };
    await expect(
      prepare(ctx, { owner_id: 'builtin.workbench', profile: 'workbench-copilot', session_id: opened.session_id }),
    ).rejects.toMatchObject({ code: 'model_not_configured' });
  });
});
