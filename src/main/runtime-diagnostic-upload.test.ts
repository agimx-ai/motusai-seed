import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '/user-data', getVersion: () => '0.2.15' }, BrowserWindow: class {}, powerSaveBlocker: {}, shell: {}, ipcMain: {}, session: {} }))
vi.mock('./app/updater', () => ({ SeedUpdater: class {} }))
import { SeedRuntime } from './runtime'

describe('Runtime diagnostic upload', () => {
  it('includes agent-runtime sessions and latest recording by default, and still honors explicit exclusion', async () => {
    const upload = vi.fn(async () => ({ uploadId: 'upload-1', status: 'completed' as const }))
    const runtime = Object.assign(Object.create(SeedRuntime.prototype), {
      cloudAccessToken: vi.fn(async (rejected?: string) => (rejected ? 'fresh-token' : 'test-access-token')),
      user: { id: 'user-1' },
      seedCloudUrl: 'https://cloud.example.com',
      store: { auditForDiagnostics: vi.fn(async () => ({ entries: [], count: 0 })), auditSystem: vi.fn() },
      installedPlugins: [],
      featureFlags: { snapshot: vi.fn(() => ({})) },
      logUploader: { upload },
      publishSnapshot: vi.fn(),
      emit: vi.fn(),
    })

    expect(await runtime.uploadLogs({ days: 1 })).toEqual({ uploadId: 'upload-1', status: 'completed' })
    expect(upload).toHaveBeenLastCalledWith(
      expect.objectContaining({
        agentRuntimeSessionsDirectory: join('/user-data', 'agent-runtime', 'sessions'),
        pluginDataDirectory: join('/user-data', 'plugin-data'),
        includeLatestRecording: true,
        latestRecordingDirectory: join('/user-data', 'recordings', 'latest'),
        plugins: [],
        getAccessToken: expect.any(Function),
      }),
      expect.any(Object),
    )

    const tokenRefresher = (upload.mock.calls[0]?.[0] as unknown as { getAccessToken: (r?: string) => Promise<string> }).getAccessToken
    expect(await tokenRefresher('expired-token')).toBe('fresh-token')

    expect(await runtime.uploadLogs({ days: 3, includeLatestRecording: false })).toEqual({
      uploadId: 'upload-1',
      status: 'completed',
    })
    expect(upload).toHaveBeenLastCalledWith(
      expect.objectContaining({
        includeLatestRecording: false,
        latestRecordingDirectory: undefined,
      }),
      expect.any(Object),
    )
  })
})
