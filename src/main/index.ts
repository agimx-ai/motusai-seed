import { pluginHostContentSecurityPolicy, shouldApplyProductHostCsp } from './plugins/plugin-host-policy'
import { registerPluginViewProtocol } from './plugins/plugin-view-host'
import { registerWorkbenchSandboxProtocol } from './workbench/workbench-sandbox-host'
import { join, resolve } from 'node:path'
import { release } from 'node:os'
import { seedDeepLinkScheme } from '@motus-ai/seed-sdk'
import { app, BrowserWindow, Menu, Tray, crashReporter, ipcMain, nativeImage, nativeTheme, powerMonitor, protocol, screen, session, shell, systemPreferences } from 'electron'
import { buildConfig } from '../shared/build-config.generated'
import { ipcChannels, type SeedAppNavigationTarget, type SeedLanguagePreference } from '../shared/contracts'
import { registerIpc } from './ipc'
import { nativeMenuMessages } from './i18n/native-menu'
import { resolveSeedLocale } from './i18n/locale'
import { textContextMenu } from './app/text-context-menu'
import { buildMacApplicationMenuTemplate } from './app/application-menu'
import { ConfirmQuitController, isCommandQKeyDown, isEscapeKeyDown } from './app/confirm-quit'
import { QuitConfirmHudWindow } from './app/quit-confirm-hud'
import { buildTrayMenuTemplate, resolveTrayIconAsset, type TrayIconAssetFileName } from './app/tray-menu'
import { SeedRuntime } from './runtime'
import { parseSeedAppFilePath, parseSeedDeepLink, seedAppNavigationFromArguments, seedDeepLinkFromArguments } from './app/deep-link'
import { ObservationStore, errorDetails } from './observation-store'
import { attachMainWindowStatePersistence, loadMainWindowState, MIN_HEIGHT, MIN_WIDTH } from './app/window-state'

if (process.platform !== 'darwin') process.title = buildConfig.appName
app.setName(buildConfig.appName)
// Keep opaque about:srcdoc workbench iframes in-process to avoid macOS resize/zoom OOPIF freezes
// while preserving opaque 'null' origin isolation, strict CSP, and senderFrame IPC boundary.
const existingDisabledFeatures = app.commandLine.getSwitchValue('disable-features')
const mergedDisabledFeatures = Array.from(
  new Set([
    ...existingDisabledFeatures
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    'IsolateSandboxedIframes',
  ]),
).join(',')
app.commandLine.appendSwitch('disable-features', mergedDisabledFeatures)
if (process.platform === 'darwin') {
  // The app supplies its own fullscreen item; prevent AppKit from inserting another.
  systemPreferences.setUserDefault('NSFullScreenMenuItemEverywhere', 'boolean', false)
}
if (process.platform === 'win32') app.setAppUserModelId(buildConfig.appId)
crashReporter.start({ uploadToServer: false, productName: buildConfig.appName })
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'seed-plugin',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
  {
    scheme: 'seed-workbench',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
])
const acquiredLock = app.requestSingleInstanceLock()
let mainWindow: BrowserWindow | null = null
let flushMainWindowState: (() => void) | null = null
let tray: Tray | null = null
let quitting = false
let runtime: SeedRuntime | null = null
let diagnostics: ObservationStore | null = null
let languagePreference: SeedLanguagePreference = 'system'
let warnBeforeQuitting = true
let confirmQuit: ConfirmQuitController | null = null
let quitConfirmHud: QuitConfirmHudWindow | null = null
let shutdownComplete = false
let shutdownPromise: Promise<void> | null = null
let pendingNavigation = seedDeepLinkFromArguments(process.argv) ?? seedAppNavigationFromArguments(process.argv)
let pendingOAuthCallback = process.argv.find((value) => value.startsWith(`${buildConfig.appId}:/oauth/callback`)) || ''

function showMainWindow() {
  if (quitting) return
  if ((!mainWindow || mainWindow.isDestroyed()) && app.isReady()) {
    mainWindow = createWindow()
    if (mainWindow) runtime?.attachMeetingMainWindow(mainWindow)
  }
  if (!mainWindow) return
  if (mainWindow.isMinimized()) mainWindow.restore()
  mainWindow.show()
  mainWindow.focus()
}

function handleNavigationRequest(request: SeedAppNavigationTarget) {
  showMainWindow()
  if (runtime) void runtime.requestNavigation(request)
  else pendingNavigation = request
}

function handleSeedAppFile(filePath: string) {
  const resolved = parseSeedAppFilePath(filePath)
  if (resolved) handleNavigationRequest({ destination: 'workbench', importArchivePath: resolved })
}

