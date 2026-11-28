// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../../i18n/resources';
import { WorkbenchAssistantPanel } from './WorkbenchAssistantPanel';

function setupMockBridge() {
  Object.defineProperty(window, 'motusSeed', {
    configurable: true,
    value: {
      workbenchBuildSession: vi.fn(async () => ({
        context_id: 'workbench-copilot:app-32n3d5a',
        session_id: 'sess-1',
        messages: [],
      })),
      agentSettingsSnapshot: vi.fn(async () => ({
        models: [],
        custom_profiles: [],
        default_model_profile_id: '',
        memory: { mode: 'manual', revision: 0, entries: [] },
        skills: [],
      })),
    },
  });
}

function renderPanel(props: {
  profile: 'workbench-copilot' | 'workbench-build';
  open: boolean;
  onOpenChange?: (next: boolean) => void;
  onToggleSelectMode?: () => void;
}) {
  const i18n = i18next.createInstance();
  void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
  return render(
    <I18nextProvider i18n={i18n}>
      <WorkbenchAssistantPanel
        appId="app-32n3d5a"
        appName="渠道填报工作台"
        profile={props.profile}
        open={props.open}
        onOpenChange={props.onOpenChange ?? vi.fn()}
        onToggleSelectMode={props.onToggleSelectMode}
      />
    </I18nextProvider>,
  );
}

describe('WorkbenchAssistantPanel dual-mode layout', () => {
  beforeEach(() => {
    setupMockBridge();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders a minimal bottom-right circular launcher when workbench-copilot is closed', () => {
    const onOpenChange = vi.fn();
    renderPanel({ profile: 'workbench-copilot', open: false, onOpenChange, onToggleSelectMode: vi.fn() });

    const launcher = screen.getByRole('button', { name: '打开工作台业务助手' });
    expect(launcher).toBeTruthy();
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('complementary')).toBeNull();

    fireEvent.click(launcher);
    expect(onOpenChange).toHaveBeenCalledWith(true);
  });

  it('renders an integrated bottom-right floating corner card when workbench-copilot is open', () => {
    const onOpenChange = vi.fn();
    renderPanel({ profile: 'workbench-copilot', open: true, onOpenChange, onToggleSelectMode: vi.fn() });

    expect(screen.getByRole('complementary', { name: '工作台业务助手' })).toBeTruthy();
    expect(screen.getByPlaceholderText('提问查数，或拖入 Excel / 文档让我代填…')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开工作台业务助手' })).toBeNull();

    const minimizeBtn = screen.getByRole('button', { name: '收起' });
    fireEvent.click(minimizeBtn);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('preserves bottom-center pill and canvas element picker in workbench-build mode', () => {
    renderPanel({ profile: 'workbench-build', open: false, onToggleSelectMode: vi.fn() });

    expect(screen.getByRole('textbox')).toBeTruthy();
    expect(screen.getByRole('button', { name: '点选或框选画布区域' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: '打开工作台业务助手' })).toBeNull();
  });
});
