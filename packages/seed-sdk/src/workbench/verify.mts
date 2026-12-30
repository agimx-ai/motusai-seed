import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { readdir, readFile, rmdir, symlink, unlink } from 'node:fs/promises';
import { builtinModules } from 'node:module';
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
} from './contracts.js';
import { extractPackageRootName } from './packages.mjs';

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
  rejectManagedCollectionsInMetaDatasets?: boolean;
  /** Enforce M-3 authoring guardrails on staging builds (no raw <select>/<table>, no unreferenced foreign wb_* tables, require include_total when destructuring total from useItems, valid non-hollow useWorkbenchAction). */
  enforceAuthoringGuardrails?: boolean;
  /** Current workbench's own `wb_<short8>.` prefix (if bound to Cloud/Edge) so own keys warn toward short names rather than triggering foreign-table errors. */
  ownWorkbenchPrefix?: string;
  /** Explicitly referenced/authorized foreign `wb_<other>.<table>` keys allowed in this build. */
  allowedForeignCollections?: string[];
  baseUtilityClasses?: ReadonlySet<string>;
  nodeModulesDir?: string;
  fallbackDtsPath?: string;
  minify?: boolean;
  prebuiltBundle?: {
    bundleJs: string;
    appCss: string;
    bundleHash?: string;
  };
  dependencyError?: string;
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
const FUNCTION_CODE_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.mts', '.cts', '.cjs']);
const ALLOWED_IMPORT_SET = new Set<string>(WORKBENCH_ALLOWED_IMPORTS);
const MANAGED_COLLECTION_KEY_RE = /^(?:org|plg_[a-z0-9_]+|wb_[a-z0-9_]+)\.[a-z][a-z0-9_]{0,63}$/i;
const BUNDLED_PLAYBOOK_PATH_RE = /^playbooks\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.ya?ml$/i;
const BUNDLED_PLAYBOOK_SNAPSHOTS_PATH_RE = /^playbooks\/[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}\.snapshots\.json$/i;
const BUNDLED_SAMPLE_DATA_PATH_RE = /^sample-data\/[a-z][a-z0-9_]{0,63}\.json$/i;
const MAX_PLAYBOOK_YAML_BYTES = 512 * 1024;
const MAX_PLAYBOOK_SNAPSHOTS_BYTES = 768 * 1024;
const MAX_SAMPLE_DATA_FILE_BYTES = 2 * 1024 * 1024;
const MAX_SAMPLE_DATA_ROWS = 200;
const SAFE_PLAYBOOK_SNAPSHOT_DATA_URL_RE = /^data:image\/(?:jpeg|jpg|webp|png);base64,[A-Za-z0-9+/=]+$/;
const FORBIDDEN_PLAYBOOK_URL_SCHEME_RE = /\b(?:javascript|data|file|chrome|about|vbscript)\s*:/i;

function isCloudFunctionSourcePath(relPath: string): boolean {
  return relPath.replace(/\\/g, '/').startsWith('functions/');
}

function isBundledPlaybookPath(relPath: string): boolean {
  return relPath.replace(/\\/g, '/').startsWith('playbooks/');
}

function isBundledSampleDataPath(relPath: string): boolean {
  return relPath.replace(/\\/g, '/').startsWith('sample-data/');
}

function validateBundledSampleDataJson(relPath: string, content: string): WorkbenchVerifyIssue[] {
  const normalized = relPath.replace(/\\/g, '/');
  if (!BUNDLED_SAMPLE_DATA_PATH_RE.test(normalized)) {
    return [
      {
        stage: 'security',
        severity: 'error',
        file: relPath,
        message: 'Bundled sample data must use safe filenames under sample-data/<slug>.json.',
      },
    ];
  }
  if (Buffer.byteLength(content, 'utf8') > MAX_SAMPLE_DATA_FILE_BYTES) {
    return [
      {
        stage: 'security',
        severity: 'error',
        file: relPath,
        message: 'Bundled sample data file exceeds the 2 MiB limit.',
      },
    ];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return [
      {
        stage: 'security',
        severity: 'error',
        file: relPath,
        message: 'Bundled sample data must be valid UTF-8 JSON.',
      },
    ];
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return [
      {
        stage: 'security',
        severity: 'error',
        file: relPath,
        message: 'Bundled sample data must be a JSON object.',
      },
    ];
  }
  const rec = parsed as { version?: unknown; storage?: unknown; rows?: unknown };
  if (rec.version !== 1 || (rec.storage !== 'edge_collection' && rec.storage !== 'sqlite') || !Array.isArray(rec.rows)) {
    return [
      {
        stage: 'security',
        severity: 'error',
        file: relPath,
        message: 'Bundled sample data must declare version: 1, storage ("edge_collection" | "sqlite"), and a rows array.',
      },
    ];
  }
  if (rec.rows.length > MAX_SAMPLE_DATA_ROWS) {
    return [
      {
        stage: 'security',
        severity: 'error',
        file: relPath,
        message: `Bundled sample data exceeds the ${MAX_SAMPLE_DATA_ROWS} row limit per table.`,
      },
    ];
  }
  return [];
}

