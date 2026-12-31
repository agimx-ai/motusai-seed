import {
  getUiLocale,
  normalizeUiLocale,
  onUiLocaleChange,
  SEED_WORKBENCH_LOCALE_EVENT,
  useUiLocale,
} from '../react/i18n/index.js';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { normalizeSeedAgentModels, type SeedAgentModel } from '../agent.js';
import { createUnifiedEdgeClient } from '../edge/client.js';
import { createBridgeTransport } from '../edge/transports.js';
import type {
  EdgeCommand,
  EdgeFilter,
  FilePayloadWire,
  ItemsQuery,
  ItemsQueryResult,
  UploadedFileMeta,
} from '../edge/types.js';
import {
  normalizePreviewActions,
  normalizePreviewBadges,
  normalizePreviewMetadata,
  normalizeWorkbenchAIImageMime,
  normalizeWorkbenchBadgePayload,
  normalizeWorkbenchCopilotConfig,
  normalizeWorkbenchCopilotReferences,
  normalizeWorkbenchCurrentUser,
  normalizeWorkbenchOrgDirectory,
  parseWorkbenchAIImageDataUrl,
  PREVIEW_ASSET_MAX_BLOB_BYTES,
  PREVIEW_ASSET_MAX_ITEMS,
  WORKBENCH_AI_MAX_IMAGE_BASE64_CHARS,
  WORKBENCH_AI_MAX_IMAGE_BYTES,
  WORKBENCH_AI_MAX_IMAGES,
  WORKBENCH_AI_MAX_TOTAL_IMAGE_BASE64_CHARS,
  WORKBENCH_AI_THINKING_LEVELS,
  WORKBENCH_COPILOT_QUOTE_MAX_PROMPT_CHARS,
  type BrowserPlaybookHookRunResult,
  type CloudDataRecord,
  type DatasetAssetResult,
  type DatasetAssetWireResult,
  type DatasetQuery,
  type NormalizedWorkbenchCopilotReference,
  type PreviewAssetAction,
  type PreviewAssetBadge,
  type PreviewAssetHandle,
  type PreviewAssetInput,
  type PreviewAssetMetaItem,
  type PreviewAssetOptions,
  type PreviewAssetWireItem,
  type SeedBrowserPlaybookRunResult,
  type SeedBrowserTableOutput,
  type SeedCapabilityInvokeFn,
  type UseBrowserPlaybookOptions,
  type WorkbenchAIEmbedInput,
  type WorkbenchAIEmbedResult,
  type WorkbenchAIImageInput,
  type WorkbenchAIImageMimeType,
  type WorkbenchAIImageWire,
  type WorkbenchAIObjectResult,
  type WorkbenchAIRerankInput,
  type WorkbenchAIRerankResult,
  type WorkbenchAIRetrievalCatalog,
  type WorkbenchAIRetrievalItemInput,
  type WorkbenchAIRetrievalItemWire,
  type WorkbenchAITextResult,
  type WorkbenchAIThinkingLevel,
  type WorkbenchAIUsage,
  type WorkbenchAudioTranscriptSegment,
  type WorkbenchAudioTranscriptionResult,
  type WorkbenchBadgeInput,
  type WorkbenchBadgeOptions,
  type WorkbenchBridgeRequest,
  type WorkbenchCopilotActionDescriptor,
  type WorkbenchCopilotConfig,
  type WorkbenchCopilotQuoteOptions,
  type WorkbenchCopilotReferenceInput,
  type WorkbenchCurrentUser,
  type WorkbenchDataInvalidationEvent,
  type WorkbenchOpenCopilotOptions,
  type WorkbenchOrgDepartment,
  type WorkbenchOrgDirectory,
  type WorkbenchOrgMember,
  type WorkbenchPreviewHostEvent,
  type WorkbenchVoiceResult,
  type WorkbenchVoiceState,
  type WorkbenchVoiceTranscriptHostEvent,
} from './contracts.js';

const EMPTY_ROWS: readonly never[] = Object.freeze([]);
const EDGE_AUTH_PROBE_COOLDOWN_MS = 5_000;
const EDGE_MAX_BACKOFF_MS = 60_000;
const LOCAL_INVALIDATION_DEBOUNCE_MS = 50;

export type WorkbenchBridgeTransport = (request: WorkbenchBridgeRequest) => Promise<unknown>;

let activeTransport: WorkbenchBridgeTransport | null = null;
let edgeAuthBreaker: { message: string; openedAt: number } | null = null;
const inFlightReadItems = new Map<string, Promise<ItemsQueryResult<unknown>>>();
const sandboxVisibilityListeners = new Set<(visible: boolean) => void>();
const voiceTranscriptListeners = new Set<(event: WorkbenchVoiceTranscriptHostEvent) => void>();
const pendingLocalInvalidations = new Map<
  string,
  { event: WorkbenchDataInvalidationEvent; timer: ReturnType<typeof setTimeout> }
>();

function readCurrentSandboxVisibility(): boolean {
  if (typeof window === 'undefined') return true;
  const hostVisible = (window as Window & { __seedWorkbenchVisible?: unknown }).__seedWorkbenchVisible !== false;
  const docVisible = typeof document === 'undefined' || document.visibilityState !== 'hidden';
  return hostVisible && docVisible;
}

let currentSandboxVisible = readCurrentSandboxVisibility();

function notifySandboxVisibilityChange(): void {
  const next = readCurrentSandboxVisibility();
  if (next === currentSandboxVisible) return;
  currentSandboxVisible = next;
  for (const listener of sandboxVisibilityListeners) {
    try {
      listener(next);
    } catch {
      // Ignore listener failures.
    }
  }
}

function isDeterministicAuthError(cause: unknown): boolean {
  if (cause && typeof cause === 'object') {
    const code = (cause as { code?: unknown }).code;
    if (code === 'unauthorized' || code === 'not_connected') return true;
  }
  const msg = cause instanceof Error ? cause.message : String(cause ?? '');
  return /\b(?:unauthorized|not_connected)\b|session expired|not connected|未连接|会话已过期|请重新连接/i.test(msg);
}

let cachedCurrentUser: { resolved: true; value: WorkbenchCurrentUser | null } | null = null;
let inFlightCurrentUser: Promise<WorkbenchCurrentUser | null> | null = null;
let cachedOrgDirectory: { resolved: true; value: WorkbenchOrgDirectory | null } | null = null;
let inFlightOrgDirectory: Promise<WorkbenchOrgDirectory | null> | null = null;
let cachedWorkbenchModels: { resolved: true; value: SeedAgentModel[] } | null = null;
let inFlightWorkbenchModels: Promise<SeedAgentModel[]> | null = null;

export function resetWorkbenchSdkRuntimeStateForTest(): void {
  edgeAuthBreaker = null;
  inFlightReadItems.clear();
  cachedCurrentUser = null;
  inFlightCurrentUser = null;
  cachedOrgDirectory = null;
  inFlightOrgDirectory = null;
  cachedWorkbenchModels = null;
  inFlightWorkbenchModels = null;
  for (const entry of pendingLocalInvalidations.values()) clearTimeout(entry.timer);
  pendingLocalInvalidations.clear();
  for (const session of activePreviewSessions.values()) {
    session.resolveClosed();
  }
  activePreviewSessions.clear();
  registeredCopilotConfig = null;
  currentSandboxVisible = readCurrentSandboxVisibility();
}

export function setWorkbenchBridgeTransport(transport: WorkbenchBridgeTransport | null): void {
  activeTransport = transport;
  edgeAuthBreaker = null;
  inFlightReadItems.clear();
  cachedCurrentUser = null;
  inFlightCurrentUser = null;
  cachedOrgDirectory = null;
  inFlightOrgDirectory = null;
  cachedWorkbenchModels = null;
  inFlightWorkbenchModels = null;
}

type RegisteredCopilotAction = {
  descriptor: WorkbenchCopilotActionDescriptor;
  handlerRef: { current: (args: Record<string, unknown>) => unknown | Promise<unknown> };
};

const registeredActions = new Map<string, RegisteredCopilotAction>();
const registeredContexts = new Map<string, unknown>();
let registeredCopilotConfig: WorkbenchCopilotConfig | null = null;
const dataInvalidationListeners = new Set<(event: WorkbenchDataInvalidationEvent) => void>();
let copilotSyncTimer: ReturnType<typeof setTimeout> | null = null;
let messageBridgeInstalled = false;

type ActivePreviewSession = {
  sessionId: string;
  items: PreviewAssetInput[];
  options: PreviewAssetOptions;
  currentIndex: number;
  closed: Promise<void>;
  resolveClosed: () => void;
};

const activePreviewSessions = new Map<string, ActivePreviewSession>();
let previewSessionSeq = 0;

function handlePreviewHostEvent(data: WorkbenchPreviewHostEvent): void {
  const sessionId = typeof data.sessionId === 'string' ? data.sessionId : '';
  const session = activePreviewSessions.get(sessionId);
  if (!session) return;

  const index =
    typeof data.index === 'number' && Number.isFinite(data.index)
      ? Math.max(0, Math.min(session.items.length - 1, Math.floor(data.index)))
      : session.currentIndex;

  if (data.event === 'index_changed') {
    session.currentIndex = index;
    try {
      session.options.onIndexChange?.(index);
    } catch {
      // Ignore listener failure
    }
    return;
  }

  if (data.event === 'closed') {
    activePreviewSessions.delete(sessionId);
    try {
      session.options.onClose?.();
    } catch {
      // Ignore listener failure
    }
    session.resolveClosed();
    return;
  }

  if (data.event === 'action' && typeof data.callId === 'string' && typeof data.actionId === 'string') {
    const callId = data.callId;
    const actionId = data.actionId;
    const item = session.items[index] ?? session.items[0]!;
    const close = async () => {
      await invokeWorkbenchBridge({ type: 'ui.preview_asset.control', sessionId, action: 'close' });
    };
    const setIndex = async (nextIndex: number) => {
      await invokeWorkbenchBridge({ type: 'ui.preview_asset.control', sessionId, action: 'set_index', index: nextIndex });
    };

    Promise.resolve()
      .then(() => session.options.onAction?.(actionId, { index, item, close, setIndex }))
      .then(() =>
        invokeWorkbenchBridge({
          type: 'ui.preview_asset.action_result',
          sessionId,
          callId,
          ok: true,
        }),
      )
      .catch((cause) =>
        invokeWorkbenchBridge({
          type: 'ui.preview_asset.action_result',
          sessionId,
          callId,
          ok: false,
          error: cause instanceof Error ? cause.message : String(cause),
        }),
      )
      .catch(() => undefined);
  }
}

function postToHost(payload: Record<string, unknown>): void {
  if (typeof window === 'undefined' || !window.parent || window.parent === window) return;
  window.parent.postMessage(payload, '*');
}

function emitCopilotSyncNow(): void {
  postToHost({
    channel: 'seed-workbench:copilot-sync',
    actions: Array.from(registeredActions.values()).map((entry) => entry.descriptor),
    context: Object.fromEntries(registeredContexts.entries()),
    copilot: registeredCopilotConfig,
  });
}

function scheduleCopilotSync(): void {
  if (typeof window === 'undefined' || !window.parent || window.parent === window) return;
  if (copilotSyncTimer !== null) clearTimeout(copilotSyncTimer);
  copilotSyncTimer = setTimeout(() => {
    copilotSyncTimer = null;
    emitCopilotSyncNow();
  }, 80);
}

const pendingBridgeRequests = new Map<string, { resolve(value: unknown): void; reject(error: Error): void }>();

function emitLocalInvalidation(event: WorkbenchDataInvalidationEvent): void {
  for (const listener of dataInvalidationListeners) {
    try {
      listener(event);
    } catch {
      // Ignore individual listener failures.
    }
  }
}

function scheduleLocalInvalidation(
  event: WorkbenchDataInvalidationEvent,
  delayMs = LOCAL_INVALIDATION_DEBOUNCE_MS,
): void {
  const key = `${event.scope}:${event.target ?? '*'}`;
  const prev = pendingLocalInvalidations.get(key);
  if (prev) clearTimeout(prev.timer);
  const timer = setTimeout(() => {
    pendingLocalInvalidations.delete(key);
    emitLocalInvalidation(event);
  }, delayMs);
  pendingLocalInvalidations.set(key, { event, timer });
}

