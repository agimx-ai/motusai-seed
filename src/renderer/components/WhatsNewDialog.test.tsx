// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SeedChangelogFeed, SeedWhatsNewState } from '../../shared/changelog';
import { seedI18nResources } from '../i18n/resources';
import { WhatsNewDialog } from './WhatsNewDialog';

afterEach(cleanup);

function sampleWhatsNew(): SeedWhatsNewState {
  return {
    currentVersion: '0.3.44',
    previousVersion: '0.3.42',
    changelogUrl: 'https://motusseed.com/changelog',
    releases: [
      {
        version: '0.3.44',
        anchor: 'motusai-seed-0344',
        url: 'https://motusseed.com/changelog#motusai-seed-0344',
        summary: { 'zh-CN': '扩展插件能力', 'en-US': 'Expands plugin support' },
        items: {
          'zh-CN': [
            { type: 'added', title: '插件数据', text: '支持创建托管表。' },
            { type: 'improved', title: '工作台导入', text: '支持拖拽导入。' },
          ],
          'en-US': [
            { type: 'added', title: 'Plugin data', text: 'Supports managed collections.' },
            { type: 'improved', title: 'Workbench import', text: 'Supports drag and drop.' },
          ],
        },
        notes: { 'zh-CN': [], 'en-US': [] },
      },
      {
        version: '0.3.43',
        anchor: 'motusai-seed-0343',
        url: 'https://motusseed.com/changelog#motusai-seed-0343',
        summary: { 'zh-CN': '修复插件稳定性', 'en-US': 'Improves stability' },
        items: {
          'zh-CN': [{ type: 'fixed', title: '插件运行', text: '修复异常恢复。' }],
          'en-US': [{ type: 'fixed', title: 'Plugins', text: 'Fixed recovery.' }],
        },
        notes: {
          'zh-CN': ['提示：请连接最新版本 Edge。'],
          'en-US': ['Note: Requires latest Edge.'],
        },
      },
    ],
  };
}

function renderWithLocale(
  locale: 'zh-CN' | 'en-US',
  props: Omit<Parameters<typeof WhatsNewDialog>[0], 'locale'>,
) {
  const i18n = i18next.createInstance();
  void i18n.init({ lng: locale, defaultNS: 'app', resources: seedI18nResources, initAsync: false });
  return render(
    <I18nextProvider i18n={i18n}>
      <WhatsNewDialog {...props} locale={locale} />
    </I18nextProvider>,
  );
}

describe('WhatsNewDialog', () => {
  it('renders aggregated upgrade releases with semantic pills and action callbacks in zh-CN & en-US', () => {
    const onDismissUpgrade = vi.fn();
    const onOpenUrl = vi.fn();
    const whatsNew = sampleWhatsNew();

    renderWithLocale('zh-CN', {
      open: true,
      mode: 'upgrade',
      whatsNew,
      currentVersion: '0.3.44',
      onClose: vi.fn(),
      onDismissUpgrade,
      onOpenUrl,
    });

    expect(screen.getByText('已更新到 v0.3.44')).toBeTruthy();
    expect(screen.queryByText('自 v0.3.42 以来的更新')).toBeNull();
    expect(screen.getByText('v0.3.44')).toBeTruthy();
    expect(screen.getByText('v0.3.43')).toBeTruthy();
    expect(screen.getByText('新增')).toBeTruthy();
    expect(screen.getByText('改进')).toBeTruthy();
    expect(screen.getByText('修复')).toBeTruthy();
    expect(screen.getByText('提示：请连接最新版本 Edge。')).toBeTruthy();

    expect(screen.queryByRole('button', { name: /详情/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '查看完整更新内容' }));
    expect(onOpenUrl).toHaveBeenCalledWith('https://motusseed.com/changelog');

    fireEvent.click(screen.getByRole('button', { name: '知道了' }));
    expect(onDismissUpgrade).toHaveBeenCalledWith('0.3.44');

    cleanup();

    renderWithLocale('en-US', {
      open: true,
      mode: 'upgrade',
      whatsNew,
      currentVersion: '0.3.44',
      onClose: vi.fn(),
      onDismissUpgrade,
      onOpenUrl,
    });
    expect(screen.getByText('Updated to v0.3.44')).toBeTruthy();
    expect(screen.queryByText('Changes since v0.3.42')).toBeNull();
    expect(screen.getByText('New')).toBeTruthy();
    expect(screen.getByText('Improved')).toBeTruthy();
    expect(screen.getByText('Fixed')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull();
  });

  it('handles history loading error and retries cleanly', async () => {
    const feed: SeedChangelogFeed = {
      schema_version: 1,
      generated_at: '2026-12-15T10:00:00.000Z',
      changelog_url: 'https://motusseed.com/changelog',
      versions: sampleWhatsNew().releases,
    };
    const onReadChangelog = vi
      .fn<() => Promise<SeedChangelogFeed>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(feed);
    const onClose = vi.fn();

    renderWithLocale('zh-CN', {
      open: true,
      mode: 'history',
      currentVersion: '0.3.44',
      onClose,
      onReadChangelog,
      onOpenUrl: vi.fn(),
    });

    await screen.findByText('暂无法获取更新日志，请检查网络连接后重试。');
    fireEvent.click(screen.getByRole('button', { name: '重试' }));

    await waitFor(() => expect(screen.getByText('v0.3.44')).toBeTruthy());
    expect(screen.getByText('当前版本 v0.3.44')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('omits redundant version heading on single-version upgrade', () => {
    const base = sampleWhatsNew();
    const singleWhatsNew: SeedWhatsNewState = {
      ...base,
      previousVersion: '0.3.43',
      releases: [base.releases[0]!],
    };

    renderWithLocale('zh-CN', {
      open: true,
      mode: 'upgrade',
      whatsNew: singleWhatsNew,
      currentVersion: '0.3.44',
      onClose: vi.fn(),
      onDismissUpgrade: vi.fn(),
      onOpenUrl: vi.fn(),
    });

    expect(screen.getByText('已更新到 v0.3.44')).toBeTruthy();
    expect(screen.queryByText('自 v0.3.43 以来的更新')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'v0.3.44' })).toBeNull();
    expect(screen.getByText('新增')).toBeTruthy();
  });
});