function validateBundledPlaybookSnapshotsJson(relPath: string, content: string): WorkbenchVerifyIssue[] {
  const issues: WorkbenchVerifyIssue[] = [];
  if (Buffer.byteLength(content, 'utf8') > MAX_PLAYBOOK_SNAPSHOTS_BYTES) {
    issues.push({
      stage: 'security',
      severity: 'error',
      file: relPath,
      message: 'Bundled playbook snapshots sidecar exceeds the 768 KiB limit.',
    });
    return issues;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    issues.push({
      stage: 'security',
      severity: 'error',
      file: relPath,
      message: 'Bundled playbook snapshots sidecar must be valid UTF-8 JSON.',
    });
    return issues;
  }
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    Array.isArray(parsed) ||
    (parsed as { version?: unknown }).version !== 1 ||
    !(parsed as { snapshots?: unknown }).snapshots ||
    typeof (parsed as { snapshots?: unknown }).snapshots !== 'object' ||
    Array.isArray((parsed as { snapshots?: unknown }).snapshots)
  ) {
    issues.push({
      stage: 'security',
      severity: 'error',
      file: relPath,
      message: 'Bundled playbook snapshots sidecar must declare version: 1 and a snapshots object.',
    });
    return issues;
  }
  const snapshots = (parsed as { snapshots: Record<string, unknown> }).snapshots;
  for (const [stepId, entry] of Object.entries(snapshots)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const snap = entry as { data_url?: unknown; redacted_reason?: unknown };
    if (snap.redacted_reason === 'password' && snap.data_url) {
      issues.push({
        stage: 'security',
        severity: 'error',
        file: relPath,
        message: `Snapshot "${stepId}" is marked as password-redacted and must not embed an image.`,
      });
      break;
    }
    if (snap.data_url !== undefined) {
      if (typeof snap.data_url !== 'string' || !SAFE_PLAYBOOK_SNAPSHOT_DATA_URL_RE.test(snap.data_url)) {
        issues.push({
          stage: 'security',
          severity: 'error',
          file: relPath,
          message: `Snapshot "${stepId}" must only use a raster image base64 data URL (jpeg/webp/png).`,
        });
        break;
      }
    }
  }
  return issues;
}

function validateBundledPlaybookYaml(relPath: string, content: string): WorkbenchVerifyIssue[] {
  const normalized = relPath.replace(/\\/g, '/');
  if (BUNDLED_PLAYBOOK_SNAPSHOTS_PATH_RE.test(normalized)) {
    return validateBundledPlaybookSnapshotsJson(relPath, content);
  }
  const issues: WorkbenchVerifyIssue[] = [];
  if (!BUNDLED_PLAYBOOK_PATH_RE.test(normalized)) {
    issues.push({
      stage: 'security',
      severity: 'error',
      file: relPath,
      message: 'Bundled playbooks must use safe filenames under playbooks/<slug>.yaml (or optional .snapshots.json sidecar).',
    });
    return issues;
  }
  if (Buffer.byteLength(content, 'utf8') > MAX_PLAYBOOK_YAML_BYTES) {
    issues.push({
      stage: 'security',
      severity: 'error',
      file: relPath,
      message: 'Bundled playbook YAML exceeds the 512 KiB limit.',
    });
    return issues;
  }
  if (!/^\s*steps\s*:/m.test(content)) {
    issues.push({
      stage: 'security',
      severity: 'error',
      file: relPath,
      message: 'Bundled playbook YAML must declare a valid "steps:" list.',
    });
  }
  const urlLines = content.match(/^\s*(?:start_url|url|site_origin)\s*:\s*.+$/gm) ?? [];
  for (const line of urlLines) {
    if (FORBIDDEN_PLAYBOOK_URL_SCHEME_RE.test(line)) {
      issues.push({
        stage: 'security',
        severity: 'error',
        file: relPath,
        message: 'Bundled playbook URLs must only use http:// or https:// (forbidden URI scheme detected).',
      });
      break;
    }
  }
  if (/^\s*password\s*:\s*(?!\s*(?:""|''|\{\{|$))\S+/im.test(content)) {
    issues.push({
      stage: 'security',
      severity: 'error',
      file: relPath,
      message: 'Bundled playbook YAML must never contain hardcoded plaintext passwords; use handover_login instead.',
    });
  }
  return issues;
}

function isAllowedCloudFunctionImport(
  specifier: string,
  declaredDependencies?: Record<string, string>,
): boolean {
  if (specifier.startsWith('./') || specifier.startsWith('../')) return true;
  if (specifier === '@motus-ai/edge-function-sdk') return true;
  if (!declaredDependencies) return false;
  const root = extractPackageRootName(specifier);
  return Boolean(root && Object.prototype.hasOwnProperty.call(declaredDependencies, root));
}

function realpathOrResolve(targetPath: string): string {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return resolve(targetPath);
  }
}

function forbidFunctionImportsInFrontendPlugin(sourceDir: string): esbuild.Plugin {
  const functionsRoot = join(realpathOrResolve(sourceDir), 'functions');
  const playbooksRoot = join(realpathOrResolve(sourceDir), 'playbooks');
  return {
    name: 'forbid-function-imports-in-frontend',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.kind === 'entry-point') return null;
        if (!args.path.startsWith('.') && !args.path.startsWith('/')) return null;
        const baseDir = realpathOrResolve(args.resolveDir || sourceDir);
        const resolved = resolve(baseDir, args.path);
        const relFn = relative(functionsRoot, resolved);
        if (relFn === '' || (!relFn.startsWith('..') && !relFn.startsWith('/'))) {
          return {
            errors: [
              {
                text: `Frontend modules cannot import Cloud Function files directly ("${args.path}"). Call them via useFunction() or edge.functions.invoke().`,
              },
            ],
          };
        }
        const relPb = relative(playbooksRoot, resolved);
        if (relPb === '' || (!relPb.startsWith('..') && !relPb.startsWith('/'))) {
          return {
            errors: [
              {
                text: `Frontend modules cannot import Delegate Playbook YAML files directly ("${args.path}"). Execute them via the workbench Business Copilot (browser_run_playbook).`,
              },
            ],
          };
        }
        return null;
      });
    },
  };
}

