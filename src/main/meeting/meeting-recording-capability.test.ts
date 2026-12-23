import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { builtinRecordingCapability } from '../builtin-capabilities/recording-capability';
import { MeetingManager } from './meeting-manager';
import * as meetingTranscription from './meeting-transcription';

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => process.cwd() },
  BrowserWindow: class {},
  dialog: { showSaveDialog: vi.fn(), showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn(async () => undefined), showItemInFolder: vi.fn() },
}));

function makeManager(dir: string) {
  let currentSettings = {
    preferredExportTarget: 'markdown',
    defaultSource: 'microphone' as const,
  };
  const fakeStore = {
    meetingSettings: () => ({ ...currentSettings }),
    setMeetingSettings: async (patch: Record<string, unknown>) => {
      currentSettings = { ...currentSettings, ...patch };
      return { ...currentSettings };
    },
    activeOrganizationId: () => null,
  };
  const manager = new MeetingManager({
    userDataPath: dir,
    store: fakeStore as never,
    audioService: {
      startSession: vi.fn(),
    } as never,
    creditBilling: {} as never,
    seedCloudUrl: 'https://seed.test',
    getAccessToken: async () => 'token',
    getCurrentUser: () => null,
    getLocale: () => 'zh-CN',
    resolveTranscriptionPluginVersion: async () => '1.0.0',
    runAI: async () => ({ object: {}, raw_text: '{}' }),
    emitEvent: () => undefined,
  });
  manager.initialize();
  return manager;
}

describe('builtin.recording capability & transcribe_audio', () => {
  const dirs: string[] = [];

  afterEach(() => {
    vi.restoreAllMocks();
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exposes 10 agent tools and the plugin-only export result method', () => {
    expect(builtinRecordingCapability.methods.map((m) => m.name)).toEqual([
      'status',
      'start',
      'pause',
      'resume',
      'stop',
      'cancel',
      'switch_source',
      'list',
      'get',
      'record_export',
      'transcribe_audio',
    ]);
    for (const method of builtinRecordingCapability.methods) {
      if (method.name === 'record_export') {
        expect(method.annotations?.['agent.tool']).toBeUndefined();
      } else {
        expect(method.annotations?.['agent.tool']).toBe(true);
      }
    }
  });

  it('routes pause, resume, cancel, and switch_source and validates switch_source args', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-recording-cap-'));
    dirs.push(dir);
    const manager = makeManager(dir);

    const pauseSpy = vi.spyOn(manager, 'pause').mockResolvedValue({ activeMeeting: null } as never);
    const resumeSpy = vi.spyOn(manager, 'resume').mockResolvedValue({ activeMeeting: null } as never);
    const cancelSpy = vi.spyOn(manager, 'cancel').mockResolvedValue({ ok: true } as never);
    const switchSpy = vi.spyOn(manager, 'switchSource').mockResolvedValue({ activeMeeting: null } as never);

    await manager.handleCapabilityInvoke('pause', {});
    await manager.handleCapabilityInvoke('resume', {});
    await manager.handleCapabilityInvoke('cancel', {});
    await manager.handleCapabilityInvoke('switch_source', { source: 'system' });

    expect(pauseSpy).toHaveBeenCalledTimes(1);
    expect(resumeSpy).toHaveBeenCalledTimes(1);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(switchSpy).toHaveBeenCalledWith('system');

    await expect(
      manager.handleCapabilityInvoke('switch_source', { source: 'bluetooth' }),
    ).rejects.toMatchObject({ code: 'invalid_request' });

    await expect(
      manager.handleCapabilityInvoke('unknown_method', {}),
    ).rejects.toMatchObject({ code: 'meeting_method_unsupported' });
  });

  it('validates transcribe_audio inputs (missing, unsupported format, too large)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-recording-transcribe-err-'));
    dirs.push(dir);
    const manager = makeManager(dir);

    await expect(
      manager.handleCapabilityInvoke('transcribe_audio', {}),
    ).rejects.toMatchObject({ code: 'invalid_request' });

    await expect(
      manager.handleCapabilityInvoke('transcribe_audio', {
        audio_base64: Buffer.from('hello').toString('base64'),
        filename: 'notes.txt',
      }),
    ).rejects.toMatchObject({ code: 'unsupported_audio_format' });

    const oversized = Buffer.alloc(25 * 1024 * 1024 + 1, 1).toString('base64');
    await expect(
      manager.handleCapabilityInvoke('transcribe_audio', {
        audio_base64: oversized,
        filename: 'big.wav',
      }),
    ).rejects.toMatchObject({ code: 'audio_too_large' });
  });

  it('transcribes base64 audio with data URL prefix and persists when save_to_meeting is true', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-recording-transcribe-ok-'));
    dirs.push(dir);
    const manager = makeManager(dir);

    const transcribeSpy = vi
      .spyOn(meetingTranscription, 'transcribeAudioInput')
      .mockImplementation(async (input) => {
        expect(input.ext).toBe('.wav');
        expect(input.audioBuffer?.toString('utf8')).toBe('RIFF-DEMO');
        input.onDurationResolved?.(4200);
        input.onSegment({ speakerIndex: 1, startMs: 0, endMs: 2100, text: '你好世界' });
        input.onSegment({ speakerIndex: 2, startMs: 2100, endMs: 4200, text: '收到' });
      });

    const dataUrl = `data:audio/wav;base64,${Buffer.from('RIFF-DEMO').toString('base64')}`;
    const result = (await manager.handleCapabilityInvoke('transcribe_audio', {
      audio_base64: dataUrl,
      language: 'zh',
    })) as {
      text: string;
      duration_ms: number;
      language: string;
      segments: Array<{ speaker: string; speaker_index: number; start_ms: number; end_ms: number; text: string }>;
      meeting_id?: string;
    };

    expect(transcribeSpy).toHaveBeenCalledTimes(1);
    expect(result.text).toBe('你好世界\n收到');
    expect(result.duration_ms).toBe(4200);
    expect(result.language).toBe('zh');
    expect(result.segments).toEqual([
      { speaker: '说话人 1', speaker_index: 1, start_ms: 0, end_ms: 2100, text: '你好世界' },
      { speaker: '说话人 2', speaker_index: 2, start_ms: 2100, end_ms: 4200, text: '收到' },
    ]);
    expect(result.meeting_id).toBeUndefined();

    const saved = (await manager.handleCapabilityInvoke('transcribe_audio', {
      audio_base64: Buffer.from('RIFF-DEMO').toString('base64'),
      filename: 'standup.wav',
      save_to_meeting: true,
      title: '晨会录音',
    })) as { meeting_id?: string };

    expect(typeof saved.meeting_id).toBe('string');
    const detail = manager.get(saved.meeting_id!);
    expect(detail?.meeting.title).toBe('晨会录音');
    expect(detail?.meeting.duration_ms).toBe(4200);
    expect(detail?.segments).toHaveLength(2);
    expect(detail?.segments[0]?.speaker_name).toBe('说话人 1');
  });
});
