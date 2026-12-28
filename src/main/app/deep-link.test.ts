import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { describe, expect, it } from 'vitest'
import { createSeedDeepLink } from '@motus-ai/seed-sdk'
import {
  parseSeedAppFilePath,
  parseSeedDeepLink,
  seedAppNavigationFromArguments,
  seedDeepLinkFromArguments,
} from './deep-link'

describe('Seed deep links', () => {
  it('round-trips a registered navigation target through the public SDK', () => {
    const deepLink = createSeedDeepLink({ destination: 'plugins', query: 'com.motusai.seed.web-search' })
    expect(deepLink).toBe('motusai-seed://open/plugins?query=com.motusai.seed.web-search')
    expect(parseSeedDeepLink(deepLink)).toEqual({
      destination: 'plugins',
      query: 'com.motusai.seed.web-search',
    })
  })

  it('opens a registered destination without destination-specific parameters', () => {
    expect(parseSeedDeepLink('motusai-seed://open/plugins')).toEqual({ destination: 'plugins' })
  })

  it('opens a plugin detail target', () => {
    const deepLink = createSeedDeepLink({ destination: 'plugins', pluginId: 'com.motusai.seed.web-search' })
    expect(deepLink).toBe('motusai-seed://open/plugins?pluginId=com.motusai.seed.web-search')
    expect(parseSeedDeepLink(deepLink)).toEqual({
      destination: 'plugins',
      pluginId: 'com.motusai.seed.web-search',
    })
  })

  it('opens built-in agent settings directly and redirects legacy agent-harness plugin links', () => {
    expect(parseSeedDeepLink('motusai-seed://open/agent-settings')).toEqual({ destination: 'agent-settings' })
    expect(parseSeedDeepLink('motusai-seed://open/agent-settings?extra=1')).toBeNull()
    expect(
      parseSeedDeepLink(createSeedDeepLink({ destination: 'plugins', pluginId: 'com.motusai.seed.agent-harness' })),
    ).toEqual({ destination: 'agent-settings' })
    expect(
      parseSeedDeepLink(createSeedDeepLink({ destination: 'plugins', query: 'com.motusai.seed.agent-harness' })),
    ).toEqual({ destination: 'agent-settings' })
  })

  it('rejects unsupported or unsafe routes', () => {
    expect(parseSeedDeepLink('motusai-seed://install/plugins?query=anything')).toBeNull()
    expect(parseSeedDeepLink('motusai-seed://open/settings')).toBeNull()
    expect(parseSeedDeepLink('https://open/plugins?query=anything')).toBeNull()
    expect(parseSeedDeepLink('motusai-seed://user@open/plugins')).toBeNull()
  })

  it('finds a deep link in application arguments', () => {
    expect(seedDeepLinkFromArguments(['MotusAI Seed', '--flag', 'motusai-seed://open/plugins?query=agent-harness']))
      .toEqual({ destination: 'plugins', query: 'agent-harness' })
  })

  it('opens a published tip by its stable ID', () => {
    const tipId = '87b6db0c-2bfa-4154-a720-82541de45770'
    const link = `motusai-seed://open/experience-tips?tipId=${tipId}`
    expect(seedDeepLinkFromArguments(['MotusAI Seed', link])).toEqual({ destination: 'experience-tips', tipId })
    expect(parseSeedDeepLink(link + '&tipId=' + tipId)).toBeNull()
    expect(parseSeedDeepLink('motusai-seed://open/experience-tips?tipId=invalid')).toBeNull()
  })

  it('opens built-in meeting workspace in ready state or targets a shared/local meeting', () => {
    expect(parseSeedDeepLink('motusai-seed://open/meeting')).toEqual({ destination: 'meeting' })
    expect(parseSeedDeepLink('motusai-seed://open/meeting?autoStart=1')).toBeNull()
    expect(parseSeedDeepLink('motusai-seed://open/meeting?provider=edge&meetingId=mtg-123')).toEqual({
      destination: 'meeting',
      provider: 'edge',
      meetingId: 'mtg-123',
    })
    expect(parseSeedDeepLink('motusai-seed://open/meeting?provider=cloud&meetingId=abc_01')).toEqual({
      destination: 'meeting',
      provider: 'cloud',
      meetingId: 'abc_01',
    })
    expect(parseSeedDeepLink('motusai-seed://open/meeting?provider=unknown&meetingId=mtg-1')).toBeNull()
    expect(parseSeedDeepLink('motusai-seed://open/meeting?provider=edge')).toBeNull()
  })
})

describe('.seedapp file opening', () => {
  it('accepts regular .seedapp and .SEEDAPP files including file:// URLs', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'seedapp-open-'))
    try {
      const appFile = join(tempDir, 'sales-board.seedapp')
      const upperFile = join(tempDir, 'finance.SEEDAPP')
      writeFileSync(appFile, 'zip-bytes')
      writeFileSync(upperFile, 'zip-bytes')

      expect(parseSeedAppFilePath(appFile)).toBe(resolve(appFile))
      expect(parseSeedAppFilePath(upperFile)).toBe(resolve(upperFile))
      expect(parseSeedAppFilePath(pathToFileURL(appFile).href)).toBe(resolve(appFile))
      expect(
        seedAppNavigationFromArguments(['/Applications/MotusAI Seed.app/Contents/MacOS/MotusAI Seed', '--flag', appFile]),
      ).toEqual({
        destination: 'workbench',
        importArchivePath: resolve(appFile),
      })
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('rejects directories, missing files, CLI flags, URLs, non-.seedapp files, and argv[0]', () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'seedapp-reject-'))
    try {
      const dirWithExt = join(tempDir, 'folder.seedapp')
      const txtFile = join(tempDir, 'notes.txt')
      const missingFile = join(tempDir, 'missing.seedapp')
      const realFile = join(tempDir, 'app.seedapp')
      mkdirSync(dirWithExt)
      writeFileSync(txtFile, 'hello')
      writeFileSync(realFile, 'zip')

      expect(parseSeedAppFilePath(dirWithExt)).toBeNull()
      expect(parseSeedAppFilePath(missingFile)).toBeNull()
      expect(parseSeedAppFilePath(txtFile)).toBeNull()
      expect(parseSeedAppFilePath('--file=foo.seedapp')).toBeNull()
      expect(parseSeedAppFilePath('https://example.com/demo.seedapp')).toBeNull()
      expect(parseSeedAppFilePath('   ')).toBeNull()

      // argv[0] executable path should never be treated as an opened document
      expect(seedAppNavigationFromArguments([realFile])).toBeNull()
      expect(seedAppNavigationFromArguments(['MotusAI Seed', '--allow-file', realFile])).toEqual({
        destination: 'workbench',
        importArchivePath: resolve(realFile),
      })
    } finally {
      rmSync(tempDir, { recursive: true, force: true })
    }
  })
})
