// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../i18n/resources';
import { workbenchSidebar } from '../features/workbench/workbench-sidebar-store';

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

let assistantMountCount = 0;
let sandboxMountCount = 0;
let latestAssistantProps: {
  appId: string;
  presentation?: 'docked' | 'centered';
  onAgentActivity?: (event: { appId: string; phase: string; files?: string[]; previewReady?: boolean }) => void;
  onRunFinished?: (profile: 'workbench-build' | 'workbench-copilot') => void;
} | null = null;

vi.mock('../features/workbench/WorkbenchAssistantPanel', async () => {
  const React = await import('react');
  return {
    WorkbenchAssistantPanel: (props: {
      appId: string;
      profile?: 'workbench-build' | 'workbench-copilot';
      presentation?: 'docked' | 'centered';
      onAgentActivity?: (event: { appId: string; phase: string; files?: string[]; previewReady?: boolean }) => void;
      onRunFinished?: (profile: 'workbench-build' | 'workbench-copilot') => void;
    }) => {
      const [draft, setDraft] = React.useState('');
      React.useEffect(() => {
        assistantMountCount += 1;
      }, []);
      latestAssistantProps = props;
      if (props.profile === 'workbench-copilot') {
        return <div data-testid="mock-copilot" />;
      }
      return (
        <aside
          aria-label="AI 构建助手"
          data-presentation={props.presentation ?? 'docked'}
          data-mount-count={String(assistantMountCount)}
        >
          <input
            aria-label="mock-builder-draft"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
        </aside>
      );
    },
  };
});

vi.mock('../features/workbench/WorkbenchSandboxFrame', async () => {
  const React = await import('react');
  return {
    WorkbenchSandboxFrame: () => {
      React.useEffect(() => {
        sandboxMountCount += 1;
      }, []);
      return <div data-testid="mock-sandbox-frame" />;
    },
  };
});

