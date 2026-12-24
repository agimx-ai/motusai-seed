import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { WorkmateManager } from './workmate-manager';

vi.mock('electron', () => ({
  dialog: { showSaveDialog: vi.fn() },
}));

describe('WorkmateManager.getDirectory organization isolation', () => {
  const dirs: string[] = [];
  const managers: WorkmateManager[] = [];

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const mgr of managers.splice(0)) mgr.dispose();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function createManager(getActiveOrgId: () => string | null) {
    const userDataPath = mkdtempSync(join(tmpdir(), 'seed-workmate-test-'));
    dirs.push(userDataPath);
    const mgr = new WorkmateManager({
      userDataPath,
      seedCloudUrl: 'https://cloud.example.com',
      getAccessToken: async () => 'token-1',
      getActiveOrgId,
      emitEvent: vi.fn(),
    });
    managers.push(mgr);
    return mgr;
  }

  it('passes active org_id to Cloud and filters out colleagues and workbenches from other organizations', async () => {
    const orgA = 'ed8f512e-8aa9-4665-82e6-faa2ca9999a9';
    const orgB = '2f36f975-dec2-4d44-8984-975e18d41bfa';
    let currentOrg: string | null = orgB;
    const requestedUrls: string[] = [];

    // Simulate an older Cloud deployment that ignores org_id and returns AGIMX data
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        requestedUrls.push(String(url));
        return new Response(
          JSON.stringify({
            colleagues: [
              { user_id: 'u-agimx', name: 'Yeuolir', username: 'yeuolir', avatar_url: null, org_id: orgA, org_name: 'AGIMX' },
              { user_id: 'u-other', name: 'Alice', username: 'alice', avatar_url: null, org_id: orgB, org_name: '爱索尔 VPN' },
            ],
            workbenches: [
              {
                id: 'sc-1',
                share_code: 'WM-AGIMX',
                org_id: orgA,
                org_name: 'AGIMX',
                workbench_id: 'wb-a',
                workbench_title: 'AGIMX 看板',
                scope: 'internal',
                active: true,
              },
              {
                id: 'sc-2',
                share_code: 'WM-EPL',
                org_id: orgB,
                org_name: '爱索尔 VPN',
                workbench_id: 'wb-b',
                workbench_title: '会议行动看板',
                scope: 'internal',
                active: true,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );

    const mgr = createManager(() => currentOrg);
    const dirB = await mgr.getDirectory();
    expect(requestedUrls[0]).toBe(`https://cloud.example.com/api/v1/workmate/directory?org_id=${orgB}`);
    expect(dirB.colleagues.map((c) => c.user_id)).toEqual(['u-other']);
    expect(dirB.workbenches.map((w) => w.workbench_id)).toEqual(['wb-b']);

    // When active org has zero members in the response (e.g. non-member staff switched into org C), return empty instead of falling back to AGIMX
    currentOrg = '99999999-9999-4999-8999-999999999999';
    const dirC = await mgr.getDirectory();
    expect(requestedUrls[1]).toBe(`https://cloud.example.com/api/v1/workmate/directory?org_id=${currentOrg}`);
    expect(dirC).toEqual({ colleagues: [], workbenches: [] });
  });

  it('scopes listRooms and listPendingReceipts by active org_id both online and in SQLite offline cache', async () => {
    const orgA = 'ed8f512e-8aa9-4665-82e6-faa2ca9999a9';
    const orgB = '2f36f975-dec2-4d44-8984-975e18d41bfa';
    let currentOrg: string | null = orgA;
    let offline = false;
    const requestedUrls: string[] = [];

    const roomA = {
      id: 'room-a',
      scope: 'internal',
      title: 'AGIMX 生产群',
      subtitle: '',
      org_id: orgA,
      last_seq: 2,
      last_read_seq: 2,
      unread_count: 0,
      pending_receipt_count: 1,
      last_message_preview: 'ok',
      last_message_at: '2026-12-24T04:00:00.000Z',
      members: [
        {
          id: 'm-a',
          room_id: 'room-a',
          member_kind: 'workbench',
          user_id: null,
          workbench_id: 'wb-a',
          workbench_org_id: orgA,
          display_name: '生产交期风险追踪',
          org_name: 'AGIMX',
          role: 'workbench',
          joined_at: '2026-12-24T04:00:00.000Z',
        },
      ],
      created_at: '2026-12-24T04:00:00.000Z',
      updated_at: '2026-12-24T04:00:00.000Z',
    };
    const roomB = {
      id: 'room-b',
      scope: 'internal',
      title: '爱索尔会话',
      subtitle: '',
      org_id: orgB,
      last_seq: 1,
      last_read_seq: 1,
      unread_count: 0,
      pending_receipt_count: 0,
      last_message_preview: 'hi',
      last_message_at: '2026-12-24T04:01:00.000Z',
      members: [],
      created_at: '2026-12-24T04:01:00.000Z',
      updated_at: '2026-12-24T04:01:00.000Z',
    };
    const receiptA = {
      id: 'rcpt-a',
      room_id: 'room-a',
      message_id: null,
      workbench_id: 'wb-a',
      workbench_org_id: orgA,
      workbench_title: '生产交期风险追踪',
      requester_user_id: 'u1',
      requester_name: 'Alice',
      assignee_user_id: null,
      title: 'A 变更回执',
      summary: 'A',
      actions: [],
      status: 'pending',
      decided_by_user_id: null,
      decided_by_name: null,
      decision_note: null,
      decided_at: null,
      source_signal_id: null,
      mutation_payload: {},
      created_at: '2026-12-24T04:00:00.000Z',
      updated_at: '2026-12-24T04:00:00.000Z',
    };
    const receiptB = {
      ...receiptA,
      id: 'rcpt-b',
      room_id: 'room-b',
      workbench_id: 'wb-b',
      workbench_org_id: orgB,
      title: 'B 变更回执',
    };

    // Simulate an older Cloud server ignoring org_id and returning both orgs' rooms & receipts
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL) => {
        const s = String(url);
        requestedUrls.push(s);
        if (offline) throw new Error('network down');
        if (s.includes('/workmate/rooms')) {
          return new Response(JSON.stringify({ rooms: [roomA, roomB] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        if (s.includes('/workmate/receipts/pending')) {
          return new Response(JSON.stringify({ receipts: [receiptA, receiptB] }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('{}', { status: 404 });
      }),
    );

    const mgr = createManager(() => currentOrg);

    // Org A online
    const roomsA = await mgr.listRooms();
    expect(requestedUrls[0]).toBe(`https://cloud.example.com/api/v1/workmate/rooms?org_id=${orgA}`);
    expect(roomsA.map((r) => r.id)).toEqual(['room-a']);

    const receiptsA = await mgr.listPendingReceipts();
    expect(requestedUrls[1]).toBe(
      `https://cloud.example.com/api/v1/workmate/receipts/pending?org_id=${orgA}`,
    );
    expect(receiptsA.map((r) => r.id)).toEqual(['rcpt-a']);

    // Switch to Org B while offline -> MUST NOT leak Org A cached rooms or receipts!
    currentOrg = orgB;
    offline = true;
    expect(await mgr.listRooms()).toEqual([]);
    expect(await mgr.listPendingReceipts()).toEqual([]);

    // Come back online in Org B -> loads & caches Org B cleanly
    offline = false;
    expect((await mgr.listRooms()).map((r) => r.id)).toEqual(['room-b']);
    expect((await mgr.listPendingReceipts()).map((r) => r.id)).toEqual(['rcpt-b']);

    // Switch back to Org A offline -> Org A's own cache is still intact & isolated
    currentOrg = orgA;
    offline = true;
    expect((await mgr.listRooms()).map((r) => r.id)).toEqual(['room-a']);
    expect((await mgr.listPendingReceipts()).map((r) => r.id)).toEqual(['rcpt-a']);
  });
});
