import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { Session } from 'electron';
import type {
  BrowserDomMediaElement,
  BrowserMediaInspectResult,
  BrowserObservedMediaKind,
  BrowserObservedMediaResource,
  BrowserPageMediaMetadata,
  BrowserSaveMediaResult,
} from '../../shared/browser-work';

export const DEFAULT_MEDIA_MAX_BYTES = 200 * 1024 * 1024;
export const HARD_MEDIA_MAX_BYTES = 500 * 1024 * 1024;
export const DEFAULT_MEDIA_TIMEOUT_MS = 60_000;
const MAX_MEDIA_RESOURCES_PER_TAB = 80;
const MAX_MANIFEST_FETCH_BYTES = 256 * 1024;
const MAX_MANIFESTS_PER_INSPECT = 3;
const MAX_HLS_SEGMENTS = 1_200;

const MEDIA_EXT_TO_FORMAT: Readonly<Record<string, { format: string; kind: BrowserObservedMediaKind; mime: string }>> = {
  '.mp4': { format: 'mp4', kind: 'video', mime: 'video/mp4' },
  '.m4v': { format: 'm4v', kind: 'video', mime: 'video/mp4' },
  '.m4s': { format: 'm4s', kind: 'media', mime: 'video/iso.segment' },
  '.webm': { format: 'webm', kind: 'video', mime: 'video/webm' },
  '.mov': { format: 'mov', kind: 'video', mime: 'video/quicktime' },
  '.flv': { format: 'flv', kind: 'video', mime: 'video/x-flv' },
  '.ts': { format: 'ts', kind: 'video', mime: 'video/mp2t' },
  '.mkv': { format: 'mkv', kind: 'video', mime: 'video/x-matroska' },
  '.m4a': { format: 'm4a', kind: 'audio', mime: 'audio/mp4' },
  '.mp3': { format: 'mp3', kind: 'audio', mime: 'audio/mpeg' },
  '.aac': { format: 'aac', kind: 'audio', mime: 'audio/aac' },
  '.ogg': { format: 'ogg', kind: 'audio', mime: 'audio/ogg' },
  '.opus': { format: 'opus', kind: 'audio', mime: 'audio/opus' },
  '.wav': { format: 'wav', kind: 'audio', mime: 'audio/wav' },
  '.flac': { format: 'flac', kind: 'audio', mime: 'audio/flac' },
  '.m3u8': { format: 'm3u8', kind: 'manifest_hls', mime: 'application/vnd.apple.mpegurl' },
  '.mpd': { format: 'mpd', kind: 'manifest_dash', mime: 'application/dash+xml' },
};

const HLS_MIME_SET = new Set([
  'application/vnd.apple.mpegurl',
  'application/x-mpegurl',
  'audio/mpegurl',
  'audio/x-mpegurl',
]);

const DASH_MIME_SET = new Set(['application/dash+xml', 'video/vnd.mpeg.dash.mpd']);

export function normalizeMimeType(raw?: string): string {
  return String(raw || '')
    .split(';')[0]!
    .trim()
    .toLowerCase();
}

export function getHeaderValue(
  headers: Record<string, string[] | string> | undefined,
  targetName: string,
): string | undefined {
  if (!headers) return undefined;
  const lower = targetName.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== lower) continue;
    if (Array.isArray(v)) return v[0];
    if (typeof v === 'string') return v;
  }
  return undefined;
}

