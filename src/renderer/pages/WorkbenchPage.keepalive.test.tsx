// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from '@motus-ai/seed-sdk';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeedInstalledPlugin } from '../../shared/contracts';
import { workbenchSidebar } from '../features/workbench/workbench-sidebar-store';
import { seedI18nResources } from '../i18n/resources';

if (typeof Element !== 'undefined' && !Element.prototype.getClientRects) {
  Element.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
}
if (typeof Range !== 'undefined' && !Range.prototype.getClientRects) {
  Range.prototype.getClientRects = () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: function* () {} }) as unknown as DOMRectList;
}
if (typeof Range !== 'undefined' && !Range.prototype.getBoundingClientRect) {
  Range.prototype.getBoundingClientRect = () =>
    ({ x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0, toJSON: () => ({}) }) as DOMRect;
}

type FrameRecord = {
  mountCount: number;
  unmountCount: number;
  active: boolean;
  keepRunningInBackground: boolean;
  onRuntimeError: (error: { appId: string; message: string; stack?: string }) => void;
  onCapabilityRpcState?: (info: { appId: string; failed: boolean }) => void;
};

const frameRecords = new Map<string, FrameRecord>();

vi.mock('../features/workbench/WorkbenchAssistantPanel', () => ({
  WorkbenchAssistantPanel: () => <div data-testid="mock-assistant" />,
}));

vi.mock('../features/workbench/WorkbenchSandboxFrame', async () => {
  const React = await import('react');
  return {
    WorkbenchSandboxFrame: (props: {
      appId: string;
      active?: boolean;
      keepRunningInBackground?: boolean;
      onRuntimeError: (error: { appId: string; message: string; stack?: string }) => void;
      onCapabilityRpcState?: (info: { appId: string; failed: boolean }) => void;
    }) => {
      React.useEffect(() => {
        const existing = frameRecords.get(props.appId);
        if (existing) {
          existing.mountCount += 1;
          existing.active = Boolean(props.active);
          existing.keepRunningInBackground = Boolean(props.keepRunningInBackground);
          existing.onRuntimeError = props.onRuntimeError;
          existing.onCapabilityRpcState = props.onCapabilityRpcState;
        } else {
          frameRecords.set(props.appId, {
            mountCount: 1,
            unmountCount: 0,
            active: Boolean(props.active),
            keepRunningInBackground: Boolean(props.keepRunningInBackground),
            onRuntimeError: props.onRuntimeError,
            onCapabilityRpcState: props.onCapabilityRpcState,
          });
        }
        return () => {
          const rec = frameRecords.get(props.appId);
          if (rec) rec.unmountCount += 1;
        };
      }, [props.appId]);

      const rec = frameRecords.get(props.appId);
      if (rec) {
        rec.active = Boolean(props.active);
        rec.keepRunningInBackground = Boolean(props.keepRunningInBackground);
        rec.onRuntimeError = props.onRuntimeError;
        rec.onCapabilityRpcState = props.onCapabilityRpcState;
      }

      return (
        <div
          data-testid={`mock-sandbox-${props.appId}`}
          data-active={props.active ? 'true' : 'false'}
          data-keep-running={props.keepRunningInBackground ? 'true' : 'false'}
        />
      );
    },
  };
});

vi.mock('../features/workbench/WorkbenchGeneratingCanvas', () => ({
  WorkbenchGeneratingCanvas: () => null,
}));

vi.mock('../features/workbench/WorkbenchCloudModal', () => ({
  WorkbenchCloudModal: () => null,
}));

vi.mock('../features/workbench/WorkbenchPropertiesDialog', () => ({
  WorkbenchPropertiesDialog: () => null,
}));

vi.mock('../features/workbench/WorkbenchHistoryPopover', () => ({
  WorkbenchHistoryPopover: () => null,
}));

import { MAX_GRACE_SUSPENDED_APPS, WORKBENCH_IDLE_GRACE_MS, WorkbenchPage } from './WorkbenchPage';

function makeApps(count: number) {
  return Array.from({ length: count }, (_, idx) => ({
    id: `app-${idx + 1}`,
    name: `工作台 ${idx + 1}`,
    description: '',
    icon: 'layout-grid',
    pinned: false,
    order: idx,
    updatedAt: `2026-12-02T00:00:0${idx % 10}Z`,
  }));
}

