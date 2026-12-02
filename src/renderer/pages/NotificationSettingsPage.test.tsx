// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SeedLocale, SeedNotificationPreferences } from '../../shared/contracts';
import { SeedI18nProvider } from '../i18n';
import { NotificationSettingsPage } from './NotificationSettingsPage';

function stubLocale(locale: SeedLocale) {
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ locale, languagePreference: locale }),
    subscribe: () => () => {},
  });
}

describe('NotificationSettingsPage', () => {
  beforeEach(() => {
    stubLocale('zh-CN');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders assistant and plugin notification controls in zh-CN', async () => {
    const page = render(
      <SeedI18nProvider>
        <NotificationSettingsPage
          preferences={{ assistantCompletion: 'unfocused', assistantQuestion: true, sound: 'default' }}
          systemNotificationsEnabled={true}
          onUpdatePreferences={() => {}}
          onSystemNotificationsChange={() => {}}
        />
      </SeedI18nProvider>,
    );

    expect(await page.findByText('助手通知')).toBeTruthy();
    expect(page.getByText('任务完成通知')).toBeTruthy();
    expect(page.getByText('仅在未聚焦时')).toBeTruthy();
    expect(page.getByText('提问确认通知')).toBeTruthy();
    expect(page.getByText('通知提示音')).toBeTruthy();
    expect(page.getByText('默认')).toBeTruthy();
    expect(page.getByText('插件通知')).toBeTruthy();
    expect(page.getByText('允许插件发送通知')).toBeTruthy();
    expect(page.queryByText('实际是否显示通知与提示音，同时受操作系统通知设置影响。')).toBeNull();
  });

  it('renders localized English labels in en-US', async () => {
    stubLocale('en-US');
    const page = render(
      <SeedI18nProvider>
        <NotificationSettingsPage
          preferences={{ assistantCompletion: 'always', assistantQuestion: false, sound: 'silent' }}
          systemNotificationsEnabled={false}
          onUpdatePreferences={() => {}}
          onSystemNotificationsChange={() => {}}
        />
      </SeedI18nProvider>,
    );

    expect(await page.findByText('Assistant notifications')).toBeTruthy();
    expect(page.getByText('Task completion')).toBeTruthy();
    expect(page.getByText('Question prompts')).toBeTruthy();
    expect(page.getByText('Notification sound')).toBeTruthy();
    expect(page.getByText('Plugin notifications')).toBeTruthy();
    expect(page.getByText('Allow plugin notifications')).toBeTruthy();
  });

  it('toggles question and plugin switches and respects busy state', async () => {
    const onUpdatePreferences = vi.fn();
    const onSystemNotificationsChange = vi.fn();
    const user = userEvent.setup();

    const page = render(
      <SeedI18nProvider>
        <NotificationSettingsPage
          preferences={{ assistantCompletion: 'unfocused', assistantQuestion: true, sound: 'default' }}
          systemNotificationsEnabled={true}
          busy={false}
          onUpdatePreferences={onUpdatePreferences}
          onSystemNotificationsChange={onSystemNotificationsChange}
        />
      </SeedI18nProvider>,
    );

    const questionSwitch = page.getByRole('switch', { name: '提问确认通知' });
    const pluginSwitch = page.getByRole('switch', { name: '允许插件发送通知' });

    await user.click(questionSwitch);
    expect(onUpdatePreferences).toHaveBeenCalledWith({ assistantQuestion: false });

    await user.click(pluginSwitch);
    expect(onSystemNotificationsChange).toHaveBeenCalledOnce();

    page.rerender(
      <SeedI18nProvider>
        <NotificationSettingsPage
          preferences={{ assistantCompletion: 'unfocused', assistantQuestion: false, sound: 'default' }}
          systemNotificationsEnabled={false}
          busy={true}
          onUpdatePreferences={onUpdatePreferences}
          onSystemNotificationsChange={onSystemNotificationsChange}
        />
      </SeedI18nProvider>,
    );

    await user.click(questionSwitch);
    await user.click(pluginSwitch);
    expect(onUpdatePreferences).toHaveBeenCalledOnce();
    expect(onSystemNotificationsChange).toHaveBeenCalledOnce();
  });

  it('exposes the expected preference type shape', () => {
    const prefs: SeedNotificationPreferences = {
      assistantCompletion: 'never',
      assistantQuestion: false,
      sound: 'silent',
    };
    expect(prefs.sound).toBe('silent');
  });
});