function ensureSandboxMessageListener(): void {
  if (messageBridgeInstalled || typeof window === 'undefined') return;
  messageBridgeInstalled = true;
  currentSandboxVisible = readCurrentSandboxVisibility();
  window.addEventListener('seed-workbench:visibility-change', notifySandboxVisibilityChange);
  window.addEventListener('seed-workbench:preview-event', (event: Event) => {
    const detail = (event as CustomEvent<WorkbenchPreviewHostEvent>).detail;
    if (detail && typeof detail === 'object' && detail.channel === 'seed-workbench:preview-event') {
      handlePreviewHostEvent(detail);
    }
  });
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', notifySandboxVisibilityChange);
  }
  window.addEventListener('message', (event: MessageEvent) => {
    const data = event.data as Record<string, unknown> | undefined;
    if (!data || typeof data !== 'object') return;
    const channel = data.channel;

    if (channel === 'seed-workbench:preview-event' && !data.bridgeToken) {
      handlePreviewHostEvent(data as unknown as WorkbenchPreviewHostEvent);
      return;
    }

    if (channel === 'seed-workbench:voice-transcript' && !data.bridgeToken && typeof data.sessionId === 'string') {
      const voiceEvent: WorkbenchVoiceTranscriptHostEvent = {
        channel: 'seed-workbench:voice-transcript',
        sessionId: data.sessionId,
        text: typeof data.text === 'string' ? data.text : '',
        confirmedText: typeof data.confirmedText === 'string' ? data.confirmedText : '',
        ...(typeof data.delta === 'string' ? { delta: data.delta } : {}),
        interimText: typeof data.interimText === 'string' ? data.interimText : '',
      };
      for (const listener of voiceTranscriptListeners) {
        try {
          listener(voiceEvent);
        } catch {
          // Ignore individual voice listener errors.
        }
      }
      return;
    }

    if (channel === 'seed-workbench:rpc-response' && typeof data.requestId === 'string') {
      const waiter = pendingBridgeRequests.get(data.requestId);
      if (!waiter) return;
      pendingBridgeRequests.delete(data.requestId);
      if (data.ok) waiter.resolve(data.result);
      else waiter.reject(new Error(typeof data.error === 'string' ? data.error : 'Workbench bridge request failed.'));
      return;
    }

    if (channel === 'seed-workbench:locale' && typeof data.locale === 'string') {
      const next = normalizeUiLocale(data.locale);
      if (typeof document !== 'undefined' && document.documentElement.getAttribute('lang') !== next) {
        document.documentElement.setAttribute('lang', next);
      }
      window.dispatchEvent(new CustomEvent(SEED_WORKBENCH_LOCALE_EVENT, { detail: { locale: next } }));
      return;
    }

    if (channel === 'seed-workbench:copilot-sync-request') {
      emitCopilotSyncNow();
      return;
    }

    if (channel === 'seed-workbench:data-invalidated') {
      const scope =
        data.scope === 'collection' ||
        data.scope === 'db' ||
        data.scope === 'kv' ||
        data.scope === 'cloud' ||
        data.scope === 'all'
          ? data.scope
          : 'all';
      const target = typeof data.target === 'string' && data.target ? data.target : undefined;
      emitLocalInvalidation({ scope, ...(target ? { target } : {}) });
      return;
    }

    if (channel === 'seed-workbench:copilot-action-invoke' && typeof data.requestId === 'string') {
      const requestId = data.requestId;
      const name = typeof data.name === 'string' ? data.name : '';
      const args =
        data.args && typeof data.args === 'object' && !Array.isArray(data.args)
          ? (data.args as Record<string, unknown>)
          : {};
      const registered = registeredActions.get(name);
      if (!registered) {
        postToHost({
          channel: 'seed-workbench:copilot-action-result',
          requestId,
          ok: false,
          error: `Action is not registered in this micro-app: ${name || '(empty)'}`,
        });
        return;
      }
      Promise.resolve()
        .then(() => registered.handlerRef.current(args))
        .then((result) => {
          postToHost({
            channel: 'seed-workbench:copilot-action-result',
            requestId,
            ok: true,
            result: result ?? { ok: true },
          });
        })
        .catch((cause) => {
          postToHost({
            channel: 'seed-workbench:copilot-action-result',
            requestId,
            ok: false,
            error: cause instanceof Error ? cause.message : String(cause),
          });
        });
    }
  });
}

const WORKBENCH_BRIDGE_DEFAULT_TIMEOUT_MS = 60_000;
const WORKBENCH_BRIDGE_AI_TIMEOUT_MS = 180_000;

export function resolveWorkbenchBridgeTimeoutMs(request: WorkbenchBridgeRequest): number {
  if (
    request.type === 'ai.generateObject' ||
    request.type === 'ai.generateText' ||
    request.type === 'ai.embed' ||
    request.type === 'ai.rerank'
  ) {
    return WORKBENCH_BRIDGE_AI_TIMEOUT_MS;
  }
  return WORKBENCH_BRIDGE_DEFAULT_TIMEOUT_MS;
}

function defaultWindowBridgeTransport(): WorkbenchBridgeTransport {
  let seq = 0;

  return (request: WorkbenchBridgeRequest) => {
    if (typeof window === 'undefined' || !window.parent || window.parent === window) {
      return Promise.reject(new Error('Workbench sandbox bridge is unavailable outside the sandbox iframe.'));
    }
    ensureSandboxMessageListener();
    const requestId = `wb-${Date.now()}-${++seq}`;
    const timeoutMs = resolveWorkbenchBridgeTimeoutMs(request);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (pendingBridgeRequests.delete(requestId)) reject(new Error(`Workbench bridge timeout: ${request.type}`));
      }, timeoutMs);
      pendingBridgeRequests.set(requestId, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      window.parent.postMessage({ channel: 'seed-workbench:rpc-request', requestId, request }, '*');
    });
  };
}

let cachedDefaultTransport: WorkbenchBridgeTransport | null = null;

export function invokeWorkbenchBridge<T = unknown>(request: WorkbenchBridgeRequest): Promise<T> {
  const transport = activeTransport ?? (cachedDefaultTransport ??= defaultWindowBridgeTransport());
  return transport(request) as Promise<T>;
}

/**
 * Composable Directus-style Edge SDK client wired automatically to the active workbench host bridge.
 */
export const edge = createUnifiedEdgeClient(
  createBridgeTransport(
    (command: EdgeCommand) => invokeWorkbenchBridge({ type: 'edge.command', command }),
    (target, onEvent) => {
      ensureSandboxMessageListener();
      const listener = (evt: WorkbenchDataInvalidationEvent) => {
        if (evt.scope === 'all') {
          onEvent({ type: 'all' });
          return;
        }
        if (evt.scope === 'collection' || evt.scope === 'cloud' || evt.scope === 'db') {
          if (
            !target.collections ||
            target.collections.length === 0 ||
            !evt.target ||
            target.collections.some(
              (c) => c === evt.target || evt.target?.endsWith(`.${c}`) || c.endsWith(`.${evt.target}`),
            )
          ) {
            onEvent({ type: 'collection.changed', collection_key: evt.target });
          }
        }
      };
      dataInvalidationListeners.add(listener);
      return () => {
        dataInvalidationListeners.delete(listener);
      };
    },
  ),
);

export const toast = {
  info: (message: string) => void invokeWorkbenchBridge({ type: 'ui.toast', tone: 'info', message }).catch(() => undefined),
  success: (message: string) =>
    void invokeWorkbenchBridge({ type: 'ui.toast', tone: 'success', message }).catch(() => undefined),
  warning: (message: string) =>
    void invokeWorkbenchBridge({ type: 'ui.toast', tone: 'warning', message }).catch(() => undefined),
  error: (message: string) =>
    void invokeWorkbenchBridge({ type: 'ui.toast', tone: 'error', message }).catch(() => undefined),
};

/**
 * Set or update the badge displayed on this workbench's sidebar icon.
 * Passing `0`, negative numbers, `null`, or `undefined` (without `dot: true`) clears the badge.
 */
export function setWorkbenchBadge(input: WorkbenchBadgeInput, options?: WorkbenchBadgeOptions): void {
  const payload = normalizeWorkbenchBadgePayload(input, options);
  void invokeWorkbenchBridge({
    type: 'ui.badge',
    count: payload.count,
    dot: payload.dot,
    tone: payload.tone,
    autoClearOnFocus: payload.autoClearOnFocus,
  }).catch(() => undefined);
}

/** Clear any active badge from this workbench's sidebar icon. */
export function clearWorkbenchBadge(): void {
  void invokeWorkbenchBridge({ type: 'ui.badge', count: 0, dot: false }).catch(() => undefined);
}

/** Declaratively synchronize this workbench's sidebar icon badge with React state and clear on unmount. */
export function useWorkbenchBadge(input: WorkbenchBadgeInput, options?: WorkbenchBadgeOptions): void {
  const { count, dot, tone, autoClearOnFocus } = normalizeWorkbenchBadgePayload(input, options);

  useEffect(() => {
    void invokeWorkbenchBridge({
      type: 'ui.badge',
      count,
      dot,
      tone,
      autoClearOnFocus,
    }).catch(() => undefined);
  }, [count, dot, tone, autoClearOnFocus]);

  useEffect(() => {
    return () => {
      clearWorkbenchBadge();
    };
  }, []);
}

function matchesCollectionTarget(target: string | undefined, collection: string): boolean {
  if (!target) return true;
  if (target === collection) return true;
  const targetShort = target.includes('.') ? target.slice(target.indexOf('.') + 1) : target;
  const colShort = collection.includes('.') ? collection.slice(collection.indexOf('.') + 1) : collection;
  return targetShort === colShort;
}

function useSandboxVisible(): boolean {
  const [visible, setVisible] = useState<boolean>(() => {
    ensureSandboxMessageListener();
    return readCurrentSandboxVisibility();
  });

  useEffect(() => {
    ensureSandboxMessageListener();
    const sync = (next: boolean) => setVisible(next);
    setVisible(readCurrentSandboxVisibility());
    sandboxVisibilityListeners.add(sync);
    return () => {
      sandboxVisibilityListeners.delete(sync);
    };
  }, []);

  return visible;
}

/**
 * Primary read/query hook for BOTH read-only external enterprise datasets and read/write
 * Edge Managed Collections.
 */
