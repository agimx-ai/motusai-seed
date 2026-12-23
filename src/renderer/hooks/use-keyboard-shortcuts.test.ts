// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  findShortcutConflict,
  formatShortcutForDisplay,
  formatShortcutLabel,
  formatShortcutTooltip,
  getDefaultKeyboardShortcuts,
  matchesShortcut,
  normalizeShortcutFromEvent,
  readKeyboardShortcuts,
  resetKeyboardShortcuts,
  updateKeyboardShortcut,
} from './use-keyboard-shortcuts';

function createMemoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear() {
      data.clear();
    },
    getItem(key) {
      return data.has(key) ? data.get(key)! : null;
    },
    key(index) {
      return Array.from(data.keys())[index] ?? null;
    },
    removeItem(key) {
      data.delete(key);
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
}

describe('keyboard shortcuts store & helpers (macOS / Windows / Linux)', () => {
  beforeEach(() => {
    vi.stubGlobal('localStorage', createMemoryStorage());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('provides OS-appropriate defaults that avoid system window menus', () => {
    expect(getDefaultKeyboardShortcuts('darwin').openPersonalAgent).toBe('Mod+K');
    expect(getDefaultKeyboardShortcuts('win32').openPersonalAgent).toBe('Mod+K');
    expect(getDefaultKeyboardShortcuts('linux').openPersonalAgent).toBe('Mod+K');
    expect(getDefaultKeyboardShortcuts('darwin').voiceInput).toBe('Alt+Space');
    expect(getDefaultKeyboardShortcuts('win32').voiceInput).toBe('Mod+Shift+Space');
    expect(getDefaultKeyboardShortcuts('linux').voiceInput).toBe('Mod+Shift+Space');
  });

  it('normalizes modifiers distinctly across macOS, Windows, and Linux', () => {
    // macOS: Meta -> Mod, Ctrl -> Ctrl, Alt -> Alt
    expect(normalizeShortcutFromEvent({ key: '\u00A0', code: 'Space', altKey: true }, 'darwin')).toBe('Alt+Space');
    expect(normalizeShortcutFromEvent({ key: 'c', code: 'KeyC', metaKey: true, shiftKey: true }, 'darwin')).toBe('Mod+Shift+C');
    expect(normalizeShortcutFromEvent({ key: 'e', code: 'KeyE', ctrlKey: true }, 'darwin')).toBe('Ctrl+E');

    // Windows & Linux: Ctrl -> Mod, Meta -> Super
    expect(normalizeShortcutFromEvent({ key: ' ', code: 'Space', ctrlKey: true, shiftKey: true }, 'win32')).toBe('Mod+Shift+Space');
    expect(normalizeShortcutFromEvent({ key: 'e', code: 'KeyE', ctrlKey: true }, 'win32')).toBe('Mod+E');
    expect(normalizeShortcutFromEvent({ key: 'v', code: 'KeyV', metaKey: true, altKey: true }, 'win32')).toBe('Alt+Super+V');
    expect(normalizeShortcutFromEvent({ key: 'v', code: 'KeyV', metaKey: true }, 'linux')).toBe('Super+V');
  });

  it('rejects bare modifier keys and plain letters without modifiers', () => {
    expect(normalizeShortcutFromEvent({ key: 'Meta', code: 'MetaLeft', metaKey: true }, 'darwin')).toBeNull();
    expect(normalizeShortcutFromEvent({ key: 'a', code: 'KeyA' }, 'win32')).toBeNull();
    expect(normalizeShortcutFromEvent({ key: 'A', code: 'KeyA', shiftKey: true }, 'linux')).toBeNull();
    expect(normalizeShortcutFromEvent({ key: 'F8', code: 'F8' }, 'win32')).toBe('F8');
  });

  it('matches events and formats platform-specific keycap labels', () => {
    expect(matchesShortcut({ key: ' ', code: 'Space', altKey: true }, 'Alt+Space', 'darwin')).toBe(true);
    expect(matchesShortcut({ key: ' ', code: 'Space', ctrlKey: true, shiftKey: true }, 'Mod+Shift+Space', 'win32')).toBe(true);
    expect(matchesShortcut({ key: ' ', code: 'Space', ctrlKey: true, shiftKey: true }, 'Mod+Shift+Space', 'linux')).toBe(true);

    expect(formatShortcutForDisplay('Alt+Space', 'darwin')).toEqual(['⌥', 'Space']);
    expect(formatShortcutLabel('Alt+Space', 'darwin')).toBe('⌥ Space');
    expect(formatShortcutTooltip('Alt+Space', 'darwin')).toBe('⌥ Space');
    expect(formatShortcutTooltip('Mod+E', 'darwin')).toBe('⌘E');
    expect(formatShortcutTooltip('Mod+Shift+C', 'darwin')).toBe('⌘⇧C');

    expect(formatShortcutForDisplay('Mod+Shift+Space', 'win32')).toEqual(['Ctrl', 'Shift', 'Space']);
    expect(formatShortcutLabel('Mod+Shift+Space', 'win32')).toBe('Ctrl + Shift + Space');
    expect(formatShortcutTooltip('Mod+Shift+Space', 'win32')).toBe('Ctrl+Shift+Space');
    expect(formatShortcutTooltip('Mod+E', 'linux')).toBe('Ctrl+E');

    expect(formatShortcutForDisplay('Super+V', 'win32')).toEqual(['Win', 'V']);
    expect(formatShortcutForDisplay('Super+V', 'linux')).toEqual(['Super', 'V']);
  });

  it('persists overrides, detects conflicts, supports clearing to null, and resets platform defaults', () => {
    expect(readKeyboardShortcuts('win32')).toEqual(getDefaultKeyboardShortcuts('win32'));

    expect(findShortcutConflict(getDefaultKeyboardShortcuts('win32'), 'voiceInput', 'Ctrl+E', 'win32')).toBe('toggleEditMode');
    expect(findShortcutConflict(getDefaultKeyboardShortcuts('darwin'), 'voiceInput', 'Mod+K', 'darwin')).toBe('openPersonalAgent');
    expect(findShortcutConflict(getDefaultKeyboardShortcuts('darwin'), 'voiceInput', 'Mod+L', 'darwin')).toBeNull();

    updateKeyboardShortcut('voiceInput', 'Mod+L', 'linux');
    expect(readKeyboardShortcuts('linux').voiceInput).toBe('Mod+L');

    updateKeyboardShortcut('voiceInput', null, 'linux');
    expect(readKeyboardShortcuts('linux').voiceInput).toBeNull();

    resetKeyboardShortcuts('linux');
    expect(readKeyboardShortcuts('linux')).toEqual(getDefaultKeyboardShortcuts('linux'));
  });
});
