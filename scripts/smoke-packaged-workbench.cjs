const { app, BrowserWindow, protocol, session } = require('electron');
const { mkdtemp, mkdir, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const assert = require('node:assert/strict');

assert.ok(process.argv[2], 'Pass the packaged application resources directory.');
const resources = resolve(process.argv[2]);
protocol.registerSchemesAsPrivileged([
  { scheme: 'seed-workbench', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);
app.on('window-all-closed', () => {});

let root;
let manager;
let window;
const timer = setTimeout(() => {
  console.error('Packaged workbench smoke timed out.');
  app.exit(1);
}, 55_000);

async function cleanup() {
  await manager?.stop();
  manager = null;
  window?.destroy();
  if (root) await rm(root, { recursive: true, force: true });
  clearTimeout(timer);
}

(async () => {
  root = await mkdtemp(join(tmpdir(), 'seed-packaged-smoke-'));
  const userData = join(root, 'electron');
  await mkdir(userData);
  app.setPath('userData', userData);
  Object.defineProperty(app, 'isPackaged', { configurable: true, value: true });
  Object.defineProperty(process, 'resourcesPath', { configurable: true, value: resources });
  await app.whenReady();

  const archive = join(resources, 'app.asar');
  const { WorkbenchRuntimeManager } = require(join(archive, 'dist/electron/main/workbench/workbench-runtime-manager.js'));
  const { registerWorkbenchSandboxProtocol } = require(join(archive, 'dist/electron/main/workbench/workbench-sandbox-host.js'));
  manager = new WorkbenchRuntimeManager(root, () => 'en-US', async (service) => {
    throw new Error(`Unexpected host service: ${service}`);
  }, () => {});
  await manager.call({ type: 'bootstrap' });
  const created = await manager.call({ type: 'app.create', id: 'smoke-app', name: 'Packaged smoke' });
  assert.equal(created.meta.id, 'smoke-app');
  const bundle = await manager.getBundle('smoke-app');
  assert.ok(bundle?.bundleJs?.length > 0);
  console.log('Packaged workbench created and bundled an app.');

  registerWorkbenchSandboxProtocol(session.defaultSession, (id, source) => manager.getBundle(id, source));
  window = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  await window.loadURL('seed-workbench://sandbox/index.html');
  const result = await window.webContents.executeJavaScript(`(async () => {
    const sdk = await import('seed-workbench://sandbox/runtime/workbench-sdk.js');
    const ui = await import('seed-workbench://sandbox/runtime/workbench-ui.js');
    return { sdk: typeof sdk.useWorkbenchContext, ui: typeof ui.Button };
  })()`);
  assert.equal(result.sdk, 'function');
  assert.equal(result.ui, 'function');
  console.log('Packaged browser runtime imports succeeded.');
  await cleanup();
  console.log('Packaged workbench smoke passed.');
  app.exit(0);
})().catch(async (error) => {
  console.error(error);
  await cleanup().catch((cleanupError) => console.error(cleanupError));
  app.exit(1);
});