export function useItems<TRow extends object = Record<string, unknown>>(
  collection: string,
  query: ItemsQuery = {},
  options: { enabled?: boolean; realtime?: boolean; refreshSeconds?: number } = {},
) {
  const [data, setData] = useState<ItemsQueryResult<TRow> | null>(null);
  const [loading, setLoading] = useState(options.enabled !== false && Boolean(collection));
  const [error, setError] = useState<string | null>(null);
  const querySig = JSON.stringify({ collection, query });
  const versionRef = useRef(0);
  const failureCountRef = useRef(0);
  const dirtyWhileHiddenRef = useRef(false);
  const visible = useSandboxVisible();

  const executeFetch = useCallback(
    async (trigger: 'effect' | 'interval' | 'invalidation' | 'manual' | 'visibility') => {
      if (options.enabled === false || !collection) return;
      if (edgeAuthBreaker) {
        const allowProbe =
          trigger === 'manual' ||
          ((trigger === 'invalidation' || trigger === 'visibility') &&
            Date.now() - edgeAuthBreaker.openedAt >= EDGE_AUTH_PROBE_COOLDOWN_MS);
        if (!allowProbe) {
          setError(edgeAuthBreaker.message);
          setLoading(false);
          return;
        }
      }
      const version = ++versionRef.current;
      setLoading(true);
      setError(null);
      try {
        let req = trigger === 'manual' ? undefined : inFlightReadItems.get(querySig);
        if (!req) {
          req = edge.readItems<unknown>(collection, query);
          inFlightReadItems.set(querySig, req);
          void req
            .finally(() => {
              if (inFlightReadItems.get(querySig) === req) {
                inFlightReadItems.delete(querySig);
              }
            })
            .catch(() => undefined);
        }
        const result = (await req) as ItemsQueryResult<TRow>;
        failureCountRef.current = 0;
        edgeAuthBreaker = null;
        dirtyWhileHiddenRef.current = false;
        if (version === versionRef.current) setData(result);
      } catch (cause) {
        const msg = cause instanceof Error ? cause.message : String(cause);
        if (isDeterministicAuthError(cause)) {
          edgeAuthBreaker = { message: msg, openedAt: Date.now() };
        } else {
          failureCountRef.current += 1;
        }
        if (version === versionRef.current) {
          setError(msg);
        }
      } finally {
        if (version === versionRef.current) setLoading(false);
      }
    },
    [collection, options.enabled, querySig],
  );

  const refetch = useCallback(() => executeFetch('manual'), [executeFetch]);

  useEffect(() => {
    void executeFetch('effect');
  }, [executeFetch]);

  useEffect(() => {
    if (options.enabled === false || options.realtime === false || !collection) return;
    const listener = (evt: WorkbenchDataInvalidationEvent) => {
      if (
        evt.scope === 'all' ||
        ((evt.scope === 'collection' || evt.scope === 'cloud' || evt.scope === 'db') &&
          matchesCollectionTarget(evt.target, collection))
      ) {
        if (!readCurrentSandboxVisibility()) {
          dirtyWhileHiddenRef.current = true;
          return;
        }
        void executeFetch('invalidation');
      }
    };
    dataInvalidationListeners.add(listener);
    return () => {
      dataInvalidationListeners.delete(listener);
    };
  }, [collection, options.enabled, options.realtime, executeFetch]);

  const prevVisibleRef = useRef(visible);
  useEffect(() => {
    const wasVisible = prevVisibleRef.current;
    prevVisibleRef.current = visible;
    if (visible && !wasVisible && dirtyWhileHiddenRef.current) {
      dirtyWhileHiddenRef.current = false;
      void executeFetch('visibility');
    }
  }, [visible, executeFetch]);

  useEffect(() => {
    if (!visible || !options.refreshSeconds || options.refreshSeconds < 2 || options.enabled === false) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleNext = () => {
      if (cancelled) return;
      const baseMs = options.refreshSeconds! * 1000;
      const delayMs =
        failureCountRef.current > 0
          ? Math.min(EDGE_MAX_BACKOFF_MS, baseMs * 2 ** Math.min(failureCountRef.current, 4))
          : baseMs;
      timer = setTimeout(() => {
        void executeFetch('interval').finally(() => {
          scheduleNext();
        });
      }, delayMs);
    };
    scheduleNext();
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [visible, options.enabled, options.refreshSeconds, executeFetch]);

  return {
    data,
    rows: (data?.rows ?? EMPTY_ROWS) as TRow[],
    total: data?.total ?? null,
    hasMore: Boolean(data?.has_more),
    nextCursor: data?.next_cursor ?? null,
    readOnly: Boolean(data?.read_only),
    loading,
    error,
    refetch,
  };
}

/**
 * Primary mutation hook for Edge Managed Collections (auto-invalidates matching `useItems`).
 */
export function useItemMutation<TRow extends object = Record<string, unknown>>(
  collection: string,
) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async <T>(work: () => Promise<T>): Promise<T> => {
      setBusy(true);
      setError(null);
      try {
        const res = await work();
        scheduleLocalInvalidation({ scope: 'collection', target: collection });
        return res;
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [collection],
  );

  const create = useCallback(
    (item: Partial<TRow>) =>
      run(async () => {
        const res = await edge.createItem<TRow>(collection, item as Record<string, unknown>);
        return res.rows[0]!;
      }),
    [collection, run],
  );

  const upsertMany = useCallback(
    (rows: Array<Partial<TRow>>, opts?: { upsertOn?: string[] }) =>
      run(() => edge.upsertItems<TRow>(collection, rows as Array<Record<string, unknown>>, opts?.upsertOn)),
    [collection, run],
  );

  const update = useCallback(
    (id: string | number, patch: Partial<TRow>, expectedVersion?: number) =>
      run(() => edge.updateItem<TRow>(collection, String(id), patch as Record<string, unknown>, expectedVersion)),
    [collection, run],
  );

  const remove = useCallback(
    (id: string | number, hard = false) =>
      run(() => edge.deleteItem(collection, String(id), hard)),
    [collection, run],
  );

  return useMemo(
    () => ({ create, upsertMany, update, remove, busy, error }),
    [create, upsertMany, update, remove, busy, error],
  );
}

/**
 * Executes an Edge Cloud Function (`endpoint` / `sync` or `async` background task)
 * with automatic progress polling, cancellation, and post-commit cache invalidation.
 */
export function useFunction<
  TInput extends object = Record<string, unknown>,
  TOutput = unknown,
>(functionKey: string, defaultAction?: string) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [progressMessage, setProgressMessage] = useState('');
  const [runId, setRunId] = useState<string | null>(null);
  const [data, setData] = useState<TOutput | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const activeRunIdRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const cancel = useCallback(async () => {
    const id = activeRunIdRef.current;
    if (!id) return;
    await edge.functions.cancelRun(id);
  }, []);

  const run = useCallback(
    async (
      input: TInput = {} as TInput,
      opts?: { action?: string; async?: boolean; lockKey?: string; pollIntervalMs?: number },
    ): Promise<TOutput> => {
      if (mountedRef.current) {
        setBusy(true);
        setError(null);
        setProgress(0);
        setProgressMessage('');
      }
      try {
        const res = await edge.functions.invoke<TOutput>(functionKey, {
          action: opts?.action ?? defaultAction,
          input: input as Record<string, unknown>,
          async: opts?.async,
          lockKey: opts?.lockKey,
        });
        if (!res || typeof res !== 'object') {
          throw new Error('云函数调用未返回有效响应，请确认 Edge 插件已更新并正常连接。');
        }
        activeRunIdRef.current = res.run_id ?? null;
        if (mountedRef.current) {
          setRunId(res.run_id ?? null);
          if (typeof res.progress_pct === 'number') setProgress(res.progress_pct);
          if (typeof res.progress_message === 'string') setProgressMessage(res.progress_message);
        }

        if (res.status !== 'running') {
          const out = (res.output ?? null) as TOutput;
          if (mountedRef.current) {
            setData(out);
            setProgress(100);
          }
          emitLocalInvalidation({ scope: 'all' });
          return out;
        }

        const pollMs = Math.max(250, opts?.pollIntervalMs ?? 800);
        while (mountedRef.current) {
          await new Promise((resolve) => setTimeout(resolve, pollMs));
          if (!mountedRef.current) {
            throw new Error('Function wait cancelled on unmount');
          }
          const detail = await edge.functions.getRun<TOutput>(res.run_id);
          const runRecord = detail.run;
          if (mountedRef.current) {
            setProgress(runRecord.progress_pct ?? 0);
            setProgressMessage(runRecord.progress_message ?? '');
          }
          if (runRecord.status === 'succeeded') {
            const out = (runRecord.output_json ?? null) as TOutput;
            if (mountedRef.current) {
              setData(out);
              setProgress(100);
            }
            emitLocalInvalidation({ scope: 'all' });
            return out;
          }
          if (runRecord.status === 'failed' || runRecord.status === 'cancelled') {
            const msg = runRecord.error_message || `Function ${runRecord.status}`;
            throw new Error(msg);
          }
        }
        throw new Error('Function wait cancelled on unmount');
      } catch (cause) {
        if (mountedRef.current) {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
        throw cause;
      } finally {
        activeRunIdRef.current = null;
        if (mountedRef.current) {
          setBusy(false);
        }
      }
    },
    [functionKey, defaultAction],
  );

  return useMemo(
    () => ({ run, cancel, busy, progress, progressMessage, runId, data, error }),
    [run, cancel, busy, progress, progressMessage, runId, data, error],
  );
}

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

/**
 * Uploads binary attachments directly into Edge Managed File Storage (Local volume / S3).
 */
export function useFileUpload() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const upload = useCallback(
    async (file: File, meta?: { collection?: string; itemId?: string }): Promise<UploadedFileMeta> => {
      setBusy(true);
      setError(null);
      try {
        const ab = await file.arrayBuffer();
        return await edge.files.upload({
          filename: file.name || 'file.bin',
          mimeType: file.type || 'application/octet-stream',
          dataBase64: arrayBufferToBase64(ab),
          ...(meta?.collection ? { collection: meta.collection } : {}),
          ...(meta?.itemId ? { itemId: meta.itemId } : {}),
        });
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : String(cause));
        throw cause;
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  return { upload, busy, error };
}

function decodeWireAssetBytes(wire: DatasetAssetWireResult | FilePayloadWire): ArrayBuffer {
  if (wire.data instanceof ArrayBuffer || Object.prototype.toString.call(wire.data) === '[object ArrayBuffer]') {
    return wire.data as ArrayBuffer;
  }
  if (ArrayBuffer.isView(wire.data)) {
    const view = new Uint8Array(wire.data.buffer, wire.data.byteOffset, wire.data.byteLength);
    return view.slice().buffer;
  }
  if (typeof wire.data_base64 === 'string' && wire.data_base64.length > 0 && typeof atob === 'function') {
    const bin = atob(wire.data_base64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      out[i] = bin.charCodeAt(i);
    }
    return out.buffer;
  }
  throw new Error('Workbench bridge returned an empty asset payload.');
}

export async function fetchDatasetAsset(
  datasetId: string,
  recordId: string | number,
  field: string,
): Promise<DatasetAssetResult> {
  const wire = await invokeWorkbenchBridge<DatasetAssetWireResult>({
    type: 'dataset.asset.read',
    datasetId,
    recordId,
    field,
  });
  const mimeType = typeof wire.mime_type === 'string' && wire.mime_type ? wire.mime_type : 'application/octet-stream';
  const bytes = decodeWireAssetBytes(wire);
  const blob = new Blob([bytes], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const filename = typeof wire.filename === 'string' && wire.filename ? wire.filename : field;
  const size = typeof wire.size === 'number' && Number.isFinite(wire.size) ? wire.size : blob.size;
  return { blob, url, mimeType, filename, size, revoke: () => URL.revokeObjectURL(url) };
}

export type AssetRef =
  | { kind: 'file'; fileId: string }
  | { kind?: 'dataset'; datasetId: string; recordId: string | number; field: string };

/**
 * Loads either a Managed File (`{ kind: 'file', fileId }`) or an external read-only dataset asset.
 */
export function useAsset(ref: AssetRef | null | undefined, options: { enabled?: boolean } = {}) {
  const refKey = ref ? JSON.stringify(ref) : '';
  const isEnabled = options.enabled !== false && Boolean(ref);
  const [asset, setAsset] = useState<DatasetAssetResult | null>(null);
  const [loading, setLoading] = useState(isEnabled);
  const [error, setError] = useState<string | null>(null);
  const versionRef = useRef(0);
  const activeUrlRef = useRef<string | null>(null);

  const revokeActiveUrl = useCallback(() => {
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
      activeUrlRef.current = null;
    }
  }, []);

  const refetch = useCallback(async () => {
    const version = ++versionRef.current;
    if (!isEnabled || !ref) {
      revokeActiveUrl();
      setAsset(null);
      setLoading(false);
      setError(null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      let next: DatasetAssetResult;
      if (ref.kind === 'file') {
        const wire = await edge.files.read(ref.fileId);
        const mimeType = wire.mime_type || 'application/octet-stream';
        const blob = new Blob([decodeWireAssetBytes(wire)], { type: mimeType });
        const url = URL.createObjectURL(blob);
        next = {
          blob,
          url,
          mimeType,
          filename: wire.filename || 'file',
          size: wire.size || blob.size,
          revoke: () => URL.revokeObjectURL(url),
        };
      } else {
        next = await fetchDatasetAsset(ref.datasetId, ref.recordId, ref.field);
      }
      if (version !== versionRef.current) {
        next.revoke();
        return;
      }
      revokeActiveUrl();
      activeUrlRef.current = next.url;
      setAsset(next);
    } catch (cause) {
      if (version === versionRef.current) {
        revokeActiveUrl();
        setAsset(null);
        setError(cause instanceof Error ? cause.message : String(cause));
      }
    } finally {
      if (version === versionRef.current) setLoading(false);
    }
  }, [isEnabled, refKey, revokeActiveUrl]);

  useEffect(() => {
    void refetch();
    return () => {
      versionRef.current += 1;
      revokeActiveUrl();
    };
  }, [refetch, revokeActiveUrl]);

  return {
    url: asset?.url ?? null,
    blob: asset?.blob ?? null,
    mimeType: asset?.mimeType ?? null,
    filename: asset?.filename ?? null,
    size: asset?.size ?? 0,
    loading,
    error,
    refetch,
  };
}

/**
 * Browser-local UI preference hook (pure UI filters/layout only; NEVER business persistence).
 */
export function useLocalPref<T>(key: string, initialValue: T): [T, (next: T) => void] {
  const storageKey = `seed_wb_pref:${key}`;
  const [value, setValue] = useState<T>(() => {
    if (typeof window === 'undefined') return initialValue;
    try {
      const raw = window.localStorage.getItem(storageKey);
      return raw !== null ? (JSON.parse(raw) as T) : initialValue;
    } catch {
      return initialValue;
    }
  });

  const update = useCallback(
    (next: T) => {
      setValue(next);
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(storageKey, JSON.stringify(next));
        } catch {
          // Ignore storage quota errors for pure UI prefs.
        }
      }
    },
    [storageKey],
  );

  return [value, update];
}

// ============================================================================
// Hidden Runtime-Only Aliases for Legacy Pre-Edge-Managed-Collections Code
// NOT exposed in WORKBENCH_SDK_DTS or Agent prompts (0 SQLite dependencies).
// ============================================================================

export type TableQueryOptions = {
  where?: Record<string, unknown>;
  orderBy?: string;
  desc?: boolean;
  limit?: number;
  enabled?: boolean;
};

/** @internal Legacy runtime alias — redirects to Edge Managed Collections via `useItems`. */
export function useTableQuery<TRow extends object = Record<string, unknown>>(
  table: string,
  options: TableQueryOptions = {},
) {
  const filters: EdgeFilter[] | undefined = options.where
    ? Object.entries(options.where).map(([field, value]) => ({ field, op: 'eq' as const, value }))
    : undefined;
  const res = useItems<TRow>(
    table,
    {
      ...(filters ? { filters } : {}),
      ...(options.orderBy ? { sort: [{ field: options.orderBy, dir: options.desc ? 'desc' : 'asc' }] } : {}),
      ...(options.limit !== undefined ? { limit: options.limit } : {}),
    },
    { enabled: options.enabled },
  );
  return { rows: res.rows, loading: res.loading, error: res.error, refetch: res.refetch };
}

/** @internal Legacy runtime alias — redirects to Edge Managed Collections via `useItemMutation`. */
export function useTableMutation<TRow extends object = Record<string, unknown>>(table: string) {
  const mut = useItemMutation<TRow>(table);
  const insert = useCallback(
    async (row: Partial<TRow>) => ({ row: await mut.create(row) }),
    [mut.create],
  );
  const update = useCallback(
    async (id: string | number, patch: Partial<TRow>) => ({ row: await mut.update(id, patch) }),
    [mut.update],
  );
  const remove = useCallback(
    async (id: string | number) => {
      const r = await mut.remove(id);
      return { deleted: Boolean(r?.deleted) };
    },
    [mut.remove],
  );
  return useMemo(
    () => ({ insert, update, remove, busy: mut.busy, error: mut.error }),
    [insert, update, remove, mut.busy, mut.error],
  );
}

/** @internal Legacy runtime alias — redirects to `useItems`. */
export function useDatasetQuery<TRow extends object = Record<string, unknown>>(
  datasetId: string,
  query: Partial<DatasetQuery> = {},
  options: { enabled?: boolean; refreshSeconds?: number } = {},
) {
  const res = useItems<TRow>(datasetId, query as ItemsQuery, { ...options, realtime: false });
  const data = useMemo(
    () =>
      res.data
        ? {
            dataset_id: res.data.collection,
            rows: res.data.rows,
            total: res.data.total,
            has_more: res.data.has_more,
            next_cursor: res.data.next_cursor,
            page: res.data.page,
            page_size: res.data.page_size,
            cache_policy: { kind: 'no_store' as const },
            fetched_at: res.data.fetched_at,
            source: 'live' as const,
          }
        : null,
    [res.data],
  );
  return {
    data,
    rows: res.rows,
    total: res.total ?? 0,
    loading: res.loading,
    error: res.error,
    refetch: res.refetch,
  };
}

/** @internal Legacy runtime alias — redirects to `useAsset`. */
export function useDatasetAsset(
  datasetId: string,
  recordId: string | number | null | undefined,
  field: string,
  options: { enabled?: boolean } = {},
) {
  const valid =
    typeof recordId === 'number'
      ? Number.isFinite(recordId)
      : typeof recordId === 'string' && recordId.trim().length > 0;
  return useAsset(
    valid && datasetId && field ? { kind: 'dataset', datasetId, recordId: recordId!, field } : null,
    options,
  );
}

/** @internal Legacy runtime alias — redirects to `useItems` + `useItemMutation`. */
export function useCloudCollection<TData extends object = Record<string, unknown>>(
  collection: string,
  options: { enabled?: boolean; refreshSeconds?: number; limit?: number } = {},
) {
  const res = useItems<Record<string, unknown>>(
    collection,
    { ...(options.limit !== undefined ? { limit: options.limit } : {}) },
    options,
  );
  const mut = useItemMutation<Record<string, unknown>>(collection);
  const records = useMemo<Array<CloudDataRecord<TData>>>(
    () =>
      res.rows.map((r) => ({
        id: String(r.id ?? ''),
        collection,
        record_key: String(r.id ?? ''),
        data: r as unknown as TData,
        version: Number(r._version ?? 1),
        space_revision: Number(r._version ?? 1),
        updated_at: typeof r.updated_at === 'string' ? r.updated_at : undefined,
      })),
    [res.rows, collection],
  );
  const revision = useMemo(() => records.reduce((m, r) => Math.max(m, r.version), 0), [records]);
  return {
    records,
    revision,
    dataAccess: (res.readOnly ? 'read' : 'read_write') as 'read' | 'read_write',
    loading: res.loading,
    busy: mut.busy,
    error: res.error ?? mut.error,
    refetch: res.refetch,
    upsert: async (recordKey: string, data: TData, expectedVersion?: number) => {
      const up = await mut.upsertMany([{ ...data, id: recordKey }], { upsertOn: ['id'] });
      const row = up.rows[0] ?? { ...data, id: recordKey };
      const rec: CloudDataRecord<TData> = {
        id: String(row.id ?? recordKey),
        collection,
        record_key: String(row.id ?? recordKey),
        data: row as unknown as TData,
        version: Number(row._version ?? (expectedVersion ?? 0) + 1),
        space_revision: Number(row._version ?? 1),
      };
      return { record: rec, revision: rec.version };
    },
    remove: async (recordKey: string) => {
      await mut.remove(recordKey);
      return { ok: true, revision: 0 };
    },
  };
}

/** @internal Legacy runtime alias — redirects to `useLocalPref`. */
export function useKvState<T>(key: string, initialValue: T): [T, (next: T) => void, boolean] {
  const [val, setVal] = useLocalPref<T>(key, initialValue);
  return [val, setVal, true];
}

export function useSeedCapability(): {
  invoke: SeedCapabilityInvokeFn;
  busy: boolean;
} {
  const [busy, setBusy] = useState(false);
  const invoke = useCallback(async (capability: string, method: string, args: Record<string, unknown> = {}) => {
    setBusy(true);
    try {
      return await invokeWorkbenchBridge({ type: 'seed.invoke', capability, method, args });
    } finally {
      setBusy(false);
    }
  }, []) as SeedCapabilityInvokeFn;
  return { invoke, busy };
}

function isBrowserTableOutput(value: unknown): value is SeedBrowserTableOutput {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const rec = value as Record<string, unknown>;
  return Array.isArray(rec.rows) && Array.isArray(rec.columns);
}

function extractPlaybookTableOutput(
  outputs: Record<string, unknown> | undefined,
  preferredKey?: string,
): { outputKey: string | null; columns: string[]; rawRows: Array<Record<string, string>> } {
  if (!outputs || typeof outputs !== 'object') {
    return { outputKey: null, columns: [], rawRows: [] };
  }
  const key = preferredKey?.trim();
  if (key && Object.prototype.hasOwnProperty.call(outputs, key)) {
    const candidate = outputs[key];
    if (isBrowserTableOutput(candidate)) {
      return {
        outputKey: key,
        columns: candidate.columns.map((c) => String(c)),
        rawRows: candidate.rows.filter(
          (r): r is Record<string, string> => Boolean(r && typeof r === 'object' && !Array.isArray(r)),
        ),
      };
    }
  }
  for (const [entryKey, candidate] of Object.entries(outputs)) {
    if (isBrowserTableOutput(candidate)) {
      return {
        outputKey: entryKey,
        columns: candidate.columns.map((c) => String(c)),
        rawRows: candidate.rows.filter(
          (r): r is Record<string, string> => Boolean(r && typeof r === 'object' && !Array.isArray(r)),
        ),
      };
    }
  }
  return { outputKey: key || null, columns: [], rawRows: [] };
}

function applyColumnMap(
  rawRow: Record<string, string>,
  columnMap?: Record<string, string>,
): Record<string, string> {
  if (!columnMap) return { ...rawRow };
  const mapped: Record<string, string> = {};
  for (const [rawKey, value] of Object.entries(rawRow)) {
    const targetKey = columnMap[rawKey] ?? columnMap[rawKey.trim()] ?? rawKey;
    mapped[targetKey] = value;
  }
  return mapped;
}

/**
 * Official high-level hook for executing Delegate Browser YAML playbooks (`browser.run_playbook`)
 * with strict schema arguments, non-swallowed error propagation, automatic `outputs[k].rows` extraction,
 * header mapping (`columnMap` / `mapRow`), and optional Edge collection upsert + invalidation.
 */
export function useBrowserPlaybook<TRow extends Record<string, unknown> = Record<string, string>>(
  playbookId?: string,
  options: UseBrowserPlaybookOptions<TRow> = {},
): {
  run: (
    params?: Record<string, unknown>,
    override?: { playbookId?: string; yaml?: string; outputKey?: string; tabId?: string },
  ) => Promise<BrowserPlaybookHookRunResult<TRow>>;
  running: boolean;
  busy: boolean;
  rows: TRow[];
  columns: string[];
  lastResult: BrowserPlaybookHookRunResult<TRow> | null;
  lastRunAt: string | null;
  error: string | null;
  reset: () => void;
} {
  const [running, setRunning] = useState(false);
  const [rows, setRows] = useState<TRow[]>([]);
  const [columns, setColumns] = useState<string[]>([]);
  const [lastResult, setLastResult] = useState<BrowserPlaybookHookRunResult<TRow> | null>(null);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const optionsRef = useRef(options);
  optionsRef.current = options;

  const reset = useCallback(() => {
    setRows([]);
    setColumns([]);
    setLastResult(null);
    setLastRunAt(null);
    setError(null);
  }, []);

  const run = useCallback(
    async (
      params?: Record<string, unknown>,
      override?: { playbookId?: string; yaml?: string; outputKey?: string; tabId?: string },
    ): Promise<BrowserPlaybookHookRunResult<TRow>> => {
      const opts = optionsRef.current;
      const resolvedId = (override?.playbookId ?? playbookId ?? '').trim();
      const resolvedYaml = (override?.yaml ?? opts.yaml ?? '').trim();
      if (!resolvedId && !resolvedYaml) {
        const msg = 'useBrowserPlaybook 需要提供 playbookId（例如 "workbench:<slug>"）或 yaml 内容。';
        setError(msg);
        throw new Error(msg);
      }

      const mergedParams: Record<string, unknown> = {
        ...(opts.defaultParams ?? {}),
        ...(params ?? {}),
      };
      const resolvedTabId = (override?.tabId ?? opts.tabId ?? '').trim();
      const invokeArgs: Record<string, unknown> = {
        ...(resolvedId ? { playbook_id: resolvedId } : {}),
        ...(resolvedYaml ? { yaml: resolvedYaml } : {}),
        ...(Object.keys(mergedParams).length > 0 ? { params: mergedParams } : {}),
        ...(resolvedTabId ? { tab_id: resolvedTabId } : {}),
        ...(opts.background === true ? { background: true } : {}),
        ...(opts.onLoginRequired ? { on_login_required: opts.onLoginRequired } : {}),
        ...(opts.keepTabOpen === true ? { keep_tab_open: true } : {}),
        ...(typeof opts.tabTtlMs === 'number' ? { tab_ttl_ms: opts.tabTtlMs } : {}),
      };

      const startedAt = Date.now();
      setRunning(true);
      setError(null);
      try {
        const raw = await invokeWorkbenchBridge<SeedBrowserPlaybookRunResult>({
          type: 'seed.invoke',
          capability: 'browser',
          method: 'run_playbook',
          args: invokeArgs,
        });
        if (!raw || typeof raw !== 'object' || raw.ok !== true) {
          const reason =
            raw && typeof raw === 'object' && typeof raw.error === 'string' && raw.error.trim()
              ? raw.error.trim()
              : '代劳剧本执行未完成。';
          throw new Error(reason);
        }

        const extracted = extractPlaybookTableOutput(
          raw.outputs as Record<string, unknown> | undefined,
          override?.outputKey ?? opts.outputKey,
        );
        const mappedRows = extracted.rawRows.map((rawRow, idx) => {
          const renamed = applyColumnMap(rawRow, opts.columnMap);
          return opts.mapRow ? opts.mapRow(renamed, idx) : (renamed as TRow);
        });
        const mappedColumns = opts.columnMap
          ? extracted.columns.map((c) => opts.columnMap![c] ?? opts.columnMap![c.trim()] ?? c)
          : extracted.columns;

        let syncedCount = 0;
        const targetCollection = opts.syncToCollection?.trim();
        if (targetCollection && mappedRows.length > 0) {
          await edge.upsertItems(
            targetCollection,
            mappedRows as Array<Record<string, unknown>>,
            opts.upsertOn,
          );
          scheduleLocalInvalidation({ scope: 'collection', target: targetCollection });
          syncedCount = mappedRows.length;
        }

        const ranAt = new Date().toISOString();
        const result: BrowserPlaybookHookRunResult<TRow> = {
          ok: true,
          playbookId: raw.playbook_id || resolvedId,
          playbookName: raw.playbook_name || resolvedId,
          runMode: raw.run_mode === 'healed' ? 'healed' : 'deterministic',
          outputKey: extracted.outputKey,
          columns: mappedColumns,
          rows: mappedRows,
          rawRows: extracted.rawRows,
          rowCount: mappedRows.length,
          syncedCount,
          outputs: raw.outputs ?? {},
          downloads: Array.isArray(raw.downloads) ? raw.downloads : [],
          finalUrl: raw.final_url ?? '',
          finalTitle: raw.final_title ?? '',
          durationMs: Math.max(0, Date.now() - startedAt),
          ranAt,
          raw,
        };
        setRows(mappedRows);
        setColumns(mappedColumns);
        setLastResult(result);
        setLastRunAt(ranAt);
        return result;
      } catch (cause) {
        const msg = cause instanceof Error ? cause.message : String(cause);
        setError(msg);
        throw cause instanceof Error ? cause : new Error(msg);
      } finally {
        setRunning(false);
      }
    },
    [playbookId],
  );

  return useMemo(
    () => ({
      run,
      running,
      busy: running,
      rows,
      columns,
      lastResult,
      lastRunAt,
      error,
      reset,
    }),
    [run, running, rows, columns, lastResult, lastRunAt, error, reset],
  );
}

export type {
  SeedAgentModel,
  WorkbenchAIImageInput,
  WorkbenchAIImageMimeType,
  WorkbenchAIImageWire,
  WorkbenchAIObjectResult,
  WorkbenchAITextResult,
  WorkbenchAIThinkingLevel,
  WorkbenchAIUsage,
};

const VALID_WORKBENCH_THINKING_SET = new Set<string>(WORKBENCH_AI_THINKING_LEVELS);
const EMPTY_WORKBENCH_MODELS: SeedAgentModel[] = [];

/** List available models authorized for the current user/organization (safe metadata only, never credentials). */
export async function listModels(options?: { forceRefresh?: boolean }): Promise<SeedAgentModel[]> {
  if (!options?.forceRefresh && cachedWorkbenchModels) {
    return cachedWorkbenchModels.value;
  }
  if (!options?.forceRefresh && inFlightWorkbenchModels) {
    return inFlightWorkbenchModels;
  }
  const promise = invokeWorkbenchBridge<{ models?: unknown } | unknown[]>({
    type: 'ai.models',
    ...(options?.forceRefresh ? { force: true } : {}),
  })
    .then((raw) => {
      const list = Array.isArray(raw)
        ? raw
        : raw && typeof raw === 'object' && Array.isArray((raw as { models?: unknown }).models)
          ? (raw as { models: unknown[] }).models
          : [];
      const normalized = normalizeSeedAgentModels(list);
      cachedWorkbenchModels = { resolved: true, value: normalized };
      return normalized;
    })
    .finally(() => {
      if (inFlightWorkbenchModels === promise) {
        inFlightWorkbenchModels = null;
      }
    });
  inFlightWorkbenchModels = promise;
  return promise;
}

/** Reactive hook for listing authorized models (with vision flags, thinking levels, icons, and default selection). */
export function useModels(options?: { enabled?: boolean }): {
  models: SeedAgentModel[];
  defaultModel: SeedAgentModel | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<SeedAgentModel[]>;
} {
  const enabled = options?.enabled !== false;
  const [models, setModels] = useState<SeedAgentModel[]>(
    () => (enabled && cachedWorkbenchModels ? cachedWorkbenchModels.value : EMPTY_WORKBENCH_MODELS),
  );
  const [loading, setLoading] = useState<boolean>(() => enabled && !cachedWorkbenchModels);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    if (!enabled) {
      setLoading(false);
      return () => {
        mountedRef.current = false;
      };
    }
    if (cachedWorkbenchModels) {
      setModels(cachedWorkbenchModels.value);
      setLoading(false);
      return () => {
        mountedRef.current = false;
      };
    }
    setLoading(true);
    setError(null);
    void listModels()
      .then((next) => {
        if (!mountedRef.current) return;
        setModels(next);
        setLoading(false);
      })
      .catch((cause) => {
        if (!mountedRef.current) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      });
    return () => {
      mountedRef.current = false;
    };
  }, [enabled]);

  const refresh = useCallback(async () => {
    if (!enabled) return EMPTY_WORKBENCH_MODELS;
    if (mountedRef.current) {
      setLoading(true);
      setError(null);
    }
    try {
      const next = await listModels({ forceRefresh: true });
      if (mountedRef.current) {
        setModels(next);
        setLoading(false);
      }
      return next;
    } catch (cause) {
      if (mountedRef.current) {
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      }
      throw cause;
    }
  }, [enabled]);

  const defaultModel = useMemo(
    () => models.find((item) => item.is_default) ?? models[0] ?? null,
    [models],
  );

  return { models, defaultModel, loading, error, refresh };
}

