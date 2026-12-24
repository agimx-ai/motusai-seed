// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { toast } from '@motus-ai/seed-sdk';
import {
  getCachedHomePersonalTurnBySession,
  getHomePersonalScopeSnapshot,
  registerHomeNavigateHandler,
  resetHomePersonalScope,
  resetHomePersonalStoreForTests,
  restoreHomePersonalTurn,
  runHomePersonalPrompt,
  setHomePersonalMounted,
} from './home-personal-store';

describe('home-personal-store (P1-1 cross-view persistence & session restore)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    resetHomePersonalStoreForTests();
  });

  afterEach(() => {
    resetHomePersonalStoreForTests();
  });

  it('keeps polling alive when Home unmounts, notifies on off-page completion, and supports restoring by sessionId', async () => {
    let releasePoll!: () => void;
    const pollGate = new Promise<void>((resolve) => {
      releasePoll = resolve;
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        homeRecordEvent: vi.fn(async () => ({ ok: true })),
        homePersonalRun: vi.fn(async () => ({ session_id: 'sess-bg', run_id: 'run-bg', status: 'running' })),
        homePersonalPoll: vi.fn(async () => {
          await pollGate;
          return {
            next_cursor: 2,
            run: { status: 'completed' },
            events: [{ type: 'assistant.message', payload: { text: '已核对 3 条异常订单，均集中在华南仓。' } }],
          };
        }),
        homePersonalCancel: vi.fn(async () => ({ ok: true })),
      },
    });

    const toastSuccessSpy = vi.spyOn(toast, 'success').mockReturnValue('toast-id');
    const openHome = vi.fn();
    registerHomeNavigateHandler(openHome);

    const scopeKey = 'u1:org-agimx';
    setHomePersonalMounted(scopeKey, true, {});
    await runHomePersonalPrompt(scopeKey, '查一下延期订单');
    expect(getHomePersonalScopeSnapshot(scopeKey).running).toBe(true);
    expect(getHomePersonalScopeSnapshot(scopeKey).mode).toBe('thinking');

    // User switches away from Home to Workbench while task is still running
    setHomePersonalMounted(scopeKey, false, null);

    // Complete background poll
    releasePoll();
    await vi.waitFor(() => {
      expect(getHomePersonalScopeSnapshot(scopeKey).running).toBe(false);
    });

    const snap = getHomePersonalScopeSnapshot(scopeKey);
    expect(snap.mode).toBe('reply');
    expect(snap.turns[0]?.reply).toBe('已核对 3 条异常订单，均集中在华南仓。');
    expect(getCachedHomePersonalTurnBySession(scopeKey, 'sess-bg')?.reply).toBe(
      '已核对 3 条异常订单，均集中在华南仓。',
    );

    // Off-page completion shows gentle toast with one-click jump back to Home
    expect(toastSuccessSpy).toHaveBeenCalledTimes(1);
    const toastOpts = toastSuccessSpy.mock.calls[0]?.[1] as { action?: { label: string; onClick: () => void } };
    expect(toastOpts?.action?.label).toBe('去看看');
    toastOpts?.action?.onClick();
    expect(openHome).toHaveBeenCalledTimes(1);

    // Dismissing returns to idle while hot session cache stays available for Memory -> Recent reopen
    resetHomePersonalScope(scopeKey);
    expect(getHomePersonalScopeSnapshot(scopeKey).mode).toBe('idle');
    const cached = getCachedHomePersonalTurnBySession(scopeKey, 'sess-bg');
    expect(cached).toBeTruthy();

    restoreHomePersonalTurn(scopeKey, cached!, 'sess-bg');
    expect(getHomePersonalScopeSnapshot(scopeKey).mode).toBe('reply');
    expect(getHomePersonalScopeSnapshot(scopeKey).sessionId).toBe('sess-bg');
    expect(getHomePersonalScopeSnapshot(scopeKey).turns[0]?.reply).toBe('已核对 3 条异常订单，均集中在华南仓。');
  });

  it('isolates active conversation state and session cache across organization scopes', async () => {
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        homeRecordEvent: vi.fn(async () => ({ ok: true })),
        homePersonalRun: vi.fn(async () => ({ session_id: 'sess-a', run_id: 'run-a', status: 'running' })),
        homePersonalPoll: vi.fn(async () => ({
          next_cursor: 2,
          run: { status: 'completed' },
          events: [{ type: 'assistant.message', payload: { text: '组织 A 专属分析结论。' } }],
        })),
        homePersonalCancel: vi.fn(async () => ({ ok: true })),
      },
    });

    setHomePersonalMounted('u1:org-a', true, {});
    await runHomePersonalPrompt('u1:org-a', '看组织 A 数据');
    await vi.waitFor(() => {
      expect(getHomePersonalScopeSnapshot('u1:org-a').running).toBe(false);
    });

    expect(getHomePersonalScopeSnapshot('u1:org-a').turns).toHaveLength(1);
    expect(getCachedHomePersonalTurnBySession('u1:org-a', 'sess-a')).toBeTruthy();

    // Org B stays completely clean
    const orgB = getHomePersonalScopeSnapshot('u1:org-b');
    expect(orgB.mode).toBe('idle');
    expect(orgB.turns).toEqual([]);
    expect(getCachedHomePersonalTurnBySession('u1:org-b', 'sess-a')).toBeUndefined();
  });
});
