import { useCallback, useEffect, useState } from 'react';

export type ShortcutPlatform = 'darwin' | 'win32' | 'linux';

export type KeyboardShortcutActionId =
  | 'openPersonalAgent'
  | 'voiceInput'
  | 'toggleEditMode'
  | 'toggleAssistant'
  | 'toggleElementPicker';

export type KeyboardShortcutBindings = Record<KeyboardShortcutActionId, string | null>;

export type KeyboardEventLike = {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  repeat?: boolean;
};

export const KEYBOARD_SHORTCUT_ACTION_IDS: readonly KeyboardShortcutActionId[] = [
  'openPersonalAgent',
  'voiceInput',
  'toggleEditMode',
  'toggleElementPicker',
  'toggleAssistant',
];

export function resolveShortcutPlatform(explicit?: string): ShortcutPlatform {
  const candidate =
    explicit ||
    (typeof window !== 'undefined' ? window.motusWindow?.platform : undefined);
  if (candidate === 'darwin' || candidate === 'win32' || candidate === 'linux') {
    return candidate;
  }
  if (candidate) {
    if (/mac|darwin/i.test(candidate)) return 'darwin';
    if (/win/i.test(candidate)) return 'win32';
    return 'linux';
  }
  if (typeof navigator !== 'undefined') {
    const ua = `${navigator.platform || ''} ${navigator.userAgent || ''}`;
    if (/Mac|iPhone|iPad|iPod/i.test(ua)) return 'darwin';
    if (/Win/i.test(ua)) return 'win32';
  }
  return 'linux';
}

export function getDefaultKeyboardShortcuts(platform?: string): KeyboardShortcutBindings {
  const os = resolveShortcutPlatform(platform);
  if (os === 'darwin') {
    return {
      openPersonalAgent: 'Mod+K',
      voiceInput: 'Alt+Space',
      toggleEditMode: 'Mod+E',
      toggleElementPicker: 'Mod+Shift+C',
      toggleAssistant: 'Mod+J',
    };
  }
  return {
    openPersonalAgent: 'Mod+K',
    voiceInput: 'Mod+Shift+Space',
    toggleEditMode: 'Mod+E',
    toggleElementPicker: 'Mod+Shift+C',
    toggleAssistant: 'Mod+J',
  };
}

export const DEFAULT_KEYBOARD_SHORTCUTS: KeyboardShortcutBindings = getDefaultKeyboardShortcuts('darwin');

const STORAGE_KEY = 'seed.keyboardShortcuts.v1';

const listeners = new Set<() => void>();
let recordingActive = false;

const MODIFIER_KEYS = new Set([
  'Shift',
  'ShiftLeft',
  'ShiftRight',
  'Control',
  'ControlLeft',
  'ControlRight',
  'Alt',
  'AltLeft',
  'AltRight',
  'Meta',
  'MetaLeft',
  'MetaRight',
  'OS',
  'CapsLock',
  'NumLock',
  'ScrollLock',
]);

const PUNCTUATION_CODE_MAP: Record<string, string> = {
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  Enter: 'Enter',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Tab: 'Tab',
  Escape: 'Escape',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
};

function normalizeBaseKeyFromEvent(event: KeyboardEventLike): string | null {
  const code = event.code || '';
  if (MODIFIER_KEYS.has(event.key) || MODIFIER_KEYS.has(code)) return null;

  if (code === 'Space' || event.key === ' ' || event.key === 'Spacebar') return 'Space';
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^Numpad[0-9]$/.test(code)) return code.slice(6);
  if (/^F([1-9]|1[0-2])$/.test(code)) return code;
  if (PUNCTUATION_CODE_MAP[code]) return PUNCTUATION_CODE_MAP[code];

  const key = event.key;
  if (!key || key === 'Unidentified' || key === 'Process' || key === 'Dead') return null;
  if (/^F([1-9]|1[0-2])$/i.test(key)) return key.toUpperCase();
  if (key.length === 1) return key.toUpperCase();
  if (key === ' ') return 'Space';
  return key[0].toUpperCase() + key.slice(1);
}

function isFunctionKey(key: string): boolean {
  return /^F([1-9]|1[0-2])$/.test(key);
}

/**
 * Converts a keyboard event into a canonical shortcut string across macOS, Windows, and Linux.
 * Canonical modifier order: Mod, Ctrl, Alt, Super, Shift, <BaseKey>.
 */