function setupKeepAliveBridge(initialCount: number, ownedCloud = false) {
  let apps = makeApps(initialCount).map((app) => ({
    ...app,
    ...(ownedCloud ? { cloud: { workbenchId: 'cloud-1', role: 'owner' } } : {}),
  }));
  let activeAppId = apps[0]?.id ?? '';

  const workbenchCall = vi.fn(async (req: { type: string; appId?: string }) => {
    if (req.type === 'snapshot') {
      return {
        manifest: { activeAppId, apps: [...apps] },
        unbuiltAppIds: [],
        pendingAskAppIds: [],
        lastRuntimeErrors: {},
      };
    }
    if (req.type === 'app.select') {
      activeAppId = req.appId ?? activeAppId;
      return { ok: true };
    }
    if (req.type === 'app.bundle') {
      return {
        appId: req.appId ?? '',
        bundleHash: `hash-${req.appId}`,
        js: '',
        css: '',
        source: 'published',
      };
    }
    if (req.type === 'app.delete') {
      apps = apps.filter((item) => item.id !== req.appId);
      if (activeAppId === req.appId) {
        activeAppId = apps[0]?.id ?? '';
      }
      return { ok: true };
    }
    return {};
  });

  Object.defineProperty(window, 'motusWindow', {
    configurable: true,
    value: { platform: 'darwin' },
  });
  Object.defineProperty(window, 'motusSeed', {
    configurable: true,
    value: {
      workbenchCall,
      subscribe: vi.fn(() => () => {}),
      agentSettingsSnapshot: vi.fn(async () => ({
        models: [],
        custom_profiles: [],
        default_model_profile_id: '',
        memory: { mode: 'manual', revision: 0, entries: [] },
        skills: [],
      })),
      shortcutsSnapshot: vi.fn(async () => ({
        toggleEditMode: 'Mod+E',
        toggleAssistant: 'Mod+J',
      })),
      workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'v1' })),
      workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
      workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
    },
  });

  return {
    workbenchCall,
    getActiveAppId: () => activeAppId,
  };
}

