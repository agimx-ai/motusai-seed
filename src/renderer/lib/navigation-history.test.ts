import { describe, expect, it } from 'vitest';
import { initialHistory, navigationHistory, type AppPage } from './navigation-history';

function openPages(pages: AppPage[]) {
  return pages.reduce(
    (history, page) => navigationHistory(history, { type: 'open', page }),
    initialHistory,
  );
}

describe('navigationHistory exit-settings', () => {
  it.each<AppPage>([
    { view: 'home' },
    { view: 'workmate' },
    { view: 'workbench' },
    { view: 'plugins', pluginId: 'com.example.demo' },
    {
      view: 'plugin-view',
      pluginRoute: { key: 'com.example.demo:main', pluginId: 'com.example.demo', view: 'main', title: 'Demo' },
    },
  ])('returns to originating page %j after switching across multiple settings tabs', (origin) => {
    const history = openPages([
      origin,
      { view: 'settings' },
      { view: 'agent-settings' },
      { view: 'usage' },
    ]);

    const next = navigationHistory(history, { type: 'exit-settings' });
    expect(next.pages[next.index]).toMatchObject(origin);
  });

  it('skips an unavailable plugin-view and falls back to the previous available non-settings page', () => {
    const history = openPages([
      { view: 'workmate' },
      {
        view: 'plugin-view',
        pluginRoute: { key: 'com.example.removed:main', pluginId: 'com.example.removed', view: 'main', title: 'Removed' },
      },
      { view: 'settings' },
    ]);

    const next = navigationHistory(history, {
      type: 'exit-settings',
      available: (page) => page.view !== 'plugin-view',
    });
    expect(next.pages[next.index]?.view).toBe('workmate');
  });

  it('falls back to home when history starts inside settings', () => {
    const history = { pages: [{ view: 'settings' as const }, { view: 'usage' as const }], index: 1 };
    const next = navigationHistory(history, { type: 'exit-settings' });
    expect(next.pages[next.index]?.view).toBe('home');
  });
});