export function normalizeShortcutFromEvent(event: KeyboardEventLike, platform?: string): string | null {
  const baseKey = normalizeBaseKeyFromEvent(event);
  if (!baseKey || baseKey === 'Escape') return null;

  const os = resolveShortcutPlatform(platform);
  const mac = os === 'darwin';
  const modPressed = mac ? Boolean(event.metaKey) : Boolean(event.ctrlKey);
  const ctrlPressed = mac ? Boolean(event.ctrlKey) : false;
  const altPressed = Boolean(event.altKey);
  const superPressed = mac ? false : Boolean(event.metaKey);
  const shiftPressed = Boolean(event.shiftKey);

  // Require a primary non-Shift modifier unless using F1-F12.
  if (!modPressed && !ctrlPressed && !altPressed && !superPressed && !isFunctionKey(baseKey)) {
    return null;
  }

  const parts: string[] = [];
  if (modPressed) parts.push('Mod');
  if (ctrlPressed) parts.push('Ctrl');
  if (altPressed) parts.push('Alt');
  if (superPressed) parts.push('Super');
  if (shiftPressed) parts.push('Shift');
  parts.push(baseKey);
  return parts.join('+');
}

export function normalizeStoredShortcut(raw: unknown, platform?: string): string | null {
  if (raw === null || typeof raw !== 'string') return null;
  const tokens = raw
    .split('+')
    .map((item) => item.trim())
    .filter(Boolean);
  if (!tokens.length) return null;

  const mac = resolveShortcutPlatform(platform) === 'darwin';
  let mod = false;
  let ctrl = false;
  let alt = false;
  let superMod = false;
  let shift = false;
  let base = '';

  for (const token of tokens) {
    const lower = token.toLowerCase();
    if (lower === 'mod' || lower === 'cmdorctrl') {
      mod = true;
    } else if (lower === 'cmd' || lower === 'command' || lower === 'meta') {
      if (mac) mod = true;
      else superMod = true;
    } else if (lower === 'win' || lower === 'super') {
      if (mac) mod = true;
      else superMod = true;
    } else if (lower === 'ctrl' || lower === 'control') {
      if (mac) ctrl = true;
      else mod = true;
    } else if (lower === 'alt' || lower === 'option' || lower === 'opt') {
      alt = true;
    } else if (lower === 'shift') {
      shift = true;
    } else if (lower === 'space' || token === ' ') {
      base = 'Space';
    } else if (/^f([1-9]|1[0-2])$/i.test(token)) {
      base = token.toUpperCase();
    } else if (token.length === 1) {
      base = token.toUpperCase();
    } else {
      base = token[0].toUpperCase() + token.slice(1);
    }
  }

  if (!base) return null;
  if (!mod && !ctrl && !alt && !superMod && !isFunctionKey(base)) return null;

  const normalized: string[] = [];
  if (mod) normalized.push('Mod');
  if (ctrl) normalized.push('Ctrl');
  if (alt) normalized.push('Alt');
  if (superMod) normalized.push('Super');
  if (shift) normalized.push('Shift');
  normalized.push(base);
  return normalized.join('+');
}

export function matchesShortcut(
  event: KeyboardEventLike,
  shortcut: string | null | undefined,
  platform?: string,
): boolean {
  if (!shortcut) return false;
  const expected = normalizeStoredShortcut(shortcut, platform);
  if (!expected) return false;
  const actual = normalizeShortcutFromEvent(event, platform);
  return actual === expected;
}

export function formatShortcutForDisplay(shortcut: string | null | undefined, platform?: string): string[] {
  const normalized = normalizeStoredShortcut(shortcut, platform);
  if (!normalized) return [];
  const os = resolveShortcutPlatform(platform);
  return normalized.split('+').map((part) => {
    if (os === 'darwin') {
      if (part === 'Mod' || part === 'Super') return '⌘';
      if (part === 'Ctrl') return '⌃';
      if (part === 'Alt') return '⌥';
      if (part === 'Shift') return '⇧';
    } else {
      if (part === 'Mod' || part === 'Ctrl') return 'Ctrl';
      if (part === 'Alt') return 'Alt';
      if (part === 'Shift') return 'Shift';
      if (part === 'Super') return os === 'win32' ? 'Win' : 'Super';
    }
    if (part === 'Up') return '↑';
    if (part === 'Down') return '↓';
    if (part === 'Left') return '←';
    if (part === 'Right') return '→';
    return part;
  });
}

export function formatShortcutLabel(shortcut: string | null | undefined, platform?: string): string {
  const tokens = formatShortcutForDisplay(shortcut, platform);
  if (!tokens.length) return '';
  return resolveShortcutPlatform(platform) === 'darwin' ? tokens.join(' ') : tokens.join(' + ');
}

export function formatShortcutTooltip(shortcut: string | null | undefined, platform?: string): string {
  const tokens = formatShortcutForDisplay(shortcut, platform);
  if (!tokens.length) return '';
  if (resolveShortcutPlatform(platform) === 'darwin') {
    return tokens.every((token) => token.length === 1) ? tokens.join('') : tokens.join(' ');
  }
  return tokens.join('+');
}

export function findShortcutConflict(
  bindings: KeyboardShortcutBindings,
  actionId: KeyboardShortcutActionId,
  candidate: string | null,
  platform?: string,
  actionIds: readonly KeyboardShortcutActionId[] = KEYBOARD_SHORTCUT_ACTION_IDS,
): KeyboardShortcutActionId | null {
  const normalizedCandidate = normalizeStoredShortcut(candidate, platform);
  if (!normalizedCandidate) return null;
  for (const id of actionIds) {
    if (id === actionId) continue;
    if (normalizeStoredShortcut(bindings[id], platform) === normalizedCandidate) {
      return id;
    }
  }
  return null;
}

