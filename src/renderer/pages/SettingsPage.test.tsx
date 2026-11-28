// @vitest-environment jsdom
import { cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppUpdateStatus, SeedSnapshot } from '../../shared/contracts'
import { SeedI18nProvider } from '../i18n'
import { getDefaultKeyboardShortcuts, readKeyboardShortcuts } from '../hooks/use-keyboard-shortcuts'
import { SettingsPage } from './SettingsPage'

function createMemoryStorage(): Storage {
  const data = new Map<string, string>()
  return {
    get length() { return data.size },
    clear() { data.clear() },
    getItem(key) { return data.has(key) ? data.get(key)! : null },
    key(index) { return Array.from(data.keys())[index] ?? null },
    removeItem(key) { data.delete(key) },
    setItem(key, value) { data.set(key, String(value)) },
  }
}

function buildSnapshot(status: AppUpdateStatus = 'disabled', platform: NodeJS.Platform = 'darwin') {
  return {
    appName: 'MotusAI Seed', appVersion: '0.2.8', platform, architecture: 'arm64',
    launchAtLogin: false, preventSystemSleep: false, builtinTerminalEnabled: true, systemNotificationsEnabled: true,
    update: { status, currentVersion: '0.2.8', availableVersion: '0.2.9', percent: 25 },
  } as SeedSnapshot
}

function render(status: AppUpdateStatus = 'disabled', platform: NodeJS.Platform = 'darwin') {
  const snapshot = buildSnapshot(status, platform)
  return renderToStaticMarkup(<SeedI18nProvider><SettingsPage snapshot={snapshot} themePreference="system" reducedMotionPreference="system" onReducedMotionChange={() => {}} resolvedTheme="light" onThemeChange={() => {}} onPreventSystemSleepChange={() => {}} onBuiltinTerminalChange={() => {}} onLaunchAtLoginChange={() => {}} onSystemNotificationsChange={() => {}} onCheckForUpdates={() => {}} onDownloadUpdate={() => {}} onInstallUpdate={() => {}} /></SeedI18nProvider>)
}

describe('Settings version row', () => {
  it('uses the localized application name in the system and About sections', () => {
    const html = render()
    expect(html).toContain('保持 MotusAI 小黑 在系统托盘中运行')
    expect(html).toContain('在 MotusAI 小黑 运行任务时')
    expect(html).toContain('MotusAI 小黑 0.2.8 · macOS arm64')
  })

  it('keeps only the update action, without a duplicate release notes entry', () => {
    const html = render()
    expect(html.match(/data-slot="button"/g)).toHaveLength(1)
    expect(html).toContain('检查更新')
    expect(html).not.toContain('更新内容')
  })

  it.each<[AppUpdateStatus, string]>([
    ['idle', '检查更新'],
    ['checking', '检查中…'],
    ['available', '下载新版本'],
    ['downloading', '下载中 25%'],
    ['downloaded', '重启更新'],
    ['up-to-date', '检查更新'],
    ['error', '下载新版本'],
  ])('preserves the normal update action when %s', (status, label) => {
    const html = render(status)
    expect(html.match(/data-slot="button"/g)).toHaveLength(1)
    expect(html).toContain(label)
    expect(html).not.toContain('更新内容')
  })

  it('preserves the Windows download action', () => {
    expect(render('available', 'win32')).toContain('下载更新')
  })
})

describe('Settings keyboard shortcuts section', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage())
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        snapshot: vi.fn(async () => buildSnapshot('disabled', 'darwin')),
        subscribe: vi.fn(() => () => {}),
        setLanguagePreference: vi.fn(async () => undefined),
      },
    })
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })

  it('filters shortcuts, records a custom keybinding, clears it, and resets defaults on macOS', () => {
    rtlRender(
      <SeedI18nProvider>
        <SettingsPage
          snapshot={buildSnapshot('disabled', 'darwin')}
          themePreference="system"
          reducedMotionPreference="system"
          onReducedMotionChange={() => {}}
          resolvedTheme="dark"
          onThemeChange={() => {}}
          onPreventSystemSleepChange={() => {}}
          onBuiltinTerminalChange={() => {}}
          onLaunchAtLoginChange={() => {}}
          onSystemNotificationsChange={() => {}}
          onCheckForUpdates={() => {}}
          onDownloadUpdate={() => {}}
          onInstallUpdate={() => {}}
        />
      </SeedI18nProvider>,
    )

    expect(screen.getByText('键盘快捷键')).toBeTruthy()
    expect(screen.getByText('⌥')).toBeTruthy()
    expect(screen.getByText('Space')).toBeTruthy()

    const searchInput = screen.getByPlaceholderText('搜索快捷键')
    fireEvent.change(searchInput, { target: { value: '语音' } })
    expect(screen.getByText('工作台语音输入')).toBeTruthy()
    expect(screen.queryByText('切换编辑 / 使用态')).toBeNull()

    fireEvent.change(searchInput, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '修改 工作台语音输入 快捷键' }))
    expect(screen.getByText('请按下快捷键…')).toBeTruthy()

    fireEvent.keyDown(window, { key: 'k', code: 'KeyK', metaKey: true })
    expect(readKeyboardShortcuts('darwin').voiceInput).toBe('Mod+K')

    fireEvent.click(screen.getByRole('button', { name: '清除 工作台语音输入 快捷键' }))
    expect(readKeyboardShortcuts('darwin').voiceInput).toBeNull()
    expect(screen.getByText('未分配')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
    expect(readKeyboardShortcuts('darwin')).toEqual(getDefaultKeyboardShortcuts('darwin'))
  })

  it.each<['win32' | 'linux', string]>([
    ['win32', 'Win'],
    ['linux', 'Super'],
  ])('adapts defaults and Super/Win labels cleanly on %s', (platform, superLabel) => {
    rtlRender(
      <SeedI18nProvider>
        <SettingsPage
          snapshot={buildSnapshot('disabled', platform)}
          themePreference="system"
          reducedMotionPreference="system"
          onReducedMotionChange={() => {}}
          resolvedTheme="dark"
          onThemeChange={() => {}}
          onPreventSystemSleepChange={() => {}}
          onBuiltinTerminalChange={() => {}}
          onLaunchAtLoginChange={() => {}}
          onSystemNotificationsChange={() => {}}
          onCheckForUpdates={() => {}}
          onDownloadUpdate={() => {}}
          onInstallUpdate={() => {}}
        />
      </SeedI18nProvider>,
    )

    expect(screen.getByText('Space')).toBeTruthy()
    expect(screen.getAllByText('Ctrl').length).toBeGreaterThanOrEqual(4)

    fireEvent.click(screen.getByRole('button', { name: '修改 工作台语音输入 快捷键' }))
    fireEvent.keyDown(window, { key: 'v', code: 'KeyV', metaKey: true })
    expect(readKeyboardShortcuts(platform).voiceInput).toBe('Super+V')
    expect(screen.getByText(superLabel)).toBeTruthy()
  })
})
