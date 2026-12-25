import { spawn } from 'node:child_process'

export function spawnElectronDev(binary, args, options) {
  // Crashpad can outlive Electron and retain stderr. Give it a separate pipe so
  // it cannot keep concurrently's output open after this launcher has exited.
  const child = spawn(binary, args, { ...options, stdio: ['inherit', 'pipe', 'pipe'] })
  child.stdout.pipe(process.stdout, { end: false })
  child.stderr.pipe(process.stderr, { end: false })
  child.once('exit', () => {
    child.stdout.destroy()
    child.stderr.destroy()
  })
  return child
}
