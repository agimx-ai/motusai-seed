import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import * as esbuild from 'esbuild';
import {
  WORKBENCH_ALLOWED_IMPORTS,
  WorkbenchAppMetaSchema,
  WorkbenchSchemaDefinitionSchema,
  type DataCatalog,
  type WorkbenchAppMeta,
  type WorkbenchSchemaDefinition,
  type WorkbenchVerifyIssue,
  type WorkbenchVerifyResult,
} from '@motus-ai/workbench-sdk/contracts';

const execFileAsync = promisify(execFile);

export type VerifyWorkbenchAppOptions = {
  workbenchRoot: string;
  appId: string;
  sourceDir: string;
  catalog?: DataCatalog | null;
  runTypecheck?: boolean;
  tscBinaryPath?: string;
  allowLocalSqlite?: boolean;
  rejectBlockingDialogs?: boolean;
  baseUtilityClasses?: ReadonlySet<string>;
};

export type CompiledWorkbenchArtifacts = {
  meta: WorkbenchAppMeta;
  bundleJs: string;
  bundleHash: string;
  appCss: string;
  schema: WorkbenchSchemaDefinition;
};

export type VerifyWorkbenchOutput = {
  result: WorkbenchVerifyResult;
  artifacts?: CompiledWorkbenchArtifacts;
};

const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs']);
const ALLOWED_IMPORT_SET = new Set<string>(WORKBENCH_ALLOWED_IMPORTS);

const FORBIDDEN_PATTERNS: Array<{ pattern: RegExp; message: string }> = [
  { pattern: /\bfrom\s+['"]node:[^'"]+['"]/, message: 'Node built-in imports (node:*) are forbidden in workbench apps.' },
  { pattern: /\brequire\s*\(\s*['"][^'"]+['"]\s*\)/, message: 'Dynamic require() is forbidden in workbench apps.' },
  { pattern: /\bprocess\.env\b/, message: 'Direct process.env access is forbidden in workbench apps.' },
  { pattern: /\bwindow\.motusSeed\b/, message: 'Direct access to host IPC (window.motusSeed) is forbidden.' },
  { pattern: /\beval\s*\(|new\s+Function\s*\(/, message: 'eval() and new Function() are forbidden in workbench apps.' },
];

async function collectFiles(dir: string, baseDir = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      files.push(...(await collectFiles(full, baseDir)));
    } else if (entry.isFile()) {
      files.push(relative(baseDir, full));
    }
  }
  return files;
}

