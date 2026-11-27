import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import * as esbuild from 'esbuild';
import { compile as compileTailwind } from '@tailwindcss/node';

const require = createRequire(import.meta.url);
const root = resolve(import.meta.dirname, '..');
const outDir = join(root, 'dist', 'workbench-sandbox');

/**
 * Exact-match external plugin for ESM modules AND CJS->ESM browser shims:
 * When a CJS package (like react-dom/client or react/jsx-runtime) calls require("react"),
 * marking "react" raw-external in esbuild generates a broken runtime `__require("react")` call.
 * Instead, we resolve exact externalized CJS deps to a tiny virtual module that performs a real
 * static ESM `import __ext from "<specifier>"` and exports it for CJS consumers.
 */
function browserImportMapExternalsPlugin(specifiers) {
  const set = new Set(specifiers);
  return {
    name: 'browser-importmap-externals',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.namespace === 'importmap-shim') {
          return { path: args.path, external: true };
        }
        if (set.has(args.path)) {
          if (args.kind === 'require-call') {
            return { path: args.path, namespace: 'importmap-shim' };
          }
          return { path: args.path, external: true };
        }
        return null;
      });
      build.onLoad({ filter: /.*/, namespace: 'importmap-shim' }, (args) => ({
        contents: `export * from ${JSON.stringify(args.path)};\nexport { default } from ${JSON.stringify(args.path)};\n`,
        loader: 'js',
      }));
    },
  };
}

function cjsNamedExportWrapper(entry) {
  const mod = require(entry);
  const validIdent = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
  const reserved = new Set([
    'default', 'delete', 'class', 'function', 'var', 'let', 'const', 'return',
    'import', 'export', 'switch', 'case', 'in', 'of', 'new', 'typeof', 'void',
    'with', 'yield', 'await',
  ]);
  const keys = Object.keys(mod).filter((k) => validIdent.test(k) && !reserved.has(k));
  const lines = [
    `import __mod from ${JSON.stringify(entry)};`,
    `export default __mod;`,
    ...keys.map((k) => `export const ${k} = __mod[${JSON.stringify(k)}];`),
  ];
  return lines.join('\n') + '\n';
}

const SHARED_ENTRIES = [
  { name: 'react.js', entry: 'react', mode: 'cjs-named', exactExternal: [] },
  { name: 'react-jsx-runtime.js', entry: 'react/jsx-runtime', mode: 'cjs-named', exactExternal: ['react'] },
  { name: 'react-dom.js', entry: 'react-dom', mode: 'cjs-named', exactExternal: ['react'] },
  { name: 'react-dom-client.js', entry: 'react-dom/client', mode: 'cjs-named', exactExternal: ['react', 'react-dom'] },
  {
    name: 'lucide-react.js',
    entry: 'lucide-react',
    mode: 'esm-star',
    exactExternal: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'],
  },
  { name: 'zod.js', entry: 'zod', mode: 'esm-both', exactExternal: [] },
  {
    name: 'workbench-sdk.js',
    entry: '@motus-ai/workbench-sdk',
    mode: 'esm-star',
    exactExternal: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'],
  },
  {
    name: 'workbench-ui.js',
    entry: '@motus-ai/workbench-sdk/ui',
    mode: 'esm-star',
    exactExternal: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client'],
  },
];

const BASE_CSS = `:root {
  color-scheme: light;
  --background: #ffffff;
  --foreground: #171717;
  --card: #ffffff;
  --muted: #f3f4f6;
  --muted-foreground: #6b7280;
  --border: #e5e7eb;
  --accent: #2563eb;
  --accent-foreground: #ffffff;
  --danger: #dc2626;
}
:root.dark {
  color-scheme: dark;
  --background: #141414;
  --foreground: #f3f4f6;
  --card: #1c1c1e;
  --muted: #262629;
  --muted-foreground: #9ca3af;
  --border: #2e2e32;
  --accent: #3b82f6;
  --accent-foreground: #ffffff;
  --danger: #f87171;
}
*, *::before, *::after { box-sizing: border-box; }
html, body, #root { margin: 0; padding: 0; min-height: 100%; background: var(--background); color: var(--foreground); font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif; -webkit-font-smoothing: antialiased; }
`;

async function main() {
  await mkdir(outDir, { recursive: true });
  await Promise.all(
    SHARED_ENTRIES.map(async (item) => {
      const contents =
        item.mode === 'cjs-named'
          ? cjsNamedExportWrapper(item.entry)
          : item.mode === 'esm-both'
            ? `export * from ${JSON.stringify(item.entry)};\nexport { default } from ${JSON.stringify(item.entry)};\n`
            : `export * from ${JSON.stringify(item.entry)};\n`;
      await esbuild.build({
        stdin: {
          contents,
          resolveDir: root,
          loader: 'js',
        },
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        minify: true,
        plugins: item.exactExternal.length ? [browserImportMapExternalsPlugin(item.exactExternal)] : [],
        outfile: join(outDir, item.name),
        define: { 'process.env.NODE_ENV': '"production"' },
      });
    }),
  );
  const uiSource = await readFile(join(root, 'packages', 'workbench-sdk', 'src', 'ui.tsx'), 'utf8');
  const tw = await compileTailwind(
    `@import "tailwindcss";
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-border: var(--border);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-danger: var(--danger);
}`,
    {
      base: root,
      onDependency: () => undefined,
    },
  );
  const candidates = new Set();
  const tokenRegex = /[a-zA-Z0-9_:\-[\]/.%#!()]+/g;
  let match;
  while ((match = tokenRegex.exec(uiSource)) !== null) {
    const token = match[0];
    if (token.length >= 2 && token.length <= 120) candidates.add(token);
  }
  const uiTailwindCss = tw.build([...candidates]);
  await writeFile(join(outDir, 'base.css'), `${uiTailwindCss}\n${BASE_CSS}`, 'utf8');
  console.log(`Built workbench sandbox shared runtime in ${outDir} (base.css: ${uiTailwindCss.length} bytes)`);
}

void main();