const FORBIDDEN_PATTERNS: Array<{ pattern: RegExp; message: string }> = [
  { pattern: /\bfrom\s+['"]node:[^'"]+['"]/, message: 'Node built-in imports (node:*) are forbidden in workbench apps.' },
  { pattern: /\brequire\s*\(\s*['"][^'"]+['"]\s*\)/, message: 'Dynamic require() is forbidden in workbench apps.' },
  { pattern: /\bprocess\.env\b/, message: 'Direct process.env access is forbidden in workbench apps.' },
  { pattern: /\bwindow\.motusSeed\b/, message: 'Direct access to host IPC (window.motusSeed) is forbidden.' },
  { pattern: /\beval\s*\(|new\s+Function\s*\(/, message: 'eval() and new Function() are forbidden in workbench apps.' },
];

const FOREIGN_WB_COLLECTION_LITERAL_RE = /(['"`])(wb_[a-z0-9]{4,24}\.[a-z][a-z0-9_]{0,63})\1/gi;
const RAW_HTML_SELECT_OR_TABLE_RE = /(?:^|[^\w$])<(select|table)(?=[\s/>])/g;
const USE_ITEMS_DESTRUCTURE_RE = /\b(?:const|let|var)\s*\{([^}]+)\}\s*=\s*useItems\b/g;
const ACTION_DATA_SYNC_INTENT_RE =
  /(?:sync|refresh|playbook|collect|scrape|fetch|import|crawl|pull|同步|抓取|采集|刷新|导入|拉取|运行剧本)/i;
const ACTION_TAB_SWITCH_ONLY_RE = /\bset(?:Active)?(?:Tab|View|Page|Panel|Section|Step|Mode)\s*\(/;
const ACTION_REAL_WORK_RE =
  /(?:\bawait\b|\.(?:run|invoke|refetch|upsertMany|upsert|create|update|remove|mutate|readItems|query)\s*\(|\bfetch\s*\(|\bpreviewAsset\s*\(|\b(?:handle|run|sync|refresh|trigger|execute|fetch|load|collect|import|save)[A-Z]\w*\s*\()/;

/**
 * Replaces JS/TS line and block comments with spaces while preserving newlines
 * and keeping string/template literals intact so line offsets stay exact.
 */
function stripCommentsPreserveLines(source: string): string {
  let out = '';
  let i = 0;
  let quote: string | null = null;
  while (i < source.length) {
    const ch = source[i]!;
    const next = source[i + 1] ?? '';
    if (quote) {
      out += ch;
      if (ch === '\\' && i + 1 < source.length) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === quote) quote = null;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '/') {
      out += '  ';
      i += 2;
      while (i < source.length && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < source.length) {
        if (source[i] === '*' && source[i + 1] === '/') {
          out += '  ';
          i += 2;
          break;
        }
        out += source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function offsetToLine(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source[i] === '\n') line += 1;
  }
  return line;
}

/**
 * Extracts a balanced delimited slice (e.g. `(...)` or `{...}`) starting at `openIndex`.
 */
function extractBalancedBlock(source: string, openIndex: number, openChar: string, closeChar: string): string | null {
  if (source[openIndex] !== openChar) return null;
  let depth = 0;
  let quote: string | null = null;
  for (let i = openIndex; i < source.length; i++) {
    const ch = source[i]!;
    if (quote) {
      if (ch === '\\' && i + 1 < source.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === openChar) depth += 1;
    else if (ch === closeChar) {
      depth -= 1;
      if (depth === 0) return source.slice(openIndex, i + 1);
    }
  }
  return null;
}

function splitTopLevelArgs(argListInner: string): string[] {
  const parts: string[] = [];
  let depthParen = 0;
  let depthBrace = 0;
  let depthBracket = 0;
  let quote: string | null = null;
  let start = 0;
  for (let i = 0; i < argListInner.length; i++) {
    const ch = argListInner[i]!;
    if (quote) {
      if (ch === '\\' && i + 1 < argListInner.length) {
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') depthParen += 1;
    else if (ch === ')') depthParen = Math.max(0, depthParen - 1);
    else if (ch === '{') depthBrace += 1;
    else if (ch === '}') depthBrace = Math.max(0, depthBrace - 1);
    else if (ch === '[') depthBracket += 1;
    else if (ch === ']') depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === ',' && depthParen === 0 && depthBrace === 0 && depthBracket === 0) {
      parts.push(argListInner.slice(start, i).trim());
      start = i + 1;
    }
  }
  const tail = argListInner.slice(start).trim();
  if (tail) parts.push(tail);
  return parts;
}

function collectAuthoringGuardrailIssues(
  relPath: string,
  content: string,
  isFunctionFile: boolean,
  ext: string,
  options: {
    ownWorkbenchPrefix?: string;
    allowedForeignSet: ReadonlySet<string>;
  },
): WorkbenchVerifyIssue[] {
  const issues: WorkbenchVerifyIssue[] = [];
  const stripped = stripCommentsPreserveLines(content);

  // Guardrail 1: Forbid raw HTML <select> and <table> in frontend JSX/TSX
  if (!isFunctionFile && (ext === '.tsx' || ext === '.jsx')) {
    RAW_HTML_SELECT_OR_TABLE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    const seenTag = new Set<string>();
    while ((m = RAW_HTML_SELECT_OR_TABLE_RE.exec(stripped)) !== null) {
      const tag = m[1]!;
      if (seenTag.has(tag)) continue;
      seenTag.add(tag);
      const line = offsetToLine(stripped, m.index);
      issues.push({
        stage: 'security',
        severity: 'error',
        file: relPath,
        line,
        message:
          tag === 'select'
            ? 'Raw HTML <select> is forbidden in workbench apps; use <Select> or <Combobox> from "@workbench/ui" so light/dark themes and keyboard accessibility stay consistent.'
            : 'Raw HTML <table> is forbidden in workbench apps; use <DataTable> (or <Table>) from "@workbench/ui" for consistent styling, pagination, and responsive scrolling.',
      });
    }
  }

  // Guardrail 2: Block hardcoded foreign workbench collections (`wb_<other>.<table>`)
  const ownPrefixLower = options.ownWorkbenchPrefix?.trim().toLowerCase() || '';
  FOREIGN_WB_COLLECTION_LITERAL_RE.lastIndex = 0;
  let wbMatch: RegExpExecArray | null;
  const seenWbKey = new Set<string>();
  while ((wbMatch = FOREIGN_WB_COLLECTION_LITERAL_RE.exec(stripped)) !== null) {
    const rawKey = wbMatch[2]!;
    const keyLower = rawKey.toLowerCase();
    if (seenWbKey.has(keyLower)) continue;
    seenWbKey.add(keyLower);
    const line = offsetToLine(stripped, wbMatch.index);
    if (ownPrefixLower && keyLower.startsWith(ownPrefixLower)) {
      const shortName = rawKey.slice(rawKey.indexOf('.') + 1);
      issues.push({
        stage: 'security',
        severity: 'warning',
        file: relPath,
        line,
        message: `Prefer short collection name "${shortName}" instead of hardcoding current workbench prefix "${rawKey}" so forks and .seedapp exports remain portable.`,
      });
      continue;
    }
    if (options.allowedForeignSet.has(keyLower)) {
      continue;
    }
    const shortName = rawKey.slice(rawKey.indexOf('.') + 1);
    issues.push({
      stage: 'security',
      severity: 'error',
      file: relPath,
      line,
      message: `Hardcoded foreign workbench collection "${rawKey}" is not referenced by this workbench. Create a private collection via workbench_sync_collection and query it by short name ("${shortName}"), or explicitly reference the source workbench before sharing its table.`,
    });
  }

  // Guardrail 3: Check `include_total: true` when destructuring `total` from `useItems(...)`
  if (!isFunctionFile) {
    USE_ITEMS_DESTRUCTURE_RE.lastIndex = 0;
    let itemsMatch: RegExpExecArray | null;
    while ((itemsMatch = USE_ITEMS_DESTRUCTURE_RE.exec(stripped)) !== null) {
      const destructured = itemsMatch[1] ?? '';
      if (!/\btotal\b/.test(destructured)) continue;
      let cursor = itemsMatch.index + itemsMatch[0].length;
      while (cursor < stripped.length && /\s/.test(stripped[cursor]!)) cursor += 1;
      // Skip optional TypeScript generic type parameter `<...>`
      if (stripped[cursor] === '<') {
        let angleDepth = 0;
        for (; cursor < stripped.length; cursor++) {
          const ch = stripped[cursor]!;
          if (ch === '<') angleDepth += 1;
          else if (ch === '>') {
            angleDepth -= 1;
            if (angleDepth === 0) {
              cursor += 1;
              break;
            }
          }
        }
        while (cursor < stripped.length && /\s/.test(stripped[cursor]!)) cursor += 1;
      }
      if (stripped[cursor] !== '(') continue;
      const callBlock = extractBalancedBlock(stripped, cursor, '(', ')');
      if (!callBlock) continue;
      const args = splitTopLevelArgs(callBlock.slice(1, -1));
      const queryArg = args[1]?.trim() ?? '';
      const missingTotalFlag =
        !queryArg ||
        queryArg === 'undefined' ||
        (queryArg.startsWith('{') && !/\binclude_total\s*:\s*true\b/.test(queryArg)) ||
        (!queryArg.startsWith('{') && !/\binclude_total\s*:\s*true\b/.test(stripped));
      if (missingTotalFlag) {
        issues.push({
          stage: 'security',
          severity: 'error',
          file: relPath,
          line: offsetToLine(stripped, itemsMatch.index),
          message:
            'useItems destructures "total" without passing "include_total: true" in its query argument. Edge omits total by default (causing KPI cards to display "—"); add "include_total: true" to the query object.',
        });
      }
    }
  }

  // Guardrail 4: Validate `useWorkbenchAction` parameters schema and block hollow tab-switch sync stubs
  if (!isFunctionFile) {
    const actionRe = /\buseWorkbenchAction\s*(?:<[^>]*>\s*)?\(/g;
    let actionMatch: RegExpExecArray | null;
    while ((actionMatch = actionRe.exec(stripped)) !== null) {
      const parenIdx = actionMatch.index + actionMatch[0].length - 1;
      const callBlock = extractBalancedBlock(stripped, parenIdx, '(', ')');
      if (!callBlock) continue;
      const inner = callBlock.slice(1, -1).trim();
      if (!inner.startsWith('{')) continue;
      const line = offsetToLine(stripped, actionMatch.index);

      const nameMatch = /\bname\s*:\s*(['"`])([^'"`]*)\1/.exec(inner);
      const descMatch = /\bdescription\s*:\s*(['"`])([^'"`]*)\1/.exec(inner);
      const actionName = nameMatch?.[2]?.trim() || 'unnamed_action';
      const actionDesc = descMatch?.[2]?.trim() || '';

      if (nameMatch && !actionName) {
        issues.push({
          stage: 'security',
          severity: 'error',
          file: relPath,
          line,
          message: 'useWorkbenchAction "name" must be a non-empty string identifier.',
        });
      }
      if (descMatch && !actionDesc) {
        issues.push({
          stage: 'security',
          severity: 'error',
          file: relPath,
          line,
          message: `useWorkbenchAction("${actionName}") must provide a non-empty human-readable "description".`,
        });
      }

      // Check `parameters` JSON Schema shape when provided inline
      const paramsPropMatch = /\bparameters\s*:\s*/.exec(inner);
      if (paramsPropMatch) {
        const valStart = paramsPropMatch.index + paramsPropMatch[0].length;
        const firstChar = inner[valStart] ?? '';
        if (firstChar === '[') {
          issues.push({
            stage: 'security',
            severity: 'error',
            file: relPath,
            line,
            message: `useWorkbenchAction("${actionName}") "parameters" must be a JSON Schema object ({ type: 'object', properties: { ... } }), not an array.`,
          });
        } else if (firstChar === '{') {
          const paramsObj = extractBalancedBlock(inner, valStart, '{', '}');
          if (
            paramsObj &&
            !/\btype\s*:\s*['"]object['"]/.test(paramsObj) &&
            !/\bproperties\s*:/.test(paramsObj) &&
            paramsObj.replace(/\s+/g, '') !== '{}'
          ) {
            issues.push({
              stage: 'security',
              severity: 'error',
              file: relPath,
              line,
              message: `useWorkbenchAction("${actionName}") "parameters" must declare a valid JSON Schema object with type: 'object' and properties (e.g. { type: 'object', properties: { month: { type: 'string' } } }).`,
            });
          }
        }
      }

      // Detect hollow sync/automation action whose handler only switches UI tabs
      if (ACTION_DATA_SYNC_INTENT_RE.test(`${actionName} ${actionDesc}`)) {
        const handlerProp = /\bhandler\s*:\s*/.exec(inner);
        const handlerSlice = handlerProp ? inner.slice(handlerProp.index) : '';
        if (
          handlerSlice &&
          ACTION_TAB_SWITCH_ONLY_RE.test(handlerSlice) &&
          !ACTION_REAL_WORK_RE.test(handlerSlice)
        ) {
          issues.push({
            stage: 'security',
            severity: 'error',
            file: relPath,
            line,
            message: `useWorkbenchAction("${actionName}") advertises data sync/collection but its handler only switches UI tabs without running a real playbook, function, or mutation. Call useBrowserPlaybook().run(), useFunction().run(), or a real async handler instead.`,
          });
        }
      }
    }
  }

  return issues;
}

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

function isAllowedImport(
  specifier: string,
  declaredDependencies?: Record<string, string>,
): boolean {
  if (specifier.startsWith('./') || specifier.startsWith('../')) return true;
  if (ALLOWED_IMPORT_SET.has(specifier)) return true;
  if (!declaredDependencies) return false;
  const root = extractPackageRootName(specifier);
  return Boolean(root && Object.prototype.hasOwnProperty.call(declaredDependencies, root));
}

const NODE_BUILTIN_SET = new Set(
  builtinModules.flatMap((name) => {
    const clean = name.startsWith('node:') ? name.slice('node:'.length) : name;
    return [clean, `node:${clean}`];
  }),
);

const STRICT_NODE_ONLY_MODULES = new Set([
  'fs',
  'fs/promises',
  'child_process',
  'worker_threads',
  'cluster',
  'net',
  'tls',
  'dgram',
  'dns',
  'http2',
  'vm',
  'v8',
  'inspector',
  'readline',
  'module',
]);

const CJS_DEFAULT_HOST_SPECIFIERS = new Set([
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  'zod',
  'i18next',
]);

/**
 * Resolve host-provided importmap packages uniformly for both ESM `import` and
 * third-party CommonJS `require()` calls so esbuild never emits `__require("react")`
 * calls that crash in a browser sandbox.
 */
function workbenchHostExternalsPlugin(): esbuild.Plugin {
  return {
    name: 'workbench-host-externals',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.namespace === 'workbench-importmap-shim') {
          return { path: args.path, external: true };
        }
        if (ALLOWED_IMPORT_SET.has(args.path)) {
          if (args.kind === 'require-call') {
            return { path: args.path, namespace: 'workbench-importmap-shim' };
          }
          return { path: args.path, external: true };
        }
        return null;
      });
      build.onLoad({ filter: /.*/, namespace: 'workbench-importmap-shim' }, (args) => ({
        contents: CJS_DEFAULT_HOST_SPECIFIERS.has(args.path)
          ? `export * from ${JSON.stringify(args.path)};\nexport { default } from ${JSON.stringify(args.path)};\n`
          : `import * as __ns from ${JSON.stringify(args.path)};\nexport * from ${JSON.stringify(args.path)};\nexport default __ns;\n`,
        loader: 'js',
      }));
    },
  };
}

function forbidNodeBuiltinsPlugin(nodeModulesDir?: string): esbuild.Plugin {
  return {
    name: 'forbid-node-builtins',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        if (args.path.startsWith('node:')) {
          return {
            errors: [
              {
                text: `Node.js built-in module "${args.path}" is not supported in Workbench browser micro-apps.`,
              },
            ],
          };
        }
        if (NODE_BUILTIN_SET.has(args.path)) {
          if (STRICT_NODE_ONLY_MODULES.has(args.path)) {
            return {
              errors: [
                {
                  text: `Node.js built-in module "${args.path}" is not supported in Workbench browser micro-apps.`,
                },
              ],
            };
          }
          const polyfillPkg = args.path.split('/')[0]!;
          const hasPolyfill =
            Boolean(nodeModulesDir && fs.existsSync(join(nodeModulesDir, polyfillPkg, 'package.json')));
          if (!hasPolyfill) {
            return {
              errors: [
                {
                  text: `Node.js built-in module "${args.path}" is not supported in Workbench browser micro-apps.`,
                },
              ],
            };
          }
        }
        return undefined;
      });
    },
  };
}

let cachedDefaultBaseUtilitiesPromise: Promise<ReadonlySet<string>> | null = null;

async function resolveDefaultBaseUtilities(workbenchRoot: string): Promise<ReadonlySet<string>> {
  if (!cachedDefaultBaseUtilitiesPromise) {
    cachedDefaultBaseUtilitiesPromise = (async () => {
      const resourcesPath = (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
      const candidatePaths = [
        fileURLToPath(new URL('../workbench-sandbox/base-utilities.json', import.meta.url)),
        join(workbenchRoot, '..', 'dist', 'workbench-sandbox', 'base-utilities.json'),
        fileURLToPath(new URL('../../../../dist/workbench-sandbox/base-utilities.json', import.meta.url)),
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
    const pkgBase = fileURLToPath(new URL('../..', import.meta.url));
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
  nodeModulesDir?: string,
  fallbackDtsPath?: string,
  extraEntryFiles: string[] = [],
): Promise<void> {
  const bin = tscBinaryPath || join(process.cwd(), 'node_modules', '.bin', process.platform === 'win32' ? 'tsc.cmd' : 'tsc');
  const runtimeDir = join(workbenchRoot, '_runtime');
  const args = [
    '--noEmit',
    '--pretty',
    'false',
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
    ...(fallbackDtsPath && fs.existsSync(fallbackDtsPath) ? [fallbackDtsPath] : []),
    join(sourceDir, 'App.tsx'),
    ...extraEntryFiles.map((relPath) => join(sourceDir, relPath)),
  ];
  const nodeModulesLinkPath = join(sourceDir, 'node_modules');
  let createdLink = false;
  if (nodeModulesDir && fs.existsSync(nodeModulesDir) && !fs.existsSync(nodeModulesLinkPath)) {
    try {
      await symlink(nodeModulesDir, nodeModulesLinkPath, process.platform === 'win32' ? 'junction' : 'dir');
      createdLink = true;
    } catch {
      createdLink = false;
    }
  }
  try {
    await execFileAsync(bin, args, { cwd: workbenchRoot, timeout: 15_000 });
  } catch (error) {
    const err = error as { stdout?: string; stderr?: string; code?: string | number; message?: string };
    if (err.code === 'ENOENT') return;
    const output = `${err.stdout ?? ''}\n${err.stderr ?? ''}`
      .replace(/\x1b\[[0-9;]*m/g, '')
      .trim();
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
  } finally {
    if (createdLink) {
      await unlink(nodeModulesLinkPath).catch(async () => {
        await rmdir(nodeModulesLinkPath).catch(() => undefined);
      });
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
    if (options.rejectManagedCollectionsInMetaDatasets && Array.isArray(meta.datasets)) {
      const invalidKeys = meta.datasets.filter((key) => MANAGED_COLLECTION_KEY_RE.test(key.trim()));
      if (invalidKeys.length > 0) {
        issues.push({
          stage: 'meta',
          severity: 'error',
          file: 'meta.json',
          message: `meta.json "datasets" must only declare external enterprise datasets; remove Edge Managed Collection key(s) (${invalidKeys.join(', ')}) and read/write them via useItems/useItemMutation from @workbench/sdk instead.`,
        });
      }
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
  const functionTsFiles: string[] = [];
  const noStoreDatasets = new Set(
    (options.catalog?.datasets ?? [])
      .filter((dataset) => dataset.cache_policy.kind === 'no_store')
      .map((dataset) => dataset.dataset_id),
  );
  const allowedForeignSet = new Set(
    (options.allowedForeignCollections ?? [])
      .map((item) => item.trim().toLowerCase())
      .filter(Boolean),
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
    if (isBundledPlaybookPath(relPath)) {
      const content = await readFile(join(options.sourceDir, relPath), 'utf8');
      issues.push(...validateBundledPlaybookYaml(relPath, content));
      continue;
    }
    if (isBundledSampleDataPath(relPath)) {
      const content = await readFile(join(options.sourceDir, relPath), 'utf8');
      issues.push(...validateBundledSampleDataJson(relPath, content));
      continue;
    }
    const isFunctionFile = isCloudFunctionSourcePath(relPath);
    const ext = extname(relPath).toLowerCase();
    const isCodeFile = isFunctionFile ? FUNCTION_CODE_EXTENSIONS.has(ext) : SOURCE_EXTENSIONS.has(ext);
    if (!isCodeFile) continue;
    const content = await readFile(join(options.sourceDir, relPath), 'utf8');
    if (isFunctionFile) {
      if (/\.(?:[cm]?ts)$/i.test(relPath) && !relPath.endsWith('.d.ts')) {
        functionTsFiles.push(relPath);
      }
    } else {
      sourceFiles.push({ path: relPath, content });
    }

    for (const rule of FORBIDDEN_PATTERNS) {
      if (rule.pattern.test(content)) {
        issues.push({ stage: 'security', severity: 'error', file: relPath, message: rule.message });
      }
    }
    if (!isFunctionFile && /\bwindow\.(?:prompt|alert|confirm)\s*\(/.test(content)) {
      issues.push({
        stage: 'security',
        severity: options.rejectBlockingDialogs ? 'error' : 'warning',
        file: relPath,
        message: 'Browser blocking dialogs (window.prompt/alert/confirm) are not supported in Workbench sandbox; use @workbench/ui Dialog, AlertDialog, or toast.',
      });
    }
    if (options.enforceAuthoringGuardrails) {
      issues.push(
        ...collectAuthoringGuardrailIssues(relPath, content, isFunctionFile, ext, {
          ownWorkbenchPrefix: options.ownWorkbenchPrefix,
          allowedForeignSet,
        }),
      );
    }
    for (const imp of extractImports(content)) {
      const allowed = isFunctionFile
        ? isAllowedCloudFunctionImport(imp.specifier, meta?.dependencies)
        : isAllowedImport(imp.specifier, meta?.dependencies);
      if (!allowed) {
        const rootName = extractPackageRootName(imp.specifier);
        const message = isFunctionFile
          ? `Import "${imp.specifier}" is not allowed in Workbench Cloud Functions (use "@motus-ai/edge-function-sdk", relative modules, or declared pure-JS packages).`
          : rootName
            ? `Package "${rootName}" is not installed. Call workbench_install_packages to install it (or declare it in meta.json "dependencies") first.`
            : `Import "${imp.specifier}" is not allowed in Workbench micro-apps.`;
        issues.push({
          stage: 'security',
          severity: 'error',
          file: relPath,
          line: imp.line,
          message,
        });
      }
    }

    // Enforce cache_policy = no_store statically in sync.ts and persistence calls
    if (!isFunctionFile && relPath === 'sync.ts') {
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
    if (!isFunctionFile && meta && noStoreDatasets.size > 0) {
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
    await runTsTypecheck(
      options.workbenchRoot,
      options.sourceDir,
      options.tscBinaryPath,
      issues,
      options.nodeModulesDir,
      options.fallbackDtsPath,
      functionTsFiles,
    );
  }

  // 5. Fast esbuild compilation (<30ms), or reuse prebuilt web_bundle / report dependency resolution error
  let bundleJs = '';
  let bundleHash = '';
  let bundledCss = '';
  let prebuiltAppCss: string | null = null;
  const prebuiltBundleJs =
    options.prebuiltBundle && typeof options.prebuiltBundle.bundleJs === 'string' && options.prebuiltBundle.bundleJs.trim()
      ? options.prebuiltBundle.bundleJs
      : '';

  if (allFiles.includes('App.tsx') && !issues.some((issue) => issue.severity === 'error')) {
    if (prebuiltBundleJs && !options.runTypecheck) {
      bundleJs = prebuiltBundleJs;
      prebuiltAppCss = typeof options.prebuiltBundle?.appCss === 'string' ? options.prebuiltBundle.appCss : '';
      const rawHash = options.prebuiltBundle?.bundleHash?.trim();
      bundleHash =
        rawHash ||
        createHash('sha256')
          .update(`${bundleJs}\n${prebuiltAppCss}`)
          .digest('hex')
          .slice(0, 16);
    } else if (options.dependencyError) {
      issues.push({
        stage: 'bundle',
        severity: 'error',
        file: 'meta.json',
        message: options.dependencyError,
      });
    } else {
      try {
        const hasNodeModules = Boolean(options.nodeModulesDir && fs.existsSync(options.nodeModulesDir));
        const built = await esbuild.build({
          entryPoints: [join(options.sourceDir, 'App.tsx')],
          bundle: true,
          format: 'esm',
          platform: 'browser',
          jsx: 'automatic',
          target: 'es2022',
          charset: 'utf8',
          outdir: 'out',
          write: false,
          minify: Boolean(options.minify),
          ...(hasNodeModules ? { nodePaths: [options.nodeModulesDir!] } : {}),
          define: {
            'process.env.NODE_ENV': '"production"',
            global: 'globalThis',
          },
          loader: {
            '.svg': 'dataurl',
            '.png': 'dataurl',
            '.jpg': 'dataurl',
            '.jpeg': 'dataurl',
            '.gif': 'dataurl',
            '.webp': 'dataurl',
            '.woff': 'dataurl',
            '.woff2': 'dataurl',
            '.ttf': 'dataurl',
          },
          plugins: [
            workbenchHostExternalsPlugin(),
            forbidFunctionImportsInFrontendPlugin(options.sourceDir),
            forbidNodeBuiltinsPlugin(options.nodeModulesDir),
          ],
          sourcemap: options.minify ? false : hasNodeModules ? false : 'inline',
        });
        const jsOut = built.outputFiles.find((file) => /\.(?:m?js)$/.test(file.path));
        const cssOut = built.outputFiles.find((file) => file.path.endsWith('.css'));
        bundleJs = jsOut?.text ?? '';
        bundledCss = cssOut?.text ?? '';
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
  }

  // 6. Tailwind CSS v4 incremental build (utilities-only delta on top of sandbox base.css + package CSS)
  let appCss = '';
  if (!issues.some((issue) => issue.severity === 'error')) {
    if (prebuiltAppCss !== null) {
      appCss = prebuiltAppCss;
    } else {
      const baseUtilityClasses =
        options.baseUtilityClasses ?? (await resolveDefaultBaseUtilities(options.workbenchRoot));
      const tailwindCss = await compileWorkbenchCss(sourceFiles, baseUtilityClasses);
      appCss = [bundledCss, tailwindCss].filter(Boolean).join('\n');
    }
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
