import { describe, expect, it, vi } from 'vitest';
import {
  HOSTED_TRANSCRIPTION_CAPABILITY_ID,
  HOSTED_TRANSCRIPTION_METHOD,
  HOSTED_TRANSCRIPTION_PLUGIN_ID,
  encodePcm16Wav,
  transcribeWorkbenchVoicePcm,
  type WorkbenchVoiceBillingClient,
} from './workbench-voice';

describe('workbench voice transcription', () => {
  it('encodes canonical 16kHz mono PCM16 WAV headers', () => {
    const pcm = Buffer.from([1, 0, 2, 0, 3, 0, 4, 0]);
    const wav = encodePcm16Wav(pcm, 16_000, 1);
    expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(wav.readUInt32LE(4)).toBe(36 + pcm.length);
    expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(wav.readUInt16LE(22)).toBe(1);
    expect(wav.readUInt32LE(24)).toBe(16_000);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.readUInt32LE(40)).toBe(pcm.length);
    expect(wav.subarray(44).equals(pcm)).toBe(true);
  });

  it('transcribes PCM audio through Cloud request_response relay and records billing charge', async () => {
    const onCharge = vi.fn();
    const creditBilling: WorkbenchVoiceBillingClient = {
      relayControl: vi.fn(async () => ({ payload: 'request_response' })),
      prepare: vi.fn(async () => ({
        billable: true as const,
        call_id: '00000000-0000-4000-8000-000000000001',
        amount: 1,
        charged_amount: null,
        price_revision: 1,
        state: 'prepared' as const,
      })),
      relay: vi.fn(async () => ({
        payload: { choices: [{ message: { content: '  帮我把这个表格加上分页  ' } }] },
        billing: { state: 'settled' as const, call_id: '00000000-0000-4000-8000-000000000001', charged_amount: 1 },
      })),
      cancel: vi.fn(),
    };

    const text = await transcribeWorkbenchVoicePcm({
      pcm: Buffer.alloc(3200, 1),
      sampleRate: 16_000,
      channels: 1,
      locale: 'zh-CN',
      pluginVersion: '1.0.0',
      creditBilling,
      onCharge,
    });

    expect(text).toBe('帮我把这个表格加上分页');
    expect(creditBilling.prepare).toHaveBeenCalledWith(
      expect.objectContaining({
        plugin_id: HOSTED_TRANSCRIPTION_PLUGIN_ID,
        plugin_version: '1.0.0',
        capability_id: HOSTED_TRANSCRIPTION_CAPABILITY_ID,
        method: HOSTED_TRANSCRIPTION_METHOD,
      }),
    );
    expect(onCharge).toHaveBeenCalledWith(HOSTED_TRANSCRIPTION_PLUGIN_ID, 1);
    expect(creditBilling.cancel).not.toHaveBeenCalled();
  });

  it('cancels billing invocation when Cloud relay fails', async () => {
    const creditBilling: WorkbenchVoiceBillingClient = {
      relayControl: vi.fn(async () => {
        throw Object.assign(new Error('unsupported'), { code: 'credit_relay_control_unsupported' });
      }),
      prepare: vi.fn(async () => ({
        billable: true as const,
        call_id: '00000000-0000-4000-8000-000000000002',
        amount: 2,
        charged_amount: null,
        price_revision: 1,
        state: 'prepared' as const,
      })),
      relay: vi.fn(async () => {
        throw new Error('upstream unavailable');
      }),
      cancel: vi.fn(async () => ({
        billable: true as const,
        call_id: '00000000-0000-4000-8000-000000000002',
        amount: 2,
        charged_amount: null,
        price_revision: 1,
        state: 'released' as const,
      })),
    };

    await expect(
      transcribeWorkbenchVoicePcm({
        pcm: Buffer.alloc(640, 2),
        sampleRate: 16_000,
        channels: 1,
        locale: 'en-US',
        pluginVersion: '1.0.0',
        creditBilling,
      }),
    ).rejects.toThrow('upstream unavailable');

    expect(creditBilling.cancel).toHaveBeenCalledWith('00000000-0000-4000-8000-000000000002');
  });
});
