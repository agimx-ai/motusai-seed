// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { useEffect } from 'react';
import { I18nextProvider, initReactI18next, useTranslation } from 'react-i18next';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  Pagination,
  registerSeedUiTranslations,
} from '../../../../packages/seed-sdk/src/react/index.js';
import { getLocale, onLocaleChange, useLocale } from '../../../../packages/seed-sdk/src/workbench/sdk.js';

describe('Workbench i18n notification & shared UI runtime', () => {
  beforeEach(() => {
    document.documentElement.setAttribute('lang', 'zh-CN');
  });

  afterEach(() => {
    cleanup();
    document.documentElement.setAttribute('lang', 'zh-CN');
  });

  it('notifies onLocaleChange and useLocale without duplicate emissions when host posts locale messages', async () => {
    const events: string[] = [];
    const unsubscribe = onLocaleChange((locale) => {
      events.push(locale);
    });

    function Probe() {
      const locale = useLocale();
      return <span data-testid="locale">{locale}</span>;
    }

    const { getByTestId } = render(<Probe />);
    expect(getLocale()).toBe('zh-CN');
    expect(getByTestId('locale').textContent).toBe('zh-CN');

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { channel: 'seed-workbench:locale', locale: 'en-US' },
        }),
      );
    });

    await waitFor(() => {
      expect(getByTestId('locale').textContent).toBe('en-US');
    });
    expect(document.documentElement.getAttribute('lang')).toBe('en-US');

    // Sending the exact same locale again must not emit a duplicate notification
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { channel: 'seed-workbench:locale', locale: 'en-US' },
        }),
      );
    });

    expect(events).toEqual(['en-US']);
    unsubscribe();
  });

  it('updates built-in Pagination via i18next resource dictionaries including dynamically registered locales', async () => {
    registerSeedUiTranslations('ja-JP', {
      pagination: {
        summary: '全 {{total}} 件 · {{page}} / {{totalPages}} ページ',
        perPage: '{{size}} 件/ページ',
        jumpPrefix: '移動',
        jumpSuffix: 'ページ',
      },
    });

    const { getByText } = render(
      <Pagination
        page={1}
        pageSize={20}
        total={0}
        onPageChange={vi.fn()}
        onPageSizeChange={vi.fn()}
      />,
    );

    expect(getByText('共 0 条 · 第 1 / 1 页')).toBeTruthy();

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { channel: 'seed-workbench:locale', locale: 'en-US' },
        }),
      );
    });
    await waitFor(() => {
      expect(getByText('0 items · Page 1 of 1')).toBeTruthy();
    });

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { channel: 'seed-workbench:locale', locale: 'ja-JP' },
        }),
      );
    });
    await waitFor(() => {
      expect(getByText('全 0 件 · 1 / 1 ページ')).toBeTruthy();
    });
  });

  it('drives a mini-app isolated i18next + react-i18next instance from @workbench/sdk locale notifications', async () => {
    const appI18n = i18next.createInstance();
    await appI18n.use(initReactI18next).init({
      initAsync: false,
      lng: getLocale(),
      fallbackLng: 'zh-CN',
      interpolation: { escapeValue: false },
      resources: {
        'zh-CN': { translation: { title: '渠道填报工作台', save: '保存草稿' } },
        'en-US': { translation: { title: 'Channel Planning Workbench', save: 'Save draft' } },
      },
    });

    function MiniApp() {
      const { t } = useTranslation();
      useEffect(() => {
        return onLocaleChange((next) => {
          void appI18n.changeLanguage(next);
        });
      }, []);
      return (
        <div>
          <h1>{t('title')}</h1>
          <button type="button">{t('save')}</button>
        </div>
      );
    }

    const { getByText } = render(
      <I18nextProvider i18n={appI18n}>
        <MiniApp />
      </I18nextProvider>,
    );

    expect(getByText('渠道填报工作台')).toBeTruthy();
    expect(getByText('保存草稿')).toBeTruthy();

    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', {
          data: { channel: 'seed-workbench:locale', locale: 'en-US' },
        }),
      );
    });

    await waitFor(() => {
      expect(getByText('Channel Planning Workbench')).toBeTruthy();
      expect(getByText('Save draft')).toBeTruthy();
    });
  });
});
