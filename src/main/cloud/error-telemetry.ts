import { arch, release } from 'node:os';
import type { DiagnosticRecord } from '../observation-store';

export type TelemetryBreadcrumb = {
  at: string;
  category: string;
  action: string;
};

export type TelemetryPluginRef = {
  id: string;
  version: string;
};

export type ClientErrorTelemetryOptions = {
  enabled: () => boolean;
  userId: () => string | undefined;
  accessToken: () => Promise<string | undefined>;
  eventsUrl: () => Promise<string>;
  appVersion: () => string;
  platform?: NodeJS.Platform;
  arch?: string;
  osRelease?: string;
  featureFlags: () => Record<string, boolean>;
  plugins: () => TelemetryPluginRef[];
  fetch?: typeof fetch;
  dedupWindowMs?: number;
  maxUploadsPerHour?: number;
  now?: () => number;
};

const MAX_BREADCRUMBS = 15;
const MAX_PAYLOAD_BYTES = 28 * 1024;
const DEFAULT_DEDUP_WINDOW_MS = 60_000;
const DEFAULT_MAX_UPLOADS_PER_HOUR = 30;
const HOUR_MS = 60 * 60 * 1_000;
const REQUEST_TIMEOUT_MS = 10_000;

export function scrubTelemetryText(raw: string, maxLength: number): string {
  const cleaned = raw
    .replace(/(?:\/Users\/|\/home\/)[^/\s:'"]+/g, '~')
    .replace(/[A-Za-z]:\\Users\\[^\\\s:'"]+/g, '~')
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}\b/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_KEY]')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
    .replace(/([?&](?:token|access_token|refresh_token|api_key|apikey|code|secret)=)[^&\s'"]+/gi, '$1[REDACTED]');
  return cleaned.length > maxLength ? `${cleaned.slice(0, maxLength - 1)}…` : cleaned;
}

export function deriveErrorTelemetryUrl(eventsUrl: string): URL {
  const url = new URL(eventsUrl);
  if (!url.pathname.endsWith('/events') || url.username || url.password) {
    throw new Error('Invalid distribution events URL');
  }
  if (url.protocol === 'wss:') url.protocol = 'https:';
  else if (url.protocol === 'ws:') url.protocol = 'http:';
  else if (!['https:', 'http:'].includes(url.protocol)) {
    throw new Error('Invalid distribution protocol');
  }
  url.pathname = url.pathname.replace(/\/events$/, '/telemetry/errors');
  url.search = '';
  url.hash = '';
  return url;
}

function localDedupKey(record: DiagnosticRecord): string {
  const firstFrame = (record.error_stack ?? '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith('at '));
  return `${record.source}|${record.event}|${record.error_name ?? ''}|${firstFrame ?? (record.message ?? '').slice(0, 140)}`;
}

type PendingCoalesced = {
  record: DiagnosticRecord;
  count: number;
  timer: ReturnType<typeof setTimeout>;
};

export class ClientErrorTelemetry {
  private readonly breadcrumbs: TelemetryBreadcrumb[] = [];
  private activeView: string | null = null;
  private readonly lastSentAtByKey = new Map<string, number>();
  private readonly pendingByKey = new Map<string, PendingCoalesced>();
  private uploadTimestamps: number[] = [];
  private stopped = false;

  private readonly dedupWindowMs: number;
  private readonly maxUploadsPerHour: number;
  private readonly now: () => number;

  constructor(private readonly options: ClientErrorTelemetryOptions) {
    this.dedupWindowMs = Math.max(0, options.dedupWindowMs ?? DEFAULT_DEDUP_WINDOW_MS);
    this.maxUploadsPerHour = Math.max(1, options.maxUploadsPerHour ?? DEFAULT_MAX_UPLOADS_PER_HOUR);
    this.now = options.now ?? (() => Date.now());
  }

  setActiveView(view: string | null) {
    const normalized = view ? view.trim().slice(0, 64) : null;
    if (normalized === this.activeView) return;
    this.activeView = normalized;
    if (normalized) {
      this.addBreadcrumb('nav', normalized);
    }
  }

  addBreadcrumb(category: string, action: string) {
    const cleanCategory = category.trim().slice(0, 32);
    const cleanAction = scrubTelemetryText(action.trim(), 120);
    if (!cleanCategory || !cleanAction) return;
    this.breadcrumbs.push({
      at: new Date(this.now()).toISOString(),
      category: cleanCategory,
      action: cleanAction,
    });
    if (this.breadcrumbs.length > MAX_BREADCRUMBS) {
      this.breadcrumbs.splice(0, this.breadcrumbs.length - MAX_BREADCRUMBS);
    }
  }

  capture(record: DiagnosticRecord): void {
    if (this.stopped) return;
    if (record.level !== 'error' && record.level !== 'fatal') return;
    if (!this.options.enabled() || !this.options.userId()) return;
    // Never capture telemetry uploader's own failures to avoid feedback loops.
    if (record.event.startsWith('telemetry.')) return;

    const key = localDedupKey(record);
    const now = this.now();
    const lastSentAt = this.lastSentAtByKey.get(key);

    if (lastSentAt !== undefined && this.dedupWindowMs > 0 && now - lastSentAt < this.dedupWindowMs) {
      const existing = this.pendingByKey.get(key);
      if (existing) {
        existing.count = Math.min(1000, existing.count + 1);
        existing.record = record;
        return;
      }
      const delay = Math.max(10, this.dedupWindowMs - (now - lastSentAt));
      const timer = setTimeout(() => {
        const entry = this.pendingByKey.get(key);
        this.pendingByKey.delete(key);
        if (!entry || this.stopped) return;
        this.lastSentAtByKey.set(key, this.now());
        void this.send(entry.record, entry.count);
      }, delay);
      timer.unref?.();
      this.pendingByKey.set(key, { record, count: 1, timer });
      return;
    }

    this.lastSentAtByKey.set(key, now);
    if (this.lastSentAtByKey.size > 200) {
      for (const [k, ts] of this.lastSentAtByKey) {
        if (now - ts >= this.dedupWindowMs * 2) this.lastSentAtByKey.delete(k);
      }
    }
    void this.send(record, 1);
  }

  clear() {
    this.breadcrumbs.length = 0;
    this.activeView = null;
    for (const pending of this.pendingByKey.values()) {
      clearTimeout(pending.timer);
    }
    this.pendingByKey.clear();
    this.lastSentAtByKey.clear();
  }

  stop() {
    this.stopped = true;
    this.clear();
  }

  private consumeRateBudget(): boolean {
    const now = this.now();
    this.uploadTimestamps = this.uploadTimestamps.filter((ts) => now - ts < HOUR_MS);
    if (this.uploadTimestamps.length >= this.maxUploadsPerHour) return false;
    this.uploadTimestamps.push(now);
    return true;
  }

  private buildPayload(record: DiagnosticRecord, count: number) {
    const details: Record<string, string | number | boolean | null> = {};
    if (record.error_code) details.error_code = scrubTelemetryText(record.error_code, 120);
    if (record.plugin_id) details.plugin_id = record.plugin_id.slice(0, 120);
    if (record.plugin_version) details.plugin_version = record.plugin_version.slice(0, 64);
    if (record.operation) details.operation = record.operation.slice(0, 120);
    if (record.details) {
      for (const [k, v] of Object.entries(record.details)) {
        if (Object.keys(details).length >= 16) break;
        if (k.length === 0 || k.length > 64) continue;
        details[k] = typeof v === 'string' ? scrubTelemetryText(v, 300) : v;
      }
    }

    const payload = {
      level: record.level === 'fatal' ? 'fatal' : 'error',
      process: record.source,
      event_name: record.event.slice(0, 120),
      error_name: scrubTelemetryText(record.error_name ?? '', 120),
      message: scrubTelemetryText(record.message ?? '', 2000),
      stack: scrubTelemetryText(record.error_stack ?? '', 8000),
      app_version: this.options.appVersion().slice(0, 80) || '0.0.0',
      platform: this.options.platform ?? process.platform,
      arch: this.options.arch ?? arch(),
      os_release: (this.options.osRelease ?? release()).slice(0, 80),
      active_view: this.activeView,
      feature_flags: this.options.featureFlags(),
      plugins: this.options.plugins().slice(0, 100),
      breadcrumbs: this.breadcrumbs.slice(-MAX_BREADCRUMBS),
      details,
      count: Math.max(1, Math.min(1000, Math.trunc(count))),
      occurred_at: record.timestamp,
    };

    let serialized = JSON.stringify(payload);
    if (Buffer.byteLength(serialized, 'utf8') > MAX_PAYLOAD_BYTES) {
      payload.stack = payload.stack.slice(0, 2000);
      payload.plugins = payload.plugins.slice(0, 30);
      payload.breadcrumbs = payload.breadcrumbs.slice(-8);
      serialized = JSON.stringify(payload);
    }
    return serialized;
  }

  private async send(record: DiagnosticRecord, count: number): Promise<void> {
    if (this.stopped || !this.options.enabled()) return;
    const activeUserId = this.options.userId();
    if (!activeUserId) return;
    if (!this.consumeRateBudget()) return;

    try {
      const token = await this.options.accessToken();
      if (!token || this.stopped || !this.options.enabled() || this.options.userId() !== activeUserId) return;
      const url = deriveErrorTelemetryUrl(await this.options.eventsUrl());
      const body = this.buildPayload(record, count);
      if (Buffer.byteLength(body, 'utf8') > MAX_PAYLOAD_BYTES) return;

      await (this.options.fetch ?? fetch)(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body,
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      // Telemetry is strictly best-effort and must never surface errors or block the client.
    }
  }
}
