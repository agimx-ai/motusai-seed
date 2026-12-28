import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type {
  MeetingCloudBinding,
  MeetingCloudProvider,
  MeetingContentScope,
  MeetingDetail,
  MeetingExportRecord,
  MeetingLanguage,
  MeetingOrigin,
  MeetingRecord,
  MeetingSegment,
  MeetingSource,
  MeetingSpeakerSuggestion,
  MeetingStatus,
  MeetingSummary,
  MeetingTranslationLanguage,
  SharedMeetingDetail,
} from '../../shared/meeting';

type Statement = {
  run(...values: unknown[]): { changes: number };
  get(...values: unknown[]): Record<string, unknown> | undefined;
  all(...values: unknown[]): Array<Record<string, unknown>>;
};

type DatabaseConnection = {
  exec(sql: string): void;
  pragma(sql: string, options?: { simple?: boolean }): unknown;
  prepare(sql: string): Statement;
  transaction<TArgs extends unknown[], TResult>(fn: (...args: TArgs) => TResult): (...args: TArgs) => TResult;
  close(): void;
};

type SqliteConstructor = new (
  path: string,
  options?: { readonly?: boolean; fileMustExist?: boolean },
) => DatabaseConnection;

function loadSqlite(): SqliteConstructor {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('better-sqlite3') as SqliteConstructor;
}

export type CreateMeetingInput = {
  id?: string;
  title: string;
  source: MeetingSource;
  status?: MeetingStatus;
  language?: MeetingLanguage;
  translation_language?: MeetingTranslationLanguage;
  keep_audio?: boolean;
  origin?: MeetingOrigin;
};

export type UpdateMeetingPatch = {
  title?: string;
  source?: MeetingSource;
  status?: MeetingStatus;
  language?: MeetingLanguage;
  translation_language?: MeetingTranslationLanguage;
  keep_audio?: boolean;
  audio_file_path?: string | null;
  duration_ms?: number;
  summary?: MeetingSummary | null;
  error_message?: string | null;
  ended_at?: string | null;
};

export type UpsertMeetingExportInput = {
  meeting_id: string;
  target_key: string;
  provider_plugin_id: string;
  capability: string;
  method: string;
  target_label: string;
  status: 'succeeded' | 'failed';
  external_id?: string | null;
  external_url?: string | null;
  local_path?: string | null;
  error_message?: string | null;
  exported_at?: string;
};

export type AppendSegmentInput = {
  id?: string;
  meeting_id: string;
  seq?: number;
  speaker_index: number;
  speaker_user_id?: string | null;
  speaker_name: string;
  start_ms: number;
  end_ms: number;
  text: string;
  translated_text?: string | null;
  is_final?: boolean;
};

export type UpsertSuggestionInput = {
  meeting_id: string;
  speaker_index: number;
  candidate_user_id: string;
  candidate_name: string;
  candidate_avatar: string | null;
  similarity: number;
  margin: number;
  status?: 'pending' | 'accepted' | 'dismissed';
};

function parseSummary(raw: unknown): MeetingSummary | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<MeetingSummary> | null;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      title: typeof parsed.title === 'string' ? parsed.title : '',
      overview: typeof parsed.overview === 'string' ? parsed.overview : '',
      topics: Array.isArray(parsed.topics) ? parsed.topics : [],
      action_items: Array.isArray(parsed.action_items) ? parsed.action_items : [],
      generated_at: typeof parsed.generated_at === 'string' ? parsed.generated_at : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function rowToExportRecord(row: Record<string, unknown>): MeetingExportRecord {
  const status = row.status === 'failed' ? 'failed' : 'succeeded';
  return {
    meeting_id: String(row.meeting_id),
    target_key: String(row.target_key),
    provider_plugin_id: String(row.provider_plugin_id),
    capability: String(row.capability),
    method: String(row.method),
    target_label: String(row.target_label ?? ''),
    status,
    external_id: typeof row.external_id === 'string' && row.external_id ? row.external_id : null,
    external_url: typeof row.external_url === 'string' && row.external_url ? row.external_url : null,
    local_path: typeof row.local_path === 'string' && row.local_path ? row.local_path : null,
    error_message: typeof row.error_message === 'string' && row.error_message ? row.error_message : null,
    exported_at: String(row.exported_at ?? new Date().toISOString()),
  };
}

