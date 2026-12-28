import { describe, expect, it, vi } from 'vitest';
import { createPluginResources } from '@motus-ai/seed-sdk';
import { PluginSidebarRegistry } from './plugin-sidebar';

describe('plugin sidebar ownership and routing', () => {
  it('resolves only SVGs declared by the owner and preserves the icon after a rejected update', () => {
    const registry = new PluginSidebarRegistry();
    const resources = createPluginResources('seed-plugin://example/main.js', ['light.svg', 'dark.svg', 'other.png']);
    const owner = registry.attach('com.example.one', resources.url);
    const iconAsset = { light: 'light.svg', dark: 'dark.svg' };
    const handle = owner.api.register({ id: 'room', title: 'Room', icon: 'messages-square', iconAsset });
    iconAsset.light = 'undeclared.svg';
    expect(() => handle.update({ iconAsset })).toThrow('not declared');
    expect(() => handle.update({ iconAsset: { light: 'other.png' } })).toThrow('declared SVG');
    expect(() => handle.update({ iconAsset: { light: 'https://example.org/icon.svg' } })).toThrow('not declared');
    handle.update({ title: 'Renamed room' });
    expect(registry.snapshot()[0]).toMatchObject({
      title: 'Renamed room',
      iconSources: { light: 'seed-plugin://example/light.svg', dark: 'seed-plugin://example/dark.svg' },
    });
    handle.update({ iconAsset: undefined });
    expect(registry.snapshot()[0].iconSources).toBeUndefined();
    expect(registry.snapshot()[0].icon).toBe('messages-square');
  });

  it('supports quick actions and removes them with their owning frontend', () => {
    const registry = new PluginSidebarRegistry();
    const owner = registry.attach('com.example.one');
    const parent = { host: 'quick-actions' };
    const onSelect = vi.fn();
    expect(owner.api.supportsHost?.(parent.host)).toBe(true);
    const handle = owner.api.register({ id: 'new', title: 'New', parent, onSelect });
    expect(() => owner.api.register({ id: 'page', title: 'Page', parent, view: 'page' })).toThrow('menu actions');
    expect(() => owner.api.register({ id: 'child', title: 'Child', parent: { item: 'new' } })).toThrow('cannot contain');
    handle.update({ title: 'Create' });
    expect(registry.snapshot()[0].title).toBe('Create');
    expect(registry.open('com.example.one:new')).toBe(true);
    owner.dispose();
    expect(registry.open('com.example.one:new')).toBe(false);
    expect(onSelect).toHaveBeenCalledOnce();
  });

  it('runs sidebar actions without changing the route and cleans them up with their owner', async () => {
    const registry = new PluginSidebarRegistry();
    const owner = registry.attach('com.example.one');
    const action = vi.fn();
    const navigate = vi.fn();
    registry.onOpen(navigate);
    const handle = owner.api.register({ id: 'new', title: 'New', onSelect: action });
    expect(await owner.api.open('new')).toBe(true);
    expect(action).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
    expect(() => owner.api.register({ id: 'bad', title: 'Bad', view: 'page', onSelect: action })).toThrow('Invalid');
    handle.dispose();
    expect(await owner.api.open('new')).toBe(false);
    owner.dispose();
  });
  it('registers unrelated plugins at different host positions without sharing local IDs', async () => {
    const registry = new PluginSidebarRegistry();
    const a = registry.attach('com.example.documents');
    const b = registry.attach('com.example.monitor');
    a.api.register({ id: 'main', title: 'Documents', parent: { host: 'overview' } });
    a.api.register({ id: 'inbox', title: 'Inbox', parent: { item: 'main' }, view: 'inbox', params: { folder: '123' } });
    b.api.register({ id: 'main', title: 'Monitor', view: 'dashboard' });
    const navigate = vi.fn();
    registry.onOpen(navigate);
    expect(registry.snapshot()).toHaveLength(3);
    expect(await a.api.open('inbox')).toBe(true);
    expect(navigate).toHaveBeenCalledWith(
      expect.objectContaining({ pluginId: 'com.example.documents', view: 'inbox', params: { folder: '123' } }),
    );
    expect(await b.api.open('inbox')).toBe(false);
    expect(await a.api.open('main')).toBe(false);
    a.dispose();
    expect(registry.snapshot().map((entry) => entry.pluginId)).toEqual(['com.example.monitor']);
  });

  it('fences stale generations and removes descendants without letting old handles resurrect them', () => {
    const registry = new PluginSidebarRegistry();
    const removed = vi.fn();
    registry.onRemove(removed);
    const old = registry.attach('com.example.one');
    const stale = old.api.register({ id: 'root', title: 'Old' });
    const current = registry.attach('com.example.one');
    const parent = current.api.register({ id: 'root', title: 'Current' });
    const child = current.api.register({ id: 'child', title: 'Child', parent: { item: 'root' }, view: 'detail' });
    old.dispose();
    stale.dispose();
    expect(removed).not.toHaveBeenCalled();
    expect(registry.snapshot()).toHaveLength(2);
    expect(() => stale.update({ title: 'Stale' })).toThrow('no longer active');
    parent.dispose();
    expect(registry.snapshot()).toEqual([]);
    expect(removed.mock.calls).toEqual([['com.example.one:child'], ['com.example.one:root']]);
    expect(() => child.update({ title: 'Resurrect' })).toThrow('removed');
    current.api.register({ id: 'root', title: 'Replacement' });
    current.api.register({ id: 'child', title: 'New child', parent: { item: 'root' } });
    child.dispose();
    expect(registry.snapshot()).toHaveLength(2);
    current.dispose();
    expect(removed).toHaveBeenCalledTimes(2);
  });

  it('rejects cycles and foreign or missing parents atomically', () => {
    const registry = new PluginSidebarRegistry();
    const a = registry.attach('com.example.a');
    const b = registry.attach('com.example.b');
    const root = a.api.register({ id: 'root', title: 'Root' });
    a.api.register({ id: 'child', title: 'Child', parent: { item: 'root' } });
    expect(() => root.update({ parent: { item: 'child' } })).toThrow('cycle');
    expect(() => b.api.register({ id: 'child', title: 'Foreign', parent: { item: 'root' } })).toThrow('not registered');
    expect(() => a.api.register({ id: 'outside', title: 'Outside', parent: { host: 'unknown' } })).toThrow('position');
    expect(registry.snapshot()).toHaveLength(2);
    expect(registry.snapshot().find((entry) => entry.id === 'root')?.parent).toBeUndefined();
  });

  it('snapshots caller input and emits updated badges without mutating prior snapshots', () => {
    const registry = new PluginSidebarRegistry();
    const owner = registry.attach('com.example.one');
    const params = { room: 'first' };
    const handle = owner.api.register({ id: 'room', title: 'Room', view: 'detail', params });
    const first = registry.snapshot();
    params.room = 'changed outside registry';
    const changed = vi.fn();
    registry.subscribe(changed);
    handle.update({ badge: 4 });
    expect(changed).toHaveBeenCalledOnce();
    expect(first[0].badge).toBeUndefined();
    expect(registry.snapshot()[0]).toMatchObject({ badge: 4, params: { room: 'first' } });
    expect(() => handle.update({ badge: -1 })).toThrow('Invalid');
    expect(registry.snapshot()[0].badge).toBe(4);
  });
  it('rejects reparenting that would push an existing subtree beyond the nesting limit', () => {
    const registry = new PluginSidebarRegistry();
    const owner = registry.attach('com.example.deep');
    owner.api.register({ id: 'a', title: 'A' });
    owner.api.register({ id: 'b', title: 'B', parent: { item: 'a' } });
    owner.api.register({ id: 'c', title: 'C', parent: { item: 'b' } });
    const root = owner.api.register({ id: 'root', title: 'Root' });
    owner.api.register({ id: 'child', title: 'Child', parent: { item: 'root' } });
    expect(() => root.update({ parent: { item: 'c' } })).toThrow('deeply nested');
    expect(registry.snapshot().find((entry) => entry.id === 'root')?.parent).toBeUndefined();
    expect(() => owner.api.register({ id: 'invalid', title: 'Invalid', parent: {} as any })).toThrow('parent');
  });

  it('supports notifications host slot with description, badge, and view or onSelect', async () => {
    const registry = new PluginSidebarRegistry();
    const owner = registry.attach('com.example.notify');
    const navigate = vi.fn();
    registry.onOpen(navigate);
    expect(owner.api.supportsHost?.('notifications')).toBe(true);
    expect(() =>
      owner.api.register({ id: 'bad-group', title: 'Group', parent: { host: 'notifications' } }),
    ).toThrow('view or onSelect');

    const handle = owner.api.register({
      id: 'inbox',
      title: 'Shared Items',
      description: '2 unread shares',
      icon: 'users',
      badge: 2,
      parent: { host: 'notifications' },
      view: 'notifications',
    });
    expect(registry.snapshot()[0]).toMatchObject({
      id: 'inbox',
      description: '2 unread shares',
      badge: 2,
      parent: { host: 'notifications' },
    });
    expect(() =>
      owner.api.register({ id: 'nested', title: 'Nested', parent: { item: 'inbox' }, view: 'sub' }),
    ).toThrow('cannot contain child');

    handle.update({ badge: 0, description: 'All caught up' });
    expect(registry.snapshot()[0]).toMatchObject({ badge: 0, description: 'All caught up' });
    expect(await owner.api.open('inbox')).toBe(true);
    expect(navigate).toHaveBeenCalledWith(expect.objectContaining({ pluginId: 'com.example.notify', view: 'notifications' }));
    owner.dispose();
  });

  it('validates and dispatches openWorkbench requests only when a listener is registered', async () => {
    const registry = new PluginSidebarRegistry();
    const owner = registry.attach('com.example.notify');
    expect(await owner.openWorkbench('wb-123')).toBe(false);
    await expect(owner.openWorkbench('bad id with spaces')).rejects.toThrow('Invalid workbench identifier.');

    const listener = vi.fn(async () => true);
    const off = registry.onOpenWorkbench(listener);
    expect(await owner.openWorkbench('  wb_share-01  ')).toBe(true);
    expect(listener).toHaveBeenCalledExactlyOnceWith('wb_share-01');
    off();
    owner.dispose();
    await expect(owner.openWorkbench('wb-123')).rejects.toThrow('no longer active');
  });

  it('validates and dispatches openMeeting requests only when a listener is registered', async () => {
    const registry = new PluginSidebarRegistry();
    const owner = registry.attach('com.example.notify');
    expect(await owner.openMeeting('mtg-123')).toBe(false);
    await expect(owner.openMeeting('bad id with spaces')).rejects.toThrow('Invalid meeting identifier.');

    const listener = vi.fn(async () => true);
    const off = registry.onOpenMeeting(listener);
    expect(await owner.openMeeting('  mtg_share-01  ')).toBe(true);
    expect(listener).toHaveBeenCalledExactlyOnceWith('mtg_share-01');
    off();
    owner.dispose();
    await expect(owner.openMeeting('mtg-123')).rejects.toThrow('no longer active');
  });
});
