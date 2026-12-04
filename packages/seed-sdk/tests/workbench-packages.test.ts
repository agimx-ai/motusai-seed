import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import {
  bootstrapWorkbench,
  extractPackageRootName,
  extractVerifiedNpmTarball,
  generateWorkbenchAppFiles,
  installWorkbenchPackages,
  parsePackageSpec,
  satisfiesSemver,
  verifyWorkbenchApp,
  type FetchLike,
} from '../src/workbench/tools.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function buildTarHeader(options: {
  name: string;
  size: number;
  typeFlag?: string;
}): Buffer {
  const header = Buffer.alloc(512, 0);
  Buffer.from(options.name, 'utf8').copy(header, 0, 0, 100);
  Buffer.from('0000644\0', 'ascii').copy(header, 100);
  Buffer.from('0000000\0', 'ascii').copy(header, 108);
  Buffer.from('0000000\0', 'ascii').copy(header, 116);
  Buffer.from(options.size.toString(8).padStart(11, '0') + '\0', 'ascii').copy(header, 124);
  Buffer.from('00000000000\0', 'ascii').copy(header, 136);
  Buffer.from('        ', 'ascii').copy(header, 148);
  header[156] = (options.typeFlag ?? '0').charCodeAt(0);
  Buffer.from('ustar\0', 'ascii').copy(header, 257);
  Buffer.from('00', 'ascii').copy(header, 263);

  let checksum = 0;
  for (let i = 0; i < 512; i++) checksum += header[i]!;
  Buffer.from(checksum.toString(8).padStart(6, '0') + '\0 ', 'ascii').copy(header, 148);
  return header;
}

function createTarGz(
  entries: Array<{ name: string; content?: string; typeFlag?: string }>,
): { tarGz: Buffer; integrity: string; shasum: string } {
  const chunks: Buffer[] = [];
  for (const entry of entries) {
    const data = Buffer.from(entry.content ?? '', 'utf8');
    chunks.push(buildTarHeader({ name: entry.name, size: data.byteLength, typeFlag: entry.typeFlag }));
    if (data.byteLength > 0) {
      chunks.push(data);
      const rem = data.byteLength % 512;
      if (rem !== 0) chunks.push(Buffer.alloc(512 - rem, 0));
    }
  }
  chunks.push(Buffer.alloc(1024, 0));
  const tarGz = gzipSync(Buffer.concat(chunks));
  return {
    tarGz,
    integrity: `sha512-${createHash('sha512').update(tarGz).digest('base64')}`,
    shasum: createHash('sha1').update(tarGz).digest('hex'),
  };
}

describe('workbench package spec & semver helpers', () => {
  it('parses scoped and unscoped npm specs and extracts root package names', () => {
    expect(parsePackageSpec('echarts')).toEqual({ name: 'echarts', range: 'latest' });
    expect(parsePackageSpec('echarts@^5.6.0')).toEqual({ name: 'echarts', range: '^5.6.0' });
    expect(parsePackageSpec('@dnd-kit/core@6.3.1')).toEqual({ name: '@dnd-kit/core', range: '6.3.1' });
    expect(parsePackageSpec('@xyflow/react')).toEqual({ name: '@xyflow/react', range: 'latest' });
    expect(() => parsePackageSpec('https://evil.test/pkg.tgz')).toThrow();
    expect(() => parsePackageSpec('npm:foo')).toThrow();

    expect(extractPackageRootName('echarts')).toBe('echarts');
    expect(extractPackageRootName('echarts/charts')).toBe('echarts');
    expect(extractPackageRootName('@dnd-kit/core/utilities')).toBe('@dnd-kit/core');
    expect(extractPackageRootName('./local')).toBeNull();
    expect(extractPackageRootName('node:fs')).toBeNull();
  });

  it('evaluates caret, tilde, comparator, hyphen, and OR semver ranges', () => {
    expect(satisfiesSemver('5.6.2', '^5.6.0')).toBe(true);
    expect(satisfiesSemver('6.0.0', '^5.6.0')).toBe(false);
    expect(satisfiesSemver('0.2.5', '^0.2.3')).toBe(true);
    expect(satisfiesSemver('0.3.0', '^0.2.3')).toBe(false);
    expect(satisfiesSemver('1.2.9', '~1.2.3')).toBe(true);
    expect(satisfiesSemver('1.3.0', '~1.2.3')).toBe(false);
    expect(satisfiesSemver('2.4.0', '2.0.0 - 2.5.0')).toBe(true);
    expect(satisfiesSemver('3.0.0', '^2.0.0 || ^3.0.0')).toBe(true);
    expect(satisfiesSemver('5.7.0-beta.1', '^5.6.0')).toBe(false);
  });
});