function parseCloudBinding(row: Record<string, unknown>): MeetingCloudBinding | null {
  const provider = row.cloud_provider === 'edge' || row.cloud_provider === 'cloud' ? (row.cloud_provider as MeetingCloudProvider) : null;
  const remoteId = typeof row.cloud_meeting_id === 'string' && row.cloud_meeting_id.trim() ? row.cloud_meeting_id.trim() : null;
  if (!provider || !remoteId) return null;
  const contentScope: MeetingContentScope =
    row.cloud_content_scope === 'summary_and_transcript' ? 'summary_and_transcript' : 'summary_only';
  return {
    provider,
    provider_plugin_id:
      typeof row.cloud_provider_plugin_id === 'string' && row.cloud_provider_plugin_id.trim()
        ? row.cloud_provider_plugin_id.trim()
        : null,
    remote_id: remoteId,
    content_scope: contentScope,
    content_version: Math.max(1, Number(row.cloud_content_version ?? 1)),
    content_hash: typeof row.cloud_content_hash === 'string' ? row.cloud_content_hash : '',
    web_url: typeof row.cloud_web_url === 'string' && row.cloud_web_url.trim() ? row.cloud_web_url.trim() : null,
    published_at:
      typeof row.cloud_published_at === 'string' && row.cloud_published_at.trim()
        ? row.cloud_published_at.trim()
        : String(row.updated_at ?? new Date().toISOString()),
    is_actively_shared: Number(row.cloud_shared_active ?? 0) !== 0,
  };
}

function rowToMeetingRecord(row: Record<string, unknown>, exports: MeetingExportRecord[] = []): MeetingRecord {
  return {
    id: String(row.id),
    title: String(row.title ?? ''),
    source: (row.source as MeetingSource) || 'microphone',
    status: (row.status as MeetingStatus) || 'completed',
    language: (row.language as MeetingLanguage) || 'auto',
    translation_language: (row.translation_language as MeetingTranslationLanguage) || '',
    keep_audio: Number(row.keep_audio) !== 0,
    origin: (row.origin as MeetingOrigin) || 'desktop',
    audio_file_path: typeof row.audio_file_path === 'string' && row.audio_file_path ? row.audio_file_path : null,
    duration_ms: Number(row.duration_ms ?? 0),
    summary: parseSummary(row.summary_json),
    exports,
    cloud: parseCloudBinding(row),
    error_message: typeof row.error_message === 'string' && row.error_message ? row.error_message : null,
    created_at: String(row.created_at),
    updated_at: String(row.updated_at),
    ended_at: typeof row.ended_at === 'string' && row.ended_at ? row.ended_at : null,
  };
}

function rowToSegment(row: Record<string, unknown>): MeetingSegment {
  return {
    id: String(row.id),
    meeting_id: String(row.meeting_id),
    seq: Number(row.seq ?? 0),
    speaker_index: Number(row.speaker_index ?? 1),
    speaker_user_id: typeof row.speaker_user_id === 'string' && row.speaker_user_id ? row.speaker_user_id : null,
    speaker_name: String(row.speaker_name ?? ''),
    start_ms: Number(row.start_ms ?? 0),
    end_ms: Number(row.end_ms ?? 0),
    text: String(row.text ?? ''),
    translated_text: typeof row.translated_text === 'string' && row.translated_text ? row.translated_text : null,
    is_final: Number(row.is_final ?? 1) !== 0,
  };
}

function rowToSuggestion(row: Record<string, unknown>): MeetingSpeakerSuggestion {
  const status = row.status;
  return {
    meeting_id: String(row.meeting_id),
    speaker_index: Number(row.speaker_index ?? 1),
    candidate_user_id: String(row.candidate_user_id),
    candidate_name: String(row.candidate_name ?? ''),
    candidate_avatar: typeof row.candidate_avatar === 'string' && row.candidate_avatar ? row.candidate_avatar : null,
    similarity: Number(row.similarity ?? 0),
    margin: Number(row.margin ?? 0),
    status: status === 'accepted' || status === 'dismissed' ? status : 'pending',
  };
}

/** Persistent SQLite store for built-in Meeting sessions, segments, speaker mappings, and voiceprint suggestions. */
export class MeetingStore {
  private db: DatabaseConnection | null = null;

  constructor(readonly databasePath: string) {}