function extractImports(source: string): Array<{ specifier: string; line: number }> {
  const results: Array<{ specifier: string; line: number }> = [];
  const lines = source.split(/\r?\n/);
  const regex = /(?:import|export)\s+(?:[^'"]+\s+from\s+)?['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (let index = 0; index < lines.length; index++) {
    const text = lines[index]!;
    let match: RegExpExecArray | null;
    regex.lastIndex = 0;
    while ((match = regex.exec(text)) !== null) {
      const specifier = match[1] || match[2];
      if (specifier) results.push({ specifier, line: index + 1 });
    }
  }
  return results;
}

function isAllowedImport(specifier: string): boolean {
  if (specifier.startsWith('./') || specifier.startsWith('../')) return true;
  return ALLOWED_IMPORT_SET.has(specifier);
}

let cachedDefaultBaseUtilitiesPromise: Promise<ReadonlySet<string>> | null = null;

async function resolveDefaultBaseUtilities(workbenchRoot: string): Promise<ReadonlySet<string>> {
  if (!cachedDefaultBaseUtilitiesPromise) {
    cachedDefaultBaseUtilitiesPromise = (async () => {
      const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
      const candidatePaths = [
        join(workbenchRoot, '..', 'dist', 'workbench-sandbox', 'base-utilities.json'),
        fileURLToPath(new URL('../../../dist/workbench-sandbox/base-utilities.json', import.meta.url)),
        join(process.cwd(), 'dist', 'workbench-sandbox', 'base-utilities.json'),
        ...(resourcesPath ? [join(resourcesPath, 'dist', 'workbench-sandbox', 'base-utilities.json')] : []),
      ];
      for (const candidatePath of candidatePaths) {
        try {
          const raw = await readFile(candidatePath, 'utf8');
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            return new Set(parsed.filter((item): item is string => typeof item === 'string'));
          }
        } catch {
          // Try next location.
        }
      }
      return new Set<string>();
    })();
  }
  return cachedDefaultBaseUtilitiesPromise;
}

async function compileWorkbenchCss(
  sourceFiles: Array<{ path: string; content: string }>,
  baseUtilityClasses?: ReadonlySet<string>,
): Promise<string> {
  try {
    const candidates = new Set<string>();
    const tokenRegex = /[a-zA-Z0-9_:\-[\]/.%#!()=&*>+~^$|]+/g;
    for (const file of sourceFiles) {
      let match: RegExpExecArray | null;
      tokenRegex.lastIndex = 0;
      while ((match = tokenRegex.exec(file.content)) !== null) {
        const token = match[0];
        if (token.length >= 2 && token.length <= 96 && !baseUtilityClasses?.has(token)) {
          candidates.add(token);
        }
      }
    }
    if (candidates.size === 0) {
      return '';
    }
    const tailwindNode = await import('@tailwindcss/node');
    const pkgBase = fileURLToPath(new URL('..', import.meta.url));
    const compiler = await tailwindNode.compile(
      `@import "tailwindcss/theme.css" layer(theme);
@import "tailwindcss/utilities.css" layer(utilities);
@custom-variant dark (&:where(.dark, .dark *, [data-theme="dark"], [data-theme="dark"] *));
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
}`,
      {
        base: pkgBase,
        onDependency: () => undefined,
      },
    );
    const compiled = compiler.build([...candidates]);
    return compiled.includes('@layer utilities') ? compiled : '';
  } catch {
    // Graceful fallback when running outside full Tailwind resolution environment.
    return '/* workbench base styles loaded from sandbox host */\n';
  }
}

async function evaluateSchemaFile(schemaPath: string, issues: WorkbenchVerifyIssue[]): Promise<WorkbenchSchemaDefinition> {
  const source = await readFile(schemaPath, 'utf8').catch(() => null);
  if (!source) return { tables: [] };
  try {
    const built = await esbuild.build({
      stdin: { contents: source, resolveDir: join(schemaPath, '..'), loader: 'ts', sourcefile: 'schema.ts' },
      bundle: true,
      format: 'cjs',
      platform: 'neutral',
      write: false,
      target: 'es2022',
    });
    const code = built.outputFiles[0]?.text ?? '';
    const mod: { exports: Record<string, unknown> } = { exports: {} };
    const fn = new Function('exports', 'module', code);
    fn(mod.exports, mod);
    const exported = mod.exports.schema ?? (mod.exports.default as { schema?: unknown } | undefined)?.schema ?? mod.exports.default;
    return WorkbenchSchemaDefinitionSchema.parse(exported ?? { tables: [] });
  } catch (error) {
    issues.push({
      stage: 'schema',
      severity: 'error',
      file: 'schema.ts',
      message: `Failed to parse schema.ts: ${error instanceof Error ? error.message : String(error)}`,
    });
    return { tables: [] };
  }
}

async function runTsTypecheck(
  workbenchRoot: string,
  sourceDir: string,
  tscBinaryPath: string | undefined,
  issues: WorkbenchVerifyIssue[],
): Promise<void> {
  const bin = tscBinaryPath || join(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
  const runtimeDir = join(workbenchRoot, '_runtime');
  const args = [
    '--noEmit',
    '--strict',
    '--skipLibCheck',
    '--resolveJsonModule',
    '--jsx',
    'react-jsx',
    '--target',
    'ES2022',
    '--module',
    'ESNext',
    '--moduleResolution',
    'Bundler',
    join(runtimeDir, 'workbench-react.d.ts'),
    join(runtimeDir, 'workbench-sdk.d.ts'),
    join(runtimeDir, 'workbench-ui.d.ts'),
    join(sourceDir, 'App.tsx'),
  ];
  try {
    await execFileAsync(bin, args, { cwd: workbenchRoot, timeout: 15_000 });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; code?: string | number; message?: string };
    if (err.code === 'ENOENT') return;
    const output = `${err.stdout ?? ''}\n${err.stderr ?? ''}`.trim();
    const lines = output.split(/\r?\n/).filter(Boolean);
    let matched = 0;
    for (const line of lines) {
      const m = /^(.+?)\((\d+),(\d+)\):\s+error\s+(TS\d+):\s+(.+)$/.exec(line);
      if (m) {
        matched++;
        issues.push({
          stage: 'typecheck',
          severity: 'error',
          file: relative(sourceDir, resolve(workbenchRoot, m[1]!)),
          line: Number(m[2]),
          column: Number(m[3]),
          message: `${m[4]}: ${m[5]}`,
        });
      }
    }
    if (!matched && output) {
      issues.push({ stage: 'typecheck', severity: 'error', message: output.slice(0, 800) });
    }
  }
}

/**
 * Shared verifier & compiler used identically by Seed Workbench Runtime Process and external workbench-cli.
 */
export async function verifyWorkbenchApp(options: VerifyWorkbenchAppOptions): Promise<VerifyWorkbenchOutput> {
  const startedAt = performance.now();
  const issues: WorkbenchVerifyIssue[] = [];

  // 1. Validate meta.json
  let meta: WorkbenchAppMeta | null = null;
  try {
    const rawMeta = await readFile(join(options.sourceDir, 'meta.json'), 'utf8');
    meta = WorkbenchAppMetaSchema.parse(JSON.parse(rawMeta));
    if (meta.id !== options.appId) {
      issues.push({
        stage: 'meta',
        severity: 'error',
        file: 'meta.json',
        message: `meta.json id "${meta.id}" does not match app directory "${options.appId}".`,
      });
    }
  } catch (error) {
    issues.push({
      stage: 'meta',
      severity: 'error',
      file: 'meta.json',
      message: error instanceof Error ? error.message : String(error),
    });
  }

  // 2. Scan files for forbidden artifacts, non-whitelisted imports, and cache_policy violations
  const allFiles = await collectFiles(options.sourceDir);
  const sourceFiles: Array<{ path: string; content: string }> = [];
  const noStoreDatasets = new Set(
    (options.catalog?.datasets ?? [])
      .filter((dataset) => dataset.cache_policy.kind === 'no_store')
      .map((dataset) => dataset.dataset_id),
  );

  for (const relPath of allFiles) {
    if (/\.sqlite(?:-wal|-shm)?$/i.test(relPath)) {
      if (options.allowLocalSqlite && /^data\.sqlite(?:-wal|-shm)?$/i.test(relPath)) {
        continue;
      }
      issues.push({
        stage: 'security',
        severity: 'error',
        file: relPath,
        message: 'Local SQLite database files must never be bundled in app source.',
      });
      continue;
    }
    if (!SOURCE_EXTENSIONS.has(extname(relPath))) continue;
    const content = await readFile(join(options.sourceDir, relPath), 'utf8');
    sourceFiles.push({ path: relPath, content });

    for (const rule of FORBIDDEN_PATTERNS) {
      if (rule.pattern.test(content)) {
        issues.push({ stage: 'security', severity: 'error', file: relPath, message: rule.message });
      }
    }
    if (/\bwindow\.(?:prompt|alert|confirm)\s*\(/.test(content)) {
      issues.push({
        stage: 'security',
        severity: options.rejectBlockingDialogs ? 'error' : 'warning',
        file: relPath,
        message: 'Browser blocking dialogs (window.prompt/alert/confirm) are not supported in Workbench sandbox; use @workbench/ui Dialog, AlertDialog, or toast.',
      });
    }
    for (const imp of extractImports(content)) {
      if (!isAllowedImport(imp.specifier)) {
        issues.push({
          stage: 'security',
          severity: 'error',
          file: relPath,
          line: imp.line,
          message: `Import "${imp.specifier}" is not in the Workbench shared runtime allowlist.`,
        });
      }
    }

    // Enforce cache_policy = no_store statically in sync.ts and persistence calls
    if (relPath === 'sync.ts') {
      for (const datasetId of noStoreDatasets) {
        if (content.includes(datasetId)) {
          issues.push({
            stage: 'cache_policy',
            severity: 'error',
            file: 'sync.ts',
            message: `Dataset "${datasetId}" has cache_policy="no_store" and must not be synced to local SQLite.`,
          });
        }
      }
    }
    if (meta && noStoreDatasets.size > 0) {
      for (const datasetId of noStoreDatasets) {
        if (content.includes(datasetId) && /\b(?:db\.insert|useTableMutation)\b/.test(content) && relPath === 'sync.ts') {
          issues.push({
            stage: 'cache_policy',
            severity: 'error',
            file: relPath,
            message: `Dataset "${datasetId}" has cache_policy="no_store" and cannot be persisted locally.`,
          });
        }
      }
    }
  }

  if (!allFiles.includes('App.tsx')) {
    issues.push({ stage: 'bundle', severity: 'error', file: 'App.tsx', message: 'Missing required App.tsx entry file.' });
  }

  // 3. Parse declarative schema.ts
  const schema = await evaluateSchemaFile(join(options.sourceDir, 'schema.ts'), issues);

  // 4. Optional TypeScript typecheck
  if (options.runTypecheck && !issues.some((issue) => issue.severity === 'error')) {
    await runTsTypecheck(options.workbenchRoot, options.sourceDir, options.tscBinaryPath, issues);
  }

  // 5. Fast esbuild compilation (<30ms)
  let bundleJs = '';
  let bundleHash = '';
  if (allFiles.includes('App.tsx') && !issues.some((issue) => issue.severity === 'error')) {
    try {
      const built = await esbuild.build({
        entryPoints: [join(options.sourceDir, 'App.tsx')],
        bundle: true,
        format: 'esm',
        platform: 'browser',
        jsx: 'automatic',
        target: 'es2022',
        charset: 'utf8',
        write: false,
        external: [...WORKBENCH_ALLOWED_IMPORTS],
        sourcemap: 'inline',
      });
      bundleJs = built.outputFiles[0]?.text ?? '';
      bundleHash = createHash('sha256').update(bundleJs).digest('hex').slice(0, 16);
    } catch (error) {
      const esbuildErr = error as { errors?: Array<{ text: string; location?: { file?: string; line?: number; column?: number } }> };
      if (Array.isArray(esbuildErr.errors) && esbuildErr.errors.length) {
        for (const item of esbuildErr.errors) {
          issues.push({
            stage: 'bundle',
            severity: 'error',
            file: item.location?.file ? relative(options.sourceDir, item.location.file) : 'App.tsx',
            line: item.location?.line,
            column: item.location?.column,
            message: item.text,
          });
        }
      } else {
        issues.push({
          stage: 'bundle',
          severity: 'error',
          file: 'App.tsx',
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  // 6. Tailwind CSS v4 incremental build (utilities-only delta on top of sandbox base.css)
  let appCss = '';
  if (!issues.some((issue) => issue.severity === 'error')) {
    const baseUtilityClasses =
      options.baseUtilityClasses ?? (await resolveDefaultBaseUtilities(options.workbenchRoot));
    appCss = await compileWorkbenchCss(sourceFiles, baseUtilityClasses);
  }

  const ok = Boolean(meta && bundleJs && !issues.some((issue) => issue.severity === 'error'));
  const result: WorkbenchVerifyResult = {
    ok,
    appId: options.appId,
    durationMs: Math.round(performance.now() - startedAt),
    ...(ok ? { bundleHash, bundleSize: Buffer.byteLength(bundleJs), cssSize: Buffer.byteLength(appCss) } : {}),
    schemaChanges: [],
    requiresDestructiveApproval: false,
    issues,
  };

  return {
    result,
    ...(ok && meta ? { artifacts: { meta, bundleJs, bundleHash, appCss, schema } } : {}),
  };
}