function readStoredOverrides(platform?: string): Partial<KeyboardShortcutBindings> {
  if (typeof window === 'undefined') return {};
  try {
    const storage = window.localStorage;
    if (!storage || typeof storage.getItem !== 'function') return {};
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<Record<KeyboardShortcutActionId, unknown>> | null;
    if (!parsed || typeof parsed !== 'object') return {};
    const overrides: Partial<KeyboardShortcutBindings> = {};
    for (const id of KEYBOARD_SHORTCUT_ACTION_IDS) {
      if (!Object.hasOwn(parsed, id)) continue;
      if (parsed[id] === null) {
        overrides[id] = null;
      } else {
        const normalized = normalizeStoredShortcut(parsed[id], platform);
        if (normalized) overrides[id] = normalized;
      }
    }
    return overrides;
  } catch {
    return {};
  }
}

export function readKeyboardShortcuts(platform?: string): KeyboardShortcutBindings {
  const defaults = getDefaultKeyboardShortcuts(platform);
  const overrides = readStoredOverrides(platform);
  return {
    ...defaults,
    ...overrides,
  };
}

function writeKeyboardShortcutOverrides(bindings: KeyboardShortcutBindings, platform?: string) {
  if (typeof window === 'undefined') return;
  const defaults = getDefaultKeyboardShortcuts(platform);
  const overrides: Partial<KeyboardShortcutBindings> = {};
  for (const id of KEYBOARD_SHORTCUT_ACTION_IDS) {
    if (bindings[id] !== defaults[id]) {
      overrides[id] = bindings[id];
    }
  }
  try {
    const storage = window.localStorage;
    if (storage && typeof storage.setItem === 'function') {
      if (Object.keys(overrides).length === 0 && typeof storage.removeItem === 'function') {
        storage.removeItem(STORAGE_KEY);
      } else {
        storage.setItem(STORAGE_KEY, JSON.stringify(overrides));
      }
    }
  } catch {
    // Ignore storage quota or sandbox restrictions.
  }
  for (const listener of listeners) {
    listener();
  }
}

export function updateKeyboardShortcut(
  actionId: KeyboardShortcutActionId,
  shortcut: string | null,
  platform?: string,
): KeyboardShortcutBindings {
  const current = readKeyboardShortcuts(platform);
  const nextValue = shortcut === null ? null : normalizeStoredShortcut(shortcut, platform);
  const next: KeyboardShortcutBindings = {
    ...current,
    [actionId]: nextValue,
  };
  writeKeyboardShortcutOverrides(next, platform);
  return next;
}

export function resetKeyboardShortcuts(platform?: string): KeyboardShortcutBindings {
  const next = getDefaultKeyboardShortcuts(platform);
  writeKeyboardShortcutOverrides(next, platform);
  return next;
}

export function hasCustomKeyboardShortcuts(
  bindings: KeyboardShortcutBindings,
  platform?: string,
  actionIds: readonly KeyboardShortcutActionId[] = KEYBOARD_SHORTCUT_ACTION_IDS,
): boolean {
  const defaults = getDefaultKeyboardShortcuts(platform);
  return actionIds.some((id) => bindings[id] !== defaults[id]);
}

export function setShortcutRecordingActive(active: boolean) {
  recordingActive = active;
}

export function isShortcutRecordingActive(): boolean {
  return recordingActive;
}

export function useKeyboardShortcuts(platform?: string) {
  const resolvedPlatform = resolveShortcutPlatform(platform);
  const [bindings, setBindings] = useState<KeyboardShortcutBindings>(() =>
    readKeyboardShortcuts(resolvedPlatform),
  );

  useEffect(() => {
    setBindings(readKeyboardShortcuts(resolvedPlatform));
  }, [resolvedPlatform]);

  useEffect(() => {
    const sync = () => setBindings(readKeyboardShortcuts(resolvedPlatform));
    listeners.add(sync);
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY || event.key === null) sync();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      listeners.delete(sync);
      window.removeEventListener('storage', onStorage);
    };
  }, [resolvedPlatform]);

  const setShortcut = useCallback(
    (actionId: KeyboardShortcutActionId, shortcut: string | null) => {
      updateKeyboardShortcut(actionId, shortcut, resolvedPlatform);
    },
    [resolvedPlatform],
  );

  const resetAll = useCallback(() => {
    resetKeyboardShortcuts(resolvedPlatform);
  }, [resolvedPlatform]);

  return {
    platform: resolvedPlatform,
    bindings,
    setShortcut,
    resetAll,
    hasCustom: hasCustomKeyboardShortcuts(bindings, resolvedPlatform),
  };
}