export function parseContentRangeTotalBytes(contentRange?: string): number | undefined {
  if (!contentRange) return undefined;
  const match = contentRange.match(/bytes\s+\d+-\d+\/(\d+)/i) || contentRange.match(/\/(\d+)\s*$/);
  if (!match) return undefined;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export function parseContentDispositionFilename(disposition?: string): string | undefined {
  if (!disposition) return undefined;
  const utf8Match = disposition.match(/filename\*\s*=\s*(?:UTF-8''|utf-8'')([^;\r\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      const decoded = decodeURIComponent(utf8Match[1].trim().replace(/^["']|["']$/g, ''));
      if (decoded) return basename(decoded);
    } catch {
      // fall through
    }
  }
  const plainMatch = disposition.match(/filename\s*=\s*"([^"]+)"/i) || disposition.match(/filename\s*=\s*([^;\r\n]+)/i);
  if (plainMatch?.[1]) {
    const cleaned = plainMatch[1].trim().replace(/^["']|["']$/g, '');
    if (cleaned) return basename(cleaned);
  }
  return undefined;
}

export function extractMediaExtensionFromUrlOrName(url: string, filenameHint?: string): string {
  const fromHint = filenameHint ? extname(filenameHint).toLowerCase() : '';
  if (fromHint && MEDIA_EXT_TO_FORMAT[fromHint]) return fromHint;
  try {
    const parsed = new URL(url);
    const ext = extname(parsed.pathname).toLowerCase();
    if (ext && MEDIA_EXT_TO_FORMAT[ext]) return ext;
  } catch {
    // ignore malformed URL
  }
  return '';
}

export function classifyMediaKindAndFormat(input: {
  url: string;
  mimeType?: string;
  resourceType?: string;
  filenameHint?: string;
}): { isMedia: boolean; kind: BrowserObservedMediaKind; format: string; mimeType: string } {
  const mime = normalizeMimeType(input.mimeType);
  const ext = extractMediaExtensionFromUrlOrName(input.url, input.filenameHint);
  const extInfo = ext ? MEDIA_EXT_TO_FORMAT[ext] : undefined;

  if (HLS_MIME_SET.has(mime) || ext === '.m3u8') {
    return {
      isMedia: true,
      kind: 'manifest_hls',
      format: 'm3u8',
      mimeType: mime || 'application/vnd.apple.mpegurl',
    };
  }
  if (DASH_MIME_SET.has(mime) || ext === '.mpd') {
    return {
      isMedia: true,
      kind: 'manifest_dash',
      format: 'mpd',
      mimeType: mime || 'application/dash+xml',
    };
  }

  // Reject clearly non-media text/document/script/image responses even if resourceType is ambiguous
  if (
    mime.startsWith('text/') ||
    mime.startsWith('image/') ||
    mime.startsWith('font/') ||
    mime === 'application/json' ||
    mime === 'application/javascript' ||
    mime === 'application/x-javascript' ||
    mime === 'application/pdf' ||
    mime === 'application/xml'
  ) {
    return { isMedia: false, kind: 'media', format: 'unknown', mimeType: mime };
  }

  if (mime.startsWith('video/')) {
    const sub = mime.slice('video/'.length).replace(/^x-/, '');
    const format = extInfo?.format || (sub === 'quicktime' ? 'mov' : sub === 'mp2t' ? 'ts' : sub || 'mp4');
    return { isMedia: true, kind: 'video', format, mimeType: mime };
  }
  if (mime.startsWith('audio/')) {
    const sub = mime.slice('audio/'.length).replace(/^x-/, '');
    const format = extInfo?.format || (sub === 'mpeg' ? 'mp3' : sub === 'mp4' ? 'm4a' : sub || 'audio');
    return { isMedia: true, kind: 'audio', format, mimeType: mime };
  }

  if (extInfo && (!mime || mime === 'application/octet-stream' || mime === 'binary/octet-stream')) {
    return {
      isMedia: true,
      kind: extInfo.kind,
      format: extInfo.format,
      mimeType: mime || extInfo.mime,
    };
  }

  if (input.resourceType === 'media') {
    return {
      isMedia: true,
      kind: extInfo?.kind || 'media',
      format: extInfo?.format || 'mp4',
      mimeType: mime || extInfo?.mime || 'application/octet-stream',
    };
  }

  return { isMedia: false, kind: 'media', format: 'unknown', mimeType: mime };
}

export function buildMediaResourceId(tabId: string, url: string): string {
  const hash = createHash('sha256').update(`${tabId}\0${url}`).digest('hex').slice(0, 10);
  return `media_${hash}`;
}

export type ParsedHlsVariant = {
  url: string;
  kind: 'video' | 'audio';
  bandwidth?: number;
  width?: number;
  height?: number;
  codecs?: string;
  language?: string;
  label?: string;
};

export type ParsedHlsPlaylist = {
  isMaster: boolean;
  drmProtected: boolean;
  variants: ParsedHlsVariant[];
  initMapUrl?: string;
  segmentUrls: string[];
};

function parseAttrList(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const regex = /([A-Z0-9-]+)=("([^"]*)"|[^,]*)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(raw)) !== null) {
    const key = match[1]!;
    const val = match[3] !== undefined ? match[3] : (match[2] ?? '').trim();
    attrs[key] = val;
  }
  return attrs;
}

function safeResolveUrl(ref: string, baseUrl: string): string | null {
  try {
    const resolved = new URL(ref.trim(), baseUrl);
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

/**
 * Pure RFC 8216 HLS playlist parser: extracts master quality/audio variants, detects DRM/encrypted
 * `#EXT-X-KEY` streams, and collects unencrypted media segment URLs for optional stream assembly.
 */
export function parseHlsPlaylist(text: string, baseUrl: string): ParsedHlsPlaylist {
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  let drmProtected = false;
  let isMaster = false;
  const variants: ParsedHlsVariant[] = [];
  const segmentUrls: string[] = [];
  let initMapUrl: string | undefined;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    if (!line) continue;

    if (line.startsWith('#EXT-X-KEY:') || line.startsWith('#EXT-X-SESSION-KEY:')) {
      const attrs = parseAttrList(line.slice(line.indexOf(':') + 1));
      const method = (attrs.METHOD || '').toUpperCase();
      if (method && method !== 'NONE') {
        drmProtected = true;
      }
      continue;
    }

    if (line.startsWith('#EXT-X-MEDIA:')) {
      const attrs = parseAttrList(line.slice('#EXT-X-MEDIA:'.length));
      if ((attrs.TYPE || '').toUpperCase() === 'AUDIO' && attrs.URI) {
        const resolved = safeResolveUrl(attrs.URI, baseUrl);
        if (resolved) {
          isMaster = true;
          variants.push({
            url: resolved,
            kind: 'audio',
            ...(attrs.LANGUAGE ? { language: attrs.LANGUAGE } : {}),
            ...(attrs.NAME ? { label: attrs.NAME } : {}),
          });
        }
      }
      continue;
    }

    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      isMaster = true;
      const attrs = parseAttrList(line.slice('#EXT-X-STREAM-INF:'.length));
      let nextUri = '';
      for (let j = i + 1; j < lines.length; j += 1) {
        const cand = lines[j]!;
        if (!cand || cand.startsWith('#')) continue;
        nextUri = cand;
        i = j;
        break;
      }
      const resolved = nextUri ? safeResolveUrl(nextUri, baseUrl) : null;
      if (resolved) {
        const bandwidth = Number(attrs.BANDWIDTH || attrs['AVERAGE-BANDWIDTH']);
        let width: number | undefined;
        let height: number | undefined;
        if (attrs.RESOLUTION) {
          const resMatch = attrs.RESOLUTION.match(/^(\d+)x(\d+)$/i);
          if (resMatch) {
            width = Number(resMatch[1]);
            height = Number(resMatch[2]);
          }
        }
        variants.push({
          url: resolved,
          kind: 'video',
          ...(Number.isFinite(bandwidth) && bandwidth > 0 ? { bandwidth } : {}),
          ...(width ? { width } : {}),
          ...(height ? { height } : {}),
          ...(attrs.CODECS ? { codecs: attrs.CODECS } : {}),
          ...(height ? { label: `${height}p` } : {}),
        });
      }
      continue;
    }

    if (line.startsWith('#EXT-X-MAP:')) {
      const attrs = parseAttrList(line.slice('#EXT-X-MAP:'.length));
      if (attrs.URI) {
        const resolved = safeResolveUrl(attrs.URI, baseUrl);
        if (resolved) initMapUrl = resolved;
      }
      continue;
    }

    if (!line.startsWith('#')) {
      const resolved = safeResolveUrl(line, baseUrl);
      if (resolved && segmentUrls.length < MAX_HLS_SEGMENTS) {
        segmentUrls.push(resolved);
      }
    }
  }

  return {
    isMaster,
    drmProtected,
    variants,
    ...(initMapUrl ? { initMapUrl } : {}),
    segmentUrls,
  };
}

export type ParsedDashVariant = {
  url: string;
  kind: 'video' | 'audio';
  mimeType: string;
  bandwidth?: number;
  width?: number;
  height?: number;
  codecs?: string;
  language?: string;
  label?: string;
};

export type ParsedDashManifest = {
  drmProtected: boolean;
  variants: ParsedDashVariant[];
};

function readXmlAttr(tagAttrs: string, attrName: string): string | undefined {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const m = tagAttrs.match(re);
  return m ? (m[1] ?? m[2]) : undefined;
}

/**
 * Pure ISO/IEC 23009-1 MPEG-DASH MPD parser: detects `<ContentProtection>` DRM and extracts
 * direct `<BaseURL>` video/audio `<Representation>` streams without external XML dependencies.
 */
export function parseDashMpd(xml: string, baseUrl: string): ParsedDashManifest {
  const drmProtected = /<ContentProtection\b/i.test(xml);
  const variants: ParsedDashVariant[] = [];
  const seenUrls = new Set<string>();

  const beforePeriod = xml.split(/<Period\b/i)[0] || '';
  const mpdBaseMatch = beforePeriod.match(/<BaseURL[^>]*>([^<]+)<\/BaseURL>/i);
  const rootBase = (mpdBaseMatch?.[1] && safeResolveUrl(mpdBaseMatch[1], baseUrl)) || baseUrl;

  const adaptRegex = /<AdaptationSet\b([^>]*)>([\s\S]*?)<\/AdaptationSet>/gi;
  let adaptMatch: RegExpExecArray | null;
  while ((adaptMatch = adaptRegex.exec(xml)) !== null) {
    const adaptAttrs = adaptMatch[1] || '';
    const adaptBody = adaptMatch[2] || '';
    const adaptMime = normalizeMimeType(readXmlAttr(adaptAttrs, 'mimeType'));
    const adaptContent = (readXmlAttr(adaptAttrs, 'contentType') || '').toLowerCase();
    const lang = readXmlAttr(adaptAttrs, 'lang');
    const beforeRep = adaptBody.split(/<Representation\b/i)[0] || '';
    const adaptBaseMatch = beforeRep.match(/<BaseURL[^>]*>([^<]+)<\/BaseURL>/i);
    const adaptBase = (adaptBaseMatch?.[1] && safeResolveUrl(adaptBaseMatch[1], rootBase)) || rootBase;

    const repRegex = /<Representation\b([^>]*)(?:\/>|>([\s\S]*?)<\/Representation>)/gi;
    let repMatch: RegExpExecArray | null;
    while ((repMatch = repRegex.exec(adaptBody)) !== null) {
      const repAttrs = repMatch[1] || '';
      const repBody = repMatch[2] || '';
      const repMime = normalizeMimeType(readXmlAttr(repAttrs, 'mimeType')) || adaptMime;
      const isAudio = adaptContent === 'audio' || repMime.startsWith('audio/');
      const isVideo = adaptContent === 'video' || repMime.startsWith('video/');
      if (!isAudio && !isVideo) continue;

      const repBaseMatch = repBody.match(/<BaseURL[^>]*>([^<]+)<\/BaseURL>/i);
      const streamUrl = repBaseMatch?.[1] ? safeResolveUrl(repBaseMatch[1], adaptBase) : null;
      if (!streamUrl || seenUrls.has(streamUrl)) continue;
      seenUrls.add(streamUrl);

      const bandwidth = Number(readXmlAttr(repAttrs, 'bandwidth'));
      const width = Number(readXmlAttr(repAttrs, 'width'));
      const height = Number(readXmlAttr(repAttrs, 'height'));
      const codecs = readXmlAttr(repAttrs, 'codecs');
      variants.push({
        url: streamUrl,
        kind: isAudio ? 'audio' : 'video',
        mimeType: repMime || (isAudio ? 'audio/mp4' : 'video/mp4'),
        ...(Number.isFinite(bandwidth) && bandwidth > 0 ? { bandwidth } : {}),
        ...(Number.isFinite(width) && width > 0 ? { width } : {}),
        ...(Number.isFinite(height) && height > 0 ? { height } : {}),
        ...(codecs ? { codecs } : {}),
        ...(lang ? { language: lang } : {}),
        ...(Number.isFinite(height) && height > 0 ? { label: `${height}p` } : isAudio && lang ? { label: lang } : {}),
      });
    }
  }

  return { drmProtected, variants };
}

function sanitizeMediaFilename(rawName: string, fallbackFormat: string): string {
  const cleaned = basename(rawName || '')
    .replace(/[\0<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
  const safeExt = fallbackFormat && fallbackFormat !== 'unknown' ? `.${fallbackFormat}` : '.bin';
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    return `media-${Date.now()}${safeExt}`;
  }
  const existingExt = extname(cleaned);
  if (!existingExt || !/^\.[a-z0-9]{2,5}$/i.test(existingExt)) {
    return `${cleaned}${safeExt}`;
  }
  return cleaned;
}

/**
 * Builds Referer/Origin headers compatible with Chromium `session.fetch`'s default
 * `strict-origin-when-cross-origin` referrer policy (NetworkServiceNetworkDelegate cancels
 * cross-origin requests whose Referer contains path/query segments).
 */
export function buildSessionFetchHeaders(targetUrl: string, pageUrl: string): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!/^https?:\/\//i.test(pageUrl)) return headers;
  try {
    const page = new URL(pageUrl);
    const target = new URL(targetUrl);
    if (page.protocol === 'https:' && target.protocol === 'http:') {
      return headers;
    }
    if (page.origin === target.origin) {
      headers.Referer = `${page.origin}${page.pathname}${page.search}`;
    } else {
      headers.Referer = `${page.origin}/`;
      headers.Origin = page.origin;
    }
  } catch {
    // ignore malformed URLs
  }
  return headers;
}

function inferFilenameFromUrl(url: string, format: string, hint?: string): string {
  if (hint) return sanitizeMediaFilename(hint, format);
  try {
    const parsed = new URL(url);
    const tail = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
    if (tail && tail.length >= 2) {
      return sanitizeMediaFilename(tail, format);
    }
  } catch {
    // ignore
  }
  return sanitizeMediaFilename(`media-${Date.now()}`, format);
}

/**
 * Passive per-tab media resource registry populated by Electron `session.webRequest.onResponseStarted`
 * and enriched by DOM `<video>`/`<audio>` scans and RFC/ISO manifest parsing. Never stores cookies or
 * auth headers, and deduplicates HTTP 206 partial-range bursts into a single clean media entry.
 */
export class BrowserMediaObserverStore {
  private readonly byTab = new Map<string, Map<string, BrowserObservedMediaResource>>();
  private readonly drmTabs = new Set<string>();

  constructor(private readonly onTabCountChanged?: (tabId: string, count: number) => void) {}

  getTabCount(tabId: string): number {
    return this.byTab.get(tabId)?.size ?? 0;
  }

  isTabDrmDetected(tabId: string): boolean {
    return this.drmTabs.has(tabId);
  }

  setTabDrmDetected(tabId: string, detected: boolean): void {
    if (detected) this.drmTabs.add(tabId);
    else this.drmTabs.delete(tabId);
  }

  clearTab(tabId: string): void {
    const prev = this.getTabCount(tabId);
    this.byTab.delete(tabId);
    this.drmTabs.delete(tabId);
    if (prev > 0) this.onTabCountChanged?.(tabId, 0);
  }

  clearAll(): void {
    const tabIds = [...this.byTab.keys()];
    this.byTab.clear();
    this.drmTabs.clear();
    for (const id of tabIds) this.onTabCountChanged?.(id, 0);
  }

  recordNetworkResponse(input: {
    tabId: string;
    url: string;
    statusCode: number;
    mimeType?: string;
    contentLength?: number;
    contentRange?: string;
    contentDisposition?: string;
    resourceType?: string;
    pageUrl?: string;
  }): BrowserObservedMediaResource | null {
    if (input.statusCode < 200 || input.statusCode >= 300) return null;
    if (!/^https?:\/\//i.test(input.url)) return null;

    const filenameHint = parseContentDispositionFilename(input.contentDisposition);
    const classified = classifyMediaKindAndFormat({
      url: input.url,
      mimeType: input.mimeType,
      resourceType: input.resourceType,
      filenameHint,
    });
    if (!classified.isMedia) return null;

    const rangeTotal = parseContentRangeTotalBytes(input.contentRange);
    const totalLength =
      rangeTotal ??
      (typeof input.contentLength === 'number' && Number.isFinite(input.contentLength) && input.contentLength > 0
        ? input.contentLength
        : undefined);

    return this.upsertResource(input.tabId, {
      resource_id: buildMediaResourceId(input.tabId, input.url),
      url: input.url,
      kind: classified.kind,
      format: classified.format,
      mime_type: classified.mimeType,
      ...(filenameHint ? { filename_hint: filenameHint } : {}),
      ...(totalLength ? { content_length: totalLength } : {}),
      is_partial_range: input.statusCode === 206 || Boolean(input.contentRange),
      request_count: 1,
      drm_protected: false,
      source: 'network',
      ...(input.pageUrl ? { page_url: input.pageUrl } : {}),
      observed_at: new Date().toISOString(),
    });
  }

  registerDiscoveredResources(
    tabId: string,
    items: Array<
      Omit<BrowserObservedMediaResource, 'resource_id' | 'observed_at' | 'request_count'> & {
        request_count?: number;
      }
    >,
  ): BrowserObservedMediaResource[] {
    const out: BrowserObservedMediaResource[] = [];
    const now = new Date().toISOString();
    for (const item of items) {
      if (!/^https?:\/\//i.test(item.url)) continue;
      const saved = this.upsertResource(tabId, {
        ...item,
        resource_id: buildMediaResourceId(tabId, item.url),
        request_count: item.request_count ?? 1,
        observed_at: now,
      });
      if (saved) out.push(saved);
    }
    return out;
  }

  private upsertResource(tabId: string, incoming: BrowserObservedMediaResource): BrowserObservedMediaResource {
    let tabMap = this.byTab.get(tabId);
    if (!tabMap) {
      tabMap = new Map();
      this.byTab.set(tabId, tabMap);
    }
    const prevSize = tabMap.size;
    const existing = tabMap.get(incoming.url);
    let merged: BrowserObservedMediaResource;
    if (existing) {
      merged = {
        ...existing,
        ...incoming,
        kind: existing.kind !== 'media' ? existing.kind : incoming.kind,
        format: existing.format !== 'unknown' ? existing.format : incoming.format,
        mime_type: existing.mime_type || incoming.mime_type,
        filename_hint: existing.filename_hint || incoming.filename_hint,
        content_length: Math.max(existing.content_length ?? 0, incoming.content_length ?? 0) || undefined,
        is_partial_range: existing.is_partial_range || incoming.is_partial_range,
        request_count: existing.request_count + incoming.request_count,
        drm_protected: existing.drm_protected || incoming.drm_protected,
        width: incoming.width ?? existing.width,
        height: incoming.height ?? existing.height,
        bandwidth: incoming.bandwidth ?? existing.bandwidth,
        codecs: incoming.codecs ?? existing.codecs,
        language: incoming.language ?? existing.language,
        label: incoming.label ?? existing.label,
        parent_resource_id: existing.parent_resource_id ?? incoming.parent_resource_id,
      };
      // Move updated item to tail so recency order stays fresh
      tabMap.delete(incoming.url);
    } else {
      merged = incoming;
    }
    tabMap.set(incoming.url, merged);

    while (tabMap.size > MAX_MEDIA_RESOURCES_PER_TAB) {
      const oldestKey = tabMap.keys().next().value;
      if (!oldestKey) break;
      tabMap.delete(oldestKey);
    }

    if (tabMap.size !== prevSize) {
      this.onTabCountChanged?.(tabId, tabMap.size);
    }
    return merged;
  }

  listTabResources(tabId: string): BrowserObservedMediaResource[] {
    const tabMap = this.byTab.get(tabId);
    if (!tabMap) return [];
    // Newest first, prioritizing full/larger streams and manifests
    return [...tabMap.values()].reverse();
  }

  findResource(tabId: string, query: { resourceId?: string; url?: string }): BrowserObservedMediaResource | null {
    const tabMap = this.byTab.get(tabId);
    if (!tabMap) return null;
    if (query.url) {
      const direct = tabMap.get(query.url.trim());
      if (direct) return direct;
    }
    if (query.resourceId) {
      const targetId = query.resourceId.trim();
      for (const item of tabMap.values()) {
        if (item.resource_id === targetId) return item;
      }
    }
    return null;
  }
}

export function buildDomMediaInspectExpr(selector?: string): string {
  const selectorJson = JSON.stringify((selector || '').trim());
  return `(() => {
    const sel = ${selectorJson};
    const root = sel ? document.querySelector(sel) : document;
    const docs = [];
    const seenDocs = new Set();
    const collectDocs = (doc) => {
      if (!doc || seenDocs.has(doc)) return;
      seenDocs.add(doc);
      docs.push(doc);
      try {
        for (const fr of Array.from(doc.querySelectorAll('iframe, frame'))) {
          try { if (fr.contentDocument) collectDocs(fr.contentDocument); } catch {}
        }
      } catch {}
    };
    if (root === document) collectDocs(document);
    else if (root) docs.push(root);

    const domMedia = [];
    const seenEls = new Set();
    for (const scope of docs) {
      for (const el of Array.from(scope.querySelectorAll('video, audio')).slice(0, 24)) {
        if (seenEls.has(el)) continue;
        seenEls.add(el);
        const tag = el.tagName.toLowerCase();
        const currentSrc = String(el.currentSrc || '').trim();
        const srcAttr = String(el.getAttribute('src') || '').trim();
        const sources = Array.from(el.querySelectorAll('source')).slice(0, 16).map((s) => ({
          src: String(s.src || s.getAttribute('src') || '').trim(),
          ...(s.type ? { type: String(s.type) } : {}),
          ...(s.getAttribute('label') ? { label: String(s.getAttribute('label')) } : {}),
        })).filter((s) => Boolean(s.src));
        const tracks = Array.from(el.querySelectorAll('track')).slice(0, 16).map((t) => ({
          kind: String(t.kind || 'subtitles'),
          ...(t.label ? { label: String(t.label) } : {}),
          ...(t.srclang ? { srclang: String(t.srclang) } : {}),
          ...(t.src ? { src: String(t.src) } : {}),
        }));
        const isVideo = tag === 'video';
        const dur = Number.isFinite(el.duration) ? Number(el.duration.toFixed(2)) : null;
        const drm = Boolean(el.mediaKeys);
        domMedia.push({
          tag: isVideo ? 'video' : 'audio',
          current_src: currentSrc,
          ...(srcAttr ? { src: srcAttr } : {}),
          sources,
          tracks,
          ...(isVideo && el.poster ? { poster: String(el.poster) } : {}),
          ...(isVideo && el.videoWidth > 0 ? { width: el.videoWidth } : {}),
          ...(isVideo && el.videoHeight > 0 ? { height: el.videoHeight } : {}),
          duration: dur,
          current_time: Number.isFinite(el.currentTime) ? Number(el.currentTime.toFixed(2)) : 0,
          ready_state: Number(el.readyState || 0),
          paused: Boolean(el.paused),
          muted: Boolean(el.muted),
          is_blob: currentSrc.startsWith('blob:') || srcAttr.startsWith('blob:'),
          drm_protected: drm,
          ...(el.audioTracks && typeof el.audioTracks.length === 'number' ? { audio_track_count: el.audioTracks.length } : {}),
          ...(el.videoTracks && typeof el.videoTracks.length === 'number' ? { video_track_count: el.videoTracks.length } : {}),
          text_track_count: el.textTracks && typeof el.textTracks.length === 'number' ? el.textTracks.length : tracks.length,
        });
      }
    }

    const ogVideos = [];
    const ogAudios = [];
    const metaTitle = document.querySelector('meta[property="og:title"]')?.getAttribute('content') || document.title || '';
    const metaPoster = document.querySelector('meta[property="og:image"]')?.getAttribute('content') || '';
    const ogVideoUrl =
      document.querySelector('meta[property="og:video:secure_url"]')?.getAttribute('content') ||
      document.querySelector('meta[property="og:video:url"]')?.getAttribute('content') ||
      document.querySelector('meta[property="og:video"]')?.getAttribute('content') || '';
    if (ogVideoUrl) {
      const mime = document.querySelector('meta[property="og:video:type"]')?.getAttribute('content') || undefined;
      const w = Number(document.querySelector('meta[property="og:video:width"]')?.getAttribute('content') || 0);
      const h = Number(document.querySelector('meta[property="og:video:height"]')?.getAttribute('content') || 0);
      ogVideos.push({
        url: ogVideoUrl,
        ...(mime ? { mime_type: mime } : {}),
        ...(w > 0 ? { width: w } : {}),
        ...(h > 0 ? { height: h } : {}),
      });
    }
    const ogAudioUrl =
      document.querySelector('meta[property="og:audio:secure_url"]')?.getAttribute('content') ||
      document.querySelector('meta[property="og:audio"]')?.getAttribute('content') || '';
    if (ogAudioUrl) {
      const mime = document.querySelector('meta[property="og:audio:type"]')?.getAttribute('content') || undefined;
      ogAudios.push({ url: ogAudioUrl, ...(mime ? { mime_type: mime } : {}) });
    }

    const jsonLdMedia = [];
    for (const script of Array.from(document.querySelectorAll('script[type="application/ld+json"]')).slice(0, 10)) {
      try {
        const parsed = JSON.parse(script.textContent || '');
        const nodes = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.['@graph']) ? parsed['@graph'] : [parsed]);
        for (const node of nodes) {
          if (!node || typeof node !== 'object') continue;
          const t = String(node['@type'] || '');
          if (!/VideoObject|AudioObject/i.test(t)) continue;
          jsonLdMedia.push({
            type: t,
            ...(typeof node.name === 'string' ? { name: node.name.slice(0, 160) } : {}),
            ...(typeof node.contentUrl === 'string' ? { content_url: node.contentUrl } : {}),
            ...(typeof node.embedUrl === 'string' ? { embed_url: node.embedUrl } : {}),
            ...(typeof node.encodingFormat === 'string' ? { encoding_format: node.encodingFormat } : {}),
            ...(typeof node.duration === 'string' ? { duration: node.duration } : {}),
            ...(typeof node.thumbnailUrl === 'string' ? { thumbnail_url: node.thumbnailUrl } : {}),
          });
        }
      } catch {}
    }

    return {
      dom_media: domMedia,
      metadata: {
        ...(metaTitle ? { title: metaTitle.slice(0, 160) } : {}),
        ...(metaPoster ? { poster: metaPoster } : {}),
        og_videos: ogVideos,
        og_audios: ogAudios,
        json_ld_media: jsonLdMedia,
      },
    };
  })()`;
}

function formatByteSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '未知大小';
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

async function fetchSmallTextWithSession(
  ses: Session,
  url: string,
  refererUrl: string,
  timeoutMs = 8_000,
): Promise<string | null> {
  if (typeof ses.fetch !== 'function') return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const headers = buildSessionFetchHeaders(url, refererUrl);
    const resp = await ses.fetch(url, {
      method: 'GET',
      headers,
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!resp.ok) return null;
    const len = Number(resp.headers.get('content-length') || 0);
    if (len > MAX_MANIFEST_FETCH_BYTES) return null;
    const text = await resp.text();
    return text.length <= MAX_MANIFEST_FETCH_BYTES ? text : text.slice(0, MAX_MANIFEST_FETCH_BYTES);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function inspectTabMedia(input: {
  tabId: string;
  pageUrl: string;
  pageTitle: string;
  selector?: string;
  inspectManifests?: boolean;
  observer: BrowserMediaObserverStore;
  evaluateJson: <T>(expr: string) => Promise<T>;
  guestSession?: Session;
}): Promise<BrowserMediaInspectResult> {
  const domRes = await input
    .evaluateJson<{ dom_media: BrowserDomMediaElement[]; metadata: BrowserPageMediaMetadata }>(
      buildDomMediaInspectExpr(input.selector),
    )
    .catch(() => ({
      dom_media: [] as BrowserDomMediaElement[],
      metadata: { og_videos: [], og_audios: [], json_ld_media: [] } as BrowserPageMediaMetadata,
    }));

  const domMedia = Array.isArray(domRes?.dom_media) ? domRes.dom_media : [];
  const metadata: BrowserPageMediaMetadata = domRes?.metadata ?? {
    og_videos: [],
    og_audios: [],
    json_ld_media: [],
  };

  let drmDetected = domMedia.some((m) => m.drm_protected);
  const discovered: Array<
    Omit<BrowserObservedMediaResource, 'resource_id' | 'observed_at' | 'request_count'>
  > = [];

  for (const el of domMedia) {
    const candidates = [
      ...(el.current_src && !el.current_src.startsWith('blob:') ? [{ url: el.current_src, type: undefined, label: undefined }] : []),
      ...(el.src && !el.src.startsWith('blob:') ? [{ url: el.src, type: undefined, label: undefined }] : []),
      ...el.sources.map((s) => ({ url: s.src, type: s.type, label: s.label })),
    ];
    for (const c of candidates) {
      if (!/^https?:\/\//i.test(c.url)) continue;
      const cls = classifyMediaKindAndFormat({ url: c.url, mimeType: c.type, resourceType: 'media' });
      discovered.push({
        url: c.url,
        kind: el.tag === 'audio' ? 'audio' : cls.kind,
        format: cls.format,
        mime_type: cls.mimeType || (el.tag === 'audio' ? 'audio/mpeg' : 'video/mp4'),
        is_partial_range: false,
        drm_protected: el.drm_protected,
        source: 'dom',
        ...(el.width ? { width: el.width } : {}),
        ...(el.height ? { height: el.height } : {}),
        ...(c.label ? { label: c.label } : {}),
        page_url: input.pageUrl,
      });
    }
  }

  for (const ogv of metadata.og_videos) {
    if (!/^https?:\/\//i.test(ogv.url)) continue;
    const cls = classifyMediaKindAndFormat({ url: ogv.url, mimeType: ogv.mime_type, resourceType: 'media' });
    discovered.push({
      url: ogv.url,
      kind: cls.kind === 'media' ? 'video' : cls.kind,
      format: cls.format,
      mime_type: cls.mimeType || 'video/mp4',
      is_partial_range: false,
      drm_protected: false,
      source: 'metadata',
      ...(ogv.width ? { width: ogv.width } : {}),
      ...(ogv.height ? { height: ogv.height } : {}),
      page_url: input.pageUrl,
    });
  }
  for (const oga of metadata.og_audios) {
    if (!/^https?:\/\//i.test(oga.url)) continue;
    const cls = classifyMediaKindAndFormat({ url: oga.url, mimeType: oga.mime_type, resourceType: 'media' });
    discovered.push({
      url: oga.url,
      kind: 'audio',
      format: cls.format,
      mime_type: cls.mimeType || 'audio/mpeg',
      is_partial_range: false,
      drm_protected: false,
      source: 'metadata',
      page_url: input.pageUrl,
    });
  }
  for (const ld of metadata.json_ld_media) {
    if (!ld.content_url || !/^https?:\/\//i.test(ld.content_url)) continue;
    const cls = classifyMediaKindAndFormat({ url: ld.content_url, mimeType: ld.encoding_format, resourceType: 'media' });
    const hintedName = ld.name?.trim() ? sanitizeMediaFilename(ld.name.trim().slice(0, 80), cls.format) : undefined;
    discovered.push({
      url: ld.content_url,
      kind: /AudioObject/i.test(ld.type) ? 'audio' : cls.kind === 'media' ? 'video' : cls.kind,
      format: cls.format,
      mime_type: cls.mimeType || (/AudioObject/i.test(ld.type) ? 'audio/mpeg' : 'video/mp4'),
      ...(hintedName ? { filename_hint: hintedName } : {}),
      is_partial_range: false,
      drm_protected: false,
      source: 'metadata',
      page_url: input.pageUrl,
    });
  }

  if (discovered.length > 0) {
    input.observer.registerDiscoveredResources(input.tabId, discovered);
  }

  // Optionally inspect observed non-DRM HLS / DASH manifests using open RFC 8216 / ISO 23009-1 standards
  if (input.inspectManifests !== false && input.guestSession) {
    const manifests = input.observer
      .listTabResources(input.tabId)
      .filter((r) => r.kind === 'manifest_hls' || r.kind === 'manifest_dash')
      .slice(0, MAX_MANIFESTS_PER_INSPECT);

    for (const manifest of manifests) {
      const text = await fetchSmallTextWithSession(input.guestSession, manifest.url, input.pageUrl);
      if (!text) continue;
      if (manifest.kind === 'manifest_hls') {
        const parsed = parseHlsPlaylist(text, manifest.url);
        if (parsed.drmProtected) {
          drmDetected = true;
          input.observer.registerDiscoveredResources(input.tabId, [
            {
              ...manifest,
              drm_protected: true,
            },
          ]);
        }
        if (parsed.variants.length > 0) {
          input.observer.registerDiscoveredResources(
            input.tabId,
            parsed.variants.map((v) => ({
              url: v.url,
              kind: v.kind === 'audio' ? 'audio' : 'manifest_hls',
              format: extractMediaExtensionFromUrlOrName(v.url).replace(/^\./, '') || 'm3u8',
              mime_type: v.kind === 'audio' ? 'audio/mp4' : 'application/vnd.apple.mpegurl',
              is_partial_range: false,
              drm_protected: parsed.drmProtected,
              source: 'manifest_variant' as const,
              ...(v.width ? { width: v.width } : {}),
              ...(v.height ? { height: v.height } : {}),
              ...(v.bandwidth ? { bandwidth: v.bandwidth } : {}),
              ...(v.codecs ? { codecs: v.codecs } : {}),
              ...(v.language ? { language: v.language } : {}),
              ...(v.label ? { label: v.label } : {}),
              parent_resource_id: manifest.resource_id,
              page_url: input.pageUrl,
            })),
          );
        }
      } else if (manifest.kind === 'manifest_dash') {
        const parsed = parseDashMpd(text, manifest.url);
        if (parsed.drmProtected) {
          drmDetected = true;
          input.observer.registerDiscoveredResources(input.tabId, [
            {
              ...manifest,
              drm_protected: true,
            },
          ]);
        }
        if (parsed.variants.length > 0) {
          input.observer.registerDiscoveredResources(
            input.tabId,
            parsed.variants.map((v) => ({
              url: v.url,
              kind: v.kind,
              format:
                extractMediaExtensionFromUrlOrName(v.url).replace(/^\./, '') ||
                (v.kind === 'audio' ? 'm4a' : 'mp4'),
              mime_type: v.mimeType,
              is_partial_range: false,
              drm_protected: parsed.drmProtected,
              source: 'manifest_variant' as const,
              ...(v.width ? { width: v.width } : {}),
              ...(v.height ? { height: v.height } : {}),
              ...(v.bandwidth ? { bandwidth: v.bandwidth } : {}),
              ...(v.codecs ? { codecs: v.codecs } : {}),
              ...(v.language ? { language: v.language } : {}),
              ...(v.label ? { label: v.label } : {}),
              parent_resource_id: manifest.resource_id,
              page_url: input.pageUrl,
            })),
          );
        }
      }
    }
  }

  input.observer.setTabDrmDetected(input.tabId, drmDetected);
  const resources = input.observer.listTabResources(input.tabId);
  if (resources.some((r) => r.drm_protected)) {
    drmDetected = true;
    input.observer.setTabDrmDetected(input.tabId, true);
  }

  const lines: string[] = [];
  lines.push(`# 页面媒体资源摘要（${input.pageTitle || input.pageUrl}）`);
  if (drmDetected) {
    lines.push('> 注意：检测到受 DRM / 加密保护的媒体流，受控下载将自动拒绝受保护资源。');
  }
  if (domMedia.length > 0) {
    lines.push(`- DOM 媒体节点：${domMedia.length} 个`);
    for (const el of domMedia.slice(0, 8)) {
      const dim = el.width && el.height ? `${el.width}x${el.height}` : '未知尺寸';
      const dur = el.duration !== null ? `${el.duration}s` : '未知时长';
      lines.push(
        `  - <${el.tag}> ${dim} · ${dur}${el.is_blob ? ' · MSE/blob' : ''}${el.drm_protected ? ' · DRM' : ''}`,
      );
    }
  }
  if (resources.length === 0) {
    lines.push('- 暂未捕获到可下载的音视频资源（若页面视频尚未开始加载，可先点击播放后重新读取）。');
  } else {
    lines.push(`- 已捕获媒体资源：${resources.length} 条`);
    for (const res of resources.slice(0, 20)) {
      const metaParts = [
        res.kind,
        res.format.toUpperCase(),
        res.width && res.height ? `${res.width}x${res.height}` : res.label || '',
        res.content_length ? formatByteSize(res.content_length) : '',
        res.drm_protected ? 'DRM受保护' : '',
      ].filter(Boolean);
      lines.push(`  - [${res.resource_id}] ${metaParts.join(' · ')} — ${res.url}`);
    }
  }

  return {
    tab_id: input.tabId,
    url: input.pageUrl,
    title: input.pageTitle,
    drm_detected: drmDetected,
    dom_media: domMedia,
    metadata,
    resources,
    content: lines.join('\n'),
  };
}

async function streamResponseToWriteStream(
  resp: Response,
  ws: ReturnType<typeof createWriteStream>,
  currentBytes: number,
  maxBytes: number,
): Promise<number> {
  let written = currentBytes;
  if (!resp.body) {
    const ab = await resp.arrayBuffer();
    const buf = Buffer.from(ab);
    if (written + buf.length > maxBytes) {
      throw new Error(`MEDIA_TOO_LARGE: 媒体体积超出上限（${formatByteSize(maxBytes)}）。`);
    }
    if (buf.length > 0) {
      await new Promise<void>((resolve, reject) => {
        ws.write(buf, (err) => (err ? reject(err) : resolve()));
      });
      written += buf.length;
    }
    return written;
  }

  const reader = resp.body.getReader();
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (written + value.byteLength > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error(`MEDIA_TOO_LARGE: 媒体体积超出上限（${formatByteSize(maxBytes)}）。`);
      }
      const chunk = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
      await new Promise<void>((resolve, reject) => {
        ws.write(chunk, (err) => (err ? reject(err) : resolve()));
      });
      written += chunk.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  return written;
}

/**
 * Downloads an observed, non-DRM media resource using the exact Delegate guest session
 * (`session.fetch` + Referer/Origin) without exposing cookies or auth headers to plugins.
 * Supports direct media streams (MP4/M4A/M4S/MP3/WebM/etc.) and unencrypted HLS (.m3u8) assembly.
 */
export async function saveControlledMediaToDisk(input: {
  tabId: string;
  pageUrl: string;
  resourceId?: string;
  url?: string;
  filename?: string;
  maxBytes?: number;
  timeoutMs?: number;
  downloadsDir: string;
  observer: BrowserMediaObserverStore;
  guestSession: Session;
}): Promise<BrowserSaveMediaResult> {
  const startedAt = Date.now();
  const rawUrl = input.url?.trim();
  if (rawUrl && rawUrl.startsWith('blob:')) {
    throw new Error(
      'MEDIA_BLOB_UNSUPPORTED: blob: 地址无法直接下载，请先调用 browser.read({ mode: "media" }) 选择网络层捕获的真实媒体 resource_id。',
    );
  }

  const resource = input.observer.findResource(input.tabId, {
    resourceId: input.resourceId,
    url: rawUrl,
  });
  if (!resource) {
    throw new Error(
      'MEDIA_URL_NOT_OBSERVED: 目标媒体未在当前标签页中被观察到，受控下载仅允许保存当前页面已加载的音视频资源。',
    );
  }
  if (!/^https?:\/\//i.test(resource.url)) {
    throw new Error('MEDIA_INVALID_PROTOCOL: 仅支持下载 http/https 协议的媒体资源。');
  }
  if (resource.drm_protected || input.observer.isTabDrmDetected(input.tabId)) {
    throw new Error('MEDIA_DRM_PROTECTED: 检测到受 DRM 或加密保护的媒体流，已拒绝下载。');
  }
  if (typeof input.guestSession.fetch !== 'function') {
    throw new Error('MEDIA_SESSION_FETCH_UNAVAILABLE: 当前运行环境不支持同会话受控下载。');
  }

  const maxBytes = Math.max(
    1024,
    Math.min(HARD_MEDIA_MAX_BYTES, Math.round(input.maxBytes ?? DEFAULT_MEDIA_MAX_BYTES)),
  );
  const timeoutMs = Math.max(3_000, Math.min(180_000, Math.round(input.timeoutMs ?? DEFAULT_MEDIA_TIMEOUT_MS)));

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  mkdirSync(input.downloadsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const shortId = randomUUID().slice(0, 6);

  let tempPath = '';
  let finalPath = '';

  try {
    // Handle HLS (.m3u8) non-DRM playlists cleanly by assembling init + media segments sequentially
    if (resource.kind === 'manifest_hls' || resource.format === 'm3u8') {
      const firstText = await fetchSmallTextWithSession(input.guestSession, resource.url, input.pageUrl, timeoutMs);
      if (!firstText) {
        throw new Error('MEDIA_HTTP_ERROR: 无法读取 HLS 播放清单。');
      }
      let parsed = parseHlsPlaylist(firstText, resource.url);
      if (parsed.drmProtected) {
        throw new Error('MEDIA_DRM_PROTECTED: 检测到加密 HLS 流（#EXT-X-KEY），已拒绝下载。');
      }
      let mediaPlaylistUrl = resource.url;
      if (parsed.isMaster && parsed.variants.length > 0 && parsed.segmentUrls.length === 0) {
        // Select highest-bandwidth video variant automatically when given a master playlist
        const preferred =
          [...parsed.variants]
            .filter((v) => v.kind === 'video')
            .sort((a, b) => (b.bandwidth ?? 0) - (a.bandwidth ?? 0))[0] ?? parsed.variants[0]!;
        mediaPlaylistUrl = preferred.url;
        const subText = await fetchSmallTextWithSession(input.guestSession, mediaPlaylistUrl, input.pageUrl, timeoutMs);
        if (!subText) {
          throw new Error('MEDIA_HTTP_ERROR: 无法读取 HLS 子清晰度清单。');
        }
        parsed = parseHlsPlaylist(subText, mediaPlaylistUrl);
        if (parsed.drmProtected) {
          throw new Error('MEDIA_DRM_PROTECTED: 检测到加密 HLS 子流（#EXT-X-KEY），已拒绝下载。');
        }
      }

      const segments = [
        ...(parsed.initMapUrl ? [parsed.initMapUrl] : []),
        ...parsed.segmentUrls,
      ];
      if (segments.length === 0) {
        throw new Error('MEDIA_EMPTY_PLAYLIST: HLS 清单中未包含可下载的媒体分片。');
      }

      const outExt = parsed.initMapUrl ? 'mp4' : 'ts';
      const outMime = parsed.initMapUrl ? 'video/mp4' : 'video/mp2t';
      const baseFilename = sanitizeMediaFilename(
        input.filename || resource.filename_hint || `stream-${stamp}`,
        outExt,
      );
      const normalizedFilename = baseFilename.endsWith('.m3u8')
        ? `${baseFilename.slice(0, -5)}.${outExt}`
        : baseFilename;
      const storedName = `${stamp}-${shortId}-${normalizedFilename}`;
      finalPath = join(input.downloadsDir, storedName);
      tempPath = `${finalPath}.part`;

      const ws = createWriteStream(tempPath);
      let totalBytes = 0;
      try {
        for (const segUrl of segments) {
          if (controller.signal.aborted) {
            throw new Error(`MEDIA_DOWNLOAD_TIMEOUT: HLS 媒体下载超时（${timeoutMs}ms）。`);
          }
          const segResp = await input.guestSession.fetch(segUrl, {
            method: 'GET',
            headers: buildSessionFetchHeaders(segUrl, input.pageUrl),
            redirect: 'follow',
            signal: controller.signal,
          });
          if (!segResp.ok) {
            throw new Error(`MEDIA_HTTP_ERROR: 拉取 HLS 分片失败（HTTP ${segResp.status}）。`);
          }
          const segMime = normalizeMimeType(segResp.headers.get('content-type') || '');
          if (segMime.startsWith('text/html')) {
            throw new Error('MEDIA_UNEXPECTED_CONTENT_TYPE: 分片返回了 HTML 页面，可能登录态已失效。');
          }
          totalBytes = await streamResponseToWriteStream(segResp, ws, totalBytes, maxBytes);
        }
        await new Promise<void>((resolve, reject) => {
          ws.end((err?: Error | null) => (err ? reject(err) : resolve()));
        });
      } catch (err) {
        ws.destroy();
        throw err;
      }

      renameSync(tempPath, finalPath);
      tempPath = '';
      return {
        ok: true,
        tab_id: input.tabId,
        resource_id: resource.resource_id,
        url: mediaPlaylistUrl,
        save_path: finalPath,
        filename: normalizedFilename,
        mime_type: outMime,
        bytes: totalBytes,
        duration_ms: Date.now() - startedAt,
        assembled_segments: segments.length,
      };
    }

    // Direct media stream (MP4 / M4A / M4S / MP3 / WebM / etc.)
    const resp = await input.guestSession.fetch(resource.url, {
      method: 'GET',
      headers: buildSessionFetchHeaders(resource.url, input.pageUrl),
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!resp.ok) {
      throw new Error(`MEDIA_HTTP_ERROR: 受控媒体下载失败（HTTP ${resp.status}）。`);
    }

    const respMime = normalizeMimeType(resp.headers.get('content-type') || '') || resource.mime_type;
    if (respMime.startsWith('text/html') || respMime === 'application/xhtml+xml') {
      throw new Error('MEDIA_UNEXPECTED_CONTENT_TYPE: 媒体链接返回了 HTML 页面，可能已过期或需要重新登录。');
    }

    const declaredLength = Number(resp.headers.get('content-length') || 0);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new Error(
        `MEDIA_TOO_LARGE: 媒体文件大小（${formatByteSize(declaredLength)}）超出上限（${formatByteSize(maxBytes)}）。`,
      );
    }

    const respFilenameHint =
      input.filename ||
      parseContentDispositionFilename(resp.headers.get('content-disposition') || undefined) ||
      resource.filename_hint;
    const finalFilename = inferFilenameFromUrl(resource.url, resource.format, respFilenameHint);
    const storedName = `${stamp}-${shortId}-${finalFilename}`;
    finalPath = join(input.downloadsDir, storedName);
    tempPath = `${finalPath}.part`;

    const ws = createWriteStream(tempPath);
    let totalBytes = 0;
    try {
      totalBytes = await streamResponseToWriteStream(resp, ws, 0, maxBytes);
      await new Promise<void>((resolve, reject) => {
        ws.end((err?: Error | null) => (err ? reject(err) : resolve()));
      });
    } catch (err) {
      ws.destroy();
      throw err;
    }

    if (totalBytes === 0) {
      throw new Error('MEDIA_EMPTY_RESPONSE: 媒体文件响应体为空。');
    }

    renameSync(tempPath, finalPath);
    tempPath = '';

    return {
      ok: true,
      tab_id: input.tabId,
      resource_id: resource.resource_id,
      url: resource.url,
      save_path: finalPath,
      filename: finalFilename,
      mime_type: respMime || 'application/octet-stream',
      bytes: totalBytes,
      duration_ms: Date.now() - startedAt,
    };
  } catch (err) {
    if (tempPath) {
      try {
        unlinkSync(tempPath);
      } catch {
        // ignore cleanup errors
      }
    }
    if (controller.signal.aborted) {
      throw new Error(`MEDIA_DOWNLOAD_TIMEOUT: 受控媒体下载超时（${timeoutMs}ms）。`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