async function serializeWorkbenchAIImages(
  images: WorkbenchAIImageInput[],
): Promise<WorkbenchAIImageWire[]> {
  if (images.length === 0) return [];
  if (images.length > WORKBENCH_AI_MAX_IMAGES) {
    throw new Error(`useWorkbenchAI: 最多支持单次传入 ${WORKBENCH_AI_MAX_IMAGES} 张图片。`);
  }

  const out: WorkbenchAIImageWire[] = [];
  let totalBase64Chars = 0;

  for (let index = 0; index < images.length; index += 1) {
    const item = images[index];
    let mimeType: WorkbenchAIImageMimeType | null = null;
    let data = '';

    if (item instanceof Blob) {
      if (item.size === 0) {
        throw new Error(`useWorkbenchAI: 第 ${index + 1} 张图片内容为空。`);
      }
      if (item.size > WORKBENCH_AI_MAX_IMAGE_BYTES) {
        throw new Error(`useWorkbenchAI: 第 ${index + 1} 张图片超过 10 MB 大小上限。`);
      }
      const filename = 'name' in item && typeof item.name === 'string' ? item.name : undefined;
      mimeType = normalizeWorkbenchAIImageMime(item.type, filename);
      if (!mimeType) {
        throw new Error(
          `useWorkbenchAI: 第 ${index + 1} 张图片格式不支持（仅支持 PNG / JPEG / WebP / GIF）。`,
        );
      }
      data = await blobToBase64Payload(item);
    } else if (typeof item === 'string') {
      const parsed = parseWorkbenchAIImageDataUrl(item);
      if (!parsed) {
        throw new Error(
          `useWorkbenchAI: 第 ${index + 1} 张图片字符串必须是合法的 data:image/(png|jpeg|webp|gif);base64,... Data URL。`,
        );
      }
      mimeType = parsed.mimeType;
      data = parsed.data;
    } else if (item && typeof item === 'object') {
      const rawDataUrl = typeof item.dataUrl === 'string' ? item.dataUrl.trim() : '';
      const rawData = typeof item.data === 'string' ? item.data.trim() : '';

      if (rawDataUrl) {
        const parsed = parseWorkbenchAIImageDataUrl(rawDataUrl);
        if (!parsed) {
          throw new Error(
            `useWorkbenchAI: 第 ${index + 1} 张图片的 dataUrl 不是合法的 PNG / JPEG / WebP / GIF Base64 Data URL。`,
          );
        }
        mimeType = normalizeWorkbenchAIImageMime(item.mimeType) ?? parsed.mimeType;
        data = parsed.data;
      } else if (rawData.startsWith('data:')) {
        const parsed = parseWorkbenchAIImageDataUrl(rawData);
        if (!parsed) {
          throw new Error(
            `useWorkbenchAI: 第 ${index + 1} 张图片格式不支持（仅支持 PNG / JPEG / WebP / GIF）。`,
          );
        }
        mimeType = normalizeWorkbenchAIImageMime(item.mimeType) ?? parsed.mimeType;
        data = parsed.data;
      } else {
        mimeType = normalizeWorkbenchAIImageMime(item.mimeType);
        data = rawData.replace(/\s+/g, '');
        if (!mimeType) {
          throw new Error(
            `useWorkbenchAI: 第 ${index + 1} 张图片缺少有效的 mimeType（仅支持 image/png、image/jpeg、image/webp、image/gif）。`,
          );
        }
      }
    } else {
      throw new Error(`useWorkbenchAI: 第 ${index + 1} 张图片参数无效。`);
    }

    if (!data) {
      throw new Error(`useWorkbenchAI: 第 ${index + 1} 张图片缺少 Base64 数据。`);
    }
    if (data.length > WORKBENCH_AI_MAX_IMAGE_BASE64_CHARS) {
      throw new Error(`useWorkbenchAI: 第 ${index + 1} 张图片超过 10 MB 大小上限。`);
    }
    totalBase64Chars += data.length;
    if (totalBase64Chars > WORKBENCH_AI_MAX_TOTAL_IMAGE_BASE64_CHARS) {
      throw new Error('useWorkbenchAI: 单次请求图片总大小超过 20 MB 上限。');
    }

    out.push({ mimeType, data });
  }

  return out;
}

