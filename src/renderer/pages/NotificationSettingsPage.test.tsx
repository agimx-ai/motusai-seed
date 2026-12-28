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

function makePrefs(overrides?: Partial<SeedNotificationPreferences>): SeedNotificationPreferences {
  return {
    assistantCompletion: 'unfocused',
    assistantQuestion: true,
    homeReminders: 'always',
    workmateMessages: 'all',
    workmateReceipts: true,
    browserHandover: true,
    badgeEnabled: true,
    sound: 'default',
    ...overrides,
  };
}

describe('NotificationSettingsPage', () => {
  beforeEach(() => {
    stubLocale('zh-CN');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('renders general, home, workmate, assistant, and plugin notification controls in zh-CN', async () => {
    const page = render(
      <SeedI18nProvider>
        <NotificationSettingsPage
          preferences={makePrefs()}
          systemNotificationsEnabled={true}
          onUpdatePreferences={() => {}}
          onSystemNotificationsChange={() => {}}
        />
      </SeedI18nProvider>,
    );

    expect(await page.findByText('通用')).toBeTruthy();
    expect(page.getByText('通知提示音')).toBeTruthy();
    expect(page.getByText('应用图标角标')).toBeTruthy();
    expect(page.getByText('小黑提醒')).toBeTruthy();
    expect(page.getByText('定时提醒与巡检通知')).toBeTruthy();
    expect(page.getByText('搭子协作')).toBeTruthy();
    expect(page.getByText('新消息通知')).toBeTruthy();
    expect(page.getByText('待确认回执提醒')).toBeTruthy();
    expect(page.getByText('代劳提醒')).toBeTruthy();
    expect(page.getByText('人工接管提醒')).toBeTruthy();
    expect(page.getByText('助手通知')).toBeTruthy();
    expect(page.getByText('任务完成通知')).toBeTruthy();
    expect(page.getByText('提问确认通知')).toBeTruthy();
    expect(page.getByText('插件通知')).toBeTruthy();
    expect(page.getByText('允许插件发送通知')).toBeTruthy();
  });

  it('renders localized English labels in en-US', async () => {
    stubLocale('en-US');
    const page = render(
      <SeedI18nProvider>
        <NotificationSettingsPage
          preferences={makePrefs({
            assistantCompletion: 'always',
            assistantQuestion: false,
            sound: 'silent',
            badgeEnabled: false,
            workmateReceipts: false,
          })}
          systemNotificationsEnabled={false}
          onUpdatePreferences={() => {}}
          onSystemNotificationsChange={() => {}}
        />
      </SeedI18nProvider>,
    );

    expect(await page.findByText('General')).toBeTruthy();
    expect(page.getByText('Notification sound')).toBeTruthy();
    expect(page.getByText('App icon badge')).toBeTruthy();
    expect(page.getByText('Hey reminders')).toBeTruthy();
    expect(page.getByText('Workmate')).toBeTruthy();
    expect(page.getByText('Confirmation receipts')).toBeTruthy();
    expect(page.getByText('Delegate')).toBeTruthy();
    expect(page.getByText('Manual handover alerts')).toBeTruthy();
    expect(page.getByText('Assistant notifications')).toBeTruthy();
    expect(page.getByText('Plugin notifications')).toBeTruthy();
  });

  it('toggles badge, workmate receipt, question, and plugin switches and respects busy state', async () => {
    const onUpdatePreferences = vi.fn();
    const onSystemNotificationsChange = vi.fn();
    const user = userEvent.setup();

    const page = render(
      <SeedI18nProvider>
        <NotificationSettingsPage
          preferences={makePrefs()}
          systemNotificationsEnabled={true}
          busy={false}
          onUpdatePreferences={onUpdatePreferences}
          onSystemNotificationsChange={onSystemNotificationsChange}
        />
      </SeedI18nProvider>,
    );

    const badgeSwitch = page.getByRole('switch', { name: '应用图标角标' });
    const receiptSwitch = page.getByRole('switch', { name: '待确认回执提醒' });
    const handoverSwitch = page.getByRole('switch', { name: '人工接管提醒' });
    const questionSwitch = page.getByRole('switch', { name: '提问确认通知' });
    const pluginSwitch = page.getByRole('switch', { name: '允许插件发送通知' });

    await user.click(badgeSwitch);
    expect(onUpdatePreferences).toHaveBeenCalledWith({ badgeEnabled: false });

    await user.click(receiptSwitch);
    expect(onUpdatePreferences).toHaveBeenCalledWith({ workmateReceipts: false });

    await user.click(handoverSwitch);
    expect(onUpdatePreferences).toHaveBeenCalledWith({ browserHandover: false });

    await user.click(questionSwitch);
    expect(onUpdatePreferences).toHaveBeenCalledWith({ assistantQuestion: false });

    await user.click(pluginSwitch);
    expect(onSystemNotificationsChange).toHaveBeenCalledOnce();

    page.rerender(
      <SeedI18nProvider>
        <NotificationSettingsPage
          preferences={makePrefs({
            assistantQuestion: false,
            badgeEnabled: false,
            workmateReceipts: false,
            browserHandover: false,
          })}
          systemNotificationsEnabled={false}
          busy={true}
          onUpdatePreferences={onUpdatePreferences}
          onSystemNotificationsChange={onSystemNotificationsChange}
        />
      </SeedI18nProvider>,
    );

    await user.click(questionSwitch);
    await user.click(pluginSwitch);
    expect(onUpdatePreferences).toHaveBeenCalledTimes(4);
    expect(onSystemNotificationsChange).toHaveBeenCalledOnce();
  });
});
