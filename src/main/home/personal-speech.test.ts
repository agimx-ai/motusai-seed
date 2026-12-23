import { describe, expect, it, vi } from 'vitest';
import {
  BUILTIN_SPEECH_CAPABILITY_ID,
  BUILTIN_SPEECH_METHOD,
  BUILTIN_SPEECH_PLUGIN_ID,
  MIMO_TTS_SAMPLE_RATE,
  PersonalSpeechSynthesizer,
  extractSpeechDeltaBase64,
  prepareSpokenReplyText,
  type PersonalSpeechBillingClient,
  type PersonalSpeechEvent,
} from './personal-speech';

describe('personal-speech (Xiaomi MiMo TTS streaming)', () => {
  it('strips Markdown tables, code blocks, and links while keeping crisp spoken sentences', () => {
    const md = [
      '建议先盯**华南新能源科技**，三个维度同时亮红灯。',
      '',
      '| 维度 | 华南新能源科技 | 广汽精密部件 |',
      '| --- | --- | --- |',
      '| 回款 | 逾期 22 天 | 全额回款 |',
      '',
      '```sql',
      'SELECT * FROM orders;',
      '```',
      '',
      '详情可看 [项目台账](https://example.com/a)。今晚先找李明确认测试环境。',
    ].join('\n');

    const spoken = prepareSpokenReplyText(md, 200);
    expect(spoken).toContain('建议先盯华南新能源科技，三个维度同时亮红灯。');
    expect(spoken).toContain('详情可看 项目台账。今晚先找李明确认测试环境。');
    expect(spoken).not.toContain('|');
    expect(spoken).not.toContain('SELECT');
    expect(spoken).not.toContain('https://');
  });

  it('trims long replies cleanly at a sentence boundary', () => {
    const longText =
      '第一句核心判断先说清楚。第二句交代一下背景和负责人陈敏。第三句补充说明广汽精密部件的物料缺口需要明早九点半跟精工机电确认分批交货节奏。第四句是尾部口径备注。';
    const trimmed = prepareSpokenReplyText(longText, 55);
    expect(trimmed.endsWith('。')).toBe(true);
    expect(trimmed.length).toBeLessThanOrEqual(55);
  });

  it('extracts base64 PCM chunks from MiMo SSE frames', () => {
    expect(
      extractSpeechDeltaBase64(
        JSON.stringify({ id: 't1', choices: [{ index: 0, delta: { audio: { data: 'AQID' } } }] }),
      ),
    ).toBe('AQID');
    expect(extractSpeechDeltaBase64('[DONE]')).toBeNull();
    expect(extractSpeechDeltaBase64('not-json')).toBeNull();
  });

  it('streams PCM16 chunks across fragmented SSE deliveries and stops cleanly on cancel', async () => {
    const events: PersonalSpeechEvent[] = [];
    const sse1 = `data: ${JSON.stringify({ choices: [{ delta: { audio: { data: 'AA' } } }] })}\n\ndata: {"choices":[{"delta":{"audio":{"da`;
    const sse2 = `ta":"BB"}}}]}\n\ndata: [DONE]\n\n`;
    const chunks = [
      { done: false as const, chunk: Buffer.from(sse1, 'utf8').toString('base64') },
      { done: false as const, chunk: Buffer.from(sse2, 'utf8').toString('base64') },
      { done: true as const },
    ];
    let idx = 0;

    const billing: PersonalSpeechBillingClient = {
      prepare: vi.fn(async () => ({
        billable: true as const,
        call_id: '00000000-0000-4000-8000-000000000001',
        amount: 0,
        price_revision: 1,
        state: 'prepared' as const,
      })),
      cancel: vi.fn(async () => ({ billable: false as const })),
      startRelayStream: vi.fn(async () => ({ stream_id: 'relay-1' })),
      nextRelayStream: vi.fn(async () => chunks[idx++] ?? { done: true as const }),
      closeRelayStream: vi.fn(async () => ({ closed: true })),
    };

    const synth = new PersonalSpeechSynthesizer({
      appVersion: '0.3.48',
      billing,
      emit: (ev) => events.push(ev),
    });

    const started = await synth.speak({ text: '定好了，明早九点半叫你。' });
    await vi.waitFor(() => {
      expect(events.some((e) => e.type === 'end')).toBe(true);
    });

    expect(billing.prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        plugin_id: BUILTIN_SPEECH_PLUGIN_ID,
        capability_id: BUILTIN_SPEECH_CAPABILITY_ID,
        method: BUILTIN_SPEECH_METHOD,
      }),
    );
    expect(events).toEqual([
      { type: 'chunk', streamId: started.streamId, pcmBase64: 'AA', sampleRate: MIMO_TTS_SAMPLE_RATE },
      { type: 'chunk', streamId: started.streamId, pcmBase64: 'BB', sampleRate: MIMO_TTS_SAMPLE_RATE },
      { type: 'end', streamId: started.streamId },
    ]);
  });

  it('pre-synthesizes sentence 2 concurrently while preserving strict 0 -> 1 chunk ordering', async () => {
    const events: PersonalSpeechEvent[] = [];
    let releaseFirstSentence!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirstSentence = resolve;
    });
    let callIdx = 0;

    const billing: PersonalSpeechBillingClient = {
      prepare: vi.fn(async () => ({
        billable: true as const,
        call_id: `00000000-0000-4000-8000-00000000000${++callIdx}`,
        amount: 0,
        price_revision: 1,
        state: 'prepared' as const,
      })),
      cancel: vi.fn(async () => ({ billable: false as const })),
      startRelayStream: vi.fn(async (input) => ({
        stream_id: input.call_id.endsWith('1') ? 'relay-seq-0' : 'relay-seq-1',
      })),
      nextRelayStream: vi.fn(),
      closeRelayStream: vi.fn(async () => ({ closed: true })),
    };

    const seqSteps: Record<string, number> = { 'relay-seq-0': 0, 'relay-seq-1': 0 };
    (billing.nextRelayStream as ReturnType<typeof vi.fn>).mockImplementation(async (_pkg, streamId: string) => {
      const step = seqSteps[streamId] ?? 0;
      seqSteps[streamId] = step + 1;
      if (streamId === 'relay-seq-0') {
        if (step === 0) {
          await firstGate;
          return {
            done: false,
            chunk: Buffer.from(
              `data: ${JSON.stringify({ choices: [{ delta: { audio: { data: 'SEQ0_A' } } }] })}\n\n`,
            ).toString('base64'),
          };
        }
        return { done: true };
      }
      // Sentence 1 finishes immediately BEFORE sentence 0 even releases!
      if (step === 0) {
        return {
          done: false,
          chunk: Buffer.from(
            `data: ${JSON.stringify({ choices: [{ delta: { audio: { data: 'SEQ1_B' } } }] })}\n\n`,
          ).toString('base64'),
        };
      }
      return { done: true };
    });

    const synth = new PersonalSpeechSynthesizer({
      appVersion: '0.3.48',
      billing,
      emit: (ev) => events.push(ev),
    });

    await synth.enqueue({ streamId: 'sess-pipe', text: '先盯华南新能源科技，' });
    await synth.enqueue({ streamId: 'sess-pipe', text: '它的三条风险线同时亮红灯。' });
    await synth.finish('sess-pipe');

    // Wait until sentence 1 has already finished pre-synthesizing in the background
    await vi.waitFor(() => {
      expect(seqSteps['relay-seq-1']).toBeGreaterThanOrEqual(2);
    });
    // Sentence 1 MUST be buffered, NOT emitted ahead of sentence 0!
    expect(events).toEqual([]);

    // Now release sentence 0 -> chunks emit in strict 0 -> 1 order followed by end
    releaseFirstSentence();
    await vi.waitFor(() => {
      expect(events.some((e) => e.type === 'end')).toBe(true);
    });

    expect(events).toEqual([
      { type: 'chunk', streamId: 'sess-pipe', pcmBase64: 'SEQ0_A', sampleRate: MIMO_TTS_SAMPLE_RATE },
      { type: 'chunk', streamId: 'sess-pipe', pcmBase64: 'SEQ1_B', sampleRate: MIMO_TTS_SAMPLE_RATE },
      { type: 'end', streamId: 'sess-pipe' },
    ]);
  });

  it('marks edge_speech_not_configured errors as unavailable', async () => {
    const events: PersonalSpeechEvent[] = [];
    const billing: PersonalSpeechBillingClient = {
      prepare: vi.fn(async () => ({
        billable: true,
        call_id: 'edge-call-1',
        billing_mode: 'per_call',
        amount: 0,
        charged_amount: 0,
        minimum_credits: 0,
        price_revision: 1,
        state: 'prepared',
      })),
      cancel: vi.fn(async () => ({
        billable: true,
        call_id: 'edge-call-1',
        billing_mode: 'per_call',
        amount: 0,
        charged_amount: 0,
        minimum_credits: 0,
        price_revision: 1,
        state: 'released',
      })),
      startRelayStream: vi.fn(async () => {
        throw Object.assign(new Error('组织 Edge 尚未启用语音合成服务。'), {
          code: 'edge_speech_not_configured',
        });
      }),
      nextRelayStream: vi.fn(async () => ({ done: true as const })),
      closeRelayStream: vi.fn(async () => ({ closed: true })),
    };

    const synth = new PersonalSpeechSynthesizer({
      appVersion: '0.3.48',
      billing,
      emit: (ev) => events.push(ev),
    });
    await synth.speak({ streamId: 'sess-edge-err', text: '测试语音不可用提示。' });
    await vi.waitFor(() => {
      expect(events.some((e) => e.type === 'error')).toBe(true);
    });
    expect(events[0]).toEqual({
      type: 'error',
      streamId: 'sess-edge-err',
      message: '组织 Edge 尚未启用语音合成服务。',
      unavailable: true,
    });
  });
});