type WorkbenchAIBaseInput = {
  prompt: string;
  systemPrompt?: string;
  model?: string;
  thinking?: WorkbenchAIThinkingLevel | '';
  maxTokens?: number;
  images?: WorkbenchAIImageInput[];
};

async function prepareWorkbenchAIRequestFields(input: WorkbenchAIBaseInput) {
  const serializedImages =
    Array.isArray(input.images) && input.images.length > 0
      ? await serializeWorkbenchAIImages(input.images)
      : undefined;
  const cleanThinking =
    typeof input.thinking === 'string' && VALID_WORKBENCH_THINKING_SET.has(input.thinking.trim())
      ? (input.thinking.trim() as WorkbenchAIThinkingLevel)
      : undefined;
  const cleanMaxTokens =
    typeof input.maxTokens === 'number' && Number.isFinite(input.maxTokens) && input.maxTokens >= 1
      ? Math.min(65_536, Math.floor(input.maxTokens))
      : undefined;
  return {
    prompt: input.prompt,
    ...(input.systemPrompt ? { systemPrompt: input.systemPrompt } : {}),
    ...(input.model?.trim() ? { model: input.model.trim() } : {}),
    ...(cleanThinking ? { thinking: cleanThinking } : {}),
    ...(cleanMaxTokens !== undefined ? { maxTokens: cleanMaxTokens } : {}),
    ...(serializedImages?.length ? { images: serializedImages } : {}),
  };
}

const WORKBENCH_AI_MAX_EMBED_INPUTS = 32;
const WORKBENCH_AI_MAX_RERANK_DOCUMENTS = 100;