function handleDeepLink(value: string) {
  if (value.startsWith(`${buildConfig.appId}:/plugin/oauth/callback`)) {
    showMainWindow()
    runtime?.handlePluginOAuthCallback(value)
    return
  }
  if (value.startsWith(`${buildConfig.appId}:/oauth/callback`)) {
    showMainWindow()
    if (!runtime?.handleOAuthCallback(value)) pendingOAuthCallback = value
    return
  }
  const request = parseSeedDeepLink(value)
  if (request) handleNavigationRequest(request)
}

function appAsset(fileName: 'app-icon.png' | TrayIconAssetFileName) {
  const relativePath = join('app', fileName)
  const resourcesDirectory = app.isPackaged
    ? process.resourcesPath
    : join(app.getAppPath(), 'resources')
  return join(resourcesDirectory, relativePath)
}

function trayImage() {
  const { fileName, isTemplate } = resolveTrayIconAsset(process.platform, nativeTheme.shouldUseDarkColors)
  const assetPath = appAsset(fileName)
  const image = nativeImage.createFromPath(assetPath)
  if (!image.isEmpty()) {
    if (isTemplate) {
      // Do NOT resize Template image on macOS, or Electron drops the @2x representation.
      image.setTemplateImage(true)
    }
    return image
  }
  const fallbackPath = appAsset('app-icon.png')
  const fallback = nativeImage.createFromPath(fallbackPath).resize({ height: 18 })
  if (fallback.isEmpty()) throw new Error(`Tray icon could not be loaded: ${assetPath}`)
  return fallback
}

function refreshTrayIcon() {
  if (!tray || tray.isDestroyed() || process.platform === 'darwin') return
  tray.setImage(trayImage())
}

function createWindow() {
  const userDataDir = app.getPath('userData')
  const initialWindowState = loadMainWindowState(
    userDataDir,
    screen.getAllDisplays().map((display) => display.workArea),
    screen.getPrimaryDisplay().workArea,
  )
  const windowsBackgroundColor = () => nativeTheme.shouldUseDarkColors ? '#171717' : '#f4f6f1'
  const windowsBuild = process.platform === 'win32' ? Number(release().split('.')[2]) : 0
  const supportsWindowsAcrylic = windowsBuild >= 22_621
  const platformVisualEffect = process.platform === 'darwin' ? {
    backgroundColor: '#00000000',
    vibrancy: 'sidebar' as const,
    visualEffectState: 'active' as const,
  } : supportsWindowsAcrylic ? {
    backgroundColor: '#00000000',
    backgroundMaterial: 'acrylic' as const,
  } : {
    backgroundColor: windowsBackgroundColor(),
  }
  const window = new BrowserWindow({
    width: initialWindowState.width,
    height: initialWindowState.height,
    ...(initialWindowState.x !== undefined && initialWindowState.y !== undefined
      ? { x: initialWindowState.x, y: initialWindowState.y }
      : {}),
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    title: buildConfig.appName,
    icon: appAsset('app-icon.png'),
    ...platformVisualEffect,
    show: false,
    frame: process.platform !== 'win32',
    autoHideMenuBar: process.platform === 'win32',
    titleBarStyle: process.platform === 'darwin' ? 'hiddenInset' : 'default',
    ...(process.platform === 'darwin' ? { trafficLightPosition: { x: 12, y: 16 } } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: true,
      spellcheck: false,
    },
  })
  window.webContents.on('context-menu', (_event, params) => {
    const items = textContextMenu(params, nativeMenuMessages(languagePreference))
    if (items.length) Menu.buildFromTemplate(items).popup({ window })
  })
  if (process.platform === 'darwin') {
    window.webContents.on('before-input-event', (event, input) => {
      if (quitting) {
        if (isCommandQKeyDown(input)) event.preventDefault()
        return
      }
      if (!warnBeforeQuitting) return
      if (isCommandQKeyDown(input)) {
        event.preventDefault()
        ensureConfirmQuit()?.handleCommandQ({ isAutoRepeat: input.isAutoRepeat })
        return
      }
      if (confirmQuit && confirmQuit.getState().phase === 'armed' && isEscapeKeyDown(input)) {
        event.preventDefault()
        confirmQuit.cancel()
      }
    })
    window.on('blur', () => confirmQuit?.cancel())
    window.on('hide', () => confirmQuit?.cancel())
  } else {
    window.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.control && input.shift && !input.alt && !input.meta && input.key.toLowerCase() === 'i') {
        event.preventDefault()
        if (!input.isAutoRepeat) window.webContents.toggleDevTools()
      }
    })
  }
  window.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(parsed.toString())
      }
    } catch {
      // ignore invalid external URL
    }
    return { action: 'deny' }
  })
  window.webContents.on('render-process-gone', (_event, details) => {
    diagnostics?.record({ level: 'fatal', source: 'renderer', event: 'process.gone', message: details.reason, details: { exit_code: details.exitCode } })
  })
  window.webContents.on('will-navigate', (event, url) => {
    const allowed = url.startsWith('file://') || Boolean(process.env.VITE_DEV_SERVER_URL && url.startsWith(process.env.VITE_DEV_SERVER_URL))
    if (!allowed) event.preventDefault()
  })
  window.on('close', (event) => {
    if (quitting) return
    event.preventDefault()
    window.hide()
  })
  const stateTracker = attachMainWindowStatePersistence(window, userDataDir, initialWindowState)
  flushMainWindowState = stateTracker.flush
  window.once('closed', () => {
    if (mainWindow === window) mainWindow = null
    if (flushMainWindowState === stateTracker.flush) flushMainWindowState = null
  })
  const sendMaximizedState = () => {
    if (!window.webContents.isDestroyed()) window.webContents.send(ipcChannels.windowMaximizedChanged, window.isMaximized())
  }
  window.once('ready-to-show', () => {
    if (initialWindowState.isMaximized && !window.isMaximized()) {
      window.maximize()
    }
    window.show()
    sendMaximizedState()
  })
  window.on('maximize', sendMaximizedState)
  window.on('unmaximize', sendMaximizedState)
  window.on('focus', () => runtime?.handleMainWindowFocused())
  if (process.platform === 'win32' && !supportsWindowsAcrylic) {
    const updateBackgroundColor = () => window.setBackgroundColor(windowsBackgroundColor())
    nativeTheme.on('updated', updateBackgroundColor)
    window.once('closed', () => nativeTheme.off('updated', updateBackgroundColor))
  }
  if (process.env.VITE_DEV_SERVER_URL) void window.loadURL(process.env.VITE_DEV_SERVER_URL)
  else void window.loadFile(join(__dirname, '../../renderer/index.html'))
  return window
}

