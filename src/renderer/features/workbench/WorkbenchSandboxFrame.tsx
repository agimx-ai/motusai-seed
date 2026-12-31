import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import { useReducedMotion } from '@motus-ai/seed-sdk/react';
import {
  normalizeWorkbenchCopilotConfig,
  normalizeWorkbenchCopilotReferences,
  WORKBENCH_COPILOT_QUOTE_MAX_PROMPT_CHARS,
  type NormalizedWorkbenchCopilotReference,
  type PreviewAssetWireItem,
  type WorkbenchBridgeRequest,
  type WorkbenchThemeBinding,
} from '@motus-ai/seed-sdk/workbench/contracts';
import {
  WorkbenchAssetPreviewModal,
  type ResolvedPreviewAsset,
  type WorkbenchPreviewSession,
} from '@motus-ai/seed-sdk/workbench/preview';
import type { SeedInstalledPlugin } from '../../../shared/contracts';
import type {
  WorkbenchPublishedBundle,
  WorkbenchWebSnapshotBinaryAsset,
  WorkbenchWebSnapshotPayload,
} from '../../../shared/workbench';
import { WORKBENCH_SANDBOX_INDEX_HTML } from '../../../shared/workbench-sandbox-document';
import { useKeyboardShortcuts } from '../../hooks/use-keyboard-shortcuts';
import { userFacingErrorMessage } from '../../lib/errors';
import { WorkbenchCanvasCommentOverlay } from './WorkbenchCanvasCommentOverlay';
import type {
  WorkbenchCanvasAiActivity,
  WorkbenchCanvasRect,
  WorkbenchCanvasSelection,
} from './workbench-canvas-context';
import { workbenchSidebar } from './workbench-sidebar-store';
import {
  WorkbenchSnapshotTracker,
  buildInteractiveWebSnapshot,
  loadWorkbenchSandboxBaseCss,
} from './workbench-snapshot-capture';

const SANDBOX_OPAQUE_ORIGIN = 'null';
const SANDBOX_TARGET_ORIGIN = '*';
const WORKBENCH_APP_PREFS_PREFIX = 'seed.workbench.appPrefs.v1:';
const WORKBENCH_APP_PREFS_MAX_KEYS = 100;
const WORKBENCH_APP_PREFS_MAX_BYTES = 64 * 1024;

function decodeBase64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = base64 ? atob(base64) : '';
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

function sanitizeWorkbenchAppLocalPrefs(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const normalized: Record<string, string> = {};
  let count = 0;
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= WORKBENCH_APP_PREFS_MAX_KEYS) break;
    if (typeof key === 'string' && typeof value === 'string') {
      normalized[key] = value;
      count += 1;
    }
  }
  return normalized;
}

