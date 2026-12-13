// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeedInstalledPlugin } from '../../../shared/contracts';
import { seedI18nResources } from '../../i18n/resources';
import { WorkbenchThemePopover } from './WorkbenchThemePopover';

const SAMPLE_PLUGINS: SeedInstalledPlugin[] = [
  {
    id: 'com.motusai.theme.workbench-dashboards',
    kind: 'theme',
    visibility: 'public',
    name: { en_US: 'Workbench Dashboards', zh_Hans: '工作台看板主题' },
    description: { en_US: 'Dashboards', zh_Hans: '看板主题' },
    labels: ['design'],
    version: '0.1.0',
    publisher: 'MotusAI',
    runtimeKind: 'theme',
    themes: [
      {
        id: 'executive-glass',
        name: { en_US: 'Executive Glass', zh_Hans: '商务流光' },
        scope: 'workbench',
        modes: ['light', 'dark'],
        style: 'themes/executive-glass.css',
        preview: { light: ['#f2f6fc', '#ffffff', '#2563eb'] },
      },
      {
        id: 'command-dark',
        name: { en_US: 'Command Dark', zh_Hans: '智造大屏' },
        scope: 'workbench',
        modes: ['dark'],
        style: 'themes/command-dark.css',
        preview: { dark: ['#0b1120', '#131c31', '#38bdf8'] },
      },
    ],
    manifestDigest: 'sha256:' + 'a'.repeat(64),
    capabilities: [],
    permissions: [],
    source: 'installed',
    publisherType: 'official',
    status: 'ready',
    enabled: true,
  },
];

function renderPopover(props?: Partial<Parameters<typeof WorkbenchThemePopover>[0]>) {
  const i18n = i18next.createInstance();
  void i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });
  return render(
    <I18nextProvider i18n={i18n}>
      <WorkbenchThemePopover
        open={true}
        anchor={{ top: 8, left: 820, right: 850, bottom: 36, width: 30, height: 28 }}
        activeBinding={{ kind: 'follow-app' }}
        resolvedTheme="light"
        plugins={SAMPLE_PLUGINS}
        onSelectTheme={vi.fn()}
        onBrowseThemes={vi.fn()}
        onClose={vi.fn()}
        {...props}
      />
    </I18nextProvider>,
  );
}

describe('WorkbenchThemePopover', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders follow-app plus installed workbench theme thumbnails, switches live without closing, and navigates to market', async () => {
    const onSelectTheme = vi.fn();
    const onBrowseThemes = vi.fn();
    const onClose = vi.fn();
    renderPopover({ onSelectTheme, onBrowseThemes, onClose });

    const radios = screen.getAllByRole('radio');
    expect(radios).toHaveLength(3);
    expect(screen.getByRole('radio', { name: '跟随客户端' }).getAttribute('aria-checked')).toBe('true');

    const commandDark = screen.getByRole('radio', { name: '智造大屏' });
    fireEvent.click(commandDark);

    await waitFor(() => {
      expect(onSelectTheme).toHaveBeenCalledWith({
        kind: 'plugin',
        pluginId: 'com.motusai.theme.workbench-dashboards',
        themeId: 'command-dark',
      });
    });
    expect(commandDark.getAttribute('aria-checked')).toBe('true');
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '主题市场' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onBrowseThemes).toHaveBeenCalledTimes(1);
  });

  it('points the top caret dead-center at the far-right more button instead of adjacent header buttons', () => {
    const origWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 1200, configurable: true });
    try {
      // Far-right "..." button in edit mode: 28px wide, right edge 12px from viewport right -> center 1174px.
      renderPopover({
        anchor: { top: 8, left: 1160, right: 1188, bottom: 36, width: 28, height: 28 },
      });
      const dialog = screen.getByRole('dialog', { name: '主题' });
      // Popover left = 1200 - 344 - 6 = 850px -> caretX = 1174 - 850 = 324px (dead-center under "...").
      expect(dialog.style.left).toBe('850px');
      expect(dialog.style.transformOrigin).toBe('324px 0px');
    } finally {
      Object.defineProperty(window, 'innerWidth', { value: origWidth, configurable: true });
    }
  });
});