async function serializeWorkbenchRetrievalImage(
  image: WorkbenchAIImageInput,
  label: string,
  budget: { totalBase64Chars: number },
): Promise<string> {
  if (typeof image === 'string') {
    const trimmed = image.trim();
    if (!trimmed) {
      throw new Error(`useWorkbenchAI: ${label}图片内容为空。`);
    }
    if (/^https:\/\//i.test(trimmed)) {
      return trimmed;
    }
    const parsed = parseWorkbenchAIImageDataUrl(trimmed);
    if (!parsed) {
      throw new Error(
        `useWorkbenchAI: ${label}图片字符串必须是 https:// 链接或合法的 data:image/(png|jpeg|webp|gif);base64,... Data URL。`,
      );
    }
    if (parsed.data.length > WORKBENCH_AI_MAX_IMAGE_BASE64_CHARS) {
      throw new Error(`useWorkbenchAI: ${label}图片超过 10 MB 大小上限。`);
    }
    budget.totalBase64Chars += parsed.data.length;
    if (budget.totalBase64Chars > WORKBENCH_AI_MAX_TOTAL_IMAGE_BASE64_CHARS) {
      throw new Error('useWorkbenchAI: 单次请求图片总大小超过 20 MB 上限。');
    }
    return `data:${parsed.mimeType};base64,${parsed.data}`;
  }

  let mimeType: WorkbenchAIImageMimeType | null = null;
  let data = '';
  if (image instanceof Blob) {
    if (image.size === 0) {
      throw new Error(`useWorkbenchAI: ${label}图片内容为空。`);
    }
    if (image.size > WORKBENCH_AI_MAX_IMAGE_BYTES) {
      throw new Error(`useWorkbenchAI: ${label}图片超过 10 MB 大小上限。`);
    }
    const filename = 'name' in image && typeof image.name === 'string' ? image.name : undefined;
    mimeType = normalizeWorkbenchAIImageMime(image.type, filename);
    if (!mimeType) {
      throw new Error(`useWorkbenchAI: ${label}图片格式不支持（仅支持 PNG / JPEG / WebP / GIF）。`);
    }
    data = await blobToBase64Payload(image);
  } else if (image && typeof image === 'object') {
    const rawDataUrl = typeof image.dataUrl === 'string' ? image.dataUrl.trim() : '';
    const rawData = typeof image.data === 'string' ? image.data.trim() : '';
    if (rawDataUrl) {
      if (/^https:\/\//i.test(rawDataUrl)) return rawDataUrl;
      const parsed = parseWorkbenchAIImageDataUrl(rawDataUrl);
      if (!parsed) {
        throw new Error(`useWorkbenchAI: ${label}图片的 dataUrl 格式不支持。`);
      }
      mimeType = normalizeWorkbenchAIImageMime(image.mimeType) ?? parsed.mimeType;
      data = parsed.data;
    } else if (rawData.startsWith('data:')) {
      const parsed = parseWorkbenchAIImageDataUrl(rawData);
      if (!parsed) {
        throw new Error(`useWorkbenchAI: ${label}图片格式不支持（仅支持 PNG / JPEG / WebP / GIF）。`);
      }
      mimeType = normalizeWorkbenchAIImageMime(image.mimeType) ?? parsed.mimeType;
      data = parsed.data;
    } else {
      mimeType = normalizeWorkbenchAIImageMime(image.mimeType);
      data = rawData.replace(/\s+/g, '');
      if (!mimeType) {
        throw new Error(
          `useWorkbenchAI: ${label}图片缺少有效的 mimeType（仅支持 image/png、image/jpeg、image/webp、image/gif）。`,
        );
      }
    }
  } else {
    throw new Error(`useWorkbenchAI: ${label}图片参数无效。`);
  }

  if (!data) {
    throw new Error(`useWorkbenchAI: ${label}图片缺少 Base64 数据。`);
  }
  if (data.length > WORKBENCH_AI_MAX_IMAGE_BASE64_CHARS) {
    throw new Error(`useWorkbenchAI: ${label}图片超过 10 MB 大小上限。`);
  }
  budget.totalBase64Chars += data.length;
  if (budget.totalBase64Chars > WORKBENCH_AI_MAX_TOTAL_IMAGE_BASE64_CHARS) {
    throw new Error('useWorkbenchAI: 单次请求图片总大小超过 20 MB 上限。');
  }
  return `data:${mimeType};base64,${data}`;
}

async function serializeWorkbenchRetrievalItem(
  item: WorkbenchAIRetrievalItemInput,
  label: string,
  budget: { totalBase64Chars: number },
): Promise<WorkbenchAIRetrievalItemWire> {
  if (typeof item === 'string') {
    const text = item.trim();
    if (!text) {
      throw new Error(`useWorkbenchAI: ${label}内容不能为空。`);
    }
    return { text };
  }
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw new Error(`useWorkbenchAI: ${label}参数无效。`);
  }
  const text = typeof item.text === 'string' && item.text.trim() ? item.text.trim() : undefined;
  const rawFileId =
    typeof item.fileId === 'string'
      ? item.fileId.trim()
      : typeof item.file_id === 'string'
        ? item.file_id.trim()
        : '';
  const fileId = rawFileId || undefined;
  const image =
    item.image !== undefined
      ? await serializeWorkbenchRetrievalImage(item.image, label, budget)
      : undefined;
  if (!text && !image && !fileId) {
    throw new Error(`useWorkbenchAI: ${label}至少需要提供 text、image 或 fileId 之一。`);
  }
  return {
    ...(text ? { text } : {}),
    ...(image ? { image } : {}),
    ...(fileId ? { fileId } : {}),
  };
}

export function useWorkbenchAI() {
  const [busy, setBusy] = useState(false);
  const inFlightRef = useRef(0);

  const runWithBusy = useCallback(async <T,>(fn: () => Promise<T>): Promise<T> => {
    inFlightRef.current += 1;
    setBusy(true);
    try {
      return await fn();
    } finally {
      inFlightRef.current = Math.max(0, inFlightRef.current - 1);
      if (inFlightRef.current === 0) setBusy(false);
    }
  }, []);

  const generateText = useCallback(
    async (input: WorkbenchAIBaseInput): Promise<WorkbenchAITextResult> =>
      runWithBusy(async () => {
        const fields = await prepareWorkbenchAIRequestFields(input);
        return await invokeWorkbenchBridge<WorkbenchAITextResult>({
          type: 'ai.generateText',
          ...fields,
        });
      }),
    [runWithBusy],
  );

  const generateObject = useCallback(
    async <T = unknown>(
      input: WorkbenchAIBaseInput & { jsonSchema: Record<string, unknown> },
    ): Promise<WorkbenchAIObjectResult<T>> =>
      runWithBusy(async () => {
        const fields = await prepareWorkbenchAIRequestFields(input);
        return await invokeWorkbenchBridge<WorkbenchAIObjectResult<T>>({
          type: 'ai.generateObject',
          ...fields,
          jsonSchema: input.jsonSchema,
        });
      }),
    [runWithBusy],
  );

  const embed = useCallback(
    async (input: WorkbenchAIEmbedInput): Promise<WorkbenchAIEmbedResult> =>
      runWithBusy(async () => {
        if (!Array.isArray(input.inputs) || input.inputs.length === 0) {
          throw new Error('useWorkbenchAI.embed: inputs 不能为空。');
        }
        if (input.inputs.length > WORKBENCH_AI_MAX_EMBED_INPUTS) {
          throw new Error(
            `useWorkbenchAI.embed: 单次最多支持 ${WORKBENCH_AI_MAX_EMBED_INPUTS} 条向量化输入。`,
          );
        }
        const budget = { totalBase64Chars: 0 };
        const serializedInputs: WorkbenchAIRetrievalItemWire[] = [];
        for (let i = 0; i < input.inputs.length; i += 1) {
          serializedInputs.push(
            await serializeWorkbenchRetrievalItem(input.inputs[i]!, `第 ${i + 1} 条向量化输入`, budget),
          );
        }
        const cleanDimensions =
          typeof input.dimensions === 'number' && Number.isFinite(input.dimensions)
            ? Math.min(4096, Math.max(64, Math.floor(input.dimensions)))
            : undefined;
        const cleanInstruct =
          typeof input.instruct === 'string' && input.instruct.trim()
            ? input.instruct.trim().slice(0, 2000)
            : undefined;
        return await invokeWorkbenchBridge<WorkbenchAIEmbedResult>({
          type: 'ai.embed',
          inputs: serializedInputs,
          ...(input.model?.trim() ? { model: input.model.trim() } : {}),
          ...(input.route ? { route: input.route } : {}),
          ...(cleanDimensions !== undefined ? { dimensions: cleanDimensions } : {}),
          ...(cleanInstruct ? { instruct: cleanInstruct } : {}),
        });
      }),
    [runWithBusy],
  );

  const rerank = useCallback(
    async (input: WorkbenchAIRerankInput): Promise<WorkbenchAIRerankResult> =>
      runWithBusy(async () => {
        if (!Array.isArray(input.documents) || input.documents.length === 0) {
          throw new Error('useWorkbenchAI.rerank: documents 不能为空。');
        }
        if (input.documents.length > WORKBENCH_AI_MAX_RERANK_DOCUMENTS) {
          throw new Error(
            `useWorkbenchAI.rerank: 单次最多支持 ${WORKBENCH_AI_MAX_RERANK_DOCUMENTS} 条候选文档。`,
          );
        }
        const budget = { totalBase64Chars: 0 };
        const query = await serializeWorkbenchRetrievalItem(input.query, '查询项', budget);
        const documents: WorkbenchAIRetrievalItemWire[] = [];
        for (let i = 0; i < input.documents.length; i += 1) {
          documents.push(
            await serializeWorkbenchRetrievalItem(input.documents[i]!, `第 ${i + 1} 条候选文档`, budget),
          );
        }
        const rawTopN = input.topN ?? input.top_n;
        const cleanTopN =
          typeof rawTopN === 'number' && Number.isFinite(rawTopN) && rawTopN >= 1
            ? Math.min(WORKBENCH_AI_MAX_RERANK_DOCUMENTS, Math.floor(rawTopN))
            : undefined;
        const cleanInstruct =
          typeof input.instruct === 'string' && input.instruct.trim()
            ? input.instruct.trim().slice(0, 2000)
            : undefined;
        return await invokeWorkbenchBridge<WorkbenchAIRerankResult>({
          type: 'ai.rerank',
          query,
          documents,
          ...(input.model?.trim() ? { model: input.model.trim() } : {}),
          ...(cleanTopN !== undefined ? { topN: cleanTopN } : {}),
          ...(cleanInstruct ? { instruct: cleanInstruct } : {}),
        });
      }),
    [runWithBusy],
  );

  const listRetrievalModels = useCallback(async (): Promise<WorkbenchAIRetrievalCatalog> => {
    return await invokeWorkbenchBridge<WorkbenchAIRetrievalCatalog>({
      type: 'ai.retrieval_models',
    });
  }, []);

  return { generateText, generateObject, embed, rerank, listRetrievalModels, busy };
}

export function useWorkbenchContext(key: string, value: unknown): void {
  const serialized = (() => {
    try {
      return JSON.stringify(value) ?? 'undefined';
    } catch {
      return String(value);
    }
  })();
  const latestValueRef = useRef(value);
  latestValueRef.current = value;

  useEffect(() => {
    if (!key) return;
    ensureSandboxMessageListener();
    registeredContexts.set(key, latestValueRef.current);
    scheduleCopilotSync();
    return () => {
      registeredContexts.delete(key);
      scheduleCopilotSync();
    };
  }, [key, serialized]);
}

export type WorkbenchActionSpec<
  TArgs extends Record<string, unknown> = Record<string, unknown>,
  TResult = unknown,
> = {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
  handler: (args: TArgs) => TResult | Promise<TResult>;
};

export function useWorkbenchAction<
  TArgs extends Record<string, unknown> = Record<string, unknown>,
  TResult = unknown,
>(spec: WorkbenchActionSpec<TArgs, TResult>): void {
  const handlerRef = useRef<(args: Record<string, unknown>) => unknown | Promise<unknown>>(
    spec.handler as (args: Record<string, unknown>) => unknown | Promise<unknown>,
  );
  handlerRef.current = spec.handler as (args: Record<string, unknown>) => unknown | Promise<unknown>;
  const paramsKey = (() => {
    try {
      return spec.parameters ? JSON.stringify(spec.parameters) : '';
    } catch {
      return '';
    }
  })();

  useEffect(() => {
    if (!spec.name) return;
    ensureSandboxMessageListener();
    registeredActions.set(spec.name, {
      descriptor: {
        name: spec.name,
        description: spec.description,
        ...(spec.parameters ? { parameters: spec.parameters } : {}),
      },
      handlerRef,
    });
    scheduleCopilotSync();
    return () => {
      registeredActions.delete(spec.name);
      scheduleCopilotSync();
    };
  }, [spec.name, spec.description, paramsKey]);
}

export function useWorkbenchCopilot(config: WorkbenchCopilotConfig | null | undefined): void {
  const normalized = normalizeWorkbenchCopilotConfig(config);
  const serialized = (() => {
    if (!normalized) return 'null';
    try {
      return JSON.stringify(normalized);
    } catch {
      return 'null';
    }
  })();

  useEffect(() => {
    ensureSandboxMessageListener();
    registeredCopilotConfig = serialized === 'null' ? null : (JSON.parse(serialized) as WorkbenchCopilotConfig);
    scheduleCopilotSync();
    return () => {
      registeredCopilotConfig = null;
      scheduleCopilotSync();
    };
  }, [serialized]);
}

export type WorkbenchLocale = string;

export function getLocale(): WorkbenchLocale {
  return getUiLocale();
}

export function onLocaleChange(listener: (locale: WorkbenchLocale) => void): () => void {
  ensureSandboxMessageListener();
  return onUiLocaleChange(listener);
}

