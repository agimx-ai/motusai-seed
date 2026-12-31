import { access, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { createAssistantMessageEventStream, getSystemMessageText } from '@earendil-works/pi-ai';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { describe, expect, it, vi } from 'vitest';
import { BuiltinMemoryStore } from './memory-store.mjs';
import { createBuiltinModelRuntime } from './model-runtime.mjs';
import { normalizeBrainConfig } from './model-settings.mjs';
import {
  BuiltinAgentSessionEngine,
  buildPromptAttachmentsPayload,
  extractReferencedDatasetIds,
  extractWorkbenchReferenceScopes,
  parseGeneratedJsonObject,
} from './session-engine.mjs';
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

      // Turn 1 (chat): non-builtin web_search deferred behind tool_search; request_work_mode active (NO read_file)
      expect(seenToolsPerTurn[0]).toContain('tool_search');
      expect(seenToolsPerTurn[0]).not.toContain('web_search');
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

  it('requires per-call client capability approval in request_approval mode and passes approval token to invoker', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-approval-'));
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
          capability_version: 1,
          method: 'write_file',
          tool_name: 'write_file',
          description: 'Write file',
          risk: 'write' as const,
          input_schema: { type: 'object', properties: { path: { type: 'string' }, content: { type: 'string' } }, required: ['path', 'content'] },
        },
      ];
      const invocations: Array<{ method: string; approval?: unknown; auth_id?: string }> = [];
      const runEvents: Array<{ type: string; payload: Record<string, unknown> }> = [];
      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => descriptors,
        async (call) => {
          invocations.push({ method: call.method, approval: call.approval, auth_id: call.auth_id });
          return { ok: true };
        },
        undefined,
        (_ownerId, _ctxId, _sessId, _runId, event) => {
          runEvents.push({ type: event.type, payload: event.payload });
        },
      );
      await engine.initialize();

      const opened = await engine.openSession({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-approval',
        cwd: dataPath,
      });

      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"写入文件审批"}' }],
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
                ? [{ type: 'toolCall' as const, id: 'tc-write-1', name: 'write_file', arguments: { path: 'a.md', content: 'hi' } }]
                : [{ type: 'text' as const, text: '写入完成。' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: turn === 1 ? ('toolUse' as const) : ('stop' as const),
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: turn === 1 ? 'toolUse' : 'stop', message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const submitted = await engine.submitMessage({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-approval',
        session_id: opened.session_id,
        text: '写入 a.md',
        execution_mode: 'agent',
        approval_mode: 'request_approval',
        auth_id: 'obsidian-auth-1',
        tool_policy: 'default',
        cwd: dataPath,
      });

      await vi.waitFor(() => {
        expect(engine.getRun('local.obsidian', submitted.run_id).pending_capability_approval?.method).toBe('write_file');
      });
      expect(invocations).toHaveLength(0);
      await expect(
        engine.steerRun({ owner_id: 'local.obsidian', run_id: submitted.run_id, text: 'wait' }),
      ).rejects.toMatchObject({ code: 'invalid_request' });

      const approvalId = engine.getRun('local.obsidian', submitted.run_id).pending_capability_approval!.id;
      await engine.respondCapabilityApproval({
        owner_id: 'local.obsidian',
        run_id: submitted.run_id,
        approval_id: approvalId,
        auth_id: 'obsidian-auth-1',
        allowed: true,
      });

      const finished = await engine.waitForRun('local.obsidian', submitted.run_id, 5_000);
      expect(finished.status).toBe('completed');
      expect(invocations).toHaveLength(1);
      expect(invocations[0]).toMatchObject({
        method: 'write_file',
        auth_id: 'obsidian-auth-1',
        approval: { id: approvalId, auth_id: 'obsidian-auth-1', method: 'write_file' },
      });
      expect(runEvents.some((e) => e.type === 'approval.changed')).toBe(true);

      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('wires memory tools and recall for private sessions while isolating visibility=shared contexts', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-memory-'));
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
      await memory.add({ content: 'Private secret preference', category: 'preference', source: { kind: 'management' } });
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

      const privateCtx = await engine.openSession({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-private',
        visibility: 'private',
        cwd: dataPath,
      });
      const sharedCtx = await engine.openSession({
        owner_id: 'com.motusai.wecom',
        profile: 'plugin-channel',
        context_id: 'group-shared',
        visibility: 'shared',
        cwd: dataPath,
      });

      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"记忆隔离测试"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });

      const observedContexts: Array<{ serialized: string }> = [];
      let callCount = 0;
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        callCount += 1;
        observedContexts.push({ serialized: JSON.stringify(context.messages) });
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const finalMsg = {
            role: 'assistant' as const,
            content:
              callCount === 1
                ? [
                    {
                      type: 'toolCall' as const,
                      id: 'tc-mem-save',
                      name: 'save_memory',
                      arguments: {
                        content: '用户希望报告使用条列式结构',
                        request_quote: '记住：报告使用条列式结构',
                        category: 'convention',
                      },
                    },
                  ]
                : [{ type: 'text' as const, text: '已处理。' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: callCount === 1 ? ('toolUse' as const) : ('stop' as const),
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: callCount === 1 ? 'toolUse' : 'stop', message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const privateRun = await engine.submitMessage({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-private',
        session_id: privateCtx.session_id,
        text: '记住：报告使用条列式结构',
        cwd: dataPath,
      });
      await engine.waitForRun('local.obsidian', privateRun.run_id, 5_000);
      expect(observedContexts[0]?.serialized).toContain('Private secret preference');
      expect(observedContexts[0]?.serialized).toContain('save_memory');
      expect(memory.list().some((e) => e.content === '用户希望报告使用条列式结构')).toBe(true);

      callCount = 99;
      observedContexts.length = 0;
      const sharedRun = await engine.submitMessage({
        owner_id: 'com.motusai.wecom',
        profile: 'plugin-channel',
        context_id: 'group-shared',
        session_id: sharedCtx.session_id,
        text: '大家好',
        cwd: dataPath,
      });
      await engine.waitForRun('com.motusai.wecom', sharedRun.run_id, 5_000);
      expect(observedContexts[0]?.serialized).not.toContain('Private secret preference');
      expect(observedContexts[0]?.serialized).not.toContain('save_memory');
      expect(observedContexts[0]?.serialized).not.toContain('search_memories');

      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('injects available_skills catalog, plugin skill sources, read_skill_resource, and selected-skills wrapper', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-skills-'));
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
      await mkdir(join(skills.rootPath(), 'daily-summary'), { recursive: true });
      await writeFile(
        join(skills.rootPath(), 'daily-summary', 'SKILL.md'),
        '---\nname: daily-summary\ndescription: Summarize daily notes\n---\n\n# Daily Summary\nUse bullet points.\n',
        'utf8',
      );
      const pluginSkillDir = join(dataPath, 'ext-plugin', 'iq-protocol');
      await mkdir(pluginSkillDir, { recursive: true });
      const pluginSkillPath = join(pluginSkillDir, 'SKILL.md');
      await writeFile(
        pluginSkillPath,
        '---\nname: iq-protocol\ndescription: Plugin bundled IQ skill\n---\n\n# IQ\nSecret bundled body\n',
        'utf8',
      );

      const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });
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
        undefined,
        async () => [pluginSkillPath],
      );
      await engine.initialize();

      const opened = await engine.openSession({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-skills',
        cwd: dataPath,
      });

      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"技能读取测试"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });

      let turn = 0;
      let observedSystem = '';
      const observedMessagesPerTurn: string[] = [];
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        turn += 1;
        if (turn === 1) {
          const sysMsg = context.messages.find((m) => m.role === 'system');
          observedSystem = sysMsg ? getSystemMessageText(sysMsg as Parameters<typeof getSystemMessageText>[0]) : '';
        }
        observedMessagesPerTurn.push(JSON.stringify(context.messages));
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const finalMsg = {
            role: 'assistant' as const,
            content:
              turn === 1
                ? [
                    {
                      type: 'toolCall' as const,
                      id: 'tc-skill-read',
                      name: 'read_skill_resource',
                      arguments: { path: pluginSkillPath },
                    },
                  ]
                : [{ type: 'text' as const, text: '已读取 IQ 技能。' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: turn === 1 ? ('toolUse' as const) : ('stop' as const),
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: turn === 1 ? 'toolUse' : 'stop', message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const run = await engine.submitMessage({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-skills',
        session_id: opened.session_id,
        text: '按技能生成方案',
        skill_ids: ['daily-summary'],
        cwd: dataPath,
      });

      const finished = await engine.waitForRun('local.obsidian', run.run_id, 5_000);
      expect(finished.status).toBe('completed');
      expect(observedSystem).toContain('<available_skills>');
      expect(observedSystem).toContain('iq-protocol');
      expect(observedSystem).toContain('Use read_skill_resource to load');
      expect(observedMessagesPerTurn[0]).toContain('motusai:selected-skills');
      expect(observedMessagesPerTurn[1]).toContain('Secret bundled body');

      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('supports general free-text ask_user, attachment_read temp attachments, and persisted v3 annotations in general sessions', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-general-parity-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'ds-text',
          profiles: [{ id: 'ds-text', provider: 'deepseek', model: 'deepseek-v4-pro', api_key: 'sk-ds' }],
        },
        [],
      );
      const memory = new BuiltinMemoryStore(join(dataPath, 'memory', 'state.json'));
      await memory.initialize('manual');
      const skills = new BuiltinSkillRegistry(dataPath);
      await skills.initialize();
      await mkdir(join(dataPath, 'attachments'), { recursive: true });
      const attachmentId = '33333333-3333-4333-8333-333333333333';
      await writeFile(join(dataPath, 'attachments', `${attachmentId}.bin`), 'Line A\nLine B', 'utf8');
      await writeFile(
        join(dataPath, 'attachments', `${attachmentId}.json`),
        JSON.stringify({
          id: attachmentId,
          auth_id: 'auth-obs',
          name: 'brief.txt',
          mime_type: 'text/plain',
          size: 13,
          created_at: new Date().toISOString(),
          expires_at: new Date(Date.now() + 60_000).toISOString(),
        }),
        'utf8',
      );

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
        context_id: 'vault-parity',
        cwd: dataPath,
      });

      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"通用附件与标注"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'deepseek-v4-pro',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });

      const observedContexts: string[] = [];
      let turn = 0;
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        turn += 1;
        observedContexts.push(JSON.stringify(context.messages));
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const finalMsg = {
            role: 'assistant' as const,
            content:
              turn === 1
                ? [{ type: 'toolCall' as const, id: 'tc-att-1', name: 'attachment_read', arguments: { attachment_id: attachmentId } }]
                : turn === 2
                  ? [{ type: 'toolCall' as const, id: 'tc-ask-free', name: 'ask_user', arguments: { question: '请填写目标笔记名' } }]
                  : [{ type: 'text' as const, text: '已结合附件与标注处理完成。' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: turn < 3 ? ('toolUse' as const) : ('stop' as const),
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: turn < 3 ? 'toolUse' : 'stop', message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const submitted = await engine.submitMessage({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-parity',
        session_id: opened.session_id,
        text: '请处理这两个文件',
        auth_id: 'auth-obs',
        prompt_attachments: [
          { source: 'temporary', attachment_id: attachmentId, name: 'brief.txt', mime_type: 'text/plain', size: 13 },
          { source: 'workspace', path: join(dataPath, 'pic.png'), name: 'pic.png', mime_type: 'image/png', size: 120 },
        ],
        annotations: [
          {
            id: 'ann-v3',
            path: 'notes/plan.md',
            file_name: 'plan.md',
            file_mtime: 100,
            view_type: 'markdown',
            comment: 'Need update',
            target: { type: 'text', text: 'target excerpt', source_range: { from: { line: 1, ch: 0 }, to: { line: 1, ch: 5 } } },
          },
        ],
        cwd: dataPath,
      });

      await vi.waitFor(() => {
        expect(engine.getRun('local.obsidian', submitted.run_id).pending_question).toBeTruthy();
      });
      const pendingQ = engine.getRun('local.obsidian', submitted.run_id).pending_question!;
      expect(pendingQ.questions[0]?.options).toEqual([]);
      await engine.answerRunQuestion({
        owner_id: 'local.obsidian',
        run_id: submitted.run_id,
        question_id: pendingQ.question_id,
        answers: [{ question_id: pendingQ.questions[0]!.id, question: '请填写目标笔记名', selected: [], other_text: 'final.md' }],
      });

      const finished = await engine.waitForRun('local.obsidian', submitted.run_id, 5_000);
      expect(finished.status).toBe('completed');
      expect(observedContexts[0]).not.toContain('workbench_list_local_file');
      expect(observedContexts[0]).toContain('read_with=\\"attachment_read\\"');
      expect(observedContexts[0]).toContain('read_with=\\"unavailable\\"');
      expect(observedContexts[1]).toContain('Line A');

      const state = await engine.getSession({
        owner_id: 'local.obsidian',
        context_id: 'vault-parity',
        session_id: opened.session_id,
      });
      const userMsg = state.messages.find((m) => m.role === 'user');
      expect(userMsg?.text).toBe('请处理这两个文件');
      expect(userMsg?.attachments).toHaveLength(2);
      expect(userMsg?.annotations).toMatchObject([
        {
          id: 'ann-v3',
          path: 'notes/plan.md',
          target: { type: 'text', source_range: { from: { line: 1, ch: 0 }, to: { line: 1, ch: 5 } } },
        },
      ]);

      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('persists session model and thinking selection across restart and provides get_current_time in general runs', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-model-time-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'oai-4o',
          profiles: [
            { id: 'oai-4o', provider: 'openai', model: 'gpt-4o', api_key: 'sk-1' },
            { id: 'oai-reasoning', provider: 'openai', model: 'gpt-5.4', api_key: 'sk-1' },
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
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-model',
        cwd: dataPath,
      });

      await engine.setSessionModelSelection({
        owner_id: 'local.obsidian',
        context_id: 'vault-model',
        session_id: opened.session_id,
        model: 'oai-reasoning',
        thinking: 'high',
      });

      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"时间查询"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-5.4',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });
      let turn = 0;
      const observedTimeOutputs: string[] = [];
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        turn += 1;
        if (turn === 2) observedTimeOutputs.push(JSON.stringify(context.messages));
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const finalMsg = {
            role: 'assistant' as const,
            content:
              turn === 1
                ? [{ type: 'toolCall' as const, id: 'tc-now', name: 'get_current_time', arguments: {} }]
                : [{ type: 'text' as const, text: '现在是白天。' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: turn === 1 ? ('toolUse' as const) : ('stop' as const),
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: turn === 1 ? 'toolUse' : 'stop', message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const run = await engine.submitMessage({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-model',
        session_id: opened.session_id,
        text: '现在几点？',
        model: 'oai-reasoning',
        thinking: 'high',
        cwd: dataPath,
      });
      await engine.waitForRun('local.obsidian', run.run_id, 5_000);
      expect(observedTimeOutputs[0]).toContain('utc_offset');
      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();

      // Simulate Seed restart with a fresh engine instance reading persisted JSONL
      const engineAfterRestart = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
      );
      await engineAfterRestart.initialize();
      const restored = await engineAfterRestart.getSession({
        owner_id: 'local.obsidian',
        context_id: 'vault-model',
        session_id: opened.session_id,
      });
      expect(restored.model_profile_id).toBe('oai-reasoning');
      expect(restored.thinking_level).toBe('high');
      await engineAfterRestart.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('provides get_current_location and get_current_time in browser-work runs using host location resolver', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-browser-location-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'oai-4o',
          profiles: [{ id: 'oai-4o', provider: 'openai', model: 'gpt-4o', api_key: 'sk-1' }],
        },
        [],
      );
      const memory = new BuiltinMemoryStore(join(dataPath, 'memory', 'state.json'));
      await memory.initialize('manual');
      const skills = new BuiltinSkillRegistry(dataPath);
      await skills.initialize();
      const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });
      const resolveCurrentLocation = vi.fn(async () => ({
        status: 'ok' as const,
        source: 'macos_core_location' as const,
        country: '中国',
        country_code: 'CN',
        region: '广东省',
        city: '深圳市',
        district: '南山区',
        formatted_address: '中国广东省深圳市南山区',
        time_zone: 'Asia/Shanghai',
        accuracy_level: 'city' as const,
        cached: false,
        retrieved_at: '2026-12-31T07:20:00.000Z',
      }));

      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => [],
        async () => ({ ok: true }),
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        resolveCurrentLocation,
      );
      await engine.initialize();
      const opened = await engine.openSession({
        owner_id: 'builtin.browser-work',
        profile: 'browser-work',
        context_id: 'browser-work-weather',
        cwd: dataPath,
      });

      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"查询天气"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });
      let turn = 0;
      const observedToolNames: string[][] = [];
      const observedPayloads: string[] = [];
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        turn += 1;
        const declared = new Set<string>();
        for (const msg of context.messages) {
          if (!msg || typeof msg !== 'object') continue;
          const rec = msg as {
            role?: unknown;
            toolsAdded?: Array<{ name?: unknown }>;
            toolsRemoved?: Array<{ name?: unknown }>;
          };
          if (rec.role !== 'system') continue;
          for (const added of rec.toolsAdded ?? []) {
            if (typeof added?.name === 'string') declared.add(added.name);
          }
          for (const removed of rec.toolsRemoved ?? []) {
            if (typeof removed?.name === 'string') declared.delete(removed.name);
          }
        }
        observedToolNames.push([...declared]);
        if (turn === 2) observedPayloads.push(JSON.stringify(context.messages));
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const finalMsg = {
            role: 'assistant' as const,
            content:
              turn === 1
                ? [{ type: 'toolCall' as const, id: 'tc-loc', name: 'get_current_location', arguments: {} }]
                : [{ type: 'text' as const, text: '正在为你查询深圳今天的天气。' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: turn === 1 ? ('toolUse' as const) : ('stop' as const),
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: turn === 1 ? 'toolUse' : 'stop', message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const run = await engine.submitMessage({
        owner_id: 'builtin.browser-work',
        profile: 'browser-work',
        context_id: 'browser-work-weather',
        session_id: opened.session_id,
        text: '找下今天天气',
        cwd: dataPath,
      });
      await engine.waitForRun('builtin.browser-work', run.run_id, 5_000);
      expect(observedToolNames[0]).toContain('get_current_location');
      expect(observedToolNames[0]).toContain('get_current_time');
      expect(resolveCurrentLocation).toHaveBeenCalledTimes(1);
      expect(observedPayloads[0]).toContain('深圳市');
      expect(observedPayloads[0]).not.toContain('latitude');
      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('lists owner contexts, switches sessions via session_control=agent, and recovers dangling work_mode requests', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-ctrl-'));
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
        owner_id: 'com.motusai.wecom',
        profile: 'plugin-channel',
        context_id: 'channel-room-1',
        cwd: dataPath,
      });
      await engine.openSession({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'other-owner-vault',
        cwd: dataPath,
      });

      expect(engine.listContexts('com.motusai.wecom')).toEqual({
        contexts: [{ id: 'channel-room-1', active: false }],
      });

      let turn = 0;
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model) => {
        turn += 1;
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const finalMsg =
            turn === 1
              ? {
                  role: 'assistant' as const,
                  content: [
                    {
                      type: 'toolCall' as const,
                      id: 'tc-new-conv',
                      name: 'start_new_conversation',
                      arguments: { initial_message: 'Fresh task' },
                    },
                  ],
                  api: model.api,
                  provider: model.provider,
                  model: model.id,
                  usage: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 10, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                  stopReason: 'toolUse' as const,
                  timestamp: Date.now(),
                }
              : turn === 2
                ? {
                    role: 'assistant' as const,
                    content: [{ type: 'text' as const, text: 'Transition acknowledged.' }],
                    api: model.api,
                    provider: model.provider,
                    model: model.id,
                    usage: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 10, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                    stopReason: 'stop' as const,
                    timestamp: Date.now(),
                  }
                : {
                    role: 'assistant' as const,
                    content: [{ type: 'text' as const, text: 'Handled in fresh session.' }],
                    api: model.api,
                    provider: model.provider,
                    model: model.id,
                    usage: { input: 5, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 10, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
                    stopReason: 'stop' as const,
                    timestamp: Date.now(),
                  };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: finalMsg.stopReason, message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const submitted = await engine.submitMessage({
        owner_id: 'com.motusai.wecom',
        profile: 'plugin-channel',
        context_id: 'channel-room-1',
        session_id: opened.session_id,
        text: '请开一个新对话并做 Fresh task',
        session_control: 'agent',
        cwd: dataPath,
      });
      const finished = await engine.waitForRun('com.motusai.wecom', submitted.run_id, 5_000);
      expect(finished.status).toBe('completed');
      expect(finished.session_id).not.toBe(opened.session_id);
      const reopened = await engine.openSession({
        owner_id: 'com.motusai.wecom',
        profile: 'plugin-channel',
        context_id: 'channel-room-1',
      });
      expect(reopened.session_id).toBe(finished.session_id);
      const freshState = await engine.getSession({
        owner_id: 'com.motusai.wecom',
        context_id: 'channel-room-1',
        session_id: finished.session_id,
      });
      expect(freshState.messages.some((m) => m.role === 'assistant' && m.text === 'Handled in fresh session.')).toBe(true);

      // Simulate persisted dangling request_work_mode across restart
      const obsidianSession = await engine.openSession({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'other-owner-vault',
      });
      const openSessionManager = Reflect.get(engine, 'openSessionManager').bind(engine) as (
        record: unknown,
        sessionId: string,
      ) => Promise<SessionManager>;
      const ctxRecord = Reflect.get(engine, 'requireContext').call(
        engine,
        'local.obsidian',
        'other-owner-vault',
      );
      const sm = await openSessionManager(ctxRecord, obsidianSession.session_id);
      sm.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: 'Write file please' }],
        timestamp: Date.now() - 1000,
      } as never);
      sm.appendMessage({
        role: 'assistant',
        content: [{ type: 'toolCall', id: 'wm-dangling-1', name: 'request_work_mode', arguments: { reason: 'Need write access' } }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'toolUse',
        timestamp: Date.now(),
      } as never);
      await engine.shutdown();

      const engine2 = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
      );
      await engine2.initialize();
      const restoredObsidian = await engine2.getSession({
        owner_id: 'local.obsidian',
        context_id: 'other-owner-vault',
        session_id: obsidianSession.session_id,
      });
      expect(restoredObsidian.pending_work_mode_request).toMatchObject({
        id: 'wm-dangling-1',
        reason: 'Need write access',
      });
      const resumedWork = await engine2.respondWorkModeRequest({
        owner_id: 'local.obsidian',
        run_id: restoredObsidian.pending_work_mode_request!.run_id,
        request_id: 'wm-dangling-1',
        allowed: true,
      });
      expect(resumedWork.ok).toBe(true);
      expect(resumedWork.resumed_run_id).toBeTruthy();
      const resumedDone = await engine2.waitForRun('local.obsidian', resumedWork.resumed_run_id!, 5_000);
      expect(resumedDone.status).toBe('completed');
      streamSpy.mockRestore();
      await engine2.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('allows readSessionResource for confirmed out-of-workspace workspace_resources and blocks unconfirmed paths', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-session-resource-'));
    try {
      const dataPath = join(root, 'data');
      const workspaceDir = join(root, 'workspace');
      const outsideDir = join(root, 'outside');
      await mkdir(workspaceDir, { recursive: true });
      await mkdir(outsideDir, { recursive: true });

      const allowedFile = join(outsideDir, 'report.md');
      const secretFile = join(outsideDir, 'secret.txt');
      const erroredFile = join(outsideDir, 'failed.txt');
      await writeFile(allowedFile, '# Confirmed Report', 'utf8');
      await writeFile(secretFile, 'do-not-leak', 'utf8');
      await writeFile(erroredFile, 'failed-write', 'utf8');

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
        owner_id: 'com.motusai.wecom',
        profile: 'plugin-channel',
        context_id: 'channel-res-1',
        cwd: workspaceDir,
      });
      const openSessionManager = Reflect.get(engine, 'openSessionManager').bind(engine) as (
        record: unknown,
        sessionId: string,
      ) => Promise<SessionManager>;
      const record = Reflect.get(engine, 'requireContext').call(engine, 'com.motusai.wecom', 'channel-res-1');
      const sm = await openSessionManager(record, opened.session_id);
      sm.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: 'Generate report' }],
        timestamp: Date.now() - 2000,
      } as never);
      sm.appendMessage({
        role: 'assistant',
        content: [
          { type: 'toolCall', id: 'tc-ok', name: 'write_file', arguments: { path: allowedFile } },
          { type: 'toolCall', id: 'tc-err', name: 'write_file', arguments: { path: erroredFile } },
        ],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'toolUse',
        timestamp: Date.now() - 1000,
      } as never);
      sm.appendMessage({
        role: 'toolResult',
        toolCallId: 'tc-ok',
        toolName: 'write_file',
        content: [{ type: 'text', text: 'ok' }],
        details: {
          workspace_resources: [
            { type: 'file', path: allowedFile, resolved_path: await realpath(allowedFile) },
          ],
        },
        isError: false,
        timestamp: Date.now(),
      } as never);
      sm.appendMessage({
        role: 'toolResult',
        toolCallId: 'tc-err',
        toolName: 'write_file',
        content: [{ type: 'text', text: 'failed' }],
        details: {
          workspace_resources: [
            { type: 'file', path: erroredFile, resolved_path: await realpath(erroredFile) },
          ],
        },
        isError: true,
        timestamp: Date.now(),
      } as never);

      const allowedRes = await engine.readSessionResource({
        owner_id: 'com.motusai.wecom',
        context_id: 'channel-res-1',
        session_id: opened.session_id,
        uri: allowedFile,
      });
      expect(Buffer.from(allowedRes.data, 'base64').toString('utf8')).toBe('# Confirmed Report');
      expect(allowedRes.mime_type).toBe('text/markdown; charset=utf-8');

      await expect(
        engine.readSessionResource({
          owner_id: 'com.motusai.wecom',
          context_id: 'channel-res-1',
          session_id: opened.session_id,
          uri: secretFile,
        }),
      ).rejects.toMatchObject({ code: 'resource_forbidden' });

      await expect(
        engine.readSessionResource({
          owner_id: 'com.motusai.wecom',
          context_id: 'channel-res-1',
          session_id: opened.session_id,
          uri: erroredFile,
        }),
      ).rejects.toMatchObject({ code: 'resource_forbidden' });

      await engine.shutdown();
    } finally {
      await rm(root, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('parses valid, fenced, embedded JSON and falls back cleanly for single-string-field schemas', () => {
    const singleSchema = {
      type: 'object',
      additionalProperties: false,
      required: ['suggestion'],
      properties: { suggestion: { type: 'string' } },
    };

    expect(parseGeneratedJsonObject('{"suggestion":"查看变更详情"}', singleSchema)).toEqual({
      suggestion: '查看变更详情',
    });

    expect(parseGeneratedJsonObject('```json\n{"suggestion":"导出排产计划"}\n```', singleSchema)).toEqual({
      suggestion: '导出排产计划',
    });

    expect(
      parseGeneratedJsonObject('好的，建议下一步：\n{"suggestion":"先把第1天缺料单顺延到明日"}\n以上', singleSchema),
    ).toEqual({
      suggestion: '先把第1天缺料单顺延到明日',
    });

    expect(parseGeneratedJsonObject('我先检查一下余下的缺料清单', singleSchema)).toEqual({
      suggestion: '我先检查一下余下的缺料清单',
    });

    const multiFieldSchema = {
      type: 'object',
      properties: { title: { type: 'string' }, count: { type: 'number' } },
    };
    expect(() => parseGeneratedJsonObject('我先检查一下余下的缺料清单', multiFieldSchema)).toThrow(
      'AI 返回的内容不是有效的 JSON 格式，请重试。',
    );
    expect(
      parseGeneratedJsonObject('<think>先分析 {草稿} 结构</think>\n{"title":"周会","count":2}', multiFieldSchema),
    ).toEqual({ title: '周会', count: 2 });
    expect(() => parseGeneratedJsonObject('   <think>empty</think>  ', multiFieldSchema)).toThrow(
      'AI 返回了空内容，未能生成有效 JSON。',
    );
  });

  it('surfaces model errorMessage and retries once on truncated JSON in generateWorkbenchObject', async () => {
    const schema = {
      type: 'object',
      properties: { title: { type: 'string' } },
    };
    const errorComplete = vi.fn(async () => ({
      content: [],
      stopReason: 'error',
      errorMessage: '上游额度不足',
    }));
    const errorEngine = Object.assign(Object.create(BuiltinAgentSessionEngine.prototype), {
      getModelRuntime: vi.fn(async () => ({ completeSimple: errorComplete })),
      resolveModelSelection: vi.fn(() => ({ model: { id: 'test-model', maxTokens: 4096 }, profileId: 'p1' })),
    });
    await expect(
      errorEngine.generateWorkbenchObject({ prompt: '总结', json_schema: schema }),
    ).rejects.toThrow('上游额度不足');
    expect(errorComplete).toHaveBeenCalledOnce();

    const retryComplete = vi
      .fn()
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: '{"title":"截断' }],
        stopReason: 'length',
      })
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: '{"title":"完整总结"}' }],
        stopReason: 'stop',
      });
    const retryEngine = Object.assign(Object.create(BuiltinAgentSessionEngine.prototype), {
      getModelRuntime: vi.fn(async () => ({ completeSimple: retryComplete })),
      resolveModelSelection: vi.fn(() => ({ model: { id: 'test-model', maxTokens: 16384 }, profileId: 'p1' })),
    });
    await expect(retryEngine.generateWorkbenchObject({ prompt: '总结', json_schema: schema })).resolves.toMatchObject({
      object: { title: '完整总结' },
      raw_text: '{"title":"完整总结"}',
      model_id: 'test-model',
    });
    expect(retryComplete).toHaveBeenCalledTimes(2);
    expect(retryComplete.mock.calls[0][2]).toMatchObject({ maxTokens: 8192 });
    expect(retryComplete.mock.calls[1][2]).toMatchObject({ maxTokens: 16384 });
  });

  it('passes multimodal image blocks on initial and retry calls and rejects non-vision models in generateWorkbenchObject', async () => {
    const schema = {
      type: 'object',
      properties: { caption: { type: 'string' } },
    };

    const textOnlyComplete = vi.fn();
    const textOnlyEngine = Object.assign(Object.create(BuiltinAgentSessionEngine.prototype), {
      getModelRuntime: vi.fn(async () => ({ completeSimple: textOnlyComplete })),
      resolveModelSelection: vi.fn(() => ({
        model: { id: 'text-only-model', name: 'Text Only', maxTokens: 4096, input: ['text'] },
        profileId: 'p-text',
      })),
    });

    await expect(
      textOnlyEngine.generateWorkbenchObject({
        prompt: '描述这张图',
        json_schema: schema,
        images: [{ mimeType: 'image/png', data: 'iVBORw0KGgo=' }],
      }),
    ).rejects.toMatchObject({
      code: 'model_image_input_unsupported',
    });
    expect(textOnlyComplete).not.toHaveBeenCalled();

    const visionComplete = vi
      .fn()
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: '{"caption":"未闭合' }],
        stopReason: 'length',
      })
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: '{"caption":"一只橘猫"}' }],
        stopReason: 'stop',
      });
    const visionEngine = Object.assign(Object.create(BuiltinAgentSessionEngine.prototype), {
      getModelRuntime: vi.fn(async () => ({ completeSimple: visionComplete })),
      resolveModelSelection: vi.fn(() => ({
        model: { id: 'deepseek-v4.1', name: 'DeepSeek-V4.1', maxTokens: 8192, input: ['text', 'image'] },
        profileId: 'p-vision',
      })),
    });

    await expect(
      visionEngine.generateWorkbenchObject({
        prompt: '描述这张图',
        json_schema: schema,
        images: [{ mimeType: 'image/png', data: 'iVBORw0KGgo=' }],
      }),
    ).resolves.toMatchObject({
      object: { caption: '一只橘猫' },
      raw_text: '{"caption":"一只橘猫"}',
      model_id: 'deepseek-v4.1',
    });

    expect(visionComplete).toHaveBeenCalledTimes(2);
    expect(visionComplete.mock.calls[0][1].messages[0].content).toEqual([
      { type: 'text', text: '描述这张图' },
      { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
    ]);
    expect(visionComplete.mock.calls[1][1].messages[0].content).toEqual([
      { type: 'text', text: expect.stringContaining('描述这张图') },
      { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png' },
    ]);

    // Free-text mode (json_schema omitted) + thinking level forwarding + reasoning/usage output
    const textComplete = vi.fn().mockResolvedValueOnce({
      content: [
        { type: 'thinking', thinking: '先观察图片中的猫。' },
        { type: 'text', text: '图里是一只正在打盹的橘猫。' },
      ],
      stopReason: 'stop',
      usage: { input: 100, cacheRead: 20, output: 18, totalTokens: 138 },
    });
    const textEngine = Object.assign(Object.create(BuiltinAgentSessionEngine.prototype), {
      getModelRuntime: vi.fn(async () => ({ completeSimple: textComplete })),
      resolveModelSelection: vi.fn(() => ({
        model: {
          id: 'deepseek-v4.1',
          name: 'DeepSeek-V4.1',
          maxTokens: 8192,
          reasoning: true,
          input: ['text', 'image'],
        },
        profileId: 'p-vision',
      })),
    });

    await expect(
      textEngine.generateWorkbenchObject({
        prompt: '描述这张图',
        thinking: 'high',
        max_tokens: 1024,
        images: [{ mimeType: 'image/png', data: 'iVBORw0KGgo=' }],
      }),
    ).resolves.toEqual({
      text: '图里是一只正在打盹的橘猫。',
      raw_text: '图里是一只正在打盹的橘猫。',
      reasoning: '先观察图片中的猫。',
      usage: { prompt_tokens: 120, completion_tokens: 18, total_tokens: 138 },
      model_id: 'deepseek-v4.1',
      finish_reason: 'stop',
    });
    expect(textComplete).toHaveBeenCalledTimes(1);
    expect(textComplete.mock.calls[0][2]).toMatchObject({
      maxTokens: 1024,
      reasoning: 'high',
    });
  });

  it('omits tombstoned assistant error entries removed via context_edit (replacement: null) from getSession', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-session-context-edit-'));
    try {
      const dataPath = join(root, 'data');
      const workspaceDir = join(root, 'workspace');
      await mkdir(workspaceDir, { recursive: true });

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
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: 'workbench-build:app-retry',
        cwd: workspaceDir,
      });
      const openSessionManager = Reflect.get(engine, 'openSessionManager').bind(engine) as (
        record: unknown,
        sessionId: string,
      ) => Promise<SessionManager>;
      const record = Reflect.get(engine, 'requireContext').call(
        engine,
        'builtin.workbench',
        'workbench-build:app-retry',
      );
      const sm = await openSessionManager(record, opened.session_id);
      const ghostUserEntryId = sm.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: '被删除的用户消息' }],
        timestamp: Date.now() - 6000,
      } as never);
      sm.appendContextEdit(ghostUserEntryId, null);
      sm.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: '加个导出功能' }],
        timestamp: Date.now() - 5000,
      } as never);
      const errorEntryId = sm.appendMessage({
        role: 'assistant',
        content: [],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'error',
        errorMessage: 'Connection error.: fetch failed (host_service_failed)',
        timestamp: Date.now() - 4000,
      } as never);
      sm.appendContextEdit(errorEntryId, null);
      sm.appendMessage({
        role: 'assistant',
        content: [{ type: 'text', text: '已完成导出功能。' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 10, output: 12, cacheRead: 0, cacheWrite: 0, totalTokens: 22, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now() - 1000,
      } as never);

      const session = await engine.getSession({
        owner_id: 'builtin.workbench',
        context_id: 'workbench-build:app-retry',
        session_id: opened.session_id,
      });
      expect(
        session.messages.map((m) => ({ role: m.role, text: m.text, error: m.error, turn_id: m.turn_id })),
      ).toEqual([
        { role: 'user', text: '加个导出功能', error: undefined, turn_id: 'turn-1' },
        { role: 'assistant', text: '已完成导出功能。', error: undefined, turn_id: 'turn-1' },
      ]);

      await engine.shutdown();
    } finally {
      await rm(root, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('defers external plugin tools on workbench-copilot, enforces one-time approval, and excludes them on workbench-build', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-wb-copilot-plugins-'));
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
          provider_plugin_id: 'org.partner.edge',
          capability_id: 'enterprise_data',
          capability_version: 1,
          capability_label: 'Edge 数据',
          method: 'query_dataset',
          method_label: 'query_dataset',
          tool_name: 'query_dataset',
          description: 'Query dataset',
          risk: 'read' as const,
          annotations: { 'agent.tool': true },
          input_schema: { type: 'object', properties: { datasetId: { type: 'string' } } },
        },
        {
          provider_plugin_id: 'com.motusai.seed.email',
          capability_id: 'mail',
          capability_version: 1,
          capability_label: '企业邮箱',
          method: 'search',
          method_label: 'search',
          tool_name: 'mail_search',
          display_name: '搜索邮件',
          description: 'Search emails',
          risk: 'read' as const,
          annotations: { 'agent.tool': true },
          input_schema: { type: 'object', properties: { q: { type: 'string' } } },
        },
        {
          provider_plugin_id: 'com.motusai.seed.email',
          capability_id: 'mail',
          capability_version: 1,
          capability_label: '企业邮箱',
          method: 'send',
          method_label: 'send',
          tool_name: 'mail_send',
          display_name_localized: { en_US: 'Send Email', zh_Hans: '发送邮件' },
          description: 'Send email',
          risk: 'write' as const,
          annotations: { 'agent.tool': true },
          input_schema: { type: 'object', properties: { to: { type: 'string' } }, required: ['to'] },
        },
      ];

      const invocations: Array<{ method: string; approval?: unknown; auth_id?: string }> = [];
      const runEvents: Array<{ type: string; payload: Record<string, unknown> }> = [];
      const invokeWorkbench = vi.fn(async (op: { type: string }) => {
        if (op.type === 'app.inspect') {
          return { manifest: { activeAppId: 'app-1', apps: [{ id: 'app-1', name: '排产看板' }] }, app: { appId: 'app-1', files: {} } };
        }
        if (op.type === 'copilot.state.get') {
          return { actions: [], context: {}, copilot: null };
        }
        return {};
      });

      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => descriptors,
        async (call) => {
          invocations.push({ method: call.method, approval: call.approval, auth_id: call.auth_id });
          return { ok: true, method: call.method };
        },
        invokeWorkbench,
        (_ownerId, _ctxId, _sessId, _runId, event) => {
          runEvents.push({ type: event.type, payload: event.payload });
        },
      );
      await engine.initialize();

      const copilotOpened = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: 'workbench-copilot:app-1',
        cwd: dataPath,
      });
      const buildOpened = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: 'workbench-build:app-1',
        cwd: dataPath,
      });

      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"跨插件发送邮件"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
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

      const observedToolSets: string[][] = [];
      let turn = 0;
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        turn += 1;
        observedToolSets.push(extractDeclaredToolNames(context.messages));
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          let content: Array<Record<string, unknown>>;
          let stopReason: 'toolUse' | 'stop' = 'toolUse';
          if (turn === 1) {
            content = [{ type: 'toolCall', id: 'tc-load', name: 'tool_search', arguments: { query: 'mail search send' } }];
          } else if (turn === 2) {
            content = [{ type: 'toolCall', id: 'tc-search', name: 'mail_search', arguments: { q: '排产异常' } }];
          } else if (turn === 3) {
            content = [{ type: 'toolCall', id: 'tc-send', name: 'mail_send', arguments: { to: 'lead@example.com' } }];
          } else {
            content = [{ type: 'text', text: '邮件已发送。' }];
            stopReason = 'stop';
          }
          const finalMsg = {
            role: 'assistant' as const,
            content,
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason,
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: stopReason, message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const submitted = await engine.submitMessage({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: copilotOpened.context_id,
        session_id: copilotOpened.session_id,
        text: '查下邮件并发送异常通知',
        auth_id: 'workbench-host:test-1',
        approval_mode: 'request_approval',
        cwd: dataPath,
      });

      await vi.waitFor(() => {
        expect(engine.getRun('builtin.workbench', submitted.run_id).pending_capability_approval?.method).toBe('send');
      });

      expect(observedToolSets[0]).toContain('query_dataset');
      expect(observedToolSets[0]).toContain('tool_search');
      expect(observedToolSets[0]).not.toContain('mail_search');
      expect(observedToolSets[0]).not.toContain('mail_send');

      expect(observedToolSets[1]).toContain('mail_search');
      expect(observedToolSets[1]).toContain('mail_send');
      expect(invocations.map((item) => item.method)).toEqual(['search']);

      const pendingApproval = engine.getRun('builtin.workbench', submitted.run_id).pending_capability_approval!;
      expect(pendingApproval.display_name).toEqual({ en_US: 'Send Email', zh_Hans: '发送邮件' });
      await engine.respondCapabilityApproval({
        owner_id: 'builtin.workbench',
        run_id: submitted.run_id,
        approval_id: pendingApproval.id,
        auth_id: 'workbench-host:test-1',
        allowed: true,
      });

      const finished = await engine.waitForRun('builtin.workbench', submitted.run_id, 5_000);
      expect(finished.status).toBe('completed');
      expect(invocations).toHaveLength(2);
      expect(invocations[1]).toMatchObject({
        method: 'send',
        auth_id: 'workbench-host:test-1',
        approval: { id: pendingApproval.id, auth_id: 'workbench-host:test-1', method: 'send' },
      });
      expect(runEvents.some((e) => e.type === 'approval.changed')).toBe(true);

      // Verify deny path cancels write invocation and returns denial error to the model
      turn = 0;
      invocations.length = 0;
      const denyToolMessages: unknown[] = [];
      streamSpy.mockImplementation((model, context) => {
        turn += 1;
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          let content: Array<Record<string, unknown>>;
          let stopReason: 'toolUse' | 'stop' = 'toolUse';
          if (turn === 1) {
            content = [{ type: 'toolCall', id: 'tc-load-deny', name: 'tool_search', arguments: { query: 'mail send' } }];
          } else if (turn === 2) {
            content = [{ type: 'toolCall', id: 'tc-send-deny', name: 'mail_send', arguments: { to: 'lead@example.com' } }];
          } else {
            denyToolMessages.push(...context.messages.filter((m) => m.role === 'toolResult'));
            content = [{ type: 'text', text: '已取消发送邮件。' }];
            stopReason = 'stop';
          }
          const finalMsg = {
            role: 'assistant' as const,
            content,
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason,
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: stopReason, message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const denyRun = await engine.submitMessage({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: copilotOpened.context_id,
        session_id: copilotOpened.session_id,
        text: '再次发一封邮件',
        auth_id: 'workbench-host:test-1',
        approval_mode: 'request_approval',
        cwd: dataPath,
      });

      await vi.waitFor(() => {
        expect(engine.getRun('builtin.workbench', denyRun.run_id).pending_capability_approval?.method).toBe('send');
      });
      const denyApprovalId = engine.getRun('builtin.workbench', denyRun.run_id).pending_capability_approval!.id;
      await engine.respondCapabilityApproval({
        owner_id: 'builtin.workbench',
        run_id: denyRun.run_id,
        approval_id: denyApprovalId,
        auth_id: 'workbench-host:test-1',
        allowed: false,
      });
      const denyFinished = await engine.waitForRun('builtin.workbench', denyRun.run_id, 5_000);
      expect(denyFinished.status).toBe('completed');
      expect(invocations).toHaveLength(0);
      expect(JSON.stringify(denyToolMessages)).toContain('denied this capability call');

      // Verify workbench-build still keeps strict whitelist without tool_search or external mail plugin
      turn = 0;
      observedToolSets.length = 0;
      streamSpy.mockImplementation((model, context) => {
        observedToolSets.push(extractDeclaredToolNames(context.messages));
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const finalMsg = {
            role: 'assistant' as const,
            content: [{ type: 'text', text: '仅展示工作台核心工具。' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: 'stop' as const,
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: 'stop', message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const buildRun = await engine.submitMessage({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: buildOpened.context_id,
        session_id: buildOpened.session_id,
        text: '调整页面标题',
        cwd: dataPath,
      });
      await engine.waitForRun('builtin.workbench', buildRun.run_id, 5_000);
      expect(observedToolSets[0]).toContain('query_dataset');
      expect(observedToolSets[0]).not.toContain('tool_search');
      expect(observedToolSets[0]).not.toContain('mail_search');
      expect(observedToolSets[0]).not.toContain('mail_send');

      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('enforces one-time approval on resumed workbench-copilot runs after answering a question', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-wb-copilot-resume-approval-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'oai',
          profiles: [{ id: 'oai', provider: 'openai', model: 'gpt-4o', api_key: 'sk-oai' }],
        },
        [],
      );
      const memory = new BuiltinMemoryStore(join(dataPath, 'memory', 'state.json'));
      await memory.initialize('off');
      const skills = new BuiltinSkillRegistry(dataPath);
      await skills.initialize();
      const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });

      const descriptors: DynamicAgentToolDescriptor[] = [
        {
          provider_plugin_id: 'builtin.terminal',
          capability_id: 'terminal',
          capability_version: 1,
          capability_label: '终端',
          method: 'run_bash_command',
          method_label: 'run_bash_command',
          tool_name: 'run_bash_command',
          display_name_localized: { en_US: 'Run Bash command', zh_Hans: '执行 Bash 命令' },
          description: 'Run bash command',
          risk: 'control',
          input_schema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
          annotations: { 'agent.tool': true },
        },
      ];

      const invocations: Array<{ method: string; approval?: unknown; auth_id?: string }> = [];
      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => descriptors,
        async (call) => {
          invocations.push({ method: call.method, approval: call.approval, auth_id: call.auth_id });
          return { output: 'ok', exit_code: 0 };
        },
        vi.fn(async () => ({})),
        vi.fn(),
      );
      await engine.initialize();

      const opened = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: 'workbench-copilot:app-1',
        cwd: dataPath,
      });

      const stateRaw = await readFile(join(dataPath, 'builtin-sessions-state.json'), 'utf8');
      const state = JSON.parse(stateRaw) as {
        contexts: Array<{ context_id: string; session_files: Record<string, string> }>;
      };
      const sessionFile = state.contexts.find((c) => c.context_id === opened.context_id)?.session_files[opened.session_id];
      expect(sessionFile).toBeTruthy();
      const manager = SessionManager.open(sessionFile!, dirname(sessionFile!));
      const baseTs = Date.now();
      manager.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: '帮我查系统信息' }],
        timestamp: baseTs,
      } as Parameters<SessionManager['appendMessage']>[0]);
      manager.appendMessage({
        role: 'assistant',
        content: [
          {
            type: 'toolCall',
            id: 'tc-ask-copilot',
            name: 'ask_user',
            arguments: {
              questions: [{ id: 'q1', question: '确认要检查什么？', options: [{ label: '系统版本' }, { label: '磁盘空间' }] }],
            },
          },
        ],
        api: 'openai-responses',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'toolUse',
        timestamp: baseTs + 10,
      } as Parameters<SessionManager['appendMessage']>[0]);
      await engine.shutdown();

      const engine2 = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => descriptors,
        async (call) => {
          invocations.push({ method: call.method, approval: call.approval, auth_id: call.auth_id });
          return { output: 'ok', exit_code: 0 };
        },
        vi.fn(async () => ({})),
        vi.fn(),
      );
      await engine2.initialize();

      const titleSpy2 = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"恢复测试"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });
      let turn = 0;
      const streamSpy2 = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model) => {
        turn += 1;
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          let content: Array<Record<string, unknown>>;
          let stopReason: 'toolUse' | 'stop' = 'toolUse';
          if (turn === 1) {
            content = [{ type: 'toolCall', id: 'tc-load-bash', name: 'tool_search', arguments: { query: 'bash command' } }];
          } else if (turn === 2) {
            content = [{ type: 'toolCall', id: 'tc-bash', name: 'run_bash_command', arguments: { command: 'sw_vers' } }];
          } else {
            content = [{ type: 'text', text: '已执行。' }];
            stopReason = 'stop';
          }
          const finalMsg = {
            role: 'assistant' as const,
            content,
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason,
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: stopReason, message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const resumedSession = await engine2.getSession({
        owner_id: 'builtin.workbench',
        context_id: opened.context_id,
        session_id: opened.session_id,
      });
      const pendingQ = resumedSession.pending_question!;
      const answered = await engine2.answerRunQuestion({
        owner_id: 'builtin.workbench',
        run_id: pendingQ.run_id,
        question_id: pendingQ.question_id,
        answers: [{ id: 'q1', answers: ['系统版本'] }],
        auth_id: 'workbench-host:test-after',
      });
      expect(answered.resumed_run_id).toBeTruthy();

      await vi.waitFor(() => {
        expect(engine2.getRun('builtin.workbench', answered.resumed_run_id!).pending_capability_approval?.method).toBe(
          'run_bash_command',
        );
      });
      const approval = engine2.getRun('builtin.workbench', answered.resumed_run_id!).pending_capability_approval!;
      await engine2.respondCapabilityApproval({
        owner_id: 'builtin.workbench',
        run_id: answered.resumed_run_id!,
        approval_id: approval.id,
        auth_id: 'workbench-host:test-after',
        allowed: true,
      });
      const completed = await engine2.waitForRun('builtin.workbench', answered.resumed_run_id!, 5_000);
      expect(completed.status).toBe('completed');
      expect(invocations).toHaveLength(1);
      expect(invocations[0]).toMatchObject({
        method: 'run_bash_command',
        auth_id: 'workbench-host:test-after',
        approval: { id: approval.id, auth_id: 'workbench-host:test-after', method: 'run_bash_command' },
      });

      streamSpy2.mockRestore();
      titleSpy2.mockRestore();
      await engine2.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('auto-approves write tools while guarding control tools under auto_write, auto-approves both under full_access, and preserves approval_mode across resume', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-wb-copilot-3mode-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'oai',
          profiles: [{ id: 'oai', provider: 'openai', model: 'gpt-4o', api_key: 'sk-oai' }],
        },
        [],
      );
      const memory = new BuiltinMemoryStore(join(dataPath, 'memory', 'state.json'));
      await memory.initialize('off');
      const skills = new BuiltinSkillRegistry(dataPath);
      await skills.initialize();
      const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });

      const descriptors: DynamicAgentToolDescriptor[] = [
        {
          provider_plugin_id: 'com.acme.crm',
          capability_id: 'crm_records',
          capability_version: 1,
          capability_label: 'CRM',
          method: 'upsert_lead',
          method_label: '更新线索',
          tool_name: 'crm_upsert_lead',
          display_name_localized: { en_US: 'Upsert lead', zh_Hans: '更新线索' },
          description: 'Write CRM lead',
          risk: 'write',
          input_schema: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
          annotations: { 'agent.tool': true },
        },
        {
          provider_plugin_id: 'builtin.terminal',
          capability_id: 'terminal',
          capability_version: 1,
          capability_label: '终端',
          method: 'run_bash_command',
          method_label: 'run_bash_command',
          tool_name: 'run_bash_command',
          display_name_localized: { en_US: 'Run Bash command', zh_Hans: '执行 Bash 命令' },
          description: 'Run bash command',
          risk: 'control',
          input_schema: { type: 'object', properties: { command: { type: 'string' } }, required: ['command'] },
          annotations: { 'agent.tool': true },
        },
      ];

      const invocations: Array<{ method: string; approval?: unknown }> = [];
      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => descriptors,
        async (call) => {
          invocations.push({ method: call.method, approval: call.approval });
          return { ok: true };
        },
        vi.fn(async () => ({})),
        vi.fn(),
      );
      await engine.initialize();

      const opened = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: 'workbench-copilot:app-3mode',
        cwd: dataPath,
      });

      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"三档授权测试"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });

      // 1) auto_write: write tool runs immediately without prompting; control tool pauses for approval
      let turn = 0;
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model) => {
        turn += 1;
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          let content: Array<Record<string, unknown>>;
          let stopReason: 'toolUse' | 'stop' = 'toolUse';
          if (turn === 1) {
            content = [{ type: 'toolCall', id: 'tc-load', name: 'tool_search', arguments: { query: 'crm lead bash command' } }];
          } else if (turn === 2) {
            content = [{ type: 'toolCall', id: 'tc-write', name: 'crm_upsert_lead', arguments: { id: 'lead-1' } }];
          } else if (turn === 3) {
            content = [{ type: 'toolCall', id: 'tc-ctrl', name: 'run_bash_command', arguments: { command: 'whoami' } }];
          } else {
            content = [{ type: 'text', text: '全部完成。' }];
            stopReason = 'stop';
          }
          const finalMsg = {
            role: 'assistant' as const,
            content,
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason,
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: stopReason, message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const autoWriteRun = await engine.submitMessage({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: opened.context_id,
        session_id: opened.session_id,
        text: '先写线索再跑命令',
        auth_id: 'workbench-host:test-3mode',
        approval_mode: 'auto_write',
        cwd: dataPath,
      });

      await vi.waitFor(() => {
        expect(invocations).toHaveLength(1);
        expect(invocations[0]?.method).toBe('upsert_lead');
        expect(engine.getRun('builtin.workbench', autoWriteRun.run_id).pending_capability_approval?.method).toBe('run_bash_command');
      });

      const ctrlApproval = engine.getRun('builtin.workbench', autoWriteRun.run_id).pending_capability_approval!;
      await engine.respondCapabilityApproval({
        owner_id: 'builtin.workbench',
        run_id: autoWriteRun.run_id,
        approval_id: ctrlApproval.id,
        auth_id: 'workbench-host:test-3mode',
        allowed: true,
      });
      const autoWriteCompleted = await engine.waitForRun('builtin.workbench', autoWriteRun.run_id, 5_000);
      expect(autoWriteCompleted.status).toBe('completed');
      expect(invocations.map((entry) => entry.method)).toEqual(['upsert_lead', 'run_bash_command']);

      // 2) full_access: both write and control run immediately without prompting
      invocations.length = 0;
      turn = 0;
      const fullAccessRun = await engine.submitMessage({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: opened.context_id,
        session_id: opened.session_id,
        text: '完全放行执行一次',
        auth_id: 'workbench-host:test-3mode',
        approval_mode: 'full_access',
        cwd: dataPath,
      });
      const fullCompleted = await engine.waitForRun('builtin.workbench', fullAccessRun.run_id, 5_000);
      expect(fullCompleted.status).toBe('completed');
      expect(invocations.map((entry) => entry.method)).toEqual(['upsert_lead', 'run_bash_command']);

      // 3) answerRunQuestion preserves explicit approval_mode='full_access' across resume
      await engine.shutdown();
      const engine2 = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => descriptors,
        async (call) => {
          invocations.push({ method: call.method, approval: call.approval });
          return { ok: true };
        },
        vi.fn(async () => ({})),
        vi.fn(),
      );
      await engine2.initialize();
      const stateRaw = await readFile(join(dataPath, 'builtin-sessions-state.json'), 'utf8');
      const state = JSON.parse(stateRaw) as {
        contexts: Array<{ context_id: string; session_files: Record<string, string> }>;
      };
      const sessionFile = state.contexts.find((c) => c.context_id === opened.context_id)?.session_files[opened.session_id];
      const manager = SessionManager.open(sessionFile!, dirname(sessionFile!));
      const ts = Date.now();
      manager.appendMessage({
        role: 'assistant',
        content: [
          {
            type: 'toolCall',
            id: 'tc-ask-resume-mode',
            name: 'ask_user',
            arguments: { questions: [{ id: 'q1', question: '继续？', options: [{ label: '是' }, { label: '否' }] }] },
          },
        ],
        api: 'openai-responses',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'toolUse',
        timestamp: ts,
      } as Parameters<SessionManager['appendMessage']>[0]);
      await engine2.shutdown();

      const engine3 = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => descriptors,
        async (call) => {
          invocations.push({ method: call.method, approval: call.approval });
          return { ok: true };
        },
        vi.fn(async () => ({})),
        vi.fn(),
      );
      await engine3.initialize();
      const titleSpy3 = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"恢复放行"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });
      let resumeTurn = 0;
      const streamSpy3 = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model) => {
        resumeTurn += 1;
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const content =
            resumeTurn === 1
              ? [{ type: 'toolCall', id: 'tc-load-2', name: 'tool_search', arguments: { query: 'bash command' } }]
              : resumeTurn === 2
                ? [{ type: 'toolCall', id: 'tc-ctrl-2', name: 'run_bash_command', arguments: { command: 'pwd' } }]
                : [{ type: 'text', text: '恢复并执行完成' }];
          const stopReason: 'toolUse' | 'stop' = resumeTurn <= 2 ? 'toolUse' : 'stop';
          const finalMsg = {
            role: 'assistant' as const,
            content,
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason,
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: stopReason, message: finalMsg as never });
          stream.end();
        });
        return stream;
      });
      invocations.length = 0;
      const reopened = await engine3.getSession({
        owner_id: 'builtin.workbench',
        context_id: opened.context_id,
        session_id: opened.session_id,
      });
      const answered = await engine3.answerRunQuestion({
        owner_id: 'builtin.workbench',
        run_id: reopened.pending_question!.run_id,
        question_id: reopened.pending_question!.question_id,
        answers: [{ id: 'q1', answers: ['是'] }],
        auth_id: 'workbench-host:test-3mode',
        approval_mode: 'full_access',
      });
      const resumedDone = await engine3.waitForRun('builtin.workbench', answered.resumed_run_id!, 5_000);
      expect(resumedDone.status).toBe('completed');
      expect(invocations.map((entry) => entry.method)).toEqual(['run_bash_command']);

      streamSpy3.mockRestore();
      titleSpy3.mockRestore();
      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine3.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('omits ask_user and request_work_mode when mode is task while keeping ask_user in default/chat mode', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-task-mode-'));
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
      const skills = new BuiltinSkillRegistry(join(dataPath, 'skills'));
      await skills.initialize();
      const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });
      const descriptors = [
        {
          provider_plugin_id: 'builtin.files',
          capability_id: 'files',
          method: 'read',
          tool_name: 'read_file',
          description: 'Read local file',
          risk: 'read' as const,
          input_schema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
        },
        {
          provider_plugin_id: 'com.motusai.seed.web-search',
          capability_id: 'web',
          method: 'search',
          tool_name: 'web_search',
          description: 'Web search',
          risk: 'read' as const,
          annotations: { 'agent.chat_tool': true },
          input_schema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
        },
      ];
      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => descriptors,
        vi.fn(async () => ({})),
      );
      await engine.initialize();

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

      const seenTools: string[][] = [];
      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"任务模式测试"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        seenTools.push(extractDeclaredToolNames(context.messages));
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const finalMsg = {
            role: 'assistant' as const,
            content: [{ type: 'text' as const, text: '完成。' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: 'stop' as const,
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: 'stop', message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      const pluginSession = await engine.openSession({
        owner_id: 'com.motusai.seed.iq-protocol-generator',
        profile: 'plugin-channel',
        context_id: 'com.motusai.seed.iq-protocol-generator',
        cwd: dataPath,
      });

      const taskRun = await engine.submitMessage({
        owner_id: 'com.motusai.seed.iq-protocol-generator',
        profile: 'plugin-channel',
        context_id: 'com.motusai.seed.iq-protocol-generator',
        session_id: pluginSession.session_id,
        text: '生成 IQ 草案',
        tool_policy: 'all',
        mode: 'task',
        cwd: dataPath,
      });
      await engine.waitForRun('com.motusai.seed.iq-protocol-generator', taskRun.run_id, 5_000);
      expect(seenTools[0]).not.toContain('ask_user');
      expect(seenTools[0]).toContain('read_file');

      const chatRun = await engine.submitMessage({
        owner_id: 'com.motusai.seed.iq-protocol-generator',
        profile: 'plugin-channel',
        context_id: 'com.motusai.seed.iq-protocol-generator',
        session_id: pluginSession.session_id,
        text: '继续对话',
        tool_policy: 'all',
        mode: 'chat',
        cwd: dataPath,
      });
      await engine.waitForRun('com.motusai.seed.iq-protocol-generator', chatRun.run_id, 5_000);
      expect(seenTools[1]).toContain('ask_user');

      const generalSession = await engine.openSession({
        owner_id: 'local.general',
        profile: 'general',
        context_id: 'general-task',
        cwd: dataPath,
      });
      const generalTaskRun = await engine.submitMessage({
        owner_id: 'local.general',
        profile: 'general',
        context_id: 'general-task',
        session_id: generalSession.session_id,
        text: '执行单次任务',
        execution_mode: 'chat',
        tool_policy: 'chat',
        question_mode: 'interactive',
        mode: 'task',
        cwd: dataPath,
      });
      await engine.waitForRun('local.general', generalTaskRun.run_id, 5_000);
      expect(seenTools[2]).not.toContain('ask_user');
      expect(seenTools[2]).not.toContain('request_work_mode');

      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('excludes agent.workbench_tool=false tools in workbench-build and workbench-copilot while exposing them with full schema in general chat', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'motusai-seed-workbench-exclude-'));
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

      const querySchema = {
        type: 'object',
        additionalProperties: false,
        properties: {
          datasetId: { type: 'string' },
          query: {
            type: 'object',
            additionalProperties: false,
            properties: {
              select: { type: 'array', items: { type: 'string' } },
              filters: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    field: { type: 'string' },
                    op: { type: 'string' },
                    value: {},
                  },
                  required: ['field', 'op'],
                },
              },
              search: {
                type: 'object',
                properties: {
                  text: { type: 'string' },
                },
                required: ['text'],
              },
              limit: { type: 'integer' },
            },
          },
        },
        required: ['datasetId'],
      };

      const descriptors = [
        {
          provider_plugin_id: 'org.partner.edge',
          capability_id: 'enterprise_data',
          capability_version: 1,
          capability_label: 'Edge 数据',
          method: 'get_catalog',
          method_label: 'get_catalog',
          tool_name: 'seed_edge_catalog',
          description: 'Get Edge catalog',
          risk: 'read' as const,
          annotations: { 'agent.tool': true, 'agent.tool_name': 'seed_edge_catalog', 'agent.workbench_tool': false },
          input_schema: { type: 'object', additionalProperties: false, properties: {} },
        },
        {
          provider_plugin_id: 'org.partner.edge',
          capability_id: 'enterprise_data',
          capability_version: 1,
          capability_label: 'Edge 数据',
          method: 'query_dataset',
          method_label: 'query_dataset',
          tool_name: 'seed_edge_query',
          description: 'Query Edge dataset',
          risk: 'read' as const,
          annotations: { 'agent.tool': true, 'agent.tool_name': 'seed_edge_query' },
          input_schema: querySchema,
        },
        {
          provider_plugin_id: 'org.partner.edge',
          capability_id: 'enterprise_data',
          capability_version: 1,
          capability_label: 'Edge 数据',
          method: 'invoke_function',
          method_label: 'invoke_function',
          tool_name: 'seed_edge_invoke_function',
          description: 'Invoke Edge cloud function',
          risk: 'write' as const,
          annotations: { 'agent.tool': true, 'agent.tool_name': 'seed_edge_invoke_function' },
          input_schema: { type: 'object', properties: { functionKey: { type: 'string' } }, required: ['functionKey'] },
        },
      ];

      const invokeWorkbench = vi.fn(async (op: { type: string }) => {
        if (op.type === 'app.inspect') {
          return {
            manifest: { activeAppId: 'app-1', apps: [{ id: 'app-1', name: '灌装日报' }] },
            app: { appId: 'app-1', files: {} },
          };
        }
        if (op.type === 'copilot.state.get') {
          return { actions: [], context: {}, copilot: null };
        }
        return {};
      });

      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => descriptors,
        async () => ({ ok: true }),
        invokeWorkbench,
      );
      await engine.initialize();

      const extractDeclaredTools = (ctx: {
        messages: readonly unknown[];
        tools?: ReadonlyArray<{ name?: unknown; parameters?: unknown }>;
      }): Map<string, Record<string, unknown>> => {
        const declared = new Map<string, Record<string, unknown>>();
        for (const msg of ctx.messages) {
          if (!msg || typeof msg !== 'object') continue;
          const record = msg as {
            role?: unknown;
            toolsAdded?: Array<{ name?: unknown; parameters?: unknown }>;
            toolsRemoved?: Array<{ name?: unknown }>;
          };
          if (record.role !== 'system') continue;
          for (const added of record.toolsAdded ?? []) {
            if (typeof added?.name === 'string') {
              declared.set(
                added.name,
                added.parameters && typeof added.parameters === 'object'
                  ? (added.parameters as Record<string, unknown>)
                  : {},
              );
            }
          }
          for (const removed of record.toolsRemoved ?? []) {
            if (typeof removed?.name === 'string') declared.delete(removed.name);
          }
        }
        for (const tool of ctx.tools ?? []) {
          if (typeof tool?.name === 'string') {
            declared.set(
              tool.name,
              tool.parameters && typeof tool.parameters === 'object'
                ? (tool.parameters as Record<string, unknown>)
                : {},
            );
          }
        }
        return declared;
      };

      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"工具可见性测试"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });

      const seenDeclaredByCall: Array<Map<string, Record<string, unknown>>> = [];
      let generalSearched = false;
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        const declared = extractDeclaredTools(context);
        seenDeclaredByCall.push(declared);
        const shouldSearchInGeneral =
          !generalSearched && declared.has('tool_search') && !declared.has('workbench_query_dataset');
        if (shouldSearchInGeneral) generalSearched = true;
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const finalMsg = {
            role: 'assistant' as const,
            content: shouldSearchInGeneral
              ? [
                  {
                    type: 'toolCall' as const,
                    id: 'tc-search-edge',
                    name: 'tool_search',
                    arguments: { query: 'seed_edge', limit: 10 },
                  },
                ]
              : [{ type: 'text' as const, text: '完成。' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: shouldSearchInGeneral ? ('toolUse' as const) : ('stop' as const),
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: finalMsg as never });
          stream.push({ type: 'done', reason: shouldSearchInGeneral ? 'toolUse' : 'stop', message: finalMsg as never });
          stream.end();
        });
        return stream;
      });

      // 1. workbench-build
      const buildSession = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: 'workbench-build:app-1',
        cwd: dataPath,
      });
      const buildRun = await engine.submitMessage({
        owner_id: 'builtin.workbench',
        profile: 'workbench-build',
        context_id: buildSession.context_id,
        session_id: buildSession.session_id,
        text: '调整工作台',
        cwd: dataPath,
      });
      await engine.waitForRun('builtin.workbench', buildRun.run_id, 5_000);

      // 2. workbench-copilot
      const copilotSession = await engine.openSession({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: 'workbench-copilot:app-1',
        cwd: dataPath,
      });
      const copilotRun = await engine.submitMessage({
        owner_id: 'builtin.workbench',
        profile: 'workbench-copilot',
        context_id: copilotSession.context_id,
        session_id: copilotSession.session_id,
        text: '查 MO5905A159',
        cwd: dataPath,
      });
      await engine.waitForRun('builtin.workbench', copilotRun.run_id, 5_000);

      // 3. general chat (work execution mode)
      const generalSession = await engine.openSession({
        owner_id: 'local.general',
        profile: 'general',
        context_id: 'general-chat-edge',
        cwd: dataPath,
      });
      const generalRun = await engine.submitMessage({
        owner_id: 'local.general',
        profile: 'general',
        context_id: generalSession.context_id,
        session_id: generalSession.session_id,
        text: '在对话里查询企业表 MO5905A159',
        execution_mode: 'work',
        tool_policy: 'default',
        cwd: dataPath,
      });
      await engine.waitForRun('local.general', generalRun.run_id, 5_000);

      expect(seenDeclaredByCall).toHaveLength(4);

      const buildTools = seenDeclaredByCall[0]!;
      expect(buildTools.has('workbench_preview_dataset')).toBe(true);
      expect(buildTools.has('seed_edge_query')).toBe(true);
      expect(buildTools.has('seed_edge_invoke_function')).toBe(true);
      expect(buildTools.has('seed_edge_catalog')).toBe(false);
      const buildEdgeQueryParams = buildTools.get('seed_edge_query') as {
        properties?: {
          query?: {
            additionalProperties?: boolean;
            properties?: Record<string, unknown>;
          };
        };
      };
      expect(buildEdgeQueryParams?.properties?.query?.additionalProperties).toBe(false);
      expect(Object.keys(buildEdgeQueryParams?.properties?.query?.properties ?? {})).toEqual(
        expect.arrayContaining(['select', 'filters', 'search', 'limit']),
      );

      const copilotTools = seenDeclaredByCall[1]!;
      expect(copilotTools.has('workbench_query_dataset')).toBe(true);
      expect(copilotTools.has('workbench_preview_dataset')).toBe(true);
      expect(copilotTools.has('seed_edge_query')).toBe(true);
      expect(copilotTools.has('seed_edge_invoke_function')).toBe(true);
      expect(copilotTools.has('seed_edge_catalog')).toBe(false);

      const generalTurn1Tools = seenDeclaredByCall[2]!;
      expect(generalTurn1Tools.has('tool_search')).toBe(true);
      expect(generalTurn1Tools.has('seed_edge_query')).toBe(false);
      expect(generalTurn1Tools.has('seed_edge_catalog')).toBe(false);
      expect(generalTurn1Tools.has('seed_edge_invoke_function')).toBe(false);

      const generalTools = seenDeclaredByCall[3]!;
      expect(generalTools.has('seed_edge_query')).toBe(true);
      expect(generalTools.has('seed_edge_catalog')).toBe(true);
      expect(generalTools.has('seed_edge_invoke_function')).toBe(true);

      const edgeQueryParams = generalTools.get('seed_edge_query') as {
        properties?: {
          query?: {
            additionalProperties?: boolean;
            properties?: Record<string, unknown>;
          };
        };
      };
      expect(edgeQueryParams?.properties?.query?.additionalProperties).toBe(false);
      expect(Object.keys(edgeQueryParams?.properties?.query?.properties ?? {})).toEqual(
        expect.arrayContaining(['select', 'filters', 'search', 'limit']),
      );

      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('enforces full_source vs data_and_api_only workbench reference formatting across build and copilot modes', () => {
    const attachments = [
      {
        kind: 'workbench',
        source: 'local',
        refId: 'local:epl-plan',
        appId: 'epl-plan',
        name: 'EPL 排产',
        description: '排产工作台',
        permission: 'owner',
        access: 'full_source',
        datasets: ['epl_loadchart'],
        fileList: ['App.tsx', 'meta.json'],
        fileStats: { 'App.tsx': { lines: 120, chars: 3400 } },
        managedCollections: [
          {
            key: 'wb_epl.orders',
            displayName: '排产明细',
            readOnly: false,
            fields: [{ name: 'order_no', type: 'string' }],
          },
        ],
        cloudFunctions: [
          {
            key: 'wb_epl.run_plan',
            name: '自动排产',
            endpoints: ['run'],
          },
        ],
      },
      {
        kind: 'workbench',
        source: 'cloud',
        refId: 'cloud:wb-ro',
        cloudWorkbenchId: 'wb-ro',
        name: '只读财报',
        permission: 'view_only',
        access: 'data_and_api_only',
        datasets: ['fin_summary'],
        fileList: ['Secret.tsx'],
      },
    ];

    const buildPayload = buildPromptAttachmentsPayload('融合这两个', attachments, '', true, 'build');
    expect(buildPayload.effectiveText).toContain('[Referenced workbenches');
    expect(buildPayload.effectiveText).toContain('App.tsx (120L/3400c)');
    expect(buildPayload.effectiveText).toContain('wb_epl.orders');
    expect(buildPayload.effectiveText).toContain('wb_epl.run_plan');
    expect(buildPayload.effectiveText).not.toContain('Secret.tsx');
    expect(buildPayload.effectiveText).toContain('source_access: forbidden (view_only share)');

    const copilotPayload = buildPromptAttachmentsPayload('查一下数据', attachments, '', true, 'copilot');
    expect(copilotPayload.effectiveText).toContain('Skills / Data & API Capability Bundles');
    expect(copilotPayload.effectiveText).not.toContain('App.tsx');
    expect(copilotPayload.effectiveText).not.toContain('source_read_hint');
    expect(copilotPayload.effectiveText).toContain('workbench_query_local_table');

    const attachmentsWithProvider = [
      {
        ...attachments[0],
        providerPluginId: 'com.motusai.seed.edge.org-ed8f512e',
      },
    ];
    const copilotScopesWithProvider = extractWorkbenchReferenceScopes(attachmentsWithProvider, 'copilot');
    expect(copilotScopesWithProvider).toEqual([
      expect.objectContaining({
        refId: 'local:epl-plan',
        providerPluginId: 'com.motusai.seed.edge.org-ed8f512e',
        datasets: ['epl_loadchart'],
        managedCollectionKeys: ['wb_epl.orders'],
        access: 'data_and_api_only',
      }),
    ]);
    const providerPayload = buildPromptAttachmentsPayload('查数', attachmentsWithProvider, '', true, 'copilot');
    expect(providerPayload.effectiveText).toContain('provider_plugin_id="com.motusai.seed.edge.org-ed8f512e"');
    expect(providerPayload.effectiveText).toContain('workbench_query_dataset');
    expect(providerPayload.effectiveText).toContain('omit `appId`');

    const copilotScopes = extractWorkbenchReferenceScopes(attachments, 'copilot');
    expect(copilotScopes.every((item) => item.access === 'data_and_api_only')).toBe(true);
    expect(extractReferencedDatasetIds(attachments)).toEqual(['epl_loadchart', 'fin_summary']);

    // When > 3 workbenches are referenced simultaneously, compact per-workbench budgets kick in
    const fiveWorkbenches = Array.from({ length: 5 }, (_, idx) => ({
      kind: 'workbench',
      source: 'local',
      refId: `local:app-${idx}`,
      appId: `app-${idx}`,
      name: `工作台${idx}`,
      permission: 'owner',
      access: 'full_source',
      agentsMd: idx === 0 ? 'A'.repeat(1200) : 'brief',
      fileList: idx === 0 ? Array.from({ length: 25 }, (__, fIdx) => `src/File${fIdx}.tsx`) : ['App.tsx'],
      managedCollections:
        idx === 0
          ? Array.from({ length: 12 }, (__, cIdx) => ({
              key: `wb_0.col_${cIdx}`,
              fields: [{ name: 'id', type: 'string' }],
            }))
          : [],
    }));
    const compactPayload = buildPromptAttachmentsPayload('融合5个模块', fiveWorkbenches, '', true, 'build');
    expect(compactPayload.effectiveText).not.toContain('A'.repeat(650));
    expect(compactPayload.effectiveText).toContain('A'.repeat(600));
    expect(compactPayload.effectiveText).toContain('src/File14.tsx');
    expect(compactPayload.effectiveText).not.toContain('src/File15.tsx');
    expect(compactPayload.effectiveText).toContain('(+10 more)');
    expect(compactPayload.effectiveText).toContain('wb_0.col_9');
    expect(compactPayload.effectiveText).not.toContain('wb_0.col_10');
    expect(compactPayload.effectiveText).toContain('(+2 more)');
  });

  it('forwards compaction events and marks run failed when length truncation cannot recover via overflow compaction', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'motusai-seed-compaction-fail-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'qwen-custom',
          profiles: [
            {
              id: 'qwen-custom',
              provider: 'openai-completions',
              model: 'custom-small-model',
              base_url: 'https://example.invalid/v1',
              api_key: 'sk-test',
              context_window: 128_000,
              max_output_tokens: 16_384,
            },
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
        async () => [],
        vi.fn(async () => ({})),
      );
      await engine.initialize();

      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"压缩测试"}' }],
        api: 'openai-completions',
        provider: 'custom-qwen-custom',
        model: 'custom-small-model',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });

      let callIndex = 0;
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model) => {
        const currentCall = ++callIndex;
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          if (currentCall === 1) {
            // Main assistant turn hits length truncation with output < maxTokens (recoverableLength = true)
            const truncatedMsg = {
              role: 'assistant' as const,
              content: [{ type: 'thinking' as const, thinking: 'Now' }],
              api: model.api,
              provider: model.provider,
              model: model.id,
              usage: { input: 100_000, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 100_001, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
              stopReason: 'length' as const,
              timestamp: Date.now(),
            };
            stream.push({ type: 'start', partial: truncatedMsg as never });
            stream.push({ type: 'done', reason: 'length', message: truncatedMsg as never });
            stream.end();
            return;
          }
          // Overflow compaction summarization call also fails with length stop
          const summaryTruncated = {
            role: 'assistant' as const,
            content: [{ type: 'text' as const, text: 'partial summary' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 100_000, output: 16_384, cacheRead: 0, cacheWrite: 0, totalTokens: 116_384, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: 'length' as const,
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: summaryTruncated as never });
          stream.push({ type: 'done', reason: 'length', message: summaryTruncated as never });
          stream.end();
        });
        return stream;
      });

      const opened = await engine.openSession({
        owner_id: 'com.motusai.seed.iq-protocol-generator',
        profile: 'plugin-channel',
        context_id: 'com.motusai.seed.iq-protocol-generator',
        cwd: dataPath,
      });

      const openSessionManager = Reflect.get(engine, 'openSessionManager').bind(engine) as (
        record: unknown,
        sessionId: string,
      ) => Promise<SessionManager>;
      const record = Reflect.get(engine, 'requireContext').call(
        engine,
        'com.motusai.seed.iq-protocol-generator',
        'com.motusai.seed.iq-protocol-generator',
      );
      const sm = await openSessionManager(record, opened.session_id);
      sm.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: '第一轮问题' }],
        timestamp: Date.now() - 40_000,
      } as never);
      sm.appendMessage({
        role: 'assistant',
        content: [{ type: 'text', text: '第一轮回复' }],
        api: 'openai-completions',
        provider: 'custom-qwen-custom',
        model: 'custom-small-model',
        usage: { input: 500, output: 100, cacheRead: 0, cacheWrite: 0, totalTokens: 600, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now() - 30_000,
      } as never);
      sm.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: '第二轮长输入：' + 'X'.repeat(50_000) }],
        timestamp: Date.now() - 20_000,
      } as never);
      sm.appendMessage({
        role: 'assistant',
        content: [{ type: 'text', text: '第二轮长回复：' + 'Y'.repeat(50_000) }],
        api: 'openai-completions',
        provider: 'custom-qwen-custom',
        model: 'custom-small-model',
        usage: { input: 1_500, output: 500, cacheRead: 0, cacheWrite: 0, totalTokens: 2_000, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now() - 10_000,
      } as never);

      const submitted = await engine.submitMessage({
        owner_id: 'com.motusai.seed.iq-protocol-generator',
        profile: 'plugin-channel',
        context_id: 'com.motusai.seed.iq-protocol-generator',
        session_id: opened.session_id,
        text: '测试超长截断',
        mode: 'task',
        cwd: dataPath,
      });

      const terminal = await engine.waitForRun('com.motusai.seed.iq-protocol-generator', submitted.run_id, 5_000);
      expect(terminal.status).toBe('failed');
      expect(terminal.error).toContain('Context overflow recovery failed');

      const eventsPage = await engine.readRunEvents({
        owner_id: 'com.motusai.seed.iq-protocol-generator',
        run_id: submitted.run_id,
        after: 0,
      });
      const eventTypes = eventsPage.events.map((event) => event.type);
      expect(eventTypes).toContain('run.compacting');
      expect(eventTypes).toContain('run.compacted');
      expect(eventTypes).toContain('run.failed');
      expect(eventTypes).not.toContain('run.completed');
      const compactedEvent = eventsPage.events.find((event) => event.type === 'run.compacted');
      expect(compactedEvent?.payload).toMatchObject({
        reason: 'overflow',
        ok: false,
        aborted: false,
      });

      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('scores multi-term Chinese queries in searchSessions and blocks unattended write actions in personal task mode', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'motusai-seed-personal-phase1-'));
    try {
      const config = normalizeBrainConfig(
        {
          default_profile_id: 'qwen-custom',
          profiles: [
            {
              id: 'qwen-custom',
              provider: 'openai-completions',
              model: 'custom-small-model',
              base_url: 'https://example.invalid/v1',
              api_key: 'sk-test',
              context_window: 128_000,
              max_output_tokens: 4096,
            },
          ],
        },
        [],
      );
      const memory = new BuiltinMemoryStore(join(dataPath, 'memory', 'state.json'));
      await memory.initialize('manual');
      const skills = new BuiltinSkillRegistry(dataPath);
      await skills.initialize();
      const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });
      const invokePersonal = vi.fn(async () => ({ ok: true }));

      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => [],
        vi.fn(async () => ({})),
        undefined,
        undefined,
        undefined,
        undefined,
        invokePersonal,
      );
      await engine.initialize();

      const openSessionManager = Reflect.get(engine, 'openSessionManager').bind(engine) as (
        record: unknown,
        sessionId: string,
      ) => Promise<SessionManager>;

      // Create two personal:home sessions and verify multi-term Chinese ranking
      const s1 = await engine.openSession({
        owner_id: 'builtin.personal',
        profile: 'personal',
        context_id: 'personal:home',
        create_new: true,
        cwd: dataPath,
      });
      const record = Reflect.get(engine, 'requireContext').call(engine, 'builtin.personal', 'personal:home');
      const sm1 = await openSessionManager(record, s1.session_id);
      sm1.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: '今天先看一眼生产交期概览' }],
        timestamp: Date.now() - 20_000,
      } as never);

      const s2 = await engine.openSession({
        owner_id: 'builtin.personal',
        profile: 'personal',
        context_id: 'personal:home',
        create_new: true,
        cwd: dataPath,
      });
      const sm2 = await openSessionManager(record, s2.session_id);
      sm2.appendMessage({
        role: 'user',
        content: [{ type: 'text', text: '客户华东重工的 MO-26042 交期已经逾期三天' }],
        timestamp: Date.now() - 10_000,
      } as never);

      const searchRes = await engine.searchSessions({
        owner_id: 'builtin.personal',
        context_id: 'personal:home',
        query: '交期 华东重工',
      });
      expect(searchRes.results).toHaveLength(2);
      expect(searchRes.results[0]?.id).toBe(s2.session_id);
      expect(searchRes.results[0]?.snippet).toContain('华东重工');

      // Unattended personal task run (mode='task', no auth_id) must block write tools instead of silently executing them
      const autoOpened = await engine.openSession({
        owner_id: 'builtin.personal',
        profile: 'personal',
        context_id: 'personal-auto:task-1',
        create_new: true,
        cwd: dataPath,
      });

      let turn = 0;
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model) => {
        turn += 1;
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          if (turn === 1) {
            const toolCallMsg = {
              role: 'assistant' as const,
              content: [
                {
                  type: 'toolCall' as const,
                  id: 'tc-unattended-send',
                  name: 'personal_send_workmate_message',
                  arguments: { room_id: 'room-1', body: '自动群发测试' },
                },
              ],
              api: model.api,
              provider: model.provider,
              model: model.id,
              usage: { input: 50, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 70, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
              stopReason: 'toolUse' as const,
              timestamp: Date.now(),
            };
            stream.push({ type: 'start', partial: toolCallMsg as never });
            stream.push({ type: 'done', reason: 'toolUse', message: toolCallMsg as never });
            stream.end();
            return;
          }
          const doneMsg = {
            role: 'assistant' as const,
            content: [{ type: 'text' as const, text: '发现异常，建议由你确认后发往搭子群。' }],
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 80, output: 20, cacheRead: 0, cacheWrite: 0, totalTokens: 100, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: 'stop' as const,
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: doneMsg as never });
          stream.push({ type: 'done', reason: 'stop', message: doneMsg as never });
          stream.end();
        });
        return stream;
      });

      const submitted = await engine.submitMessage({
        owner_id: 'builtin.personal',
        profile: 'personal',
        context_id: autoOpened.context_id,
        session_id: autoOpened.session_id,
        mode: 'task',
        text: '巡检交期并直接通知搭子群',
        cwd: dataPath,
      });
      const terminal = await engine.waitForRun('builtin.personal', submitted.run_id, 5_000);
      expect(terminal.status).toBe('completed');
      expect(invokePersonal).not.toHaveBeenCalledWith('workmate.send_message', expect.anything(), expect.anything());

      const eventsPage = await engine.readRunEvents({
        owner_id: 'builtin.personal',
        run_id: submitted.run_id,
        after: 0,
      });
      const completedTool = eventsPage.events.find(
        (ev) => ev.type === 'tool.completed' && ev.payload?.tool_call_id === 'tc-unattended-send',
      );
      expect(completedTool?.payload?.is_error).toBe(true);

      streamSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('defers 135 third-party plugin tools behind tool_search in general work mode so turn 1 stays under 128 tools', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-general-135-tools-'));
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
        ...Array.from({ length: 135 }, (_, idx) => ({
          provider_plugin_id: 'com.example.heavy-plugin',
          capability_id: 'heavy',
          method: `action_${idx}`,
          tool_name: `heavy_tool_${idx}`,
          description: `External heavy plugin action ${idx}`,
          risk: 'read' as const,
          annotations: { 'agent.tool': true, 'agent.tool_name': `heavy_tool_${idx}` },
          input_schema: { type: 'object', properties: { id: { type: 'string' } } },
        })),
      ];
      const invoker = vi.fn(async (call) => ({ ok: true, tool: call.method }));
      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => config,
        async () => modelRuntime,
        memory,
        skills,
        vi.fn(),
        async () => descriptors,
        invoker,
      );
      await engine.initialize();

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
      let turn = 0;
      const titleSpy = vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"大量插件工具测试"}' }],
        api: 'openai-completions',
        provider: 'openai',
        model: 'gpt-4o',
        usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
        stopReason: 'stop',
        timestamp: Date.now(),
      });
      const streamSpy = vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((model, context) => {
        turn += 1;
        seenToolsPerTurn.push(extractDeclaredToolNames(context.messages));
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          const content =
            turn === 1
              ? [{ type: 'toolCall' as const, id: 'tc-search-heavy', name: 'tool_search', arguments: { query: 'heavy_tool_42', limit: 3 } }]
              : turn === 2
                ? [{ type: 'toolCall' as const, id: 'tc-call-heavy', name: 'heavy_tool_42', arguments: { id: 'abc' } }]
                : [{ type: 'text' as const, text: '完成调用。' }];
          const reason = turn <= 2 ? ('toolUse' as const) : ('stop' as const);
          const msg = {
            role: 'assistant' as const,
            content,
            api: model.api,
            provider: model.provider,
            model: model.id,
            usage: { input: 5, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 15, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
            stopReason: reason,
            timestamp: Date.now(),
          };
          stream.push({ type: 'start', partial: msg as never });
          stream.push({ type: 'done', reason, message: msg as never });
          stream.end();
        });
        return stream;
      });

      const opened = await engine.openSession({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-heavy',
        cwd: dataPath,
      });
      const submitted = await engine.submitMessage({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-heavy',
        session_id: opened.session_id,
        text: '执行重型插件动作 42',
        execution_mode: 'work',
        tool_policy: 'default',
        cwd: dataPath,
      });
      const finished = await engine.waitForRun('local.obsidian', submitted.run_id, 5_000);
      expect(finished.status).toBe('completed');

      expect(seenToolsPerTurn[0]!.length).toBeLessThan(128);
      expect(seenToolsPerTurn[0]).toContain('read_file');
      expect(seenToolsPerTurn[0]).toContain('tool_search');
      expect(seenToolsPerTurn[0]).not.toContain('heavy_tool_42');

      expect(seenToolsPerTurn[1]).toContain('heavy_tool_42');
      expect(invoker).toHaveBeenCalledWith(
        expect.objectContaining({
          provider_plugin_id: 'com.example.heavy-plugin',
          method: 'action_42',
        }),
      );

      streamSpy.mockRestore();
      titleSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('caches session metadata in listSessions to avoid repeated synchronous SessionManager.open calls', async () => {
    const dataPath = await mkdtemp(join(tmpdir(), 'seed-session-meta-cache-'));
    try {
      const engine = new BuiltinAgentSessionEngine(
        dataPath,
        () => ({ model_profiles: [], default_model_profile_id: '' }),
        async () => {
          throw new Error('Model runtime not expected in listSessions cache test');
        },
        { view: () => ({ entries: [] }), formatForPrompt: () => '' } as never,
        { summaries: async () => [], formatForPrompt: () => '' } as never,
        () => undefined,
      );
      await engine.initialize();

      const first = await engine.openSession({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-cache-test',
        cwd: dataPath,
      });
      const second = await engine.openSession({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-cache-test',
        create_new: true,
        cwd: dataPath,
      });
      const third = await engine.openSession({
        owner_id: 'local.obsidian',
        profile: 'general',
        context_id: 'vault-cache-test',
        create_new: true,
        cwd: dataPath,
      });

      // Populate non-empty messages in all 3 sessions so pruneIdleSessions keeps them
      const contexts = Reflect.get(engine, 'contexts') as Map<string, { session_files: Record<string, string> }>;
      const record = contexts.get('local.obsidian\0vault-cache-test')!;
      for (const [idx, sid] of [first.session_id, second.session_id, third.session_id].entries()) {
        const filePath = record.session_files[sid]!;
        const mgr = SessionManager.open(filePath, dirname(filePath));
        mgr.appendMessage({
          role: 'user',
          content: [{ type: 'text', text: `会话 ${idx + 1}` }],
          timestamp: Date.now() + idx,
        });
      }

      const openSpy = vi.spyOn(SessionManager, 'open');

      // First listSessions: should parse each of the 3 files ONCE (prune pass populates cache, summary pass hits cache)
      const listed1 = await engine.listSessions({
        owner_id: 'local.obsidian',
        context_id: 'vault-cache-test',
        include_empty: true,
      });
      expect(listed1.sessions).toHaveLength(3);
      expect(openSpy).toHaveBeenCalledTimes(3);

      // Second listSessions with no file changes: ZERO synchronous SessionManager.open calls
      openSpy.mockClear();
      const listed2 = await engine.listSessions({
        owner_id: 'local.obsidian',
        context_id: 'vault-cache-test',
        include_empty: true,
      });
      expect(listed2.sessions).toHaveLength(3);
      expect(openSpy).toHaveBeenCalledTimes(0);

      // Renaming 1 session updates only that file -> next listSessions re-parses ONLY 1 file and reflects new title
      await engine.renameSession({
        owner_id: 'local.obsidian',
        context_id: 'vault-cache-test',
        session_id: second.session_id,
        title: '已重命名会话',
      });
      openSpy.mockClear();
      const listed3 = await engine.listSessions({
        owner_id: 'local.obsidian',
        context_id: 'vault-cache-test',
        include_empty: true,
      });
      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(listed3.sessions.find((s) => s.session_id === second.session_id)?.title).toBe('已重命名会话');

      openSpy.mockRestore();
      await engine.shutdown();
    } finally {
      await rm(dataPath, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});
