import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { BrowserSessionDiagnosticEvent, BrowserSessionPageKind } from '../../shared/browser-work';

const MAX_IN_MEMORY_EVENTS = 300;
const MAX_DIAGNOSTICS_FILE_BYTES = 256 * 1024;
const AUTH_COOKIE_NAME_RE = /(?:token|sess|sid|auth|jwt|login|uid|zp|bst|wt|ticket|passport|csrf|xsrf)/i;
const LOGIN_PATH_RE = /(?:\/login|\/signin|\/sign-in|\/auth|\/oauth|\/sso|\/passport|\/user\/login|\/web\/user\/?\b)/i;
const CAPTCHA_PATH_RE = /(?:\/captcha|\/verify|\/safe\/verify|\/security-check|\/challenge|\/waf)/i;

function shortHash(input: string): string {
  return createHash('sha256').update(input).digest('hex').slice(0, 10);
}

/**
 * Strips all query parameters, hash fragments, credentials, and long numeric/UUID tokens
 * from a URL so diagnostics NEVER record secrets, session IDs, or personal identifiers.
 */
export function sanitizeUrlForDiagnostics(rawUrl: string | undefined | null): {
  origin: string;
  pathname: string;
} {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!trimmed || trimmed === 'about:blank') {
    return { origin: '', pathname: '' };
  }
  try {
    const parsed = new URL(trimmed);
    const origin = parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.origin : '';
    const maskedPath = parsed.pathname
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, ':uuid')
      .replace(/\b\d{6,}\b/g, ':id')
      .slice(0, 100);
    return { origin, pathname: maskedPath || '/' };
  } catch {
    return { origin: '', pathname: '' };
  }
}

export function classifyPageKindForDiagnostics(
  rawUrl: string | undefined | null,
  rawTitle?: string | null,
): BrowserSessionPageKind {
  const { origin, pathname } = sanitizeUrlForDiagnostics(rawUrl);
  if (!origin) return 'unknown';
  const title = typeof rawTitle === 'string' ? rawTitle : '';
  if (CAPTCHA_PATH_RE.test(pathname) || /(?:安全验证|人机验证|滑块验证|captcha|verify)/i.test(title)) {
    return 'captcha';
  }
  if (
    LOGIN_PATH_RE.test(pathname) ||
    /(?:登录|扫码登录|账号登录|sign\s*in|log\s*in)/i.test(title)
  ) {
    return 'login';
  }
  if (pathname === '/' || pathname === '/index.html' || pathname === '/home') {
    return 'home';
  }
  return 'app';
}

export class BrowserSessionDiagnosticsStore {
  private readonly partitionHash: string;
  private readonly filePath: string;
  private events: BrowserSessionDiagnosticEvent[] = [];
  private readonly lastPageKindByTab = new Map<string, { origin: string; kind: BrowserSessionPageKind }>();
  private readonly recentCookieNoise = new Map<string, number>();

  constructor(scopeRootDir: string, partitionScope: string) {
    this.partitionHash = shortHash(partitionScope || 'default');
    this.filePath = join(scopeRootDir, 'session-diagnostics.jsonl');
    this.loadExisting();
  }

  private loadExisting(): void {
    try {
      if (!existsSync(this.filePath)) return;
      const raw = readFileSync(this.filePath, 'utf8');
      const lines = raw
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(-MAX_IN_MEMORY_EVENTS);
      const parsed: BrowserSessionDiagnosticEvent[] = [];
      for (const line of lines) {
        try {
          const item = JSON.parse(line) as BrowserSessionDiagnosticEvent;
          if (item && typeof item === 'object' && typeof item.kind === 'string' && typeof item.at === 'string') {
            parsed.push(item);
          }
        } catch {
          // Ignore malformed line
        }
      }
      this.events = parsed;
    } catch {
      this.events = [];
    }
  }

  private persistEvent(event: BrowserSessionDiagnosticEvent): void {
    try {
      mkdirSync(dirname(this.filePath), { recursive: true });
      const line = `${JSON.stringify(event)}\n`;
      if (existsSync(this.filePath) && statSync(this.filePath).size > MAX_DIAGNOSTICS_FILE_BYTES) {
        const compacted = `${this.events.slice(-Math.floor(MAX_IN_MEMORY_EVENTS / 2)).map((e) => JSON.stringify(e)).join('\n')}\n`;
        writeFileSync(this.filePath, compacted, 'utf8');
      } else {
        appendFileSync(this.filePath, line, 'utf8');
      }
    } catch {
      // Non-fatal diagnostics write failure
    }
  }

  private append(event: Omit<BrowserSessionDiagnosticEvent, 'at' | 'partition_hash'>): BrowserSessionDiagnosticEvent {
    const full: BrowserSessionDiagnosticEvent = {
      at: new Date().toISOString(),
      partition_hash: this.partitionHash,
      ...event,
    };
    this.events.push(full);
    if (this.events.length > MAX_IN_MEMORY_EVENTS) {
      this.events.splice(0, this.events.length - MAX_IN_MEMORY_EVENTS);
    }
    this.persistEvent(full);
    return full;
  }

