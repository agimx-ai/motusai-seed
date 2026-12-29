import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import * as esbuild from 'esbuild';
import { compile as compileTailwind } from '@tailwindcss/node';

const require = createRequire(import.meta.url);
const packageRoot = resolve(import.meta.dirname, '..');
const outDir = join(packageRoot, 'dist', 'workbench-sandbox');

/**
 * Exact-match external plugin for ESM modules AND CJS->ESM browser shims:
 * When a CJS package (like react-dom/client or react/jsx-runtime) calls require("react"),
 * marking "react" raw-external in esbuild generates a broken runtime `__require("react")` call.
 * Instead, we resolve exact externalized CJS deps to a tiny virtual module that performs a real
 * static ESM `import __ext from "<specifier>"` and exports it for CJS consumers.
 */
function browserImportMapExternalsPlugin(specifiers, options = {}) {
  const set = new Set(specifiers);
  const cjsDefaultSpecifiers = new Set(['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client']);
  const shareSdkFromImportMap = Boolean(options.shareSdkFromImportMap);
  const stubPreviewEngines = Boolean(options.stubPreviewEngines);
  const stubEngineIds = new Set([
    'pdfjs-dist',
    'pdfjs-dist/build/pdf.worker.min.mjs',
    'docx-preview',
    '@e965/xlsx',
  ]);
  const workbenchSourceEntries = {
    '@motus-ai/seed-sdk/workbench': join(packageRoot, 'src', 'workbench', 'index.ts'),
    '@motus-ai/seed-sdk/workbench/ui': join(packageRoot, 'src', 'workbench', 'ui.tsx'),
    '@motus-ai/seed-sdk/workbench/contracts': join(packageRoot, 'src', 'workbench', 'contracts.ts'),
    '@motus-ai/seed-sdk/edge': join(packageRoot, 'src', 'edge', 'index.ts'),
    '@motus-ai/seed-sdk/workbench/runtime-docs': join(
      packageRoot,
      'src',
      'workbench',
      'runtime-docs.ts',
    ),
  };
  return {
    name: 'browser-importmap-externals',
    setup(build) {
      build.onResolve({ filter: /^@motus-ai\/seed-sdk\/(primitives|patterns|i18n)$/ }, (args) => {
        const sub = args.path.split('/').pop();
        return { path: join(packageRoot, 'src', 'react', sub, 'index.ts') };
      });
      build.onResolve({ filter: /^@motus-ai\/seed-sdk\/workbench(?:\/(?:ui|contracts|runtime-docs))?$/ }, (args) => {
        const resolved = workbenchSourceEntries[args.path];
        return resolved ? { path: resolved } : null;
      });
      if (shareSdkFromImportMap) {
        build.onResolve({ filter: /^(\.\.?\/)+sdk(\.js)?$/ }, (args) => {
          if (args.importer.includes(join('src', 'workbench'))) {
            return { path: '@workbench/sdk', external: true };
          }
          return null;
        });
      }
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.namespace === 'importmap-shim' || args.namespace === 'preview-engine-stub') {
          return { path: args.path, external: true };
        }
        if (stubPreviewEngines && stubEngineIds.has(args.path)) {
          return { path: args.path, namespace: 'preview-engine-stub' };
        }
        if (set.has(args.path)) {
          if (args.kind === 'require-call') {
            return { path: args.path, namespace: 'importmap-shim' };
          }
          return { path: args.path, external: true };
        }
        return null;
      });
      build.onLoad({ filter: /.*/, namespace: 'preview-engine-stub' }, (args) => ({
        contents: `export default undefined; export const renderAsync = () => { throw new Error("Preview engine ${args.path} must load via lazy sandbox chunk."); };`,
        loader: 'js',
      }));
      build.onLoad({ filter: /.*/, namespace: 'importmap-shim' }, (args) => ({
        contents: cjsDefaultSpecifiers.has(args.path)
          ? `export * from ${JSON.stringify(args.path)};\nexport { default } from ${JSON.stringify(args.path)};\n`
          : `import * as __ns from ${JSON.stringify(args.path)};\nexport * from ${JSON.stringify(args.path)};\nexport default __ns;\n`,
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
  { name: 'i18next.js', entry: 'i18next', mode: 'esm-both', exactExternal: [] },
  {
    name: 'react-i18next.js',
    entry: 'react-i18next',
    mode: 'esm-star',
    exactExternal: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', 'i18next'],
  },
  {
    name: 'workbench-sdk.js',
    entry: '@motus-ai/seed-sdk/workbench',
    mode: 'esm-star',
    exactExternal: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', 'lucide-react', 'zod', 'i18next'],
    requiredExports: [
      'edge',
      'useItems',
      'useItemMutation',
      'useFunction',
      'useFileUpload',
      'useAsset',
      'useLocalPref',
      'useDatasetQuery',
      'useWorkbenchCopilot',
      'useWorkbenchAction',
      'useWorkbenchContext',
      'quoteToCopilot',
      'clearCopilotQuotes',
      'openWorkbenchCopilot',
      'onLocaleChange',
      'getLocale',
      'toast',
      'setWorkbenchBadge',
      'clearWorkbenchBadge',
      'useWorkbenchBadge',
      'previewAsset',
    ],
  },
  {
    name: 'workbench-ui.js',
    entry: '@motus-ai/seed-sdk/workbench/ui',
    mode: 'esm-star',
    shareSdkFromImportMap: true,
    stubPreviewEngines: true,
    exactExternal: [
      'react',
      'react/jsx-runtime',
      'react-dom',
      'react-dom/client',
      'lucide-react',
      'i18next',
      '@workbench/sdk',
    ],
    requiredExports: [
      'WorkbenchPage',
      'Button',
      'Card',
      'DataTable',
      'BarChart',
      'Dialog',
      'Section',
      'AssetPreview',
      'CopilotQuoteButton',
      'ModelPicker',
    ],
  },
];

const PREVIEW_LAZY_CHUNKS = [
  {
    name: 'workbench-preview-pdf.js',
    contents: `import * as pdfjs from 'pdfjs-dist';\nimport * as pdfjsWorker from 'pdfjs-dist/build/pdf.worker.min.mjs';\nexport { pdfjs, pdfjsWorker };\n`,
  },
  {
    name: 'workbench-preview-docx.js',
    contents: `export { renderAsync } from 'docx-preview';\n`,
  },
  {
    name: 'workbench-preview-xlsx.js',
    contents: `export * from '@e965/xlsx';\n`,
  },
];

const BASE_CSS = `:root {
  color-scheme: light;
  --app-font-sans: -apple-system, BlinkMacSystemFont, 'SF Pro Text', 'SF Pro Display', 'PingFang SC', 'Segoe UI', sans-serif;
  --radius: 0.625rem;
  --background: oklch(1 0 0);
  --foreground: oklch(0.145 0 0);
  --card: oklch(1 0 0);
  --card-foreground: oklch(0.145 0 0);
  --popover: oklch(1 0 0);
  --popover-foreground: oklch(0.145 0 0);
  --primary: oklch(0.205 0 0);
  --primary-foreground: oklch(0.985 0 0);
  --secondary: oklch(0.97 0 0);
  --secondary-foreground: oklch(0.205 0 0);
  --muted: oklch(0.97 0 0);
  --muted-foreground: oklch(0.556 0 0);
  --accent: oklch(0.97 0 0);
  --accent-foreground: oklch(0.205 0 0);
  --destructive: oklch(0.577 0.245 27.325);
  --destructive-foreground: oklch(0.985 0 0);
  --danger: var(--destructive);
  --border: oklch(0.922 0 0);
  --input: oklch(0.922 0 0);
  --ring: transparent;
  --color-focus-ring: transparent;
  --radius-control: 10px;
  --text-input-height: 36px;
  --text-input-font-size: 13px;
  --text-input-padding-x: 12px;
  --scrollbar-idle: rgba(15, 23, 42, 0.18);
  --scrollbar: rgba(15, 23, 42, 0.26);
  --scrollbar-hover: rgba(15, 23, 42, 0.42);
  --scrollbar-active: rgba(15, 23, 42, 0.56);
}
:root.dark,
:root[data-theme='dark'] {
  color-scheme: dark;
  --background: oklch(0.145 0 0);
  --foreground: oklch(0.985 0 0);
  --card: oklch(0.185 0 0);
  --card-foreground: oklch(0.985 0 0);
  --popover: oklch(0.185 0 0);
  --popover-foreground: oklch(0.985 0 0);
  --primary: oklch(0.922 0 0);
  --primary-foreground: oklch(0.205 0 0);
  --secondary: oklch(0.269 0 0);
  --secondary-foreground: oklch(0.985 0 0);
  --muted: oklch(0.245 0 0);
  --muted-foreground: oklch(0.708 0 0);
  --accent: oklch(0.269 0 0);
  --accent-foreground: oklch(0.985 0 0);
  --destructive: oklch(0.704 0.191 22.216);
  --destructive-foreground: oklch(0.985 0 0);
  --danger: var(--destructive);
  --border: oklch(1 0 0 / 11%);
  --input: oklch(1 0 0 / 15%);
  --ring: transparent;
  --color-focus-ring: transparent;
  --scrollbar-idle: rgba(255, 255, 255, 0.22);
  --scrollbar: rgba(255, 255, 255, 0.28);
  --scrollbar-hover: rgba(255, 255, 255, 0.42);
  --scrollbar-active: rgba(255, 255, 255, 0.56);
}
*, *::before, *::after { box-sizing: border-box; border-color: var(--border); }
html, body, #root { margin: 0; padding: 0; min-height: 100%; background: var(--background); color: var(--foreground); font-family: var(--app-font-sans); font-size: 14px; font-weight: 400; line-height: 1.5; -webkit-font-smoothing: antialiased; }
button, input, select, textarea { font: inherit; }
*::-webkit-scrollbar { width: 12px; height: 12px; }
*::-webkit-scrollbar-button { display: none; width: 0; height: 0; }
*::-webkit-scrollbar-track, *::-webkit-scrollbar-corner { background: transparent; }
*::-webkit-scrollbar-thumb { min-width: 36px; min-height: 36px; border: 3px solid transparent; border-radius: 999px; background-color: var(--scrollbar-idle); background-clip: content-box; }
*:hover::-webkit-scrollbar-thumb { background-color: var(--scrollbar); }
*::-webkit-scrollbar-thumb:hover { background-color: var(--scrollbar-hover); }
*::-webkit-scrollbar-thumb:active { background-color: var(--scrollbar-active); }

/* Deduplicate nested borders & vertical padding when a flush Table / DataTable sits inside a Card */
[data-slot="card"]:has(> [data-slot="card-content"]:is(.p-0, .px-0) [data-slot="table-container"]) {
  overflow: hidden;
}
[data-slot="card"]:not(:has(> [data-slot="card-header"])):has(> [data-slot="card-content"]:is(.p-0, .px-0) [data-slot="table-container"]) {
  padding-top: 0;
}
[data-slot="card"]:not(:has(> [data-slot="card-footer"])):has(> [data-slot="card-content"]:is(.p-0, .px-0) [data-slot="table-container"]) {
  padding-bottom: 0;
}
[data-slot="card"]:is(.p-0, .py-0):not(:has(> [data-slot="card-content"]:not(.p-0):not(.px-0))):has([data-slot="table-container"]) {
  overflow: hidden;
}
[data-slot="card"] > [data-slot="card-content"]:is(.p-0, .px-0) [data-slot="table-container"][data-bordered="true"],
[data-slot="card"]:is(.p-0, .py-0):not(:has(> [data-slot="card-content"]:not(.p-0):not(.px-0))) [data-slot="table-container"][data-bordered="true"] {
  border-width: 0;
  border-radius: 0;
  margin-block-end: 0;
}
[data-slot="card"]:has(> [data-slot="card-header"]) > [data-slot="card-content"]:is(.p-0, .px-0) [data-slot="table-container"][data-bordered="true"],
[data-slot="card"]:is(.p-0, .py-0):not(:has(> [data-slot="card-content"]:not(.p-0):not(.px-0))):has(> [data-slot="card-header"]) [data-slot="table-container"][data-bordered="true"] {
  border-top-width: 1px;
}
[data-slot="card"]:has(> [data-slot="card-footer"]) > [data-slot="card-content"]:is(.p-0, .px-0) [data-slot="table-container"][data-bordered="true"],
[data-slot="card"]:is(.p-0, .py-0):not(:has(> [data-slot="card-content"]:not(.p-0):not(.px-0))):has(> [data-slot="card-footer"]) [data-slot="table-container"][data-bordered="true"] {
  border-bottom-width: 1px;
}
[data-slot="card"] > [data-slot="card-content"]:is(.p-0, .px-0) [data-slot="pagination"],
[data-slot="card"]:is(.p-0, .py-0):not(:has(> [data-slot="card-content"]:not(.p-0):not(.px-0))) [data-slot="table-container"] + [data-slot="pagination"] {
  margin-block-start: 0;
  border-top: 1px solid var(--border);
  padding: 0.625rem 1rem;
}
`;

async function readAllTsSources(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const parts = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      parts.push(...(await readAllTsSources(full)));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      parts.push(await readFile(full, 'utf8'));
    }
  }
  return parts;
}

