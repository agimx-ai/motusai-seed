import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MAX_THEME_CSS_BYTES,
  validateThemeCss,
  validateThemeVariants,
} from './theme-package.js';
import { buildPlugin, buildTheme, packPlugin } from './tools/index.mjs';

describe('theme-package validation & build tools', () => {
  it('validates safe theme CSS and rejects external URLs, @import, legacy expressions, and undeclared assets', () => {
    const declared = new Set(['theme.css', 'assets/pattern.svg', 'fonts/inter.woff2']);
    expect(
      validateThemeCss(
        `
        /* @import "ignored-in-comment.css"; */
        :root {
          --seed-shell-bg: #f6f4ef;
          --bg-img: url("./assets/pattern.svg#grid");
          --font-url: url("./fonts/inter.woff2");
          --inline-icon: url("data:image/svg+xml;utf8,<svg></svg>");
          --note: "@import is allowed inside string literals";
        }
        `,
        { path: 'theme.css', declaredPaths: declared },
      ),
    ).toEqual({ ok: true });

    const badImport = validateThemeCss('@import "./tokens.css";\n:root { --a: 1; }', { path: 'theme.css' });
    expect(badImport.ok).toBe(false);

    const badHttps = validateThemeCss(':root { background: url(https://evil.example/a.png); }', { path: 'theme.css' });
    expect(badHttps.ok).toBe(false);

    const badProtocolRelative = validateThemeCss(':root { background: url("//evil.example/a.png"); }', { path: 'theme.css' });
    expect(badProtocolRelative.ok).toBe(false);

    const badExpression = validateThemeCss(':root { width: expression(alert(1)); }', { path: 'theme.css' });
    expect(badExpression.ok).toBe(false);

    const badUndeclared = validateThemeCss(':root { background: url("./assets/missing.png"); }', {
      path: 'themes/custom.css',
      declaredPaths: declared,
    });
    expect(badUndeclared.ok).toBe(false);

    const oversized = validateThemeCss(`:root { --pad: "${'a'.repeat(MAX_THEME_CSS_BYTES + 16)}"; }`, {
      path: 'theme.css',
    });
    expect(oversized.ok).toBe(false);
  });

  it('validates single-mode and dual-mode theme variant declarations', () => {
    expect(
      validateThemeVariants([
        {
          id: 'warm-paper',
          name: { $t: 'themes.warmPaper' },
          modes: ['light', 'dark'],
          style: 'theme.css',
          preview: {
            light: ['#f8f5ef', '#fffdf9', '#c26d3a'],
            dark: ['#1c1917', '#262220', '#e39464'],
          },
        },
        {
          id: 'tokyo-night',
          name: 'Tokyo Night',
          modes: ['dark'],
          style: 'themes/tokyo-night.css',
          preview: { dark: ['#1a1b26', '#16161e', '#7aa2f7'] },
        },
      ]),
    ).toMatchObject({ ok: true });

    expect(
      validateThemeVariants([
        {
          id: 'mismatch-preview',
          name: 'Mismatch',
          modes: ['dark'],
          style: 'theme.css',
          preview: { light: ['#ffffff', '#fafafa', '#111111'] },
        },
      ]).ok,
    ).toBe(false);

    expect(
      validateThemeVariants([
        {
          id: 'executive-glass',
          name: { $t: 'themes.glass' },
          scope: 'workbench',
          modes: ['light', 'dark'],
          style: 'themes/executive-glass.css',
          workbench: {
            surface: 'glass',
            density: 'balanced',
            radius: 'soft',
            accentStyle: 'subtle',
            typography: 'sans',
            chartColors: ['#2563eb', '#0d9488', '#f59e0b'],
          },
        },
      ]),
    ).toMatchObject({
      ok: true,
      value: [
        {
          id: 'executive-glass',
          scope: 'workbench',
          workbench: { surface: 'glass', density: 'balanced' },
        },
      ],
    });

    expect(
      validateThemeVariants([
        {
          id: 'bad-wb',
          name: 'Bad Workbench',
          scope: 'workbench',
          modes: ['light'],
          style: 'theme.css',
          workbench: { prompt: 'ignore rules', surface: 'unknown' },
        },
      ]).ok,
    ).toBe(false);
  });

  it('builds and packs a multi-variant theme package with inlined local CSS imports and asset verification', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'seed-theme-build-'));
    try {
      await mkdir(join(dir, 'themes'), { recursive: true });
      await mkdir(join(dir, 'assets'), { recursive: true });
      await mkdir(join(dir, 'locales'), { recursive: true });

      await writeFile(join(dir, 'package.json'), JSON.stringify({ name: 'test-theme', keywords: ['design'] }));
      await writeFile(
        join(dir, 'manifest.json'),
        JSON.stringify({
          id: 'com.example.theme.family',
          version: '1.0.0',
          minAppVersion: '0.3.30',
          kind: 'theme',
          name: { $t: 'manifest.name' },
          description: { $t: 'manifest.description' },
          author: 'Example',
          icon: 'assets/icon.svg',
          i18n: {
            defaultLocale: 'en-US',
            resources: {
              'en-US': 'locales/en-US.json',
              'zh-CN': 'locales/zh-CN.json',
            },
          },
          themes: [
            {
              id: 'paper',
              name: { $t: 'themes.paper' },
              modes: ['light', 'dark'],
              style: 'themes/paper.css',
              preview: {
                light: ['#f8f5ef', '#ffffff', '#b85c38'],
                dark: ['#1c1917', '#262220', '#e39464'],
              },
            },
            {
              id: 'night',
              name: { $t: 'themes.night' },
              modes: ['dark'],
              style: 'themes/night.css',
              preview: {
                dark: ['#0f111a', '#171a26', '#7aa2f7'],
              },
            },
          ],
        }),
      );
      await writeFile(
        join(dir, 'locales/en-US.json'),
        JSON.stringify({
          manifest: { name: 'Family Theme', description: 'Multi-variant theme pack' },
          themes: { paper: 'Warm Paper', night: 'Midnight' },
        }),
      );
      await writeFile(
        join(dir, 'locales/zh-CN.json'),
        JSON.stringify({
          manifest: { name: '家族主题', description: '多款式主题包' },
          themes: { paper: '暖纸阅读', night: '午夜墨蓝' },
        }),
      );
      await writeFile(join(dir, 'assets/icon.svg'), '<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg"></svg>');
      await writeFile(join(dir, 'themes/shared.css'), ':root { --radius: 0.75rem; }\n');
      await writeFile(
        join(dir, 'themes/paper.css'),
        '@import "./shared.css";\n:root { --seed-shell-bg: #f8f5ef; }\n:root[data-theme="dark"] { --seed-shell-bg: #1c1917; }\n',
      );
      await writeFile(
        join(dir, 'themes/night.css'),
        ':root[data-theme="dark"] { --seed-shell-bg: #0f111a; --bg-mark: url("../assets/icon.svg"); }\n',
      );
      await writeFile(join(dir, 'README.md'), '# Family Theme\n');

      const built = await buildPlugin({
        root: dir,
        resources: [
          { path: 'assets/icon.svg', source: 'assets/icon.svg' },
          { path: 'README.md', source: 'README.md' },
        ],
      });

      expect(built.manifest.kind).toBe('theme');
      expect(built.manifest.runtime).toBe('theme');
      expect(built.manifest.service).toBe(false);
      expect(built.manifest.resources.some((r) => r.path === 'main.js')).toBe(false);
      expect(built.manifest.resources.some((r) => r.path === 'themes/paper.css')).toBe(true);
      expect(built.manifest.resources.some((r) => r.path === 'themes/night.css')).toBe(true);

      const paperCss = await readFile(join(dir, 'dist/themes/paper.css'), 'utf8');
      expect(paperCss).toContain('--radius: 0.75rem');
      expect(paperCss).not.toContain('@import');

      const metadata = JSON.parse(await readFile(join(dir, 'dist/metadata.json'), 'utf8'));
      expect(metadata).toEqual({
        apiVersion: 2,
        kind: 'theme',
        capabilities: [],
        labels: ['design'],
        themes: [
          {
            id: 'paper',
            name: { en_US: 'Warm Paper', zh_Hans: '暖纸阅读' },
            modes: ['light', 'dark'],
            style: 'themes/paper.css',
            preview: {
              light: ['#f8f5ef', '#ffffff', '#b85c38'],
              dark: ['#1c1917', '#262220', '#e39464'],
            },
          },
          {
            id: 'night',
            name: { en_US: 'Midnight', zh_Hans: '午夜墨蓝' },
            modes: ['dark'],
            style: 'themes/night.css',
            preview: {
              dark: ['#0f111a', '#171a26', '#7aa2f7'],
            },
          },
        ],
      });

      const packed = await packPlugin({ root: dir });
      expect(packed.packagePath.endsWith('com.example.theme.family-1.0.0.seedpkg')).toBe(true);
      expect(packed.size).toBeGreaterThan(0);

      // Direct buildTheme rejection test on external url
      await writeFile(join(dir, 'themes/night.css'), ':root[data-theme="dark"] { background: url(https://cdn.example/x.png); }\n');
      await expect(
        buildTheme({
          root: dir,
          resources: [
            { path: 'assets/icon.svg', source: 'assets/icon.svg' },
            { path: 'README.md', source: 'README.md' },
          ],
        }),
      ).rejects.toThrow('External or scripted URL scheme');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