function updateTrayMenu() {
  const messages = nativeMenuMessages(languagePreference)
  const displayName = process.platform === 'darwin' ? nativeMenuMessages('system').appName : buildConfig.appName
  const apps = runtime?.workbenchTrayAppsSnapshot() ?? { pinned: [], recent: [] }
  const audio = runtime?.audioSnapshot()
  tray?.setContextMenu(
    Menu.buildFromTemplate(
      buildTrayMenuTemplate({
        platform: process.platform,
        messages,
        displayName,
        pinned: apps.pinned,
        recent: apps.recent,
        audioState: audio?.state,
        onNewWorkbench: () => runtime?.openWorkbenchFromTray({ create: true }),
        onSelectApp: (appId) => runtime?.openWorkbenchFromTray({ appId }),
        onStopRecording: () => void runtime?.cancelAudio(),
        onUploadDiagnosticPackage: () => handleNavigationRequest({ destination: 'diagnostics', action: 'upload' }),
        onExportDiagnosticPackage: () => handleNavigationRequest({ destination: 'diagnostics', action: 'export' }),
        onQuit: () => {
          quitting = true
          app.quit()
        },
      }),
    ),
  )
}

function createTray() {
  tray = new Tray(trayImage())
  tray.setToolTip(buildConfig.appName)
  updateTrayMenu()
  if (process.platform !== 'darwin') {
    nativeTheme.on('updated', refreshTrayIcon)
    tray.on('click', () => {
      if (!mainWindow || mainWindow.isDestroyed()) return
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.show()
      mainWindow.focus()
    })
  }
}

function quitNow() {
  quitting = true
  app.quit()
}

function ensureConfirmQuit(): ConfirmQuitController | null {
  if (process.platform !== 'darwin' || quitting) return null
  quitConfirmHud ??= new QuitConfirmHudWindow(() => mainWindow)
  confirmQuit ??= new ConfirmQuitController({
    enabled: warnBeforeQuitting,
    onStateChange: (state) => {
      const appearance = runtime?.getAppearance() ?? {
        locale: resolveSeedLocale(languagePreference),
        theme: nativeTheme.shouldUseDarkColors ? 'dark' : 'light',
      }
      const messages = nativeMenuMessages(languagePreference)
      quitConfirmHud?.update({
        visible: state.visible,
        confirmWindowMs: state.confirmWindowMs,
        elapsedMs: state.armedAt ? Math.max(0, Date.now() - state.armedAt) : 0,
        sequence: state.sequence,
        theme: appearance.theme,
        locale: appearance.locale,
        displayName: messages.appName,
        recordingActive: runtime?.isRecordingActive() ?? false,
      })
    },
    onConfirmQuit: () => quitNow(),
  })
  return confirmQuit
}

