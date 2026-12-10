import { access, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createAssistantMessageEventStream, getSystemMessageText } from '@earendil-works/pi-ai';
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

      await engine.answerRunQuestion({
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
      await engine.cancelRun('builtin.workbench', 'run-ask-1');
      await expect(secondPromise).rejects.toThrow('Agent run cancelled.');
      expect(engine.getRun('builtin.workbench', 'run-ask-1').pending_question).toBeUndefined();

      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });

  it('purges old .jsonl files on build reset while retaining, switching, pruning, and deleting copilot sessions', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-lifecycle-'));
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

      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
      );
      await engine.initialize();

      const getContextRecord = async (contextId: string) => {
        const raw = await readFile(join(dataPath, 'builtin-sessions-state.json'), 'utf8');
        const state = JSON.parse(raw) as {
          contexts: Array<{ context_id: string; active_session_id: string; session_files: Record<string, string> }>;
        };
        return state.contexts.find((c) => c.context_id === contextId)!;
      };

      const fileExists = async (filePath: string) => {
        try {
          await access(filePath);
          return true;
        } catch {
          return false;
        }
      };

      // 1. Build mode reset with purge_previous removes old .jsonl physically
      const buildS1 = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: 'workbench-build:app-1',
      });
      await engine.appendEvent({
        owner_id: 'builtin.workbench',
        context_id: 'workbench-build:app-1',
        session_id: buildS1.session_id,
        role: 'user',
        text: '构建第一个版本',
      });
      const buildFile1 = (await getContextRecord('workbench-build:app-1')).session_files[buildS1.session_id]!;
      expect(await fileExists(buildFile1)).toBe(true);

      const buildS2 = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: 'workbench-build:app-1',
        reset: true,
        purge_previous: true,
      });
      expect(buildS2.session_id).not.toBe(buildS1.session_id);
      expect(await fileExists(buildFile1)).toBe(false);
      const buildRecordAfter = await getContextRecord('workbench-build:app-1');
      expect(Object.keys(buildRecordAfter.session_files)).toEqual([buildS2.session_id]);

      // 2. Copilot mode keeps non-empty history across resets and reuses empty sessions without bloating
      const copilotS1 = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: 'workbench-copilot:app-1',
      });
      const copilotS1EmptyReset = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: 'workbench-copilot:app-1',
        reset: true,
      });
      expect(copilotS1EmptyReset.session_id).toBe(copilotS1.session_id);

      await engine.appendEvent({
        owner_id: 'builtin.workbench',
        context_id: 'workbench-copilot:app-1',
        session_id: copilotS1.session_id,
        role: 'user',
        text: '帮我分析本周订单波动',
      });
      await engine.appendEvent({
        owner_id: 'builtin.workbench',
        context_id: 'workbench-copilot:app-1',
        session_id: copilotS1.session_id,
        role: 'assistant',
        text: '本周订单环比上涨 12%。',
      });

      const copilotS2 = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: 'workbench-copilot:app-1',
        reset: true,
      });
      expect(copilotS2.session_id).not.toBe(copilotS1.session_id);
      await engine.appendEvent({
        owner_id: 'builtin.workbench',
        context_id: 'workbench-copilot:app-1',
        session_id: copilotS2.session_id,
        role: 'user',
        text: '总结昨天异常记录',
      });

      // Reset to empty S3, then listSessions omits empty S3 and keeps S1 + S2
      const copilotS3Empty = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: 'workbench-copilot:app-1',
        reset: true,
      });
      expect(copilotS3Empty.session_id).not.toBe(copilotS2.session_id);

      const listRes = await engine.listSessions({
        owner_id: 'builtin.workbench',
        context_id: 'workbench-copilot:app-1',
      });
      expect(listRes.sessions.map((s) => s.title)).toEqual(['总结昨天异常记录', '帮我分析本周订单波动']);
      expect(listRes.sessions.map((s) => s.message_count)).toEqual([1, 2]);

      // Switching back to S1 drops the empty S3 slot
      const switched = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: 'workbench-copilot:app-1',
        session_id: copilotS1.session_id,
      });
      expect(switched.session_id).toBe(copilotS1.session_id);
      const copilotRecordSwitched = await getContextRecord('workbench-copilot:app-1');
      expect(copilotRecordSwitched.session_files[copilotS3Empty.session_id]).toBeUndefined();

      // Deleting active S1 removes its .jsonl physically and falls back to S2
      const s1File = copilotRecordSwitched.session_files[copilotS1.session_id]!;
      expect(await fileExists(s1File)).toBe(true);
      const delRes = await engine.deleteSession({
        owner_id: 'builtin.workbench',
        context_id: 'workbench-copilot:app-1',
        session_id: copilotS1.session_id,
      });
      expect(delRes).toEqual({ deleted: true, active_session_id: copilotS2.session_id });
      expect(await fileExists(s1File)).toBe(false);

      // Creating >20 non-empty sessions prunes the oldest .jsonl files
      let latestId = copilotS2.session_id;
      for (let i = 0; i < 21; i += 1) {
        const next = await engine.openSession({
          owner_id: 'builtin.workbench',
          profile: 'workbench-copilot',
          context_id: 'workbench-copilot:app-1',
          reset: true,
        });
        await engine.appendEvent({
          owner_id: 'builtin.workbench',
          context_id: 'workbench-copilot:app-1',
          session_id: next.session_id,
          role: 'user',
          text: `历史分析批次 ${i}`,
        });
        latestId = next.session_id;
      }
      const afterPruneList = await engine.listSessions({
        owner_id: 'builtin.workbench',
        context_id: 'workbench-copilot:app-1',
        limit: 50,
      });
      expect(afterPruneList.sessions).toHaveLength(20);
      expect(afterPruneList.active_session_id).toBe(latestId);

      // deleteContext removes the whole directory from disk
      const copilotRecordFinal = await getContextRecord('workbench-copilot:app-1');
      const remainingSampleFile = copilotRecordFinal.session_files[latestId]!;
      expect(await fileExists(remainingSampleFile)).toBe(true);
      await engine.deleteContext({
        owner_id: 'builtin.workbench',
        context_id: 'workbench-copilot:app-1',
      });
      expect(await fileExists(remainingSampleFile)).toBe(false);

      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });

  it('restores dangling ask_user across engine restart, supports cancel and continues via Pi toolResult', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-ask-resume-'));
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

      const engine1 = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
      );
      await engine1.initialize();

      const openedCancel = await engine1.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: 'workbench:app-cancel-resume',
      });
      const openedAnswer = await engine1.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: 'workbench:app-answer-resume',
      });

      const stateRaw = await readFile(join(dataPath, 'builtin-sessions-state.json'), 'utf8');
      const state = JSON.parse(stateRaw) as {
        contexts: Array<{ context_id: string; session_files: Record<string, string> }>;
      };

      const appendDanglingTurn = (contextId: string, sessionId: string, askCallId: string) => {
        const sessionFile = state.contexts.find((c) => c.context_id === contextId)?.session_files[sessionId];
        expect(sessionFile).toBeTruthy();
        const manager = SessionManager.open(sessionFile!, dirname(sessionFile!));
        const baseTs = Date.now();
        manager.appendMessage({
          role: 'user',
          content: [{ type: 'text', text: '做个看板' }],
          timestamp: baseTs,
        } as Parameters<SessionManager['appendMessage']>[0]);
        manager.appendMessage({
          role: 'assistant',
          content: [
            {
              type: 'toolCall',
              id: `${askCallId}-pre`,
              name: 'workbench_inspect_app',
              arguments: {},
            },
            {
              type: 'toolCall',
              id: askCallId,
              name: 'ask_user',
              arguments: {
                title: '想做什么工作台？',
                questions: [
                  {
                    id: 'q1',
                    question: '核心用途？',
                    options: [{ label: '库存健康看板' }, { label: '个人任务看板' }],
                  },
                ],
              },
            },
          ],
          api: 'openai-responses',
          provider: 'openai',
          model: 'gpt-4o',
          usage: {
            input: 10,
            output: 20,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 30,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'toolUse',
          timestamp: baseTs + 10,
        } as Parameters<SessionManager['appendMessage']>[0]);
        manager.appendMessage({
          role: 'toolResult',
          toolCallId: `${askCallId}-pre`,
          toolName: 'workbench_inspect_app',
          content: [{ type: 'text', text: '{"ok":true}' }],
          isError: false,
          timestamp: baseTs + 20,
        } as Parameters<SessionManager['appendMessage']>[0]);
        return sessionFile!;
      };

      const cancelSessionFile = appendDanglingTurn(openedCancel.context_id, openedCancel.session_id, 'tc-ask-cancel');
      const answerSessionFile = appendDanglingTurn(openedAnswer.context_id, openedAnswer.session_id, 'tc-ask-answer');
      await engine1.shutdown();

      // Simulate client restart with a brand new engine instance
      const engine2 = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
      );
      await engine2.initialize();

      const pendingBefore = await engine2.listPendingQuestionContexts({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
      });
      expect(pendingBefore.context_ids).toEqual(
        expect.arrayContaining([openedCancel.context_id, openedAnswer.context_id]),
      );

      // 1. Cancel closes dangling toolCall with isError: true
      const restoredCancel = await engine2.getSession({
        owner_id: 'builtin.workbench',
        context_id: openedCancel.context_id,
        session_id: openedCancel.session_id,
      });
      expect(restoredCancel.pending_question).toMatchObject({
        run_id: `resumed:${openedCancel.session_id}:tc-ask-cancel`,
        question_id: 'resumed:tc-ask-cancel',
        tool_call_id: 'tc-ask-cancel',
        title: '想做什么工作台？',
      });

      await engine2.cancelRun('builtin.workbench', restoredCancel.pending_question!.run_id);
      const pendingAfterCancel = await engine2.listPendingQuestionContexts({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
      });
      expect(pendingAfterCancel.context_ids).toEqual([openedAnswer.context_id]);
      const afterCancel = await engine2.getSession({
        owner_id: 'builtin.workbench',
        context_id: openedCancel.context_id,
        session_id: openedCancel.session_id,
      });
      expect(afterCancel.pending_question).toBeUndefined();
      const cancelBranch = SessionManager.open(cancelSessionFile, dirname(cancelSessionFile)).getBranch();
      const cancelToolResult = cancelBranch.at(-1);
      expect(cancelToolResult?.type).toBe('message');
      expect((cancelToolResult as { message?: Record<string, unknown> }).message).toMatchObject({
        role: 'toolResult',
        toolCallId: 'tc-ask-cancel',
        toolName: 'ask_user',
        isError: true,
      });

      // 2. Answering appends non-error toolResult and invokes session.agent.continue()
      const restoredAnswer = await engine2.getSession({
        owner_id: 'builtin.workbench',
        context_id: openedAnswer.context_id,
        session_id: openedAnswer.session_id,
      });
      expect(restoredAnswer.pending_question?.tool_call_id).toBe('tc-ask-answer');

      const continuedContexts: Array<Array<{ role: string; toolCallId?: string }>> = [];
      const spy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        continuedContexts.push(
          context.messages.map((m) => ({
            role: m.role,
            ...(m.role === 'toolResult' ? { toolCallId: m.toolCallId } : {}),
          })),
        );
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const finalMsg = {
            role: 'assistant' as const,
            content: [{ type: 'text' as const, text: '已收到，开始为你构建库存健康看板。' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: {
              input: 5,
              output: 12,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 17,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: 'stop' as const,
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: { ...finalMsg, content: [] } });
          stream.push({ type: 'text_start', contentIndex: 0, partial: { ...finalMsg, content: [{ type: 'text', text: '' }] } });
          stream.push({
            type: 'text_delta',
            contentIndex: 0,
            delta: '已收到，开始为你构建库存健康看板。',
            partial: finalMsg,
          });
          stream.push({
            type: 'text_end',
            contentIndex: 0,
            content: '已收到，开始为你构建库存健康看板。',
            partial: finalMsg,
          });
          stream.push({ type: 'done', reason: 'stop', message: finalMsg });
          stream.end();
        });
        return stream;
      });

      const answerRes = await engine2.answerRunQuestion({
        owner_id: 'builtin.workbench',
        run_id: restoredAnswer.pending_question!.run_id,
        question_id: restoredAnswer.pending_question!.question_id,
        answers: [{ question_id: 'q1', question: '核心用途？', selected: ['库存健康看板'] }],
      });
      expect(answerRes.ok).toBe(true);
      expect(answerRes.resumed_run_id).toBeTruthy();

      const poll = await engine2.readRunEvents({
        owner_id: 'builtin.workbench',
        run_id: answerRes.resumed_run_id!,
        after: 0,
        wait_ms: 5_000,
      });
      // Wait for completion event if started first
      let runStatus = poll.run.status;
      let cursor = poll.next_cursor;
      const deadline = Date.now() + 5_000;
      while (runStatus === 'running' && Date.now() < deadline) {
        const nextPoll = await engine2.readRunEvents({
          owner_id: 'builtin.workbench',
          run_id: answerRes.resumed_run_id!,
          after: cursor,
          wait_ms: 500,
        });
        runStatus = nextPoll.run.status;
        cursor = nextPoll.next_cursor;
      }

      expect(runStatus).toBe('completed');
      expect(spy).toHaveBeenCalledTimes(1);
      expect(continuedContexts[0]).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ role: 'toolResult', toolCallId: 'tc-ask-answer' }),
        ]),
      );

      const afterAnswer = await engine2.getSession({
        owner_id: 'builtin.workbench',
        context_id: openedAnswer.context_id,
        session_id: openedAnswer.session_id,
      });
      expect(afterAnswer.pending_question).toBeUndefined();
      const pendingAfterAnswer = await engine2.listPendingQuestionContexts({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
      });
      expect(pendingAfterAnswer.context_ids).toEqual([]);
      expect(afterAnswer.messages.at(-1)).toMatchObject({
        role: 'assistant',
        text: '已收到，开始为你构建库存健康看板。',
      });
      const answerBranch = SessionManager.open(answerSessionFile, dirname(answerSessionFile)).getBranch();
      expect(answerBranch.some((entry) => {
        if (entry.type !== 'message') return false;
        const msg = entry.message as { role?: string; toolCallId?: string; isError?: boolean };
        return msg.role === 'toolResult' && msg.toolCallId === 'tc-ask-answer' && msg.isError === false;
      })).toBe(true);

      spy.mockRestore();
      await engine2.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true });
    }
  });

  it('keeps static system prompt invariant across workbench-build turns and isolates inline vision images from disk tools', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-prompt-cache-'));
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

      let inspectCount = 0;
      const invokeWorkbench = vi.fn(async (op: Record<string, unknown>) => {
        if (op.type === 'app.inspect') {
          inspectCount += 1;
          return {
            manifest: {
              activeAppId: 'app-bom',
              apps: [{ id: 'app-bom', name: inspectCount === 1 ? '空白应用' : 'BOM 明细' }],
            },
            app: {
              appId: 'app-bom',
              fileList: inspectCount === 1 ? ['meta.json', 'App.tsx'] : ['meta.json', 'App.tsx', 'i18n.ts'],
              files: {
                'meta.json': JSON.stringify({
                  id: 'app-bom',
                  name: inspectCount === 1 ? '空白应用' : 'BOM 明细',
                  description: inspectCount === 1 ? 'Init' : 'Updated BOM viewer',
                }),
              },
              ddl: [],
              samples: {},
              commits:
                inspectCount === 1
                  ? [{ oid: '1111111abcdef', message: 'init commit' }]
                  : [
                      { oid: '2222222abcdef', message: 'feat: update search box' },
                      { oid: '1111111abcdef', message: 'init commit' },
                    ],
              ...(inspectCount >= 2
                ? {
                    lastRuntimeError: {
                      message: 'TypeError: rows.filter is not a function',
                      timestamp: '2026-12-02T00:00:00Z',
                    },
                  }
                : {}),
            },
            dataCatalogMd: '# 业务数据目录（Data Catalog）\n\n## oms_bom_detail (`oms_bom_detail`)',
            uiCatalogMd: '# @workbench/ui 组件目录\n- `SearchInput`',
          };
        }
        return {};
      });

      const observedContexts: Array<{
        systemMessages: Array<Parameters<typeof getSystemMessageText>[0]>;
        userContents: Array<unknown>;
      }> = [];
      const spy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        observedContexts.push({
          systemMessages: context.messages.filter((m) => m.role === 'system') as Array<Parameters<typeof getSystemMessageText>[0]>,
          userContents: context.messages.filter((m) => m.role === 'user').map((m) => m.content),
        });
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const finalMsg = {
            role: 'assistant' as const,
            content: [{ type: 'text' as const, text: '收到' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: {
              input: 10,
              output: 5,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 15,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: 'stop' as const,
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: { ...finalMsg, content: [] } });
          stream.push({ type: 'text_start', contentIndex: 0, partial: { ...finalMsg, content: [{ type: 'text', text: '' }] } });
          stream.push({ type: 'text_delta', contentIndex: 0, delta: '收到', partial: finalMsg });
          stream.push({ type: 'text_end', contentIndex: 0, content: '收到', partial: finalMsg });
          stream.push({ type: 'done', reason: 'stop', message: finalMsg });
          stream.end();
        });
        return stream;
      });

      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => [],
        undefined,
        invokeWorkbench,
      );
      await engine.initialize();

      const opened = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: 'workbench-build:app-bom',
      });

      const waitRun = async (runId: string) => {
        let cursor = 0;
        for (let i = 0; i < 40; i += 1) {
          const res = await engine.readRunEvents({ owner_id: 'builtin.workbench', run_id: runId, after: cursor, wait_ms: 200 });
          cursor = res.next_cursor;
          if (res.run.status !== 'running') return res.run;
        }
        throw new Error('Timed out waiting for run');
      };

      const run1 = await engine.submitMessage({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: opened.context_id,
        session_id: opened.session_id,
        text: '第一轮建表',
      });
      expect((await waitRun(run1.run_id)).status).toBe('completed');

      const run2 = await engine.submitMessage({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: opened.context_id,
        session_id: opened.session_id,
        text: '是这个截图里的框',
        attachments: [
          {
            kind: 'image',
            name: 'image.png',
            mimeType: 'image/png',
            data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
            size: 68,
          },
        ],
      });
      expect((await waitRun(run2.run_id)).status).toBe('completed');

      // Static system message must not contain Pi CLI docs or volatile commits/errors, and must not emit a second system patch on turn 2.
      expect(observedContexts).toHaveLength(2);
      expect(observedContexts[0]?.systemMessages).toHaveLength(1);
      expect(observedContexts[1]?.systemMessages).toHaveLength(1);
      const renderedSystem0 = getSystemMessageText(observedContexts[0]!.systemMessages[0]!);
      const renderedSystem1 = getSystemMessageText(observedContexts[1]!.systemMessages[0]!);
      expect(renderedSystem0).toBe(renderedSystem1);
      expect(renderedSystem0).toContain('Active Target App ID: app-bom');
      expect(renderedSystem0).not.toContain('docs/tui.md');
      expect(renderedSystem0).not.toContain('init commit');
      expect(renderedSystem0).not.toContain('rows.filter');

      // Persisted JSONL must contain only ONE system entry across both turns.
      const stateRaw = await readFile(join(dataPath, 'builtin-sessions-state.json'), 'utf8');
      const state = JSON.parse(stateRaw) as { contexts: Array<{ context_id: string; session_files: Record<string, string> }> };
      const sessionFile = state.contexts.find((c) => c.context_id === opened.context_id)?.session_files[opened.session_id];
      expect(sessionFile).toBeTruthy();
      const entries = SessionManager.open(sessionFile!, dirname(sessionFile!)).getEntries();
      const systemEntries = entries.filter((e) => e.type === 'message' && (e.message as { role?: string }).role === 'system');
      expect(systemEntries).toHaveLength(1);

      // Turn 2 user message delivers native ImageContent, dynamic <workbench_turn_state>, and NEVER emits misleading [Attached reference images: image.png].
      const turn2UserParts = observedContexts[1]?.userContents[1] as Array<{ type: string; text?: string; mimeType?: string }>;
      expect(Array.isArray(turn2UserParts)).toBe(true);
      expect(turn2UserParts.some((p) => p.type === 'image' && p.mimeType === 'image/png')).toBe(true);
      const turn2Text = turn2UserParts.find((p) => p.type === 'text')?.text ?? '';
      expect(turn2Text).toContain('[Attached inline vision images: 1 image(s)');
      expect(turn2Text).not.toContain('[Attached reference images: image.png]');
      expect(turn2Text).toContain('<workbench_turn_state>');
      expect(turn2Text).toContain('2222222 feat: update search box');
      expect(turn2Text).toContain('rows.filter is not a function');

      spy.mockRestore();
      await new Promise((r) => setTimeout(r, 20));
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('delivers live steering messages mid-run via session.steer, emits queue events, and rejects non-running targets', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-steer-'));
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

      let releaseTool!: () => void;
      const toolGate = new Promise<void>((resolve) => {
        releaseTool = resolve;
      });
      let markToolStarted!: () => void;
      const toolStarted = new Promise<void>((resolve) => {
        markToolStarted = resolve;
      });

      const invokeWorkbench = vi.fn(async (op: Record<string, unknown>) => {
        if (op.type === 'app.inspect') {
          return {
            app: { id: 'app-steer', name: '排产工作台' },
            datasets: [],
            files: [],
            dataCatalogMd: '',
            uiCatalogMd: '',
          };
        }
        if (op.type === 'staging.write') {
          markToolStarted();
          await toolGate;
          return { written: ['App.tsx'] };
        }
        return {};
      });

      const userTurnTexts: string[][] = [];
      let callCount = 0;
      const spy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        callCount += 1;
        userTurnTexts.push(
          context.messages
            .filter((m) => m.role === 'user')
            .map((m) =>
              typeof m.content === 'string'
                ? m.content
                : m.content
                    .filter((p): p is { type: 'text'; text: string } => p.type === 'text')
                    .map((p) => p.text)
                    .join(''),
            ),
        );
        const stream = createAssistantMessageEventStream();
        const turnNo = callCount;
        queueMicrotask(() => {
          const baseUsage = {
            input: 10,
            output: 5,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 15,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          };
          if (turnNo === 1) {
            const partial = {
              role: 'assistant' as const,
              content: [
                {
                  type: 'toolCall' as const,
                  id: 'tc-write-1',
                  name: 'workbench_write_staging',
                  arguments: { appId: 'app-steer', files: { 'App.tsx': 'export default function App() { return null; }' } },
                },
              ],
              api: model.api,
              provider: model.provider,
              model: model.id,
              usage: baseUsage,
              stopReason: 'toolUse' as const,
              timestamp: Date.now(),
            };
            stream.push({ type: 'start', partial: { ...partial, content: [] } });
            stream.push({ type: 'toolcall_start', contentIndex: 0, partial });
            stream.push({ type: 'toolcall_end', contentIndex: 0, toolCall: partial.content[0]!, partial });
            stream.push({ type: 'done', reason: 'toolUse', message: partial });
            stream.end();
          } else {
            const finalMsg = {
              role: 'assistant' as const,
              content: [{ type: 'text' as const, text: '已按新要求调整为按月统计。' }],
              api: model.api,
              provider: model.provider,
              model: model.id,
              usage: baseUsage,
              stopReason: 'stop' as const,
              timestamp: Date.now(),
            };
            stream.push({ type: 'start', partial: { ...finalMsg, content: [] } });
            stream.push({ type: 'text_start', contentIndex: 0, partial: { ...finalMsg, content: [{ type: 'text', text: '' }] } });
            stream.push({ type: 'text_delta', contentIndex: 0, delta: '已按新要求调整为按月统计。', partial: finalMsg });
            stream.push({ type: 'text_end', contentIndex: 0, content: '已按新要求调整为按月统计。', partial: finalMsg });
            stream.push({ type: 'done', reason: 'stop', message: finalMsg });
            stream.end();
          }
        });
        return stream;
      });

      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => [],
        undefined,
        invokeWorkbench,
      );
      await engine.initialize();

      const opened = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: 'workbench-build:app-steer',
      });

      const submitted = await engine.submitMessage({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: opened.context_id,
        session_id: opened.session_id,
        text: '先做一个销量统计表',
      });

      await toolStarted;
      const steered = await engine.steerRun({
        owner_id: 'builtin.workbench',
        run_id: submitted.run_id,
        text: '补充：请按月汇总并剔除退货单',
        attachments: [
          {
            kind: 'local_file',
            path: '/tmp/returns.csv',
            name: 'returns.csv',
            mimeType: 'text/csv',
            size: 128,
          },
        ],
      });
      expect(steered).toEqual({ ok: true, queued: true });
      releaseTool();

      const allEvents: Array<{ type: string; payload: Record<string, unknown> }> = [];
      let cursor = 0;
      let finalStatus = 'running';
      for (let i = 0; i < 40; i += 1) {
        const res = await engine.readRunEvents({
          owner_id: 'builtin.workbench',
          run_id: submitted.run_id,
          after: cursor,
          wait_ms: 200,
        });
        allEvents.push(...res.events.map((e) => ({ type: e.type, payload: e.payload })));
        cursor = res.next_cursor;
        if (res.run.status !== 'running') {
          finalStatus = res.run.status;
          break;
        }
      }

      expect(finalStatus).toBe('completed');
      expect(userTurnTexts.length).toBeGreaterThanOrEqual(2);
      expect(userTurnTexts[1]!.some((txt) => txt.includes('补充：请按月汇总并剔除退货单') && txt.includes('returns.csv'))).toBe(true);
      expect(allEvents.some((e) => e.type === 'steering.delivered' && e.payload.text === '补充：请按月汇总并剔除退货单')).toBe(true);
      const queueEvents = allEvents.filter((e) => e.type === 'queue.updated');
      expect(queueEvents.length).toBeGreaterThan(0);
      expect(
        queueEvents.every((e) => {
          const list = Array.isArray(e.payload.steering) ? (e.payload.steering as string[]) : [];
          return list.every((item) => !item.includes('[Attached local files'));
        }),
      ).toBe(true);

      await expect(
        engine.steerRun({
          owner_id: 'builtin.workbench',
          run_id: submitted.run_id,
          text: '已结束后再插话',
        }),
      ).rejects.toMatchObject({ code: 'agent_run_not_running' });

      await expect(
        engine.steerRun({
          owner_id: 'builtin.workbench',
          run_id: 'non-existent-run',
          text: '不存在的任务',
        }),
      ).rejects.toMatchObject({ code: 'agent_run_not_found' });

      spy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('imports legacy local.obsidian workspace sessions without overwriting the current session or resurrecting deleted ones', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-obsidian-legacy-existing-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'oai',
          profiles: [{ id: 'oai', provider: 'openai', model: 'gpt-4o', api_key: 'sk-oai' }],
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
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-1',
        cwd: dataPath,
      });

      // Seed an existing current message via engine-compatible session file
      const stateRaw = JSON.parse(await readFile(join(dataPath, 'builtin-sessions-state.json'), 'utf8')) as {
        contexts: Array<{ context_id: string; session_files: Record<string, string> }>;
      };
      const currentFile = stateRaw.contexts[0]!.session_files[opened.session_id]!;
      const activeMgr = SessionManager.open(currentFile, dirname(currentFile));
      activeMgr.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: '你好' }],
        timestamp: Date.now(),
      });

      // Place a legacy Pi session under <dataPath>/workspaces/vault-1/sessions/ and simulate
      // a pre-fix persisted context (before legacy_sessions_imported was introduced)
      const legacyDir = join(dataPath, 'workspaces', 'vault-1', 'sessions');
      await mkdir(legacyDir, { recursive: true });
      const legacyMgr = SessionManager.create(dataPath, legacyDir);
      const legacyId = legacyMgr.getSessionId();
      legacyMgr.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: '旧会话：整理周报框架' }],
        timestamp: Date.now() - 60_000,
      });
      legacyMgr.appendMessage({
        role: 'assistant',
        content: [{ type: 'text', text: '好的，这是周报框架。' }],
        api: 'openai-responses',
        provider: 'openai',
        model: 'gpt-4o',
        usage: {
          input: 10,
          output: 12,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 22,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: 'stop',
        timestamp: Date.now() - 59_000,
      });

      const { writeFile } = await import('node:fs/promises');
      const rawPersisted = JSON.parse(await readFile(join(dataPath, 'builtin-sessions-state.json'), 'utf8')) as {
        schema_version: number;
        contexts: Array<Record<string, unknown>>;
        runs: unknown[];
      };
      delete rawPersisted.contexts[0]!.legacy_sessions_imported;
      await writeFile(join(dataPath, 'builtin-sessions-state.json'), JSON.stringify(rawPersisted, null, 2), 'utf8');

      await engine.shutdown();
      const reloadedEngine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
      );
      await reloadedEngine.initialize();

      const listed = await reloadedEngine.listSessions({
        owner_id: 'local.obsidian',
        context_id: 'vault-1',
        include_empty: true,
      });
      expect(listed.active_session_id).toBe(opened.session_id);
      expect(listed.sessions.map((s) => s.session_id)).toEqual(
        expect.arrayContaining([opened.session_id, legacyId]),
      );

      const legacySession = await reloadedEngine.getSession({
        owner_id: 'local.obsidian',
        context_id: 'vault-1',
        session_id: legacyId,
      });
      expect(legacySession.messages.map((m) => m.text)).toEqual([
        '旧会话：整理周报框架',
        '好的，这是周报框架。',
      ]);

      await reloadedEngine.deleteSession({
        owner_id: 'local.obsidian',
        context_id: 'vault-1',
        session_id: legacyId,
      });
      const afterDelete = await reloadedEngine.listSessions({
        owner_id: 'local.obsidian',
        context_id: 'vault-1',
        include_empty: true,
      });
      expect(afterDelete.sessions.some((s) => s.session_id === legacyId)).toBe(false);

      await reloadedEngine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('falls back to legacy agent-harness plugin-data workspaces directory on initial openSession', async () => {
    const userDataRoot = await mkdtemp(join(tmpdir(), 'seed-obsidian-legacy-plugindata-'));
    try {
      const dataPath = join(userDataRoot, 'agent-runtime');
      const legacyDir = join(
        userDataRoot,
        'plugin-data',
        'com.motusai.seed.agent-harness',
        'workspaces',
        'obsidian-vault',
        'sessions',
      );
      await mkdir(legacyDir, { recursive: true });
      const legacyMgr = SessionManager.create(userDataRoot, legacyDir);
      const legacyId = legacyMgr.getSessionId();
      legacyMgr.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: '历史笔记索引总结' }],
        timestamp: Date.now() - 10_000,
      });

      const config = normalizeBrainConfig(
        {
          default_profile_id: 'oai',
          profiles: [{ id: 'oai', provider: 'openai', model: 'gpt-4o', api_key: 'sk-oai' }],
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
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'obsidian-vault',
        cwd: userDataRoot,
      });
      expect(opened.session_id).toBe(legacyId);

      const detail = await engine.getSession({
        owner_id: 'local.obsidian',
        context_id: 'obsidian-vault',
        session_id: legacyId,
      });
      expect(detail.messages.map((m) => m.text)).toEqual(['历史笔记索引总结']);

      await engine.shutdown();
    } finally {
      await rm(userDataRoot, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('upgrades chat mode to work mode mid-turn when request_work_mode is approved', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-workmode-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'oai',
          profiles: [{ id: 'oai', provider: 'openai', model: 'gpt-4o', api_key: 'sk-oai' }],
        },
        [],
      );
      const memory = new BuiltinMemoryStore(join(dataPath, 'memory', 'state.json'));
      await memory.initialize('manual');
      const skills = new BuiltinSkillRegistry(dataPath);
      await skills.initialize();
      const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });

      const descriptors = [
        {
          provider_plugin_id: 'builtin.files',
          capability_id: 'files',
          method: 'read_file',
          tool_name: 'read_file',
          description: 'Read local file',
          risk: 'read' as const,
          input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
        },
        {
          provider_plugin_id: 'com.motusai.seed.web',
          capability_id: 'web',
          method: 'search',
          tool_name: 'web_search',
          description: 'Web search',
          risk: 'read' as const,
          annotations: { 'agent.chat_tool': true },
          input_schema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
        },
      ];
      const invoker = vi.fn(async (call) => ({ path: call.arguments.path, content: '项目索引正文' }));
      const runEvents: Array<{ type: string; payload: Record<string, unknown> }> = [];
      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => descriptors,
        invoker,
        undefined,
        (_ownerId, _ctxId, _sessId, _runId, event) => {
          runEvents.push({ type: event.type, payload: event.payload });
        },
      );
      await engine.initialize();

      const opened = await engine.openSession({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-chat',
        cwd: dataPath,
      });

      const extractDeclaredToolNames = (messages: readonly unknown[]): string[] => {
        const declared = new Set<string>();
        for (const msg of messages) {
          if (!msg || typeof msg !== 'object') continue;
          const record = msg as {
            role?: unknown;
            toolsAdded?: Array<{ name?: unknown }>;
            toolsRemoved?: Array<{ name?: unknown }>;
          };
          if (record.role !== 'system') continue;
          for (const added of record.toolsAdded ?? []) {
            if (typeof added?.name === 'string') declared.add(added.name);
          }
          for (const removed of record.toolsRemoved ?? []) {
            if (typeof removed?.name === 'string') declared.delete(removed.name);
          }
        }
        return [...declared];
      };

      const seenToolsPerTurn: string[][] = [];
      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"项目索引读取"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });
      let turn = 0;
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        turn += 1;
        seenToolsPerTurn.push(extractDeclaredToolNames(context.messages));
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const isFirst = turn === 1;
          const isSecond = turn === 2;
          const finalMsg = {
            role: 'assistant' as const,
            content: isFirst
              ? [
                  {
                    type: 'toolCall' as const,
                    id: 'tc-wm-1',
                    name: 'request_work_mode',
                    arguments: { reason: '读取并检查项目目录索引文件' },
                  },
                ]
              : isSecond
                ? [
                    {
                      type: 'toolCall' as const,
                      id: 'tc-read-1',
                      name: 'read_file',
                      arguments: { path: 'index.md' },
                    },
                  ]
                : [{ type: 'text' as const, text: '已读取 index.md：项目索引正文。' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: {
              input: 5,
              output: 10,
              cacheRead: 0,
              cacheWrite: 0,
              totalTokens: 15,
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
            },
            stopReason: isFirst || isSecond ? ('toolUse' as const) : ('stop' as const),
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({
            type: 'done',
            reason: isFirst || isSecond ? 'toolUse' : 'stop',
            message: finalMsg as never,
          });
          stream.end();
        });
        return stream;
      });

      const submitted = await engine.submitMessage({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-chat',
        session_id: opened.session_id,
        text: '帮我读取项目索引并补充目录',
        execution_mode: 'chat',
        tool_policy: 'chat',
        question_mode: 'interactive',
        cwd: dataPath,
      });

      // Wait until work_mode.requested arrives
      for (let i = 0; i < 40; i += 1) {
        if (runEvents.some((e) => e.type === 'work_mode.requested')) break;
        await new Promise((r) => setTimeout(r, 10));
      }

      const runState = engine.getRun('local.obsidian', submitted.run_id);
      expect(runState.pending_work_mode_request).toMatchObject({
        id: 'tc-wm-1',
        reason: '读取并检查项目目录索引文件',
      });

      await engine.respondWorkModeRequest({
        owner_id: 'local.obsidian',
        run_id: submitted.run_id,
        request_id: 'tc-wm-1',
        allowed: true,
      });

      const finished = await engine.waitForRun('local.obsidian', submitted.run_id, 5_000);
      expect(finished.status).toBe('completed');
      expect(finished.execution_mode).toBe('agent');

      // Turn 1 (chat): web_search + ask_user + request_work_mode (NO read_file)
      expect(seenToolsPerTurn[0]).toContain('web_search');
      expect(seenToolsPerTurn[0]).toContain('request_work_mode');
      expect(seenToolsPerTurn[0]).not.toContain('read_file');

      // Turn 2 (upgraded to agent): read_file unlocked, request_work_mode deactivated
      expect(seenToolsPerTurn[1]).toContain('read_file');
      expect(seenToolsPerTurn[1]).not.toContain('request_work_mode');
      expect(invoker).toHaveBeenCalledTimes(1);

      expect(runEvents.some((e) => e.type === 'execution_mode.changed')).toBe(true);
      expect(runEvents.some((e) => e.type === 'work_mode.responded')).toBe(true);

      const snapshot = await engine.getSession({
        owner_id: 'local.obsidian',
        context_id: 'vault-chat',
        session_id: opened.session_id,
      });
      expect(snapshot.execution_mode_transition).toMatchObject({
        run_id: submitted.run_id,
        execution_mode: 'agent',
      });

      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('runs, pauses, resumes, and cancels Goal execution mode via session-engine', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-goal-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'oai',
          profiles: [{ id: 'oai', provider: 'openai', model: 'gpt-4o', api_key: 'sk-oai' }],
        },
        [],
      );
      const memory = new BuiltinMemoryStore(join(dataPath, 'memory', 'state.json'));
      await memory.initialize('manual');
      const skills = new BuiltinSkillRegistry(dataPath);
      await skills.initialize();
      const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });
      const runEvents: Array<{ type: string; payload: Record<string, unknown> }> = [];

      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => [],
        undefined,
        undefined,
        (_ownerId, _ctxId, _sessId, _runId, event) => {
          runEvents.push({ type: event.type, payload: event.payload });
        },
      );
      await engine.initialize();

      const opened = await engine.openSession({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-goal',
        cwd: dataPath,
      });

      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"项目分析目标"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });
      let turn = 0;
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model) => {
        turn += 1;
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const finalMsg = {
            role: 'assistant' as const,
            content:
              turn === 1
                ? [
                    {
                      type: 'toolCall' as const,
                      id: 'tc-g-1',
                      name: 'update_goal_progress',
                      arguments: {
                        acceptance_criteria: ['输出结构化结论'],
                        checks: [],
                        status: 'running',
                        detail: '',
                      },
                    },
                  ]
                : turn === 2
                  ? [
                      {
                        type: 'toolCall' as const,
                        id: 'tc-g-2',
                        name: 'update_goal_progress',
                        arguments: {
                          checks: [{ index: 0, status: 'passed', evidence: '已输出结论' }],
                          status: 'completed',
                          detail: '完成',
                        },
                      },
                    ]
                  : [{ type: 'text' as const, text: 'Goal 已完成。' }],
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
            stopReason: turn <= 2 ? ('toolUse' as const) : ('stop' as const),
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({
            type: 'done',
            reason: turn <= 2 ? 'toolUse' : 'stop',
            message: finalMsg as never,
          });
          stream.end();
        });
        return stream;
      });

      const submitted = await engine.submitMessage({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-goal',
        session_id: opened.session_id,
        text: '完成项目分析目标',
        execution_mode: 'goal',
        goal: { kind: 'start' },
        tool_policy: 'default',
        cwd: dataPath,
      });

      const finished = await engine.waitForRun('local.obsidian', submitted.run_id, 5_000);
      expect(finished.status).toBe('completed');
      expect(runEvents.some((e) => e.type === 'goal.changed')).toBe(true);

      const state = await engine.getSession({
        owner_id: 'local.obsidian',
        context_id: 'vault-goal',
        session_id: opened.session_id,
      });
      expect(state.goal?.status).toBe('completed');
      expect(state.goal?.objective).toBe('完成项目分析目标');
      const nonSystemMessages = state.messages.filter((m) => m.role !== 'system');
      expect(nonSystemMessages.length).toBeGreaterThan(0);
      expect(nonSystemMessages.every((m) => m.turn_id === 'turn-1' && m.run_id === submitted.run_id)).toBe(true);
      const goalAssistants = state.messages.filter((m) => m.role === 'assistant');
      expect(goalAssistants.slice(0, -1).every((m) => m.phase === 'progress')).toBe(true);
      expect(goalAssistants.at(-1)?.phase).toBe('final');
      expect(goalAssistants.at(-1)?.completed_at).toBeTruthy();

      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});