describe('workbench package security extraction', () => {
  it('rejects path traversal and symlink entries in npm tarballs', async () => {
    const dest = await makeTempDir('wb-tar-sec-');
    const traversal = createTarGz([{ name: 'package/../../escape.js', content: 'console.log(1);' }]);
    await expect(extractVerifiedNpmTarball(traversal.tarGz, dest, 'bad@1.0.0')).rejects.toThrow(/unsafe archive path/i);

    const symlinkArchive = createTarGz([{ name: 'package/link.js', content: '/etc/passwd', typeFlag: '2' }]);
    await expect(extractVerifiedNpmTarball(symlinkArchive.tarGz, dest, 'sym@1.0.0')).rejects.toThrow(/symbolic\/hard links/i);
  });
});

describe('workbench zero-Node npm installer & esbuild bundler integration', () => {
  it('falls back to secondary registry, resolves transitive deps, skips host-shared react, and bundles JS + CSS cleanly', async () => {
    const wbRoot = await makeTempDir('wb-pkgs-');
    await bootstrapWorkbench({ rootDir: wbRoot });

    const helperArc = createTarGz([
      {
        name: 'package/package.json',
        content: JSON.stringify({
          name: 'demo-helper',
          version: '1.2.0',
          main: 'index.js',
          types: 'index.d.ts',
        }),
      },
      {
        name: 'package/index.js',
        content: 'export function formatTag(label) { return "[pkg:" + label + "]"; }\n',
      },
      {
        name: 'package/index.d.ts',
        content: 'export declare function formatTag(label: string): string;\n',
      },
    ]);

    const demoLibArc = createTarGz([
      {
        name: 'package/package.json',
        content: JSON.stringify({
          name: '@acme/demo-widget',
          version: '2.1.0',
          main: 'index.js',
          types: 'index.d.ts',
          exports: {
            '.': { types: './index.d.ts', default: './index.js' },
            './style.css': './style.css',
          },
          scripts: {
            postinstall: 'node -e "throw new Error(\'must never execute\')"',
          },
          dependencies: {
            'demo-helper': '^1.0.0',
          },
          peerDependencies: {
            react: '^19.0.0',
          },
        }),
      },
      {
        name: 'package/index.js',
        content: [
          "import * as React from 'react';",
          "import { formatTag } from 'demo-helper';",
          'export function buildGreeting(name) {',
          '  void React.version;',
          '  return formatTag(name);',
          '}',
          '',
        ].join('\n'),
      },
      {
        name: 'package/index.d.ts',
        content: 'export declare function buildGreeting(name: string): string;\n',
      },
      {
        name: 'package/style.css',
        content: '.demo-widget-badge { border-radius: 6px; }\n',
      },
    ]);

    const mirrorCalls: string[] = [];
    const fetchMock: FetchLike = async (input) => {
      const url = String(input);
      if (url.startsWith('https://mirror.example.test')) {
        mirrorCalls.push(url);
        return new Response('mirror down', { status: 503 });
      }
      if (url === 'https://fallback.example.test/%40acme%2Fdemo-widget' || url === 'https://fallback.example.test/@acme%2Fdemo-widget') {
        return new Response(
          JSON.stringify({
            name: '@acme/demo-widget',
            'dist-tags': { latest: '2.1.0' },
            versions: {
              '2.1.0': {
                version: '2.1.0',
                dependencies: { 'demo-helper': '^1.0.0' },
                peerDependencies: { react: '^19.0.0' },
                dist: {
                  tarball: 'https://fallback.example.test/tarballs/demo-widget-2.1.0.tgz',
                  integrity: demoLibArc.integrity,
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url === 'https://fallback.example.test/demo-helper') {
        return new Response(
          JSON.stringify({
            name: 'demo-helper',
            'dist-tags': { latest: '1.2.0' },
            versions: {
              '1.2.0': {
                version: '1.2.0',
                dist: {
                  tarball: 'https://fallback.example.test/tarballs/demo-helper-1.2.0.tgz',
                  integrity: helperArc.integrity,
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url === 'https://fallback.example.test/tarballs/demo-widget-2.1.0.tgz') {
        return new Response(new Uint8Array(demoLibArc.tarGz), { status: 200 });
      }
      if (url === 'https://fallback.example.test/tarballs/demo-helper-1.2.0.tgz') {
        return new Response(new Uint8Array(helperArc.tarGz), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    const appDir = join(wbRoot, '.staging', 'pkg-app');
    const generated = generateWorkbenchAppFiles({ id: 'pkg-app', name: '包测试应用', template: 'blank' });
    for (const [rel, content] of Object.entries(generated.files)) {
      const dest = join(appDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
    }

    const installResult = await installWorkbenchPackages({
      workbenchRoot: wbRoot,
      appId: 'pkg-app',
      packages: ['@acme/demo-widget', 'react'],
      registries: ['https://mirror.example.test', 'https://fallback.example.test'],
      fetchImpl: fetchMock,
    });

    expect(mirrorCalls.length).toBeGreaterThan(0);
    expect(installResult.registryUsed).toBe('https://fallback.example.test');
    expect(installResult.installed).toEqual({ '@acme/demo-widget': '2.1.0' });
    expect(installResult.dependencies).toEqual({ '@acme/demo-widget': '^2.1.0' });
    expect(installResult.skippedHostPackages).toEqual(['react']);
    expect(existsSync(join(installResult.nodeModulesDir, 'react'))).toBe(false);
    expect(existsSync(join(installResult.nodeModulesDir, 'demo-helper', 'package.json'))).toBe(true);

    // Update meta.json and App.tsx to import both the package JS & subpath CSS
    const rawMeta = JSON.parse(await readFile(join(appDir, 'meta.json'), 'utf8')) as Record<string, unknown>;
    rawMeta.dependencies = installResult.dependencies;
    await writeFile(join(appDir, 'meta.json'), JSON.stringify(rawMeta, null, 2), 'utf8');
    await writeFile(
      join(appDir, 'App.tsx'),
      [
        "import { WorkbenchPage } from '@workbench/ui';",
        "import { buildGreeting } from '@acme/demo-widget';",
        "import '@acme/demo-widget/style.css';",
        'export default function App() {',
        '  return <WorkbenchPage><div className="demo-widget-badge">{buildGreeting("Seed")}</div></WorkbenchPage>;',
        '}',
        '',
      ].join('\n'),
      'utf8',
    );

    const verified = await verifyWorkbenchApp({
      workbenchRoot: wbRoot,
      appId: 'pkg-app',
      sourceDir: appDir,
      runTypecheck: true,
      nodeModulesDir: installResult.nodeModulesDir,
      fallbackDtsPath: installResult.fallbackDtsPath,
    });

    expect(verified.result.issues).toEqual([]);
    expect(verified.result.ok).toBe(true);
    expect(verified.artifacts?.bundleJs).toContain('[pkg:');
    expect(verified.artifacts?.bundleJs).toContain('from "react"');
    expect(verified.artifacts?.bundleJs).toContain('from "@workbench/ui"');
    expect(verified.artifacts?.appCss).toContain('.demo-widget-badge');
    // Symlink must be cleaned up after tsc
    expect(existsSync(join(appDir, 'node_modules'))).toBe(false);
  });

  it('rejects undeclared bare packages and blocks transitive node:* built-in imports', async () => {
    const wbRoot = await makeTempDir('wb-pkgs-block-');
    await bootstrapWorkbench({ rootDir: wbRoot });

    const nodeCallerArc = createTarGz([
      {
        name: 'package/package.json',
        content: JSON.stringify({ name: 'node-caller', version: '1.0.0', main: 'index.js' }),
      },
      {
        name: 'package/index.js',
        content: "import { readFileSync } from 'node:fs';\nexport const read = () => readFileSync('/etc/passwd');\n",
      },
    ]);

    const fetchMock: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/node-caller')) {
        return new Response(
          JSON.stringify({
            name: 'node-caller',
            'dist-tags': { latest: '1.0.0' },
            versions: {
              '1.0.0': {
                version: '1.0.0',
                dist: {
                  tarball: 'https://registry.example.test/tarballs/node-caller-1.0.0.tgz',
                  integrity: nodeCallerArc.integrity,
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/tarballs/node-caller-1.0.0.tgz')) {
        return new Response(new Uint8Array(nodeCallerArc.tarGz), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    const appDir = join(wbRoot, '.staging', 'node-app');
    const generated = generateWorkbenchAppFiles({ id: 'node-app', name: 'Node拦截测试', template: 'blank' });
    for (const [rel, content] of Object.entries(generated.files)) {
      const dest = join(appDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
    }

    // 1. Undeclared package import should point to workbench_install_packages
    await writeFile(
      join(appDir, 'App.tsx'),
      "import { something } from 'uninstalled-pkg';\nexport default function App() { return <div>{String(something)}</div>; }\n",
      'utf8',
    );
    const undeclared = await verifyWorkbenchApp({
      workbenchRoot: wbRoot,
      appId: 'node-app',
      sourceDir: appDir,
      runTypecheck: false,
    });
    expect(undeclared.result.ok).toBe(false);
    expect(undeclared.result.issues[0]?.message).toContain('workbench_install_packages');

    // 2. Installed package that imports node:fs should fail bundling in browser sandbox
    const installed = await installWorkbenchPackages({
      workbenchRoot: wbRoot,
      appId: 'node-app',
      packages: ['node-caller'],
      registries: ['https://registry.example.test'],
      fetchImpl: fetchMock,
    });
    const rawMeta = JSON.parse(await readFile(join(appDir, 'meta.json'), 'utf8')) as Record<string, unknown>;
    rawMeta.dependencies = installed.dependencies;
    await writeFile(join(appDir, 'meta.json'), JSON.stringify(rawMeta, null, 2), 'utf8');
    await writeFile(
      join(appDir, 'App.tsx'),
      "import { read } from 'node-caller';\nexport default function App() { return <div>{String(read)}</div>; }\n",
      'utf8',
    );
    const nodeBuiltInCheck = await verifyWorkbenchApp({
      workbenchRoot: wbRoot,
      appId: 'node-app',
      sourceDir: appDir,
      runTypecheck: false,
      nodeModulesDir: installed.nodeModulesDir,
      fallbackDtsPath: installed.fallbackDtsPath,
    });
    expect(nodeBuiltInCheck.result.ok).toBe(false);
    expect(nodeBuiltInCheck.result.issues.some((issue) => issue.message.includes('Node.js built-in module'))).toBe(true);
  });

  it('shims CJS require() calls to host-shared packages into static ESM imports without dynamic require', async () => {
    const wbRoot = await makeTempDir('seed-wb-cjs-host-');
    await bootstrapWorkbench({ rootDir: wbRoot });

    const cjsPkgArc = createTarGz([
      {
        name: 'package/package.json',
        content: JSON.stringify({
          name: 'cjs-react-hook',
          version: '1.0.0',
          main: './index.js',
          peerDependencies: { react: '^19.0.0' },
        }),
      },
      {
        name: 'package/index.js',
        content: "const React = require('react');\nexports.useDemo = function () { return React.useState(1); };\n",
      },
      {
        name: 'package/index.d.ts',
        content: 'export declare function useDemo(): [number, (v: number) => void];\n',
      },
    ]);

    const fetchMock: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/cjs-react-hook')) {
        return new Response(
          JSON.stringify({
            name: 'cjs-react-hook',
            'dist-tags': { latest: '1.0.0' },
            versions: {
              '1.0.0': {
                version: '1.0.0',
                peerDependencies: { react: '^19.0.0' },
                dist: {
                  tarball: 'https://registry.example.test/tarballs/cjs-react-hook-1.0.0.tgz',
                  integrity: cjsPkgArc.integrity,
                },
              },
            },
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/tarballs/cjs-react-hook-1.0.0.tgz')) {
        return new Response(new Uint8Array(cjsPkgArc.tarGz), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    };

    const appDir = join(wbRoot, '.staging', 'cjs-app');
    const generated = generateWorkbenchAppFiles({ id: 'cjs-app', name: 'CJS测试', template: 'blank' });
    for (const [rel, content] of Object.entries(generated.files)) {
      const dest = join(appDir, rel);
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, content, 'utf8');
    }

    const installed = await installWorkbenchPackages({
      workbenchRoot: wbRoot,
      appId: 'cjs-app',
      packages: ['cjs-react-hook'],
      registries: ['https://registry.example.test'],
      fetchImpl: fetchMock,
    });
    const rawMeta = JSON.parse(await readFile(join(appDir, 'meta.json'), 'utf8')) as Record<string, unknown>;
    rawMeta.dependencies = installed.dependencies;
    await writeFile(join(appDir, 'meta.json'), JSON.stringify(rawMeta, null, 2), 'utf8');
    await writeFile(
      join(appDir, 'App.tsx'),
      "import { useDemo } from 'cjs-react-hook';\nexport default function App() { const [v] = useDemo(); return <div>{v}</div>; }\n",
      'utf8',
    );

    const verified = await verifyWorkbenchApp({
      workbenchRoot: wbRoot,
      appId: 'cjs-app',
      sourceDir: appDir,
      runTypecheck: false,
      nodeModulesDir: installed.nodeModulesDir,
      fallbackDtsPath: installed.fallbackDtsPath,
    });

    expect(verified.result.ok).toBe(true);
    const bundleJs = verified.artifacts?.bundleJs ?? '';
    expect(bundleJs).not.toContain('__require("react")');
    expect(bundleJs).not.toContain('Dynamic require of');
    expect(bundleJs).toContain('from "react"');
  });

  it('fetches package metadata and tarballs concurrently across BFS waves', async () => {
    const wbRoot = await makeTempDir('seed-wb-concurrent-');
    await bootstrapWorkbench({ rootDir: wbRoot });

    const pkgArchives = new Map<string, ReturnType<typeof createTarGz>>();
    for (const name of ['pkg-one', 'pkg-two', 'pkg-three', 'pkg-four']) {
      pkgArchives.set(
        name,
        createTarGz([
          {
            name: 'package/package.json',
            content: JSON.stringify({ name, version: '1.0.0', main: './index.js' }),
          },
          {
            name: 'package/index.js',
            content: `export const id = "${name}";\n`,
          },
        ]),
      );
    }

    let currentInflight = 0;
    let maxInflight = 0;
    const fetchMock: FetchLike = async (input) => {
      const url = String(input);
      currentInflight += 1;
      maxInflight = Math.max(maxInflight, currentInflight);
      await new Promise((r) => setTimeout(r, 35));
      try {
        for (const [name, arc] of pkgArchives.entries()) {
          if (url.endsWith(`/${name}`)) {
            return new Response(
              JSON.stringify({
                name,
                'dist-tags': { latest: '1.0.0' },
                versions: {
                  '1.0.0': {
                    version: '1.0.0',
                    dist: {
                      tarball: `https://registry.example.test/tarballs/${name}-1.0.0.tgz`,
                      integrity: arc.integrity,
                    },
                  },
                },
              }),
              { status: 200 },
            );
          }
          if (url.endsWith(`/tarballs/${name}-1.0.0.tgz`)) {
            return new Response(new Uint8Array(arc.tarGz), { status: 200 });
          }
        }
        return new Response('not found', { status: 404 });
      } finally {
        currentInflight -= 1;
      }
    };

    const installed = await installWorkbenchPackages({
      workbenchRoot: wbRoot,
      appId: 'concurrent-app',
      packages: ['pkg-one', 'pkg-two', 'pkg-three', 'pkg-four'],
      registries: ['https://registry.example.test'],
      fetchImpl: fetchMock,
    });

    expect(maxInflight).toBeGreaterThanOrEqual(4);
    expect(installed.resolved).toEqual({
      'pkg-one': '1.0.0',
      'pkg-two': '1.0.0',
      'pkg-three': '1.0.0',
      'pkg-four': '1.0.0',
    });
  });
});
