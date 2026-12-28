import { statSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { seedDeepLinkScheme } from '@motus-ai/seed-sdk'
import { z } from 'zod'
import { LEGACY_AGENT_HARNESS_PLUGIN_ID } from '../../shared/agent-runtime'
import type { SeedAppNavigationTarget } from '../../shared/contracts'

type SeedDeepLinkParser = (url: URL) => SeedAppNavigationTarget | null

const tipIdSchema = z.uuid()
const meetingIdSchema = z.string().regex(/^[a-zA-Z0-9._-]{1,128}$/)
const meetingProviderSchema = z.enum(['edge', 'cloud'])
const routes = new Map<string, SeedDeepLinkParser>([
  ['/agent-settings', (url) => (url.searchParams.size === 0 ? { destination: 'agent-settings' } : null)],
  ['/plugins', (url) => {
    const pluginId = url.searchParams.get('pluginId')?.trim()
    const query = url.searchParams.get('query')?.trim()
    if ((pluginId && pluginId.length > 200) || (query && query.length > 200)) return null
    if (
      pluginId === LEGACY_AGENT_HARNESS_PLUGIN_ID ||
      (!pluginId && query === LEGACY_AGENT_HARNESS_PLUGIN_ID)
    ) {
      return { destination: 'agent-settings' }
    }
    return {
      destination: 'plugins',
      ...(pluginId ? { pluginId } : {}),
      ...(query ? { query } : {}),
    }
  }],
  ['/experience-tips', (url) => {
    if (url.searchParams.size !== 1) return null
    const tipId = tipIdSchema.safeParse(url.searchParams.get('tipId'))
    return tipId.success ? { destination: 'experience-tips', tipId: tipId.data } : null
  }],
  ['/meeting', (url) => {
    if (url.searchParams.size === 0) return { destination: 'meeting' }
    for (const key of url.searchParams.keys()) {
      if (key !== 'meetingId' && key !== 'provider') return null
    }
    const rawMeetingId = url.searchParams.get('meetingId')?.trim()
    const rawProvider = url.searchParams.get('provider')?.trim()
    if (!rawMeetingId) return null
    const meetingId = meetingIdSchema.safeParse(rawMeetingId)
    if (!meetingId.success) return null
    if (rawProvider !== undefined && rawProvider !== '') {
      const provider = meetingProviderSchema.safeParse(rawProvider)
      if (!provider.success) return null
      return { destination: 'meeting', meetingId: meetingId.data, provider: provider.data }
    }
    return { destination: 'meeting', meetingId: meetingId.data }
  }],
])

export function parseSeedDeepLink(value: string): SeedAppNavigationTarget | null {
  try {
    const url = new URL(value)
    if (
      url.protocol !== `${seedDeepLinkScheme}:`
      || url.hostname !== 'open'
      || url.username
      || url.password
      || url.port
      || url.hash
    ) return null
    const route = routes.get(url.pathname)
    if (!route) return null
    return route(url)
  } catch {
    return null
  }
}

export function seedDeepLinkFromArguments(argumentsValue: string[]) {
  return argumentsValue.map(parseSeedDeepLink).find((request) => request !== null) ?? null
}

function defaultIsFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile()
  } catch {
    return false
  }
}

export function parseSeedAppFilePath(
  value: string,
  options?: { isFile?: (filePath: string) => boolean },
): string | null {
  const trimmed = value.trim()
  if (!trimmed || trimmed.startsWith('-')) return null

  let candidate = trimmed
  if (/^file:\/\//i.test(trimmed)) {
    try {
      candidate = fileURLToPath(trimmed)
    } catch {
      return null
    }
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    return null
  }

  if (!/\.seedapp$/i.test(candidate)) return null

  const resolvedPath = resolve(candidate)
  const checkFile = options?.isFile ?? defaultIsFile
  return checkFile(resolvedPath) ? resolvedPath : null
}

export function seedAppNavigationFromArguments(
  argumentsValue: string[],
  options?: { isFile?: (filePath: string) => boolean },
): SeedAppNavigationTarget | null {
  for (const arg of argumentsValue.slice(1)) {
    const importArchivePath = parseSeedAppFilePath(arg, options)
    if (importArchivePath) {
      return { destination: 'workbench', importArchivePath }
    }
  }
  return null
}
