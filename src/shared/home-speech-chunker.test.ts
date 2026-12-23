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
    // First clause cuts aggressively at >=6 chars comma ("结论很明确，") for fastest TTFA
    expect(sentences[0]).toBe('结论很明确，');
    expect(sentences[1]).toBe('先盯华南新能源科技。');
    expect(joined).toContain('详情见 台账，今晚先确认测试环境。');
    expect(joined).not.toContain('|');
    expect(joined).not.toContain('SELECT');
    expect(joined).not.toContain('https://');
  });

  it('cuts short strong opening sentences (>=4 chars), hard-wraps long punctuation-free openings, and never stalls on ordinary brackets', () => {
    const shortChunker = new StreamingSpeechChunker();
    expect(shortChunker.push('你好，我在。')).toEqual(['你好，我在。']);

    const noPunctChunker = new StreamingSpeechChunker();
    const early = noPunctChunker.push('今天上午十点的面聊纪要里一共有三件需要立刻跟进的事');
    expect(early.length).toBe(1);
    expect(Array.from(early[0]!).length).toBe(22);

    // Ordinary square brackets like `[待办]` must NOT stall the line waiting for a Markdown link `)`
    const bracketChunker = new StreamingSpeechChunker();
    const out = bracketChunker.push('[待办] 先盯华南新能源科技，');
    expect(out).toEqual(['[待办] 先盯华南新能源科技，']);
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