  open(): void {
    if (this.db) return;
    mkdirSync(dirname(this.databasePath), { recursive: true, mode: 0o700 });
    const Sqlite = loadSqlite();
    const db = new Sqlite(this.databasePath);
    try {
      chmodSync(this.databasePath, 0o600);
    } catch {
      // Ignore permission adjustment on filesystems that disallow chmod.
    }
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.exec(`
      CREATE TABLE IF NOT EXISTS meetings (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        source TEXT NOT NULL,
        status TEXT NOT NULL,
        language TEXT NOT NULL DEFAULT 'auto',
        translation_language TEXT NOT NULL DEFAULT '',
        keep_audio INTEGER NOT NULL DEFAULT 1,
        origin TEXT NOT NULL DEFAULT 'desktop',
        audio_file_path TEXT,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        notes_markdown TEXT NOT NULL DEFAULT '',
        summary_json TEXT,
        obsidian_note_path TEXT,
        error_message TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        ended_at TEXT
      );

      CREATE TABLE IF NOT EXISTS meeting_segments (
        id TEXT PRIMARY KEY,
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        speaker_index INTEGER NOT NULL,
        speaker_user_id TEXT,
        speaker_name TEXT NOT NULL,
        start_ms INTEGER NOT NULL DEFAULT 0,
        end_ms INTEGER NOT NULL DEFAULT 0,
        text TEXT NOT NULL,
        translated_text TEXT,
        is_final INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_meeting_segments_meeting_seq
        ON meeting_segments(meeting_id, seq);

      CREATE TABLE IF NOT EXISTS meeting_speakers (
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        speaker_index INTEGER NOT NULL,
        display_name TEXT NOT NULL,
        user_id TEXT,
        confirmed INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (meeting_id, speaker_index)
      );

      CREATE TABLE IF NOT EXISTS meeting_speaker_suggestions (
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        speaker_index INTEGER NOT NULL,
        candidate_user_id TEXT NOT NULL,
        candidate_name TEXT NOT NULL,
        candidate_avatar TEXT,
        similarity REAL NOT NULL,
        margin REAL NOT NULL,
        status TEXT NOT NULL DEFAULT 'pending',
        updated_at TEXT NOT NULL,
        PRIMARY KEY (meeting_id, speaker_index, candidate_user_id)
      );

      CREATE TABLE IF NOT EXISTS local_voiceprints (
        speaker_key TEXT PRIMARY KEY,
        display_name TEXT NOT NULL,
        user_id TEXT,
        embedding_json TEXT NOT NULL,
        sample_count INTEGER NOT NULL DEFAULT 1,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS meeting_exports (
        meeting_id TEXT NOT NULL REFERENCES meetings(id) ON DELETE CASCADE,
        target_key TEXT NOT NULL,
        provider_plugin_id TEXT NOT NULL,
        capability TEXT NOT NULL,
        method TEXT NOT NULL,
        target_label TEXT NOT NULL,
        status TEXT NOT NULL,
        external_id TEXT,
        external_url TEXT,
        local_path TEXT,
        error_message TEXT,
        exported_at TEXT NOT NULL,
        PRIMARY KEY (meeting_id, target_key)
      );

      CREATE INDEX IF NOT EXISTS idx_meeting_exports_meeting
        ON meeting_exports(meeting_id, exported_at DESC);
    `);

    const existingColumns = new Set(
      db
        .prepare(`PRAGMA table_info(meetings)`)
        .all()
        .map((row) => String(row.name)),
    );
    const cloudColumns: Array<[string, string]> = [
      ['cloud_provider', 'TEXT'],
      ['cloud_provider_plugin_id', 'TEXT'],
      ['cloud_meeting_id', 'TEXT'],
      ['cloud_content_scope', 'TEXT'],
      ['cloud_content_version', 'INTEGER'],
      ['cloud_content_hash', 'TEXT'],
      ['cloud_web_url', 'TEXT'],
      ['cloud_published_at', 'TEXT'],
      ['cloud_shared_active', 'INTEGER NOT NULL DEFAULT 0'],
    ];
    for (const [colName, colType] of cloudColumns) {
      if (!existingColumns.has(colName)) {
        db.exec(`ALTER TABLE meetings ADD COLUMN ${colName} ${colType}`);
      }
    }
    this.db = db;
  }

  close(): void {
    if (!this.db) return;
    this.db.close();
    this.db = null;
  }

  private conn(): DatabaseConnection {
    if (!this.db) this.open();
    return this.db!;
  }

  /** Marks any sessions left mid-recording on previous ungraceful shutdown as completed so transcript/audio remain accessible. */
  recoverInterruptedSessions(): number {
    const now = new Date().toISOString();
    const res = this.conn()
      .prepare(
        `UPDATE meetings
         SET status = 'completed',
             ended_at = COALESCE(ended_at, updated_at, ?),
             updated_at = ?
         WHERE status IN ('recording', 'paused', 'stopping', 'summarizing')`,
      )
      .run(now, now);
    return res.changes;
  }

  create(input: CreateMeetingInput): MeetingRecord {
    const now = new Date().toISOString();
    const id = input.id || randomUUID();
    const language = input.language ?? 'auto';
    const translationLanguage = input.translation_language ?? '';
    const keepAudio = input.keep_audio ?? true;
    const origin = input.origin ?? 'desktop';
    const status = input.status ?? 'recording';
    this.conn()
      .prepare(
        `INSERT INTO meetings (
          id, title, source, status, language, translation_language, keep_audio, origin,
          audio_file_path, duration_ms, summary_json, obsidian_note_path,
          error_message, created_at, updated_at, ended_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0, NULL, NULL, NULL, ?, ?, NULL)`,
      )
      .run(
        id,
        input.title,
        input.source,
        status,
        language,
        translationLanguage,
        keepAudio ? 1 : 0,
        origin,
        now,
        now,
      );
    return this.getRecord(id)!;
  }

