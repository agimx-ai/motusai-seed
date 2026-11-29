import { describe, expect, it } from 'vitest';
import { encodePromptWithCanvasSelection } from './workbench-canvas-context';
import type { WorkbenchUIMessage } from './workbench-chat-transport';
import {
  buildNextStepCacheKey,
  buildNextStepSuggestionRequest,
  clearAppNextStepSuggestions,
  extractLastConversationPair,
  getCachedNextStepSuggestion,
  sanitizeNextStepSuggestion,
  setCachedNextStepSuggestion,
} from './workbench-next-suggestion';

function msg(id: string, role: 'user' | 'assistant', text: string): WorkbenchUIMessage {
  return {
    id,
    role,
    parts: text ? [{ type: 'text', text }] : [],
  };
}

describe('workbench-next-suggestion', () => {
  it('returns null when conversation is empty or lacks an assistant reply', () => {
    expect(extractLastConversationPair([])).toBeNull();
    expect(extractLastConversationPair([msg('u1', 'user', '帮我做个看板')])).toBeNull();
    expect(
      extractLastConversationPair([
        msg('u1', 'user', '帮我做个看板'),
        { id: 'a1', role: 'assistant', parts: [{ type: 'reasoning', text: 'thinking...' }] },
      ]),
    ).toBeNull();
  });

  it('extracts the last user+assistant pair and strips canvas selection and attachment wrappers', () => {
    const wrappedUser = encodePromptWithCanvasSelection(
      [
        '帮我把这四个指标卡改成横向四列，并加上同比变化',
        '',
        '[Attached reference files]',
        '<attached_file name="metrics.csv" summary="CSV 10 rows" />',
      ].join('\n'),
      {
        mode: 'element',
        label: '顶部统计区',
        selector: 'section.kpi',
        tagName: 'section',
        textSnippet: '',
        className: 'kpi',
        rect: { x: 0, y: 0, width: 400, height: 120, viewportWidth: 900, viewportHeight: 700 },
        htmlSnippet: '<section></section>',
      },
    );

    const pair = extractLastConversationPair([
      msg('u1', 'user', '初始化工作台'),
      msg('a1', 'assistant', '已初始化工作台结构。'),
      msg('u2', 'user', wrappedUser),
      {
        id: 'a2',
        role: 'assistant',
        parts: [
          { type: 'reasoning', text: 'Checking StatGrid' },
          { type: 'text', text: '已将顶部指标卡调整为横向四列，并补充同比变化百分比。' },
        ],
      },
    ]);

    expect(pair).not.toBeNull();
    expect(pair?.userQuestion).toBe('帮我把这四个指标卡改成横向四列，并加上同比变化');
    expect(pair?.assistantAnswer).toBe('已将顶部指标卡调整为横向四列，并补充同比变化百分比。');
    expect(pair?.turnKey).toContain('u2:a2:');
  });

  it('sanitizes quotes, bullets, numbering, line breaks, and excessive length', () => {
    expect(sanitizeNextStepSuggestion('  1. 「帮我加上导出 CSV 按钮」\n')).toBe('帮我加上导出 CSV 按钮');
    expect(sanitizeNextStepSuggestion('- "Add status filter chips"')).toBe('Add status filter chips');
    expect(sanitizeNextStepSuggestion('下一步：补充本月趋势对比图表')).toBe('补充本月趋势对比图表');
    expect(sanitizeNextStepSuggestion('   ')).toBe('');
    expect(sanitizeNextStepSuggestion(null)).toBe('');
    expect(sanitizeNextStepSuggestion('字'.repeat(80))).toHaveLength(60);
  });

  it('builds tailored requests for build and copilot profiles', () => {
    const pair = {
      turnKey: 'u1:a1:12',
      userQuestion: '加一个销售看板',
      assistantAnswer: '已完成销售看板初版。',
    };
    const buildReq = buildNextStepSuggestionRequest({
      profile: 'workbench-build',
      appName: '渠道填报工作台',
      pair,
      model: 'gpt-5',
    });
    expect(buildReq.systemPrompt).toContain('Personal Workbench Builder');
    expect(buildReq.prompt).toContain('渠道填报工作台');
    expect(buildReq.model).toBe('gpt-5');
    expect(buildReq.jsonSchema).toMatchObject({
      type: 'object',
      required: ['suggestion'],
    });

    const copilotReq = buildNextStepSuggestionRequest({
      profile: 'workbench-copilot',
      pair,
    });
    expect(copilotReq.systemPrompt).toContain('Workbench Business Copilot');
    expect(copilotReq).not.toHaveProperty('model');
  });

  it('stores, evicts, and clears cached suggestions scoped by app and profile', () => {
    clearAppNextStepSuggestions('app-cache-test');
    const k1 = buildNextStepCacheKey('app-cache-test', 'workbench-build', 't1');
    const k2 = buildNextStepCacheKey('app-cache-test', 'workbench-copilot', 't1');
    setCachedNextStepSuggestion(k1, '增加导出功能');
    setCachedNextStepSuggestion(k2, null);

    expect(getCachedNextStepSuggestion(k1)).toBe('增加导出功能');
    expect(getCachedNextStepSuggestion(k2)).toBeNull();

    clearAppNextStepSuggestions('app-cache-test', 'workbench-build');
    expect(getCachedNextStepSuggestion(k1)).toBeUndefined();
    expect(getCachedNextStepSuggestion(k2)).toBeNull();

    for (let i = 0; i < 60; i += 1) {
      setCachedNextStepSuggestion(`evict-${i}`, `s-${i}`);
    }
    expect(getCachedNextStepSuggestion('evict-0')).toBeUndefined();
    expect(getCachedNextStepSuggestion('evict-59')).toBe('s-59');
  });
});