async function sha256File(filePath) {
  const buf = await readFile(filePath);
  return {
    size: buf.length,
    sha256: createHash('sha256').update(buf).digest('hex'),
  };
}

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
      const outfile = join(outDir, item.name);
      const result = await esbuild.build({
        stdin: {
          contents,
          resolveDir: packageRoot,
          loader: 'js',
        },
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        jsx: 'automatic',
        minify: true,
        metafile: true,
        plugins: [
          browserImportMapExternalsPlugin(item.exactExternal, {
            shareSdkFromImportMap: item.shareSdkFromImportMap,
            stubPreviewEngines: item.stubPreviewEngines,
          }),
        ],
        ...(item.name === 'workbench-ui.js'
          ? {
              banner: {
                js: 'globalThis.__seedWorkbenchSandboxBaseUrl = new URL(".", import.meta.url).href;',
              },
            }
          : {}),
        outfile,
        define: { 'process.env.NODE_ENV': '"production"' },
      });
      if (item.requiredExports?.length) {
        const outputMeta = Object.values(result.metafile?.outputs ?? {})[0];
        const exported = new Set(outputMeta?.exports ?? []);
        const missing = item.requiredExports.filter((name) => !exported.has(name));
        if (missing.length > 0) {
          throw new Error(
            `Workbench sandbox bundle ${item.name} is missing required ESM exports: ${missing.join(', ')}`,
          );
        }
        const emitted = await readFile(outfile, 'utf8');
        if (/\bReact\.createElement\b/.test(emitted) || /\bReact\.Fragment\b/.test(emitted)) {
          throw new Error(
            `Workbench sandbox bundle ${item.name} contains classic JSX global React references; ensure jsx: "automatic".`,
          );
        }
      }
    }),
  );

  await Promise.all(
    PREVIEW_LAZY_CHUNKS.map(async (chunk) => {
      await esbuild.build({
        stdin: {
          contents: chunk.contents,
          resolveDir: packageRoot,
          loader: 'js',
        },
        bundle: true,
        format: 'esm',
        platform: 'browser',
        target: 'es2022',
        minify: true,
        outfile: join(outDir, chunk.name),
        define: { 'process.env.NODE_ENV': '"production"' },
      });
    }),
  );

  // Copy offline pdfjs CJK CMaps for sandboxed PDF rendering
  const pdfCmapsSrc = dirname(require.resolve('pdfjs-dist/package.json')) + '/cmaps';
  const pdfCmapsDest = join(outDir, 'pdf-cmaps');
  await rm(pdfCmapsDest, { recursive: true, force: true });
  await mkdir(pdfCmapsDest, { recursive: true });
  await cp(pdfCmapsSrc, pdfCmapsDest, { recursive: true });
  const cmapFiles = (await readdir(pdfCmapsDest))
    .filter((f) => f.endsWith('.bcmap'))
    .map((f) => `pdf-cmaps/${f}`);

  const uiSources = [
    await readFile(join(packageRoot, 'src', 'workbench', 'ui.tsx'), 'utf8'),
    await readFile(join(packageRoot, 'src', 'react', 'components', 'ModelPicker.tsx'), 'utf8'),
    await readFile(join(packageRoot, 'src', 'react', 'components', 'agent-model-picker.tsx'), 'utf8'),
    await readFile(join(packageRoot, 'src', 'react', 'components', 'DiscreteSlider.tsx'), 'utf8'),
    await readFile(join(packageRoot, 'src', 'react', 'components', 'ThemedIcon.tsx'), 'utf8'),
    ...(await readAllTsSources(join(packageRoot, 'src', 'workbench', 'preview'))),
    ...(await readAllTsSources(join(packageRoot, 'src', 'react', 'primitives'))),
    ...(await readAllTsSources(join(packageRoot, 'src', 'react', 'patterns'))),
  ].join('\n');

  const sdkComponentsCss = await readFile(join(packageRoot, 'src', 'components.css'), 'utf8');

  const tw = await compileTailwind(
    `@import "tailwindcss";
@custom-variant dark (&:where(.dark, .dark *, [data-theme="dark"], [data-theme="dark"] *));
@custom-variant seed-sdk-reduced-motion {
  &:where(:root[data-reduced-motion='true'] *) {
    @slot;
  }
  @media (prefers-reduced-motion: reduce) {
    &:where(:root:not([data-reduced-motion]) *) {
      @slot;
    }
  }
}
@theme inline {
  --color-background: var(--background);
  --color-foreground: var(--foreground);
  --color-card: var(--card);
  --color-card-foreground: var(--card-foreground);
  --color-popover: var(--popover);
  --color-popover-foreground: var(--popover-foreground);
  --color-primary: var(--primary);
  --color-primary-foreground: var(--primary-foreground);
  --color-secondary: var(--secondary);
  --color-secondary-foreground: var(--secondary-foreground);
  --color-muted: var(--muted);
  --color-muted-foreground: var(--muted-foreground);
  --color-accent: var(--accent);
  --color-accent-foreground: var(--accent-foreground);
  --color-destructive: var(--destructive);
  --color-destructive-foreground: var(--destructive-foreground);
  --color-danger: var(--danger);
  --color-border: var(--border);
  --color-input: var(--input);
  --color-ring: var(--ring);
  --radius-sm: calc(var(--radius) - 4px);
  --radius-md: calc(var(--radius) - 2px);
  --radius-lg: var(--radius);
  --radius-xl: calc(var(--radius) + 4px);
}
${sdkComponentsCss}`,
    {
      base: packageRoot,
      onDependency: () => undefined,
    },
  );
  const candidates = new Set();
  const tokenRegex = /[a-zA-Z0-9_:\-[\]/.%#!()=&*>+~^$|]+/g;
  let match;
  while ((match = tokenRegex.exec(uiSources)) !== null) {
    const token = match[0];
    if (token.length >= 2 && token.length <= 140) candidates.add(token);
  }
  const uiTailwindCss = tw.build([...candidates]);
  await writeFile(join(outDir, 'base.css'), `${uiTailwindCss}\n${BASE_CSS}`, 'utf8');
  const baseUtilities = [];
  for (const token of candidates) {
    const snippet = tw.build([token]);
    if (snippet.includes('@layer utilities')) {
      baseUtilities.push(token);
    }
  }
  baseUtilities.sort();
  await writeFile(join(outDir, 'base-utilities.json'), `${JSON.stringify(baseUtilities, null, 2)}\n`, 'utf8');

  const pkg = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
  const runtimeFiles = [
    'base.css',
    ...SHARED_ENTRIES.map((item) => item.name),
    ...PREVIEW_LAZY_CHUNKS.map((item) => item.name),
    ...cmapFiles,
  ].sort();
  const files = {};
  for (const name of runtimeFiles) {
    files[name] = await sha256File(join(outDir, name));
  }
  const manifest = {
    seed_version: typeof pkg?.version === 'string' ? pkg.version : 'unknown',
    files,
  };
  await writeFile(join(outDir, 'runtime-manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  console.log(
    `Built workbench sandbox shared runtime in ${outDir} (base.css: ${uiTailwindCss.length} bytes, utilities: ${baseUtilities.length})`,
  );
}

void main();
