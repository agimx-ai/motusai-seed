import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { dialog } from 'electron';
import type { SeedEvent } from '../../shared/contracts';
import type {
  WorkbenchWorkmateGovernance,
  WorkmateAttachment,
  WorkmateDirectory,
  WorkmateInviteCode,
  WorkmateInviteCodeInteractionMode,
  WorkmateJoinRequest,
  WorkmateMention,
  WorkmateMessage,
  WorkmateReceipt,
  WorkmateRoom,
  WorkmateRoomDetail,
  WorkmateRoomScope,
  WorkmateShareCard,
  WorkmateUpsertShareCardInput,
} from '../../shared/workmate-contracts';

type WorkmateManagerOptions = {
  userDataPath: string;
  seedCloudUrl: string;
  getAccessToken: (rejectedToken?: string) => Promise<string | undefined>;
  getActiveOrgId: () => string | null;
  emitEvent: (event: SeedEvent) => void;
  onRoomsUpdated?: (rooms: WorkmateRoom[]) => void;
};

/**
 * Built-in Workmate IM client manager.
 *
 * - Persists rooms, ordered messages (by `seq`), and pending receipts in local SQLite (`workmate-cache.db`)
 *   so client restarts and transient offline windows never lose history or cursor position.
 * - Real-time updates reuse Seed's single global authenticated Cloud `/api/v1/ws` connection
 *   via `watchCloudAccountEvents` (zero duplicate sockets).
 */
export class WorkmateManager {
  private readonly db: Database.Database;

