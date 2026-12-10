import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createAssistantMessageEventStream, type AssistantMessage } from '@earendil-works/pi-ai';
import {
  createAgentSession,
  DefaultResourceLoader,
  SessionManager,
  SettingsManager,
} from '@earendil-works/pi-coding-agent';
import {
  conversationTitleEntryType,
  ConversationTitleExtension,
  parseConversationTitle,
  shortConversationTitle,
} from './conversation-title-extension.mjs';
import { createBuiltinModelRuntime, resolveBuiltinModel } from './model-runtime.mjs';
import { normalizeBrainConfig } from './model-settings.mjs';

async function makeRealTestModelRuntime(dataPath: string) {
  const config = normalizeBrainConfig(
    {
      default_profile_id: 'oai',
      profiles: [{ id: 'oai', provider: 'openai', model: 'gpt-4o', api_key: 'sk-test' }],
    },
    [],
  );
  const modelRuntime = await createBuiltinModelRuntime({ config, dataPath, cloudModels: [] });
  const model = resolveBuiltinModel(modelRuntime, config.model_profiles[0]!)!;
  return { modelRuntime, model };
}

describe('ConversationTitleExtension', () => {
  it('formats fallback titles and parses strict JSON titles', () => {
    expect(shortConversationTitle('   ')).toBe('New conversation');
    expect(shortConversationTitle('(no messages)')).toBe('New conversation');
    expect(shortConversationTitle('帮我看下这个   Obsidian   文件链接')).toBe('帮我看下这个 Obsidian 文件链接');
    expect([...shortConversationTitle('一'.repeat(40))]).toHaveLength(30);

    expect(parseConversationTitle('{"title":"项目任务清单整理"}')).toBe('项目任务清单整理');
    expect(parseConversationTitle('```json\n{"title":"会议纪要汇总"}\n```')).toBe('会议纪要汇总');
    expect(parseConversationTitle(`{"title":"${'字'.repeat(31)}"}`)).toBeNull();
    expect(parseConversationTitle('{"title":"带换行\n标题"}')).toBeNull();
    expect(parseConversationTitle('not json')).toBeNull();
  });

  it('sets fallback title synchronously, updates to AI title once, and respects manual renames', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-title-ext-'));
    try {
      const { modelRuntime, model } = await makeRealTestModelRuntime(root);
      vi.spyOn(modelRuntime, 'streamSimple').mockImplementation((_m, _ctx) => {
        const msg: AssistantMessage = {
          role: 'assistant',
          content: [{ type: 'text', text: '已收到。' }],
          api: model.api,
          provider: model.provider,
          model: model.id,
          stopReason: 'stop',
          timestamp: Date.now(),
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        };
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          stream.push({ type: 'start', partial: msg });
          stream.push({ type: 'done', reason: 'stop', message: msg });
          stream.end();
        });
        return stream;
      });
      vi.spyOn(modelRuntime, 'completeSimple').mockResolvedValue({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"核心观点整理反馈"}' }],
        api: model.api,
        provider: model.provider,
        model: model.id,
        stopReason: 'stop',
        timestamp: Date.now(),
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      });

      const titleEvents: Array<{ runId: string; title: string }> = [];
      const ext = new ConversationTitleExtension({
        onTitleChanged: (runId, title) => {
          titleEvents.push({ runId, title });
        },
      });
      const settingsManager = SettingsManager.inMemory();
      const sessionManager = SessionManager.create(root, join(root, 'sessions'));
      const resourceLoader = new DefaultResourceLoader({
        cwd: root,
        agentDir: join(root, 'pi-agent'),
        settingsManager,
        extensionFactories: [ext.factory(modelRuntime)],
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
      });
      await resourceLoader.reload();

      const { session } = await createAgentSession({
        cwd: root,
        agentDir: join(root, 'pi-agent'),
        modelRuntime,
        model,
        noTools: 'all',
        resourceLoader,
        sessionManager,
        settingsManager,
      });
      await session.bindExtensions({});

      ext.begin('run-1', '请你帮我整理一下刚才这段和工厂沟通纪要的核心观点并生成任务清单', ['notes.md']);
      await session.prompt('请你帮我整理一下刚才这段和工厂沟通纪要的核心观点并生成任务清单');
      await new Promise((r) => setTimeout(r, 20));

      expect(sessionManager.getSessionName()).toBe('核心观点整理反馈');
      expect(titleEvents).toEqual([
        { runId: 'run-1', title: shortConversationTitle('请你帮我整理一下刚才这段和工厂沟通纪要的核心观点并生成任务清单') },
        { runId: 'run-1', title: '核心观点整理反馈' },
      ]);
      const customTitles = sessionManager
        .getEntries()
        .filter((e) => e.type === 'custom' && e.customType === conversationTitleEntryType);
      expect(customTitles.length).toBeGreaterThanOrEqual(2);

      // Subsequent prompt must NOT regenerate or overwrite the title.
      ext.begin('run-2', '第二条追问内容', []);
      await session.prompt('第二条追问内容');
      await new Promise((r) => setTimeout(r, 20));
      expect(modelRuntime.completeSimple).toHaveBeenCalledTimes(1);
      expect(sessionManager.getSessionName()).toBe('核心观点整理反馈');
      session.dispose();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('persists final AI title via fallback callback after single-turn session disposal unless manually renamed', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-title-late-'));
    try {
      const { modelRuntime, model } = await makeRealTestModelRuntime(root);
      let resolveTitle!: (value: AssistantMessage) => void;
      vi.spyOn(modelRuntime, 'streamSimple').mockImplementation(() => {
        const msg: AssistantMessage = {
          role: 'assistant',
          content: [{ type: 'text', text: '完成。' }],
          api: model.api,
          provider: model.provider,
          model: model.id,
          stopReason: 'stop',
          timestamp: Date.now(),
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
        };
        const stream = createAssistantMessageEventStream();
        queueMicrotask(() => {
          stream.push({ type: 'start', partial: msg });
          stream.push({ type: 'done', reason: 'stop', message: msg });
          stream.end();
        });
        return stream;
      });
      vi.spyOn(modelRuntime, 'completeSimple').mockImplementation(
        () =>
          new Promise<AssistantMessage>((resolve) => {
            resolveTitle = resolve;
          }),
      );

      const titleEvents: Array<{ runId: string; title: string }> = [];
      const persistFinalTitle = vi.fn(async () => true);
      const ext = new ConversationTitleExtension({
        onTitleChanged: (runId, title) => titleEvents.push({ runId, title }),
        persistFinalTitle,
      });
      const settingsManager = SettingsManager.inMemory();
      const sessionManager = SessionManager.create(root, join(root, 'sessions'));
      const resourceLoader = new DefaultResourceLoader({
        cwd: root,
        agentDir: join(root, 'pi-agent'),
        settingsManager,
        extensionFactories: [ext.factory(modelRuntime)],
        noExtensions: true,
        noSkills: true,
        noPromptTemplates: true,
        noThemes: true,
        noContextFiles: true,
      });
      await resourceLoader.reload();

      const { session } = await createAgentSession({
        cwd: root,
        agentDir: join(root, 'pi-agent'),
        modelRuntime,
        model,
        noTools: 'all',
        resourceLoader,
        sessionManager,
        settingsManager,
      });
      await session.bindExtensions({});

      ext.begin('run-late', '整理今天的项目任务清单', []);
      await session.prompt('整理今天的项目任务清单');
      session.dispose();
      ext.detach();

      resolveTitle({
        role: 'assistant',
        content: [{ type: 'text', text: '{"title":"项目任务清单整理"}' }],
        api: model.api,
        provider: model.provider,
        model: model.id,
        stopReason: 'stop',
        timestamp: Date.now(),
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      });
      await new Promise((r) => setTimeout(r, 20));

      expect(persistFinalTitle).toHaveBeenCalledWith(
        expect.objectContaining({
          fallbackTitle: '整理今天的项目任务清单',
          title: '项目任务清单整理',
        }),
      );
      expect(titleEvents).toEqual([
        { runId: 'run-late', title: '整理今天的项目任务清单' },
        { runId: 'run-late', title: '项目任务清单整理' },
      ]);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
