import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, posix, resolve, sep } from 'node:path';
import { gunzipSync } from 'node:zlib';
import {
  WORKBENCH_HOST_SHARED_PACKAGES,
  WORKBENCH_PACKAGE_NAME_REGEX,
} from './contracts.js';

export const DEFAULT_WORKBENCH_NPM_REGISTRIES = [
  'https://registry.npmmirror.com',
  'https://registry.npmjs.org',
] as const;

const HOST_SHARED_PACKAGE_SET = new Set<string>(WORKBENCH_HOST_SHARED_PACKAGES);
const METADATA_TIMEOUT_MS = 15_000;
const TARBALL_TIMEOUT_MS = 45_000;
const PACKAGE_FETCH_CONCURRENCY = 8;
const STORE_SENTINEL = '.extracted-ok';

const RETRYABLE_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES', 'ENOTEMPTY']);
const RENAME_BACKOFF_MS = [80, 160, 320, 640, 1000] as const;

async function replaceDirectorySafely(srcDir: string, destDir: string): Promise<void> {
  await rm(destDir, { recursive: true, force: true });
  for (let attempt = 0; attempt <= RENAME_BACKOFF_MS.length; attempt++) {
    try {
      await rename(srcDir, destDir);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (!code || !RETRYABLE_FS_CODES.has(code)) {
        throw err;
      }
      if (attempt < RENAME_BACKOFF_MS.length) {
        await new Promise((r) => setTimeout(r, RENAME_BACKOFF_MS[attempt]));
        continue;
      }
    }
  }
  await rm(destDir, { recursive: true, force: true }).catch(() => undefined);
  await cp(srcDir, destDir, { recursive: true, force: true });
  await rm(srcDir, { recursive: true, force: true }).catch(() => undefined);
}

async function runWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  if (items.length === 0) return [];
  const results = new Array<R>(items.length);
  let cursor = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const idx = cursor++;
        if (idx >= items.length) return;
        results[idx] = await worker(items[idx]!);
      }
    }),
  );
  return results;
}

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

type PackumentVersion = {
  version: string;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  os?: string[];
  cpu?: string[];
  dist?: {
    tarball?: string;
    shasum?: string;
    integrity?: string;
  };
};

type Packument = {
  name: string;
  'dist-tags'?: Record<string, string>;
  versions?: Record<string, PackumentVersion>;
};

export type WorkbenchInstalledPackagesLock = {
  dependenciesHash: string;
  dependencies: Record<string, string>;
  resolved: Record<string, string>;
};

export type InstallWorkbenchPackagesResult = {
  appId: string;
  installed: Record<string, string>;
  dependencies: Record<string, string>;
  resolved: Record<string, string>;
  skippedHostPackages: string[];
  registriesTried: string[];
  registryUsed?: string;
  nodeModulesDir: string;
  fallbackDtsPath: string;
};

type ParsedSemver = {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<string | number>;
  raw: string;
};

type Comparator = {
  op: '=' | '<' | '<=' | '>' | '>=';
  version: ParsedSemver;
};

export function getAppPackagesDir(workbenchRoot: string, appId: string) {
  const pkgRoot = join(workbenchRoot, '.pkg-cache');
  const cacheDir = join(pkgRoot, 'apps', appId);
  return {
    pkgRoot,
    storeRoot: join(pkgRoot, 'store'),
    cacheDir,
    nodeModulesDir: join(cacheDir, 'node_modules'),
    lockfilePath: join(cacheDir, 'installed.json'),
    fallbackDtsPath: join(cacheDir, 'fallback-deps.d.ts'),
  };
}

export function resolveWorkbenchNpmRegistries(explicit?: readonly string[]): string[] {
  const rawList =
    explicit && explicit.length > 0
      ? [...explicit]
      : process.env.MOTUSAI_WORKBENCH_NPM_REGISTRY
        ? process.env.MOTUSAI_WORKBENCH_NPM_REGISTRY.split(',').map((item) => item.trim())
        : [...DEFAULT_WORKBENCH_NPM_REGISTRIES];
  const cleaned = rawList
    .map((item) => item.trim().replace(/\/+$/, ''))
    .filter(Boolean);
  return cleaned.length > 0 ? Array.from(new Set(cleaned)) : [...DEFAULT_WORKBENCH_NPM_REGISTRIES];
}

export function extractPackageRootName(specifier: string): string | null {
  const trimmed = specifier.trim();
  if (
    !trimmed ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('node:')
  ) {
    return null;
  }
  const parts = trimmed.split('/');
  const root = trimmed.startsWith('@')
    ? parts.length >= 2
      ? `${parts[0]}/${parts[1]}`
      : ''
    : parts[0] ?? '';
  if (!WORKBENCH_PACKAGE_NAME_REGEX.test(root)) {
    return null;
  }
  return root;
}

