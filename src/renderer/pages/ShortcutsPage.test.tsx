// @vitest-environment jsdom
import { cleanup, fireEvent, render as rtlRender, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SeedSnapshot } from '../../shared/contracts'
import { SeedI18nProvider } from '../i18n'
import { getDefaultKeyboardShortcuts, readKeyboardShortcuts } from '../hooks/use-keyboard-shortcuts'
import { ShortcutsPage } from './ShortcutsPage'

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

function buildSnapshot(platform: NodeJS.Platform = 'darwin') {
  return {
    appName: 'MotusAI Seed', appVersion: '0.2.8', platform, architecture: 'arm64',
    launchAtLogin: false, preventSystemSleep: false, builtinTerminalEnabled: true, systemNotificationsEnabled: true,
    update: { status: 'disabled', currentVersion: '0.2.8', availableVersion: '0.2.9', percent: 25 },
  } as SeedSnapshot
}

describe('ShortcutsPage', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage())
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: {
        snapshot: vi.fn(async () => buildSnapshot('darwin')),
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
        <ShortcutsPage platform="darwin" />
      </SeedI18nProvider>,
    )

    expect(screen.getByText('键盘快捷键')).toBeTruthy()
    expect(screen.getByText('随时找小黑')).toBeTruthy()
    expect(screen.getByText('⌥')).toBeTruthy()
    expect(screen.getByText('Space')).toBeTruthy()

    const searchInput = screen.getByPlaceholderText('搜索快捷键')
    fireEvent.change(searchInput, { target: { value: '语音' } })
    expect(screen.getByText('工作台语音输入')).toBeTruthy()
    expect(screen.queryByText('切换编辑 / 使用态')).toBeNull()

    fireEvent.change(searchInput, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '修改 工作台语音输入 快捷键' }))
    expect(screen.getByText('请按下快捷键…')).toBeTruthy()

    fireEvent.keyDown(window, { key: 'l', code: 'KeyL', metaKey: true })
    expect(readKeyboardShortcuts('darwin').voiceInput).toBe('Mod+L')

    fireEvent.click(screen.getByRole('button', { name: '清除 工作台语音输入 快捷键' }))
    expect(readKeyboardShortcuts('darwin').voiceInput).toBeNull()
    expect(screen.getByText('未分配')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: '恢复默认' }))
    expect(readKeyboardShortcuts('darwin')).toEqual(getDefaultKeyboardShortcuts('darwin'))
  })

  it('hides openPersonalAgent when xiaoheiEnabled is false', () => {
    rtlRender(
      <SeedI18nProvider>
        <ShortcutsPage platform="darwin" xiaoheiEnabled={false} />
      </SeedI18nProvider>,
    )

    expect(screen.queryByText('随时找小黑')).toBeNull()
    expect(screen.getByText('展开 / 收起工作台助手')).toBeTruthy()
  })

  it.each<['win32' | 'linux', string]>([
    ['win32', 'Win'],
    ['linux', 'Super'],
  ])('adapts defaults and Super/Win labels cleanly on %s', (platform, superLabel) => {
    rtlRender(
      <SeedI18nProvider>
        <ShortcutsPage platform={platform} />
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
