import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BuiltinMemoryStore } from './memory-store.mjs';
import { createBuiltinModelRuntime } from './model-runtime.mjs';
import { normalizeBrainConfig } from './model-settings.mjs';
import { normalizePluginToolOutput } from './seed-tools.mjs';
import { BuiltinAgentSessionEngine } from './session-engine.mjs';
import { BuiltinSkillRegistry } from './skill-registry.mjs';
import {
  buildToolImageReference,
  createToolImageReferencesExtension,
  extractToolResultImages,
  parseToolImageReference,
  TOOL_IMAGE_REFERENCES_HEADER,
} from './tool-image-references.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('tool-image-references protocol & extension', () => {
  it('encodes and parses motusai-tool-image URIs strictly', () => {
    const uri = buildToolImageReference('call/abc:123', 2);
    expect(uri).toBe('motusai-tool-image:call%2Fabc%3A123/2');
    expect(parseToolImageReference(uri)).toEqual({ toolCallId: 'call/abc:123', imageIndex: 2 });

    expect(parseToolImageReference('file:///tmp/a.png')).toBeNull();
    expect(parseToolImageReference('motusai-tool-image:/0')).toBeNull();
    expect(parseToolImageReference('motusai-tool-image:call-1/-1')).toBeNull();
    expect(parseToolImageReference('motusai-tool-image:call-1/abc')).toBeNull();
    expect(parseToolImageReference('motusai-tool-image:%E0%A4%A/0')).toBeNull();
  });

  it('extracts allowed images and annotates context idempotently without mutating original messages', () => {
    const handlers = new Map<string, (event: any) => any>();
    const fakePi = {
      on(event: string, fn: (e: any) => any) {
        handlers.set(event, fn);
      },
    };
    createToolImageReferencesExtension()(fakePi as any);

    const beforeStart = handlers.get('before_agent_start');
    const contextHook = handlers.get('context');
    expect(beforeStart).toBeTypeOf('function');
    expect(contextHook).toBeTypeOf('function');

    const firstPrompt = beforeStart!({ systemPrompt: 'Base system prompt' });
    expect(firstPrompt?.systemPrompt).toContain('`motusai-tool-image:`');
    expect(firstPrompt?.systemPrompt).toContain('collapsed by default');
    expect(firstPrompt?.systemPrompt).toContain('shown above');
    // Idempotent across turns
    const secondPrompt = beforeStart!({ systemPrompt: firstPrompt.systemPrompt });
    expect(secondPrompt).toBeUndefined();

    const originalImgMsg = {
      role: 'toolResult',
      toolCallId: 'call/42',
      content: [
        { type: 'text', text: '{"ok":true}' },
        { type: 'image', data: 'AAA', mimeType: 'image/png' },
        { type: 'image', data: 'BBB', mime_type: 'image/jpeg' },
      ],
    };
    const textOnlyMsg = {
      role: 'toolResult',
      toolCallId: 'call-text',
      content: [{ type: 'text', text: 'plain' }],
    };

    const res = contextHook!({ messages: [originalImgMsg, textOnlyMsg] });
    expect(res?.messages).toHaveLength(2);
    // Original object stays completely unmutated
    expect(originalImgMsg.content).toHaveLength(3);
    expect(res.messages[0].content).toHaveLength(4);
    expect(res.messages[0].content[3].text).toContain(TOOL_IMAGE_REFERENCES_HEADER);
    expect(res.messages[0].content[3].text).toContain('motusai-tool-image:call%2F42/0');
    expect(res.messages[0].content[3].text).toContain('motusai-tool-image:call%2F42/1');
    // Text-only tool results remain untouched
    expect(res.messages[1]).toBe(textOnlyMsg);
    // Repeated context pass does not duplicate annotation
    expect(contextHook!({ messages: res.messages })).toBeUndefined();
  });

  it('strips raw image pixels in context for text-only models while preserving motusai-tool-image references and original history', () => {
    const handlers = new Map<string, (event: any) => any>();
    const fakePi = {
      on(event: string, fn: (e: any) => any) {
        handlers.set(event, fn);
      },
    };
    createToolImageReferencesExtension({ supportsImageInput: false })(fakePi as any);

    const contextHook = handlers.get('context');
    expect(contextHook).toBeTypeOf('function');

    const originalImgMsg = {
      role: 'toolResult',
      toolCallId: 'call/qr-1',
      content: [
        { type: 'text', text: '{"qr":true}' },
        { type: 'image', data: 'QRDATA', mimeType: 'image/png' },
      ],
    };

    const res = contextHook!({ messages: [originalImgMsg] });
    expect(res?.messages).toHaveLength(1);
    expect(originalImgMsg.content).toHaveLength(2);
    expect(originalImgMsg.content[1]).toEqual({ type: 'image', data: 'QRDATA', mimeType: 'image/png' });

    const modelContent = res.messages[0].content as Array<{ type: string; text?: string }>;
    expect(modelContent.some((part) => part.type === 'image')).toBe(false);
    expect(modelContent[1]?.type).toBe('text');
    expect(modelContent[1]?.text).toContain('does not support multimodal image input');
    expect(modelContent[2]?.text).toContain(TOOL_IMAGE_REFERENCES_HEADER);
    expect(modelContent[2]?.text).toContain('motusai-tool-image:call%2Fqr-1/0');

    expect(contextHook!({ messages: res.messages })).toBeUndefined();
  });

  it('normalizes plugin tool output to keep valid image blocks for both vision and text-only models while filtering invalid MIME types', () => {
    const raw = {
      content: [
        { type: 'text', text: 'Screenshot captured' },
        { type: 'image', data: 'PNGDATA', mimeType: 'image/png' },
        { type: 'image', data: 'BAD', mimeType: 'image/svg+xml' },
      ],
    };
    const visionOut = normalizePluginToolOutput(raw, true);
    expect(visionOut).toEqual([
      { type: 'text', text: 'Screenshot captured' },
      { type: 'image', data: 'PNGDATA', mimeType: 'image/png' },
    ]);
    expect(extractToolResultImages(visionOut)).toHaveLength(1);

    const textOnlyOut = normalizePluginToolOutput(raw, false);
    expect(textOnlyOut).toEqual([
      { type: 'text', text: 'Screenshot captured' },
      { type: 'image', data: 'PNGDATA', mimeType: 'image/png' },
    ]);
  });

  it('reads tool images strictly within the owning context & session transcript', async () => {
    const dataPath = await makeTempDir('seed-tool-img-session-');
    const config = normalizeBrainConfig(
      {
        default_profile_id: 'ds-text',
        profiles: [{ id: 'ds-text', provider: 'deepseek', model: 'deepseek-v4-pro', api_key: 'sk-test' }],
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

    const s1 = await engine.openSession({
      owner_id: 'builtin.workbench',
      profile: 'workbench-copilot',
      context_id: 'workbench-copilot:app-1',
    });
    const s2 = await engine.openSession({
      owner_id: 'builtin.workbench',
      profile: 'workbench-copilot',
      context_id: 'workbench-copilot:app-2',
    });

    const pngBytes = Buffer.from('fake-png-bytes');
    const pngBase64 = pngBytes.toString('base64');
    const contextsMap = (engine as unknown as { contexts: Map<string, any> }).contexts;
    const contextRecord = Array.from(contextsMap.values()).find((rec) => rec.context_id === s1.context_id);
    expect(contextRecord).toBeTruthy();
    const sessionFile = contextRecord.session_files[s1.session_id] as string;
    const manager = SessionManager.open(sessionFile, dirname(sessionFile));
    const ts = Date.now();
    manager.appendMessage({
      role: 'user',
      content: [{ type: 'text', text: '截图检查' }],
      timestamp: ts,
    } as any);
    manager.appendMessage({
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'tool/img-9', name: 'capture_desktop_screenshot', arguments: {} }],
      api: 'openai-responses',
      provider: 'openai',
      model: 'mock',
      usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
      stopReason: 'toolUse',
      timestamp: ts + 5,
    } as any);
    manager.appendMessage({
      role: 'toolResult',
      toolCallId: 'tool/img-9',
      toolName: 'capture_desktop_screenshot',
      content: [
        { type: 'text', text: '{"width":800}' },
        { type: 'image', data: pngBase64, mimeType: 'image/png' },
      ],
      isError: false,
      timestamp: ts + 10,
    } as any);

    const resource = await engine.readSessionResource({
      owner_id: 'builtin.workbench',
      context_id: s1.context_id,
      session_id: s1.session_id,
      uri: buildToolImageReference('tool/img-9', 0),
    });
    expect(resource.data).toBe(pngBase64);
    expect(resource.mime_type).toBe('image/png');
    expect(resource.size).toBe(pngBytes.byteLength);
    expect(resource.name).toBe('tool-image-1.png');

    // Out-of-bounds image index rejects
    await expect(
      engine.readSessionResource({
        owner_id: 'builtin.workbench',
        context_id: s1.context_id,
        session_id: s1.session_id,
        uri: buildToolImageReference('tool/img-9', 1),
      }),
    ).rejects.toThrow('Tool image is unavailable in this session.');

    // Cross-session isolation rejects
    await expect(
      engine.readSessionResource({
        owner_id: 'builtin.workbench',
        context_id: s2.context_id,
        session_id: s2.session_id,
        uri: buildToolImageReference('tool/img-9', 0),
      }),
    ).rejects.toThrow('Tool image is unavailable in this session.');

    // Malformed motusai-tool-image URI never falls through to disk
    await expect(
      engine.readSessionResource({
        owner_id: 'builtin.workbench',
        context_id: s1.context_id,
        session_id: s1.session_id,
        uri: 'motusai-tool-image:../../etc/passwd',
      }),
    ).rejects.toThrow('Invalid tool image reference URI.');
  });
});
