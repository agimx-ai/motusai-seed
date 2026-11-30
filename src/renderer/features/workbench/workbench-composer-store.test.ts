// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  HERO_COMPOSER_SCOPE,
  assistantScopeKey,
  clearAppComposerState,
  clearComposerDraft,
  readAssistantModel,
  readAssistantThinking,
  readComposerDraft,
  readHeroPreferences,
  resetWorkbenchComposerStoreForTest,
  writeAssistantModel,
  writeAssistantThinking,
  writeComposerDraft,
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

  it('persists text and datasets per scope while keeping attachments in memory only', () => {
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
          id: 'att-1',
          attachment: {
            kind: 'image',
            name: 'mock.png',
            mimeType: 'image/png',
            data: 'aGVsbG8=',
            size: 5,
          },
        },
      ],
    });

    const loaded = readComposerDraft(HERO_COMPOSER_SCOPE);
    expect(loaded.text).toBe('新建库存看板');
    expect(loaded.selectedDatasets.map((d) => d.datasetId)).toEqual(['ds-orders']);
    expect(loaded.attachments).toHaveLength(1);

    const rawStorage = localStorage.getItem('seed.workbench.composerDrafts.v1') ?? '';
    expect(rawStorage).toContain('新建库存看板');
    expect(rawStorage).not.toContain('aGVsbG8=');

    clearComposerDraft(HERO_COMPOSER_SCOPE);
    expect(readComposerDraft(HERO_COMPOSER_SCOPE)).toEqual({
      text: '',
      selectedDatasets: [],
      attachments: [],
    });
  });

  it('persists sticky hero style/model/thinking preferences and isolates assistant models/thinking by app and profile', () => {
    writeHeroModel('claude-sonnet');
    writeHeroThinking('high');
    writeHeroStyleId('warm-editorial');
    expect(readHeroPreferences()).toEqual({
      model: 'claude-sonnet',
      thinking: 'high',
      styleId: 'warm-editorial',
    });

    writeAssistantModel('workbench-build', 'app-1', 'gpt-4o');
    writeAssistantThinking('workbench-build', 'app-1', 'medium');
    writeAssistantModel('workbench-copilot', 'app-1', 'deepseek-chat');
    writeAssistantThinking('workbench-copilot', 'app-1', 'low');
    writeAssistantModel('workbench-build', 'app-2', 'gemini-pro');

    expect(readAssistantModel('workbench-build', 'app-1')).toBe('gpt-4o');
    expect(readAssistantThinking('workbench-build', 'app-1')).toBe('medium');
    expect(readAssistantModel('workbench-copilot', 'app-1')).toBe('deepseek-chat');
    expect(readAssistantThinking('workbench-copilot', 'app-1')).toBe('low');
    expect(readAssistantModel('workbench-build', 'app-2')).toBe('gemini-pro');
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
    expect(readAssistantModel('workbench-copilot', 'app-1')).toBe('');
    expect(readAssistantThinking('workbench-copilot', 'app-1')).toBe('');
    expect(readComposerDraft(assistantScopeKey('workbench-build', 'app-1')).text).toBe('');
    expect(readComposerDraft(assistantScopeKey('workbench-copilot', 'app-1')).text).toBe('');
    // app-2 remains untouched
    expect(readAssistantModel('workbench-build', 'app-2')).toBe('gemini-pro');
  });
});
