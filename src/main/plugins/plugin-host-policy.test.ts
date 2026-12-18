import { describe, expect, it } from 'vitest';
import { pluginHostContentSecurityPolicy, shouldApplyProductHostCsp } from './plugin-host-policy';
import { WORKBENCH_SANDBOX_IMPORTMAP_CSP_HASH } from '../workbench/workbench-sandbox-csp';

const nonce = 'a'.repeat(43) + '=';
const development = 'http://127.0.0.1:5173';
const response = {
  url: development + '/index.html',
  responseHeaders: { 'X-Seed-Development-Nonce': [nonce] },
};
const directives = (value: string) =>
  Object.fromEntries(
    value
      .split(';')
      .filter((item) => item.trim())
      .map((item) => {
        const [name, ...sources] = item.trim().split(' ');
        return [name, sources];
      }),
  );

describe('product and isolated service host content security policy', () => {
  it('allows HTTP and HTTPS product images without granting scripts, connections, or service access', () => {
    const product = directives(pluginHostContentSecurityPolicy('product', response));
    expect(product['media-src']).toEqual(["'self'", 'blob:', 'http:', 'https:']);
    expect(product['img-src']).toEqual(["'self'", 'data:', 'blob:', 'seed-plugin:', 'seed-workbench:', 'http:', 'https:']);
    expect(product['worker-src']).toEqual(["'self'", 'blob:']);
    expect(product['script-src']).toEqual(["'self'", 'seed-plugin:', 'seed-workbench:', `'${WORKBENCH_SANDBOX_IMPORTMAP_CSP_HASH}'`]);
    expect(product['connect-src']).toEqual(['seed-plugin:', 'seed-workbench:']);
    const service = directives(pluginHostContentSecurityPolicy('service', response));
    expect(service['media-src']).toBeUndefined();
    expect(service['img-src']).toEqual(["'self'", 'data:']);
    expect(service['connect-src']).toEqual(["'none'"]);
  });

  it.each(['product', 'service'] as const)(
    'keeps production %s scripts nonce-free and all connections disabled',
    (role) => {
      const policy = directives(pluginHostContentSecurityPolicy(role, response));
      expect(policy['script-src']).toEqual(
        role === 'product'
          ? ["'self'", 'seed-plugin:', 'seed-workbench:', `'${WORKBENCH_SANDBOX_IMPORTMAP_CSP_HASH}'`]
          : ["'self'"],
      );
      expect(policy['connect-src']).toEqual(role === 'product' ? ['seed-plugin:', 'seed-workbench:'] : ["'none'"]);
      expect(policy['script-src']).not.toContain("'unsafe-inline'");
      expect(policy['script-src']).not.toContain("'unsafe-eval'");
      expect(policy['frame-src']).toEqual(role === 'product' ? ["'self'", 'seed-workbench:'] : ["'none'"]);
      expect(policy['object-src']).toEqual(["'none'"]);
    },
  );

  it.each(['product', 'service'] as const)(
    'authorizes the Vite nonce and only its HTTP/WebSocket origins for %s',
    (role) => {
      const policy = directives(pluginHostContentSecurityPolicy(role, response, development));
      expect(policy['script-src']).toEqual(
        role === 'product'
          ? ["'self'", 'seed-plugin:', 'seed-workbench:', `'${WORKBENCH_SANDBOX_IMPORTMAP_CSP_HASH}'`, `'nonce-${nonce}'`]
          : ["'self'", 'seed-plugin:', `'nonce-${nonce}'`],
      );
      expect(policy['connect-src']).toEqual([
        ...(role === 'product' ? ['seed-plugin:', 'seed-workbench:'] : []),
        development,
        'ws://127.0.0.1:5173',
      ]);
      expect(policy['script-src']).not.toContain("'unsafe-inline'");
      expect(policy['script-src']).not.toContain("'unsafe-eval'");
      expect(policy['connect-src']).not.toContain('*');
    },
  );

  it.each(['https://localhost:5443', 'http://[::1]:5173'])('handles loopback TLS and IPv6 (%s)', (origin) => {
    const policy = directives(
      pluginHostContentSecurityPolicy('product', { ...response, url: origin + '/index.html' }, origin),
    );
    expect(policy['script-src']).toContain(`'nonce-${nonce}'`);
    expect(policy['connect-src']).toEqual(['seed-plugin:', 'seed-workbench:', origin, origin.replace(/^http/, 'ws')]);
  });

  it.each([
    'https://example.com:5173',
    'http://127.0.0.1.evil.test:5173',
    'http://user:pass@localhost:5173',
    'file:///tmp/index.html',
    'not-a-url',
  ])('does not grant development exceptions to an untrusted server (%s)', (url) => {
    const policy = directives(pluginHostContentSecurityPolicy('product', response, url));
    expect(policy['connect-src']).toEqual(['seed-plugin:', 'seed-workbench:']);
    expect(policy['script-src']).not.toContain(`'nonce-${nonce}'`);
  });

  it.each([
    'http://127.0.0.1:5174/index.html',
    'http://localhost:5173/index.html',
    'https://example.com/index.html',
    'seed-plugin://view/plugin/main.js',
  ])('does not trust a nonce from another origin (%s)', (url) => {
    expect(pluginHostContentSecurityPolicy('product', { ...response, url }, development)).not.toContain(
      `'nonce-${nonce}'`,
    );
  });

  it.each(
    [[], ['short'], [nonce, nonce], [nonce + "'; script-src *"], ['x'.repeat(129)]].map((values) => ({ values })),
  )('rejects malformed nonce headers ($values)', ({ values }) => {
    expect(
      pluginHostContentSecurityPolicy(
        'product',
        { ...response, responseHeaders: { 'x-seed-development-nonce': values } },
        development,
      ),
    ).not.toContain("'nonce-");
  });

  it('rejects ambiguous header names and accepts a single case-insensitive header', () => {
    expect(
      pluginHostContentSecurityPolicy(
        'product',
        { ...response, responseHeaders: { 'x-seed-development-nonce': nonce } },
        development,
      ),
    ).toContain(`'nonce-${nonce}'`);
    expect(
      pluginHostContentSecurityPolicy(
        'product',
        { ...response, responseHeaders: { 'x-seed-development-nonce': [nonce], 'X-Seed-Development-Nonce': [nonce] } },
        development,
      ),
    ).not.toContain("'nonce-");
  });
});

describe('shouldApplyProductHostCsp', () => {
  it('applies product host CSP to Seed shell documents and trusted Vite dev server only', () => {
    expect(shouldApplyProductHostCsp('file:///app/renderer/index.html')).toBe(true);
    expect(shouldApplyProductHostCsp('seed-plugin://view/demo/index.html')).toBe(true);
    expect(shouldApplyProductHostCsp('http://127.0.0.1:5173/index.html', development)).toBe(true);

    expect(shouldApplyProductHostCsp('seed-workbench://sandbox/index.html', development)).toBe(false);
    expect(shouldApplyProductHostCsp('https://example.com/embed', development)).toBe(false);
    expect(shouldApplyProductHostCsp('http://127.0.0.1:8080/api', development)).toBe(false);
    expect(shouldApplyProductHostCsp('http://127.0.0.1:5173/index.html', 'https://evil.example')).toBe(false);
    expect(shouldApplyProductHostCsp('not-a-url', development)).toBe(false);
  });
});
