import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { BrowserBookmarkItem } from '../../shared/browser-work';
import { normalizeHttpOrigin } from './csv-password-parser';

type ChromiumBookmarkNode = {
  type?: string;
  name?: string;
  url?: string;
  children?: ChromiumBookmarkNode[];
};

type ChromiumBookmarksFile = {
  roots?: Record<string, ChromiumBookmarkNode | undefined>;
};

export function resolveBrowserBookmarksPaths(
  source: 'chrome' | 'edge',
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  if (platform === 'darwin') {
    const appSupport = join(home, 'Library', 'Application Support');
    const folder = source === 'chrome' ? join('Google', 'Chrome') : 'Microsoft Edge';
    return [
      join(appSupport, folder, 'Default', 'Bookmarks'),
      join(appSupport, folder, 'Profile 1', 'Bookmarks'),
    ];
  }
  if (platform === 'win32') {
    const localAppData = env.LOCALAPPDATA || join(home, 'AppData', 'Local');
    const folder = source === 'chrome' ? join('Google', 'Chrome', 'User Data') : join('Microsoft', 'Edge', 'User Data');
    return [
      join(localAppData, folder, 'Default', 'Bookmarks'),
      join(localAppData, folder, 'Profile 1', 'Bookmarks'),
    ];
  }
  const configRoot = env.XDG_CONFIG_HOME || join(home, '.config');
  const folder = source === 'chrome' ? 'google-chrome' : 'microsoft-edge';
  return [
    join(configRoot, folder, 'Default', 'Bookmarks'),
    join(configRoot, folder, 'Profile 1', 'Bookmarks'),
  ];
}

export function parseChromiumBookmarksJson(
  rawJson: string,
  source: 'chrome' | 'edge',
): Array<Omit<BrowserBookmarkItem, 'id' | 'createdAt'>> {
  const parsed = JSON.parse(rawJson) as ChromiumBookmarksFile;
  const roots = parsed?.roots;
  if (!roots || typeof roots !== 'object') return [];

  const seenUrls = new Set<string>();
  const collected: Array<Omit<BrowserBookmarkItem, 'id' | 'createdAt'>> = [];

  const visit = (node: ChromiumBookmarkNode | undefined, folderPath: string[]) => {
    if (!node || typeof node !== 'object') return;
    if (node.type === 'url' && typeof node.url === 'string') {
      const normalized = normalizeHttpOrigin(node.url);
      if (!normalized) return;
      if (seenUrls.has(normalized.url)) return;
      seenUrls.add(normalized.url);
      const title = (typeof node.name === 'string' ? node.name.trim() : '') || normalized.host;
      collected.push({
        title,
        url: normalized.url,
        ...(folderPath.length > 0 ? { folder: folderPath.join(' / ') } : {}),
        source,
      });
      return;
    }
    if (Array.isArray(node.children)) {
      const nextFolder =
        node.type === 'folder' && typeof node.name === 'string' && node.name.trim()
          ? [...folderPath, node.name.trim()]
          : folderPath;
      for (const child of node.children) {
        visit(child, nextFolder);
      }
    }
  };

  for (const key of ['bookmark_bar', 'other', 'synced']) {
    visit(roots[key], []);
  }
  return collected;
}

/**
 * Safely reads only the plaintext Bookmarks JSON file of Chrome or Edge.
 * Never touches Cookies, Login Data, or OS keychain entries.
 */
export async function readExternalBrowserBookmarks(
  source: 'chrome' | 'edge',
  options?: { platform?: NodeJS.Platform; home?: string; env?: NodeJS.ProcessEnv },
): Promise<Array<Omit<BrowserBookmarkItem, 'id' | 'createdAt'>>> {
  const candidates = resolveBrowserBookmarksPaths(source, options?.platform, options?.home, options?.env);
  const existing = candidates.find((candidate) => existsSync(candidate));
  if (!existing) {
    const label = source === 'chrome' ? 'Google Chrome' : 'Microsoft Edge';
    throw new Error(`未在默认目录找到 ${label} 的书签文件，请确认已安装并使用过该浏览器。`);
  }
  const content = await readFile(existing, 'utf8');
  return parseChromiumBookmarksJson(content, source);
}
