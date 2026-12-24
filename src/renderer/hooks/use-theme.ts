import { useEffect, useMemo, useRef, useState } from 'react'
import type { SeedInstalledPlugin, SeedThemeBindings, SeedThemePreference } from '../../shared/contracts'

export type ThemePreference = SeedThemePreference
export type ResolvedTheme = Exclude<ThemePreference, 'system'>

export type ActiveThemeInfo = {
  pluginId: string
  themeId: string
  styleUrl: string
}

export type UseThemeOptions = {
  bindings?: SeedThemeBindings
  plugins?: SeedInstalledPlugin[]
  onLoadError?: (message: string) => void
}

const THEME_COLORS: Record<ResolvedTheme, string> = {
  light: '#ffffff',
  dark: '#171717',
}

const ACTIVE_LINK_ATTR = 'data-seed-active-theme'
const PENDING_LINK_ATTR = 'data-seed-active-theme-pending'

function resolveTheme(preference: ThemePreference): ResolvedTheme {
  if (preference === 'system') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
  }
  return preference
}

function syncMetaThemeColor(theme: ResolvedTheme) {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')
  if (!meta) return
  const computed = typeof window.getComputedStyle === 'function' ? window.getComputedStyle(document.documentElement) : null
  const customBg =
    computed?.getPropertyValue('--seed-shell-bg').trim() || computed?.getPropertyValue('--background').trim()
  meta.setAttribute('content', customBg || THEME_COLORS[theme])
}

function applyResolvedTheme(theme: ResolvedTheme) {
  const root = document.documentElement
  root.dataset.theme = theme
  root.classList.toggle('dark', theme === 'dark')
  root.style.colorScheme = theme
  syncMetaThemeColor(theme)
}

function clearThemeDatasetAndLinks() {
  for (const node of document.head.querySelectorAll(`link[${ACTIVE_LINK_ATTR}], link[${PENDING_LINK_ATTR}]`)) {
    node.remove()
  }
  delete document.documentElement.dataset.themePack
  delete document.documentElement.dataset.themeVariant
}

export function initializeTheme() {
  applyResolvedTheme(resolveTheme('system'))
}

export function useTheme(preference: ThemePreference, options?: UseThemeOptions) {
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => resolveTheme(preference))
  const [themeRevision, setThemeRevision] = useState(0)
  const onLoadErrorRef = useRef(options?.onLoadError)
  onLoadErrorRef.current = options?.onLoadError

  useEffect(() => {
    const applyTheme = () => {
      const nextTheme = resolveTheme(preference)
      applyResolvedTheme(nextTheme)
      setResolvedTheme(nextTheme)
    }

    applyTheme()
    if (preference !== 'system') return undefined
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', applyTheme)
    return () => media.removeEventListener('change', applyTheme)
  }, [preference])

  const selection = options?.bindings?.[resolvedTheme]
  const matchedTheme = (() => {
    if (!selection) return null
    const plugin = options?.plugins?.find(
      (item) => item.id === selection.pluginId && item.status === 'ready' && item.enabled && item.kind === 'theme',
    )
    const variant = plugin?.themes?.find(
      (item) =>
        item.id === selection.themeId &&
        (item.scope ?? 'app') === 'app' &&
        item.modes.includes(resolvedTheme) &&
        item.styleUrl,
    )
    if (!plugin || !variant?.styleUrl) return null
    return {
      pluginId: plugin.id,
      themeId: variant.id,
      styleUrl: variant.styleUrl,
    }
  })()
  const activePluginId = matchedTheme?.pluginId ?? null
  const activeThemeId = matchedTheme?.themeId ?? null
  const activeStyleUrl = matchedTheme?.styleUrl ?? null

  const activeTheme = useMemo<ActiveThemeInfo | null>(() => {
    if (!activePluginId || !activeThemeId || !activeStyleUrl) return null
    return {
      pluginId: activePluginId,
      themeId: activeThemeId,
      styleUrl: activeStyleUrl,
    }
  }, [activePluginId, activeThemeId, activeStyleUrl])

  useEffect(() => {
    const styleUrl = activeTheme?.styleUrl ?? null
    const root = document.documentElement
    const activeSelector = `link[${ACTIVE_LINK_ATTR}]`
    const pendingSelector = `link[${PENDING_LINK_ATTR}]`

    if (!styleUrl || !activeTheme) {
      const hadCustom =
        document.head.querySelectorAll(`${activeSelector}, ${pendingSelector}`).length > 0 ||
        Boolean(root.dataset.themePack || root.dataset.themeVariant)
      clearThemeDatasetAndLinks()
      syncMetaThemeColor(resolvedTheme)
      if (hadCustom) setThemeRevision((revision) => revision + 1)
      return undefined
    }

    const existingActive = document.head.querySelector<HTMLLinkElement>(activeSelector)
    if (existingActive && existingActive.getAttribute('href') === styleUrl) {
      root.dataset.themePack = activeTheme.pluginId
      root.dataset.themeVariant = activeTheme.themeId
      syncMetaThemeColor(resolvedTheme)
      setThemeRevision((revision) => revision + 1)
      return undefined
    }

    for (const stalePending of document.head.querySelectorAll(pendingSelector)) {
      stalePending.remove()
    }

    let cancelled = false
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.setAttribute(PENDING_LINK_ATTR, `${activeTheme.pluginId}:${activeTheme.themeId}`)
    link.href = styleUrl

    const handleLoad = () => {
      if (cancelled) {
        link.remove()
        return
      }
      for (const oldActive of document.head.querySelectorAll(activeSelector)) {
        if (oldActive !== link) oldActive.remove()
      }
      link.removeAttribute(PENDING_LINK_ATTR)
      link.setAttribute(ACTIVE_LINK_ATTR, `${activeTheme.pluginId}:${activeTheme.themeId}`)
      root.dataset.themePack = activeTheme.pluginId
      root.dataset.themeVariant = activeTheme.themeId
      syncMetaThemeColor(resolvedTheme)
      setThemeRevision((revision) => revision + 1)
    }

    const handleError = () => {
      link.remove()
      if (cancelled) return
      clearThemeDatasetAndLinks()
      syncMetaThemeColor(resolvedTheme)
      setThemeRevision((revision) => revision + 1)
      onLoadErrorRef.current?.(`${activeTheme.pluginId}:${activeTheme.themeId}`)
    }

    link.addEventListener('load', handleLoad)
    link.addEventListener('error', handleError)
    document.head.appendChild(link)

    return () => {
      cancelled = true
      link.removeEventListener('load', handleLoad)
      link.removeEventListener('error', handleError)
      if (link.hasAttribute(PENDING_LINK_ATTR)) {
        link.remove()
      }
    }
  }, [activeTheme, resolvedTheme])

  return { resolvedTheme, themeRevision, activeTheme }
}
