import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session } from 'electron';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BrowserMediaObserverStore,
  buildSessionFetchHeaders,
  classifyMediaKindAndFormat,
  inspectTabMedia,
  parseContentDispositionFilename,
  parseContentRangeTotalBytes,
  parseDashMpd,
  parseHlsPlaylist,
  saveControlledMediaToDisk,
} from './media-inspector';

function makeMockSession(
  handler: (url: string, init?: RequestInit) => Promise<Response> | Response,
): Session {
  return {
    fetch: vi.fn(async (input: string | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.url;
      return await handler(url, init);
    }),
  } as unknown as Session;
}

describe('media-inspector parsing, observation, and controlled same-session save', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const d of dirs.splice(0)) {
      rmSync(d, { recursive: true, force: true });
    }
  });

  it('deduplicates HTTP 206 range bursts and extracts true total size and Content-Disposition filename', () => {
    expect(parseContentRangeTotalBytes('bytes 0-65535/67108864')).toBe(67_108_864);
    expect(parseContentDispositionFilename('inline; filename="demo_1080p.mp4"')).toBe('demo_1080p.mp4');
    expect(parseContentDispositionFilename("attachment; filename*=UTF-8''%E6%BC%94%E7%A4%BA.mp4")).toBe('演示.mp4');

    const cls = classifyMediaKindAndFormat({
      url: 'https://cdn.example.com/stream/01eb2cdd_268.mp4?sign=abc',
      mimeType: 'application/octet-stream',
      resourceType: 'xhr',
    });
    expect(cls).toEqual({
      isMedia: true,
      kind: 'video',
      format: 'mp4',
      mimeType: 'application/octet-stream',
    });

    const countChanges: Array<[string, number]> = [];
    const store = new BrowserMediaObserverStore((tabId, count) => countChanges.push([tabId, count]));

    const first = store.recordNetworkResponse({
      tabId: 'tab_1',
      url: 'https://cdn.example.com/video/01eb2cdd_268.mp4',
      statusCode: 206,
      mimeType: 'video/mp4',
      contentLength: 65_536,
      contentRange: 'bytes 0-65535/67108864',
      resourceType: 'media',
      pageUrl: 'https://www.xiaohongshu.com/explore/123',
    });
    const second = store.recordNetworkResponse({
      tabId: 'tab_1',
      url: 'https://cdn.example.com/video/01eb2cdd_268.mp4',
      statusCode: 206,
      mimeType: 'video/mp4',
      contentLength: 65_536,
      contentRange: 'bytes 65536-131071/67108864',
      resourceType: 'media',
    });

    expect(first?.resource_id).toBe(second?.resource_id);
    const list = store.listTabResources('tab_1');
    expect(list).toHaveLength(1);
    expect(list[0]?.content_length).toBe(67_108_864);
    expect(list[0]?.request_count).toBe(2);
    expect(list[0]?.is_partial_range).toBe(true);
    expect(countChanges).toEqual([['tab_1', 1]]);

    // Non-media HTML/JSON responses are ignored
    expect(
      store.recordNetworkResponse({
        tabId: 'tab_1',
        url: 'https://cdn.example.com/api/feed.json',
        statusCode: 200,
        mimeType: 'application/json',
        resourceType: 'xhr',
      }),
    ).toBeNull();
    expect(store.getTabCount('tab_1')).toBe(1);
  });

  it('parses RFC 8216 HLS master/media playlists and ISO DASH MPD manifests including DRM detection', () => {
    const masterHls = [
      '#EXTM3U',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="中文配音",LANGUAGE="zh",URI="audio/zh.m3u8"',
      '#EXT-X-STREAM-INF:BANDWIDTH=4200000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2"',
      'video/1080p.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=1800000,RESOLUTION=1280x720',
      'video/720p.m3u8',
    ].join('\n');
    const parsedMaster = parseHlsPlaylist(masterHls, 'https://stream.example.com/live/master.m3u8');
    expect(parsedMaster.isMaster).toBe(true);
    expect(parsedMaster.drmProtected).toBe(false);
    expect(parsedMaster.variants).toHaveLength(3);
    expect(parsedMaster.variants[0]).toMatchObject({
      kind: 'audio',
      language: 'zh',
      label: '中文配音',
      url: 'https://stream.example.com/live/audio/zh.m3u8',
    });
    expect(parsedMaster.variants[1]).toMatchObject({
      kind: 'video',
      width: 1920,
      height: 1080,
      bandwidth: 4_200_000,
      url: 'https://stream.example.com/live/video/1080p.m3u8',
    });

    const encryptedHls = [
      '#EXTM3U',
      '#EXT-X-KEY:METHOD=SAMPLE-AES,URI="https://keys.example.com/k"',
      '#EXTINF:4.0,',
      'seg1.ts',
    ].join('\n');
    expect(parseHlsPlaylist(encryptedHls, 'https://stream.example.com/drm/index.m3u8').drmProtected).toBe(true);

    const dashXml = `
      <MPD>
        <Period>
          <AdaptationSet mimeType="video/mp4">
            <Representation id="v1" bandwidth="3500000" width="1920" height="1080" codecs="avc1.640028">
              <BaseURL>tracks/v1080.m4s</BaseURL>
            </Representation>
          </AdaptationSet>
          <AdaptationSet contentType="audio" mimeType="audio/mp4" lang="zh">
            <Representation id="a1" bandwidth="128000" codecs="mp4a.40.2">
              <BaseURL>tracks/audio_zh.m4a</BaseURL>
            </Representation>
          </AdaptationSet>
        </Period>
      </MPD>`;
    const parsedDash = parseDashMpd(dashXml, 'https://stream.example.com/dash/manifest.mpd');
    expect(parsedDash.drmProtected).toBe(false);
    expect(parsedDash.variants).toHaveLength(2);
    expect(parsedDash.variants[0]?.url).toBe('https://stream.example.com/dash/tracks/v1080.m4s');
    expect(parsedDash.variants[1]).toMatchObject({
      kind: 'audio',
      language: 'zh',
      url: 'https://stream.example.com/dash/tracks/audio_zh.m4a',
    });

    const drmDash = '<MPD><AdaptationSet><ContentProtection schemeIdUri="urn:uuid:edef8ba9" /></AdaptationSet></MPD>';
    expect(parseDashMpd(drmDash, 'https://stream.example.com/drm.mpd').drmProtected).toBe(true);
  });

  it('saves observed direct MP4 and unencrypted HLS playlists via session.fetch with Referer and rejects unauthorized/DRM/HTML/blob targets', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'seed-media-save-'));
    dirs.push(dir);
    const store = new BrowserMediaObserverStore();

    const mp4Rec = store.recordNetworkResponse({
      tabId: 'tab_a',
      url: 'https://cdn.example.com/clip.mp4',
      statusCode: 206,
      mimeType: 'video/mp4',
      contentRange: 'bytes 0-3/12',
      resourceType: 'media',
    })!;
    const hlsRec = store.recordNetworkResponse({
      tabId: 'tab_a',
      url: 'https://cdn.example.com/hls/index.m3u8',
      statusCode: 200,
      mimeType: 'application/vnd.apple.mpegurl',
      resourceType: 'xhr',
    })!;
    const htmlTrappedRec = store.recordNetworkResponse({
      tabId: 'tab_a',
      url: 'https://cdn.example.com/expired.mp4',
      statusCode: 200,
      mimeType: 'video/mp4',
      resourceType: 'media',
    })!;

    let capturedReferer = '';
    const ses = makeMockSession((url, init) => {
      const hdrs = init?.headers as Record<string, string> | undefined;
      if (hdrs?.Referer) capturedReferer = hdrs.Referer;
      if (url === 'https://cdn.example.com/clip.mp4') {
        return new Response(Buffer.from('MP4-DATA-123'), {
          status: 200,
          headers: { 'content-type': 'video/mp4', 'content-length': '12' },
        });
      }
      if (url === 'https://cdn.example.com/hls/index.m3u8') {
        return new Response('#EXTM3U\n#EXTINF:2.0,\nseg1.ts\n#EXTINF:2.0,\nseg2.ts\n#EXT-X-ENDLIST\n', {
          status: 200,
          headers: { 'content-type': 'application/vnd.apple.mpegurl' },
        });
      }
      if (url === 'https://cdn.example.com/hls/seg1.ts') {
        return new Response(Buffer.from('SEG1-'), { status: 200, headers: { 'content-type': 'video/mp2t' } });
      }
      if (url === 'https://cdn.example.com/hls/seg2.ts') {
        return new Response(Buffer.from('SEG2!'), { status: 200, headers: { 'content-type': 'video/mp2t' } });
      }
      if (url === 'https://cdn.example.com/expired.mp4') {
        return new Response('<html><body>Please login</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      return new Response('not found', { status: 404 });
    });

    // 1. Direct MP4 save succeeds and passes origin-only Referer for cross-origin CDN
    const savedMp4 = await saveControlledMediaToDisk({
      tabId: 'tab_a',
      pageUrl: 'https://video.example.com/watch/99?token=abc',
      resourceId: mp4Rec.resource_id,
      downloadsDir: dir,
      observer: store,
      guestSession: ses,
    });
    expect(savedMp4.ok).toBe(true);
    expect(savedMp4.bytes).toBe(12);
    expect(capturedReferer).toBe('https://video.example.com/');
    expect(existsSync(savedMp4.save_path)).toBe(true);
    expect(readFileSync(savedMp4.save_path, 'utf8')).toBe('MP4-DATA-123');

    // Referer policy helper keeps path+query for same-origin and drops Referer on HTTPS -> HTTP downgrade
    expect(
      buildSessionFetchHeaders('https://video.example.com/media/clip.mp4', 'https://video.example.com/watch/99?k=1#top'),
    ).toEqual({ Referer: 'https://video.example.com/watch/99?k=1' });
    expect(
      buildSessionFetchHeaders('https://cdn.example.com/clip.mp4', 'https://video.example.com/watch/99?k=1'),
    ).toEqual({ Referer: 'https://video.example.com/', Origin: 'https://video.example.com' });
    expect(
      buildSessionFetchHeaders('http://cdn.example.com/clip.mp4', 'https://video.example.com/watch/99'),
    ).toEqual({});

    // 2. Non-DRM HLS playlist assembles segments seamlessly into a single .ts file
    const savedHls = await saveControlledMediaToDisk({
      tabId: 'tab_a',
      pageUrl: 'https://video.example.com/watch/99',
      resourceId: hlsRec.resource_id,
      downloadsDir: dir,
      observer: store,
      guestSession: ses,
    });
    expect(savedHls.ok).toBe(true);
    expect(savedHls.assembled_segments).toBe(2);
    expect(readFileSync(savedHls.save_path, 'utf8')).toBe('SEG1-SEG2!');

    // 3. Rejects un-observed arbitrary URL (SSRF / arbitrary scrape guard)
    await expect(
      saveControlledMediaToDisk({
        tabId: 'tab_a',
        pageUrl: 'https://video.example.com/watch/99',
        url: 'https://internal.corp/secret.json',
        downloadsDir: dir,
        observer: store,
        guestSession: ses,
      }),
    ).rejects.toThrow(/MEDIA_URL_NOT_OBSERVED/);

    // 4. Rejects blob: URL with actionable guidance
    await expect(
      saveControlledMediaToDisk({
        tabId: 'tab_a',
        pageUrl: 'https://video.example.com/watch/99',
        url: 'blob:https://video.example.com/uuid-123',
        downloadsDir: dir,
        observer: store,
        guestSession: ses,
      }),
    ).rejects.toThrow(/MEDIA_BLOB_UNSUPPORTED/);

    // 5. Rejects HTML login redirect masquerading as MP4
    await expect(
      saveControlledMediaToDisk({
        tabId: 'tab_a',
        pageUrl: 'https://video.example.com/watch/99',
        resourceId: htmlTrappedRec.resource_id,
        downloadsDir: dir,
        observer: store,
        guestSession: ses,
      }),
    ).rejects.toThrow(/MEDIA_UNEXPECTED_CONTENT_TYPE/);

    // 6. Rejects DRM-flagged tabs
    store.setTabDrmDetected('tab_a', true);
    await expect(
      saveControlledMediaToDisk({
        tabId: 'tab_a',
        pageUrl: 'https://video.example.com/watch/99',
        resourceId: mp4Rec.resource_id,
        downloadsDir: dir,
        observer: store,
        guestSession: ses,
      }),
    ).rejects.toThrow(/MEDIA_DRM_PROTECTED/);

    // 7. inspectTabMedia integrates DOM + manifest variants cleanly
    store.setTabDrmDetected('tab_a', false);
    const inspected = await inspectTabMedia({
      tabId: 'tab_a',
      pageUrl: 'https://video.example.com/watch/99',
      pageTitle: '课程回放',
      inspectManifests: false,
      observer: store,
      evaluateJson: async <T>() =>
        ({
          dom_media: [
            {
              tag: 'video',
              current_src: 'blob:https://video.example.com/abc',
              sources: [],
              tracks: [],
              width: 1920,
              height: 1080,
              duration: 125.5,
              current_time: 10,
              ready_state: 4,
              paused: false,
              muted: false,
              is_blob: true,
              drm_protected: false,
              text_track_count: 0,
            },
          ],
          metadata: { og_videos: [], og_audios: [], json_ld_media: [] },
        }) as T,
    });
    expect(inspected.dom_media).toHaveLength(1);
    expect(inspected.resources.length).toBeGreaterThanOrEqual(2);
    expect(inspected.content).toContain('课程回放');
  });
});
