import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MeetingStore } from './meeting-store';

describe('MeetingStore', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function createStore(): MeetingStore {
    const dir = mkdtempSync(join(tmpdir(), 'seed-meeting-store-'));
    dirs.push(dir);
    const store = new MeetingStore(join(dir, 'meetings.sqlite'));
    store.open();
    return store;
  }

  it('creates, updates, searches, and deletes meetings and cascades child rows', () => {
    const store = createStore();
    const meeting = store.create({
      title: 'Weekly Product Sync',
      source: 'microphone',
      language: 'zh',
    });
    expect(meeting.status).toBe('recording');
    expect(meeting.keep_audio).toBe(true);

    store.appendSegment({
      meeting_id: meeting.id,
      speaker_index: 1,
      speaker_name: '说话人 1',
      start_ms: 0,
      end_ms: 2500,
      text: '今天主要评审新版面聊架构。',
    });
    store.update(meeting.id, {
      status: 'completed',
      duration_ms: 4200,
    });

    const detail = store.get(meeting.id);
    expect(detail?.segments).toHaveLength(1);
    expect(detail?.meeting.status).toBe('completed');
    expect(detail?.meeting.duration_ms).toBe(4200);

    expect(store.list('架构')).toHaveLength(1);
    expect(store.list('不存在的关键词')).toHaveLength(0);

    expect(store.delete(meeting.id)).toBe(true);
    expect(store.get(meeting.id)).toBeNull();
    store.close();
  });

  it('renames speakers atomically across speaker map and historical segments', () => {
    const store = createStore();
    const meeting = store.create({ title: 'Design Review', source: 'mixed' });
    store.appendSegment({
      meeting_id: meeting.id,
      speaker_index: 2,
      speaker_name: '说话人 2',
      start_ms: 1000,
      end_ms: 5000,
      text: 'First point',
    });
    store.appendSegment({
      meeting_id: meeting.id,
      speaker_index: 2,
      speaker_name: '说话人 2',
      start_ms: 6000,
      end_ms: 9000,
      text: 'Second point',
    });

    store.renameSpeaker(meeting.id, 2, 'Kelvin(KT)', 'user-kelvin');
    const segs = store.get(meeting.id)!.segments;
    expect(segs.every((seg) => seg.speaker_name === 'Kelvin(KT)' && seg.speaker_user_id === 'user-kelvin')).toBe(true);
    expect(store.listAssignedUserIds(meeting.id).has('user-kelvin')).toBe(true);

    // Subsequent segments automatically inherit the confirmed speaker mapping.
    const nextSeg = store.appendSegment({
      meeting_id: meeting.id,
      speaker_index: 2,
      speaker_name: '说话人 2',
      start_ms: 10000,
      end_ms: 12000,
      text: 'Third point',
    });
    expect(nextSeg.speaker_name).toBe('Kelvin(KT)');
    expect(nextSeg.speaker_user_id).toBe('user-kelvin');
    store.close();
  });

  it('handles voiceprint suggestion acceptance and prevents duplicate user assignment', () => {
    const store = createStore();
    const meeting = store.create({ title: 'Sprint Planning', source: 'microphone' });
    store.appendSegment({
      meeting_id: meeting.id,
      speaker_index: 1,
      speaker_name: '说话人 1',
      start_ms: 0,
      end_ms: 4000,
      text: 'Let us review velocity.',
    });
    store.upsertSuggestion({
      meeting_id: meeting.id,
      speaker_index: 1,
      candidate_user_id: 'u-1',
      candidate_name: 'Alice',
      candidate_avatar: null,
      similarity: 0.81,
      margin: 0.14,
    });
    store.upsertSuggestion({
      meeting_id: meeting.id,
      speaker_index: 2,
      candidate_user_id: 'u-1',
      candidate_name: 'Alice',
      candidate_avatar: null,
      similarity: 0.69,
      margin: 0.1,
    });

    const outcome = store.respondSuggestion(meeting.id, 1, 'u-1', 'accept');
    expect(outcome).toEqual({ accepted: true, candidateName: 'Alice' });
    const detail = store.get(meeting.id)!;
    expect(detail.segments[0]?.speaker_name).toBe('Alice');
    expect(detail.segments[0]?.speaker_user_id).toBe('u-1');
    // Dismissed everywhere else after accepting u-1 on speaker 1.
    expect(detail.suggestions).toHaveLength(0);
    store.close();
  });

  it('recovers interrupted active recordings on startup without losing data', () => {
    const store = createStore();
    const m = store.create({ title: 'Interrupted', source: 'microphone', status: 'recording' });
    expect(store.recoverInterruptedSessions()).toBe(1);
    expect(store.getRecord(m.id)?.status).toBe('completed');
    store.close();
  });

  it('persists, merges, and clears local voiceprints cleanly', () => {
    const store = createStore();
    const vec1 = new Array<number>(192).fill(0);
    vec1[0] = 1;
    const vec2 = new Array<number>(192).fill(0);
    vec2[1] = 1;

    store.upsertLocalVoiceprint({ speakerKey: 'name:Kelvin', displayName: 'Kelvin', embedding: vec1 });
    store.upsertLocalVoiceprint({ speakerKey: 'name:Kelvin', displayName: 'Kelvin', embedding: vec2 });
    const list = store.listLocalVoiceprints();
    expect(list).toHaveLength(1);
    expect(list[0]?.sampleCount).toBe(2);
    expect(list[0]?.embedding[0]).toBeCloseTo(Math.SQRT1_2, 4);

    expect(store.clearLocalVoiceprints()).toBe(1);
    expect(store.listLocalVoiceprints()).toHaveLength(0);
    store.close();
  });

  it('upserts, lists in batch, updates, and cascades meeting_exports rows', () => {
    const store = createStore();
    const m1 = store.create({ title: 'First', source: 'microphone' });
    const m2 = store.create({ title: 'Second', source: 'system' });

    store.upsertExport({
      meeting_id: m1.id,
      target_key: 'com.example.obsidian/sync/export',
      provider_plugin_id: 'com.example.obsidian',
      capability: 'sync',
      method: 'export',
      target_label: 'Obsidian',
      status: 'succeeded',
      external_id: 'note-1',
      local_path: '/tmp/note-1.md',
      exported_at: '2026-12-19T01:00:00.000Z',
    });
    store.upsertExport({
      meeting_id: m1.id,
      target_key: 'com.example.feishu/docs/export',
      provider_plugin_id: 'com.example.feishu',
      capability: 'docs',
      method: 'export',
      target_label: 'Feishu',
      status: 'failed',
      error_message: 'timeout',
      exported_at: '2026-12-19T02:00:00.000Z',
    });
    store.upsertExport({
      meeting_id: m1.id,
      target_key: 'com.example.feishu/docs/export',
      provider_plugin_id: 'com.example.feishu',
      capability: 'docs',
      method: 'export',
      target_label: 'Feishu Docs',
      status: 'succeeded',
      external_url: 'https://feishu.cn/docx/abc',
      error_message: null,
      exported_at: '2026-12-19T03:00:00.000Z',
    });

    const listed = store.list();
    const foundM1 = listed.find((item) => item.id === m1.id)!;
    const foundM2 = listed.find((item) => item.id === m2.id)!;
    expect(foundM1.exports).toHaveLength(2);
    expect(foundM1.exports[0]?.target_label).toBe('Feishu Docs');
    expect(foundM1.exports[0]?.external_url).toBe('https://feishu.cn/docx/abc');
    expect(foundM1.exports[0]?.error_message).toBeNull();
    expect(foundM2.exports).toHaveLength(0);

    expect(store.get(m1.id)?.meeting.exports).toHaveLength(2);
    expect(store.delete(m1.id)).toBe(true);
    expect(store.listExports(m1.id)).toHaveLength(0);
    store.close();
  });
});
