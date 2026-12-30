import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  BrowserSessionDiagnosticsStore,
  classifyPageKindForDiagnostics,
  sanitizeUrlForDiagnostics,
} from './session-diagnostics';

describe('BrowserSessionDiagnosticsStore sanitization & login anomaly tracking', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('strips query parameters, fragments, UUIDs, and long numeric IDs from URLs', () => {
    const clean = sanitizeUrlForDiagnostics(
      'https://www.zhipin.com/web/geek/resume/123456789/550e8400-e29b-41d4-a716-446655440000?token=SECRET_JWT&phone=13800138000#anchor',
    );
    expect(clean.origin).toBe('https://www.zhipin.com');
    expect(clean.pathname).toBe('/web/geek/resume/:id/:uuid');
    expect(JSON.stringify(clean)).not.toContain('SECRET_JWT');
    expect(JSON.stringify(clean)).not.toContain('13800138000');
    expect(JSON.stringify(clean)).not.toContain('123456789');
  });

  it('records redacted auth-cookie causes, app_to_login redirects, and storage clears without persisting secrets', () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-sess-diag-'));
    dirs.push(dir);
    const store = new BrowserSessionDiagnosticsStore(dir, 'org-123-user-456');

    // Routine non-auth cookie overwrite is dropped to avoid noise
    expect(
      store.recordCookieChange({
        domain: '.zhipin.com',
        cookieName: '_ga_tracking',
        cause: 'overwrite',
        removed: false,
      }),
    ).toBeNull();

    // Auth cookie eviction IS captured with hashed name only
    const authEvict = store.recordCookieChange({
      domain: '.zhipin.com',
      cookieName: '__zp_stoken__',
      cause: 'evicted',
      removed: true,
      sessionCookie: false,
    });
    expect(authEvict).toMatchObject({
      kind: 'cookie_change',
      domain: 'zhipin.com',
      auth_related: true,
      cookie_removed: true,
      cookie_cause: 'evicted',
    });
    expect(authEvict?.cookie_name_hash).toHaveLength(10);

    // Navigation transition from boss app -> login page records `app_to_login`
    store.recordNavigation({
      tabId: 'tab_boss',
      url: 'https://www.zhipin.com/web/chat/index?ka=header-chat',
      title: 'BOSS直聘-沟通',
      eventType: 'navigate',
      initiator: 'user_or_page',
    });
    const loginNav = store.recordNavigation({
      tabId: 'tab_boss',
      url: 'https://www.zhipin.com/web/user/?ka=header-login&ticket=RAW_SECRET',
      title: 'BOSS直聘-登录',
      eventType: 'redirect',
      initiator: 'user_or_page',
    });
    expect(loginNav?.kind).toBe('redirect');
    expect(loginNav?.page_kind).toBe('login');
    expect(loginNav?.page_transition).toBe('app_to_login');
    expect(classifyPageKindForDiagnostics('https://www.zhipin.com/web/user/safe/verify', '安全验证')).toBe('captcha');

    store.recordStorageCleared({ storages: ['cookies'], cookies: true });

    // Verify JSONL file on disk never contains raw cookie name, query secret, or raw partition scope
    const diskContent = readFileSync(join(dir, 'session-diagnostics.jsonl'), 'utf8');
    expect(diskContent).not.toContain('__zp_stoken__');
    expect(diskContent).not.toContain('RAW_SECRET');
    expect(diskContent).not.toContain('org-123-user-456');

    // Reload from disk and filter by domain
    const reloaded = new BrowserSessionDiagnosticsStore(dir, 'org-123-user-456');
    const bossEvents = reloaded.query({ domain: 'zhipin.com' });
    expect(bossEvents.length).toBe(3);
    expect(reloaded.query({ kind: 'storage_cleared' })).toHaveLength(1);
  });
});