function readWorkbenchAppLocalPrefs(appId: string): Record<string, string> {
  if (!appId || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${WORKBENCH_APP_PREFS_PREFIX}${appId}`);
    if (!raw) return {};
    return sanitizeWorkbenchAppLocalPrefs(JSON.parse(raw));
  } catch {
    return {};
  }
}

function writeWorkbenchAppLocalPrefs(appId: string, rawEntries: unknown): void {
  if (!appId || typeof window === 'undefined') return;
  try {
    const entries = sanitizeWorkbenchAppLocalPrefs(rawEntries);
    const serialized = JSON.stringify(entries);
    if (serialized.length > WORKBENCH_APP_PREFS_MAX_BYTES) return;
    window.localStorage.setItem(`${WORKBENCH_APP_PREFS_PREFIX}${appId}`, serialized);
  } catch {
    // Ignore localStorage quota/availability errors.
  }
}

const workbenchThemeCssCache = new Map<string, string>();

const SAFE_HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

function buildWorkbenchChartTokenCss(chartColors?: readonly string[]): string {
  if (!chartColors?.length) return '';
  const declarations = chartColors
    .filter((color) => SAFE_HEX_COLOR_PATTERN.test(color))
    .map((color, index) => `--wb-chart-${index + 1}: ${color};`);
  return declarations.length ? `:root { ${declarations.join(' ')} }\n` : '';
}

const SYNCED_CSS_TOKENS = [
  '--background',
  '--foreground',
  '--card',
  '--card-foreground',
  '--popover',
  '--popover-foreground',
  '--primary',
  '--primary-foreground',
  '--secondary',
  '--secondary-foreground',
  '--muted',
  '--muted-foreground',
  '--accent',
  '--accent-foreground',
  '--destructive',
  '--destructive-foreground',
  '--danger',
  '--border',
  '--input',
  '--ring',
  '--radius',
  '--seed-shell-bg',
  '--seed-shell-fg',
  '--seed-shell-subtle',
  '--seed-canvas-bg',
  '--seed-canvas-border',
  '--seed-accent',
  '--seed-accent-soft',
  '--seed-accent-foreground',
  '--seed-accent-border',
  '--seed-accent-emphasis',
  '--seed-success',
  '--seed-warning',
  '--seed-info',
  '--seed-info-soft',
  '--seed-danger',
  '--seed-danger-soft',
  '--surface-highlight',
  '--app-font-sans',
  '--app-font-display',
] as const;

function readComputedTokens(): Record<string, string> {
  const style = window.getComputedStyle(document.documentElement);
  const tokens: Record<string, string> = {};
  for (const name of SYNCED_CSS_TOKENS) {
    const value = style.getPropertyValue(name).trim();
    if (value) tokens[name] = value;
  }
  return tokens;
}

type PageInspectRpcError = {
  type: string;
  target?: string;
  message: string;
  at: string;
};

const CAPABILITY_RPC_TYPES = new Set([
  'edge.command',
  'dataset.query',
  'dataset.asset.read',
  'seed.invoke',
  'cloud.data.list',
  'cloud.data.upsert',
  'cloud.data.delete',
]);

function resolveRpcTarget(req: WorkbenchBridgeRequest): string | undefined {
  if (req.type === 'edge.command' && req.command && typeof req.command === 'object') {
    const cmd = req.command as {
      collection?: unknown;
      functionKey?: unknown;
      actionKey?: unknown;
      fileId?: unknown;
      type?: unknown;
    };
    if (typeof cmd.collection === 'string' && cmd.collection) return cmd.collection;
    if (typeof cmd.functionKey === 'string' && cmd.functionKey) return cmd.functionKey;
    if (typeof cmd.actionKey === 'string' && cmd.actionKey) return cmd.actionKey;
    if (typeof cmd.fileId === 'string' && cmd.fileId) return cmd.fileId;
    if (typeof cmd.type === 'string') return cmd.type;
  }
  if ('datasetId' in req && typeof req.datasetId === 'string') return req.datasetId;
  if ('table' in req && typeof req.table === 'string') return req.table;
  if ('key' in req && typeof req.key === 'string') return req.key;
  if ('collection' in req && typeof req.collection === 'string') return req.collection;
  if ('capability' in req && typeof req.capability === 'string') {
    const method = 'method' in req && typeof req.method === 'string' ? `.${req.method}` : '';
    return `${req.capability}${method}`;
  }
  return undefined;
}

type WorkbenchSandboxFrameProps = {
  appId: string;
  active?: boolean;
  keepRunningInBackground?: boolean;
  bundle: WorkbenchPublishedBundle | null;
  resolvedTheme: 'light' | 'dark';
  themeRevision?: number;
  workbenchTheme?: WorkbenchThemeBinding;
  plugins?: readonly SeedInstalledPlugin[];
  selectMode?: boolean;
  canvasSelections?: readonly WorkbenchCanvasSelection[];
  activeSelectionId?: string | null;
  focusRequest?: { id: string; seq: number } | null;
  previewScale?: number;
  voiceShortcutLabel?: string;
  aiActivity?: WorkbenchCanvasAiActivity | null;
  onElementSelected?: (selection: WorkbenchCanvasSelection) => void;
  onSelectModeChange?: (enabled: boolean) => void;
  onSelectionCleared?: () => void;
  onActiveSelectionChange?: (id: string | null) => void;
  onUpdateSelectionComment?: (id: string, comment: string) => void;
  onRemoveSelection?: (id: string) => void;
  onNavigateApp?: (input: {
    target: 'home' | 'workbench' | 'meeting' | 'plugin';
    appId?: string;
    pluginId?: string;
    view?: string;
    params?: Record<string, unknown>;
  }) => void;
  onOpenAssistant?: (input: {
    appId?: string;
    prompt?: string;
    context?: Record<string, unknown>;
    references?: NormalizedWorkbenchCopilotReference[];
    autoSend?: boolean;
    replace?: boolean;
  }) => void;
  onCopilotQuote?: (input: {
    appId: string;
    references: NormalizedWorkbenchCopilotReference[];
    prompt?: string;
    autoSend?: boolean;
    replace?: boolean;
    open?: boolean;
  }) => { ok?: boolean; count?: number } | void;
  onCopilotClearQuotes?: (input: { appId: string; ids?: string[] }) => void;
  commentOverlayVariant?: 'annotation' | 'reference';
  onSelectionsRectsChange?: (updates: Array<{ id: string; rect: WorkbenchCanvasRect; visible: boolean }>) => void;
  onBundleMounted?: (info: { appId: string; bundleHash: string; source: 'published' | 'staging' }) => void;
  onCapabilityRpcState?: (info: { appId: string; failed: boolean }) => void;
  onRegisterWebSnapshotCapture?: (
    appId: string,
    capture: (() => Promise<{ payload: WorkbenchWebSnapshotPayload; theme: 'light' | 'dark' }>) | null,
  ) => void;
  onRuntimeError: (error: { appId: string; message: string; stack?: string }) => void;
  onRequestAutoFix: (
    appId: string,
    error?: { message: string; stack?: string; source?: string },
  ) => void;
  onRequestRollback: (appId: string) => void;
};

export function WorkbenchSandboxFrame({
  appId,
  active = true,
  keepRunningInBackground = false,
  bundle,
  resolvedTheme,
  themeRevision = 0,
  workbenchTheme,
  plugins,
  selectMode = false,
  canvasSelections = [],
  activeSelectionId = null,
  focusRequest = null,
  previewScale = 1,
  voiceShortcutLabel,
  aiActivity = null,
  onElementSelected,
  onSelectModeChange,
  onSelectionCleared,
  onActiveSelectionChange,
  onUpdateSelectionComment,
  onRemoveSelection,
  onSelectionsRectsChange,
  onBundleMounted,
  onCapabilityRpcState,
  onRegisterWebSnapshotCapture,
  onNavigateApp,
  onOpenAssistant,
  onCopilotQuote,
  onCopilotClearQuotes,
  commentOverlayVariant = 'annotation',
  onRuntimeError,
  onRequestAutoFix,
  onRequestRollback,
}: WorkbenchSandboxFrameProps) {
  const { t, i18n } = useTranslation();
  const resolvedLocale = i18n.resolvedLanguage || i18n.language || 'zh-CN';
  const tRef = useRef(t);
  tRef.current = t;
  const reducedMotion = useReducedMotion();
  const { bindings: shortcutBindings } = useKeyboardShortcuts();
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [sandboxReady, setSandboxReady] = useState(false);
  const [iframeRevealed, setIframeRevealed] = useState(false);
  const [previewSession, setPreviewSession] = useState<(WorkbenchPreviewSession & { currentIndex: number }) | null>(null);
  const previewSessionRef = useRef<(WorkbenchPreviewSession & { currentIndex: number }) | null>(null);
  previewSessionRef.current = previewSession;
  const activeVoiceSessionIdRef = useRef<string | null>(null);
  const pendingPreviewActionCallsRef = useRef(
    new Map<string, { resolve: () => void; reject: (err: Error) => void; timer: number }>(),
  );
  const previewActionSeqRef = useRef(0);

  const selectedPluginVariant = useMemo(() => {
    if (workbenchTheme?.kind !== 'plugin' || !plugins?.length) return null;
    const plugin = plugins.find(
      (item) => item.id === workbenchTheme.pluginId && item.kind === 'theme' && item.status === 'ready' && item.enabled,
    );
    const variant = plugin?.themes?.find(
      (item) => item.id === workbenchTheme.themeId && item.scope === 'workbench' && item.styleUrl,
    );
    return variant ?? null;
  }, [workbenchTheme, plugins]);

  const activeThemeStyleUrl = selectedPluginVariant?.styleUrl ?? '';
  const [fetchedThemeCss, setFetchedThemeCss] = useState<string>(() =>
    activeThemeStyleUrl ? (workbenchThemeCssCache.get(activeThemeStyleUrl) ?? '') : '',
  );

  useEffect(() => {
    if (!activeThemeStyleUrl) {
      setFetchedThemeCss('');
      return undefined;
    }
    const cached = workbenchThemeCssCache.get(activeThemeStyleUrl);
    if (cached !== undefined) {
      setFetchedThemeCss(cached);
      return undefined;
    }
    let cancelled = false;
    void fetch(activeThemeStyleUrl)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        return await response.text();
      })
      .then((cssText) => {
        workbenchThemeCssCache.set(activeThemeStyleUrl, cssText);
        if (!cancelled) setFetchedThemeCss(cssText);
      })
      .catch(() => {
        if (!cancelled) setFetchedThemeCss('');
      });
    return () => {
      cancelled = true;
    };
  }, [activeThemeStyleUrl]);

  const effectiveSandboxTheme: 'light' | 'dark' = selectedPluginVariant
    ? selectedPluginVariant.modes.length === 1
      ? selectedPluginVariant.modes[0]!
      : resolvedTheme
    : resolvedTheme;

  const effectiveWorkbenchThemeCss = useMemo(() => {
    if (!selectedPluginVariant) return '';
    return `${buildWorkbenchChartTokenCss(selectedPluginVariant.workbench?.chartColors)}${fetchedThemeCss}`;
  }, [selectedPluginVariant, fetchedThemeCss]);
  const lastLoadedBundleKeyRef = useRef<string>('');
  const latestAppId = useRef(appId);
  latestAppId.current = appId;
  const activeRef = useRef(active);
  activeRef.current = active;
  const recentRpcErrorsRef = useRef<PageInspectRpcError[]>([]);
  const pendingPageInspectRef = useRef(
    new Map<
      string,
      {
        frameRect: { x: number; y: number; width: number; height: number } | null;
        occludedByFloatingAssistant: boolean;
        rpcErrors: PageInspectRpcError[];
        timer: number;
      }
    >(),
  );
  const snapshotTrackerRef = useRef<WorkbenchSnapshotTracker>(new WorkbenchSnapshotTracker());
  const snapshotContextRef = useRef({
    bundle,
    effectiveSandboxTheme,
    resolvedLocale,
    effectiveWorkbenchThemeCss,
  });
  snapshotContextRef.current = {
    bundle,
    effectiveSandboxTheme,
    resolvedLocale,
    effectiveWorkbenchThemeCss,
  };
  const bundleHash = bundle?.bundleHash ?? '';
  useEffect(() => {
    recentRpcErrorsRef.current = [];
  }, [appId, bundleHash]);
  useEffect(() => {
    snapshotTrackerRef.current.clear();
  }, [appId]);
  useEffect(() => {
    return () => {
      for (const pending of pendingPageInspectRef.current.values()) {
        window.clearTimeout(pending.timer);
      }
      pendingPageInspectRef.current.clear();
      const sid = activeVoiceSessionIdRef.current;
      if (sid) {
        activeVoiceSessionIdRef.current = null;
        void window.motusSeed.workbenchVoiceCancel(sid).catch(() => undefined);
      }
    };
  }, []);
  const callbacksRef = useRef({
    onRuntimeError,
    onRequestAutoFix,
    onRequestRollback,
    onElementSelected,
    onSelectModeChange,
    onSelectionCleared,
    onSelectionsRectsChange,
    onBundleMounted,
    onCapabilityRpcState,
    onRegisterWebSnapshotCapture,
    onNavigateApp,
    onOpenAssistant,
    onCopilotQuote,
    onCopilotClearQuotes,
  });
  callbacksRef.current = {
    onRuntimeError,
    onRequestAutoFix,
    onRequestRollback,
    onElementSelected,
    onSelectModeChange,
    onSelectionCleared,
    onSelectionsRectsChange,
    onBundleMounted,
    onCapabilityRpcState,
    onRegisterWebSnapshotCapture,
    onNavigateApp,
    onOpenAssistant,
    onCopilotQuote,
    onCopilotClearQuotes,
  };

  useEffect(() => {
    const register = callbacksRef.current.onRegisterWebSnapshotCapture;
    if (!register) return undefined;
    const capture = async (): Promise<{ payload: WorkbenchWebSnapshotPayload; theme: 'light' | 'dark' }> => {
      const ctx = snapshotContextRef.current;
      if (!ctx.bundle || ctx.bundle.appId !== appId || !ctx.bundle.bundleJs) {
        throw new Error('工作台页面尚未就绪，请稍后重试。');
      }
      const baseCss = await loadWorkbenchSandboxBaseCss();
      return await buildInteractiveWebSnapshot({
        appId,
        bundle: ctx.bundle,
        tracker: snapshotTrackerRef.current,
        style: {
          theme: ctx.effectiveSandboxTheme,
          locale: ctx.resolvedLocale,
          ...(baseCss ? { baseCss } : {}),
          ...(ctx.effectiveWorkbenchThemeCss ? { themeCss: ctx.effectiveWorkbenchThemeCss } : {}),
          tokens: readComputedTokens(),
          localPrefs: readWorkbenchAppLocalPrefs(appId),
        },
        workbenchCall: (op) => window.motusSeed.workbenchCall(op),
      });
    };
    register(appId, capture);
    return () => {
      register(appId, null);
    };
  }, [appId]);

  const postToSandbox = (payload: Record<string, unknown>) => {
    const target = iframeRef.current?.contentWindow;
    if (!target) return;
    target.postMessage(payload, SANDBOX_TARGET_ORIGIN);
  };

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const win = iframeRef.current?.contentWindow;
      if (!win || event.source !== win) return;
      if (event.origin !== SANDBOX_OPAQUE_ORIGIN) return;
      const data = event.data as Record<string, unknown> | null;
      if (!data || typeof data !== 'object') return;
      const channel = data.channel;

      if (channel === 'seed-workbench:ready') {
        setSandboxReady(true);
        return;
      }

      if (channel === 'seed-workbench:mounted') {
        const mountedAppId = typeof data.appId === 'string' && data.appId ? data.appId : latestAppId.current;
        const mountedHash = typeof data.bundleHash === 'string' ? data.bundleHash : '';
        const source = data.source === 'staging' ? 'staging' : 'published';
        setIframeRevealed(true);
        callbacksRef.current.onBundleMounted?.({ appId: mountedAppId, bundleHash: mountedHash, source });
        win.postMessage({ channel: 'seed-workbench:copilot-sync-request' }, SANDBOX_TARGET_ORIGIN);
        return;
      }

      if (channel === 'seed-workbench:copilot-sync') {
        const targetAppId = latestAppId.current;
        if (!targetAppId) return;
        const copilot = normalizeWorkbenchCopilotConfig(data.copilot);
        workbenchSidebar.setAppCopilotConfig(targetAppId, copilot);
        if (typeof window.motusSeed?.workbenchCopilotSync !== 'function') return;
        const actions = Array.isArray(data.actions)
          ? (data.actions as Array<{ name: string; description: string; parameters?: Record<string, unknown> }>)
          : [];
        const context =
          data.context && typeof data.context === 'object' && !Array.isArray(data.context)
            ? (data.context as Record<string, unknown>)
            : {};
        void window.motusSeed
          .workbenchCopilotSync({
            appId: targetAppId,
            actions,
            context,
            ...(data.copilot !== undefined ? { copilot } : {}),
          })
          .catch(() => undefined);
        return;
      }

      if (channel === 'seed-workbench:copilot-action-result' && typeof data.requestId === 'string') {
        if (typeof window.motusSeed?.workbenchCopilotActionResult !== 'function') return;
        void window.motusSeed
          .workbenchCopilotActionResult({
            requestId: data.requestId,
            ok: Boolean(data.ok),
            ...(data.result !== undefined ? { result: data.result } : {}),
            ...(typeof data.error === 'string' ? { error: data.error } : {}),
          })
          .catch(() => undefined);
        return;
      }

      if (channel === 'seed-workbench:page-inspect-result' && typeof data.requestId === 'string') {
        const requestId = data.requestId;
        const pending = pendingPageInspectRef.current.get(requestId);
        if (pending) {
          window.clearTimeout(pending.timer);
          pendingPageInspectRef.current.delete(requestId);
        }
        const ok = Boolean(data.ok) && Boolean(data.snapshot && typeof data.snapshot === 'object');
        if (typeof window.motusSeed?.workbenchPageInspectResult !== 'function') return;
        void window.motusSeed
          .workbenchPageInspectResult({
            requestId,
            ok,
            ...(ok
              ? {
                  result: {
                    snapshot: data.snapshot,
                    ...(data.visualMirror !== undefined ? { visualMirror: data.visualMirror } : {}),
                    frameRect: pending?.frameRect ?? null,
                    occludedByFloatingAssistant: pending?.occludedByFloatingAssistant ?? false,
                    rpcErrors: pending?.rpcErrors ?? [...recentRpcErrorsRef.current],
                  },
                }
              : {
                  error: typeof data.error === 'string' ? data.error : 'Sandbox page inspection failed.',
                }),
          })
          .catch(() => undefined);
        return;
      }

      if (channel === 'seed-workbench:runtime-error') {
        setIframeRevealed(true);
        if (data.source === 'staging') {
          // Transient staging preview errors must never pollute persisted lastRuntimeErrors or interrupt live builds.
          return;
        }
        const reportedAppId = typeof data.appId === 'string' && data.appId ? data.appId : latestAppId.current;
        const message = typeof data.message === 'string' ? data.message : 'Unknown sandbox runtime error';
        const stack = typeof data.stack === 'string' && data.stack ? data.stack : undefined;
        void window.motusSeed
          .workbenchCall({ type: 'app.runtime_error', appId: reportedAppId, message, ...(stack ? { stack } : {}) })
          .catch(() => undefined);
        callbacksRef.current.onRuntimeError({ appId: reportedAppId, message, ...(stack ? { stack } : {}) });
        return;
      }

      if (channel === 'seed-workbench:action') {
        const actionAppId = typeof data.appId === 'string' && data.appId ? data.appId : latestAppId.current;
        if (data.action === 'auto-fix') {
          const rawErr =
            data.error && typeof data.error === 'object' ? (data.error as Record<string, unknown>) : null;
          const inlineError =
            rawErr && typeof rawErr.message === 'string' && rawErr.message.trim()
              ? {
                  message: rawErr.message.trim(),
                  ...(typeof rawErr.stack === 'string' && rawErr.stack.trim() ? { stack: rawErr.stack.trim() } : {}),
                  ...(typeof data.source === 'string' && data.source ? { source: data.source } : {}),
                }
              : undefined;
          if (inlineError) {
            void window.motusSeed
              .workbenchCall({
                type: 'app.runtime_error',
                appId: actionAppId,
                message: inlineError.message,
                ...(inlineError.stack ? { stack: inlineError.stack } : {}),
              })
              .catch(() => undefined);
          }
          callbacksRef.current.onRequestAutoFix(actionAppId, inlineError);
        } else if (data.action === 'rollback') {
          callbacksRef.current.onRequestRollback(actionAppId);
        }
        return;
      }

      if (channel === 'seed-workbench:element-selected') {
        if (!activeRef.current) return;
        const selection = data.selection as WorkbenchCanvasSelection | undefined;
        if (selection && typeof selection === 'object') {
          callbacksRef.current.onElementSelected?.(selection);
        }
        return;
      }

      if (channel === 'seed-workbench:select-mode-changed') {
        if (!activeRef.current) return;
        callbacksRef.current.onSelectModeChange?.(Boolean(data.enabled));
        return;
      }

      if (channel === 'seed-workbench:selection-cleared') {
        if (!activeRef.current) return;
        callbacksRef.current.onSelectionCleared?.();
        return;
      }

      if (channel === 'seed-workbench:selections-rects') {
        if (!activeRef.current) return;
        const rects = Array.isArray(data.rects)
          ? (data.rects as Array<{ id: string; rect: WorkbenchCanvasRect; visible: boolean }>)
          : [];
        if (rects.length > 0) {
          callbacksRef.current.onSelectionsRectsChange?.(rects);
        }
        return;
      }

      if (channel === 'seed-workbench:shortcut') {
        if (!activeRef.current) return;
        window.dispatchEvent(new CustomEvent('seed:workbench-shortcut-keydown', { detail: data }));
        return;
      }

      if (channel === 'seed-workbench:pointerdown') {
        if (!activeRef.current) return;
        const iframeEl = iframeRef.current;
        if (iframeEl) {
          const pointerDownEvent =
            typeof PointerEvent === 'function'
              ? new PointerEvent('pointerdown', {
                  bubbles: true,
                  cancelable: true,
                  pointerType: 'mouse',
                  isPrimary: true,
                })
              : new Event('pointerdown', { bubbles: true, cancelable: true });
          iframeEl.dispatchEvent(pointerDownEvent);
        }
        return;
      }

      if (channel === 'seed-workbench:local-prefs-update') {
        const targetAppId = typeof data.appId === 'string' && data.appId ? data.appId : latestAppId.current;
        if (targetAppId) {
          writeWorkbenchAppLocalPrefs(targetAppId, data.entries);
        }
        return;
      }

      if (channel === 'seed-workbench:rpc-request') {
        const requestId = typeof data.requestId === 'string' ? data.requestId : '';
        const req = data.request as WorkbenchBridgeRequest | undefined;
        if (!requestId || !req || typeof req !== 'object') return;
        const currentAppId = latestAppId.current;

        void (async () => {
          try {
            let result: unknown;
            let transferables: Transferable[] = [];
            let capturedBinaryAsset: WorkbenchWebSnapshotBinaryAsset | undefined;
            switch (req.type) {
              case 'edge.command': {
                const raw = await window.motusSeed.workbenchCall({
                  type: 'edge.command',
                  appId: currentAppId,
                  command: req.command as Record<string, unknown>,
                });
                if (
                  req.command?.type === 'files.read' &&
                  raw &&
                  typeof raw === 'object' &&
                  typeof (raw as { data_base64?: unknown }).data_base64 === 'string'
                ) {
                  const wire = raw as {
                    mime_type?: string;
                    filename?: string;
                    size?: number;
                    data_base64: string;
                  };
                  const buffer = decodeBase64ToArrayBuffer(wire.data_base64);
                  const mimeType =
                    typeof wire.mime_type === 'string' && wire.mime_type
                      ? wire.mime_type
                      : 'application/octet-stream';
                  const filename = typeof wire.filename === 'string' && wire.filename ? wire.filename : 'file';
                  const size =
                    typeof wire.size === 'number' && Number.isFinite(wire.size)
                      ? wire.size
                      : buffer.byteLength;
                  capturedBinaryAsset = {
                    mime_type: mimeType,
                    filename,
                    size,
                    data_base64: wire.data_base64,
                  };
                  result = {
                    mime_type: mimeType,
                    filename,
                    size,
                    data: buffer,
                  };
                  transferables = [buffer];
                } else {
                  result = raw;
                }
                break;
              }
              case 'db.query':
                result = await window.motusSeed.workbenchCall({
                  type: 'db.query',
                  appId: currentAppId,
                  table: req.table,
                  ...(req.where ? { where: req.where } : {}),
                  ...(req.orderBy ? { orderBy: req.orderBy } : {}),
                  ...(req.desc !== undefined ? { desc: req.desc } : {}),
                  ...(req.limit !== undefined ? { limit: req.limit } : {}),
                });
                break;
              case 'db.insert':
                result = await window.motusSeed.workbenchCall({
                  type: 'db.insert',
                  appId: currentAppId,
                  table: req.table,
                  row: req.row,
                });
                break;
              case 'db.update':
                result = await window.motusSeed.workbenchCall({
                  type: 'db.update',
                  appId: currentAppId,
                  table: req.table,
                  id: req.id,
                  patch: req.patch,
                });
                break;
              case 'db.delete':
                result = await window.motusSeed.workbenchCall({
                  type: 'db.delete',
                  appId: currentAppId,
                  table: req.table,
                  id: req.id,
                });
                break;
              case 'kv.get':
                result = await window.motusSeed.workbenchCall({
                  type: 'kv.get',
                  appId: currentAppId,
                  key: req.key,
                });
                break;
              case 'kv.set':
                result = await window.motusSeed.workbenchCall({
                  type: 'kv.set',
                  appId: currentAppId,
                  key: req.key,
                  value: req.value,
                });
                break;
              case 'dataset.query':
                result = await window.motusSeed.workbenchCall({
                  type: 'dataset.query',
                  appId: currentAppId,
                  datasetId: req.datasetId,
                  ...(req.query ? { query: req.query } : {}),
                });
                break;
              case 'dataset.asset.read': {
                const rawAsset = (await window.motusSeed.workbenchCall({
                  type: 'dataset.asset.read',
                  appId: currentAppId,
                  datasetId: req.datasetId,
                  recordId: req.recordId,
                  field: req.field,
                })) as {
                  mime_type?: string;
                  filename?: string;
                  size?: number;
                  data_base64?: string;
                };
                const base64 = typeof rawAsset?.data_base64 === 'string' ? rawAsset.data_base64 : '';
                const buffer = decodeBase64ToArrayBuffer(base64);
                const mimeType =
                  typeof rawAsset?.mime_type === 'string' && rawAsset.mime_type
                    ? rawAsset.mime_type
                    : 'application/octet-stream';
                const filename = typeof rawAsset?.filename === 'string' && rawAsset.filename ? rawAsset.filename : req.field;
                const size =
                  typeof rawAsset?.size === 'number' && Number.isFinite(rawAsset.size)
                    ? rawAsset.size
                    : buffer.byteLength;
                if (base64) {
                  capturedBinaryAsset = {
                    mime_type: mimeType,
                    filename,
                    size,
                    data_base64: base64,
                  };
                }
                result = {
                  mime_type: mimeType,
                  filename,
                  size,
                  data: buffer,
                };
                transferables = [buffer];
                break;
              }
              case 'cloud.data.list':
                result = await window.motusSeed.workbenchCall({
                  type: 'cloud.data.list',
                  appId: currentAppId,
                  collection: req.collection,
                  ...(req.sinceRevision !== undefined ? { sinceRevision: req.sinceRevision } : {}),
                  ...(req.limit !== undefined ? { limit: req.limit } : {}),
                });
                break;
              case 'cloud.data.upsert':
                result = await window.motusSeed.workbenchCall({
                  type: 'cloud.data.upsert',
                  appId: currentAppId,
                  collection: req.collection,
                  recordKey: req.recordKey,
                  data: req.data,
                  ...(req.expectedVersion !== undefined ? { expectedVersion: req.expectedVersion } : {}),
                });
                break;
              case 'cloud.data.delete':
                result = await window.motusSeed.workbenchCall({
                  type: 'cloud.data.delete',
                  appId: currentAppId,
                  collection: req.collection,
                  recordKey: req.recordKey,
                });
                break;
              case 'seed.invoke':
                result = await window.motusSeed.workbenchInvokeCapability({
                  appId: currentAppId,
                  capability: req.capability,
                  method: req.method,
                  ...(req.args ? { args: req.args } : {}),
                });
                break;
              case 'voice.start': {
                const started = await window.motusSeed.workbenchVoiceStart();
                activeVoiceSessionIdRef.current = started.sessionId;
                result = started;
                break;
              }
              case 'voice.stop': {
                try {
                  result = await window.motusSeed.workbenchVoiceStop(req.sessionId);
                } finally {
                  if (activeVoiceSessionIdRef.current === req.sessionId) {
                    activeVoiceSessionIdRef.current = null;
                  }
                }
                break;
              }
              case 'voice.cancel': {
                if (!req.sessionId || activeVoiceSessionIdRef.current === req.sessionId) {
                  activeVoiceSessionIdRef.current = null;
                }
                result = await window.motusSeed.workbenchVoiceCancel(req.sessionId);
                break;
              }
              case 'ai.models':
                result = await window.motusSeed.workbenchListModels(
                  req.force ? { force: true } : undefined,
                );
                break;
              case 'ai.retrieval_models':
                result = await window.motusSeed.workbenchListRetrievalModels();
                break;
              case 'ai.generateText':
                result = await window.motusSeed.workbenchRunAI({
                  prompt: req.prompt,
                  ...(req.systemPrompt ? { systemPrompt: req.systemPrompt } : {}),
                  ...(req.model ? { model: req.model } : {}),
                  ...(req.thinking ? { thinking: req.thinking } : {}),
                  ...(typeof req.maxTokens === 'number' ? { maxTokens: req.maxTokens } : {}),
                  ...(Array.isArray(req.images) && req.images.length > 0 ? { images: req.images } : {}),
                });
                break;
              case 'ai.generateObject':
                result = await window.motusSeed.workbenchRunAI({
                  prompt: req.prompt,
                  ...(req.systemPrompt ? { systemPrompt: req.systemPrompt } : {}),
                  jsonSchema: req.jsonSchema,
                  ...(req.model ? { model: req.model } : {}),
                  ...(req.thinking ? { thinking: req.thinking } : {}),
                  ...(typeof req.maxTokens === 'number' ? { maxTokens: req.maxTokens } : {}),
                  ...(Array.isArray(req.images) && req.images.length > 0 ? { images: req.images } : {}),
                });
                break;
              case 'ai.embed':
                result = await window.motusSeed.workbenchEmbedAI({
                  ...(currentAppId ? { appId: currentAppId } : {}),
                  inputs: req.inputs,
                  ...(req.model ? { model: req.model } : {}),
                  ...(req.route ? { route: req.route } : {}),
                  ...(typeof req.dimensions === 'number' ? { dimensions: req.dimensions } : {}),
                  ...(req.instruct ? { instruct: req.instruct } : {}),
                });
                break;
              case 'ai.rerank':
                result = await window.motusSeed.workbenchRerankAI({
                  ...(currentAppId ? { appId: currentAppId } : {}),
                  query: req.query,
                  documents: req.documents,
                  ...(req.model ? { model: req.model } : {}),
                  ...(typeof req.topN === 'number' ? { topN: req.topN } : {}),
                  ...(req.instruct ? { instruct: req.instruct } : {}),
                });
                break;
              case 'ui.toast':
                if (req.tone === 'success') toast.success(req.message);
                else if (req.tone === 'error') toast.error(req.message);
                else if (req.tone === 'warning') toast.warning(req.message);
                else toast.info(req.message);
                result = { ok: true };
                break;
              case 'ui.badge':
                workbenchSidebar.setAppBadge(currentAppId, {
                  count: req.count,
                  dot: req.dot,
                  tone: req.tone,
                  autoClearOnFocus: req.autoClearOnFocus,
                });
                result = { ok: true };
                break;
              case 'ui.navigate_app':
                callbacksRef.current.onNavigateApp?.({
                  target: req.target,
                  ...(req.appId ? { appId: req.appId } : {}),
                  ...(req.pluginId ? { pluginId: req.pluginId } : {}),
                  ...(req.view ? { view: req.view } : {}),
                  ...(req.params ? { params: req.params } : {}),
                });
                result = { ok: true };
                break;
              case 'ui.open_assistant': {
                const refs = req.references ? normalizeWorkbenchCopilotReferences(req.references) : [];
                const prompt =
                  typeof req.prompt === 'string' && req.prompt.trim()
                    ? req.prompt.trim().slice(0, WORKBENCH_COPILOT_QUOTE_MAX_PROMPT_CHARS)
                    : undefined;
                callbacksRef.current.onOpenAssistant?.({
                  appId: currentAppId,
                  ...(prompt ? { prompt } : {}),
                  ...(req.context ? { context: req.context } : {}),
                  ...(refs.length > 0 ? { references: refs } : {}),
                  ...(req.autoSend !== undefined ? { autoSend: Boolean(req.autoSend) } : {}),
                  ...(req.replace !== undefined ? { replace: Boolean(req.replace) } : {}),
                });
                result = { ok: true };
                break;
              }
              case 'ui.copilot_quote': {
                const refs = normalizeWorkbenchCopilotReferences(req.references);
                const prompt =
                  typeof req.prompt === 'string' && req.prompt.trim()
                    ? req.prompt.trim().slice(0, WORKBENCH_COPILOT_QUOTE_MAX_PROMPT_CHARS)
                    : undefined;
                const quoteRes = callbacksRef.current.onCopilotQuote?.({
                  appId: currentAppId,
                  references: refs,
                  ...(prompt ? { prompt } : {}),
                  ...(req.autoSend !== undefined ? { autoSend: Boolean(req.autoSend) } : {}),
                  ...(req.replace !== undefined ? { replace: Boolean(req.replace) } : {}),
                  ...(req.open !== undefined ? { open: Boolean(req.open) } : { open: true }),
                });
                result = {
                  ok: quoteRes && typeof quoteRes.ok === 'boolean' ? quoteRes.ok : true,
                  ...(quoteRes && typeof quoteRes.count === 'number' ? { count: quoteRes.count } : {}),
                };
                break;
              }
              case 'ui.copilot_clear_quotes': {
                const ids = Array.isArray(req.ids)
                  ? req.ids
                      .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
                      .map((item) => item.trim().slice(0, 128))
                  : undefined;
                callbacksRef.current.onCopilotClearQuotes?.({
                  appId: currentAppId,
                  ...(ids && ids.length > 0 ? { ids } : {}),
                });
                result = { ok: true };
                break;
              }
              case 'user.current':
                result = await window.motusSeed.workbenchCall({ type: 'user.current' });
                break;
              case 'org.directory':
                result = await window.motusSeed.workbenchCall({ type: 'org.directory' });
                break;
              case 'ui.preview_asset': {
                const prev = previewSessionRef.current;
                if (prev) {
                  for (const pending of pendingPreviewActionCallsRef.current.values()) {
                    window.clearTimeout(pending.timer);
                    pending.reject(new Error('Preview session replaced.'));
                  }
                  pendingPreviewActionCallsRef.current.clear();
                  win.postMessage(
                    {
                      channel: 'seed-workbench:preview-event',
                      sessionId: prev.sessionId,
                      event: 'closed',
                      index: prev.currentIndex,
                    },
                    SANDBOX_TARGET_ORIGIN,
                  );
                }
                const initialIdx =
                  typeof req.initialIndex === 'number' && Number.isFinite(req.initialIndex)
                    ? Math.max(0, Math.min(Math.max(0, req.items.length - 1), Math.floor(req.initialIndex)))
                    : 0;
                setPreviewSession({
                  sessionId: req.sessionId,
                  items: req.items,
                  initialIndex: initialIdx,
                  currentIndex: initialIdx,
                  title: req.title,
                  subtitle: req.subtitle,
                  badges: req.badges,
                  metadata: req.metadata,
                  allowDownload: req.allowDownload,
                  watermark: req.watermark,
                  initialPage: req.initialPage,
                  initialSheet: req.initialSheet,
                  actions: req.actions,
                  hasActionHandler: req.hasActionHandler,
                });
                result = { ok: true };
                break;
              }
              case 'ui.preview_asset.control': {
                const current = previewSessionRef.current;
                if (current && current.sessionId === req.sessionId) {
                  if (req.action === 'close') {
                    for (const pending of pendingPreviewActionCallsRef.current.values()) {
                      window.clearTimeout(pending.timer);
                      pending.resolve();
                    }
                    pendingPreviewActionCallsRef.current.clear();
                    setPreviewSession(null);
                    win.postMessage(
                      {
                        channel: 'seed-workbench:preview-event',
                        sessionId: current.sessionId,
                        event: 'closed',
                        index: current.currentIndex,
                      },
                      SANDBOX_TARGET_ORIGIN,
                    );
                  } else if (req.action === 'set_index' && typeof req.index === 'number') {
                    const nextIdx = Math.max(
                      0,
                      Math.min(Math.max(0, current.items.length - 1), Math.floor(req.index)),
                    );
                    setPreviewSession((prev) =>
                      prev && prev.sessionId === req.sessionId
                        ? { ...prev, controlledIndex: nextIdx, currentIndex: nextIdx }
                        : prev,
                    );
                  }
                }
                result = { ok: true };
                break;
              }
              case 'ui.preview_asset.action_result': {
                const pending = pendingPreviewActionCallsRef.current.get(req.callId);
                if (pending) {
                  window.clearTimeout(pending.timer);
                  pendingPreviewActionCallsRef.current.delete(req.callId);
                  if (req.ok) pending.resolve();
                  else pending.reject(new Error(req.error || 'Action failed.'));
                }
                result = { ok: true };
                break;
              }
              default:
                throw new Error(`Unsupported workbench bridge request: ${(req as { type?: string }).type ?? 'unknown'}`);
            }
            if (currentAppId === latestAppId.current) {
              snapshotTrackerRef.current.recordRpcSuccess(req, result, capturedBinaryAsset);
            }
            if (CAPABILITY_RPC_TYPES.has(req.type)) {
              callbacksRef.current.onCapabilityRpcState?.({ appId: currentAppId, failed: false });
            }
            if (transferables.length > 0) {
              win.postMessage(
                { channel: 'seed-workbench:rpc-response', requestId, ok: true, result },
                SANDBOX_TARGET_ORIGIN,
                transferables,
              );
            } else {
              win.postMessage(
                { channel: 'seed-workbench:rpc-response', requestId, ok: true, result },
                SANDBOX_TARGET_ORIGIN,
              );
            }
          } catch (error) {
            const errMessage = userFacingErrorMessage(error);
            if (CAPABILITY_RPC_TYPES.has(req.type)) {
              callbacksRef.current.onCapabilityRpcState?.({ appId: currentAppId, failed: true });
            }
            const target = resolveRpcTarget(req);
            recentRpcErrorsRef.current.push({
              type: String(req.type || 'unknown'),
              ...(target ? { target } : {}),
              message: errMessage.slice(0, 300),
              at: new Date().toISOString(),
            });
            if (recentRpcErrorsRef.current.length > 10) {
              recentRpcErrorsRef.current.splice(0, recentRpcErrorsRef.current.length - 10);
            }
            win.postMessage(
              {
                channel: 'seed-workbench:rpc-response',
                requestId,
                ok: false,
                error: errMessage,
              },
              SANDBOX_TARGET_ORIGIN,
            );
          }
        })();
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  useEffect(() => {
    if (!appId) return;
    return () => {
      workbenchSidebar.clearAppCopilotConfig(appId);
      if (typeof window.motusSeed?.workbenchCopilotSync === 'function') {
        void window.motusSeed.workbenchCopilotSync({ appId, actions: [], context: {} }).catch(() => undefined);
      }
    };
  }, [appId]);

  const prevActiveRef = useRef(active);
  useEffect(() => {
    const wasActive = prevActiveRef.current;
    prevActiveRef.current = active;
    if (!appId) return;
    if (active && !wasActive) {
      workbenchSidebar.clearAppBadgeIfAutoClear(appId);
    }
  }, [active, appId]);

  useEffect(() => {
    if (!appId || !active) return;
    const handleFocus = () => {
      workbenchSidebar.clearAppBadgeIfAutoClear(appId);
    };
    window.addEventListener('focus', handleFocus);
    return () => window.removeEventListener('focus', handleFocus);
  }, [active, appId]);

  useEffect(() => {
    if (typeof window.motusSeed?.subscribe !== 'function') return;
    return window.motusSeed.subscribe((event) => {
      if (event.type === 'workbench.voice_transcript') {
        if (!activeVoiceSessionIdRef.current || event.sessionId !== activeVoiceSessionIdRef.current) return;
        postToSandbox({
          channel: 'seed-workbench:voice-transcript',
          sessionId: event.sessionId,
          text: event.text,
          confirmedText: event.confirmedText,
          ...(event.delta ? { delta: event.delta } : {}),
          interimText: event.interimText,
        });
        return;
      }
      if (event.type === 'workbench.copilot_action_request') {
        if (event.appId !== latestAppId.current) return;
        const win = iframeRef.current?.contentWindow;
        if (!win) {
          void window.motusSeed
            .workbenchCopilotActionResult({
              requestId: event.requestId,
              ok: false,
              error: tRef.current('workbench.errors.sandboxNotReady', '工作台沙箱尚未就绪，无法执行动作。'),
            })
            .catch(() => undefined);
          return;
        }
        win.postMessage(
          {
            channel: 'seed-workbench:copilot-action-invoke',
            requestId: event.requestId,
            name: event.action,
            args: event.args,
          },
          SANDBOX_TARGET_ORIGIN,
        );
        return;
      }
      if (event.type === 'workbench.page_inspect_request') {
        if (event.appId !== latestAppId.current) return;
        const win = iframeRef.current?.contentWindow;
        if (!win) {
          void window.motusSeed
            .workbenchPageInspectResult({
              requestId: event.requestId,
              ok: false,
              error: tRef.current('workbench.errors.sandboxNotReady', '工作台沙箱尚未就绪，无法检查页面。'),
            })
            .catch(() => undefined);
          return;
        }
        const rawFrameRect = iframeRef.current?.getBoundingClientRect();
        const frameRect =
          rawFrameRect && rawFrameRect.width > 0 && rawFrameRect.height > 0
            ? {
                x: rawFrameRect.left,
                y: rawFrameRect.top,
                width: rawFrameRect.width,
                height: rawFrameRect.height,
              }
            : null;
        let occludedByFloatingAssistant = false;
        if (activeRef.current && rawFrameRect && rawFrameRect.width > 0 && rawFrameRect.height > 0) {
          const surfaceEl =
            document.querySelector<HTMLElement>('[data-slot="workbench-copilot-surface"]') ||
            document.querySelector<HTMLElement>('[data-slot="workbench-copilot-card"]');
          if (surfaceEl) {
            const cardRect = surfaceEl.getBoundingClientRect();
            const overlapX = Math.max(
              0,
              Math.min(rawFrameRect.right, cardRect.right) - Math.max(rawFrameRect.left, cardRect.left),
            );
            const overlapY = Math.max(
              0,
              Math.min(rawFrameRect.bottom, cardRect.bottom) - Math.max(rawFrameRect.top, cardRect.top),
            );
            if (overlapX > 8 && overlapY > 8) {
              occludedByFloatingAssistant = true;
            }
          }
        }
        const timer = window.setTimeout(() => {
          pendingPageInspectRef.current.delete(event.requestId);
        }, 10_000);
        pendingPageInspectRef.current.set(event.requestId, {
          frameRect,
          occludedByFloatingAssistant,
          rpcErrors: [...recentRpcErrorsRef.current],
          timer,
        });
        win.postMessage(
          {
            channel: 'seed-workbench:page-inspect-request',
            requestId: event.requestId,
            includeVisual: Boolean(event.includeVisual),
            ...(event.selector ? { selector: event.selector } : {}),
          },
          SANDBOX_TARGET_ORIGIN,
        );
        return;
      }
      if (event.type === 'workbench.data_invalidated' && event.appId === latestAppId.current) {
        postToSandbox({
          channel: 'seed-workbench:data-invalidated',
          scope: event.scope,
          ...(event.target ? { target: event.target } : {}),
        });
      }
    });
  }, []);

  useEffect(() => {
    if (!sandboxReady) return;
    postToSandbox({
      channel: 'seed-workbench:theme',
      theme: effectiveSandboxTheme,
      tokens: readComputedTokens(),
      themeCss: effectiveWorkbenchThemeCss,
    });
  }, [sandboxReady, effectiveSandboxTheme, themeRevision, effectiveWorkbenchThemeCss]);

  useEffect(() => {
    if (!sandboxReady) return;
    postToSandbox({
      channel: 'seed-workbench:locale',
      locale: resolvedLocale,
    });
  }, [sandboxReady, resolvedLocale]);

  const effectiveSandboxVisible = active || Boolean(keepRunningInBackground);

  useEffect(() => {
    if (!sandboxReady) return;
    postToSandbox({
      channel: 'seed-workbench:visibility',
      visible: effectiveSandboxVisible,
    });
  }, [sandboxReady, effectiveSandboxVisible]);

  useEffect(() => {
    if (!sandboxReady) {
      lastLoadedBundleKeyRef.current = '';
      return;
    }
    if (!bundle || bundle.appId !== appId) return;
    const bundleKey = `${bundle.appId}:${bundle.source ?? 'published'}:${bundle.bundleHash}`;
    if (lastLoadedBundleKeyRef.current === bundleKey) return;
    lastLoadedBundleKeyRef.current = bundleKey;
    postToSandbox({
      channel: 'seed-workbench:load',
      appId: bundle.appId,
      bundleHash: bundle.bundleHash,
      appCss: bundle.appCss,
      source: bundle.source ?? 'published',
      localPrefs: readWorkbenchAppLocalPrefs(bundle.appId),
    });
  }, [sandboxReady, appId, bundle]);

  const visualCanvasSelections = useMemo(
    () => canvasSelections.filter((item) => item.mode !== 'entity'),
    [canvasSelections],
  );
  const hasActiveSelection = Boolean(
    activeSelectionId && visualCanvasSelections.some((item) => item.id === activeSelectionId),
  );
  const effectiveSelectMode = active && selectMode && !hasActiveSelection;

  useEffect(() => {
    if (!sandboxReady) return;
    postToSandbox({
      channel: 'seed-workbench:select-mode',
      enabled: effectiveSelectMode,
    });
  }, [sandboxReady, effectiveSelectMode]);

  useEffect(() => {
    if (!sandboxReady) return;
    if (!active) {
      postToSandbox({
        channel: 'seed-workbench:sync-selections',
        selections: [],
        activeId: null,
      });
      return;
    }
    postToSandbox({
      channel: 'seed-workbench:sync-selections',
      selections: visualCanvasSelections.map((item) => ({
        id: item.id,
        mode: item.mode,
        selector: item.selector,
        label: item.label,
        rect: item.rect,
      })),
      activeId: activeSelectionId,
    });
  }, [sandboxReady, active, visualCanvasSelections, activeSelectionId]);

  useEffect(() => {
    if (!sandboxReady || !active || !focusRequest?.id) return;
    postToSandbox({
      channel: 'seed-workbench:focus-selection',
      id: focusRequest.id,
    });
  }, [sandboxReady, active, focusRequest]);

  useEffect(() => {
    if (!sandboxReady) return;
    postToSandbox({
      channel: 'seed-workbench:ai-activity',
      activity: active && aiActivity ? aiActivity : { active: false, phase: 'idle', label: '' },
    });
  }, [sandboxReady, active, aiActivity]);

  useEffect(() => {
    if (!sandboxReady) return;
    const shortcuts = Object.values(shortcutBindings).filter((item): item is string => typeof item === 'string');
    postToSandbox({
      channel: 'seed-workbench:shortcuts',
      platform: window.motusWindow?.platform,
      shortcuts,
    });
  }, [sandboxReady, shortcutBindings]);

  useEffect(() => {
    if (!sandboxReady || iframeRevealed) return;
    if (!bundle) {
      let raf2 = 0;
      const raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => {
          setIframeRevealed(true);
        });
      });
      return () => {
        window.cancelAnimationFrame(raf1);
        if (raf2) window.cancelAnimationFrame(raf2);
      };
    }
    const timer = window.setTimeout(() => {
      setIframeRevealed(true);
    }, 600);
    return () => window.clearTimeout(timer);
  }, [bundle, iframeRevealed, sandboxReady]);

  const iframeClassName = [
    'h-full min-h-0 w-full flex-1 border-0 bg-[var(--seed-canvas-bg)]',
    reducedMotion ? '' : 'transition-opacity duration-150',
    iframeRevealed ? 'opacity-100' : 'opacity-0',
  ]
    .filter(Boolean)
    .join(' ');

  const closePreviewSession = useCallback(() => {
    const activeSession = previewSessionRef.current;
    if (!activeSession) return;
    for (const pending of pendingPreviewActionCallsRef.current.values()) {
      window.clearTimeout(pending.timer);
      pending.resolve();
    }
    pendingPreviewActionCallsRef.current.clear();
    setPreviewSession(null);
    postToSandbox({
      channel: 'seed-workbench:preview-event',
      sessionId: activeSession.sessionId,
      event: 'closed',
      index: activeSession.currentIndex,
    });
  }, []);

  useEffect(() => {
    return () => {
      for (const pending of pendingPreviewActionCallsRef.current.values()) {
        window.clearTimeout(pending.timer);
      }
      pendingPreviewActionCallsRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (!active && previewSessionRef.current) {
      closePreviewSession();
    }
  }, [active, closePreviewSession]);

  useEffect(() => {
    if (previewSessionRef.current) {
      closePreviewSession();
    }
  }, [appId, closePreviewSession]);

  const resolvePreviewAsset = useCallback(
    async (item: PreviewAssetWireItem): Promise<ResolvedPreviewAsset> => {
      const targetAppId = latestAppId.current;
      if (item.kind === 'blob') {
        return {
          data: item.data,
          mimeType: item.mimeType || 'application/octet-stream',
          filename: item.filename || 'attachment.bin',
          size: item.size,
        };
      }
      if (item.kind === 'file') {
        const raw = (await window.motusSeed.workbenchCall({
          type: 'edge.command',
          appId: targetAppId,
          command: { type: 'files.read', fileId: item.fileId },
        })) as { mime_type?: string; filename?: string; size?: number; data_base64?: string };
        const buffer = decodeBase64ToArrayBuffer(typeof raw?.data_base64 === 'string' ? raw.data_base64 : '');
        return {
          data: buffer,
          mimeType: typeof raw?.mime_type === 'string' && raw.mime_type ? raw.mime_type : item.mimeType || 'application/octet-stream',
          filename: typeof raw?.filename === 'string' && raw.filename ? raw.filename : item.filename || `file-${item.fileId}`,
          size: typeof raw?.size === 'number' && Number.isFinite(raw.size) ? raw.size : buffer.byteLength,
        };
      }
      const rawAsset = (await window.motusSeed.workbenchCall({
        type: 'dataset.asset.read',
        appId: targetAppId,
        datasetId: item.datasetId,
        recordId: item.recordId,
        field: item.field,
      })) as { mime_type?: string; filename?: string; size?: number; data_base64?: string };
      const buffer = decodeBase64ToArrayBuffer(typeof rawAsset?.data_base64 === 'string' ? rawAsset.data_base64 : '');
      return {
        data: buffer,
        mimeType:
          typeof rawAsset?.mime_type === 'string' && rawAsset.mime_type
            ? rawAsset.mime_type
            : item.mimeType || 'application/octet-stream',
        filename:
          typeof rawAsset?.filename === 'string' && rawAsset.filename ? rawAsset.filename : item.filename || item.field,
        size: typeof rawAsset?.size === 'number' && Number.isFinite(rawAsset.size) ? rawAsset.size : buffer.byteLength,
      };
    },
    [],
  );

  const handlePreviewIndexChange = useCallback((nextIndex: number) => {
    const activeSession = previewSessionRef.current;
    if (!activeSession) return;
    setPreviewSession((prev) =>
      prev && prev.sessionId === activeSession.sessionId ? { ...prev, currentIndex: nextIndex } : prev,
    );
    postToSandbox({
      channel: 'seed-workbench:preview-event',
      sessionId: activeSession.sessionId,
      event: 'index_changed',
      index: nextIndex,
    });
  }, []);

  const handlePreviewInvokeAction = useCallback(async (actionId: string, itemIndex: number) => {
    const activeSession = previewSessionRef.current;
    if (!activeSession || !activeSession.hasActionHandler) return;
    const callId = `prv-act-${Date.now()}-${++previewActionSeqRef.current}`;
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          if (pendingPreviewActionCallsRef.current.delete(callId)) {
            reject(new Error(tRef.current('workbench.errors.previewActionTimeout', '附件操作响应超时。')));
          }
        }, 60_000);
        pendingPreviewActionCallsRef.current.set(callId, { resolve, reject, timer });
        postToSandbox({
          channel: 'seed-workbench:preview-event',
          sessionId: activeSession.sessionId,
          event: 'action',
          actionId,
          index: itemIndex,
          callId,
        });
      });
    } catch (err) {
      toast.error(userFacingErrorMessage(err));
    }
  }, []);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-[var(--seed-canvas-bg)]">
      <iframe
        ref={iframeRef}
        title={`Seed Workbench: ${appId}`}
        srcDoc={WORKBENCH_SANDBOX_INDEX_HTML}
        sandbox="allow-scripts allow-forms allow-downloads allow-popups"
        className={iframeClassName}
      />
      {active && onActiveSelectionChange && onUpdateSelectionComment && onRemoveSelection && (
        <WorkbenchCanvasCommentOverlay
          selections={canvasSelections}
          activeSelectionId={activeSelectionId}
          variant={commentOverlayVariant}
          resolvedTheme={resolvedTheme}
          previewScale={previewScale}
          voiceShortcutLabel={voiceShortcutLabel}
          onActiveSelectionChange={onActiveSelectionChange}
          onUpdateComment={onUpdateSelectionComment}
          onRemoveSelection={onRemoveSelection}
        />
      )}
      <WorkbenchAssetPreviewModal
        open={Boolean(previewSession)}
        session={previewSession}
        resolveAsset={resolvePreviewAsset}
        onClose={closePreviewSession}
        onIndexChange={handlePreviewIndexChange}
        onInvokeAction={handlePreviewInvokeAction}
        cMapUrl="seed-workbench://sandbox/runtime/pdf-cmaps/"
        locale={resolvedLocale}
      />
    </div>
  );
}