export function parsePackageSpec(rawSpec: string): { name: string; range: string } {
  const trimmed = rawSpec.trim();
  if (!trimmed) {
    throw new Error('Package specification must not be empty.');
  }
  if (/^(?:https?:|file:|git\+|git:|npm:|github:)/i.test(trimmed)) {
    throw new Error(`Unsupported package source in "${rawSpec}". Only public npm registry names/versions are supported.`);
  }
  let name = '';
  let range = 'latest';
  if (trimmed.startsWith('@')) {
    const slashIdx = trimmed.indexOf('/');
    if (slashIdx <= 1) {
      throw new Error(`Invalid scoped npm package name: "${rawSpec}".`);
    }
    const atVersionIdx = trimmed.indexOf('@', slashIdx + 1);
    if (atVersionIdx > 0) {
      name = trimmed.slice(0, atVersionIdx);
      range = trimmed.slice(atVersionIdx + 1).trim() || 'latest';
    } else {
      name = trimmed;
    }
  } else {
    const atVersionIdx = trimmed.indexOf('@');
    if (atVersionIdx > 0) {
      name = trimmed.slice(0, atVersionIdx);
      range = trimmed.slice(atVersionIdx + 1).trim() || 'latest';
    } else {
      name = trimmed;
    }
  }
  if (!WORKBENCH_PACKAGE_NAME_REGEX.test(name)) {
    throw new Error(`Invalid npm package name: "${rawSpec}".`);
  }
  return { name, range };
}

function parseSemver(input: string): ParsedSemver | null {
  const cleaned = input.trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(cleaned);
  if (!match) return null;
  const prerelease = match[4]
    ? match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part))
    : [];
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease,
    raw: `${match[1]}.${match[2]}.${match[3]}${match[4] ? `-${match[4]}` : ''}`,
  };
}

function compareSemver(a: ParsedSemver, b: ParsedSemver): number {
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.prerelease.length === 0 && b.prerelease.length === 0) return 0;
  if (a.prerelease.length === 0) return 1;
  if (b.prerelease.length === 0) return -1;
  const len = Math.max(a.prerelease.length, b.prerelease.length);
  for (let i = 0; i < len; i++) {
    const ai = a.prerelease[i];
    const bi = b.prerelease[i];
    if (ai === undefined) return -1;
    if (bi === undefined) return 1;
    if (ai === bi) continue;
    const aNum = typeof ai === 'number';
    const bNum = typeof bi === 'number';
    if (aNum && bNum) return (ai as number) - (bi as number);
    if (aNum) return -1;
    if (bNum) return 1;
    return String(ai) < String(bi) ? -1 : 1;
  }
  return 0;
}

function makeSemver(major: number, minor: number, patch: number, prerelease: Array<string | number> = []): ParsedSemver {
  return {
    major,
    minor,
    patch,
    prerelease,
    raw: `${major}.${minor}.${patch}`,
  };
}

function parsePartialTuple(raw: string): {
  major: number | null;
  minor: number | null;
  patch: number | null;
  prerelease: Array<string | number>;
} | null {
  const cleaned = raw.trim().replace(/^v/i, '').split('+')[0] ?? '';
  const dashIdx = cleaned.indexOf('-');
  const core = dashIdx >= 0 ? cleaned.slice(0, dashIdx) : cleaned;
  const preRaw = dashIdx >= 0 ? cleaned.slice(dashIdx + 1) : '';
  const parts = core.split('.');
  if (parts.length > 3 || parts.length === 0) return null;
  const parsePart = (part: string | undefined): number | null | 'invalid' => {
    if (part === undefined || part === '' || part === 'x' || part === 'X' || part === '*') return null;
    if (/^\d+$/.test(part)) return Number(part);
    return 'invalid';
  };
  const m = parsePart(parts[0]);
  const n = parts.length >= 2 ? parsePart(parts[1]) : null;
  const p = parts.length >= 3 ? parsePart(parts[2]) : null;
  if (m === 'invalid' || n === 'invalid' || p === 'invalid') return null;
  const prerelease = preRaw
    ? preRaw.split('.').map((seg) => (/^\d+$/.test(seg) ? Number(seg) : seg))
    : [];
  return { major: m, minor: n, patch: p, prerelease };
}

