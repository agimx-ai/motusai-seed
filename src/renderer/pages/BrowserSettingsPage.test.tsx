// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserSettingsState } from '../../shared/browser-work';
import type { SeedLocale } from '../../shared/contracts';
import { SeedI18nProvider } from '../i18n';
import { BrowserSettingsPage } from './BrowserSettingsPage';

function makeSettings(overrides?: Partial<BrowserSettingsState>): BrowserSettingsState {
  return {
    homeUrl: '',
    autoPromptSavePassword: true,
    executorModelProfileId: '',
    defaultDevicePreset: 'desktop',
    glowPreset: 'aurora',
    ...overrides,
  };
}

describe('BrowserSettingsPage', () => {
  const updateSettingsMock = vi.fn(async (patch: Partial<BrowserSettingsState>) => ({
    ...makeSettings(),
    ...patch,
  }));

  function stubClient(locale: SeedLocale, settings = makeSettings()) {
    vi.stubGlobal('motusSeed', {
      snapshot: async () => ({ locale, languagePreference: locale }),
      subscribe: () => () => {},
      browserWorkGetState: vi.fn(async () => ({ settings })),
      browserWorkUpdateSettings: updateSettingsMock,
    });
  }

  beforeEach(() => {
    updateSettingsMock.mockClear();
    stubClient('zh-CN');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders appearance and browsing settings in zh-CN without removed options', async () => {
    render(
      <SeedI18nProvider>
        <BrowserSettingsPage />
      </SeedI18nProvider>,
    );

    expect(await screen.findByText('接管光效与协作光标风格')).toBeTruthy();
    expect(screen.getByText('浏览与隐私')).toBeTruthy();
    expect(screen.queryByText('外观')).toBeNull();
    expect(screen.getByText('默认首页网址')).toBeTruthy();
    expect(screen.getByText('登录后询问记住密码')).toBeTruthy();
    expect(screen.queryByText(/预览一遍光波/)).toBeNull();
    expect(screen.queryByText(/独立执行快模型/)).toBeNull();
    expect(screen.queryByText(/显示底部悬浮对话输入框/)).toBeNull();

    fireEvent.click(screen.getByRole('radio', { name: /Halo/ }));
    await waitFor(() => {
      expect(updateSettingsMock).toHaveBeenCalledWith({ glowPreset: 'halo' });
    });

    const homeInput = screen.getByLabelText('默认首页网址');
    fireEvent.change(homeInput, { target: { value: 'https://motusseed.com' } });
    fireEvent.blur(homeInput);
    await waitFor(() => {
      expect(updateSettingsMock).toHaveBeenCalledWith({ homeUrl: 'https://motusseed.com' });
    });

    fireEvent.click(screen.getByRole('switch', { name: '登录后询问记住密码' }));
    await waitFor(() => {
      expect(updateSettingsMock).toHaveBeenCalledWith({ autoPromptSavePassword: false });
    });
  });

  it('renders localized English labels in en-US', async () => {
    stubClient('en-US');
    render(
      <SeedI18nProvider>
        <BrowserSettingsPage />
      </SeedI18nProvider>,
    );

    expect(await screen.findByText('Takeover Glow & Collaborative Cursor Style')).toBeTruthy();
    expect(screen.getByText('Browsing & Privacy')).toBeTruthy();
    expect(screen.getByText('Default Homepage URL')).toBeTruthy();
    expect(screen.getByText('Ask to save passwords on login')).toBeTruthy();
  });
});