function setWarnBeforeQuittingPreference(enabled: boolean) {
  warnBeforeQuitting = enabled
  confirmQuit?.setEnabled(enabled)
  createApplicationMenu()
}

function createApplicationMenu() {
  const isMac = process.platform === 'darwin'
  const displayName = isMac ? nativeMenuMessages('system').appName : buildConfig.appName
  app.setAboutPanelOptions({ applicationName: displayName, applicationVersion: app.getVersion() })
  if (!isMac) {
    Menu.setApplicationMenu(null)
    return
  }
  const messages = nativeMenuMessages(languagePreference)
  Menu.setApplicationMenu(
    Menu.buildFromTemplate(
      buildMacApplicationMenuTemplate({
        messages,
        displayName,
        menuSymbol: (name) =>
          typeof nativeImage.createMenuSymbol === 'function' ? nativeImage.createMenuSymbol(name) : undefined,
        warnBeforeQuitting,
        onToggleWarnBeforeQuitting: (enabled) => {
          if (quitting) return
          setWarnBeforeQuittingPreference(enabled)
          void runtime?.setWarnBeforeQuitting(enabled).catch((error) => {
            console.error('Failed to persist warnBeforeQuitting preference', error)
          })
        },
        onQuit: ({ triggeredByAccelerator }) => {
          if (quitting) return
          if (!triggeredByAccelerator || !warnBeforeQuitting) {
            quitNow()
            return
          }
          ensureConfirmQuit()?.handleCommandQ({ isAutoRepeat: false })
        },
        onOpenShortcuts: () => handleNavigationRequest({ destination: 'shortcuts' }),
        onOpenActivity: () => handleNavigationRequest({ destination: 'activity' }),
        onUploadDiagnosticPackage: () => handleNavigationRequest({ destination: 'diagnostics', action: 'upload' }),
        onExportDiagnosticPackage: () => handleNavigationRequest({ destination: 'diagnostics', action: 'export' }),
      }),
    ),
  )
}

function setLanguagePreference(preference: SeedLanguagePreference) {
  languagePreference = preference
  createApplicationMenu()
  if (tray) updateTrayMenu()
}