  constructor(private readonly options: WorkmateManagerOptions) {
    const dir = join(options.userDataPath, 'workmate');
    mkdirSync(dir, { recursive: true });
    this.db = new Database(join(dir, 'workmate-cache.db'));
    this.db.pragma('journal_mode = WAL');
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS workmate_rooms_cache (
        id TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        last_seq INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS workmate_messages_cache (
        room_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        id TEXT NOT NULL,
        json TEXT NOT NULL,
        PRIMARY KEY (room_id, seq)
      );
      CREATE TABLE IF NOT EXISTS workmate_receipts_cache (
        id TEXT PRIMARY KEY,
        json TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        org_scope TEXT NOT NULL DEFAULT ''
      );
    `);
    this.ensureColumn('workmate_receipts_cache', 'org_scope', "TEXT NOT NULL DEFAULT ''");
  }

  private ensureColumn(table: string, column: string, definition: string): void {
    const cols = this.db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    if (!cols.some((c) => c.name === column)) {
      this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  }

  private activeOrgId(): string | null {
    return this.options.getActiveOrgId()?.trim() || null;
  }

  private roomMatchesOrg(room: WorkmateRoom, orgId: string | null): boolean {
    if (!orgId) return true;
    if (room.org_id === orgId) return true;
    return (
      Array.isArray(room.members) &&
      room.members.some((m) => m.member_kind === 'workbench' && m.workbench_org_id === orgId)
    );
  }

  private receiptMatchesOrg(receipt: WorkmateReceipt, orgId: string | null): boolean {
    if (!orgId) return true;
    if (receipt.workbench_org_id) {
      return receipt.workbench_org_id === orgId;
    }
    const cachedRoom = this.readRoomsCache(orgId).find((r) => r.id === receipt.room_id);
    return Boolean(cachedRoom && this.roomMatchesOrg(cachedRoom, orgId));
  }

  dispose(): void {
    try {
      this.db.close();
    } catch {
      // Ignore close error
    }
  }

  private apiBase(): string {
    return `${this.options.seedCloudUrl.replace(/\/+$/, '')}/api/v1`;
  }

  private async cloudFetch<T>(
    path: string,
    init?: { method?: string; body?: unknown },
    retried = false,
    rejectedToken?: string,
  ): Promise<T> {
    const token = await this.options.getAccessToken(rejectedToken);
    if (!token) {
      throw new Error('请先登录 MotusAI 账号后再使用工作搭子。');
    }
    const response = await fetch(`${this.apiBase()}${path}`, {
      method: init?.method ?? 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        ...(init?.body !== undefined ? { 'content-type': 'application/json' } : {}),
      },
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });

    if (response.status === 401 && !retried) {
      return await this.cloudFetch<T>(path, init, true, token);
    }

    if (!response.ok) {
      let message = `请求失败 (${response.status})`;
      try {
        const errBody = (await response.json()) as { message?: string };
        if (errBody?.message) message = errBody.message;
      } catch {
        // Ignore parse error
      }
      throw new Error(message);
    }

    return (await response.json()) as T;
  }

  private saveRoomsCache(rooms: WorkmateRoom[], replaceAll = false, orgId?: string | null): void {
    const activeOrg = orgId !== undefined ? orgId : this.activeOrgId();
    const upsert = this.db.prepare(
      `INSERT INTO workmate_rooms_cache (id, json, last_seq, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET json = excluded.json, last_seq = excluded.last_seq, updated_at = excluded.updated_at`,
    );
    const tx = this.db.transaction((items: WorkmateRoom[]) => {
      if (replaceAll) {
        const keepIds = new Set(items.map((r) => r.id));
        const existing = this.db
          .prepare('SELECT id, json FROM workmate_rooms_cache')
          .all() as Array<{ id: string; json: string }>;
        const del = this.db.prepare('DELETE FROM workmate_rooms_cache WHERE id = ?');
        for (const row of existing) {
          if (keepIds.has(row.id)) continue;
          if (!activeOrg) {
            del.run(row.id);
            continue;
          }
          try {
            const parsed = JSON.parse(row.json) as WorkmateRoom;
            if (this.roomMatchesOrg(parsed, activeOrg)) {
              del.run(row.id);
            }
          } catch {
            del.run(row.id);
          }
        }
      }
      for (const room of items) {
        upsert.run(room.id, JSON.stringify(room), room.last_seq, room.updated_at);
      }
    });
    tx(rooms);
    this.options.onRoomsUpdated?.(this.readRoomsCache(activeOrg));
  }

  private readRoomsCache(orgId?: string | null): WorkmateRoom[] {
    const activeOrg = orgId !== undefined ? orgId : this.activeOrgId();
    const rows = this.db
      .prepare('SELECT json FROM workmate_rooms_cache ORDER BY updated_at DESC')
      .all() as Array<{ json: string }>;
    return rows
      .map((r) => {
        try {
          return JSON.parse(r.json) as WorkmateRoom;
        } catch {
          return null;
        }
      })
      .filter((r): r is WorkmateRoom => r !== null && this.roomMatchesOrg(r, activeOrg));
  }

  private saveMessagesCache(roomId: string, messages: WorkmateMessage[]): void {
    if (messages.length === 0) return;
    const upsert = this.db.prepare(
      `INSERT INTO workmate_messages_cache (room_id, seq, id, json)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(room_id, seq) DO UPDATE SET id = excluded.id, json = excluded.json`,
    );
    const tx = this.db.transaction((items: WorkmateMessage[]) => {
      for (const msg of items) {
        upsert.run(roomId, msg.seq, msg.id, JSON.stringify(msg));
      }
    });
    tx(messages);
  }

  private readMessagesCache(roomId: string): { messages: WorkmateMessage[]; maxSeq: number } {
    const rows = this.db
      .prepare('SELECT seq, json FROM workmate_messages_cache WHERE room_id = ? ORDER BY seq ASC')
      .all(roomId) as Array<{ seq: number; json: string }>;
    let maxSeq = 0;
    const messages: WorkmateMessage[] = [];
    for (const row of rows) {
      if (row.seq > maxSeq) maxSeq = row.seq;
      try {
        messages.push(JSON.parse(row.json) as WorkmateMessage);
      } catch {
        // Skip corrupt row
      }
    }
    return { messages, maxSeq };
  }

  async upsertShareCard(input: WorkmateUpsertShareCardInput): Promise<WorkmateShareCard | null> {
    const orgId = input.orgId || this.options.getActiveOrgId();
    if (!orgId) {
      throw new Error('请先选择所属组织后再开放工作台搭子。');
    }
    const res = await this.cloudFetch<{ share_card: WorkmateShareCard | null }>(
      `/workmate/workbenches/${encodeURIComponent(input.workbenchId)}/share-card`,
      {
        method: 'PUT',
        body: {
          org_id: orgId,
          workbench_title: input.workbenchTitle,
          ...(input.workbenchIcon !== undefined ? { workbench_icon: input.workbenchIcon } : {}),
          ...(input.scope !== undefined ? { scope: input.scope } : {}),
          ...(input.internalScope !== undefined ? { internal_scope: input.internalScope } : {}),
          ...(input.interactionMode !== undefined ? { interaction_mode: input.interactionMode } : {}),
          ...(input.externalEnabled !== undefined ? { external_enabled: input.externalEnabled } : {}),
          ...(input.externalInteractionMode !== undefined
            ? { external_interaction_mode: input.externalInteractionMode }
            : {}),
          ...(input.externalJoinApproval !== undefined
            ? { external_join_approval: input.externalJoinApproval }
            : {}),
          ...(input.externalRedactionFields !== undefined
            ? { external_redaction_fields: input.externalRedactionFields }
            : {}),
          ...(input.allowedDepartmentIds !== undefined
            ? { allowed_department_ids: input.allowedDepartmentIds }
            : {}),
          ...(input.allowedUserIds !== undefined ? { allowed_user_ids: input.allowedUserIds } : {}),
          ...(input.allowedUsernames !== undefined ? { allowed_usernames: input.allowedUsernames } : {}),
        },
      },
    );
    return res.share_card;
  }

  async getGovernance(input: {
    orgId?: string;
    workbenchId: string;
  }): Promise<WorkbenchWorkmateGovernance> {
    const orgId = input.orgId || this.options.getActiveOrgId();
    if (!orgId) {
      throw new Error('请先选择所属组织。');
    }
    return await this.cloudFetch<WorkbenchWorkmateGovernance>(
      `/workmate/workbenches/${encodeURIComponent(input.workbenchId)}/governance?org_id=${encodeURIComponent(orgId)}`,
    );
  }

  async rotateShareCode(input: {
    orgId?: string;
    workbenchId: string;
  }): Promise<WorkmateShareCard> {
    const orgId = input.orgId || this.options.getActiveOrgId();
    if (!orgId) throw new Error('请先选择所属组织。');
    const res = await this.cloudFetch<{ share_card: WorkmateShareCard }>(
      `/workmate/workbenches/${encodeURIComponent(input.workbenchId)}/rotate-code`,
      { method: 'POST', body: { org_id: orgId } },
    );
    return res.share_card;
  }

  async createInviteCode(input: {
    orgId?: string;
    workbenchId: string;
    label: string;
    interactionMode?: WorkmateInviteCodeInteractionMode;
    requireApproval?: boolean | null;
    expiresInDays?: number | null;
    maxUses?: number | null;
  }): Promise<WorkmateInviteCode> {
    const orgId = input.orgId || this.options.getActiveOrgId();
    if (!orgId) throw new Error('请先选择所属组织。');
    const res = await this.cloudFetch<{ invite_code: WorkmateInviteCode }>(
      `/workmate/workbenches/${encodeURIComponent(input.workbenchId)}/invite-codes`,
      {
        method: 'POST',
        body: {
          org_id: orgId,
          label: input.label,
          ...(input.interactionMode !== undefined ? { interaction_mode: input.interactionMode } : {}),
          ...(input.requireApproval !== undefined ? { require_approval: input.requireApproval } : {}),
          ...(input.expiresInDays !== undefined ? { expires_in_days: input.expiresInDays } : {}),
          ...(input.maxUses !== undefined ? { max_uses: input.maxUses } : {}),
        },
      },
    );
    return res.invite_code;
  }

  async revokeInviteCode(input: {
    codeId: string;
    disconnectRooms?: boolean;
  }): Promise<{ invite_code: WorkmateInviteCode; disconnected_room_ids: string[] }> {
    const qs = input.disconnectRooms ? '?disconnect_rooms=true' : '';
    return await this.cloudFetch<{ invite_code: WorkmateInviteCode; disconnected_room_ids: string[] }>(
      `/workmate/invite-codes/${encodeURIComponent(input.codeId)}${qs}`,
      { method: 'DELETE' },
    );
  }

  async reviewJoinRequest(input: {
    requestId: string;
    decision: 'approved' | 'rejected';
  }): Promise<WorkmateJoinRequest> {
    const res = await this.cloudFetch<{ join_request: WorkmateJoinRequest }>(
      `/workmate/join-requests/${encodeURIComponent(input.requestId)}/review`,
      { method: 'POST', body: { decision: input.decision } },
    );
    this.options.emitEvent({ type: 'workmate.changed' });
    return res.join_request;
  }

  async disconnectRoom(input: {
    orgId?: string;
    workbenchId: string;
    roomId: string;
  }): Promise<{ ok: true }> {
    const orgId = input.orgId || this.options.getActiveOrgId();
    if (!orgId) throw new Error('请先选择所属组织。');
    const res = await this.cloudFetch<{ ok: true }>(
      `/workmate/workbenches/${encodeURIComponent(input.workbenchId)}/rooms/${encodeURIComponent(input.roomId)}?org_id=${encodeURIComponent(orgId)}`,
      { method: 'DELETE' },
    );
    this.options.emitEvent({ type: 'workmate.changed', roomId: input.roomId });
    return res;
  }

  async resolveShareCard(code: string): Promise<WorkmateShareCard> {
    const res = await this.cloudFetch<{ share_card: WorkmateShareCard }>(
      `/workmate/share-cards/${encodeURIComponent(code.trim().toUpperCase())}`,
    );
    return res.share_card;
  }

  async getDirectory(): Promise<WorkmateDirectory> {
    const activeOrgId = this.options.getActiveOrgId()?.trim() || null;
    const qs = activeOrgId ? `?org_id=${encodeURIComponent(activeOrgId)}` : '';
    const directory = await this.cloudFetch<WorkmateDirectory>(`/workmate/directory${qs}`);
    const colleagues = Array.isArray(directory?.colleagues) ? directory.colleagues : [];
    const workbenches = Array.isArray(directory?.workbenches) ? directory.workbenches : [];
    if (!activeOrgId) {
      return { colleagues, workbenches };
    }
    return {
      colleagues: colleagues.filter((item) => item.org_id === activeOrgId),
      workbenches: workbenches.filter((item) => item.org_id === activeOrgId),
    };
  }

  async listRooms(opts?: { scope?: 'all' | WorkmateRoomScope; q?: string }): Promise<WorkmateRoom[]> {
    const activeOrgId = this.activeOrgId();
    const params = new URLSearchParams();
    if (opts?.scope && opts.scope !== 'all') params.set('scope', opts.scope);
    if (opts?.q?.trim()) params.set('q', opts.q.trim());
    if (activeOrgId) params.set('org_id', activeOrgId);
    const qs = params.toString();
    try {
      const res = await this.cloudFetch<{ rooms: WorkmateRoom[] }>(
        `/workmate/rooms${qs ? `?${qs}` : ''}`,
      );
      const rawRooms = Array.isArray(res?.rooms) ? res.rooms : [];
      const filteredRooms = activeOrgId
        ? rawRooms.filter((room) => this.roomMatchesOrg(room, activeOrgId))
        : rawRooms;
      if (!opts?.scope || opts.scope === 'all') {
        if (!opts?.q?.trim()) {
          this.saveRoomsCache(filteredRooms, true, activeOrgId);
        }
      }
      return filteredRooms;
    } catch {
      const cached = this.readRoomsCache(activeOrgId);
      const q = opts?.q?.trim().toLowerCase() ?? '';
      return cached.filter((room) => {
        if (opts?.scope && opts.scope !== 'all' && room.scope !== opts.scope) return false;
        if (!q) return true;
        return (
          room.title.toLowerCase().includes(q) ||
          room.last_message_preview.toLowerCase().includes(q)
        );
      });
    }
  }

  async createRoom(input: {
    title?: string;
    subtitle?: string;
    memberUserIds?: string[];
    shareCodes?: string[];
  }): Promise<WorkmateRoomDetail> {
    const orgId = this.options.getActiveOrgId();
    const res = await this.cloudFetch<WorkmateRoomDetail>('/workmate/rooms', {
      method: 'POST',
      body: {
        ...(input.title ? { title: input.title } : {}),
        ...(input.subtitle ? { subtitle: input.subtitle } : {}),
        ...(orgId ? { org_id: orgId } : {}),
        ...(input.memberUserIds?.length ? { member_user_ids: input.memberUserIds } : {}),
        ...(input.shareCodes?.length ? { share_codes: input.shareCodes } : {}),
      },
    });
    this.saveRoomsCache([res.room]);
    this.saveMessagesCache(res.room.id, res.messages);
    return res;
  }

  async getRoomDetail(roomId: string): Promise<WorkmateRoomDetail> {
    const cached = this.readMessagesCache(roomId);
    const hasReceipts = cached.messages.some((m) => Boolean(m.receipt_id));
    const afterSeq = hasReceipts ? 0 : cached.maxSeq;
    try {
      const res = await this.cloudFetch<WorkmateRoomDetail>(
        `/workmate/rooms/${encodeURIComponent(roomId)}?after_seq=${afterSeq}`,
      );
      this.saveRoomsCache([res.room]);
      this.saveMessagesCache(roomId, res.messages);
      const merged = this.readMessagesCache(roomId).messages;
      return { room: res.room, messages: merged };
    } catch (err) {
      const cachedRoom = this.readRoomsCache().find((r) => r.id === roomId);
      if (cachedRoom) {
        return { room: cachedRoom, messages: cached.messages };
      }
      throw err;
    }
  }

  async renameRoom(roomId: string, title: string): Promise<WorkmateRoomDetail> {
    const res = await this.cloudFetch<WorkmateRoomDetail>(
      `/workmate/rooms/${encodeURIComponent(roomId)}`,
      {
        method: 'PATCH',
        body: { title: title.trim() },
      },
    );
    this.saveRoomsCache([res.room]);
    this.saveMessagesCache(roomId, res.messages);
    this.options.emitEvent({ type: 'workmate.changed', roomId });
    return res;
  }

  async deleteRoom(roomId: string): Promise<{ action: 'deleted' | 'left'; room_id: string }> {
    const res = await this.cloudFetch<{ action: 'deleted' | 'left'; room_id: string }>(
      `/workmate/rooms/${encodeURIComponent(roomId)}`,
      { method: 'DELETE' },
    );
    this.db.prepare('DELETE FROM workmate_rooms_cache WHERE id = ?').run(roomId);
    this.db.prepare('DELETE FROM workmate_messages_cache WHERE room_id = ?').run(roomId);
    this.options.onRoomsUpdated?.(this.readRoomsCache());
    this.options.emitEvent({ type: 'workmate.changed', roomId });
    return res;
  }

  async addRoomMembers(
    roomId: string,
    input: { memberUserIds?: string[]; shareCodes?: string[] },
  ): Promise<WorkmateRoomDetail> {
    const res = await this.cloudFetch<WorkmateRoomDetail>(
      `/workmate/rooms/${encodeURIComponent(roomId)}/members`,
      {
        method: 'POST',
        body: {
          ...(input.memberUserIds?.length ? { member_user_ids: input.memberUserIds } : {}),
          ...(input.shareCodes?.length ? { share_codes: input.shareCodes } : {}),
        },
      },
    );
    this.saveRoomsCache([res.room]);
    this.saveMessagesCache(roomId, res.messages);
    return res;
  }

  async markRoomRead(roomId: string, seq?: number): Promise<{ last_read_seq: number }> {
    const res = await this.cloudFetch<{ last_read_seq: number }>(
      `/workmate/rooms/${encodeURIComponent(roomId)}/read`,
      {
        method: 'POST',
        body: seq !== undefined ? { seq } : {},
      },
    );
    const cachedRoom = this.readRoomsCache().find((r) => r.id === roomId);
    if (cachedRoom) {
      const nextReadSeq = Math.max(cachedRoom.last_read_seq, res.last_read_seq);
      const nextUnread = Math.max(0, cachedRoom.last_seq - nextReadSeq);
      if (nextReadSeq !== cachedRoom.last_read_seq || nextUnread !== cachedRoom.unread_count) {
        this.saveRoomsCache([
          {
            ...cachedRoom,
            last_read_seq: nextReadSeq,
            unread_count: nextUnread,
          },
        ]);
      }
    }
    this.options.emitEvent({ type: 'workmate.changed', roomId });
    return res;
  }

  async uploadAttachment(
    roomId: string,
    input: { filename: string; mimeType: string; dataBase64: string },
    retried = false,
    rejectedToken?: string,
  ): Promise<WorkmateAttachment> {
    const token = await this.options.getAccessToken(rejectedToken);
    if (!token) {
      throw new Error('请先登录 MotusAI 账号后再上传附件。');
    }
    const buffer = Buffer.from(input.dataBase64, 'base64');
    const form = new FormData();
    const blob = new Blob([buffer], { type: input.mimeType || 'application/octet-stream' });
    form.append('file', blob, input.filename || 'attachment');

    const response = await fetch(
      `${this.apiBase()}/workmate/rooms/${encodeURIComponent(roomId)}/attachments`,
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: form,
      },
    );
    if (response.status === 401 && !retried) {
      return await this.uploadAttachment(roomId, input, true, token);
    }
    if (!response.ok) {
      let message = `上传失败 (${response.status})`;
      try {
        const errBody = (await response.json()) as { message?: string };
        if (errBody?.message) message = errBody.message;
      } catch {
        // Ignore parse error
      }
      throw new Error(message);
    }
    const data = (await response.json()) as { attachment: WorkmateAttachment };
    return data.attachment;
  }

  private async fetchAttachmentBuffer(
    roomId: string,
    attachmentId: string,
    retried = false,
    rejectedToken?: string,
  ): Promise<{ mimeType: string; buffer: Buffer }> {
    const token = await this.options.getAccessToken(rejectedToken);
    if (!token) {
      throw new Error('请先登录 MotusAI 账号后再读取附件。');
    }
    const response = await fetch(
      `${this.apiBase()}/workmate/rooms/${encodeURIComponent(roomId)}/attachments/${encodeURIComponent(attachmentId)}`,
      {
        method: 'GET',
        headers: { authorization: `Bearer ${token}` },
      },
    );
    if (response.status === 401 && !retried) {
      return await this.fetchAttachmentBuffer(roomId, attachmentId, true, token);
    }
    if (!response.ok) {
      throw new Error(`读取附件失败 (${response.status})`);
    }
    const arrayBuffer = await response.arrayBuffer();
    const mimeType = response.headers.get('content-type') || 'application/octet-stream';
    return { mimeType, buffer: Buffer.from(arrayBuffer) };
  }

  async readAttachment(
    roomId: string,
    attachmentId: string,
  ): Promise<{ mimeType: string; dataBase64: string }> {
    const { mimeType, buffer } = await this.fetchAttachmentBuffer(roomId, attachmentId);
    return { mimeType, dataBase64: buffer.toString('base64') };
  }

  async saveAttachment(
    roomId: string,
    attachmentId: string,
    filename: string,
  ): Promise<{ saved: boolean; filePath?: string }> {
    const { buffer } = await this.fetchAttachmentBuffer(roomId, attachmentId);
    const { canceled, filePath } = await dialog.showSaveDialog({
      defaultPath: filename || 'attachment',
    });
    if (canceled || !filePath) {
      return { saved: false };
    }
    await writeFile(filePath, buffer);
    return { saved: true, filePath };
  }

  async sendMessage(
    roomId: string,
    input: {
      body: string;
      mentions?: WorkmateMention[];
      attachmentIds?: string[];
      clientMsgId?: string;
    },
  ): Promise<{ message: WorkmateMessage; deduplicated: boolean }> {
    const clientMsgId = input.clientMsgId || randomUUID();
    const res = await this.cloudFetch<{ message: WorkmateMessage; deduplicated: boolean }>(
      `/workmate/rooms/${encodeURIComponent(roomId)}/messages`,
      {
        method: 'POST',
        body: {
          body: input.body,
          client_msg_id: clientMsgId,
          ...(input.mentions?.length ? { mentions: input.mentions } : {}),
          ...(input.attachmentIds?.length ? { attachment_ids: input.attachmentIds } : {}),
        },
      },
    );
    this.saveMessagesCache(roomId, [res.message]);
    return res;
  }

  async listPendingReceipts(): Promise<WorkmateReceipt[]> {
    const activeOrgId = this.activeOrgId();
    const orgScope = activeOrgId ?? '';
    const qs = activeOrgId ? `?org_id=${encodeURIComponent(activeOrgId)}` : '';
    try {
      const res = await this.cloudFetch<{ receipts: WorkmateReceipt[] }>(
        `/workmate/receipts/pending${qs}`,
      );
      const rawReceipts = Array.isArray(res?.receipts) ? res.receipts : [];
      const filteredReceipts = activeOrgId
        ? rawReceipts.filter((r) => this.receiptMatchesOrg(r, activeOrgId))
        : rawReceipts;
      const tx = this.db.transaction((items: WorkmateReceipt[]) => {
        if (activeOrgId) {
          this.db
            .prepare("DELETE FROM workmate_receipts_cache WHERE org_scope = ? OR org_scope = ''")
            .run(orgScope);
        } else {
          this.db.prepare('DELETE FROM workmate_receipts_cache').run();
        }
        const insert = this.db.prepare(
          `INSERT INTO workmate_receipts_cache (id, json, updated_at, org_scope)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at, org_scope = excluded.org_scope`,
        );
        for (const r of items) {
          insert.run(r.id, JSON.stringify(r), r.updated_at, orgScope);
        }
      });
      tx(filteredReceipts);
      return filteredReceipts;
    } catch {
      const rows = (
        activeOrgId
          ? this.db
              .prepare(
                'SELECT json FROM workmate_receipts_cache WHERE org_scope = ? ORDER BY updated_at DESC',
              )
              .all(orgScope)
          : this.db
              .prepare('SELECT json FROM workmate_receipts_cache ORDER BY updated_at DESC')
              .all()
      ) as Array<{ json: string }>;
      return rows
        .map((r) => {
          try {
            return JSON.parse(r.json) as WorkmateReceipt;
          } catch {
            return null;
          }
        })
        .filter((r): r is WorkmateReceipt => r !== null && this.receiptMatchesOrg(r, activeOrgId));
    }
  }

  async decideReceipt(
    receiptId: string,
    input: { status: 'accepted' | 'deferred' | 'rejected'; note?: string },
  ): Promise<{ receipt: WorkmateReceipt; message: WorkmateMessage }> {
    const res = await this.cloudFetch<{ receipt: WorkmateReceipt; message: WorkmateMessage }>(
      `/workmate/receipts/${encodeURIComponent(receiptId)}/decide`,
      {
        method: 'POST',
        body: {
          status: input.status,
          ...(input.note !== undefined ? { note: input.note } : {}),
        },
      },
    );
    this.saveMessagesCache(res.receipt.room_id, [res.message]);
    const cachedRoom = this.readRoomsCache().find((r) => r.id === res.receipt.room_id);
    if (cachedRoom && cachedRoom.pending_receipt_count > 0) {
      this.saveRoomsCache([
        {
          ...cachedRoom,
          pending_receipt_count: Math.max(0, cachedRoom.pending_receipt_count - 1),
        },
      ]);
    }
    this.options.emitEvent({
      type: 'workmate.changed',
      roomId: res.receipt.room_id,
      receiptId: res.receipt.id,
    });
    return res;
  }

  async revokeReceipt(
    receiptId: string,
    reason?: string,
  ): Promise<{ receipt: WorkmateReceipt; message: WorkmateMessage }> {
    const res = await this.cloudFetch<{ receipt: WorkmateReceipt; message: WorkmateMessage }>(
      `/workmate/receipts/${encodeURIComponent(receiptId)}/revoke`,
      {
        method: 'POST',
        body: reason !== undefined ? { reason } : {},
      },
    );
    this.saveMessagesCache(res.receipt.room_id, [res.message]);
    const cachedRoom = this.readRoomsCache().find((r) => r.id === res.receipt.room_id);
    if (cachedRoom && cachedRoom.pending_receipt_count > 0) {
      this.saveRoomsCache([
        {
          ...cachedRoom,
          pending_receipt_count: Math.max(0, cachedRoom.pending_receipt_count - 1),
        },
      ]);
    }
    this.options.emitEvent({
      type: 'workmate.changed',
      roomId: res.receipt.room_id,
      receiptId: res.receipt.id,
    });
    return res;
  }
}