export function useLocale(): WorkbenchLocale {
  ensureSandboxMessageListener();
  return useUiLocale();
}

function sanitizePreviewMeta(item: PreviewAssetInput) {
  const badges = item.badges ? normalizePreviewBadges(item.badges) : undefined;
  const metadata = item.metadata ? normalizePreviewMetadata(item.metadata) : undefined;
  const actions = item.actions ? normalizePreviewActions(item.actions) : undefined;
  return {
    ...(typeof item.id === 'string' && item.id.trim() ? { id: item.id.trim().slice(0, 128) } : {}),
    ...(typeof item.filename === 'string' && item.filename.trim() ? { filename: item.filename.trim().slice(0, 260) } : {}),
    ...(typeof item.mimeType === 'string' && item.mimeType.trim() ? { mimeType: item.mimeType.trim().slice(0, 128) } : {}),
    ...(typeof item.title === 'string' && item.title.trim() ? { title: item.title.trim().slice(0, 160) } : {}),
    ...(typeof item.subtitle === 'string' && item.subtitle.trim() ? { subtitle: item.subtitle.trim().slice(0, 240) } : {}),
    ...(badges && badges.length > 0 ? { badges } : {}),
    ...(metadata && metadata.length > 0 ? { metadata } : {}),
    ...(typeof item.allowDownload === 'boolean' ? { allowDownload: item.allowDownload } : {}),
    ...(typeof item.watermark === 'string' && item.watermark.trim() ? { watermark: item.watermark.trim().slice(0, 64) } : {}),
    ...(typeof item.initialPage === 'number' && Number.isFinite(item.initialPage) && item.initialPage >= 1
      ? { initialPage: Math.floor(item.initialPage) }
      : {}),
    ...(typeof item.initialSheet === 'string' && item.initialSheet.trim()
      ? { initialSheet: item.initialSheet.trim().slice(0, 128) }
      : {}),
    ...(actions && actions.length > 0 ? { actions } : {}),
  };
}

async function serializePreviewItem(item: PreviewAssetInput): Promise<PreviewAssetWireItem> {
  const meta = sanitizePreviewMeta(item);
  if (item.kind === 'file') {
    const fileId = typeof item.fileId === 'string' ? item.fileId.trim() : '';
    if (!fileId) throw new Error('previewAsset: file item requires a non-empty fileId.');
    return { kind: 'file', fileId, ...meta };
  }

  if (item.kind === 'blob') {
    const raw = item.blob;
    const filename = (typeof item.filename === 'string' && item.filename.trim()) || 'attachment.bin';
    let buffer: ArrayBuffer;
    let detectedMime = typeof item.mimeType === 'string' ? item.mimeType.trim() : '';
    if (raw instanceof Blob) {
      if (raw.size > PREVIEW_ASSET_MAX_BLOB_BYTES) {
        throw new Error(`previewAsset: "${filename}" exceeds 50 MB limit.`);
      }
      buffer = await raw.arrayBuffer();
      if (!detectedMime && raw.type) detectedMime = raw.type;
    } else if (raw instanceof ArrayBuffer) {
      buffer = raw.slice(0);
    } else if (raw instanceof Uint8Array) {
      buffer = new Uint8Array(raw).slice().buffer;
    } else {
      throw new Error(`previewAsset: unsupported blob payload for "${filename}".`);
    }
    if (buffer.byteLength > PREVIEW_ASSET_MAX_BLOB_BYTES) {
      throw new Error(`previewAsset: "${filename}" exceeds 50 MB limit.`);
    }
    return {
      ...meta,
      kind: 'blob',
      data: buffer,
      filename: filename.slice(0, 260),
      mimeType: detectedMime || 'application/octet-stream',
      size: buffer.byteLength,
    };
  }

  const datasetId = typeof item.datasetId === 'string' ? item.datasetId.trim() : '';
  const field = typeof item.field === 'string' ? item.field.trim() : '';
  const recordId =
    typeof item.recordId === 'number' || typeof item.recordId === 'string' ? item.recordId : '';
  if (!datasetId || recordId === '' || !field) {
    throw new Error('previewAsset: dataset item requires datasetId, recordId, and field.');
  }
  return {
    kind: 'dataset',
    datasetId,
    recordId,
    field,
    ...meta,
  };
}

/**
 * Open the Seed host-level attachment preview modal for one or more attachments
 * (`file`, `dataset`, or in-memory `blob`), supporting PDF/DOCX/XLSX/CSV/Image/Audio/Video/Markdown/JSON/Text,
 * multi-item gallery switching, watermarks, download gating, metadata inspection, and custom action callbacks.
 */
export async function previewAsset(
  input: PreviewAssetInput | PreviewAssetInput[],
  options: PreviewAssetOptions = {},
): Promise<PreviewAssetHandle> {
  const rawItems = Array.isArray(input) ? input : [input];
  if (rawItems.length === 0) {
    throw new Error('previewAsset requires at least one attachment item.');
  }
  if (rawItems.length > PREVIEW_ASSET_MAX_ITEMS) {
    throw new Error(`previewAsset supports at most ${PREVIEW_ASSET_MAX_ITEMS} items per session.`);
  }

  ensureSandboxMessageListener();
  const wireItems = await Promise.all(rawItems.map((entry) => serializePreviewItem(entry)));
  const sessionId = `prv-${Date.now()}-${++previewSessionSeq}`;
  const initialIndex =
    typeof options.initialIndex === 'number' && Number.isFinite(options.initialIndex)
      ? Math.max(0, Math.min(wireItems.length - 1, Math.floor(options.initialIndex)))
      : 0;

  let resolveClosed!: () => void;
  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });

  const session: ActivePreviewSession = {
    sessionId,
    items: rawItems,
    options,
    currentIndex: initialIndex,
    closed,
    resolveClosed,
  };
  activePreviewSessions.set(sessionId, session);

  const badges: PreviewAssetBadge[] | undefined = options.badges
    ? normalizePreviewBadges(options.badges)
    : undefined;
  const metadata: PreviewAssetMetaItem[] | undefined = options.metadata
    ? normalizePreviewMetadata(options.metadata)
    : undefined;
  const actions: PreviewAssetAction[] | undefined = options.actions
    ? normalizePreviewActions(options.actions)
    : undefined;

  try {
    await invokeWorkbenchBridge({
      type: 'ui.preview_asset',
      sessionId,
      items: wireItems,
      initialIndex,
      ...(typeof options.title === 'string' && options.title.trim() ? { title: options.title.trim().slice(0, 160) } : {}),
      ...(typeof options.subtitle === 'string' && options.subtitle.trim()
        ? { subtitle: options.subtitle.trim().slice(0, 240) }
        : {}),
      ...(badges && badges.length > 0 ? { badges } : {}),
      ...(metadata && metadata.length > 0 ? { metadata } : {}),
      ...(typeof options.allowDownload === 'boolean' ? { allowDownload: options.allowDownload } : {}),
      ...(typeof options.watermark === 'string' && options.watermark.trim()
        ? { watermark: options.watermark.trim().slice(0, 64) }
        : {}),
      ...(typeof options.initialPage === 'number' && Number.isFinite(options.initialPage) && options.initialPage >= 1
        ? { initialPage: Math.floor(options.initialPage) }
        : {}),
      ...(typeof options.initialSheet === 'string' && options.initialSheet.trim()
        ? { initialSheet: options.initialSheet.trim().slice(0, 128) }
        : {}),
      ...(actions && actions.length > 0 ? { actions } : {}),
      ...(typeof options.onAction === 'function' ? { hasActionHandler: true } : {}),
    });
  } catch (err) {
    activePreviewSessions.delete(sessionId);
    resolveClosed();
    throw err;
  }

  return {
    sessionId,
    close: async () => {
      await invokeWorkbenchBridge({ type: 'ui.preview_asset.control', sessionId, action: 'close' });
    },
    setIndex: async (nextIndex: number) => {
      await invokeWorkbenchBridge({
        type: 'ui.preview_asset.control',
        sessionId,
        action: 'set_index',
        index: nextIndex,
      });
    },
    closed,
  };
}

export type WorkbenchNavigateAppInput = {
  target: 'home' | 'workbench' | 'meeting' | 'plugin';
  appId?: string;
  pluginId?: string;
  view?: string;
  params?: Record<string, unknown>;
};

export type WorkbenchOpenAssistantInput = {
  prompt?: string;
  context?: Record<string, unknown>;
  references?: WorkbenchCopilotReferenceInput | WorkbenchCopilotReferenceInput[];
  autoSend?: boolean;
  replace?: boolean;
};

export async function navigateApp(input: WorkbenchNavigateAppInput): Promise<{ ok: boolean }> {
  const res = await invokeWorkbenchBridge({
    type: 'ui.navigate_app',
    target: input.target,
    ...(input.appId ? { appId: input.appId } : {}),
    ...(input.pluginId ? { pluginId: input.pluginId } : {}),
    ...(input.view ? { view: input.view } : {}),
    ...(input.params ? { params: input.params } : {}),
  });
  return res && typeof res === 'object' ? (res as { ok: boolean }) : { ok: true };
}

export async function openAssistant(input: WorkbenchOpenAssistantInput = {}): Promise<{ ok: boolean }> {
  const references = input.references ? normalizeWorkbenchCopilotReferences(input.references) : [];
  const res = await invokeWorkbenchBridge({
    type: 'ui.open_assistant',
    ...(typeof input.prompt === 'string' && input.prompt.trim()
      ? { prompt: input.prompt.trim().slice(0, WORKBENCH_COPILOT_QUOTE_MAX_PROMPT_CHARS) }
      : {}),
    ...(input.context ? { context: input.context } : {}),
    ...(references.length > 0 ? { references } : {}),
    ...(input.autoSend !== undefined ? { autoSend: Boolean(input.autoSend) } : {}),
    ...(input.replace !== undefined ? { replace: Boolean(input.replace) } : {}),
  });
  return res && typeof res === 'object' ? (res as { ok: boolean }) : { ok: true };
}

/**
 * Push one or more structured business object references into the host Workbench Copilot's
 * unified reference tray and (by default) expand the Copilot drawer + focus its composer.
 */
export async function quoteToCopilot(
  input: WorkbenchCopilotReferenceInput | WorkbenchCopilotReferenceInput[],
  options: WorkbenchCopilotQuoteOptions = {},
): Promise<{ ok: boolean; count?: number }> {
  const references: NormalizedWorkbenchCopilotReference[] = normalizeWorkbenchCopilotReferences(input);
  if (references.length === 0) {
    throw new Error('quoteToCopilot requires at least one reference with a non-empty label.');
  }
  const cleanPrompt =
    typeof options.prompt === 'string' && options.prompt.trim()
      ? options.prompt.trim().slice(0, WORKBENCH_COPILOT_QUOTE_MAX_PROMPT_CHARS)
      : undefined;
  const res = await invokeWorkbenchBridge<{ ok?: boolean; count?: number }>({
    type: 'ui.copilot_quote',
    references,
    ...(cleanPrompt ? { prompt: cleanPrompt } : {}),
    ...(options.autoSend !== undefined ? { autoSend: Boolean(options.autoSend) } : {}),
    ...(options.replace !== undefined ? { replace: Boolean(options.replace) } : {}),
    ...(options.open !== undefined ? { open: Boolean(options.open) } : { open: true }),
  });
  return {
    ok: res && typeof res === 'object' && typeof res.ok === 'boolean' ? res.ok : true,
    ...(res && typeof res === 'object' && typeof res.count === 'number' ? { count: res.count } : {}),
  };
}

/**
 * Clear all attached references (or only specific reference IDs) from the host Workbench Copilot tray.
 */
export async function clearCopilotQuotes(ids?: string | string[]): Promise<{ ok: boolean }> {
  const normalizedIds =
    typeof ids === 'string'
      ? ids.trim()
        ? [ids.trim().slice(0, 128)]
        : []
      : Array.isArray(ids)
        ? ids
            .filter((item): item is string => typeof item === 'string' && Boolean(item.trim()))
            .map((item) => item.trim().slice(0, 128))
        : undefined;
  const res = await invokeWorkbenchBridge<{ ok?: boolean }>({
    type: 'ui.copilot_clear_quotes',
    ...(normalizedIds && normalizedIds.length > 0 ? { ids: normalizedIds } : {}),
  });
  return { ok: res && typeof res === 'object' && typeof res.ok === 'boolean' ? res.ok : true };
}

/**
 * Expand the host Workbench Copilot drawer directly, optionally attaching business references
 * and/or pre-filling (or immediately sending) a prompt.
 */
