import { describe, expect, it } from 'vitest';
import type { WorkbenchThemeBinding } from '@motus-ai/seed-sdk/workbench/contracts';
import {
  areWorkbenchThemesEqual,
  normalizePersistedWorkbenchTheme,
  preserveMetaTheme,
  resolvePublishedWorkbenchTheme,
  syncThemeInMetaJson,
} from './workbench-theme-sync.mjs';

const PLUGIN_THEME_A: WorkbenchThemeBinding = {
  kind: 'plugin',
  pluginId: 'com.motusai.theme.studio',
  themeId: 'tokyo-night',
};

const PLUGIN_THEME_B: WorkbenchThemeBinding = {
  kind: 'plugin',
  pluginId: 'com.motusai.theme.studio',
  themeId: 'warm-paper',
};

describe('workbench-theme-sync', () => {
  it('normalizes follow-app and nullish bindings to undefined and compares equality accurately', () => {
    expect(normalizePersistedWorkbenchTheme(undefined)).toBeUndefined();
    expect(normalizePersistedWorkbenchTheme(null)).toBeUndefined();
    expect(normalizePersistedWorkbenchTheme({ kind: 'follow-app' })).toBeUndefined();
    expect(normalizePersistedWorkbenchTheme(PLUGIN_THEME_A)).toEqual(PLUGIN_THEME_A);

    expect(areWorkbenchThemesEqual(undefined, { kind: 'follow-app' })).toBe(true);
    expect(areWorkbenchThemesEqual(PLUGIN_THEME_A, { ...PLUGIN_THEME_A })).toBe(true);
    expect(areWorkbenchThemesEqual(PLUGIN_THEME_A, PLUGIN_THEME_B)).toBe(false);
    expect(areWorkbenchThemesEqual(PLUGIN_THEME_A, { kind: 'follow-app' })).toBe(false);
  });

  it('resolves published themes across preserve-local, prefer-meta, and replace-from-meta modes', () => {
    expect(
      resolvePublishedWorkbenchTheme({
        mode: 'preserve-local',
        existingTheme: PLUGIN_THEME_A,
        metaTheme: PLUGIN_THEME_B,
      }),
    ).toEqual(PLUGIN_THEME_A);
    expect(
      resolvePublishedWorkbenchTheme({
        mode: 'preserve-local',
        existingTheme: undefined,
        metaTheme: PLUGIN_THEME_B,
      }),
    ).toEqual(PLUGIN_THEME_B);

    expect(
      resolvePublishedWorkbenchTheme({
        mode: 'prefer-meta',
        existingTheme: PLUGIN_THEME_A,
        metaTheme: PLUGIN_THEME_B,
      }),
    ).toEqual(PLUGIN_THEME_B);
    expect(
      resolvePublishedWorkbenchTheme({
        mode: 'prefer-meta',
        existingTheme: PLUGIN_THEME_A,
        metaTheme: { kind: 'follow-app' },
      }),
    ).toEqual(PLUGIN_THEME_A);

    expect(
      resolvePublishedWorkbenchTheme({
        mode: 'replace-from-meta',
        existingTheme: PLUGIN_THEME_A,
        metaTheme: undefined,
      }),
    ).toBeUndefined();
    expect(
      resolvePublishedWorkbenchTheme({
        mode: 'replace-from-meta',
        existingTheme: PLUGIN_THEME_A,
        metaTheme: PLUGIN_THEME_B,
      }),
    ).toEqual(PLUGIN_THEME_B);
  });

  it('syncs and clears theme in meta.json idempotently while ignoring invalid JSON', () => {
    const baseMeta = JSON.stringify({ id: 'demo-app', name: 'Demo' }, null, 2);

    const added = syncThemeInMetaJson(baseMeta, PLUGIN_THEME_A);
    expect(added.changed).toBe(true);
    expect(JSON.parse(added.content)).toMatchObject({ id: 'demo-app', name: 'Demo', theme: PLUGIN_THEME_A });

    const idempotent = syncThemeInMetaJson(added.content, PLUGIN_THEME_A);
    expect(idempotent.changed).toBe(false);
    expect(idempotent.content).toBe(added.content);

    const cleared = syncThemeInMetaJson(added.content, { kind: 'follow-app' });
    expect(cleared.changed).toBe(true);
    expect('theme' in (JSON.parse(cleared.content) as Record<string, unknown>)).toBe(false);

    const alreadyClean = syncThemeInMetaJson(cleared.content, null);
    expect(alreadyClean.changed).toBe(false);

    expect(syncThemeInMetaJson('{ not json', PLUGIN_THEME_A)).toEqual({
      content: '{ not json',
      changed: false,
    });
  });

  it('preserves existing meta.json theme when staging writes omit theme, while allowing explicit updates', () => {
    const existingMeta = JSON.stringify({ id: 'demo-app', name: 'Demo', theme: PLUGIN_THEME_A }, null, 2);
    const incomingWithoutTheme = JSON.stringify({ id: 'demo-app', name: 'Demo Updated' }, null, 2);
    const preserved = JSON.parse(preserveMetaTheme(incomingWithoutTheme, existingMeta)) as Record<string, unknown>;
    expect(preserved.theme).toEqual(PLUGIN_THEME_A);
    expect(preserved.name).toBe('Demo Updated');

    const incomingExplicitClear = JSON.stringify(
      { id: 'demo-app', name: 'Demo', theme: { kind: 'follow-app' } },
      null,
      2,
    );
    expect(JSON.parse(preserveMetaTheme(incomingExplicitClear, existingMeta)).theme).toEqual({
      kind: 'follow-app',
    });

    expect(preserveMetaTheme('{ invalid', existingMeta)).toBe('{ invalid');
  });
});