  listExports(meetingId: string): MeetingExportRecord[] {
    return this.conn()
      .prepare(`SELECT * FROM meeting_exports WHERE meeting_id = ? ORDER BY exported_at DESC`)
      .all(meetingId)
      .map(rowToExportRecord);
  }

  private listExportsByMeetingIds(meetingIds: string[]): Map<string, MeetingExportRecord[]> {
    const grouped = new Map<string, MeetingExportRecord[]>();
    if (meetingIds.length === 0) return grouped;
    const placeholders = meetingIds.map(() => '?').join(', ');
    const rows = this.conn()
      .prepare(
        `SELECT * FROM meeting_exports WHERE meeting_id IN (${placeholders}) ORDER BY exported_at DESC`,
      )
      .all(...meetingIds);
    for (const row of rows) {
      const record = rowToExportRecord(row);
      const list = grouped.get(record.meeting_id);
      if (list) list.push(record);
      else grouped.set(record.meeting_id, [record]);
    }
    return grouped;
  }

  upsertExport(input: UpsertMeetingExportInput): MeetingExportRecord {
    const exportedAt = input.exported_at ?? new Date().toISOString();
    this.conn()
      .prepare(
        `INSERT INTO meeting_exports (
          meeting_id, target_key, provider_plugin_id, capability, method,
          target_label, status, external_id, external_url, local_path,
          error_message, exported_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(meeting_id, target_key) DO UPDATE SET
          provider_plugin_id = excluded.provider_plugin_id,
          capability = excluded.capability,
          method = excluded.method,
          target_label = excluded.target_label,
          status = excluded.status,
          external_id = excluded.external_id,
          external_url = excluded.external_url,
          local_path = excluded.local_path,
          error_message = excluded.error_message,
          exported_at = excluded.exported_at`,
      )
      .run(
        input.meeting_id,
        input.target_key,
        input.provider_plugin_id,
        input.capability,
        input.method,
        input.target_label,
        input.status,
        input.external_id ?? null,
        input.external_url ?? null,
        input.local_path ?? null,
        input.error_message ?? null,
        exportedAt,
      );
    const row = this.conn()
      .prepare(`SELECT * FROM meeting_exports WHERE meeting_id = ? AND target_key = ?`)
      .get(input.meeting_id, input.target_key)!;
    return rowToExportRecord(row);
  }

  getRecord(id: string): MeetingRecord | null {
    const row = this.conn().prepare(`SELECT * FROM meetings WHERE id = ?`).get(id);
    return row ? rowToMeetingRecord(row, this.listExports(id)) : null;
  }

  get(id: string): MeetingDetail | null {
    const meeting = this.getRecord(id);
    if (!meeting) return null;
    const segmentRows = this.conn()
      .prepare(`SELECT * FROM meeting_segments WHERE meeting_id = ? ORDER BY seq ASC, start_ms ASC`)
      .all(id);
    const suggestionRows = this.conn()
      .prepare(
        `SELECT * FROM meeting_speaker_suggestions
         WHERE meeting_id = ? AND status = 'pending'
         ORDER BY speaker_index ASC, similarity DESC`,
      )
      .all(id);
    return {
      meeting,
      segments: segmentRows.map(rowToSegment),
      suggestions: suggestionRows.map(rowToSuggestion),
    };
  }

  list(query?: string, limit = 100): MeetingRecord[] {
    const trimmed = query?.trim();
    const safeLimit = Math.max(1, Math.min(500, limit));
    const rows = !trimmed
      ? this.conn()
          .prepare(`SELECT * FROM meetings ORDER BY created_at DESC LIMIT ?`)
          .all(safeLimit)
      : (() => {
          const pattern = `%${trimmed.replace(/[%_\\]/g, '\\$&')}%`;
          return this.conn()
            .prepare(
              `SELECT DISTINCT m.*
               FROM meetings m
               LEFT JOIN meeting_segments s ON s.meeting_id = m.id
               WHERE m.title LIKE ? ESCAPE '\\'
                  OR s.text LIKE ? ESCAPE '\\'
               ORDER BY m.created_at DESC
               LIMIT ?`,
            )
            .all(pattern, pattern, safeLimit);
        })();
    const ids = rows.map((row) => String(row.id));
    const exportsByMeeting = this.listExportsByMeetingIds(ids);
    return rows.map((row) => rowToMeetingRecord(row, exportsByMeeting.get(String(row.id)) ?? []));
  }

