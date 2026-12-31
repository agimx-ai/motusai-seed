// @vitest-environment jsdom
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BrowserRecordingState } from '../../../shared/browser-work';
import { seedI18nResources } from '../../i18n/resources';
import { BrowserRecordingSidebar } from './BrowserRecordingSidebar';

function createTestI18n() {
  const instance = i18next.createInstance();
  void instance.init({
    lng: 'zh-CN',
    defaultNS: 'app',
    resources: seedI18nResources,
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return instance;
}

const FAKE_JPEG = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgc=';

describe('BrowserRecordingSidebar (PPT-style storyboard panel)', () => {
  const removeStepMock = vi.fn(async () => undefined);
  const pauseMock = vi.fn(async () => undefined);
  const stopMock = vi.fn(async () => undefined);
  const cancelMock = vi.fn(async () => undefined);

  beforeEach(() => {
    removeStepMock.mockClear();
    pauseMock.mockClear();
    stopMock.mockClear();
    cancelMock.mockClear();

    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        browserWorkRecordingRemoveStep: removeStepMock,
        browserWorkRecordingSetPaused: pauseMock,
        browserWorkRecordingStop: stopMock,
        browserWorkRecordingCancel: cancelMock,
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders numbered visual storyboard cards, password privacy shield, hover delete, preview zoom, and footer actions', () => {
    const onPreviewSlide = vi.fn();
    const recording: BrowserRecordingState = {
      active: true,
      paused: false,
      tabId: 'tab-1',
      startUrl: 'https://feishu.cn/',
      siteOrigin: 'https://feishu.cn',
      steps: [
        {
          id: 'r1',
          action: 'click',
          intent: '点击「飞书项目」',
          locator: { role: 'link', name: '飞书项目' },
        },
        {
          id: 'r2',
          action: 'handover_login',
          intent: '遇到密码登录步骤，暂停等待人工登录或安全填充',
        },
      ],
      snapshots: {
        __start__: {
          step_id: '__start__',
          data_url: FAKE_JPEG,
          captured_at: '2026-12-25T06:00:00Z',
        },
        r1: {
          step_id: 'r1',
          data_url: FAKE_JPEG,
          rect: { x: 400, y: 120, width: 120, height: 36 },
          viewport: { width: 1000, height: 700 },
          captured_at: '2026-12-25T06:00:01Z',
        },
        r2: {
          step_id: 'r2',
          redacted_reason: 'password',
          captured_at: '2026-12-25T06:00:02Z',
        },
      },
      draftPlaybook: null,
      draftYaml: '',
      startedAt: '2026-12-25T06:00:00Z',
    };

    render(
      <I18nextProvider i18n={createTestI18n()}>
        <BrowserRecordingSidebar
          recording={recording}
          pageTitle="飞书官网 - 字节跳动"
          onPreviewSlide={onPreviewSlide}
        />
      </I18nextProvider>,
    );

    expect(screen.getByText('正在录制步骤')).toBeTruthy();
    expect(screen.getByText('共 3 步')).toBeTruthy();
    expect(screen.getByText('打开 飞书官网')).toBeTruthy();
    expect(screen.getByText('点击「飞书项目」')).toBeTruthy();
    expect(screen.getByText('密码步骤已隐藏画面')).toBeTruthy();

    // Preview zoom trigger
    fireEvent.click(screen.getByRole('button', { name: /放大预览步骤 02/ }));
    expect(onPreviewSlide).toHaveBeenCalledWith(1);

    // Delete accidental step
    fireEvent.click(screen.getByRole('button', { name: '移除步骤 02' }));
    expect(removeStepMock).toHaveBeenCalledWith('r1');

    // Footer unified minimal controls (no redundant extract-pick mode button)
    expect(screen.queryByRole('button', { name: /选区取数/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /暂停记录/ }));
    expect(pauseMock).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByRole('button', { name: /结束并生成剧本/ }));
    expect(stopMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    expect(cancelMock).toHaveBeenCalledTimes(1);
  });
});
