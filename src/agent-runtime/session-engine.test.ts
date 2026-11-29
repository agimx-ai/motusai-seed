import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { describe, expect, it, vi } from 'vitest';
import { BuiltinMemoryStore } from './memory-store.mjs';
import { createBuiltinModelRuntime } from './model-runtime.mjs';
import { normalizeBrainConfig } from './model-settings.mjs';
import { BuiltinAgentSessionEngine } from './session-engine.mjs';
import { BuiltinSkillRegistry } from './skill-registry.mjs';

describe('builtin agent session-engine multimodal behavior', () => {
  it('rejects image attachments early when the selected model only supports text', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-engine-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'ds-text',
          profiles: [
            { id: 'ds-text', provider: 'deepseek', model: 'deepseek-v4-pro', api_key: 'sk-ds' },
          ],
        },
        [],
      );
      const memory = new BuiltinMemoryStore(join(dataPath, 'memory', 'state.json'));
      await memory.initialize('manual');
      const skills = new BuiltinSkillRegistry(dataPath);
      await skills.initialize();
      const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });

      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
      );
      await engine.initialize();

      const opened = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: 'workbench:text-only',
      });

      await expect(
        engine.submitMessage({
          owner_id: 'builtin.workbench',
          profile: 'workbench-build',
          context_id: opened.context_id,
          session_id: opened.session_id,
          text: '参考这张设计图制作页面',
          model: 'ds-text',
          attachments: [
            {
              kind: 'image',
              name: 'mock.png',
              mimeType: 'image/png',
              data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
              size: 68,
            },
          ],
        }),
      ).rejects.toMatchObject({ code: 'model_image_input_unsupported' });

      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });

  it('extracts persisted multimodal user image blocks on getSession', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-reload-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'oai-vision',
          profiles: [{ id: 'oai-vision', provider: 'openai', model: 'gpt-4o', api_key: 'sk-oai' }],
        },
        [],
      );
      const memory = new BuiltinMemoryStore(join(dataPath, 'memory', 'state.json'));
      await memory.initialize('manual');
      const skills = new BuiltinSkillRegistry(dataPath);
      await skills.initialize();
      const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });

      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
      );
      await engine.initialize();

      const opened = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: 'workbench:vision-demo',
      });

      const stateRaw = await readFile(join(dataPath, 'builtin-sessions-state.json'), 'utf8');
      const state = JSON.parse(stateRaw) as { contexts: Array<{ context_id: string; session_files: Record<string, string> }> };
      const sessionFile = state.contexts.find((c) => c.context_id === opened.context_id)?.session_files[opened.session_id];
      expect(sessionFile).toBeTruthy();

      const manager = SessionManager.open(sessionFile!, dirname(sessionFile!));
      manager.appendMessage({
        role: 'user',
        content: [
          { type: 'text', text: '按参考图重构顶部横幅' },
          { type: 'image', data: 'aGVsbG8=', mimeType: 'image/png' },
        ],
        timestamp: Date.now(),
      } as Parameters<SessionManager['appendMessage']>[0]);

      const snapshot = await engine.getSession({
        owner_id: 'builtin.workbench',
        context_id: opened.context_id,
        session_id: opened.session_id,
      });

      expect(snapshot.messages).toHaveLength(1);
      expect(snapshot.messages[0]?.text).toBe('按参考图重构顶部横幅');
      expect(snapshot.messages[0]?.images).toEqual([{ mime_type: 'image/png', data: 'aGVsbG8=' }]);

      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });

  it('suspends interactive ask_user requests, resolves on answerRunQuestion, and rejects cleanly on cancelRun', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-ask-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'oai-test',
          profiles: [{ id: 'oai-test', provider: 'openai', model: 'gpt-4o', api_key: 'sk-test' }],
        },
        [],
      );
      const memory = new BuiltinMemoryStore(join(dataPath, 'memory', 'state.json'));
      await memory.initialize('manual');
      const skills = new BuiltinSkillRegistry(dataPath);
      await skills.initialize();
      const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });

      const onRunChanged = vi.fn();
      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        onRunChanged,
      );
      await engine.initialize();

      const slot = {
        state: {
          run_id: 'run-ask-1',
          context_id: 'workbench-build:app-1',
          session_id: 'sess-1',
          owner_id: 'builtin.workbench',
          profile: 'workbench-build' as const,
          status: 'running' as const,
          started_at: new Date().toISOString(),
        },
        events: [] as Array<Record<string, unknown>>,
        waiters: new Set<() => void>(),
        abortController: new AbortController(),
      };
      (engine as unknown as { runs: Map<string, unknown> }).runs.set('run-ask-1', slot);

      const pendingPromise = (
        engine as unknown as {
          requestRunQuestion: (
            s: typeof slot,
            req: {
              title?: string;
              questions: Array<{ id: string; question: string; options: Array<{ label: string }> }>;
              toolCallId?: string;
            },
          ) => Promise<{ question_id: string; answers: Array<{ selected: string[] }> }>;
        }
      ).requestRunQuestion(slot, {
        title: '确认数据维度',
        toolCallId: 'tc-q-1',
        questions: [{ id: 'q1', question: '统计口径？', options: [{ label: '按日' }, { label: '按月' }] }],
      });

      const askedRun = engine.getRun('builtin.workbench', 'run-ask-1');
      expect(askedRun.pending_question?.title).toBe('确认数据维度');
      const questionId = askedRun.pending_question!.question_id;

      const ev1 = await engine.readRunEvents({ owner_id: 'builtin.workbench', run_id: 'run-ask-1', after: 0 });
      expect(ev1.events.map((e) => e.type)).toContain('question.asked');

      engine.answerRunQuestion({
        owner_id: 'builtin.workbench',
        run_id: 'run-ask-1',
        question_id: questionId,
        answers: [{ question_id: 'q1', question: '统计口径？', selected: ['按月'] }],
      });

      const resolved = await pendingPromise;
      expect(resolved.question_id).toBe(questionId);
      expect(resolved.answers[0]?.selected).toEqual(['按月']);
      expect(engine.getRun('builtin.workbench', 'run-ask-1').pending_question).toBeUndefined();

      const ev2 = await engine.readRunEvents({ owner_id: 'builtin.workbench', run_id: 'run-ask-1', after: ev1.next_cursor });
      expect(ev2.events.map((e) => e.type)).toContain('question.answered');

      const secondPromise = (
        engine as unknown as {
          requestRunQuestion: (
            s: typeof slot,
            req: { questions: Array<{ id: string; question: string; options: Array<{ label: string }> }> },
          ) => Promise<unknown>;
        }
      ).requestRunQuestion(slot, {
        questions: [{ id: 'q2', question: '是否覆盖？', options: [{ label: '是' }, { label: '否' }] }],
      });
      engine.cancelRun('builtin.workbench', 'run-ask-1');
      await expect(secondPromise).rejects.toThrow('Agent run cancelled.');
      expect(engine.getRun('builtin.workbench', 'run-ask-1').pending_question).toBeUndefined();

      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });
});