  update(id: string, patch: UpdateMeetingPatch): MeetingRecord | null {
    const existing = this.getRecord(id);
    if (!existing) return null;
    const sets: string[] = [];
    const values: unknown[] = [];

    if (patch.title !== undefined) {
      sets.push('title = ?');
      values.push(patch.title);
    }
    if (patch.source !== undefined) {
      sets.push('source = ?');
      values.push(patch.source);
    }
    if (patch.status !== undefined) {
      sets.push('status = ?');
      values.push(patch.status);
    }
    if (patch.language !== undefined) {
      sets.push('language = ?');
      values.push(patch.language);
    }
    if (patch.translation_language !== undefined) {
      sets.push('translation_language = ?');
      values.push(patch.translation_language);
    }
    if (patch.keep_audio !== undefined) {
      sets.push('keep_audio = ?');
      values.push(patch.keep_audio ? 1 : 0);
    }
    if (patch.audio_file_path !== undefined) {
      sets.push('audio_file_path = ?');
      values.push(patch.audio_file_path);
    }
    if (patch.duration_ms !== undefined) {
      sets.push('duration_ms = ?');
      values.push(Math.max(0, Math.round(patch.duration_ms)));
    }
    if (patch.summary !== undefined) {
      sets.push('summary_json = ?');
      values.push(patch.summary ? JSON.stringify(patch.summary) : null);
    }
    if (patch.error_message !== undefined) {
      sets.push('error_message = ?');
      values.push(patch.error_message);
    }
    if (patch.ended_at !== undefined) {
      sets.push('ended_at = ?');
      values.push(patch.ended_at);
    }

    if (sets.length === 0) return existing;
    sets.push('updated_at = ?');
    values.push(new Date().toISOString());
    values.push(id);
    this.conn().prepare(`UPDATE meetings SET ${sets.join(', ')} WHERE id = ?`).run(...values);
    return this.getRecord(id);
  }

  updateCloudBinding(id: string, binding: MeetingCloudBinding | null): MeetingRecord | null {
    const existing = this.getRecord(id);
    if (!existing) return null;
    if (!binding) {
      this.conn()
        .prepare(
          `UPDATE meetings
           SET cloud_provider = NULL,
               cloud_provider_plugin_id = NULL,
               cloud_meeting_id = NULL,
               cloud_content_scope = NULL,
               cloud_content_version = NULL,
               cloud_content_hash = NULL,
               cloud_web_url = NULL,
               cloud_published_at = NULL,
               cloud_shared_active = 0
           WHERE id = ?`,
        )
        .run(id);
    } else {
      this.conn()
        .prepare(
          `UPDATE meetings
           SET cloud_provider = ?,
               cloud_provider_plugin_id = ?,
               cloud_meeting_id = ?,
               cloud_content_scope = ?,
               cloud_content_version = ?,
               cloud_content_hash = ?,
               cloud_web_url = ?,
               cloud_published_at = ?,
               cloud_shared_active = ?
           WHERE id = ?`,
        )
        .run(
          binding.provider,
          binding.provider_plugin_id ?? null,
          binding.remote_id,
          binding.content_scope,
          Math.max(1, Math.round(binding.content_version)),
          binding.content_hash,
          binding.web_url ?? null,
          binding.published_at,
          binding.is_actively_shared ? 1 : 0,
          id,
        );
    }
    return this.getRecord(id);
  }

  updateCloudSharedActive(id: string, active: boolean): boolean {
    const existing = this.getRecord(id);
    if (!existing?.cloud) return false;
    const prev = Boolean(existing.cloud.is_actively_shared);
    if (prev === active) return false;
    this.conn()
      .prepare(`UPDATE meetings SET cloud_shared_active = ? WHERE id = ?`)
      .run(active ? 1 : 0, id);
    return true;
  }

