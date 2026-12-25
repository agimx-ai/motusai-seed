import i18next from 'i18next'
import { renderToStaticMarkup } from 'react-dom/server'
import { I18nextProvider } from 'react-i18next'
import { describe, expect, it } from 'vitest'
import { seedI18nResources, type SeedLocale } from '../i18n/resources'
import { isSettingsView, type SettingsView } from '../lib/display'
import { SettingsNavigation } from './SettingsNavigation'

function renderNavigation(
  view: SettingsView,
  locale: SeedLocale,
  user?: { name?: string | null; avatar?: string | null },
  options?: { delegateEnabled?: boolean },
) {
  const instance = i18next.createInstance()
  void instance.init({ resources: seedI18nResources, defaultNS: 'app', lng: locale, initAsync: false })
  return renderToStaticMarkup(
    <I18nextProvider i18n={instance}>
      <SettingsNavigation
        view={view}
        user={user}
        delegateEnabled={options?.delegateEnabled}
        onNavigate={() => {}}
      />
    </I18nextProvider>,
  )
}

describe('Settings navigation categories', () => {
  it('matches the measured 30px rows with 1px gaps and preserves other sizing', () => {
    const html = renderNavigation('settings', 'zh-CN', { name: 'Smart David', avatar: null })
    expect(html.match(/h-\[30px\]/g)).toHaveLength(8)
    expect(html.match(/width="16" height="16"/g)).toHaveLength(9)
    expect(html).not.toContain('width="17"')
    expect(html.match(/px-3 text-left text-\[14px\]/g)).toHaveLength(10)
    expect(html.match(/grid gap-px/g)).toHaveLength(3)
    expect(html.match(/gap-2 /g)).toHaveLength(10)
    expect(html).not.toContain('gap-2.5')
    expect(html).toContain('mb-2 mt-5 px-1')
  })

  it('separates muted medium-weight group headings from normal foreground choices', () => {
    const html = renderNavigation('settings', 'zh-CN', { name: 'Smart David', avatar: null })
    expect(html.match(/text-\[14px\] font-medium text-muted-foreground/g)).toHaveLength(3)
    const groups = html.match(/<nav[^>]*>(.*?)<\/nav>/g)!.join('')
    expect(groups.match(/text-\[14px\] font-normal/g)).toHaveLength(9)
    expect(groups).not.toContain('text-muted-foreground')
    expect(groups.match(/bg-transparent text-foreground/g)).toHaveLength(8)
  })

  it.each(['zh-CN', 'en-US'] as const)(
    'organizes profile, app (general + notifications + shortcuts + activity), and AI & Extensions (agent + plugins) groups in %s',
    (locale) => {
      const html = renderNavigation('shortcuts', locale, { name: 'Smart David', avatar: null })
      const labels = seedI18nResources[locale].app.nav
      const escapeAttr = (value: string) => value.replace(/&/g, '&amp;')
      const profile = html.match(new RegExp(`<nav[^>]*aria-label="${escapeAttr(labels.profile)}"[^>]*>(.*?)</nav>`))?.[1]
      const app = html.match(new RegExp(`<nav[^>]*aria-label="${escapeAttr(labels.app)}"[^>]*>(.*?)</nav>`))?.[1]
      const aiAndExtensions = html.match(
        new RegExp(`<nav[^>]*aria-label="${escapeAttr(labels.aiAndExtensions)}"[^>]*>(.*?)</nav>`),
      )?.[1]

      expect(profile).toContain('Smart David')
      expect(profile).toContain('>S<')
      expect(profile).not.toContain(labels.general)
      expect(profile).not.toContain(labels.notifications)
      expect(profile).not.toContain(labels.shortcuts)

      expect(app).toContain(labels.general)
      expect(app).toContain(labels.notifications)
      expect(app).toContain(labels.shortcuts)
      expect(app).toContain(labels.activity)
      expect(app).toContain('bg-[var(--sidebar-item-active)] text-foreground')
      expect(app).not.toContain(labels.plugins)
      expect(app).not.toContain(labels.agent)
      expect(app).not.toContain(labels.browser)
      expect(app).not.toContain(labels.externalAgents)

      expect(aiAndExtensions).toContain(labels.agent)
      expect(aiAndExtensions).toContain(labels.browser)
      expect(aiAndExtensions).toContain(labels.plugins)
      expect(aiAndExtensions).toContain(labels.externalAgents)
      expect(aiAndExtensions).not.toContain(labels.notifications)
      expect(aiAndExtensions).not.toContain(labels.activity)
      expect(aiAndExtensions).not.toContain('bg-[var(--sidebar-item-active)] text-foreground')
      expect(html).toContain(labels.backToApp)
    },
  )

  it('falls back to the localized profile label when user info is omitted', () => {
    const html = renderNavigation('usage', 'zh-CN')
    const labels = seedI18nResources['zh-CN'].app.nav
    const profile = html.match(new RegExp(`<nav[^>]*aria-label="${labels.profile}"[^>]*>(.*?)</nav>`))?.[1]
    expect(profile).toContain(labels.profile)
    expect(profile).toContain('bg-[var(--sidebar-item-active)] text-foreground')
  })

  it.each(['settings', 'notifications', 'shortcuts', 'usage', 'activity', 'agent-settings', 'browser-settings', 'plugin-settings', 'external-agent-settings'] as const)(
    'keeps %s inside settings and selects one item',
    (view) => {
      expect(isSettingsView(view)).toBe(true)
      const html = renderNavigation(view, 'zh-CN', { name: 'Smart David' })
      expect(html.match(/bg-\[var\(--sidebar-item-active\)\] text-foreground/g)).toHaveLength(1)
    },
  )

  it.each(['workbench', 'plugins', 'experience-tips'] as const)('keeps the main %s view outside settings', (view) => {
    expect(isSettingsView(view)).toBe(false)
  })

  it('hides browser settings when delegate feature flag is disabled', () => {
    const html = renderNavigation('settings', 'zh-CN', { name: 'Smart David' }, { delegateEnabled: false })
    const labels = seedI18nResources['zh-CN'].app.nav
    expect(html).not.toContain(labels.browser)
    expect(html).toContain(labels.agent)
    expect(html).toContain(labels.plugins)
    expect(html).toContain(labels.externalAgents)
  })
})