function expandTokenToComparators(token: string): Comparator[] | null {
  const trimmed = token.trim();
  if (!trimmed || trimmed === '*' || trimmed === 'x' || trimmed === 'X') {
    return [{ op: '>=', version: makeSemver(0, 0, 0) }];
  }
  if (trimmed.startsWith('^')) {
    const t = parsePartialTuple(trimmed.slice(1));
    if (!t) return null;
    if (t.major === null) return [{ op: '>=', version: makeSemver(0, 0, 0) }];
    const lower = makeSemver(t.major, t.minor ?? 0, t.patch ?? 0, t.prerelease);
    let upper: ParsedSemver;
    if (t.minor === null) {
      upper = makeSemver(t.major + 1, 0, 0);
    } else if (t.patch === null) {
      if (t.major === 0) upper = makeSemver(0, t.minor + 1, 0);
      else upper = makeSemver(t.major + 1, 0, 0);
    } else if (t.major > 0) {
      upper = makeSemver(t.major + 1, 0, 0);
    } else if (t.minor > 0) {
      upper = makeSemver(0, t.minor + 1, 0);
    } else {
      upper = makeSemver(0, 0, t.patch + 1);
    }
    return [
      { op: '>=', version: lower },
      { op: '<', version: upper },
    ];
  }
  if (trimmed.startsWith('~')) {
    const t = parsePartialTuple(trimmed.slice(1));
    if (!t) return null;
    if (t.major === null) return [{ op: '>=', version: makeSemver(0, 0, 0) }];
    const lower = makeSemver(t.major, t.minor ?? 0, t.patch ?? 0, t.prerelease);
    const upper =
      t.minor === null
        ? makeSemver(t.major + 1, 0, 0)
        : makeSemver(t.major, t.minor + 1, 0);
    return [
      { op: '>=', version: lower },
      { op: '<', version: upper },
    ];
  }

  const cmpMatch = /^(<=|>=|<|>|=)?\s*(.+)$/.exec(trimmed);
  if (!cmpMatch) return null;
  const op = (cmpMatch[1] as Comparator['op'] | undefined) ?? '=';
  const t = parsePartialTuple(cmpMatch[2]!);
  if (!t) return null;

  if (op === '=') {
    if (t.major === null) return [{ op: '>=', version: makeSemver(0, 0, 0) }];
    if (t.minor === null) {
      return [
        { op: '>=', version: makeSemver(t.major, 0, 0) },
        { op: '<', version: makeSemver(t.major + 1, 0, 0) },
      ];
    }
    if (t.patch === null) {
      return [
        { op: '>=', version: makeSemver(t.major, t.minor, 0) },
        { op: '<', version: makeSemver(t.major, t.minor + 1, 0) },
      ];
    }
    return [{ op: '=', version: makeSemver(t.major, t.minor, t.patch, t.prerelease) }];
  }

  if (t.major === null) {
    return [{ op: '>=', version: makeSemver(0, 0, 0) }];
  }
  if (op === '<' || op === '>=') {
    return [{ op, version: makeSemver(t.major, t.minor ?? 0, t.patch ?? 0, t.prerelease) }];
  }
  if (op === '<=') {
    if (t.minor === null) return [{ op: '<', version: makeSemver(t.major + 1, 0, 0) }];
    if (t.patch === null) return [{ op: '<', version: makeSemver(t.major, t.minor + 1, 0) }];
    return [{ op: '<=', version: makeSemver(t.major, t.minor, t.patch, t.prerelease) }];
  }
  // op === '>'
  if (t.minor === null) return [{ op: '>=', version: makeSemver(t.major + 1, 0, 0) }];
  if (t.patch === null) return [{ op: '>=', version: makeSemver(t.major, t.minor + 1, 0) }];
  return [{ op: '>', version: makeSemver(t.major, t.minor, t.patch, t.prerelease) }];
}

function parseComparatorSet(clause: string): Comparator[] | null {
  const trimmed = clause.trim();
  if (!trimmed) return [{ op: '>=', version: makeSemver(0, 0, 0) }];

  const hyphenParts = trimmed.split(/\s+-\s+/);
  if (hyphenParts.length === 2) {
    const low = expandTokenToComparators(`>=${hyphenParts[0]!.trim()}`);
    const high = expandTokenToComparators(`<=${hyphenParts[1]!.trim()}`);
    if (!low || !high) return null;
    return [...low, ...high];
  }

  const normalized = trimmed.replace(/([<>]=?|=|\^|~)\s+/g, '$1');
  const tokens = normalized.split(/\s+/).filter(Boolean);
  const comparators: Comparator[] = [];
  for (const token of tokens) {
    const expanded = expandTokenToComparators(token);
    if (!expanded) return null;
    comparators.push(...expanded);
  }
  return comparators;
}

function matchesComparator(ver: ParsedSemver, cmp: Comparator): boolean {
  const diff = compareSemver(ver, cmp.version);
  switch (cmp.op) {
    case '=':
      return diff === 0;
    case '<':
      return diff < 0;
    case '<=':
      return diff <= 0;
    case '>':
      return diff > 0;
    case '>=':
      return diff >= 0;
  }
}

