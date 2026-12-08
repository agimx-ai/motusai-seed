import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAssistantMessageEventStream, getSystemMessageText } from '@earendil-works/pi-ai';
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import { describe, expect, it, vi } from 'vitest';
import {
  extractLatestGoalState,
  GoalExtension,
  normalizeGoalRequest,
  persistCancelledGoal,
} from './goal-extension.mjs';
import { createBuiltinModelRuntime } from './model-runtime.mjs';
import { normalizeBrainConfig } from './model-settings.mjs';
import type { BuiltinAgentGoalState } from '../shared/agent-runtime.js';

function mockAssistantResult(
  model: { api: string; provider: string; id: string },
  content: Array<{ type: 'text'; text: string } | { type: 'toolCall'; id: string; name: string; arguments: Record<string, unknown> }>,
  stopReason: 'stop' | 'toolUse',
) {
  return {
    role: 'assistant' as const,
    content,
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: {
      input: 4,
      output: 8,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 12,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    },
    stopReason,
    timestamp: Date.now(),
  };
}

describe('GoalExtension', () => {
  it('validates goal request combinations cleanly', () => {
    expect(normalizeGoalRequest(undefined, undefined)).toBeUndefined();
    expect(normalizeGoalRequest(true, undefined)).toEqual({ kind: 'start' });
    expect(normalizeGoalRequest(false, true)).toEqual({ kind: 'resume' });
    expect(() => normalizeGoalRequest(true, true)).toThrow('Cannot start and resume a Goal together.');
    expect(() => normalizeGoalRequest('yes', undefined)).toThrow('goal must be a boolean.');
    expect(() => normalizeGoalRequest(undefined, 'yes')).toThrow('resume_goal must be a boolean.');
  });

  it('tracks criteria, enforces frozen criteria rules, and persists terminal cancelled state', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-goal-ext-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'oai',
          profiles: [{ id: 'oai', provider: 'openai', model: 'gpt-4o', api_key: 'sk-oai' }],
        },
        [],
      );
      const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });
      const profile = config.model_profiles[0]!;
      const model = modelRuntime.getModel('openai', profile.model)!;
      const sessionManager = SessionManager.inMemory(dataPath);
      const settingsManager = SettingsManager.inMemory();

      const observedStates: BuiltinAgentGoalState[] = [];
      const goalExt = new GoalExtension((state) => observedStates.push(state));

      const resourceLoader = new DefaultResourceLoader({
        cwd: dataPath,
        agentDir: join(dataPath, 'pi-agent'),
        settingsManager,
        extensionFactories: [goalExt.factory],
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
      });
      await resourceLoader.reload();

      const { session } = await createAgentSession({
        cwd: dataPath,
        agentDir: join(dataPath, 'pi-agent'),
        modelRuntime,
        model,
        noTools: 'builtin',
        customTools: [goalExt.tool],
        resourceLoader,
        sessionManager,
        settingsManager,
      });
      await session.bindExtensions({});

      let turn = 0;
      const observedSystemTexts: string[] = [];
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((activeModel, context) => {
        turn += 1;
        const systemText = context.messages
          .filter((m) => m.role === 'system')
          .map((m) => getSystemMessageText(m as Parameters<typeof getSystemMessageText>[0]))
          .join('\n');
        observedSystemTexts.push(systemText);
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          if (turn === 1) {
            const msg = mockAssistantResult(
              activeModel,
              [
                {
                  type: 'toolCall',
                  id: 'tc-goal-def',
                  name: 'update_goal_progress',
                  arguments: {
                    acceptance_criteria: ['检查索引文件'],
                    boundaries: ['不删除已有文件'],
                    checks: [],
                    status: 'running',
                    detail: '',
                  },
                },
              ],
              'toolUse',
            );
            stream.push({ type: 'start', partial: msg as never });
            stream.push({ type: 'done', reason: 'toolUse', message: msg as never });
          } else if (turn === 2) {
            // Attempt invalid redefine -> tool error must preserve state
            const msg = mockAssistantResult(
              activeModel,
              [
                {
                  type: 'toolCall',
                  id: 'tc-goal-redef',
                  name: 'update_goal_progress',
                  arguments: {
                    acceptance_criteria: ['篡改标准'],
                    checks: [],
                    status: 'running',
                    detail: '',
                  },
                },
              ],
              'toolUse',
            );
            stream.push({ type: 'start', partial: msg as never });
            stream.push({ type: 'done', reason: 'toolUse', message: msg as never });
          } else if (turn === 3) {
            const msg = mockAssistantResult(
              activeModel,
              [
                {
                  type: 'toolCall',
                  id: 'tc-goal-done',
                  name: 'update_goal_progress',
                  arguments: {
                    checks: [{ index: 0, status: 'passed', evidence: '已核对索引文件内容。' }],
                    status: 'completed',
                    detail: '完成',
                  },
                },
              ],
              'toolUse',
            );
            stream.push({ type: 'start', partial: msg as never });
            stream.push({ type: 'done', reason: 'toolUse', message: msg as never });
          } else {
            const msg = mockAssistantResult(
              activeModel,
              [{ type: 'text', text: '全部验收标准已核验完成。' }],
              'stop',
            );
            stream.push({ type: 'start', partial: msg as never });
            stream.push({ type: 'done', reason: 'stop', message: msg as never });
          }
          stream.end();
        });
        return stream;
      });

      goalExt.start('整理高露洁项目索引');
      await session.prompt('整理高露洁项目索引');

      expect(observedSystemTexts[0]).toContain('GOAL MODE');
      const latest = extractLatestGoalState(sessionManager);
      expect(latest?.status).toBe('completed');
      expect(latest?.criteria).toEqual([
        { description: '检查索引文件', status: 'passed', evidence: '已核对索引文件内容。' },
      ]);
      expect(latest?.boundaries).toEqual(['不删除已有文件']);
      expect(observedStates.some((s) => s.status === 'completed')).toBe(true);

      // Completed goal cannot be overwritten by persistCancelledGoal
      expect(persistCancelledGoal(sessionManager)?.status).toBe('completed');

      // Test pause -> cancel transition via standalone SessionManager
      const mgr2 = SessionManager.inMemory(dataPath);
      const goalExt2 = new GoalExtension(() => undefined);
      const loader2 = new DefaultResourceLoader({
        cwd: dataPath,
        agentDir: join(dataPath, 'pi-agent'),
        settingsManager,
        extensionFactories: [goalExt2.factory],
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
      });
      await loader2.reload();
      const { session: session2 } = await createAgentSession({
        cwd: dataPath,
        agentDir: join(dataPath, 'pi-agent'),
        modelRuntime,
        model,
        noTools: 'builtin',
        customTools: [goalExt2.tool],
        resourceLoader: loader2,
        sessionManager: mgr2,
        settingsManager,
      });
      await session2.bindExtensions({});
      goalExt2.start('长任务');
      goalExt2.pause('user_paused');
      expect(goalExt2.current()?.status).toBe('paused');
      expect(persistCancelledGoal(mgr2)?.status).toBe('cancelled');
      expect(extractLatestGoalState(mgr2)?.reason).toBe('user_cancelled');

      streamSpy.mockRestore();
      session.dispose();
      session2.dispose();
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });
});