  recordCookieChange(input: {
    domain?: string;
    cookieName: string;
    cause: string;
    removed: boolean;
    sessionCookie?: boolean;
  }): BrowserSessionDiagnosticEvent | null {
    const cleanDomain = (input.domain || '').replace(/^\./, '').toLowerCase().slice(0, 120);
    if (!cleanDomain) return null;
    const isAuthLike = AUTH_COOKIE_NAME_RE.test(input.cookieName);
    const isSignificantRemoval = input.removed && (input.cause === 'expired' || input.cause === 'evicted' || input.cause === 'explicit' || isAuthLike);
    // Avoid flooding logs with routine non-auth analytics cookie overwrites.
    if (!isAuthLike && !isSignificantRemoval) {
      return null;
    }
    const nameHash = shortHash(input.cookieName);
    const dedupeKey = `${cleanDomain}:${nameHash}:${input.cause}:${input.removed ? '1' : '0'}`;
    const now = Date.now();
    const prevAt = this.recentCookieNoise.get(dedupeKey) ?? 0;
    if (!input.removed && now - prevAt < 5_000) {
      return null;
    }
    this.recentCookieNoise.set(dedupeKey, now);
    if (this.recentCookieNoise.size > 200) {
      const oldest = this.recentCookieNoise.keys().next().value;
      if (oldest) this.recentCookieNoise.delete(oldest);
    }

    return this.append({
      kind: 'cookie_change',
      domain: cleanDomain,
      cookie_name_hash: nameHash,
      auth_related: isAuthLike,
      cookie_removed: input.removed,
      cookie_cause: input.cause,
      ...(typeof input.sessionCookie === 'boolean' ? { session_cookie: input.sessionCookie } : {}),
    });
  }

  recordNavigation(input: {
    tabId: string;
    url: string;
    title?: string;
    eventType: 'navigate' | 'redirect' | 'in_page';
    initiator: 'agent' | 'playbook' | 'user_or_page';
  }): BrowserSessionDiagnosticEvent | null {
    const { origin, pathname } = sanitizeUrlForDiagnostics(input.url);
    if (!origin) return null;
    const domain = (() => {
      try {
        return new URL(origin).hostname.toLowerCase();
      } catch {
        return '';
      }
    })();
    const pageKind = classifyPageKindForDiagnostics(input.url, input.title);
    const prev = this.lastPageKindByTab.get(input.tabId);
    let transition: string | undefined;
    if (prev && prev.origin === origin && prev.kind !== pageKind) {
      transition = `${prev.kind}_to_${pageKind}`;
    } else if (prev && prev.origin !== origin && (pageKind === 'login' || pageKind === 'captcha')) {
      transition = `cross_origin_to_${pageKind}`;
    }
    this.lastPageKindByTab.set(input.tabId, { origin, kind: pageKind });

    return this.append({
      kind: input.eventType === 'redirect' ? 'redirect' : 'navigation',
      tab_id: input.tabId,
      origin,
      domain,
      pathname,
      initiator: input.initiator,
      page_kind: pageKind,
      ...(transition ? { page_transition: transition } : {}),
    });
  }

  recordStorageCleared(input: {
    storages: string[];
    cache?: boolean;
    cookies?: boolean;
    storage?: boolean;
  }): BrowserSessionDiagnosticEvent {
    return this.append({
      kind: 'storage_cleared',
      detail: JSON.stringify({
        storages: input.storages,
        cache: Boolean(input.cache),
        cookies: Boolean(input.cookies),
        storage: Boolean(input.storage),
      }),
    });
  }

  recordLifecycle(input: {
    kind: 'handover' | 'tab_closed' | 'render_process_gone' | 'screenshot_error';
    tabId?: string;
    url?: string;
    reason?: string;
  }): BrowserSessionDiagnosticEvent {
    const { origin, pathname } = sanitizeUrlForDiagnostics(input.url);
    let domain = '';
    if (origin) {
      try {
        domain = new URL(origin).hostname.toLowerCase();
      } catch {
        domain = '';
      }
    }
    return this.append({
      kind: input.kind,
      ...(input.tabId ? { tab_id: input.tabId } : {}),
      ...(origin ? { origin } : {}),
      ...(domain ? { domain } : {}),
      ...(pathname ? { pathname } : {}),
      ...(input.reason ? { reason: input.reason.slice(0, 160) } : {}),
    });
  }

  query(filters?: {
    domain?: string;
    tabId?: string;
    kind?: BrowserSessionDiagnosticEvent['kind'];
    limit?: number;
  }): BrowserSessionDiagnosticEvent[] {
    const domainFilter = filters?.domain?.trim().toLowerCase().replace(/^\./, '') || '';
    const tabFilter = filters?.tabId?.trim() || '';
    const kindFilter = filters?.kind;
    const limit = Math.max(1, Math.min(200, Math.round(filters?.limit ?? 80)));

    const filtered = this.events.filter((ev) => {
      if (kindFilter && ev.kind !== kindFilter) return false;
      if (tabFilter && ev.tab_id !== tabFilter) return false;
      if (domainFilter) {
        const d = (ev.domain || '').toLowerCase();
        if (!d || (d !== domainFilter && !d.endsWith(`.${domainFilter}`))) return false;
      }
      return true;
    });

    return filtered.slice(-limit);
  }
}
