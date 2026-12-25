import { describe, expect, it } from 'vitest'
import { spawn } from 'node:child_process'

const launcherModule = new URL('./spawn-electron-dev.mjs', import.meta.url).href

async function runLauncher(source) {
  const launcher = spawn(process.execPath, ['--input-type=module', '-e', `
    import { spawnElectronDev } from ${JSON.stringify(launcherModule)}
    const child = spawnElectronDev(process.execPath, ['-e', ${JSON.stringify(source)}])
    child.once('exit', (code) => { process.exitCode = code ?? 1 })
  `], { stdio: ['ignore', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  let timer
  launcher.stdout.on('data', (chunk) => { stdout += chunk })
  launcher.stderr.on('data', (chunk) => { stderr += chunk })
  try {
    const code = await new Promise((resolve, reject) => {
      launcher.once('error', reject)
      launcher.once('close', resolve)
      timer = setTimeout(() => reject(new Error('Launcher did not close its output pipes')), 3000)
    })
    return { code, stdout, stderr }
  } finally {
    clearTimeout(timer)
    launcher.kill('SIGKILL')
    const orphanPid = stdout.match(/orphan:(\d+)/)?.[1]
    if (orphanPid) {
      try {
        process.kill(Number(orphanPid), 'SIGKILL')
      } catch (error) {
        if (error.code !== 'ESRCH') throw error
      }
    }
  }
}

describe('development Electron output', () => {
  it('forwards both output streams and preserves the main process exit code', async () => {
    const result = await runLauncher(`
      console.log('electron stdout')
      console.error('electron stderr')
      process.exitCode = 7
    `)
    expect(result).toEqual({ code: 7, stdout: 'electron stdout\n', stderr: 'electron stderr\n' })
  })

  it('lets the launcher close while a detached crash handler retains stderr', async () => {
    const result = await runLauncher(`
      const { spawn } = require('node:child_process')
      const orphan = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        detached: true,
        stdio: ['ignore', 'ignore', 'inherit'],
      })
      console.log('orphan:' + orphan.pid)
      orphan.unref()
    `)
    expect(result.code).toBe(0)
    expect(result.stdout).toMatch(/orphan:\d+/)
  })
})
