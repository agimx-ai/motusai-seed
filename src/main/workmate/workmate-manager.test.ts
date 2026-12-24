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
});
