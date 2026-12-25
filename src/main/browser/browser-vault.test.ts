import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseChromiumBookmarksJson } from './bookmark-importer';
import { BrowserVaultStore, type VaultCipher } from './browser-vault';
import { parsePasswordCsv } from './csv-password-parser';

const mockCipher: VaultCipher = {
  isAvailable: () => true,
  encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
  decrypt: (cipher) => {
    const decoded = Buffer.from(cipher, 'base64').toString('utf8');
    if (!decoded.startsWith('enc:')) throw new Error('corrupted');
    return decoded.slice(4);
  },
};

const tempDirs: string[] = [];
function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'motusai-seed-browser-vault-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    rmSync(dir, { recursive: true, force: true });
  }
});

describe('parsePasswordCsv', () => {
  it('parses Chrome, Safari, and Bitwarden CSV exports accurately', () => {
    const chromeCsv = [
      '\uFEFFname,url,username,password,note',
      '公司 OA,https://oa.company.com/login,alice@company.com,"P@ss""123,!",报销系统',
      '无效行,javascript:alert(1),bad,pass,',
      '空密码行,https://example.com,bob,,',
    ].join('\r\n');
    const res = parsePasswordCsv(chromeCsv);
    expect(res.records).toHaveLength(1);
    expect(res.skippedCount).toBe(2);
    expect(res.records[0]).toEqual({
      origin: 'https://oa.company.com',
      url: 'https://oa.company.com/login',
      label: '公司 OA',
      username: 'alice@company.com',
      password: 'P@ss"123,!',
    });

    const bitwardenCsv = [
      'name,login_uri,login_username,login_password',
      'ERP,erp.internal.cn,admin,Secret999',
    ].join('\n');
    const bw = parsePasswordCsv(bitwardenCsv);
    expect(bw.records).toHaveLength(1);
    expect(bw.records[0]?.origin).toBe('https://erp.internal.cn');
    expect(bw.records[0]?.password).toBe('Secret999');
  });
});

describe('parseChromiumBookmarksJson', () => {
  it('recursively extracts and deduplicates HTTP/HTTPS bookmarks', () => {
    const json = JSON.stringify({
      roots: {
        bookmark_bar: {
          type: 'folder',
          name: '书签栏',
          children: [
            { type: 'url', name: '飞书', url: 'https://www.feishu.cn/' },
            {
              type: 'folder',
              name: '办公后台',
              children: [
                { type: 'url', name: 'OA', url: 'https://oa.company.com/home' },
                { type: 'url', name: '重复飞书', url: 'https://www.feishu.cn/' },
                { type: 'url', name: '脚本书签', url: 'javascript:void(0)' },
              ],
            },
          ],
        },
      },
    });
    const list = parseChromiumBookmarksJson(json, 'chrome');
    expect(list).toHaveLength(2);
    expect(list[0]).toMatchObject({ title: '飞书', url: 'https://www.feishu.cn/', source: 'chrome' });
    expect(list[1]).toMatchObject({
      title: 'OA',
      url: 'https://oa.company.com/home',
      folder: '书签栏 / 办公后台',
      source: 'chrome',
    });
  });
});

describe('BrowserVaultStore', () => {
  it('encrypts credentials, enforces exact origin match, and deletes imported CSV when requested', async () => {
    const dir = createTempDir();
    const vault = new BrowserVaultStore(dir, mockCipher);

    const saved = vault.saveCredential({
      url: 'https://oa.company.com/sso',
      label: '公司 OA',
      username: 'alice',
      password: 'TopSecretPassword!',
    });
    expect('password' in saved).toBe(false);
    expect('encryptedPassword' in saved).toBe(false);
    expect(saved.origin).toBe('https://oa.company.com');

    // Exact origin succeeds; subdomain phishing fails
    const decrypted = vault.decryptCredentialForExactOrigin(saved.id, 'https://oa.company.com/reimburse');
    expect(decrypted.password).toBe('TopSecretPassword!');
    expect(() =>
      vault.decryptCredentialForExactOrigin(saved.id, 'https://evil.oa.company.com/login'),
    ).toThrow(/域名不匹配/);

    // CSV import + optional deletion of source plaintext file
    const csvPath = join(dir, 'exported.csv');
    writeFileSync(
      csvPath,
      'name,url,username,password\n公司 OA,https://oa.company.com,alice,UpdatedPass!\nCRM,https://crm.example.com,bob,CrmPass123\n',
      'utf8',
    );
    const imported = await vault.importPasswordsCsvFile({
      filePath: csvPath,
      deleteSourceAfterImport: true,
    });
    expect(imported.importedCount).toBe(1);
    expect(imported.updatedCount).toBe(1);
    expect(imported.deletedSourceFile).toBe(true);
    expect(imported.totalCredentials).toBe(2);
    expect(existsSync(csvPath)).toBe(false);

    // Reload from disk verifies persistence and updated password
    const reloaded = new BrowserVaultStore(dir, mockCipher);
    expect(reloaded.listCredentials()).toHaveLength(2);
    expect(reloaded.decryptCredentialForExactOrigin(saved.id, 'https://oa.company.com').password).toBe(
      'UpdatedPass!',
    );
  });

  it('persists favicons, ranks omnibox suggestions across history and bookmarks, and restores session tabs', () => {
    const dir = createTempDir();
    const vault = new BrowserVaultStore(dir, mockCipher);

    vault.recordVisit('https://developer.apple.com/design/', 'Apple Design Resources');
    vault.updateFavicon('https://developer.apple.com/design/', 'https://developer.apple.com/favicon.ico');
    vault.recordVisit('http://127.0.0.1:4173/', 'MotusAI Seed', 'http://127.0.0.1:4173/icon.png');
    vault.recordVisit('https://cloud.motusseed.com/', 'MotusAI Cloud');
    vault.addBookmark({
      title: 'Seed Edge — 登录',
      url: 'http://192.168.2.58:10530/login',
      faviconUrl: 'http://192.168.2.58:10530/favicon.ico',
    });

    const emptyQuerySuggestions = vault.getOmniboxSuggestions('', 8);
    expect(emptyQuerySuggestions.length).toBe(4);
    const apple = emptyQuerySuggestions.find((s) => s.url.includes('developer.apple.com'));
    expect(apple?.faviconUrl).toBe('https://developer.apple.com/favicon.ico');
    expect(apple?.displayUrl).toBe('developer.apple.com/design/');

    const filtered = vault.getOmniboxSuggestions('127.0.0.1', 8);
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.title).toBe('MotusAI Seed');
    expect(filtered[0]?.displayUrl).toBe('127.0.0.1:4173');

    vault.saveSessionTabs({
      tabs: [
        { url: 'https://developer.apple.com/design/', title: 'Apple Design Resources', faviconUrl: 'https://developer.apple.com/favicon.ico' },
        { url: 'https://cloud.motusseed.com/', title: 'MotusAI Cloud' },
      ],
      activeIndex: 1,
    });

    const reopened = new BrowserVaultStore(dir, mockCipher);
    const restored = reopened.getSessionTabs();
    expect(restored.tabs).toHaveLength(2);
    expect(restored.activeIndex).toBe(1);
    expect(restored.tabs[0]?.faviconUrl).toBe('https://developer.apple.com/favicon.ico');
    expect(reopened.listHistory('', 10).find((h) => h.url.includes('developer.apple.com'))?.faviconUrl).toBe(
      'https://developer.apple.com/favicon.ico',
    );
  });
});
