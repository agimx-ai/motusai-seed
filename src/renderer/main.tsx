import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { TooltipProvider } from '@motus-ai/seed-sdk/react'
import { buildConfig } from '../shared/build-config.generated'
import App from './App'
import { BrowserComposerOverlay } from './features/browser-work/BrowserComposerOverlay'
import { BrowserInputShieldOverlay } from './features/browser-work/BrowserInputShieldOverlay'
import { BrowserPopoverOverlay } from './features/browser-work/BrowserPopoverOverlay'
import { initializeReducedMotion } from './hooks/use-reduced-motion'
import { initializeTheme } from './hooks/use-theme'
import { SeedI18nProvider } from './i18n'
import './styles.css'

class AppErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    const stack = [error.stack, info.componentStack].filter(Boolean).join('\n')
    window.motusWindow.reportDiagnostic({
      event: 'renderer.react_error',
      message: error.message || 'Renderer crash',
      error_name: error.name || 'Error',
      ...(stack ? { error_stack: stack } : {}),
    })
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-screen w-screen flex-col items-center justify-center gap-3 bg-background px-6 text-center text-foreground">
          <h1 className="text-base font-semibold">页面发生异常</h1>
          <p className="max-w-sm text-xs text-muted-foreground">
            异常信息已记录，点击下方按钮重新加载界面。
          </p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="mt-1 rounded-lg bg-foreground px-4 py-1.5 text-xs font-medium text-background"
          >
            重新加载
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

document.title = buildConfig.appName
window.addEventListener('error', (event) => window.motusWindow.reportDiagnostic({
  event: 'renderer.error', message: event.error instanceof Error ? event.error.message : event.message,
  ...(event.error instanceof Error ? { error_name: event.error.name, error_stack: event.error.stack } : {}),
}))
window.addEventListener('unhandledrejection', (event) => {
  const error = event.reason
  window.motusWindow.reportDiagnostic({ event: 'renderer.unhandled_rejection',
    message: error instanceof Error ? error.message : String(error),
    ...(error instanceof Error ? { error_name: error.name, error_stack: error.stack } : {}),
  })
})
document.documentElement.dataset.platform = window.motusWindow.platform
initializeTheme()
initializeReducedMotion()

const overlayHash = window.location.hash || ''
const isBrowserOverlay =
  overlayHash.startsWith('#/browser-overlay/composer') ||
  overlayHash.startsWith('#/browser-overlay/popover') ||
  overlayHash.startsWith('#/browser-overlay/shield')
if (isBrowserOverlay) {
  document.documentElement.dataset.browserOverlay = 'true'
}
const RootComponent = overlayHash.startsWith('#/browser-overlay/composer')
  ? BrowserComposerOverlay
  : overlayHash.startsWith('#/browser-overlay/popover')
    ? BrowserPopoverOverlay
    : overlayHash.startsWith('#/browser-overlay/shield')
      ? BrowserInputShieldOverlay
      : App

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <SeedI18nProvider>
        <TooltipProvider>
          <RootComponent />
        </TooltipProvider>
      </SeedI18nProvider>
    </AppErrorBoundary>
  </StrictMode>,
)
