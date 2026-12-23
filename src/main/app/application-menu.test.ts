import type { NativeImage } from 'electron';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    getPreferredSystemLanguages: () => ['zh-CN'],
    getLocale: () => 'zh-CN',
  },
}));

import { nativeMenuMessages } from '../i18n/native-menu';
import { buildMacApplicationMenuTemplate } from './application-menu';

describe('macOS application menu', () => {
  it('builds localized zh-CN Help menu with expected actions and SF symbols', () => {
    const messages = nativeMenuMessages('zh-CN');
    const onOpenShortcuts = vi.fn();
    const onOpenActivity = vi.fn();
    const onUploadDiagnosticPackage = vi.fn();
    const onExportDiagnosticPackage = vi.fn();
    const menuSymbol = vi.fn((name: string) => ({ symbol: name }) as unknown as NativeImage);

    const template = buildMacApplicationMenuTemplate({
      messages,
      displayName: 'MotusAI 小黑',
      menuSymbol,
      onOpenShortcuts,
      onOpenActivity,
      onUploadDiagnosticPackage,
      onExportDiagnosticPackage,
    });

    expect(template.map((item) => item.label)).toEqual(['MotusAI 小黑', '编辑', '视图', '窗口', '帮助']);

    const helpMenu = template[4];
    expect(helpMenu?.role).toBe('help');
    const submenu = Array.isArray(helpMenu?.submenu) ? helpMenu.submenu : [];
    expect(submenu.map((item) => (item.type === 'separator' ? '---' : item.label))).toEqual([
      '键盘快捷键',
      '活动记录',
      '---',
      '上传诊断包…',
      '导出本地诊断包…',
    ]);
    expect(submenu[0]?.icon).toEqual({ symbol: 'keyboard' });
    expect(submenu[1]?.icon).toEqual({ symbol: 'clock.arrow.circlepath' });
    expect(submenu[3]?.icon).toEqual({ symbol: 'icloud.and.arrow.up' });
    expect(submenu[4]?.icon).toEqual({ symbol: 'doc.zipper' });

    submenu[0]?.click?.({} as never, undefined, {} as never);
    submenu[1]?.click?.({} as never, undefined, {} as never);
    submenu[3]?.click?.({} as never, undefined, {} as never);
    submenu[4]?.click?.({} as never, undefined, {} as never);

    expect(onOpenShortcuts).toHaveBeenCalledTimes(1);
    expect(onOpenActivity).toHaveBeenCalledTimes(1);
    expect(onUploadDiagnosticPackage).toHaveBeenCalledTimes(1);
    expect(onExportDiagnosticPackage).toHaveBeenCalledTimes(1);
  });

  it('builds localized en-US Help menu cleanly when menuSymbol is omitted', () => {
    const messages = nativeMenuMessages('en-US');
    const template = buildMacApplicationMenuTemplate({
      messages,
      displayName: 'MotusAI Seed',
      onOpenShortcuts: vi.fn(),
      onOpenActivity: vi.fn(),
      onUploadDiagnosticPackage: vi.fn(),
      onExportDiagnosticPackage: vi.fn(),
    });

    const helpMenu = template[4];
    expect(helpMenu?.role).toBe('help');
    expect(helpMenu?.label).toBe('Help');
    const submenu = Array.isArray(helpMenu?.submenu) ? helpMenu.submenu : [];
    expect(submenu.map((item) => (item.type === 'separator' ? '---' : item.label))).toEqual([
      'Keyboard Shortcuts',
      'Activity Log',
      '---',
      'Upload Diagnostic Package…',
      'Export Diagnostic ZIP…',
    ]);
    expect('icon' in (submenu[0] ?? {})).toBe(false);
  });

  it('includes Press ⌘Q Twice to Quit checkbox and distinguishes accelerator vs mouse click on Quit', () => {
    const messages = nativeMenuMessages('zh-CN');
    const onToggleWarnBeforeQuitting = vi.fn();
    const onQuit = vi.fn();

    const template = buildMacApplicationMenuTemplate({
      messages,
      displayName: 'MotusAI 小黑',
      warnBeforeQuitting: true,
      onToggleWarnBeforeQuitting,
      onQuit,
      onOpenShortcuts: vi.fn(),
      onOpenActivity: vi.fn(),
      onUploadDiagnosticPackage: vi.fn(),
      onExportDiagnosticPackage: vi.fn(),
    });

    const appSubmenu = Array.isArray(template[0]?.submenu) ? template[0].submenu : [];
    const warnItem = appSubmenu.find((item) => item.label === '再按一次 ⌘Q 退出');
    expect(warnItem?.type).toBe('checkbox');
    expect(warnItem?.checked).toBe(true);
    warnItem?.click?.({ checked: false } as never, undefined, {} as never);
    expect(onToggleWarnBeforeQuitting).toHaveBeenCalledWith(false);

    const quitItem = appSubmenu.find((item) => item.label === '退出 MotusAI 小黑');
    expect(quitItem?.accelerator).toBe('Command+Q');
    quitItem?.click?.({} as never, undefined, { triggeredByAccelerator: true } as never);
    quitItem?.click?.({} as never, undefined, { triggeredByAccelerator: false } as never);
    expect(onQuit).toHaveBeenNthCalledWith(1, { triggeredByAccelerator: true });
    expect(onQuit).toHaveBeenNthCalledWith(2, { triggeredByAccelerator: false });
  });
});
