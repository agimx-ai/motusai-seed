import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    getPreferredSystemLanguages: () => ['en-US'],
    getLocale: () => 'en-US',
  },
}));

import { nativeMenuMessages } from '../i18n/native-menu';
import { buildTrayMenuTemplate, resolveTrayIconAsset } from './tray-menu';

describe('cross-platform tray icon & menu', () => {
  it('selects template icon on macOS and theme-matched contrasting icons on Windows/Linux', () => {
    expect(resolveTrayIconAsset('darwin', false)).toEqual({
      fileName: 'tray-iconTemplate.png',
      isTemplate: true,
    });
    expect(resolveTrayIconAsset('darwin', true)).toEqual({
      fileName: 'tray-iconTemplate.png',
      isTemplate: true,
    });
    expect(resolveTrayIconAsset('win32', false)).toEqual({
      fileName: 'tray-icon-light.png',
      isTemplate: false,
    });
    expect(resolveTrayIconAsset('win32', true)).toEqual({
      fileName: 'tray-icon-dark.png',
      isTemplate: false,
    });
    expect(resolveTrayIconAsset('linux', false)).toEqual({
      fileName: 'tray-icon-light.png',
      isTemplate: false,
    });
    expect(resolveTrayIconAsset('linux', true)).toEqual({
      fileName: 'tray-icon-dark.png',
      isTemplate: false,
    });
  });

  it('builds pinned workbench menu without "Open MotusAI Seed", triggers callbacks, and caps at 12 items', () => {
    const messages = nativeMenuMessages('zh-CN');
    const onNewWorkbench = vi.fn();
    const onSelectApp = vi.fn();
    const onStopRecording = vi.fn();
    const onUploadDiagnosticPackage = vi.fn();
    const onExportDiagnosticPackage = vi.fn();
    const onQuit = vi.fn();

    const pinned = Array.from({ length: 15 }, (_, idx) => ({
      id: `app-${idx + 1}`,
      name: `置顶应用 ${idx + 1}`,
    }));

    const items = buildTrayMenuTemplate({
      platform: 'win32',
      messages,
      displayName: 'MotusAI 小黑',
      pinned,
      recent: [{ id: 'recent-1', name: '最近应用' }],
      audioState: 'idle',
      onNewWorkbench,
      onSelectApp,
      onStopRecording,
      onUploadDiagnosticPackage,
      onExportDiagnosticPackage,
      onQuit,
    });

    const labels = items.map((item) => item.label).filter(Boolean);
    expect(labels).not.toContain('打开 MotusAI 小黑');
    expect(labels).not.toContain('打开 MotusAI Seed');
    expect(labels[0]).toBe('新建工作台');
    expect(labels).toContain('已置顶');
    expect(labels).not.toContain('最近使用');
    expect(labels.filter((l) => l!.startsWith('置顶应用 '))).toHaveLength(12);
    expect(labels).toContain('上传诊断包…');
    expect(labels).toContain('导出本地诊断包…');
    expect(labels.at(-1)).toBe('退出 MotusAI 小黑');

    const header = items.find((item) => item.label === '已置顶');
    expect(header?.enabled).toBe(false);

    items[0]?.click?.(undefined as never, undefined, {} as never);
    expect(onNewWorkbench).toHaveBeenCalledTimes(1);

    const thirdPinned = items.find((item) => item.label === '置顶应用 3');
    thirdPinned?.click?.(undefined as never, undefined, {} as never);
    expect(onSelectApp).toHaveBeenCalledWith('app-3');

    items.find((item) => item.label === '上传诊断包…')?.click?.(undefined as never, undefined, {} as never);
    expect(onUploadDiagnosticPackage).toHaveBeenCalledTimes(1);

    items.find((item) => item.label === '导出本地诊断包…')?.click?.(undefined as never, undefined, {} as never);
    expect(onExportDiagnosticPackage).toHaveBeenCalledTimes(1);

    items.at(-1)?.click?.(undefined as never, undefined, {} as never);
    expect(onQuit).toHaveBeenCalledTimes(1);
  });

  it('falls back to Recent apps (max 8) when nothing is pinned and shows recording controls when active', () => {
    const messages = nativeMenuMessages('en-US');
    const onStopRecording = vi.fn();
    const recent = Array.from({ length: 12 }, (_, idx) => ({
      id: `rec-${idx + 1}`,
      name: `Recent App ${idx + 1}`,
    }));

    const items = buildTrayMenuTemplate({
      platform: 'linux',
      messages,
      displayName: 'MotusAI Seed',
      pinned: [],
      recent,
      audioState: 'recording',
      onNewWorkbench: vi.fn(),
      onSelectApp: vi.fn(),
      onStopRecording,
      onUploadDiagnosticPackage: vi.fn(),
      onExportDiagnosticPackage: vi.fn(),
      onQuit: vi.fn(),
    });

    const labels = items.map((item) => item.label).filter(Boolean);
    expect(labels[0]).toBe('New Workbench');
    expect(labels).toContain('Recent');
    expect(labels.filter((l) => l!.startsWith('Recent App '))).toHaveLength(8);
    expect(labels).toContain('Recording');
    expect(labels).toContain('Stop and cancel recording');
    expect(labels).not.toContain('Upload Diagnostic Package…');
    expect(labels).not.toContain('Export Diagnostic ZIP…');
    expect(labels.at(-1)).toBe('Quit MotusAI Seed');

    const stopItem = items.find((item) => item.label === 'Stop and cancel recording');
    stopItem?.click?.(undefined as never, undefined, {} as never);
    expect(onStopRecording).toHaveBeenCalledTimes(1);
  });

  it.each(['darwin', 'linux', 'win32'] as const)('shows tray diagnostics only on Windows (%s)', (platform) => {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      const messages = nativeMenuMessages(locale);
      const items = buildTrayMenuTemplate({
        platform,
        messages,
        displayName: 'MotusAI Seed',
        pinned: [],
        recent: [],
        onNewWorkbench: vi.fn(),
        onSelectApp: vi.fn(),
        onStopRecording: vi.fn(),
        onUploadDiagnosticPackage: vi.fn(),
        onExportDiagnosticPackage: vi.fn(),
        onQuit: vi.fn(),
      });
      expect(items.map((item) => item.type === 'separator' ? '---' : item.label)).toEqual([
        messages.newWorkbench,
        ...(platform === 'win32'
          ? ['---', messages.uploadDiagnosticPackage, messages.exportDiagnosticPackage]
          : []),
        '---',
        messages.quitApp.replace('{{appName}}', 'MotusAI Seed'),
      ]);
    }
  });
});
