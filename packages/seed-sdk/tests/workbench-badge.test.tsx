// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { normalizeWorkbenchBadgePayload } from '../src/workbench/contracts.js';
import {
  clearWorkbenchBadge,
  setWorkbenchBadge,
  setWorkbenchBridgeTransport,
  useWorkbenchBadge,
} from '../src/workbench/sdk.js';

describe('workbench badge SDK', () => {
  afterEach(() => {
    setWorkbenchBridgeTransport(null);
  });

  it('normalizeWorkbenchBadgePayload defaults to info, clamps count, and prioritizes count over dot', () => {
    expect(normalizeWorkbenchBadgePayload(undefined)).toEqual({
      count: 0,
      dot: false,
      tone: 'info',
      autoClearOnFocus: false,
    });
    expect(normalizeWorkbenchBadgePayload(1500)).toEqual({
      count: 999,
      dot: false,
      tone: 'info',
      autoClearOnFocus: false,
    });
    expect(normalizeWorkbenchBadgePayload({ count: 3, dot: true, autoClearOnFocus: true })).toEqual({
      count: 3,
      dot: false,
      tone: 'info',
      autoClearOnFocus: true,
    });
    expect(normalizeWorkbenchBadgePayload({ count: 0, dot: true, tone: 'danger' })).toEqual({
      count: 0,
      dot: true,
      tone: 'danger',
      autoClearOnFocus: false,
    });
  });

  it('setWorkbenchBadge and clearWorkbenchBadge normalize counts, dots, and tones cleanly', async () => {
    const requests: unknown[] = [];
    setWorkbenchBridgeTransport(async (request) => {
      requests.push(request);
      return { ok: true };
    });

    setWorkbenchBadge(3);
    setWorkbenchBadge(1500, { tone: 'warning', autoClearOnFocus: true });
    setWorkbenchBadge(0);
    setWorkbenchBadge(-4);
    setWorkbenchBadge(null);
    setWorkbenchBadge({ dot: true, tone: 'info' });
    setWorkbenchBadge({ count: 4, dot: true });
    clearWorkbenchBadge();

    await Promise.resolve();

    expect(requests).toEqual([
      { type: 'ui.badge', count: 3, dot: false, tone: 'info', autoClearOnFocus: false },
      { type: 'ui.badge', count: 999, dot: false, tone: 'warning', autoClearOnFocus: true },
      { type: 'ui.badge', count: 0, dot: false, tone: 'info', autoClearOnFocus: false },
      { type: 'ui.badge', count: 0, dot: false, tone: 'info', autoClearOnFocus: false },
      { type: 'ui.badge', count: 0, dot: false, tone: 'info', autoClearOnFocus: false },
      { type: 'ui.badge', count: 0, dot: true, tone: 'info', autoClearOnFocus: false },
      { type: 'ui.badge', count: 4, dot: false, tone: 'info', autoClearOnFocus: false },
      { type: 'ui.badge', count: 0, dot: false },
    ]);
  });

  it('useWorkbenchBadge syncs value changes and clears on unmount', () => {
    const transport = vi.fn(async () => ({ ok: true }));
    setWorkbenchBridgeTransport(transport);

    const { rerender, unmount } = renderHook(
      ({ count, autoClear }: { count: number; autoClear?: boolean }) =>
        useWorkbenchBadge(count, { tone: 'danger', autoClearOnFocus: autoClear }),
      { initialProps: { count: 2, autoClear: false } },
    );

    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenLastCalledWith({
      type: 'ui.badge',
      count: 2,
      dot: false,
      tone: 'danger',
      autoClearOnFocus: false,
    });

    rerender({ count: 2, autoClear: false });
    expect(transport).toHaveBeenCalledTimes(1);

    rerender({ count: 5, autoClear: true });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(transport).toHaveBeenLastCalledWith({
      type: 'ui.badge',
      count: 5,
      dot: false,
      tone: 'danger',
      autoClearOnFocus: true,
    });

    unmount();
    expect(transport).toHaveBeenCalledTimes(3);
    expect(transport).toHaveBeenLastCalledWith({
      type: 'ui.badge',
      count: 0,
      dot: false,
    });
  });
});
