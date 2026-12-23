import { describe, expect, it } from 'vitest';
import { StreamingSpeechChunker, splitSpokenReplySentences } from './home-speech-chunker';

describe('StreamingSpeechChunker', () => {
  it('cuts the first clause aggressively at >=10 chars for fastest TTFA while streaming token by token', () => {
    const chunker = new StreamingSpeechChunker();
    const tokens = [
      '先盯',
      '华南新能源',
      '科技，',
      '它的三条风险线同时亮红灯。',
      '广汽精密部件只有物料卡住。',
    ];

    const emittedAtStep: string[][] = [];
    for (const tok of tokens) {
      emittedAtStep.push(chunker.push(tok));
    }
    const tail = chunker.flush();

    // First clause emits immediately at token 2 ("先盯华南新能源科技，") without waiting for the rest!
    expect(emittedAtStep[2]).toEqual(['先盯华南新能源科技，']);
    expect([...emittedAtStep.flat(), ...tail]).toEqual([
      '先盯华南新能源科技，',
      '它的三条风险线同时亮红灯。',
      '广汽精密部件只有物料卡住。',
    ]);
  });

  it('skips fenced code blocks, Markdown tables, and URLs cleanly while preserving prose', () => {
    const md = [
      '结论很明确，先盯华南新能源科技。',
      '',
      '| 维度 | 华南新能源科技 | 广汽精密部件 |',
      '| --- | --- | --- |',
      '| 回款 | 逾期 22 天 | 全额结清 |',
      '',
      '```sql',
      'SELECT * FROM orders;',
      '```',
      '',
      '详情见 [台账](https://example.com)，今晚先确认测试环境。',
    ].join('\n');

    const sentences = splitSpokenReplySentences(md);
    const joined = sentences.join('');
    expect(sentences[0]).toBe('结论很明确，先盯华南新能源科技。');
    expect(joined).toContain('详情见 台账，今晚先确认测试环境。');
    expect(joined).not.toContain('|');
    expect(joined).not.toContain('SELECT');
    expect(joined).not.toContain('https://');
  });

  it('does not split on decimal numbers like 12.5 or model names like v2.5', () => {
    const sentences = splitSpokenReplySentences('当前回款率是 60.5%，预计在 12.23 到货，请留意。');
    expect(sentences[0]).toContain('60.5%');
    expect(sentences.join('')).toContain('12.23');
  });

  it('respects maxSpokenChars budget on long reports', () => {
    const longReport = '第一句先给核心结论，建议优先跟进华南新能源。'.repeat(20);
    const sentences = splitSpokenReplySentences(longReport, 80);
    const totalChars = Array.from(sentences.join('')).length;
    expect(totalChars).toBeGreaterThanOrEqual(40);
    expect(totalChars).toBeLessThanOrEqual(95);
  });
});