export function satisfiesSemver(versionStr: string, rangeStr: string): boolean {
  const ver = parseSemver(versionStr);
  if (!ver) return false;
  const trimmedRange = rangeStr.trim();
  if (!trimmedRange || trimmedRange === '*' || trimmedRange === 'x' || trimmedRange === 'X') {
    return ver.prerelease.length === 0;
  }

  const clauses = trimmedRange.split(/\s*\|\|\s*/);
  for (const clause of clauses) {
    const comparators = parseComparatorSet(clause);
    if (!comparators) continue;
    let ok = true;
    for (const cmp of comparators) {
      if (!matchesComparator(ver, cmp)) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;
    if (ver.prerelease.length > 0) {
      const hasMatchingTuplePre = comparators.some(
        (cmp) =>
          cmp.version.prerelease.length > 0 &&
          cmp.version.major === ver.major &&
          cmp.version.minor === ver.minor &&
          cmp.version.patch === ver.patch,
      );
      if (!hasMatchingTuplePre) continue;
    }
    return true;
  }
  return false;
}

function isPlatformCompatible(osList?: string[], cpuList?: string[]): boolean {
  const checkList = (allowed: string[] | undefined, current: string): boolean => {
    if (!allowed || allowed.length === 0) return true;
    const positives = allowed.filter((item) => !item.startsWith('!'));
    const negatives = allowed.filter((item) => item.startsWith('!')).map((item) => item.slice(1));
    if (negatives.includes(current)) return false;
    if (positives.length > 0 && !positives.includes(current)) return false;
    return true;
  };
  return checkList(osList, process.platform) && checkList(cpuList, process.arch);
}

function resolveVersionFromPackument(
  packument: Packument,
  range: string,
): PackumentVersion | null {
  const versions = packument.versions ?? {};
  const distTags = packument['dist-tags'] ?? {};
  const trimmed = range.trim() || 'latest';

  if (distTags[trimmed] && versions[distTags[trimmed]!]) {
    const candidate = versions[distTags[trimmed]!]!;
    if (isPlatformCompatible(candidate.os, candidate.cpu)) {
      return candidate;
    }
  }

  if (trimmed === '*' || trimmed === 'latest') {
    const latestTag = distTags.latest;
    if (latestTag && versions[latestTag] && isPlatformCompatible(versions[latestTag]!.os, versions[latestTag]!.cpu)) {
      return versions[latestTag]!;
    }
  }

  if (versions[trimmed] && isPlatformCompatible(versions[trimmed]!.os, versions[trimmed]!.cpu)) {
    return versions[trimmed]!;
  }

  const parsedCandidates: Array<{ parsed: ParsedSemver; meta: PackumentVersion }> = [];
  for (const [verKey, meta] of Object.entries(versions)) {
    if (!isPlatformCompatible(meta.os, meta.cpu)) continue;
    if (!satisfiesSemver(verKey, trimmed)) continue;
    const parsed = parseSemver(verKey);
    if (parsed) parsedCandidates.push({ parsed, meta });
  }
  if (parsedCandidates.length === 0) return null;
  parsedCandidates.sort((a, b) => compareSemver(b.parsed, a.parsed));
  return parsedCandidates[0]!.meta;
}

function parseTarOctal(buf: Uint8Array): number {
  const str = Buffer.from(buf).toString('utf8').replace(/\0.*$/, '').trim();
  if (!str) return 0;
  return Number.parseInt(str, 8) || 0;
}

function parseTarString(buf: Uint8Array): string {
  const zero = buf.indexOf(0);
  const slice = zero >= 0 ? buf.subarray(0, zero) : buf;
  return Buffer.from(slice).toString('utf8');
}

function parsePaxHeaders(raw: Buffer): Record<string, string> {
  const result: Record<string, string> = {};
  let offset = 0;
  while (offset < raw.length) {
    const space = raw.indexOf(0x20, offset);
    if (space < 0) break;
    const lenStr = raw.subarray(offset, space).toString('utf8');
    const recordLen = Number.parseInt(lenStr, 10);
    if (!Number.isFinite(recordLen) || recordLen <= 0 || offset + recordLen > raw.length) break;
    const record = raw.subarray(space + 1, offset + recordLen).toString('utf8').replace(/\n$/, '');
    const eqIdx = record.indexOf('=');
    if (eqIdx > 0) {
      result[record.slice(0, eqIdx)] = record.slice(eqIdx + 1);
    }
    offset += recordLen;
  }
  return result;
}

function verifyTarballIntegrity(
  tarGzBytes: Buffer,
  dist: PackumentVersion['dist'],
  packageLabel: string,
): void {
  if (dist?.integrity) {
    const parts = dist.integrity.trim().split(/\s+/);
    let verified = false;
    for (const part of parts) {
      const match = /^(sha512|sha384|sha256)-([A-Za-z0-9+/=]+)$/.exec(part);
      if (!match) continue;
      const digest = createHash(match[1]!).update(tarGzBytes).digest('base64');
      if (digest !== match[2]) {
        throw new Error(`Tarball integrity mismatch (${match[1]}) for ${packageLabel}.`);
      }
      verified = true;
      break;
    }
    if (verified) return;
  }
  if (dist?.shasum) {
    const sha1 = createHash('sha1').update(tarGzBytes).digest('hex');
    if (sha1 !== dist.shasum.toLowerCase()) {
      throw new Error(`Tarball shasum mismatch for ${packageLabel}.`);
    }
  }
}

export async function extractVerifiedNpmTarball(
  tarGzBytes: Buffer,
  destDir: string,
  packageLabel: string,
): Promise<void> {
  const tar = gunzipSync(tarGzBytes);
  const resolvedRoot = resolve(destDir);
  await mkdir(resolvedRoot, { recursive: true });

  let offset = 0;
  let nextPax: Record<string, string> | null = null;
  let globalPax: Record<string, string> | null = null;
  let nextLongName: string | null = null;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    offset += 512;

    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const namePart = parseTarString(header.subarray(0, 100));
    const size = parseTarOctal(header.subarray(124, 136));
    const typeFlagByte = header[156] ?? 0;
    const typeFlag = typeFlagByte === 0 ? '0' : String.fromCharCode(typeFlagByte);
    const prefixPart = parseTarString(header.subarray(345, 500));

    const dataStart = offset;
    const dataEnd = offset + size;
    if (dataEnd > tar.length) {
      throw new Error(`Corrupted tar archive for ${packageLabel}: truncated entry.`);
    }
    const content = tar.subarray(dataStart, dataEnd);
    const paddedSize = Math.ceil(size / 512) * 512;
    offset += paddedSize;

    if (typeFlag === 'x') {
      nextPax = parsePaxHeaders(content);
      continue;
    }
    if (typeFlag === 'g') {
      globalPax = parsePaxHeaders(content);
      continue;
    }
    if (typeFlag === 'L') {
      nextLongName = content.toString('utf8').replace(/\0.*$/, '');
      continue;
    }
    if (typeFlag === 'K') {
      continue;
    }

    const rawPath =
      nextLongName ??
      nextPax?.path ??
      globalPax?.path ??
      (prefixPart ? `${prefixPart}/${namePart}` : namePart);
    nextPax = null;
    nextLongName = null;

    if (typeFlag === '1' || typeFlag === '2') {
      throw new Error(`Security violation in ${packageLabel}: symbolic/hard links are not permitted in npm tarballs.`);
    }
    if (typeFlag === '3' || typeFlag === '4' || typeFlag === '6') {
      throw new Error(`Security violation in ${packageLabel}: special device tar entry is not permitted.`);
    }

    const normalizedRaw = rawPath.replace(/\\/g, '/').replace(/^\.\//, '');
    if (!normalizedRaw || normalizedRaw.startsWith('/') || normalizedRaw.split('/').includes('..')) {
      throw new Error(`Security violation in ${packageLabel}: unsafe archive path "${rawPath}".`);
    }

    const slashIdx = normalizedRaw.indexOf('/');
    const stripped = slashIdx >= 0 ? normalizedRaw.slice(slashIdx + 1) : normalizedRaw;
    const cleanRel = posix.normalize(stripped);
    if (!cleanRel || cleanRel === '.' || cleanRel.startsWith('/') || cleanRel.startsWith('..')) {
      if (typeFlag === '5') continue;
      throw new Error(`Security violation in ${packageLabel}: invalid target path "${rawPath}".`);
    }

    const destPath = resolve(resolvedRoot, cleanRel);
    if (!destPath.startsWith(resolvedRoot + sep) && destPath !== resolvedRoot) {
      throw new Error(`Security violation in ${packageLabel}: path escapes package directory "${rawPath}".`);
    }

    if (typeFlag === '5') {
      await mkdir(destPath, { recursive: true });
      continue;
    }

    if (typeFlag === '0') {
      await mkdir(dirname(destPath), { recursive: true });
      await writeFile(destPath, content);
    }
  }
}

function encodePackageStoreKey(name: string, version: string): string {
  return `${name.replace(/\//g, '__')}@${version}`;
}

function encodePackumentUrl(registry: string, pkgName: string): string {
  const encodedName = pkgName.startsWith('@')
    ? `@${encodeURIComponent(pkgName.slice(1)).replace(/%2F/gi, '%2F')}`
    : encodeURIComponent(pkgName);
  return `${registry}/${encodedName}`;
}

async function fetchWithTimeout(
  fetchImpl: FetchLike,
  url: string,
  timeoutMs: number,
  headers?: Record<string, string>,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, {
      ...(headers ? { headers } : {}),
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function hasTypeScriptDeclarations(pkgJson: Record<string, unknown>, pkgDir: string): boolean {
  if (typeof pkgJson.types === 'string' && pkgJson.types.trim()) return true;
  if (typeof pkgJson.typings === 'string' && pkgJson.typings.trim()) return true;
  if (fs.existsSync(join(pkgDir, 'index.d.ts'))) return true;

  const inspectExports = (node: unknown): boolean => {
    if (!node) return false;
    if (typeof node === 'string') return node.endsWith('.d.ts') || node.endsWith('.d.mts') || node.endsWith('.d.cts');
    if (Array.isArray(node)) return node.some(inspectExports);
    if (typeof node === 'object') {
      const record = node as Record<string, unknown>;
      if ('types' in record && record.types) return true;
      return Object.values(record).some(inspectExports);
    }
    return false;
  };
  return inspectExports(pkgJson.exports);
}

async function generateFallbackDeclarations(
  nodeModulesDir: string,
  directDeps: Record<string, string>,
  fallbackDtsPath: string,
): Promise<void> {
  const lines: string[] = [
    "declare module '*.css';",
    "declare module '*.svg';",
    "declare module '*.png';",
    "declare module '*.jpg';",
    "declare module '*.jpeg';",
    "declare module '*.gif';",
    "declare module '*.webp';",
  ];
  for (const name of Object.keys(directDeps).sort()) {
    const pkgDir = join(nodeModulesDir, ...name.split('/'));
    let hasTypes = false;
    try {
      const rawPkg = await readFile(join(pkgDir, 'package.json'), 'utf8');
      const parsed = JSON.parse(rawPkg) as Record<string, unknown>;
      hasTypes = hasTypeScriptDeclarations(parsed, pkgDir);
    } catch {
      hasTypes = false;
    }
    if (!hasTypes) {
      lines.push(`declare module '${name}';`);
      lines.push(`declare module '${name}/*';`);
    }
  }
  await mkdir(dirname(fallbackDtsPath), { recursive: true });
  await writeFile(fallbackDtsPath, `${lines.join('\n')}\n`, 'utf8');
}

function computeDependenciesHash(dependencies: Record<string, string>): string {
  const sorted = Object.keys(dependencies)
    .sort()
    .map((key) => [key, dependencies[key]]);
  return createHash('sha256').update(JSON.stringify(sorted)).digest('hex');
}

export async function ensureAppDependencies(options: {
  workbenchRoot: string;
  appId: string;
  dependencies: Record<string, string>;
  registries?: readonly string[];
  fetchImpl?: FetchLike;
}): Promise<{ nodeModulesDir: string; fallbackDtsPath: string; resolved: Record<string, string>; registryUsed?: string }> {
  const paths = getAppPackagesDir(options.workbenchRoot, options.appId);
  const directDeps = Object.fromEntries(
    Object.entries(options.dependencies).filter(([name]) => !HOST_SHARED_PACKAGE_SET.has(name)),
  );
  if (Object.keys(directDeps).length === 0) {
    return {
      nodeModulesDir: paths.nodeModulesDir,
      fallbackDtsPath: paths.fallbackDtsPath,
      resolved: {},
    };
  }

  const dependenciesHash = computeDependenciesHash(directDeps);
  try {
    const rawLock = await readFile(paths.lockfilePath, 'utf8');
    const lock = JSON.parse(rawLock) as WorkbenchInstalledPackagesLock;
    if (lock.dependenciesHash === dependenciesHash) {
      const allPresent = Object.keys(directDeps).every((name) =>
        fs.existsSync(join(paths.nodeModulesDir, ...name.split('/'), 'package.json')),
      );
      if (allPresent && fs.existsSync(paths.fallbackDtsPath)) {
        return {
          nodeModulesDir: paths.nodeModulesDir,
          fallbackDtsPath: paths.fallbackDtsPath,
          resolved: lock.resolved ?? {},
        };
      }
    }
  } catch {
    // Cache miss or invalid lockfile; fall through to materialize dependencies.
  }

  const registries = resolveWorkbenchNpmRegistries(options.registries);
  const fetchImpl = options.fetchImpl ?? (globalThis.fetch as FetchLike);
  const packumentCache = new Map<string, { packument: Packument; registry: string }>();
  const inflightPackuments = new Map<string, Promise<{ packument: Packument; registry: string }>>();
  const inflightStore = new Map<string, Promise<string>>();
  const registriesTried = new Set<string>();
  let lastRegistryUsed: string | undefined;

  const fetchPackument = async (pkgName: string): Promise<{ packument: Packument; registry: string }> => {
    const cached = packumentCache.get(pkgName);
    if (cached) return cached;
    const inflight = inflightPackuments.get(pkgName);
    if (inflight) return inflight;

    const promise = (async () => {
      const errors: string[] = [];
      for (const registry of registries) {
        registriesTried.add(registry);
        const url = encodePackumentUrl(registry, pkgName);
        try {
          const res = await fetchWithTimeout(fetchImpl, url, METADATA_TIMEOUT_MS, {
            accept: 'application/vnd.npm.install-v1+json, application/json',
          });
          if (!res.ok) {
            errors.push(`${registry} -> HTTP ${res.status}`);
            continue;
          }
          const packument = (await res.json()) as Packument;
          if (!packument || typeof packument !== 'object' || !packument.versions) {
            errors.push(`${registry} -> invalid packument`);
            continue;
          }
          const entry = { packument, registry };
          packumentCache.set(pkgName, entry);
          lastRegistryUsed = registry;
          return entry;
        } catch (err) {
          errors.push(`${registry} -> ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      throw new Error(`Failed to fetch npm package "${pkgName}" from registries (${errors.join('; ')}).`);
    })();

    inflightPackuments.set(pkgName, promise);
    try {
      return await promise;
    } finally {
      inflightPackuments.delete(pkgName);
    }
  };

  const ensureStoredPackage = async (meta: PackumentVersion & { name: string }, sourceRegistry: string): Promise<string> => {
    const storeKey = encodePackageStoreKey(meta.name, meta.version);
    const storeDir = join(paths.storeRoot, storeKey);
    const sentinel = join(storeDir, STORE_SENTINEL);
    if (fs.existsSync(sentinel)) return storeDir;

    const existing = inflightStore.get(storeKey);
    if (existing) return existing;

    const promise = (async () => {
      if (fs.existsSync(sentinel)) return storeDir;
      const tarballUrl = meta.dist?.tarball;
      if (!tarballUrl) {
        throw new Error(`Missing tarball URL for ${meta.name}@${meta.version}.`);
      }

      const candidateUrls = [tarballUrl];
      try {
        const parsed = new URL(tarballUrl);
        for (const fallbackReg of registries) {
          const regUrl = new URL(fallbackReg);
          if (regUrl.origin !== parsed.origin) {
            candidateUrls.push(`${fallbackReg}${parsed.pathname}`);
          }
        }
      } catch {
        // Ignore URL rewrite if tarballUrl isn't absolute.
      }
      void sourceRegistry;

      let tarBytes: Buffer | null = null;
      const dlErrors: string[] = [];
      for (const candidateUrl of candidateUrls) {
        try {
          const res = await fetchWithTimeout(fetchImpl, candidateUrl, TARBALL_TIMEOUT_MS);
          if (!res.ok) {
            dlErrors.push(`${candidateUrl} -> HTTP ${res.status}`);
            continue;
          }
          const arrayBuf = await res.arrayBuffer();
          tarBytes = Buffer.from(arrayBuf);
          break;
        } catch (err) {
          dlErrors.push(`${candidateUrl} -> ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      if (!tarBytes) {
        throw new Error(`Failed to download tarball for ${meta.name}@${meta.version} (${dlErrors.join('; ')}).`);
      }

      verifyTarballIntegrity(tarBytes, meta.dist, `${meta.name}@${meta.version}`);

      await mkdir(paths.storeRoot, { recursive: true });
      const tmpDir = join(paths.storeRoot, `.tmp-${storeKey}-${randomUUID()}`);
      try {
        await extractVerifiedNpmTarball(tarBytes, tmpDir, `${meta.name}@${meta.version}`);
        await writeFile(join(tmpDir, STORE_SENTINEL), meta.version, 'utf8');
        try {
          await replaceDirectorySafely(tmpDir, storeDir);
        } catch (err) {
          if (!fs.existsSync(sentinel)) {
            throw err;
          }
        }
      } finally {
        await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
      }
      return storeDir;
    })();

    inflightStore.set(storeKey, promise);
    try {
      return await promise;
    } finally {
      inflightStore.delete(storeKey);
    }
  };

  type QueueItem = {
    name: string;
    range: string;
    parentNodeModules: string;
    optional: boolean;
  };

  const stagingModulesDir = join(paths.cacheDir, `node_modules.tmp-${randomUUID()}`);
  await mkdir(stagingModulesDir, { recursive: true });

  const hoisted = new Map<string, string>();
  const resolvedVersions: Record<string, string> = {};
  const visitedPlacements = new Set<string>();
  const placedTargets = new Set<string>();
  let currentWave: QueueItem[] = Object.entries(directDeps).map(([name, range]) => ({
    name,
    range,
    parentNodeModules: stagingModulesDir,
    optional: false,
  }));

  try {
    while (currentWave.length > 0) {
      const waveItems: QueueItem[] = [];
      for (const item of currentWave) {
        if (HOST_SHARED_PACKAGE_SET.has(item.name)) continue;
        const placementKey = `${item.parentNodeModules}\0${item.name}\0${item.range}`;
        if (visitedPlacements.has(placementKey)) continue;
        visitedPlacements.add(placementKey);
        waveItems.push(item);
      }
      if (waveItems.length === 0) break;

      const uniqueNames = Array.from(
        new Set(waveItems.map((item) => item.name).filter((name) => !packumentCache.has(name))),
      );
      const waveErrors = new Map<string, Error>();
      await runWithConcurrency(uniqueNames, PACKAGE_FETCH_CONCURRENCY, async (pkgName) => {
        try {
          await fetchPackument(pkgName);
        } catch (err) {
          waveErrors.set(pkgName, err instanceof Error ? err : new Error(String(err)));
        }
      });

      const materializations: Array<{
        item: QueueItem;
        resolvedMeta: PackumentVersion;
        registry: string;
        targetDir: string;
      }> = [];

      for (const item of waveItems) {
        const cached = packumentCache.get(item.name);
        if (!cached) {
          if (item.optional) continue;
          throw waveErrors.get(item.name) ?? new Error(`Failed to fetch npm package "${item.name}".`);
        }

        const resolvedMeta = resolveVersionFromPackument(cached.packument, item.range);
        if (!resolvedMeta) {
          if (item.optional) continue;
          throw new Error(`No compatible version found for ${item.name} matching "${item.range}".`);
        }

        const hoistedVersion = hoisted.get(item.name);
        if (hoistedVersion && satisfiesSemver(hoistedVersion, item.range)) {
          continue;
        }

        let targetDir: string;
        if (!hoistedVersion) {
          hoisted.set(item.name, resolvedMeta.version);
          resolvedVersions[item.name] = resolvedMeta.version;
          targetDir = join(stagingModulesDir, ...item.name.split('/'));
        } else {
          targetDir = join(item.parentNodeModules, ...item.name.split('/'));
          if (fs.existsSync(join(targetDir, 'package.json'))) continue;
        }

        if (placedTargets.has(targetDir)) continue;
        placedTargets.add(targetDir);

        materializations.push({
          item,
          resolvedMeta,
          registry: cached.registry,
          targetDir,
        });
      }

      const storeDirs = await runWithConcurrency(
        materializations,
        PACKAGE_FETCH_CONCURRENCY,
        ({ item, resolvedMeta, registry }) =>
          ensureStoredPackage({ ...resolvedMeta, name: item.name }, registry),
      );

      await runWithConcurrency(
        materializations.map((entry, idx) => ({ entry, storeDir: storeDirs[idx]! })),
        PACKAGE_FETCH_CONCURRENCY,
        async ({ entry, storeDir }) => {
          await mkdir(dirname(entry.targetDir), { recursive: true });
          await cp(storeDir, entry.targetDir, { recursive: true });
          await rm(join(entry.targetDir, STORE_SENTINEL), { force: true }).catch(() => undefined);
        },
      );

      const nextWave: QueueItem[] = [];
      for (const { item, resolvedMeta, targetDir } of materializations) {
        void item;
        const nestedModules = join(targetDir, 'node_modules');
        for (const [depName, depRange] of Object.entries(resolvedMeta.dependencies ?? {})) {
          if (HOST_SHARED_PACKAGE_SET.has(depName)) continue;
          nextWave.push({
            name: depName,
            range: depRange,
            parentNodeModules: nestedModules,
            optional: false,
          });
        }
        for (const [depName, depRange] of Object.entries(resolvedMeta.optionalDependencies ?? {})) {
          if (HOST_SHARED_PACKAGE_SET.has(depName)) continue;
          nextWave.push({
            name: depName,
            range: depRange,
            parentNodeModules: nestedModules,
            optional: true,
          });
        }
        for (const [peerName, peerRange] of Object.entries(resolvedMeta.peerDependencies ?? {})) {
          if (HOST_SHARED_PACKAGE_SET.has(peerName)) continue;
          if (resolvedMeta.peerDependenciesMeta?.[peerName]?.optional) continue;
          nextWave.push({
            name: peerName,
            range: peerRange,
            parentNodeModules: stagingModulesDir,
            optional: false,
          });
        }
      }
      currentWave = nextWave;
    }

    await replaceDirectorySafely(stagingModulesDir, paths.nodeModulesDir);
    await generateFallbackDeclarations(paths.nodeModulesDir, directDeps, paths.fallbackDtsPath);

    const lock: WorkbenchInstalledPackagesLock = {
      dependenciesHash,
      dependencies: directDeps,
      resolved: resolvedVersions,
    };
    await writeFile(paths.lockfilePath, `${JSON.stringify(lock, null, 2)}\n`, 'utf8');

    return {
      nodeModulesDir: paths.nodeModulesDir,
      fallbackDtsPath: paths.fallbackDtsPath,
      resolved: resolvedVersions,
      ...(lastRegistryUsed ? { registryUsed: lastRegistryUsed } : {}),
    };
  } catch (err) {
    await rm(stagingModulesDir, { recursive: true, force: true }).catch(() => undefined);
    throw err;
  }
}

export async function installWorkbenchPackages(options: {
  workbenchRoot: string;
  appId: string;
  packages: string[];
  existingDependencies?: Record<string, string>;
  registries?: readonly string[];
  fetchImpl?: FetchLike;
}): Promise<InstallWorkbenchPackagesResult> {
  const nextDeps: Record<string, string> = { ...(options.existingDependencies ?? {}) };
  const requestedNames: string[] = [];
  const skippedHostPackages: string[] = [];

  for (const rawSpec of options.packages) {
    const parsed = parsePackageSpec(rawSpec);
    if (HOST_SHARED_PACKAGE_SET.has(parsed.name)) {
      skippedHostPackages.push(parsed.name);
      continue;
    }
    nextDeps[parsed.name] = parsed.range;
    requestedNames.push(parsed.name);
  }

  const sortedDeps = Object.fromEntries(
    Object.keys(nextDeps)
      .sort()
      .map((key) => [key, nextDeps[key]!]),
  );

  const materialized = await ensureAppDependencies({
    workbenchRoot: options.workbenchRoot,
    appId: options.appId,
    dependencies: sortedDeps,
    registries: options.registries,
    fetchImpl: options.fetchImpl,
  });

  const installed: Record<string, string> = {};
  const finalDeps: Record<string, string> = { ...sortedDeps };
  for (const name of requestedNames) {
    const resolvedVer = materialized.resolved[name];
    if (resolvedVer) {
      installed[name] = resolvedVer;
      if (finalDeps[name] === 'latest' || finalDeps[name] === '*') {
        finalDeps[name] = `^${resolvedVer}`;
      }
    }
  }

  // Persist normalized pinned caret ranges if user passed @latest / *
  const normalizedDeps = Object.fromEntries(
    Object.keys(finalDeps)
      .sort()
      .map((key) => [key, finalDeps[key]!]),
  );
  if (JSON.stringify(normalizedDeps) !== JSON.stringify(sortedDeps)) {
    const paths = getAppPackagesDir(options.workbenchRoot, options.appId);
    const lock: WorkbenchInstalledPackagesLock = {
      dependenciesHash: computeDependenciesHash(normalizedDeps),
      dependencies: normalizedDeps,
      resolved: materialized.resolved,
    };
    await writeFile(paths.lockfilePath, `${JSON.stringify(lock, null, 2)}\n`, 'utf8');
  }

  return {
    appId: options.appId,
    installed,
    dependencies: normalizedDeps,
    resolved: materialized.resolved,
    skippedHostPackages,
    registriesTried: resolveWorkbenchNpmRegistries(options.registries),
    ...(materialized.registryUsed ? { registryUsed: materialized.registryUsed } : {}),
    nodeModulesDir: materialized.nodeModulesDir,
    fallbackDtsPath: materialized.fallbackDtsPath,
  };
}

export async function cleanupAppPackages(workbenchRoot: string, appId: string): Promise<void> {
  const { cacheDir } = getAppPackagesDir(workbenchRoot, appId);
  await rm(cacheDir, { recursive: true, force: true });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

/**
 * Preserve existing non-empty `dependencies` when staging writes overwrite `meta.json`
 * without specifying a `dependencies` property (while still allowing explicit `dependencies` updates).
 */
export function mergeMetaDependencies(incomingContent: string, existingMetaContent: string | null): string {
  if (!existingMetaContent) return incomingContent;
  try {
    const incoming = JSON.parse(incomingContent) as unknown;
    if (!isPlainRecord(incoming) || Object.prototype.hasOwnProperty.call(incoming, 'dependencies')) {
      return incomingContent;
    }
    const existing = JSON.parse(existingMetaContent) as unknown;
    if (!isPlainRecord(existing) || !isPlainRecord(existing.dependencies)) {
      return incomingContent;
    }
    if (Object.keys(existing.dependencies).length === 0) {
      return incomingContent;
    }
    return `${JSON.stringify({ ...incoming, dependencies: existing.dependencies }, null, 2)}\n`;
  } catch {
    return incomingContent;
  }
}
