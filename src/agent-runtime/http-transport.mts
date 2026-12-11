import { fetch as transportFetch, ProxyAgent } from 'undici';

export type ProxyResolver = (url: string) => Promise<{ proxy: string }>;

/** Use the OS/PAC route without delegating model requests or credentials to the host. */
export function systemProxyFetch(request: typeof fetch, resolveProxy: ProxyResolver) {
  const agents = new Map<string, ProxyAgent>();
  const routes = new Map<string, { expires: number; proxy: string }>();
  const fetchWithProxy: typeof fetch = async (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const signal = init?.signal || (input instanceof Request ? input.signal : undefined);
    signal?.throwIfAborted();
    let route = routes.get(url.origin);
    if (!route || route.expires <= Date.now()) {
      const result = await resolveProxy(url.origin);
      signal?.throwIfAborted();
      route = { proxy: result.proxy, expires: Date.now() + 30_000 };
      routes.set(url.origin, route);
    }
    const first =
      route.proxy
        .split(';')
        .map((part) => part.trim())
        .find(Boolean) || 'DIRECT';
    if (first === 'DIRECT') return request(input, init);
    const match = /^(PROXY|HTTPS)\s+([^\s]+)$/i.exec(first);
    if (!match) throw new Error('The configured system proxy type is not supported by this HTTP transport.');
    const endpoint = new URL((match[1]!.toUpperCase() === 'HTTPS' ? 'https://' : 'http://') + match[2]);
    if (endpoint.username || endpoint.password || endpoint.pathname !== '/' || endpoint.search || endpoint.hash) {
      throw new Error('Invalid system proxy endpoint.');
    }
    let dispatcher = agents.get(endpoint.href);
    if (!dispatcher) {
      dispatcher = new ProxyAgent(endpoint.href);
      agents.set(endpoint.href, dispatcher);
    }
    return request(input, { ...init, dispatcher } as unknown as RequestInit);
  };
  return {
    fetch: fetchWithProxy,
    close: async () => {
      await Promise.all([...agents.values()].map((agent) => agent.close()));
    },
  };
}

export function installSystemProxyTransport(resolveProxy: ProxyResolver): () => Promise<void> {
  // Explicit environment routing and deliberate embedder fetch overrides take precedence.
  if (
    globalThis.fetch !== (transportFetch as unknown as typeof fetch) ||
    ['HTTP_PROXY', 'HTTPS_PROXY', 'http_proxy', 'https_proxy'].some((name) => process.env[name])
  ) {
    return async () => undefined;
  }
  const previous = globalThis.fetch;
  const transport = systemProxyFetch(previous, resolveProxy);
  globalThis.fetch = transport.fetch;
  return async () => {
    if (globalThis.fetch === transport.fetch) globalThis.fetch = previous;
    await transport.close();
  };
}
