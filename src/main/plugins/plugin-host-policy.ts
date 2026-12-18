import { WORKBENCH_SANDBOX_IMPORTMAP_CSP_HASH } from '../workbench/workbench-sandbox-csp';

type ResponseHeaders = Record<string, string | string[] | undefined>;

function parseDevelopmentServerUrl(developmentServerUrl?: string): URL | undefined {
  try {
    const url = new URL(developmentServerUrl ?? '');
    if (
      ['http:', 'https:'].includes(url.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      !url.username &&
      !url.password
    )
      return url;
  } catch {
    /* No development server: keep the production policy. */
  }
  return undefined;
}

/**
 * Only Seed shell documents (`file://`, `seed-plugin://`, and the trusted local Vite dev origin)
 * should receive the product host CSP; workbench sandbox URLs and embedded third-party frames
 * must keep their own headers.
 */
export function shouldApplyProductHostCsp(url: string, developmentServerUrl?: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol === 'file:' || parsed.protocol === 'seed-plugin:') return true;
  const development = parseDevelopmentServerUrl(developmentServerUrl);
  return Boolean(development && parsed.origin === development.origin);
}

/** Development grants are restricted to the configured loopback Vite origin. Production stays offline. */
export function pluginHostContentSecurityPolicy(
  role: 'product' | 'service',
  response: { url: string; responseHeaders?: ResponseHeaders },
  developmentServerUrl?: string,
): string {
  const development = parseDevelopmentServerUrl(developmentServerUrl);

  let nonce = '';
  if (development && URL.canParse(response.url) && new URL(response.url).origin === development.origin) {
    const entries = Object.entries(response.responseHeaders ?? {}).filter(
      ([key]) => key.toLowerCase() === 'x-seed-development-nonce',
    );
    const values = entries.length === 1 ? entries.flatMap(([, value]) => (value === undefined ? [] : value)) : [];
    if (values.length === 1 && /^[a-zA-Z0-9+/_-]{22,128}={0,2}$/.test(values[0]!)) nonce = ` 'nonce-${values[0]}'`;
  }
  const script =
    "'self'"
    + (role === 'product'
      ? ` seed-plugin: seed-workbench: '${WORKBENCH_SANDBOX_IMPORTMAP_CSP_HASH}'`
      : development
        ? ' seed-plugin:'
        : '')
    + nonce;
  const style = "'self'" + (role === 'product' ? " 'unsafe-inline' seed-plugin: seed-workbench:" : nonce);
  const websocket = development ? new URL(development.origin) : undefined;
  if (websocket) websocket.protocol = websocket.protocol === 'https:' ? 'wss:' : 'ws:';
  const connect =
    [role === 'product' ? 'seed-plugin: seed-workbench:' : '', development ? `${development.origin} ${websocket!.origin}` : '']
      .filter(Boolean)
      .join(' ') || "'none'";
  const frameSrc = role === 'product' ? "'self' seed-workbench:" : "'none'";
  const imgSrc = `'self' data:${role === 'product' ? ' blob: seed-plugin: seed-workbench: http: https:' : ''}`;
  const productExtras =
    role === 'product'
      ? "font-src 'self' seed-plugin: seed-workbench:; media-src 'self' blob: http: https:; worker-src 'self' blob:; "
      : '';
  return `default-src 'none'; script-src ${script}; style-src ${style}; img-src ${imgSrc}; ${productExtras}connect-src ${connect}; object-src 'none'; frame-src ${frameSrc}; base-uri 'none'; form-action 'none'`;
}