vi.mock('../features/workbench/WorkbenchGeneratingCanvas', () => ({
  WorkbenchGeneratingCanvas: () => <div data-testid="mock-generating-canvas" />,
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

import { WorkbenchPage } from './WorkbenchPage';

function setupWorkbenchBridge() {
  const apps: Array<Record<string, unknown>> = [
    {
      id: 'app-existing',
      name: '已有工作台',
      description: '',
      icon: 'layout-grid',
      pinned: false,
      order: 0,
      updatedAt: '2026-11-28T00:00:00Z',
    },
  ];
  let activeAppId = 'app-existing';

  const workbenchCall = vi.fn(async (req: { type: string; id?: string; name?: string; appId?: string }) => {
    if (req.type === 'snapshot') {
      return {
        manifest: { activeAppId, apps: [...apps] },
        lastRuntimeErrors: {},
      };
    }
    if (req.type === 'app.create') {
      const created = {
        id: req.id!,
        name: req.name || '做个看板',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: apps.length,
        updatedAt: '2026-11-29T00:00:00Z',
      };
      apps.unshift(created);
      activeAppId = req.id!;
      return { ok: true };
    }
    if (req.type === 'app.select') {
      activeAppId = req.appId!;
      return { ok: true };
    }
    if (req.type === 'app.bundle') {
      return {
        appId: req.appId!,
        bundleHash: 'hash-scaffold-1',
        js: '',
        css: '',
        source: 'published',
      };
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
      shortcutsSnapshot: vi.fn(async () => null),
      workbenchVoiceStart: vi.fn(async () => ({ sessionId: 'v1' })),
      workbenchVoiceStop: vi.fn(async () => ({ text: '', durationMs: 0 })),
      workbenchVoiceCancel: vi.fn(async () => ({ ok: true as const })),
    },
  });

  return { workbenchCall };
}

describe('WorkbenchPage two-stage clarify-to-build flow', () => {
  beforeEach(() => {
    assistantMountCount = 0;
    sandboxMountCount = 0;
    latestAssistantProps = null;
    workbenchSidebar.resetForTest();
  });

  afterEach(() => {
    cleanup();
    workbenchSidebar.resetForTest();
  });

  it('starts in centered clarification, stays centered during thinking/text-only turns, and smoothly reveals stage on first edit without remounting', async () => {
    setupWorkbenchBridge();
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    const textbox = await screen.findByRole('textbox');
    fireEvent.paste(textbox, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? '做个看板' : ''),
        files: [],
      },
    });
    fireEvent.click(screen.getByRole('button', { name: '发送' }));

    const assistant = await screen.findByRole('complementary', { name: 'AI 构建助手' });
    const createdAppId = latestAssistantProps!.appId;
    expect(createdAppId).toMatch(/^app-/);
    expect(assistant.getAttribute('data-presentation')).toBe('centered');
    expect(assistantMountCount).toBe(1);
    expect(workbenchSidebar.snapshot().clarifyingAppIds).toContain(createdAppId);

    const stagePane = container.querySelector('[data-slot="workbench-stage-pane"]')!;
    const builderDrawer = container.querySelector('[data-slot="workbench-builder-drawer"]')!;
    expect(stagePane.getAttribute('data-state')).toBe('hidden');
    expect(stagePane.hasAttribute('inert')).toBe(true);
    expect(builderDrawer.getAttribute('data-state')).toBe('centered');
    expect(screen.queryByTestId('mock-generating-canvas')).toBeNull();

    // Thinking + text-only clarification completion must keep stage hidden & chat centered
    latestAssistantProps!.onAgentActivity?.({ appId: createdAppId, phase: 'thinking' });
    latestAssistantProps!.onRunFinished?.('workbench-build');
    await waitFor(() => {
      expect(stagePane.getAttribute('data-state')).toBe('hidden');
    });
    expect(assistant.getAttribute('data-presentation')).toBe('centered');
    expect(workbenchSidebar.snapshot().clarifyingAppIds).toContain(createdAppId);

    // Preserve draft across centered -> docked transition
    const draftInput = screen.getByLabelText('mock-builder-draft') as HTMLInputElement;
    fireEvent.change(draftInput, { target: { value: '保留草稿内容' } });

    // Agent starts editing real app files -> smoothly reveal stage & dock builder without remounting
    latestAssistantProps!.onAgentActivity?.({
      appId: createdAppId,
      phase: 'edit',
      files: ['src/App.tsx'],
    });

    await waitFor(() => {
      expect(stagePane.getAttribute('data-state')).toBe('open');
      expect(builderDrawer.getAttribute('data-state')).toBe('open');
      expect(assistant.getAttribute('data-presentation')).toBe('docked');
    });
    expect(stagePane.hasAttribute('inert')).toBe(false);
    expect(workbenchSidebar.snapshot().clarifyingAppIds).not.toContain(createdAppId);
    expect(assistantMountCount).toBe(1);
    expect((screen.getByLabelText('mock-builder-draft') as HTMLInputElement).value).toBe('保留草稿内容');
  });

  it('keeps WorkbenchSandboxFrame mounted and animates drawer + toolbar states across enter-edit and exit-edit', async () => {
    setupWorkbenchBridge();
    workbenchSidebar.setCreatingNew(false);
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await screen.findByTestId('mock-sandbox-frame');
    expect(sandboxMountCount).toBe(1);

    const builderDrawer = container.querySelector('[data-slot="workbench-builder-drawer"]')!;
    const stageToolbar = container.querySelector('[data-slot="workbench-stage-toolbar"]')!;
    expect(builderDrawer.getAttribute('data-state')).toBe('closed');
    expect(stageToolbar.getAttribute('data-state')).toBe('closed');

    // Enter edit mode -> drawer slides open & edit toolbar expands without remounting sandbox iframe
    workbenchSidebar.dispatchAction({ type: 'enter-edit' });
    await waitFor(() => {
      expect(builderDrawer.getAttribute('data-state')).toBe('open');
      expect(stageToolbar.getAttribute('data-state')).toBe('open');
    });
    expect(sandboxMountCount).toBe(1);

    // Exit edit mode -> drawer closes & edit toolbar collapses while keeping sandbox mounted
    workbenchSidebar.dispatchAction({ type: 'exit-edit' });
    await waitFor(() => {
      expect(builderDrawer.getAttribute('data-state')).toBe('closed');
      expect(stageToolbar.getAttribute('data-state')).toBe('closed');
    });
    expect(sandboxMountCount).toBe(1);
  });

  it('restores an unbuilt app with pending_question directly into centered clarification mode after restart', async () => {
    const { workbenchCall } = setupWorkbenchBridge();
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      const result = await baseCall(req);
      if (req.type === 'snapshot' && result && typeof result === 'object') {
        return { ...(result as Record<string, unknown>), unbuiltAppIds: ['app-existing'] } as Awaited<
          ReturnType<typeof baseCall>
        >;
      }
      return result;
    });
    (window.motusSeed as unknown as Record<string, unknown>).workbenchBuildSession = vi.fn(async () => ({
      context_id: 'workbench-build:app-existing',
      session_id: 'sess-unbuilt',
      messages: [],
      pending_question: {
        question_id: 'resumed:tc-unbuilt',
        run_id: 'resumed:sess-unbuilt:tc-unbuilt',
        tool_call_id: 'tc-unbuilt',
        title: '想做什么工作台？',
        questions: [{ id: 'q1', question: '核心用途？', options: [{ label: '库存看板' }] }],
        created_at: '2026-12-01T10:00:00.000Z',
      },
    }));
    workbenchSidebar.setCreatingNew(false);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]');
      const stagePane = container.querySelector('[data-slot="workbench-stage-pane"]');
      const assistant = container.querySelector('aside[data-presentation]');
      expect(assistant?.getAttribute('data-presentation')).toBe('centered');
      expect(drawer?.getAttribute('data-state')).toBe('centered');
      expect(stagePane?.hasAttribute('inert')).toBe(true);
      expect(workbenchSidebar.snapshot().clarifyingAppIds).toContain('app-existing');
    });
  });

  it('restores an already-built app with pending_question directly into docked edit mode after restart', async () => {
    setupWorkbenchBridge();
    (window.motusSeed as unknown as Record<string, unknown>).workbenchBuildSession = vi.fn(async () => ({
      context_id: 'workbench-build:app-existing',
      session_id: 'sess-built',
      messages: [],
      pending_question: {
        question_id: 'resumed:tc-built',
        run_id: 'resumed:sess-built:tc-built',
        tool_call_id: 'tc-built',
        title: '要继续修改哪部分？',
        questions: [{ id: 'q1', question: '调整方向？', options: [{ label: '新增筛选栏' }] }],
        created_at: '2026-12-01T10:00:00.000Z',
      },
    }));
    workbenchSidebar.setCreatingNew(false);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]');
      const stagePane = container.querySelector('[data-slot="workbench-stage-pane"]');
      const assistant = container.querySelector('aside[data-presentation]');
      expect(assistant?.getAttribute('data-presentation')).toBe('docked');
      expect(drawer?.getAttribute('data-state')).toBe('open');
      expect(stagePane?.hasAttribute('inert')).toBe(false);
      expect(workbenchSidebar.snapshot().clarifyingAppIds).not.toContain('app-existing');
    });
  });

  it('does not leak centered clarification state onto another workbench when switching apps during async selection', async () => {
    const apps = [
      {
        id: 'app-nihao',
        name: '你好',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 0,
        updatedAt: '2026-12-01T09:00:00Z',
      },
      {
        id: 'app-kanban',
        name: '个人任务看板',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 1,
        updatedAt: '2026-12-01T08:00:00Z',
      },
    ];
    let currentAppId = 'app-nihao';
    const { workbenchCall } = setupWorkbenchBridge();
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      if (req.type === 'snapshot') {
        return {
          manifest: { activeAppId: currentAppId, apps: [...apps] },
          unbuiltAppIds: ['app-nihao'],
          lastRuntimeErrors: {},
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      if (req.type === 'app.select') {
        await new Promise((resolve) => setTimeout(resolve, 25));
        currentAppId = req.appId!;
        return { ok: true };
      }
      return baseCall(req);
    });

    const workbenchBuildSession = vi.fn(async (input: { appId: string }) => {
      if (input.appId === 'app-nihao') {
        return {
          context_id: 'workbench-build:app-nihao',
          session_id: 'sess-nihao',
          messages: [],
          pending_question: {
            question_id: 'resumed:tc-nihao',
            run_id: 'resumed:sess-nihao:tc-nihao',
            tool_call_id: 'tc-nihao',
            title: '想做什么工作台？',
            questions: [{ id: 'q1', question: '核心用途？', options: [{ label: '渠道库存分析' }] }],
            created_at: '2026-12-01T10:00:00.000Z',
          },
        };
      }
      return {
        context_id: `workbench-build:${input.appId}`,
        session_id: 'sess-kanban',
        messages: [{ id: 'u1', role: 'user', text: '做个任务看板' }],
      };
    });
    (window.motusSeed as unknown as Record<string, unknown>).workbenchBuildSession = workbenchBuildSession;
    workbenchSidebar.setCreatingNew(false);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    // 1. Initial app-nihao opens in centered clarification mode
    await waitFor(() => {
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]');
      const assistant = container.querySelector('aside[data-presentation]');
      expect(drawer?.getAttribute('data-state')).toBe('centered');
      expect(assistant?.getAttribute('data-presentation')).toBe('centered');
    });

    // 2. Switch to normal built app-kanban -> must stay in clean view mode without app-nihao clarification leaking
    workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-kanban' });

    await waitFor(() => {
      expect(currentAppId).toBe('app-kanban');
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]');
      const stagePane = container.querySelector('[data-slot="workbench-stage-pane"]');
      expect(drawer?.getAttribute('data-state')).toBe('closed');
      expect(stagePane?.getAttribute('data-state')).toBe('open');
      expect(stagePane?.hasAttribute('inert')).toBe(false);
      expect(container.querySelector('aside[data-presentation="centered"]')).toBeNull();
      expect(workbenchSidebar.snapshot().editMode).toBe(false);
    });

    // Settle extra microtasks to make sure no stale check flips app-kanban back to centered
    await new Promise((resolve) => setTimeout(resolve, 40));
    expect(container.querySelector('[data-slot="workbench-builder-drawer"]')?.getAttribute('data-state')).toBe('closed');
    expect(container.querySelector('aside[data-presentation="centered"]')).toBeNull();

    // 3. Switching back to app-nihao restores centered clarification cleanly
    workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-nihao' });
    await waitFor(() => {
      expect(currentAppId).toBe('app-nihao');
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]');
      const assistant = container.querySelector('aside[data-presentation]');
      expect(drawer?.getAttribute('data-state')).toBe('centered');
      expect(assistant?.getAttribute('data-presentation')).toBe('centered');
    });
  });

  it('opens pendingAskAppIds from snapshot directly into centered mode without horizontal width transition, and animates only within same app', async () => {
    const apps = [
      {
        id: 'app-nihao',
        name: '你好',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 0,
        updatedAt: '2026-12-01T09:00:00Z',
      },
      {
        id: 'app-kanban',
        name: '个人任务看板',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 1,
        updatedAt: '2026-12-01T08:00:00Z',
      },
    ];
    let currentAppId = 'app-nihao';
    const { workbenchCall } = setupWorkbenchBridge();
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      if (req.type === 'snapshot') {
        return {
          manifest: { activeAppId: currentAppId, apps: [...apps] },
          unbuiltAppIds: ['app-nihao'],
          pendingAskAppIds: ['app-nihao'],
          lastRuntimeErrors: {},
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      if (req.type === 'app.select') {
        currentAppId = req.appId!;
        return { ok: true };
      }
      return baseCall(req);
    });
    const workbenchBuildSession = vi.fn(async () => ({
      context_id: 'workbench-build:app-nihao',
      session_id: 'sess-nihao',
      messages: [],
    }));
    (window.motusSeed as unknown as Record<string, unknown>).workbenchBuildSession = workbenchBuildSession;
    workbenchSidebar.setCreatingNew(false);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    // 1. Snapshot immediately restores app-nihao to centered without sliding width from 0 -> 100%
    await waitFor(() => {
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]') as HTMLElement | null;
      const stagePane = container.querySelector('[data-slot="workbench-stage-pane"]') as HTMLElement | null;
      expect(drawer?.getAttribute('data-state')).toBe('centered');
      expect(drawer?.style.transition).toBe('none');
      expect(stagePane?.style.transition).toBe('none');
    });
    // Did not need redundant per-app session probe when snapshot supplied pendingAskAppIds
    expect(workbenchBuildSession).not.toHaveBeenCalled();

    // 2. Switching to app-kanban disables horizontal drawer slide across apps
    workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-kanban' });
    await waitFor(() => {
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]') as HTMLElement | null;
      expect(currentAppId).toBe('app-kanban');
      expect(drawer?.getAttribute('data-state')).toBe('closed');
      expect(drawer?.style.width).toBe('0px');
      expect(drawer?.style.transition).toBe('none');
    });

    // 3. Deliberate enter-edit within app-kanban uses the 300ms drawer width transition
    workbenchSidebar.dispatchAction({ type: 'enter-edit' });
    await waitFor(() => {
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]') as HTMLElement | null;
      expect(drawer?.getAttribute('data-state')).toBe('open');
      expect(drawer?.style.transition).toContain('width 300ms');
    });
  });

  it('opens the target app in edit mode with staging bundle even when an initial snapshot resolves stale activeAppId during cross-view mount', async () => {
    const apps = [
      {
        id: 'app-a',
        name: '应用 A',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 0,
        updatedAt: '2026-12-01T08:00:00Z',
      },
      {
        id: 'app-b',
        name: '应用 B',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 1,
        updatedAt: '2026-12-01T08:00:00Z',
      },
    ];
    let currentAppId = 'app-a';
    let releaseMountSnapshot!: () => void;
    const mountSnapshotBarrier = new Promise<void>((resolve) => {
      releaseMountSnapshot = resolve;
    });
    let snapshotCalls = 0;
    const { workbenchCall } = setupWorkbenchBridge();
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      if (req.type === 'snapshot') {
        snapshotCalls += 1;
        if (snapshotCalls === 1) {
          // Wait until app.select has started, then return stale activeAppId: 'app-a'
          await mountSnapshotBarrier;
          return {
            manifest: { activeAppId: 'app-a', apps: [...apps] },
            unbuiltAppIds: [],
            pendingAskAppIds: [],
            lastRuntimeErrors: {},
          } as Awaited<ReturnType<typeof baseCall>>;
        }
        return {
          manifest: { activeAppId: currentAppId, apps: [...apps] },
          unbuiltAppIds: [],
          pendingAskAppIds: [],
          lastRuntimeErrors: {},
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      if (req.type === 'app.select') {
        currentAppId = req.appId!;
        releaseMountSnapshot();
        return { ok: true };
      }
      if (req.type === 'app.bundle') {
        const source = (req as { source?: string }).source ?? 'published';
        return {
          appId: req.appId ?? '',
          bundleHash: `hash-${req.appId ?? ''}-${source}`,
          js: '',
          css: '',
          source,
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      return baseCall(req);
    });

    // Queue notification click while WorkbenchPage is unmounted (user was in Settings/Plugins)
    workbenchSidebar.dispatchAction({
      type: 'select',
      appId: 'app-b',
      assistantProfile: 'workbench-build',
    });

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(currentAppId).toBe('app-b');
      expect(workbenchSidebar.snapshot().activeAppId).toBe('app-b');
      expect(workbenchSidebar.snapshot().editMode).toBe(true);
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]') as HTMLElement | null;
      expect(drawer?.getAttribute('data-state')).toBe('open');
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'app.bundle',
        appId: 'app-b',
        source: 'staging',
      });
    });
  });

  it('switches the active app between copilot use mode and builder edit mode when selecting with assistantProfile', async () => {
    const apps = [
      {
        id: 'app-a',
        name: '应用 A',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 0,
        updatedAt: '2026-12-01T08:00:00Z',
      },
    ];
    const { workbenchCall } = setupWorkbenchBridge();
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      if (req.type === 'snapshot') {
        return {
          manifest: { activeAppId: 'app-a', apps: [...apps] },
          unbuiltAppIds: [],
          pendingAskAppIds: [],
          lastRuntimeErrors: {},
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      if (req.type === 'app.select') {
        return { ok: true };
      }
      if (req.type === 'app.bundle') {
        const source = (req as { source?: string }).source ?? 'published';
        return {
          appId: req.appId ?? '',
          bundleHash: `hash-${source}`,
          js: '',
          css: '',
          source,
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      return baseCall(req);
    });
    workbenchSidebar.setCreatingNew(false);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-frame')).toBeTruthy();
    });

    // Clicking a copilot notification opens copilot in use mode
    workbenchSidebar.dispatchAction({
      type: 'select',
      appId: 'app-a',
      assistantProfile: 'workbench-copilot',
    });

    await waitFor(() => {
      expect(screen.getByTestId('mock-copilot')).toBeTruthy();
      expect(workbenchSidebar.snapshot().editMode).toBe(false);
    });

    // Clicking a builder notification switches to edit mode, opens builder drawer, and fetches staging bundle
    workbenchSidebar.dispatchAction({
      type: 'select',
      appId: 'app-a',
      assistantProfile: 'workbench-build',
    });

    await waitFor(() => {
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]') as HTMLElement | null;
      expect(drawer?.getAttribute('data-state')).toBe('open');
      expect(workbenchSidebar.snapshot().editMode).toBe(true);
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'app.bundle',
        appId: 'app-a',
        source: 'staging',
      });
    });
  });

  it('remembers edit mode per app across A -> B -> A switches and falls back to published if staging is unavailable', async () => {
    const apps = [
      {
        id: 'app-a',
        name: '应用 A',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 0,
        updatedAt: '2026-12-01T08:00:00Z',
      },
      {
        id: 'app-b',
        name: '应用 B',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 1,
        updatedAt: '2026-12-01T08:05:00Z',
      },
    ];
    let currentAppId = 'app-a';
    const { workbenchCall } = setupWorkbenchBridge();
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      if (req.type === 'snapshot') {
        return {
          manifest: { activeAppId: currentAppId, apps: [...apps] },
          unbuiltAppIds: [],
          pendingAskAppIds: [],
          lastRuntimeErrors: {},
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      if (req.type === 'app.select') {
        currentAppId = req.appId ?? currentAppId;
        return { ok: true };
      }
      if (req.type === 'app.bundle') {
        const source = (req as { source?: string }).source ?? 'published';
        if (req.appId === 'app-a' && source === 'staging') {
          throw new Error('Staging preview bundle unavailable for app: app-a');
        }
        return {
          appId: req.appId ?? '',
          bundleHash: `hash-${req.appId}-${source}`,
          js: '',
          css: '',
          source,
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      return baseCall(req);
    });
    workbenchSidebar.setCreatingNew(false);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-frame')).toBeTruthy();
    });

    // 1. Enter edit mode on app-a
    workbenchSidebar.dispatchAction({ type: 'enter-edit' });
    await waitFor(() => {
      expect(workbenchSidebar.snapshot().editMode).toBe(true);
      expect(container.querySelector('[data-slot="workbench-builder-drawer"]')?.getAttribute('data-state')).toBe('open');
    });

    // 2. Switch to app-b -> app-b opens in clean preview mode
    workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-b' });
    await waitFor(() => {
      expect(currentAppId).toBe('app-b');
      expect(workbenchSidebar.snapshot().editMode).toBe(false);
      expect(container.querySelector('[data-slot="workbench-builder-drawer"]')?.getAttribute('data-state')).toBe('closed');
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'app.bundle',
        appId: 'app-b',
        source: 'published',
      });
    });

    // 3. Switch back to app-a -> edit mode restores automatically, requests staging and falls back to published cleanly
    workbenchCall.mockClear();
    workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-a' });
    await waitFor(() => {
      expect(currentAppId).toBe('app-a');
      expect(workbenchSidebar.snapshot().editMode).toBe(true);
      expect(container.querySelector('[data-slot="workbench-builder-drawer"]')?.getAttribute('data-state')).toBe('open');
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'app.bundle',
        appId: 'app-a',
        source: 'staging',
      });
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'app.bundle',
        appId: 'app-a',
        source: 'published',
      });
    });

    // 4. Explicitly exit edit mode on app-a, switch to app-b and back to app-a -> stays in preview mode
    workbenchSidebar.dispatchAction({ type: 'exit-edit' });
    await waitFor(() => {
      expect(workbenchSidebar.snapshot().editMode).toBe(false);
    });
    workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-b' });
    await waitFor(() => {
      expect(currentAppId).toBe('app-b');
    });
    workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-a' });
    await waitFor(() => {
      expect(currentAppId).toBe('app-a');
      expect(workbenchSidebar.snapshot().editMode).toBe(false);
      expect(container.querySelector('[data-slot="workbench-builder-drawer"]')?.getAttribute('data-state')).toBe('closed');
    });
  });

  it('persists per-app edit mode across simulated client restarts and loads staging bundle on reopen', async () => {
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
      const apps = [
        {
          id: 'app-a',
          name: '应用 A',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-01T08:00:00Z',
        },
      ];
      const { workbenchCall } = setupWorkbenchBridge();
      const baseCall = workbenchCall.getMockImplementation()!;
      workbenchCall.mockImplementation(async (req) => {
        if (req.type === 'snapshot') {
          return {
            manifest: { activeAppId: 'app-a', apps: [...apps] },
            unbuiltAppIds: [],
            pendingAskAppIds: [],
            lastRuntimeErrors: {},
          } as Awaited<ReturnType<typeof baseCall>>;
        }
        if (req.type === 'app.bundle') {
          const source = (req as { source?: string }).source ?? 'published';
          return {
            appId: req.appId ?? '',
            bundleHash: `hash-${source}`,
            js: '',
            css: '',
            source,
          } as Awaited<ReturnType<typeof baseCall>>;
        }
        return baseCall(req);
      });
      workbenchSidebar.setCreatingNew(false);

      const i18n = i18next.createInstance();
      void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

      const firstRender = render(
        <I18nextProvider i18n={i18n}>
          <WorkbenchPage resolvedTheme="light" />
        </I18nextProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('mock-sandbox-frame')).toBeTruthy();
      });

      workbenchSidebar.dispatchAction({ type: 'enter-edit' });
      await waitFor(() => {
        expect(workbenchSidebar.snapshot().editMode).toBe(true);
      });

      // Simulate closing the app and restarting later
      firstRender.unmount();
      workbenchCall.mockClear();
      workbenchSidebar.resetForTest({ creatingNew: false }, { keepPersisted: true });

      const secondRender = render(
        <I18nextProvider i18n={i18n}>
          <WorkbenchPage resolvedTheme="light" />
        </I18nextProvider>,
      );

      await waitFor(() => {
        expect(workbenchSidebar.snapshot().editMode).toBe(true);
        expect(
          secondRender.container.querySelector('[data-slot="workbench-builder-drawer"]')?.getAttribute('data-state'),
        ).toBe('open');
        expect(workbenchCall).toHaveBeenCalledWith({
          type: 'app.bundle',
          appId: 'app-a',
          source: 'staging',
        });
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('persists device, zoom, and orientation per app across switches and simulated restarts', async () => {
    if (typeof Element !== 'undefined' && !Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = () => {};
    }
    if (typeof Element !== 'undefined' && !Element.prototype.hasPointerCapture) {
      Element.prototype.hasPointerCapture = () => false;
    }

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
      const apps = [
        {
          id: 'app-a',
          name: '应用 A',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-01T08:00:00Z',
        },
        {
          id: 'app-b',
          name: '应用 B',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 1,
          updatedAt: '2026-12-01T08:05:00Z',
        },
      ];
      let currentAppId = 'app-a';
      const { workbenchCall } = setupWorkbenchBridge();
      const baseCall = workbenchCall.getMockImplementation()!;
      workbenchCall.mockImplementation(async (req) => {
        if (req.type === 'snapshot') {
          return {
            manifest: { activeAppId: currentAppId, apps: [...apps] },
            unbuiltAppIds: [],
            pendingAskAppIds: [],
            lastRuntimeErrors: {},
          } as Awaited<ReturnType<typeof baseCall>>;
        }
        if (req.type === 'app.select') {
          currentAppId = req.appId ?? currentAppId;
          return { ok: true };
        }
        if (req.type === 'app.bundle') {
          const source = (req as { source?: string }).source ?? 'published';
          return {
            appId: req.appId ?? '',
            bundleHash: `hash-${req.appId}-${source}`,
            js: '',
            css: '',
            source,
          } as Awaited<ReturnType<typeof baseCall>>;
        }
        return baseCall(req);
      });
      workbenchSidebar.setCreatingNew(false);

      const i18n = i18next.createInstance();
      void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

      const firstRender = render(
        <I18nextProvider i18n={i18n}>
          <WorkbenchPage resolvedTheme="light" />
        </I18nextProvider>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('mock-sandbox-frame')).toBeTruthy();
      });

      // 1. Enter edit mode on app-a, switch device -> tablet, orientation -> landscape, zoom -> 125%
      workbenchSidebar.dispatchAction({ type: 'enter-edit' });
      await waitFor(() => {
        expect(workbenchSidebar.snapshot().editMode).toBe(true);
      });

      fireEvent.click(screen.getByRole('button', { name: '平板' }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '平板' }).getAttribute('aria-pressed')).toBe('true');
      });

      fireEvent.click(screen.getByRole('button', { name: '切换横竖屏' }));
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '切换横竖屏' }).getAttribute('aria-pressed')).toBe('true');
      });

      const scaleTrigger = screen.getByRole('combobox', { name: '预览缩放比例' });
      fireEvent.keyDown(scaleTrigger, { key: 'Enter' });
      const option125 = await screen.findByRole('option', { name: '125%' });
      fireEvent.click(option125);
      await waitFor(() => {
        expect(screen.getByRole('combobox', { name: '预览缩放比例' }).textContent).toContain('125%');
      });

      // 2. Switch to app-b and enter edit mode -> app-b starts with desktop default
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-b' });
      await waitFor(() => {
        expect(currentAppId).toBe('app-b');
      });
      workbenchSidebar.dispatchAction({ type: 'enter-edit' });
      await waitFor(() => {
        expect(screen.getByRole('button', { name: '桌面' }).getAttribute('aria-pressed')).toBe('true');
      });

      // 3. Switch back to app-a -> tablet, landscape, and 125% zoom are restored cleanly
      workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-a' });
      await waitFor(() => {
        expect(currentAppId).toBe('app-a');
        expect(screen.getByRole('button', { name: '平板' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByRole('button', { name: '切换横竖屏' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByRole('combobox', { name: '预览缩放比例' }).textContent).toContain('125%');
      });

      // 4. Simulated client restart restores app-a's edit mode, device, orientation, and zoom
      firstRender.unmount();
      workbenchSidebar.resetForTest({ creatingNew: false }, { keepPersisted: true });

      render(
        <I18nextProvider i18n={i18n}>
          <WorkbenchPage resolvedTheme="light" />
        </I18nextProvider>,
      );

      await waitFor(() => {
        expect(workbenchSidebar.snapshot().editMode).toBe(true);
        expect(screen.getByRole('button', { name: '平板' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByRole('button', { name: '切换横竖屏' }).getAttribute('aria-pressed')).toBe('true');
        expect(screen.getByRole('combobox', { name: '预览缩放比例' }).textContent).toContain('125%');
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('portals import review outside the workbench and dismisses it without importing', async () => {
    const { workbenchCall } = setupWorkbenchBridge();
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      if (req.type === 'seedapp.inspect') {
        return {
          ok: true,
          meta: { id: 'review-app', name: '待审核工作台' },
          requestedDatasets: [],
          requestedCapabilities: [],
          files: ['App.tsx'],
          rejectedFiles: [],
          issues: [],
        } as unknown as Awaited<ReturnType<typeof baseCall>>;
      }
      return baseCall(req);
    });
    (window.motusSeed as unknown as Record<string, unknown>).workbenchPickSeedAppFile =
      vi.fn(async () => '/tmp/review.seedapp');
    workbenchSidebar.setCreatingNew(false);
    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    const page = (active: boolean) => (
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" active={active} />
      </I18nextProvider>
    );
    const { container, rerender } = render(page(true));
    await waitFor(() => expect(screen.getByTestId('mock-sandbox-frame')).toBeTruthy());
    workbenchSidebar.dispatchAction({ type: 'import' });
    const dialog = await screen.findByRole('dialog', { name: '待审核工作台' });
    expect(document.body.contains(dialog)).toBe(true);
    expect(container.contains(dialog)).toBe(false);
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    rerender(page(false));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    rerender(page(true));
    await screen.findByRole('dialog');
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(workbenchCall).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'seedapp.import' }));
  });

  it('exports the active workbench as a .seedapp archive via save dialog and skips pack when canceled', async () => {
    const apps = [
      {
        id: 'app-a',
        name: '应用 A',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 0,
        updatedAt: '2026-12-01T08:00:00Z',
      },
    ];
    const { workbenchCall } = setupWorkbenchBridge();
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      if (req.type === 'snapshot') {
        return {
          manifest: { activeAppId: 'app-a', apps: [...apps] },
          unbuiltAppIds: [],
          pendingAskAppIds: [],
          lastRuntimeErrors: {},
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      if (req.type === 'app.bundle') {
        return {
          appId: req.appId ?? '',
          bundleHash: 'hash-pub',
          js: '',
          css: '',
          source: 'published',
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      if (req.type === 'seedapp.pack') {
        return { outputFile: (req as { outputFile?: string }).outputFile } as Awaited<ReturnType<typeof baseCall>>;
      }
      return baseCall(req);
    });
    const workbenchSaveSeedAppFile = vi
      .fn<() => Promise<string | null>>()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce('/tmp/demo.seedapp');
    (window.motusSeed as unknown as Record<string, unknown>).workbenchSaveSeedAppFile = workbenchSaveSeedAppFile;
    workbenchSidebar.setCreatingNew(false);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-frame')).toBeTruthy();
    });

    // 1. Canceled save dialog must not trigger seedapp.pack
    workbenchSidebar.dispatchAction({ type: 'export-seedapp' });
    await waitFor(() => {
      expect(workbenchSaveSeedAppFile).toHaveBeenCalledTimes(1);
    });
    expect(workbenchCall).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'seedapp.pack' }));

    // 2. Confirmed save path packs the active workbench into the chosen .seedapp file
    workbenchSidebar.dispatchAction({ type: 'export-seedapp' });
    await waitFor(() => {
      expect(workbenchSaveSeedAppFile).toHaveBeenCalledWith('应用 A.seedapp');
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'seedapp.pack',
        appId: 'app-a',
        outputFile: '/tmp/demo.seedapp',
      });
    });
  });

  it('shows floating export progress card while seedapp.pack is running and clears it on completion', async () => {
    const { workbenchCall } = setupWorkbenchBridge();
    const listeners = new Set<(event: { type: string; [key: string]: unknown }) => void>();
    (window.motusSeed as unknown as Record<string, unknown>).subscribe = vi.fn(
      (listener: (event: { type: string; [key: string]: unknown }) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    );
    let resolvePack!: (value: { outputFile: string }) => void;
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      if (req.type === 'seedapp.pack') {
        return (await new Promise<{ outputFile: string }>((resolve) => {
          resolvePack = resolve;
        })) as Awaited<ReturnType<typeof baseCall>>;
      }
      return baseCall(req);
    });
    const workbenchSaveSeedAppFile = vi.fn<() => Promise<string | null>>().mockResolvedValue('/tmp/existing.seedapp');
    (window.motusSeed as unknown as Record<string, unknown>).workbenchSaveSeedAppFile = workbenchSaveSeedAppFile;
    workbenchSidebar.setCreatingNew(false);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({ type: 'snapshot' });
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'app.bundle',
        appId: 'app-existing',
        source: 'published',
      });
    });

    workbenchSidebar.dispatchAction({ type: 'export-seedapp' });

    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'seedapp.pack',
        appId: 'app-existing',
        outputFile: '/tmp/existing.seedapp',
      });
    });

    const card = await waitFor(() => {
      const el = document.querySelector('[data-slot="workbench-export-progress"]') as HTMLElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    expect(card.textContent).toContain('正在导出「已有工作台」');

    for (const listener of listeners) {
      listener({
        type: 'workbench.seedapp_progress',
        progress: { operation: 'pack', stage: 'packing', percent: 85 },
      });
    }

    await waitFor(() => {
      expect(card.textContent).toContain('正在打包 .seedapp 应用包…');
      expect(card.textContent).toContain('85%');
    });

    resolvePack({ outputFile: '/tmp/existing.seedapp' });

    await waitFor(() => {
      expect(document.querySelector('[data-slot="workbench-export-progress"]')).toBeNull();
    });
  });

  it('falls back cleanly to published when staging app.bundle returns null without throwing', async () => {
    let currentAppId = 'app-a';
    const apps = [
      { id: 'app-a', name: '应用 A', description: '', icon: 'layout-grid', pinned: false, order: 0, updatedAt: '2026-11-28T00:00:00Z' },
      { id: 'app-b', name: '应用 B', description: '', icon: 'layout-grid', pinned: false, order: 1, updatedAt: '2026-11-28T00:00:00Z' },
    ];
    const { workbenchCall } = setupWorkbenchBridge();
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      if (req.type === 'snapshot') {
        return {
          manifest: { activeAppId: currentAppId, apps: [...apps] },
          unbuiltAppIds: [],
          pendingAskAppIds: [],
          lastRuntimeErrors: {},
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      if (req.type === 'app.select') {
        currentAppId = req.appId ?? currentAppId;
        return { ok: true };
      }
      if (req.type === 'app.bundle') {
        const source = (req as { source?: string }).source ?? 'published';
        if (req.appId === 'app-a' && source === 'staging') {
          return null as unknown as Awaited<ReturnType<typeof baseCall>>;
        }
        return {
          appId: req.appId ?? '',
          bundleHash: `hash-${req.appId}-${source}`,
          js: '',
          css: '',
          source,
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      return baseCall(req);
    });
    workbenchSidebar.setCreatingNew(false);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-frame')).toBeTruthy();
    });

    workbenchSidebar.dispatchAction({ type: 'enter-edit' });
    await waitFor(() => {
      expect(workbenchSidebar.snapshot().editMode).toBe(true);
    });
    workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-b' });
    await waitFor(() => {
      expect(currentAppId).toBe('app-b');
    });

    workbenchCall.mockClear();
    workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-a' });
    await waitFor(() => {
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'app.bundle',
        appId: 'app-a',
        source: 'staging',
      });
      expect(workbenchCall).toHaveBeenCalledWith({
        type: 'app.bundle',
        appId: 'app-a',
        source: 'published',
      });
    });
  });

  it('restores an unbuilt text-only app into centered chat mode after restart even with persisted editing state, and expands cleanly on first code edit', async () => {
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
      const apps = [
        {
          id: 'app-nihao',
          name: '你好',
          description: '',
          icon: 'layout-grid',
          pinned: false,
          order: 0,
          updatedAt: '2026-12-16T01:10:00Z',
          cloud: {
            workbenchId: 'wb-draft-nihao',
            dataSpaceId: 'ds-draft-nihao',
            role: 'owner',
            permission: 'owner',
            dataAccess: 'read_write',
            status: 'draft',
            headSeq: 0,
            isFork: false,
          },
        },
      ];
      let unbuiltIds = ['app-nihao'];
      const { workbenchCall } = setupWorkbenchBridge();
      const baseCall = workbenchCall.getMockImplementation()!;
      workbenchCall.mockImplementation(async (req) => {
        if (req.type === 'snapshot') {
          return {
            manifest: { activeAppId: 'app-nihao', apps: [...apps] },
            unbuiltAppIds: [...unbuiltIds],
            pendingAskAppIds: [],
            lastRuntimeErrors: {},
          } as Awaited<ReturnType<typeof baseCall>>;
        }
        return baseCall(req);
      });

      // Persist editing flag just like handleStartFromHero does before client restart
      memoryBacking.set('motusai.workbench.editingApps.v1', JSON.stringify(['app-nihao']));
      workbenchSidebar.resetForTest({ creatingNew: false }, { keepPersisted: true });

      const i18n = i18next.createInstance();
      void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

      const { container } = render(
        <I18nextProvider i18n={i18n}>
          <WorkbenchPage resolvedTheme="light" />
        </I18nextProvider>,
      );

      await waitFor(() => {
        const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]');
        const stagePane = container.querySelector('[data-slot="workbench-stage-pane"]');
        const assistant = container.querySelector('aside[data-presentation]');
        expect(assistant?.getAttribute('data-presentation')).toBe('centered');
        expect(drawer?.getAttribute('data-state')).toBe('centered');
        expect(stagePane?.getAttribute('data-state')).toBe('hidden');
        expect(stagePane?.hasAttribute('inert')).toBe(true);
        expect(workbenchSidebar.snapshot().clarifyingAppIds).toContain('app-nihao');
        expect(workbenchSidebar.snapshot().mountedAppIds).not.toContain('app-nihao');
      });

      expect(assistantMountCount).toBe(1);
      expect(sandboxMountCount).toBe(0);

      // Once user asks to build and agent starts editing files, stage expands smoothly without remounting assistant
      unbuiltIds = [];
      latestAssistantProps!.onAgentActivity?.({
        appId: 'app-nihao',
        phase: 'edit',
        files: ['App.tsx'],
      });

      await waitFor(() => {
        const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]');
        const stagePane = container.querySelector('[data-slot="workbench-stage-pane"]');
        const assistant = container.querySelector('aside[data-presentation]');
        expect(assistant?.getAttribute('data-presentation')).toBe('docked');
        expect(drawer?.getAttribute('data-state')).toBe('open');
        expect(stagePane?.getAttribute('data-state')).toBe('open');
        expect(stagePane?.hasAttribute('inert')).toBe(false);
        expect(workbenchSidebar.snapshot().clarifyingAppIds).not.toContain('app-nihao');
      });
      expect(assistantMountCount).toBe(1);
      cleanup();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens an unbuilt text-only app in centered mode when switching from a built app without leaking back', async () => {
    const apps = [
      {
        id: 'app-kanban',
        name: '个人任务看板',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 0,
        updatedAt: '2026-12-01T08:00:00Z',
      },
      {
        id: 'app-nihao',
        name: '你好',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 1,
        updatedAt: '2026-12-16T01:10:00Z',
      },
    ];
    let currentAppId = 'app-kanban';
    const { workbenchCall } = setupWorkbenchBridge();
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      if (req.type === 'snapshot') {
        return {
          manifest: { activeAppId: currentAppId, apps: [...apps] },
          unbuiltAppIds: ['app-nihao'],
          pendingAskAppIds: [],
          lastRuntimeErrors: {},
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      if (req.type === 'app.select') {
        currentAppId = req.appId ?? currentAppId;
        return { ok: true };
      }
      return baseCall(req);
    });
    workbenchSidebar.setCreatingNew(false);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-frame')).toBeTruthy();
    });

    workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-nihao' });
    await waitFor(() => {
      expect(currentAppId).toBe('app-nihao');
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]');
      const stagePane = container.querySelector('[data-slot="workbench-stage-pane"]');
      const assistant = container.querySelector('aside[data-presentation]');
      expect(assistant?.getAttribute('data-presentation')).toBe('centered');
      expect(drawer?.getAttribute('data-state')).toBe('centered');
      expect(stagePane?.hasAttribute('inert')).toBe(true);
      expect(workbenchSidebar.snapshot().clarifyingAppIds).toContain('app-nihao');
    });

    workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-kanban' });
    await waitFor(() => {
      expect(currentAppId).toBe('app-kanban');
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]');
      const stagePane = container.querySelector('[data-slot="workbench-stage-pane"]');
      expect(drawer?.getAttribute('data-state')).toBe('closed');
      expect(stagePane?.getAttribute('data-state')).toBe('open');
      expect(stagePane?.hasAttribute('inert')).toBe(false);
      expect(container.querySelector('aside[data-presentation="centered"]')).toBeNull();
    });
  });

  it('prunes stale clarifyingAppIds once an unbuilt workbench finishes building in the background', async () => {
    const apps = [
      {
        id: 'app-kanban',
        name: '个人任务看板',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 0,
        updatedAt: '2026-12-01T08:00:00Z',
      },
      {
        id: 'app-nihao',
        name: '你好',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 1,
        updatedAt: '2026-12-16T01:10:00Z',
      },
    ];
    let currentAppId = 'app-kanban';
    let unbuiltAppIds = ['app-nihao'];
    const { workbenchCall } = setupWorkbenchBridge();
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      if (req.type === 'snapshot') {
        return {
          manifest: { activeAppId: currentAppId, apps: [...apps] },
          unbuiltAppIds: [...unbuiltAppIds],
          pendingAskAppIds: [],
          lastRuntimeErrors: {},
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      if (req.type === 'app.select') {
        currentAppId = req.appId ?? currentAppId;
        return { ok: true };
      }
      return baseCall(req);
    });
    workbenchSidebar.setCreatingNew(false);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('mock-sandbox-frame')).toBeTruthy();
      expect(workbenchSidebar.snapshot().clarifyingAppIds).toContain('app-nihao');
    });

    // Background build finishes for app-nihao while user is viewing app-kanban
    unbuiltAppIds = [];
    workbenchSidebar.dispatchAction({ type: 'select', appId: 'app-nihao' });

    await waitFor(() => {
      expect(currentAppId).toBe('app-nihao');
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]');
      const stagePane = container.querySelector('[data-slot="workbench-stage-pane"]');
      expect(workbenchSidebar.snapshot().clarifyingAppIds).not.toContain('app-nihao');
      expect(container.querySelector('aside[data-presentation="centered"]')).toBeNull();
      expect(drawer?.getAttribute('data-state')).toBe('closed');
      expect(stagePane?.getAttribute('data-state')).toBe('open');
      expect(stagePane?.hasAttribute('inert')).toBe(false);
    });
  });

  it('exits edit mode cleanly after stage reveals from a restarted centered app even before bundle_published', async () => {
    const apps = [
      {
        id: 'app-nihao',
        name: '你好',
        description: '',
        icon: 'layout-grid',
        pinned: false,
        order: 0,
        updatedAt: '2026-12-16T01:10:00Z',
      },
    ];
    let unbuiltAppIds = ['app-nihao'];
    const { workbenchCall } = setupWorkbenchBridge();
    const baseCall = workbenchCall.getMockImplementation()!;
    workbenchCall.mockImplementation(async (req) => {
      if (req.type === 'snapshot') {
        return {
          manifest: { activeAppId: 'app-nihao', apps: [...apps] },
          unbuiltAppIds: [...unbuiltAppIds],
          pendingAskAppIds: [],
          lastRuntimeErrors: {},
        } as Awaited<ReturnType<typeof baseCall>>;
      }
      return baseCall(req);
    });
    workbenchSidebar.setCreatingNew(false);

    const i18n = i18next.createInstance();
    void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchPage resolvedTheme="light" />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(
        container.querySelector('aside[data-presentation]')?.getAttribute('data-presentation'),
      ).toBe('centered');
    });

    unbuiltAppIds = [];
    latestAssistantProps!.onAgentActivity?.({
      appId: 'app-nihao',
      phase: 'edit',
      files: ['App.tsx'],
    });

    await waitFor(() => {
      expect(
        container.querySelector('[data-slot="workbench-builder-drawer"]')?.getAttribute('data-state'),
      ).toBe('open');
    });

    workbenchSidebar.dispatchAction({ type: 'exit-edit' });
    await waitFor(() => {
      expect(workbenchSidebar.snapshot().editMode).toBe(false);
      expect(workbenchSidebar.snapshot().clarifyingAppIds).not.toContain('app-nihao');
      const drawer = container.querySelector('[data-slot="workbench-builder-drawer"]') as HTMLElement | null;
      const stagePane = container.querySelector('[data-slot="workbench-stage-pane"]') as HTMLElement | null;
      expect(drawer?.getAttribute('data-state')).toBe('closed');
      expect(stagePane?.style.transform).toBe('');
    });
  });
});