export async function openWorkbenchCopilot(
  options: WorkbenchOpenCopilotOptions = {},
): Promise<{ ok: boolean; count?: number }> {
  const references = options.references ? normalizeWorkbenchCopilotReferences(options.references) : [];
  const cleanPrompt =
    typeof options.prompt === 'string' && options.prompt.trim()
      ? options.prompt.trim().slice(0, WORKBENCH_COPILOT_QUOTE_MAX_PROMPT_CHARS)
      : undefined;
  const res = await invokeWorkbenchBridge<{ ok?: boolean; count?: number }>({
    type: 'ui.copilot_quote',
    references,
    open: true,
    ...(cleanPrompt ? { prompt: cleanPrompt } : {}),
    ...(options.autoSend !== undefined ? { autoSend: Boolean(options.autoSend) } : {}),
    ...(options.replace !== undefined ? { replace: Boolean(options.replace) } : {}),
  });
  return {
    ok: res && typeof res === 'object' && typeof res.ok === 'boolean' ? res.ok : true,
    ...(res && typeof res === 'object' && typeof res.count === 'number' ? { count: res.count } : {}),
  };
}

/** Read the current authenticated user identity (Edge employee in Edge mode, otherwise Seed account). */
export async function getCurrentUser(options?: { forceRefresh?: boolean }): Promise<WorkbenchCurrentUser | null> {
  if (!options?.forceRefresh && cachedCurrentUser) {
    return cachedCurrentUser.value;
  }
  if (!options?.forceRefresh && inFlightCurrentUser) {
    return inFlightCurrentUser;
  }
  const promise = invokeWorkbenchBridge<unknown>({ type: 'user.current' })
    .then((raw) => {
      const normalized = normalizeWorkbenchCurrentUser(raw);
      cachedCurrentUser = { resolved: true, value: normalized };
      return normalized;
    })
    .finally(() => {
      if (inFlightCurrentUser === promise) {
        inFlightCurrentUser = null;
      }
    });
  inFlightCurrentUser = promise;
  return promise;
}

/** React hook returning the current authenticated user for display, default filters, and form pre-filling. */
export function useCurrentUser(): {
  user: WorkbenchCurrentUser | null;
  loading: boolean;
  error: string | null;
  refresh: () => Promise<WorkbenchCurrentUser | null>;
} {
  const [user, setUser] = useState<WorkbenchCurrentUser | null>(() => cachedCurrentUser?.value ?? null);
  const [loading, setLoading] = useState<boolean>(() => !cachedCurrentUser);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let active = true;
    if (!cachedCurrentUser) setLoading(true);
    void getCurrentUser()
      .then((next) => {
        if (!active) return;
        setUser(next);
        setError(null);
        setLoading(false);
      })
      .catch((cause) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      });
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    if (mountedRef.current) {
      setLoading(true);
      setError(null);
    }
    try {
      const next = await getCurrentUser({ forceRefresh: true });
      if (mountedRef.current) {
        setUser(next);
        setLoading(false);
      }
      return next;
    } catch (cause) {
      if (mountedRef.current) {
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      }
      throw cause;
    }
  }, []);

  return { user, loading, error, refresh };
}

const EMPTY_ORG_MEMBERS: WorkbenchOrgMember[] = [];
const EMPTY_ORG_DEPARTMENTS: WorkbenchOrgDepartment[] = [];

/** Read the organization member & department directory (returns null in personal mode or anonymous public links). */
export async function getOrgDirectory(options?: { forceRefresh?: boolean }): Promise<WorkbenchOrgDirectory | null> {
  if (!options?.forceRefresh && cachedOrgDirectory) {
    return cachedOrgDirectory.value;
  }
  if (!options?.forceRefresh && inFlightOrgDirectory) {
    return inFlightOrgDirectory;
  }
  const promise = invokeWorkbenchBridge<unknown>({ type: 'org.directory' })
    .then((raw) => {
      const normalized = normalizeWorkbenchOrgDirectory(raw);
      cachedOrgDirectory = { resolved: true, value: normalized };
      return normalized;
    })
    .finally(() => {
      if (inFlightOrgDirectory === promise) {
        inFlightOrgDirectory = null;
      }
    });
  inFlightOrgDirectory = promise;
  return promise;
}

/** React hook returning the active organization directory, deduplicated members, and departments. */
export function useOrgDirectory(options?: { enabled?: boolean }): {
  directory: WorkbenchOrgDirectory | null;
  members: WorkbenchOrgMember[];
  departments: WorkbenchOrgDepartment[];
  loading: boolean;
  error: string | null;
  refresh: () => Promise<WorkbenchOrgDirectory | null>;
} {
  const enabled = options?.enabled !== false;
  const [directory, setDirectory] = useState<WorkbenchOrgDirectory | null>(() =>
    enabled ? (cachedOrgDirectory?.value ?? null) : null,
  );
  const [loading, setLoading] = useState<boolean>(() => (enabled ? !cachedOrgDirectory : false));
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    if (!enabled) {
      setLoading(false);
      return () => {
        mountedRef.current = false;
      };
    }
    let active = true;
    if (!cachedOrgDirectory) setLoading(true);
    void getOrgDirectory()
      .then((next) => {
        if (!active) return;
        setDirectory(next);
        setError(null);
        setLoading(false);
      })
      .catch((cause) => {
        if (!active) return;
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      });
    return () => {
      active = false;
      mountedRef.current = false;
    };
  }, [enabled]);

  const refresh = useCallback(async () => {
    if (!enabled) return null;
    if (mountedRef.current) {
      setLoading(true);
      setError(null);
    }
    try {
      const next = await getOrgDirectory({ forceRefresh: true });
      if (mountedRef.current) {
        setDirectory(next);
        setLoading(false);
      }
      return next;
    } catch (cause) {
      if (mountedRef.current) {
        setError(cause instanceof Error ? cause.message : String(cause));
        setLoading(false);
      }
      throw cause;
    }
  }, [enabled]);

  return {
    directory,
    members: directory?.members ?? EMPTY_ORG_MEMBERS,
    departments: directory?.departments ?? EMPTY_ORG_DEPARTMENTS,
    loading,
    error,
    refresh,
  };
}

export type {
  WorkbenchAudioTranscriptSegment,
  WorkbenchAudioTranscriptionResult,
  WorkbenchVoiceResult,
  WorkbenchVoiceState,
};

async function blobToBase64Payload(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

/**
 * Lightweight live streaming microphone dictation hook for Workbench micro-apps.
 * Streams real-time `transcript`, `confirmedText`, and `interimText` updates during capture,
 * and finalizes the result when `stop()` is called.
 * Routes automatically through Cloud credits (personal) or organization Edge (enterprise).
 */
export function useVoiceInput() {
  const [state, setState] = useState<WorkbenchVoiceState>('idle');
  const [error, setError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState('');
  const [confirmedText, setConfirmedText] = useState('');
  const [interimText, setInterimText] = useState('');
  const [lastResult, setLastResult] = useState<WorkbenchVoiceResult | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    ensureSandboxMessageListener();
    const handleTranscript = (event: WorkbenchVoiceTranscriptHostEvent) => {
      if (!mountedRef.current || event.sessionId !== sessionIdRef.current) return;
      setTranscript(event.text);
      setConfirmedText(event.confirmedText);
      setInterimText(event.interimText);
    };
    voiceTranscriptListeners.add(handleTranscript);
    return () => {
      mountedRef.current = false;
      voiceTranscriptListeners.delete(handleTranscript);
      const sid = sessionIdRef.current;
      if (sid) {
        sessionIdRef.current = null;
        void invokeWorkbenchBridge({ type: 'voice.cancel', sessionId: sid }).catch(() => undefined);
      }
    };
  }, []);

  const start = useCallback(async (): Promise<string> => {
    if (mountedRef.current) {
      setState('starting');
      setError(null);
      setTranscript('');
      setConfirmedText('');
      setInterimText('');
    }
    try {
      const started = await invokeWorkbenchBridge<{ sessionId: string }>({ type: 'voice.start' });
      if (!mountedRef.current) {
        void invokeWorkbenchBridge({ type: 'voice.cancel', sessionId: started.sessionId }).catch(
          () => undefined,
        );
        return started.sessionId;
      }
      sessionIdRef.current = started.sessionId;
      setState('recording');
      return started.sessionId;
    } catch (cause) {
      if (mountedRef.current) {
        setState('idle');
        setError(cause instanceof Error ? cause.message : String(cause));
      }
      throw cause;
    }
  }, []);

  const stop = useCallback(async (): Promise<WorkbenchVoiceResult | null> => {
    const sid = sessionIdRef.current;
    if (!sid) return null;
    if (mountedRef.current) {
      setState('transcribing');
      setError(null);
    }
    try {
      const result = await invokeWorkbenchBridge<WorkbenchVoiceResult>({
        type: 'voice.stop',
        sessionId: sid,
      });
      if (sessionIdRef.current === sid) {
        sessionIdRef.current = null;
      }
      if (mountedRef.current) {
        setLastResult(result);
        setTranscript(result.text);
        setConfirmedText(result.text);
        setInterimText('');
        setState('idle');
      }
      return result;
    } catch (cause) {
      if (sessionIdRef.current === sid) {
        sessionIdRef.current = null;
      }
      if (mountedRef.current) {
        setInterimText('');
        setState('idle');
        setError(cause instanceof Error ? cause.message : String(cause));
      }
      throw cause;
    }
  }, []);

  const cancel = useCallback(async (): Promise<void> => {
    const sid = sessionIdRef.current;
    sessionIdRef.current = null;
    if (mountedRef.current) {
      setState('idle');
      setError(null);
      setTranscript('');
      setConfirmedText('');
      setInterimText('');
    }
    if (sid) {
      await invokeWorkbenchBridge({ type: 'voice.cancel', sessionId: sid }).catch(() => undefined);
    }
  }, []);

  return {
    state,
    isRecording: state === 'recording',
    isTranscribing: state === 'transcribing',
    transcript,
    confirmedText,
    interimText,
    error,
    lastResult,
    start,
    stop,
    cancel,
  };
}

export type TranscribeAudioOptions = {
  filename?: string;
  mimeType?: string;
  language?: 'auto' | 'zh' | 'en';
  saveToMeeting?: boolean;
  title?: string;
};

/**
 * Transcribes an uploaded audio File/Blob or base64 payload through Seed's built-in `recording.transcribe_audio` capability.
 */
export function useAudioTranscription() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const transcribeBase64 = useCallback(
    async (
      input: {
        audioBase64: string;
        filename?: string;
        mimeType?: string;
        language?: 'auto' | 'zh' | 'en';
        saveToMeeting?: boolean;
        title?: string;
      },
    ): Promise<WorkbenchAudioTranscriptionResult> => {
      if (mountedRef.current) {
        setBusy(true);
        setError(null);
      }
      try {
        const result = await invokeWorkbenchBridge<WorkbenchAudioTranscriptionResult>({
          type: 'seed.invoke',
          capability: 'recording',
          method: 'transcribe_audio',
          args: {
            audio_base64: input.audioBase64,
            ...(input.filename ? { filename: input.filename } : {}),
            ...(input.mimeType ? { mime_type: input.mimeType } : {}),
            ...(input.language ? { language: input.language } : {}),
            ...(input.saveToMeeting !== undefined ? { save_to_meeting: input.saveToMeeting } : {}),
            ...(input.title ? { title: input.title } : {}),
          },
        });
        if (mountedRef.current) setBusy(false);
        return result;
      } catch (cause) {
        if (mountedRef.current) {
          setBusy(false);
          setError(cause instanceof Error ? cause.message : String(cause));
        }
        throw cause;
      }
    },
    [],
  );

  const transcribeFile = useCallback(
    async (
      file: File | Blob,
      options?: TranscribeAudioOptions,
    ): Promise<WorkbenchAudioTranscriptionResult> => {
      const audioBase64 = await blobToBase64Payload(file);
      const inferredName =
        options?.filename ?? (typeof File !== 'undefined' && file instanceof File ? file.name : undefined);
      const inferredMime = options?.mimeType ?? (file.type || undefined);
      return await transcribeBase64({
        audioBase64,
        ...(inferredName ? { filename: inferredName } : {}),
        ...(inferredMime ? { mimeType: inferredMime } : {}),
        ...(options?.language ? { language: options.language } : {}),
        ...(options?.saveToMeeting !== undefined ? { saveToMeeting: options.saveToMeeting } : {}),
        ...(options?.title ? { title: options.title } : {}),
      });
    },
    [transcribeBase64],
  );

  return {
    busy,
    error,
    transcribeFile,
    transcribeBase64,
  };
}
