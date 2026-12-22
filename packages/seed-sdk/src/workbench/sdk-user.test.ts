// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getCurrentUser,
  resetWorkbenchSdkRuntimeStateForTest,
  setWorkbenchBridgeTransport,
  useCurrentUser,
} from './sdk';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

describe('Workbench current user SDK API', () => {
  afterEach(() => {
    resetWorkbenchSdkRuntimeStateForTest();
    setWorkbenchBridgeTransport(null);
  });

  it('fetches, sanitizes, caches, and force-refreshes current user', async () => {
    const transport = vi
      .fn()
      .mockResolvedValueOnce({
        id: 'emp-1',
        displayName: '张三',
        username: 'zhangsan',
        avatarUrl: 'https://user:pass@example.test/bad.png',
        role: 'member',
        department: '生产部',
        organization: { id: 'plant-a', name: '一厂' },
        source: 'edge',
        email: 'secret@example.test',
        access_token: 'secret-token',
      })
      .mockResolvedValueOnce({
        id: 'seed-1',
        displayName: '李四',
        avatarUrl: 'https://cdn.example.test/lisi.png',
        organization: null,
        source: 'seed',
      });

    setWorkbenchBridgeTransport(transport);

    const [a, b] = await Promise.all([getCurrentUser(), getCurrentUser()]);
    expect(transport).toHaveBeenCalledTimes(1);
    expect(transport).toHaveBeenCalledWith({ type: 'user.current' });
    expect(a).toEqual({
      id: 'emp-1',
      displayName: '张三',
      username: 'zhangsan',
      avatarUrl: null,
      role: 'member',
      department: '生产部',
      organization: { id: 'plant-a', name: '一厂' },
      source: 'edge',
    });
    expect(b).toEqual(a);

    const cached = await getCurrentUser();
    expect(transport).toHaveBeenCalledTimes(1);
    expect(cached).toEqual(a);

    const refreshed = await getCurrentUser({ forceRefresh: true });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(refreshed).toEqual({
      id: 'seed-1',
      displayName: '李四',
      avatarUrl: 'https://cdn.example.test/lisi.png',
      organization: null,
      source: 'seed',
    });
  });

  it('returns null for unauthenticated or invalid payloads and caches null', async () => {
    const transport = vi.fn().mockResolvedValueOnce(null);
    setWorkbenchBridgeTransport(transport);

    await expect(getCurrentUser()).resolves.toBeNull();
    await expect(getCurrentUser()).resolves.toBeNull();
    expect(transport).toHaveBeenCalledTimes(1);

    resetWorkbenchSdkRuntimeStateForTest();
    transport.mockResolvedValueOnce({ id: '', displayName: 'Missing ID', source: 'edge' });
    await expect(getCurrentUser()).resolves.toBeNull();
  });

  it('exposes loading, user, and refresh through useCurrentUser hook', async () => {
    const transport = vi
      .fn()
      .mockResolvedValueOnce({
        id: 'emp-2',
        displayName: '王五',
        username: 'wangwu',
        source: 'edge',
      })
      .mockResolvedValueOnce({
        id: 'emp-2',
        displayName: '王五（已更新）',
        username: 'wangwu',
        source: 'edge',
      });
    setWorkbenchBridgeTransport(transport);

    let capturedRefresh: (() => Promise<unknown>) | undefined;
    function Probe() {
      const { user, loading, error, refresh } = useCurrentUser();
      capturedRefresh = refresh;
      if (loading) return React.createElement('div', null, 'loading');
      if (error) return React.createElement('div', null, `error:${error}`);
      return React.createElement('div', null, user ? `${user.displayName}:${user.source}` : 'guest');
    }

    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => {
        root.render(React.createElement(Probe));
      });
      await act(async () => {
        await Promise.resolve();
      });
      expect(host.textContent).toBe('王五:edge');

      await act(async () => {
        await capturedRefresh?.();
      });
      expect(host.textContent).toBe('王五（已更新）:edge');
      expect(transport).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => {
        root.unmount();
      });
      host.remove();
    }
  });
});