describe('WorkbenchPage bounded per-app iframe keep-alive', () => {
  beforeEach(() => {
    frameRecords.clear();
    workbenchSidebar.resetForTest({ creatingNew: false });
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    vi.restoreAllMocks();
    workbenchSidebar.resetForTest();
  });

  it.each(['rename', 'delete'] as const)('portals the %s dialog outside the workbench stacking context and dismisses safely with Escape', async (action) => {
    const { workbenchCall } = setupKeepAliveBridge(1, true);
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <div style={{ position: 'relative', zIndex: 10 }}>
          <WorkbenchPage resolvedTheme="light" />
        </div>
      </I18nextProvider>,
    );
    await waitFor(() => expect(screen.getByTestId('mock-sandbox-app-1')).toBeTruthy());
    act(() => workbenchSidebar.dispatchAction({ type: action }));
    const dialog = await screen.findByRole('dialog');
    expect(container.contains(dialog)).toBe(false);
    expect(dialog.parentElement).toBe(document.body);
    expect(dialog.contains(document.activeElement)).toBe(true);
    if (action === 'delete') {
      expect(screen.queryByRole('checkbox')).toBeNull();
      expect(dialog.textContent).toContain('Edge 云端工作台及托管业务表');
    }
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(workbenchCall.mock.calls.some(([request]) => request.type === 'app.delete' || request.type === 'app.update')).toBe(false);
  });

  it('keeps the delete dialog open while deleting and always includes cloud cleanup', async () => {
    const { workbenchCall } = setupKeepAliveBridge(1, true);
    const original = workbenchCall.getMockImplementation()!;
    let finishDelete!: () => void;
    const pendingDelete = new Promise<void>((resolve) => { finishDelete = resolve; });
    workbenchCall.mockImplementation(async (request) => {
      if (request.type === 'app.delete') await pendingDelete;
      return original(request);
    });
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    render(<I18nextProvider i18n={i18n}><WorkbenchPage resolvedTheme="light" /></I18nextProvider>);
    await waitFor(() => expect(screen.getByTestId('mock-sandbox-app-1')).toBeTruthy());
    act(() => workbenchSidebar.dispatchAction({ type: 'delete' }));
    await screen.findByRole('dialog');
    expect(screen.queryByRole('checkbox')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '确认删除' }));
    expect(workbenchCall).toHaveBeenCalledWith(expect.objectContaining({ type: 'app.delete', appId: 'app-1', dropManagedCollections: true }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '取消' }).disabled).toBe(true);
    expect(screen.getByRole<HTMLButtonElement>('button', { name: '关闭' }).disabled).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.getByRole('dialog')).toBeTruthy();
    await act(async () => finishDelete());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('caps grace-suspended workbench iframes at MAX_GRACE_SUSPENDED_APPS across 9 switches and Hero transitions without remounting kept frames', async () => {
    setupKeepAliveBridge(9);
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-1')).toBeTruthy();
    });

    // Open app-2 through app-9 sequentially — active app-9 plus at most MAX_GRACE_SUSPENDED_APPS (3: app-6..app-8) stay mounted.
    for (let idx = 2; idx <= 9; idx++) {
      const targetId = `app-${idx}`;
      act(() => {
        workbenchSidebar.dispatchAction({ type: 'select', appId: targetId });
      });
      await waitFor(() => {
        expect(screen.getByTestId(`mock-sandbox-${targetId}`).getAttribute('data-active')).toBe('true');
      });
    }

    expect(MAX_GRACE_SUSPENDED_APPS).toBe(3);
    for (let idx = 1; idx <= 5; idx++) {
      expect(screen.queryByTestId(`mock-sandbox-app-${idx}`)).toBeNull();
    }
    for (const id of ['app-6', 'app-7', 'app-8', 'app-9']) {
      const el = screen.getByTestId(`mock-sandbox-${id}`);
      const wrapper = container.querySelector(`[data-workbench-frame-app-id="${id}"]`);
      expect(wrapper?.getAttribute('data-workbench-frame-active')).toBe(id === 'app-9' ? 'true' : 'false');
      expect(el.getAttribute('data-active')).toBe(id === 'app-9' ? 'true' : 'false');
      expect(frameRecords.get(id)?.mountCount).toBe(1);
      expect(frameRecords.get(id)?.unmountCount).toBe(0);
    }
    // Only the active frame reports running in sidebar when background run is disabled.
    expect(workbenchSidebar.snapshot().mountedAppIds).toEqual(['app-9']);

    // Enter New Workbench Hero -> most recent 3 (app-7, app-8, app-9) remain in grace window (all inactive), return to app-8 without remounting
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'create' });
    });
    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-9').getAttribute('data-active')).toBe('false');
    });
    for (const id of ['app-7', 'app-8', 'app-9']) {
      expect(frameRecords.get(id)?.mountCount).toBe(1);
      expect(frameRecords.get(id)?.unmountCount).toBe(0);
    }

    act(() => {
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-8' });
    });
    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-8').getAttribute('data-active')).toBe('true');
    });
    expect(frameRecords.get('app-8')?.mountCount).toBe(1);
    expect(frameRecords.get('app-8')?.unmountCount).toBe(0);
  });

  it('unmounts only the deleted workbench frame while keeping all other opened workbenches alive', async () => {
    setupKeepAliveBridge(3);
    vi.spyOn(window, 'confirm').mockReturnValue(true);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-1')).toBeTruthy();
    });

    act(() => {
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-2' });
    });
    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-2').getAttribute('data-active')).toBe('true');
    });

    // Delete app-2 -> app-2 must unmount cleanly, app-1 must remain untouched
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'delete' });
    });

    await waitFor(() => {
      expect(screen.queryByTestId('mock-sandbox-app-2')).toBeNull();
    });
    expect(frameRecords.get('app-2')?.unmountCount).toBe(1);
    expect(frameRecords.get('app-1')?.mountCount).toBe(1);
    expect(frameRecords.get('app-1')?.unmountCount).toBe(0);
    expect(screen.getByTestId('mock-sandbox-app-1').getAttribute('data-active')).toBe('true');
  });

  it('deactivates frames and ignores global shortcuts when WorkbenchPage active becomes false, and isolates runtime errors per app', async () => {
    setupKeepAliveBridge(2);
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" active={true} />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-1')).toBeTruthy();
    });

    act(() => {
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-2' });
    });
    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-2').getAttribute('data-active')).toBe('true');
    });

    // Background app-1 reports runtime error -> must NOT hijack app-2's viewport banner
    act(() => {
      frameRecords.get('app-1')?.onRuntimeError({
        appId: 'app-1',
        message: 'Background boom in app-1',
      });
    });
    expect(screen.queryByText(/Background boom in app-1/)).toBeNull();

    // Switching back to app-1 shows app-1's runtime error banner
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-1' });
    });
    await waitFor(() => {
      expect(screen.getByText(/Background boom in app-1/)).toBeTruthy();
    });

    // Leaving workbench view (`active={false}`): keeps frames alive, marks inactive, disables Cmd+E shortcut
    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" active={false} />
      </I18nextProvider>,
    );
    expect(frameRecords.get('app-1')?.mountCount).toBe(1);
    expect(frameRecords.get('app-1')?.unmountCount).toBe(0);
    expect(screen.getByTestId('mock-sandbox-app-1').getAttribute('data-active')).toBe('false');
    expect(screen.getByTestId('mock-sandbox-app-2').getAttribute('data-active')).toBe('false');

    fireEvent.keyDown(window, { key: 'e', metaKey: true });
    expect(workbenchSidebar.snapshot().editMode).toBe(false);
  });

  it('reloads only the target workbench frame and supports stopping background or active workbenches cleanly', async () => {
    setupKeepAliveBridge(3);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-1')).toBeTruthy();
    });

    act(() => {
      workbenchSidebar.dispatchAction({ type: 'toggle-background-run', appId: 'app-1' });
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-2' });
    });
    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-2').getAttribute('data-active')).toBe('true');
    });

    await waitFor(() => {
      expect(workbenchSidebar.snapshot().mountedAppIds).toEqual(['app-1', 'app-2']);
    });

    // Reload background app-1 -> only app-1 remounts (mountCount 2, unmountCount 1); app-2 untouched
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'reload', appId: 'app-1' });
    });
    await waitFor(() => {
      expect(frameRecords.get('app-1')?.mountCount).toBe(2);
      expect(frameRecords.get('app-1')?.unmountCount).toBe(1);
    });
    expect(frameRecords.get('app-2')?.mountCount).toBe(1);
    expect(frameRecords.get('app-2')?.unmountCount).toBe(0);

    // Stop background app-1 -> unmounts only app-1 without leaving app-2
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'stop', appId: 'app-1' });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('mock-sandbox-app-1')).toBeNull();
    });
    expect(frameRecords.get('app-1')?.unmountCount).toBe(2);
    expect(screen.getByTestId('mock-sandbox-app-2').getAttribute('data-active')).toBe('true');
    expect(workbenchSidebar.snapshot().mountedAppIds).toEqual(['app-2']);
    expect(workbenchSidebar.snapshot().backgroundRunAppIds).not.toContain('app-1');

    // Stop the last active app-2 -> unmounts cleanly and returns to Hero without auto-remounting
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'stop', appId: 'app-2' });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('mock-sandbox-app-2')).toBeNull();
      expect(workbenchSidebar.snapshot().creatingNew).toBe(true);
      expect(workbenchSidebar.snapshot().mountedAppIds).toEqual([]);
    });
    expect(frameRecords.get('app-2')?.unmountCount).toBe(1);
  });

  it('does not re-mark an exited workbench as editing when navigating to New Workbench and returning', async () => {
    const { workbenchCall } = setupKeepAliveBridge(2);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-1')).toBeTruthy();
    });

    // 1. Enter edit mode on app-1, then exit edit mode explicitly
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'enter-edit' });
    });
    await waitFor(() => {
      expect(workbenchSidebar.snapshot().editMode).toBe(true);
      expect(container.querySelector('[data-slot="workbench-builder-drawer"]')?.getAttribute('data-state')).toBe('open');
    });

    act(() => {
      workbenchSidebar.dispatchAction({ type: 'exit-edit' });
    });
    await waitFor(() => {
      expect(workbenchSidebar.snapshot().editMode).toBe(false);
      expect(workbenchSidebar.isAppEditing('app-1')).toBe(false);
      expect(container.querySelector('[data-slot="workbench-builder-drawer"]')?.getAttribute('data-state')).toBe('closed');
    });

    // 2. Switch to New Workbench (create) -> must NOT mark app-1 editing or fetch staging bundle
    workbenchCall.mockClear();
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'create' });
    });
    await waitFor(() => {
      expect(workbenchSidebar.snapshot().creatingNew).toBe(true);
      expect(workbenchSidebar.snapshot().editMode).toBe(false);
    });
    expect(workbenchSidebar.isAppEditing('app-1')).toBe(false);
    expect(workbenchCall).not.toHaveBeenCalledWith({
      type: 'app.bundle',
      appId: 'app-1',
      source: 'staging',
    });

    // 3. Switch back to app-1 -> stays cleanly in preview (use) mode
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-1' });
    });
    await waitFor(() => {
      expect(workbenchSidebar.snapshot().creatingNew).toBe(false);
      expect(workbenchSidebar.snapshot().editMode).toBe(false);
      expect(container.querySelector('[data-slot="workbench-builder-drawer"]')?.getAttribute('data-state')).toBe('closed');
    });

    // 4. Conversely, if app-1 stays in edit mode when switching to New Workbench, returning restores edit mode
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'enter-edit' });
    });
    await waitFor(() => {
      expect(workbenchSidebar.snapshot().editMode).toBe(true);
    });
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'create' });
    });
    await waitFor(() => {
      expect(workbenchSidebar.snapshot().creatingNew).toBe(true);
    });
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-1' });
    });
    await waitFor(() => {
      expect(workbenchSidebar.snapshot().editMode).toBe(true);
      expect(workbenchSidebar.isAppEditing('app-1')).toBe(true);
      expect(container.querySelector('[data-slot="workbench-builder-drawer"]')?.getAttribute('data-state')).toBe('open');
    });
  });

  it('persists running workbenches and silently auto-restores unstopped apps in the background after restart', async () => {
    const memoryBacking = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => memoryBacking.get(key) ?? null,
      setItem: (key: string, value: string) => {
        memoryBacking.set(key, value);
      },
      removeItem: (key: string) => {
        memoryBacking.delete(key);
      },
      clear: () => {
        memoryBacking.clear();
      },
      key: (index: number) => [...memoryBacking.keys()][index] ?? null,
      get length() {
        return memoryBacking.size;
      },
    });

    try {
      const { workbenchCall } = setupKeepAliveBridge(3);
      workbenchSidebar.resetForTest({ creatingNew: false }, { keepPersisted: true });

      const i18n = i18next.createInstance();
      void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

      // Session 1: open app-1 and app-2 (leaving app-3 unopened)
      const session1 = render(
        <I18nextProvider i18n={i18n}>
          <WorkbenchPage resolvedTheme="light" />
        </I18nextProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('mock-sandbox-app-1')).toBeTruthy();
      });

      // Session 1: explicitly enable background run only for app-1 (leave app-2 and app-3 off)
      act(() => {
        workbenchSidebar.dispatchAction({ type: 'toggle-background-run', appId: 'app-1' });
        workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-2' });
      });
      await waitFor(() => {
        expect(screen.getByTestId('mock-sandbox-app-2').getAttribute('data-active')).toBe('true');
      });

      await waitFor(() => {
        expect(workbenchSidebar.readPersistedMountedAppIds()).toEqual(['app-1']);
      });

      // Quit Session 1 -> only background-enabled running app-1 is persisted
      session1.unmount();
      expect(workbenchSidebar.readPersistedMountedAppIds()).toEqual(['app-1']);
      frameRecords.clear();
      workbenchCall.mockClear();

      // Session 2: cold start on Hero screen -> only app-1 (explicit background run) auto-restores; app-2 and app-3 stay unmounted
      workbenchSidebar.resetForTest({ creatingNew: true }, { keepPersisted: true });
      const session2 = render(
        <I18nextProvider i18n={i18n}>
          <WorkbenchPage resolvedTheme="light" />
        </I18nextProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('mock-sandbox-app-1').getAttribute('data-active')).toBe('false');
      });
      expect(screen.queryByTestId('mock-sandbox-app-2')).toBeNull();
      expect(screen.queryByTestId('mock-sandbox-app-3')).toBeNull();
      expect(workbenchSidebar.snapshot().mountedAppIds).toEqual(['app-1']);
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'app.bundle',
        appId: 'app-1',
        source: 'published',
      });
      expect(workbenchCall).not.toHaveBeenCalledWith({
        type: 'app.bundle',
        appId: 'app-2',
        source: 'published',
      });

      // Explicitly stop app-1 -> removed from persisted list
      act(() => {
        workbenchSidebar.dispatchAction({ type: 'stop', appId: 'app-1' });
      });
      await waitFor(() => {
        expect(screen.queryByTestId('mock-sandbox-app-1')).toBeNull();
      });
      expect(workbenchSidebar.readPersistedMountedAppIds()).toEqual([]);
      expect(workbenchSidebar.snapshot().backgroundRunAppIds).toEqual([]);

      // Session 3: restart again -> stopped app-1 stays stopped
      session2.unmount();
      frameRecords.clear();
      workbenchSidebar.resetForTest({ creatingNew: true }, { keepPersisted: true });
      render(
        <I18nextProvider i18n={i18n}>
          <WorkbenchPage resolvedTheme="light" />
        </I18nextProvider>,
      );

      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(screen.queryByTestId('mock-sandbox-app-1')).toBeNull();
      expect(screen.queryByTestId('mock-sandbox-app-2')).toBeNull();
      expect(screen.queryByTestId('mock-sandbox-app-3')).toBeNull();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('renders a shimmer home skeleton aligned with New Workbench while initial snapshot is loading', async () => {
    type PendingSnap = {
      manifest: {
        schemaVersion: 1;
        workbenchApiVersion: 1;
        activeAppId: string;
        apps: never[];
      };
      pendingAskAppIds: never[];
    };
    let resolveSnapshot: ((snap: PendingSnap) => void) | null = null;
    const workbenchCall = vi.fn(async (req: { type: string }) => {
      if (req.type === 'snapshot') {
        return await new Promise<PendingSnap>((resolve) => {
          resolveSnapshot = resolve;
        });
      }
      return null;
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall,
        subscribe: vi.fn(() => () => {}),
        workbenchBuildSession: vi.fn().mockResolvedValue({ session: null, run: null }),
        workbenchListDatasets: vi.fn().mockResolvedValue({ status: 'ready', datasets: [] }),
        workbenchCopilotSync: vi.fn().mockResolvedValue(undefined),
        workbenchPageInspectResult: vi.fn().mockResolvedValue(undefined),
        agentSettingsSnapshot: vi.fn().mockResolvedValue({ models: [] }),
      },
    });
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });

    workbenchSidebar.resetForTest({ loaded: false, creatingNew: true, apps: [] });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="dark" />
      </I18nextProvider>,
    );

    const homeSkeleton = container.querySelector('[data-slot="workbench-home-skeleton"]');
    expect(homeSkeleton).not.toBeNull();
    expect(homeSkeleton?.getAttribute('role')).toBe('status');
    expect(homeSkeleton?.getAttribute('aria-busy')).toBe('true');
    expect(homeSkeleton?.querySelectorAll('.seed-skeleton-shimmer').length).toBeGreaterThanOrEqual(10);

    act(() => {
      resolveSnapshot?.({
        manifest: {
          schemaVersion: 1,
          workbenchApiVersion: 1,
          activeAppId: '',
          apps: [],
        },
        pendingAskAppIds: [],
      });
    });

    await waitFor(() => {
      expect(container.querySelector('[data-slot="workbench-home-skeleton"]')).toBeNull();
      expect(container.querySelector('[data-slot="workbench-hero-dropzone"]')).not.toBeNull();
    });
  });

  it('reloads only frames with capability RPC failures when plugins become ready or when returning to workbench', async () => {
    const { workbenchCall } = setupKeepAliveBridge(2);
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" plugins={[]} active />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-1').getAttribute('data-active')).toBe('true');
    });

    act(() => {
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-2' });
    });
    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-2').getAttribute('data-active')).toBe('true');
    });

    expect(workbenchCall).toHaveBeenCalledWith({ type: 'app.bundle', appId: 'app-1', source: 'published' });
    expect(frameRecords.get('app-1')?.mountCount).toBe(1);
    expect(frameRecords.get('app-2')?.mountCount).toBe(1);

    // Mark only app-1 as having encountered a plugin capability failure (app-2 stays healthy).
    act(() => {
      frameRecords.get('app-1')?.onCapabilityRpcState?.({ appId: 'app-1', failed: true });
    });

    // When plugins finish loading capabilities, only app-1 remounts/reloads; healthy app-2 stays untouched.
    const readyPlugins: SeedInstalledPlugin[] = [
      {
        id: 'com.motusai.seed.edge',
        name: { en_US: 'Seed Edge', zh_Hans: 'Seed Edge' },
        description: { en_US: 'Edge', zh_Hans: 'Edge' },
        labels: ['business'],
        version: '0.1.0',
        publisher: 'MotusAI',
        visibility: 'public' as const,
        manifestDigest: 'sha256:' + 'a'.repeat(64),
        capabilities: [
          { id: 'enterprise_data', version: 1, description: { en_US: 'Data', zh_Hans: '数据' }, methods: [] },
        ],
        permissions: [],
        source: 'installed' as const,
        publisherType: 'official' as const,
        status: 'ready' as const,
        enabled: true,
      },
    ];
    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" plugins={readyPlugins} active />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(frameRecords.get('app-1')?.mountCount).toBe(2);
    });
    expect(frameRecords.get('app-2')?.mountCount).toBe(1);

    // If active app-2 fails while user is away in Plugins page (signing in) and returns, app-2 auto-reloads.
    act(() => {
      frameRecords.get('app-2')?.onCapabilityRpcState?.({ appId: 'app-2', failed: true });
    });
    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" plugins={readyPlugins} active={false} />
      </I18nextProvider>,
    );
    expect(frameRecords.get('app-2')?.mountCount).toBe(1);

    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" plugins={readyPlugins} active />
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(frameRecords.get('app-2')?.mountCount).toBe(2);
    });
    expect(frameRecords.get('app-1')?.mountCount).toBe(2);
  });

  it('suspends default apps silently for 60s before unloading while keeping explicitly background-enabled and protected apps alive', async () => {
    const { workbenchCall } = setupKeepAliveBridge(4);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" active />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-1')).toBeTruthy();
    });

    vi.useFakeTimers();

    // Switch app-1 -> app-2 without background-run:
    // app-1 is immediately removed from sidebar running list and frozen, but stays in DOM during 60s grace period.
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-2' });
    });
    expect(screen.getByTestId('mock-sandbox-app-2').getAttribute('data-active')).toBe('true');
    expect(screen.getByTestId('mock-sandbox-app-1').getAttribute('data-active')).toBe('false');
    expect(screen.getByTestId('mock-sandbox-app-1').getAttribute('data-keep-running')).toBe('false');
    expect(workbenchSidebar.snapshot().mountedAppIds).toEqual(['app-2']);

    // Returning within 60s reuses app-1 without remounting.
    act(() => {
      vi.advanceTimersByTime(30_000);
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-1' });
    });
    expect(screen.getByTestId('mock-sandbox-app-1').getAttribute('data-active')).toBe('true');
    expect(frameRecords.get('app-1')?.mountCount).toBe(1);
    expect(frameRecords.get('app-1')?.unmountCount).toBe(0);

    // Leave app-2 idle for 60s -> app-2 unmounts automatically. Enable background-run on app-1 and editing on app-3.
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'toggle-background-run', appId: 'app-1' });
      workbenchSidebar.setAppEditing('app-3', true);
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-3' });
    });
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-4' });
    });
    expect(screen.getByTestId('mock-sandbox-app-1').getAttribute('data-keep-running')).toBe('true');
    expect(workbenchSidebar.snapshot().mountedAppIds).toEqual(['app-1', 'app-3', 'app-4']);

    act(() => {
      vi.advanceTimersByTime(WORKBENCH_IDLE_GRACE_MS);
    });
    expect(screen.queryByTestId('mock-sandbox-app-2')).toBeNull();
    expect(screen.getByTestId('mock-sandbox-app-1')).toBeTruthy();
    expect(screen.getByTestId('mock-sandbox-app-3')).toBeTruthy();
    expect(screen.getByTestId('mock-sandbox-app-4')).toBeTruthy();

    // Disable background-run on app-1 while it is in background -> immediately evicts app-1.
    act(() => {
      workbenchSidebar.dispatchAction({ type: 'toggle-background-run', appId: 'app-1' });
    });
    expect(screen.queryByTestId('mock-sandbox-app-1')).toBeNull();
    expect(workbenchSidebar.snapshot().mountedAppIds).toEqual(['app-3', 'app-4']);

    // When active becomes false for 60s on app-4 -> app-4 is evicted; returning reloads its bundle cleanly.
    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" active={false} />
      </I18nextProvider>,
    );
    act(() => {
      vi.advanceTimersByTime(WORKBENCH_IDLE_GRACE_MS);
    });
    expect(screen.queryByTestId('mock-sandbox-app-4')).toBeNull();

    vi.useRealTimers();
    workbenchCall.mockClear();
    rerender(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" active />
      </I18nextProvider>,
    );
    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-app-4')).toBeTruthy();
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'app.bundle',
        appId: 'app-4',
        source: 'published',
      });
    });
  });

  it('does not request bundle or show Compiled bundle unavailable toast when deleting an active shared workbench', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const toastErrorSpy = vi.spyOn(toast, 'error');
    const toastSuccessSpy = vi.spyOn(toast, 'success');

    let apps = makeApps(2).map((app, index) => ({
      ...app,
      ...(index === 0
        ? {
            name: '简历分析',
            cloud: {
              workbenchId: 'cloud-shared-1',
              dataSpaceId: 'ds-1',
              role: 'shared' as const,
              permission: 'allow_fork' as const,
              dataAccess: 'read_write' as const,
              headSeq: 2,
              isFork: false,
            },
          }
        : {}),
    }));
    let activeAppId = 'app-1';
    let deleted = false;

    const workbenchCall = vi.fn(async (req: { type: string; appId?: string }) => {
      if (req.type === 'snapshot') {
        if (deleted) {
          // Simulate brief async gap before snapshot propagates back to renderer
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        return {
          manifest: { activeAppId, apps: [...apps] },
          unbuiltAppIds: [],
          pendingAskAppIds: [],
          lastRuntimeErrors: {},
        };
      }
      if (req.type === 'app.select') {
        activeAppId = req.appId ?? activeAppId;
        return { ok: true };
      }
      if (req.type === 'app.bundle') {
        if (deleted && req.appId === 'app-1') {
          throw Object.assign(new Error('Compiled bundle unavailable for app: app-1'), {
            code: 'workbench_bundle_unavailable',
          });
        }
        return {
          appId: req.appId ?? '',
          bundleHash: `hash-${req.appId}`,
          js: '',
          css: '',
          source: 'published',
        };
      }
      if (req.type === 'app.delete') {
        deleted = true;
        apps = apps.filter((item) => item.id !== req.appId);
        activeAppId = apps[0]?.id ?? '';
        return { ok: true };
      }
      return {};
    });

    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: { platform: 'darwin' },
    });
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        workbenchCall,
        subscribe: vi.fn(() => () => {}),
        agentSettingsSnapshot: vi.fn(async () => ({
          models: [],
          custom_profiles: [],
          default_model_profile_id: '',
          memory: { mode: 'manual', revision: 0, entries: [] },
          skills: [],
        })),
        shortcutsSnapshot: vi.fn(async () => ({
          toggleEditMode: 'Mod+E',
          toggleAssistant: 'Mod+J',
        })),
        workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'v1' })),
        workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
        workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
      },
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => expect(screen.getByTestId('mock-sandbox-app-1')).toBeTruthy());
    workbenchCall.mockClear();

    act(() => {
      workbenchSidebar.dispatchAction({ type: 'delete' });
    });

    await waitFor(() => expect(screen.getByTestId('mock-sandbox-app-2')).toBeTruthy());
    expect(confirmSpy).toHaveBeenCalledOnce();
    expect(workbenchCall).toHaveBeenCalledWith(expect.objectContaining({ type: 'app.delete', appId: 'app-1' }));
    expect(workbenchCall).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'app.bundle', appId: 'app-1' }),
    );
    expect(toastErrorSpy).not.toHaveBeenCalled();
    expect(toastSuccessSpy).toHaveBeenCalledWith('已删除微应用「简历分析」');
  });

  it('shows localized app name toast instead of raw Compiled bundle unavailable error for an existing unbuilt app', async () => {
    const toastErrorSpy = vi.spyOn(toast, 'error');
    const { workbenchCall } = setupKeepAliveBridge(1);
    const original = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (request) => {
      if (request.type === 'app.bundle') {
        throw Object.assign(new Error('Compiled bundle unavailable for app: app-1'), {
          code: 'workbench_bundle_unavailable',
        });
      }
      return original(request);
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => expect(toastErrorSpy).toHaveBeenCalled());
    const msg = String(toastErrorSpy.mock.calls[0]?.[0] ?? '');
    expect(msg).toContain('工作台 1');
    expect(msg).not.toContain('Compiled bundle unavailable');
  });
});