function bootPrimaryInstance() {
  if (process.defaultApp && process.argv[1]) app.setAsDefaultProtocolClient(seedDeepLinkScheme, process.execPath, [resolve(process.argv[1])])
  else app.setAsDefaultProtocolClient(seedDeepLinkScheme)
  if (process.defaultApp && process.argv[1]) app.setAsDefaultProtocolClient(buildConfig.appId, process.execPath, [resolve(process.argv[1])])
  else app.setAsDefaultProtocolClient(buildConfig.appId)

  const store = (diagnostics = new ObservationStore(app.getPath('userData'), buildConfig.appName))
  ipcMain.on('seed:diagnostic:renderer', (event, input: unknown) => {
    if (event.sender !== mainWindow?.webContents || !input || typeof input !== 'object') return
    const record = input as Record<string, unknown>
    if (!['renderer.error', 'renderer.unhandled_rejection', 'renderer.react_error'].includes(String(record.event))) return
    store.record({ level: record.event === 'renderer.react_error' ? 'fatal' : 'error', source: 'renderer', event: String(record.event),
      message: String(record.message || ''),
      ...(typeof record.error_name === 'string' ? { error_name: record.error_name } : {}),
      ...(typeof record.error_stack === 'string' ? { error_stack: record.error_stack } : {}),
    })
  })
  ipcMain.on('seed:telemetry:view', (event, view: unknown) => {
    if (event.sender !== mainWindow?.webContents || typeof view !== 'string') return
    runtime?.reportActiveView(view)
  })
  ipcMain.on('seed:telemetry:breadcrumb', (event, input: unknown) => {
    if (event.sender !== mainWindow?.webContents || !input || typeof input !== 'object') return
    const payload = input as Record<string, unknown>
    if (typeof payload.category === 'string' && typeof payload.action === 'string') {
      runtime?.reportBreadcrumb(payload.category, payload.action)
    }
  })
  app.on('child-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return
    store.record({
      level: 'fatal',
      source: 'main',
      event: 'process.child_gone',
      message: `${details.type}: ${details.reason}`,
      details: {
        process_type: details.type,
        reason: details.reason,
        exit_code: details.exitCode,
        ...(details.serviceName ? { service_name: details.serviceName } : {}),
      },
    })
  })
  process.on('uncaughtExceptionMonitor', (error) => store.record({ level: 'fatal', source: 'main', event: 'process.uncaught_exception', ...errorDetails(error) }))
  process.on('unhandledRejection', (reason) => {
    store.record({ level: 'fatal', source: 'main', event: 'process.unhandled_rejection', ...errorDetails(reason) })
    process.exitCode = 1
    setImmediate(() => process.exit(1))
  })

  app.on('open-url', (event, url) => {
    event.preventDefault()
    handleDeepLink(url)
  })

  app.on('open-file', (event, filePath) => {
    event.preventDefault()
    handleSeedAppFile(filePath)
  })

  app.on('second-instance', (_event, commandLine) => {
    const pluginOAuthCallback = commandLine.find((value) => value.startsWith(`${buildConfig.appId}:/plugin/oauth/callback`))
    if (pluginOAuthCallback) {
      handleDeepLink(pluginOAuthCallback)
      return
    }
    const oauthCallback = commandLine.find((value) => value.startsWith(`${buildConfig.appId}:/oauth/callback`))
    if (oauthCallback) {
      handleDeepLink(oauthCallback)
      return
    }
    const request = seedDeepLinkFromArguments(commandLine)
    if (request) {
      handleNavigationRequest(request)
      return
    }
    const seedAppRequest = seedAppNavigationFromArguments(commandLine)
    if (seedAppRequest) {
      handleNavigationRequest(seedAppRequest)
      return
    }
    showMainWindow()
  })

  app.whenReady().then(async () => {
    registerPluginViewProtocol(session.defaultSession)
    registerWorkbenchSandboxProtocol(session.defaultSession, async (appId, source) => {
      if (!runtime) return null
      return await runtime.getWorkbenchBundle(appId, source)
    })
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      if (!shouldApplyProductHostCsp(details.url, process.env.VITE_DEV_SERVER_URL)) {
        callback({ responseHeaders: details.responseHeaders })
        return
      }
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [pluginHostContentSecurityPolicy('product', details, process.env.VITE_DEV_SERVER_URL)],
        },
      })
    })
    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
      callback(
        permission === 'fullscreen'
          && mainWindow !== null
          && !mainWindow.isDestroyed()
          && webContents === mainWindow.webContents,
      )
    })
    createApplicationMenu()
    mainWindow = createWindow()
    createTray()
    runtime = new SeedRuntime(() => mainWindow, setLanguagePreference, () => { quitting = true }, updateTrayMenu, store)
    registerIpc(runtime)
    await runtime.initialize()
    if (process.platform === 'darwin') {
      setWarnBeforeQuittingPreference(runtime.warnBeforeQuitting())
    }
    powerMonitor.on('resume', () => runtime?.handleSystemResume())
    if (pendingOAuthCallback) {
      const callback = pendingOAuthCallback
      pendingOAuthCallback = ''
      runtime.handleOAuthCallback(callback)
    }
    if (pendingNavigation) {
      const request = pendingNavigation
      pendingNavigation = null
      await runtime.requestNavigation(request)
    }
  })

  app.on('before-quit', (event) => {
    quitting = true
    confirmQuit?.dispose()
    confirmQuit = null
    quitConfirmHud?.destroy()
    quitConfirmHud = null
    if (shutdownComplete) return
    event.preventDefault()
    flushMainWindowState?.()
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide()
    nativeTheme.off('updated', refreshTrayIcon)
    tray?.destroy()
    tray = null
    shutdownPromise ??= (runtime?.stop() ?? Promise.resolve())
      .catch((error) => console.error('Seed shutdown failed', error))
      .finally(async () => {
        try { await store.close() } catch (error) { console.error('Seed observation store close failed', error) }
        confirmQuit?.dispose()
        confirmQuit = null
        quitConfirmHud?.destroy()
        quitConfirmHud = null
        shutdownComplete = true
        app.quit()
      })
  })

  app.on('activate', () => {
    if (quitting) return
    if (runtime?.isMeetingOverlayHandlingPointer()) return
    if (!mainWindow || mainWindow.isDestroyed()) mainWindow = createWindow()
    mainWindow.show()
    runtime?.handleMainWindowFocused()
  })
}

if (!acquiredLock) app.quit()
else bootPrimaryInstance()
