// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../i18n/resources';
import { workbenchSidebar } from '../features/workbench/workbench-sidebar-store';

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

    const textbox = (await screen.findByRole('textbox')) as HTMLTextAreaElement;
    fireEvent.change(textbox, { target: { value: '做个看板' } });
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
});
