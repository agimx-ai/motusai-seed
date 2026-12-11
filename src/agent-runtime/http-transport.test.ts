import { describe, expect, it, vi } from 'vitest';
import { systemProxyFetch } from './http-transport.mjs';

describe('systemProxyFetch', () => {
  it('caches resolved proxy routes per origin and attaches a ProxyAgent for HTTP/HTTPS proxies', async () => {
    const requests: Array<{ url: string; hasDispatcher: boolean }> = [];
    const baseFetch = (async (input: RequestInfo | URL, init?: RequestInit & { dispatcher?: unknown }) => {
      requests.push({
        url: typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
        hasDispatcher: Boolean(init?.dispatcher),
      });
      return new Response('ok', { status: 200 });
    }) as typeof fetch;

    const resolveProxy = vi.fn(async (origin: string) =>
      origin === 'https://proxied.example'
        ? { proxy: 'PROXY 127.0.0.1:7890; DIRECT' }
        : { proxy: 'DIRECT' },
    );

    const transport = systemProxyFetch(baseFetch, resolveProxy);
    try {
      await transport.fetch('https://proxied.example/v1/models');
      await transport.fetch('https://proxied.example/v1/chat');
      await transport.fetch('https://direct.example/health');

      expect(resolveProxy).toHaveBeenCalledTimes(2);
      expect(requests).toEqual([
        { url: 'https://proxied.example/v1/models', hasDispatcher: true },
        { url: 'https://proxied.example/v1/chat', hasDispatcher: true },
        { url: 'https://direct.example/health', hasDispatcher: false },
      ]);
    } finally {
      await transport.close();
    }
  });

  it('rejects unsupported proxy schemes and proxy URLs containing credentials', async () => {
    const baseFetch = (async () => new Response('ok')) as typeof fetch;
    const socksTransport = systemProxyFetch(baseFetch, async () => ({ proxy: 'SOCKS5 127.0.0.1:1080' }));
    await expect(socksTransport.fetch('https://example.com')).rejects.toThrow(/not supported/);

    const credTransport = systemProxyFetch(baseFetch, async () => ({ proxy: 'PROXY user:pass@127.0.0.1:8080' }));
    await expect(credTransport.fetch('https://example.com')).rejects.toThrow(/Invalid system proxy/);
  });
});