  createFromShared(shared: SharedMeetingDetail): MeetingDetail {
    const db = this.conn();
    const id = randomUUID();
    const now = new Date().toISOString();
    const source: MeetingSource =
      shared.source === 'microphone' || shared.source === 'system' || shared.source === 'mixed'
        ? shared.source
        : 'mixed';
    const createdAt = shared.meeting_created_at || shared.created_at || now;
    const tx = db.transaction(() => {
      db.prepare(
        `INSERT INTO meetings (
          id, title, source, status, language, translation_language, keep_audio, origin,
          audio_file_path, duration_ms, summary_json, obsidian_note_path,
          error_message, created_at, updated_at, ended_at
        ) VALUES (?, ?, ?, 'completed', 'auto', '', 0, 'import', NULL, ?, ?, NULL, NULL, ?, ?, ?)`,
      ).run(
        id,
        shared.title || '共享面聊',
        source,
        Math.max(0, Math.round(shared.duration_ms ?? 0)),
        shared.summary ? JSON.stringify(shared.summary) : null,
        createdAt,
        now,
        now,
      );

      if (Array.isArray(shared.segments) && shared.segments.length > 0) {
        const seenSpeakers = new Set<number>();
        const insertSpeaker = db.prepare(
          `INSERT OR IGNORE INTO meeting_speakers (meeting_id, speaker_index, display_name, user_id, confirmed, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        );
        const insertSegment = db.prepare(
          `INSERT INTO meeting_segments (
            id, meeting_id, seq, speaker_index, speaker_user_id, speaker_name,
            start_ms, end_ms, text, translated_text, is_final, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        shared.segments.forEach((seg, idx) => {
          const speakerIdx = Number.isFinite(seg.speaker_index) ? seg.speaker_index : 1;
          if (!seenSpeakers.has(speakerIdx)) {
            seenSpeakers.add(speakerIdx);
            insertSpeaker.run(
              id,
              speakerIdx,
              seg.speaker_name || `发言人 ${speakerIdx}`,
              seg.speaker_user_id ?? null,
              seg.speaker_user_id ? 1 : 0,
              now,
            );
          }
          insertSegment.run(
            randomUUID(),
            id,
            Number.isFinite(seg.seq) ? seg.seq : idx + 1,
            speakerIdx,
            seg.speaker_user_id ?? null,
            seg.speaker_name || `发言人 ${speakerIdx}`,
            Math.max(0, Math.round(seg.start_ms ?? 0)),
            Math.max(0, Math.round(seg.end_ms ?? 0)),
            seg.text ?? '',
            seg.translated_text ?? null,
            seg.is_final === false ? 0 : 1,
            now,
          );
        });
      }
    });
    tx();
    return this.get(id)!;
  }

  delete(id: string): boolean {
    const res = this.conn().prepare(`DELETE FROM meetings WHERE id = ?`).run(id);
    return res.changes > 0;
  }

  appendSegment(input: AppendSegmentInput): MeetingSegment {
    const db = this.conn();
    const id = input.id || randomUUID();
    const now = new Date().toISOString();
    const speakerRow = db
      .prepare(`SELECT display_name, user_id FROM meeting_speakers WHERE meeting_id = ? AND speaker_index = ?`)
      .get(input.meeting_id, input.speaker_index);

    const resolvedName =
      typeof speakerRow?.display_name === 'string' && speakerRow.display_name.trim()
        ? speakerRow.display_name
        : input.speaker_name;
    const resolvedUserId =
      speakerRow?.user_id !== undefined
        ? (typeof speakerRow.user_id === 'string' && speakerRow.user_id ? speakerRow.user_id : null)
        : (input.speaker_user_id ?? null);

    let seq = input.seq;
    if (seq === undefined) {
      const maxRow = db
        .prepare(`SELECT COALESCE(MAX(seq), 0) AS max_seq FROM meeting_segments WHERE meeting_id = ?`)
        .get(input.meeting_id);
      seq = Number(maxRow?.max_seq ?? 0) + 1;
    }

    const insertTx = db.transaction(() => {
      if (!speakerRow) {
        db.prepare(
          `INSERT OR IGNORE INTO meeting_speakers (meeting_id, speaker_index, display_name, user_id, confirmed, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(input.meeting_id, input.speaker_index, resolvedName, resolvedUserId, resolvedUserId ? 1 : 0, now);
      }
      db.prepare(
        `INSERT INTO meeting_segments (
          id, meeting_id, seq, speaker_index, speaker_user_id, speaker_name,
          start_ms, end_ms, text, translated_text, is_final, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.meeting_id,
        seq,
        input.speaker_index,
        resolvedUserId,
        resolvedName,
        Math.max(0, Math.round(input.start_ms)),
        Math.max(0, Math.round(input.end_ms)),
        input.text,
        input.translated_text ?? null,
        input.is_final === false ? 0 : 1,
        now,
      );
      db.prepare(`UPDATE meetings SET updated_at = ? WHERE id = ?`).run(now, input.meeting_id);
    });
    insertTx();
    const inserted = db.prepare(`SELECT * FROM meeting_segments WHERE id = ?`).get(id)!;
    return rowToSegment(inserted);
  }

  updateSegmentTranslation(segmentId: string, translatedText: string | null): void {
    this.conn()
      .prepare(`UPDATE meeting_segments SET translated_text = ? WHERE id = ?`)
      .run(translatedText, segmentId);
  }

  getSpeakerMapping(meetingId: string, speakerIndex: number): { display_name: string; user_id: string | null; confirmed: boolean } | null {
    const row = this.conn()
      .prepare(`SELECT display_name, user_id, confirmed FROM meeting_speakers WHERE meeting_id = ? AND speaker_index = ?`)
      .get(meetingId, speakerIndex);
    if (!row) return null;
    return {
      display_name: String(row.display_name),
      user_id: typeof row.user_id === 'string' && row.user_id ? row.user_id : null,
      confirmed: Number(row.confirmed ?? 0) !== 0,
    };
  }

  listAssignedUserIds(meetingId: string): Set<string> {
    const rows = this.conn()
      .prepare(`SELECT DISTINCT user_id FROM meeting_speakers WHERE meeting_id = ? AND user_id IS NOT NULL AND user_id != ''`)
      .all(meetingId);
    return new Set(rows.map((row) => String(row.user_id)));
  }

  renameSpeaker(meetingId: string, speakerIndex: number, displayName: string, userId?: string | null): void {
    const now = new Date().toISOString();
    const cleanName = displayName.trim();
    if (!cleanName) return;
    const db = this.conn();
    const tx = db.transaction(() => {
      const existing = db
        .prepare(`SELECT user_id FROM meeting_speakers WHERE meeting_id = ? AND speaker_index = ?`)
        .get(meetingId, speakerIndex);
      const nextUserId = userId !== undefined ? userId : (typeof existing?.user_id === 'string' ? existing.user_id : null);
      db.prepare(
        `INSERT INTO meeting_speakers (meeting_id, speaker_index, display_name, user_id, confirmed, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(meeting_id, speaker_index) DO UPDATE SET
           display_name = excluded.display_name,
           user_id = excluded.user_id,
           confirmed = CASE WHEN excluded.user_id IS NOT NULL THEN 1 ELSE confirmed END,
           updated_at = excluded.updated_at`,
      ).run(meetingId, speakerIndex, cleanName, nextUserId, nextUserId ? 1 : 0, now);

      db.prepare(
        `UPDATE meeting_segments
         SET speaker_name = ?, speaker_user_id = ?
         WHERE meeting_id = ? AND speaker_index = ?`,
      ).run(cleanName, nextUserId, meetingId, speakerIndex);

      if (nextUserId) {
        db.prepare(
          `UPDATE meeting_speaker_suggestions
           SET status = CASE WHEN candidate_user_id = ? THEN 'accepted' ELSE 'dismissed' END,
               updated_at = ?
           WHERE meeting_id = ? AND speaker_index = ? AND status = 'pending'`,
        ).run(nextUserId, now, meetingId, speakerIndex);
      }

      db.prepare(`UPDATE meetings SET updated_at = ? WHERE id = ?`).run(now, meetingId);
    });
    tx();
  }

  upsertSuggestion(input: UpsertSuggestionInput): MeetingSpeakerSuggestion | null {
    const now = new Date().toISOString();
    const db = this.conn();
    const existing = db
      .prepare(
        `SELECT status FROM meeting_speaker_suggestions
         WHERE meeting_id = ? AND speaker_index = ? AND candidate_user_id = ?`,
      )
      .get(input.meeting_id, input.speaker_index, input.candidate_user_id);
    if (existing && (existing.status === 'accepted' || existing.status === 'dismissed')) {
      return null;
    }
    const status = input.status ?? 'pending';
    db.prepare(
      `INSERT INTO meeting_speaker_suggestions (
        meeting_id, speaker_index, candidate_user_id, candidate_name, candidate_avatar,
        similarity, margin, status, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(meeting_id, speaker_index, candidate_user_id) DO UPDATE SET
        candidate_name = excluded.candidate_name,
        candidate_avatar = excluded.candidate_avatar,
        similarity = excluded.similarity,
        margin = excluded.margin,
        updated_at = excluded.updated_at`,
    ).run(
      input.meeting_id,
      input.speaker_index,
      input.candidate_user_id,
      input.candidate_name,
      input.candidate_avatar,
      input.similarity,
      input.margin,
      status,
      now,
    );
    const row = db
      .prepare(
        `SELECT * FROM meeting_speaker_suggestions
         WHERE meeting_id = ? AND speaker_index = ? AND candidate_user_id = ?`,
      )
      .get(input.meeting_id, input.speaker_index, input.candidate_user_id);
    return row ? rowToSuggestion(row) : null;
  }

  respondSuggestion(
    meetingId: string,
    speakerIndex: number,
    candidateUserId: string,
    action: 'accept' | 'dismiss',
  ): { accepted: boolean; candidateName: string } | null {
    const db = this.conn();
    const row = db
      .prepare(
        `SELECT * FROM meeting_speaker_suggestions
         WHERE meeting_id = ? AND speaker_index = ? AND candidate_user_id = ?`,
      )
      .get(meetingId, speakerIndex, candidateUserId);
    if (!row) return null;
    const suggestion = rowToSuggestion(row);
    const now = new Date().toISOString();
    if (action === 'dismiss') {
      db.prepare(
        `UPDATE meeting_speaker_suggestions
         SET status = 'dismissed', updated_at = ?
         WHERE meeting_id = ? AND speaker_index = ? AND candidate_user_id = ?`,
      ).run(now, meetingId, speakerIndex, candidateUserId);
      return { accepted: false, candidateName: suggestion.candidate_name };
    }

    const tx = db.transaction(() => {
      db.prepare(
        `UPDATE meeting_speaker_suggestions
         SET status = CASE WHEN candidate_user_id = ? THEN 'accepted' ELSE 'dismissed' END,
             updated_at = ?
         WHERE meeting_id = ? AND speaker_index = ?`,
      ).run(candidateUserId, now, meetingId, speakerIndex);

      db.prepare(
        `UPDATE meeting_speaker_suggestions
         SET status = 'dismissed', updated_at = ?
         WHERE meeting_id = ? AND speaker_index != ? AND candidate_user_id = ? AND status = 'pending'`,
      ).run(now, meetingId, speakerIndex, candidateUserId);

      db.prepare(
        `INSERT INTO meeting_speakers (meeting_id, speaker_index, display_name, user_id, confirmed, updated_at)
         VALUES (?, ?, ?, ?, 1, ?)
         ON CONFLICT(meeting_id, speaker_index) DO UPDATE SET
           display_name = excluded.display_name,
           user_id = excluded.user_id,
           confirmed = 1,
           updated_at = excluded.updated_at`,
      ).run(meetingId, speakerIndex, suggestion.candidate_name, suggestion.candidate_user_id, now);

      db.prepare(
        `UPDATE meeting_segments
         SET speaker_name = ?, speaker_user_id = ?
         WHERE meeting_id = ? AND speaker_index = ?`,
      ).run(suggestion.candidate_name, suggestion.candidate_user_id, meetingId, speakerIndex);

      db.prepare(`UPDATE meetings SET updated_at = ? WHERE id = ?`).run(now, meetingId);
    });
    tx();
    return { accepted: true, candidateName: suggestion.candidate_name };
  }

  listLocalVoiceprints(): Array<{
    speakerKey: string;
    displayName: string;
    userId: string | null;
    embedding: number[];
    sampleCount: number;
  }> {
    const rows = this.conn()
      .prepare(`SELECT speaker_key, display_name, user_id, embedding_json, sample_count FROM local_voiceprints ORDER BY updated_at DESC`)
      .all();
    const out: Array<{
      speakerKey: string;
      displayName: string;
      userId: string | null;
      embedding: number[];
      sampleCount: number;
    }> = [];
    for (const row of rows) {
      try {
        const parsed = JSON.parse(String(row.embedding_json));
        if (!Array.isArray(parsed) || parsed.length < 64) continue;
        out.push({
          speakerKey: String(row.speaker_key),
          displayName: String(row.display_name),
          userId: typeof row.user_id === 'string' && row.user_id ? row.user_id : null,
          embedding: parsed.map(Number),
          sampleCount: Math.max(1, Number(row.sample_count ?? 1)),
        });
      } catch {
        // Ignore malformed local row.
      }
    }
    return out;
  }

  upsertLocalVoiceprint(input: {
    speakerKey: string;
    displayName: string;
    userId?: string | null;
    embedding: number[];
  }): void {
    const db = this.conn();
    const existing = db
      .prepare(`SELECT embedding_json, sample_count FROM local_voiceprints WHERE speaker_key = ?`)
      .get(input.speakerKey);
    let nextEmbedding = input.embedding;
    let nextCount = 1;
    if (existing) {
      try {
        const prev = JSON.parse(String(existing.embedding_json)) as number[];
        const prevCount = Math.min(12, Math.max(1, Number(existing.sample_count ?? 1)));
        if (Array.isArray(prev) && prev.length === input.embedding.length) {
          const merged = prev.map((v, i) => (v * prevCount + input.embedding[i]!) / (prevCount + 1));
          let normSq = 0;
          for (const v of merged) normSq += v * v;
          const norm = Math.sqrt(normSq);
          if (norm > 1e-8) {
            nextEmbedding = merged.map((v) => v / norm);
            nextCount = Math.min(prevCount + 1, 10_000);
          }
        }
      } catch {
        // Overwrite malformed vector cleanly.
      }
    }
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO local_voiceprints (speaker_key, display_name, user_id, embedding_json, sample_count, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(speaker_key) DO UPDATE SET
         display_name = excluded.display_name,
         user_id = COALESCE(excluded.user_id, local_voiceprints.user_id),
         embedding_json = excluded.embedding_json,
         sample_count = excluded.sample_count,
         updated_at = excluded.updated_at`,
    ).run(
      input.speakerKey,
      input.displayName.trim(),
      input.userId ?? null,
      JSON.stringify(nextEmbedding),
      nextCount,
      now,
    );
  }

  clearLocalVoiceprints(): number {
    return this.conn().prepare(`DELETE FROM local_voiceprints`).run().changes;
  }
}
