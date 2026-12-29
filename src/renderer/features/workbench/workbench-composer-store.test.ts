// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HERO_COMPOSER_SCOPE,
  assistantScopeKey,
  clearAppComposerState,
  clearComposerDraft,
  clearMemoryComposerDraftCacheForTest,
  readAssistantBuildMode,
  readAssistantModel,
  readAssistantThinking,
  readComposerDraft,
  readHeroPreferences,
  resetWorkbenchComposerStoreForTest,
  writeAssistantBuildMode,
  writeAssistantModel,
  writeAssistantThinking,
  writeComposerDraft,
  writeHeroBuildMode,
  writeHeroModel,
  writeHeroStyleId,
  writeHeroThinking,
} from './workbench-composer-store';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key) {
      return map.has(key) ? map.get(key)! : null;
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key) {
      map.delete(key);
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
  };
}

describe('workbench-composer-store', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
    resetWorkbenchComposerStoreForTest();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('persists text, datasets, local_file, text, and image attachments across restart without duplicating image previewUrl', () => {
    writeComposerDraft(HERO_COMPOSER_SCOPE, {
      text: '新建库存看板',
      selectedDatasets: [
        {
          datasetId: 'ds-orders',
          displayName: '订单表',
          description: '业务订单表',
          providerPluginId: 'seed-edge',
          sourceKind: 'sql_db',
          cachePolicy: { kind: 'no_store' },
          operations: ['read'],
          fields: [],
        },
      ],
      attachments: [
        {
          id: 'att-img',
          attachment: {
            kind: 'image',
            name: 'mock.png',
            mimeType: 'image/png',
            data: 'aGVsbG8=',
            size: 5,
            path: '/Users/test/mock.png',
          },
          previewUrl: 'data:image/png;base64,DUPLICATE_PREVIEW_SHOULD_NOT_STORE',
        },
        {
          id: 'att-svg',
          attachment: {
            kind: 'local_file',
            path: '/Users/test/frame.svg',
            name: 'frame.svg',
            mimeType: 'image/svg+xml',
            size: 42,
          },
          previewUrl: 'data:image/svg+xml;charset=utf-8,%3Csvg/%3E',
          previewText: '<svg/>',
        },
        {
          id: 'att-mp4',
          attachment: {
            kind: 'local_file',
            path: '/Users/test/office-intro.mp4',
            name: 'office-intro.mp4',
            mimeType: 'video/mp4',
            size: 102400,
          },
        },
        {
          id: 'att-txt',
          attachment: {
            kind: 'text',
            name: 'notes.txt',
            mimeType: 'text/plain',
            content: 'hello notes',
            size: 11,
          },
          previewText: 'hello notes',
        },
      ],
    });

    const rawStorage = localStorage.getItem('seed.workbench.composerDrafts.v1') ?? '';
    expect(rawStorage).toContain('新建库存看板');
    expect(rawStorage).toContain('office-intro.mp4');
    expect(rawStorage).not.toContain('DUPLICATE_PREVIEW_SHOULD_NOT_STORE');

    // Simulate closing and reopening Electron (memory cache cleared)
    clearMemoryComposerDraftCacheForTest();
    const loaded = readComposerDraft(HERO_COMPOSER_SCOPE);
    expect(loaded.text).toBe('新建库存看板');
    expect(loaded.selectedDatasets.map((d) => d.datasetId)).toEqual(['ds-orders']);
    expect(loaded.attachments).toHaveLength(4);
    expect(loaded.attachments[0]).toEqual({
      id: 'att-img',
      attachment: {
        kind: 'image',
        name: 'mock.png',
        mimeType: 'image/png',
        data: 'aGVsbG8=',
        size: 5,
        path: '/Users/test/mock.png',
      },
      previewUrl: 'data:image/png;base64,aGVsbG8=',
    });
    expect(loaded.attachments[1]).toMatchObject({
      id: 'att-svg',
      attachment: { kind: 'local_file', path: '/Users/test/frame.svg' },
      previewUrl: 'data:image/svg+xml;charset=utf-8,%3Csvg/%3E',
      previewText: '<svg/>',
    });
    expect(loaded.attachments[2]).toEqual({
      id: 'att-mp4',
      attachment: {
        kind: 'local_file',
        path: '/Users/test/office-intro.mp4',
        name: 'office-intro.mp4',
        mimeType: 'video/mp4',
        size: 102400,
      },
    });
    expect(loaded.attachments[3]).toMatchObject({
      id: 'att-txt',
      attachment: { kind: 'text', content: 'hello notes' },
      previewText: 'hello notes',
    });

    // Attachment-only draft also persists across restart
    writeComposerDraft(HERO_COMPOSER_SCOPE, {
      text: '',
      selectedDatasets: [],
      attachments: [loaded.attachments[2]!],
    });
    clearMemoryComposerDraftCacheForTest();
    const attOnlyLoaded = readComposerDraft(HERO_COMPOSER_SCOPE);
    expect(attOnlyLoaded.text).toBe('');
    expect(attOnlyLoaded.attachments).toHaveLength(1);
    expect(attOnlyLoaded.attachments[0]?.attachment.name).toBe('office-intro.mp4');

    clearComposerDraft(HERO_COMPOSER_SCOPE);
    clearMemoryComposerDraftCacheForTest();
    expect(readComposerDraft(HERO_COMPOSER_SCOPE)).toEqual({
      text: '',
      selectedDatasets: [],
      attachments: [],
    });
  });

  it('compacts large images to local_file references cleanly if localStorage throws QuotaExceededError', () => {
    const backing = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      get length() {
        return backing.size;
      },
      clear() {
        backing.clear();
      },
      getItem(key: string) {
        return backing.has(key) ? backing.get(key)! : null;
      },
      key(index: number) {
        return Array.from(backing.keys())[index] ?? null;
      },
      removeItem(key: string) {
        backing.delete(key);
      },
      setItem(key: string, value: string) {
        if (value.includes('HUGE_IMAGE_BASE64')) {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        }
        backing.set(key, String(value));
      },
    });
    resetWorkbenchComposerStoreForTest();

    writeComposerDraft(HERO_COMPOSER_SCOPE, {
      text: '保留文本与大文件引用',
      selectedDatasets: [],
      attachments: [
        {
          id: 'att-big-img',
          attachment: {
            kind: 'image',
            name: 'hero.png',
            mimeType: 'image/png',
            data: 'HUGE_IMAGE_BASE64',
            size: 1_500_000,
            path: '/Users/test/hero.png',
          },
          previewUrl: 'data:image/png;base64,HUGE_IMAGE_BASE64',
        },
        {
          id: 'att-mp4',
          attachment: {
            kind: 'local_file',
            path: '/Users/test/demo.mp4',
            name: 'demo.mp4',
            mimeType: 'video/mp4',
            size: 8_000_000,
          },
        },
      ],
    });

    clearMemoryComposerDraftCacheForTest();
    const restored = readComposerDraft(HERO_COMPOSER_SCOPE);
    expect(restored.text).toBe('保留文本与大文件引用');
    expect(restored.attachments).toEqual([
      {
        id: 'att-big-img',
        attachment: {
          kind: 'local_file',
          path: '/Users/test/hero.png',
          name: 'hero.png',
          mimeType: 'image/png',
          size: 1_500_000,
        },
      },
      {
        id: 'att-mp4',
        attachment: {
          kind: 'local_file',
          path: '/Users/test/demo.mp4',
          name: 'demo.mp4',
          mimeType: 'video/mp4',
          size: 8_000_000,
        },
      },
    ]);
  });

  it('persists sticky hero style/model/thinking preferences and isolates assistant models/thinking by app and profile', () => {
    writeHeroModel('claude-sonnet');
    writeHeroThinking('high');
    writeHeroStyleId('plugin:com.example.theme:paper');
    expect(readHeroPreferences()).toEqual({
      model: 'claude-sonnet',
      thinking: 'high',
      styleId: 'plugin:com.example.theme:paper',
      buildMode: 'direct',
    });

    writeHeroBuildMode('plan');
    expect(readHeroPreferences().buildMode).toBe('plan');
    writeHeroModel('gpt-5');
    expect(readHeroPreferences().buildMode).toBe('plan');
    writeHeroBuildMode('direct');
    expect(readHeroPreferences().buildMode).toBe('direct');

    writeAssistantModel('workbench-build', 'app-1', 'gpt-4o');
    writeAssistantThinking('workbench-build', 'app-1', 'medium');
    writeAssistantBuildMode('workbench-build', 'app-1', 'plan');
    writeAssistantModel('workbench-copilot', 'app-1', 'deepseek-chat');
    writeAssistantThinking('workbench-copilot', 'app-1', 'low');
    writeAssistantBuildMode('workbench-copilot', 'app-1', 'plan');
    writeAssistantModel('workbench-build', 'app-2', 'gemini-pro');

    expect(readAssistantModel('workbench-build', 'app-1')).toBe('gpt-4o');
    expect(readAssistantThinking('workbench-build', 'app-1')).toBe('medium');
    expect(readAssistantBuildMode('workbench-build', 'app-1')).toBe('plan');
    // Updating model/thinking preserves persisted buildMode
    writeAssistantModel('workbench-build', 'app-1', 'claude-sonnet');
    writeAssistantThinking('workbench-build', 'app-1', 'high');
    expect(readAssistantBuildMode('workbench-build', 'app-1')).toBe('plan');
    // Copilot ignores buildMode persistence
    expect(readAssistantBuildMode('workbench-copilot', 'app-1')).toBe('direct');
    expect(readAssistantModel('workbench-copilot', 'app-1')).toBe('deepseek-chat');
    expect(readAssistantThinking('workbench-copilot', 'app-1')).toBe('low');
    expect(readAssistantModel('workbench-build', 'app-2')).toBe('gemini-pro');
    expect(readAssistantBuildMode('workbench-build', 'app-2')).toBe('direct');
    expect(readAssistantModel('workbench-copilot', 'app-2')).toBe('');

    writeComposerDraft(assistantScopeKey('workbench-build', 'app-1'), {
      text: '修改列表排序',
      selectedDatasets: [],
      attachments: [],
    });
    writeComposerDraft(assistantScopeKey('workbench-copilot', 'app-1'), {
      text: '帮我汇总今日数据',
      selectedDatasets: [],
      attachments: [],
    });

    clearAppComposerState('app-1');
    expect(readAssistantModel('workbench-build', 'app-1')).toBe('');
    expect(readAssistantThinking('workbench-build', 'app-1')).toBe('');
    expect(readAssistantBuildMode('workbench-build', 'app-1')).toBe('direct');
    expect(readAssistantModel('workbench-copilot', 'app-1')).toBe('');
    expect(readAssistantThinking('workbench-copilot', 'app-1')).toBe('');
    expect(readComposerDraft(assistantScopeKey('workbench-build', 'app-1')).text).toBe('');
    expect(readComposerDraft(assistantScopeKey('workbench-copilot', 'app-1')).text).toBe('');
    // app-2 remains untouched
    expect(readAssistantModel('workbench-build', 'app-2')).toBe('gemini-pro');
  });

  it('isolates assistant model preferences per organization scope while keeping clearAppComposerState exhaustive', () => {
    writeAssistantModel('workbench-copilot', 'app-shared', 'edge-agimx', 'org:agimx');
    writeAssistantModel('workbench-copilot', 'app-shared', 'edge-epl', 'org:epl');
    writeAssistantThinking('workbench-copilot', 'app-shared', 'high', 'org:agimx');
    writeAssistantThinking('workbench-copilot', 'app-shared', 'low', 'org:epl');

    expect(readAssistantModel('workbench-copilot', 'app-shared', 'org:agimx')).toBe('edge-agimx');
    expect(readAssistantModel('workbench-copilot', 'app-shared', 'org:epl')).toBe('edge-epl');
    expect(readAssistantThinking('workbench-copilot', 'app-shared', 'org:agimx')).toBe('high');
    expect(readAssistantThinking('workbench-copilot', 'app-shared', 'org:epl')).toBe('low');
    expect(readAssistantModel('workbench-copilot', 'app-shared')).toBe('');

    clearAppComposerState('app-shared');
    expect(readAssistantModel('workbench-copilot', 'app-shared', 'org:agimx')).toBe('');
    expect(readAssistantModel('workbench-copilot', 'app-shared', 'org:epl')).toBe('');
  });
});
