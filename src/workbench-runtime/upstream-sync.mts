export type UpstreamFileComparison = {
  path: string;
  upstream_status: string;
  local_status: string;
  overlapping: boolean;
};

export type UpstreamDiffPayload = {
  sync_status: {
    upstream_title: string | null;
    behind_count: number;
    upstream_head_commit_id: string | null;
    pending_commits: Array<{ seq: number; author_name: string; message: string }>;
  };
  overlapping_files: string[];
  file_comparisons: UpstreamFileComparison[];
  base_files?: Record<string, string>;
  local_files?: Record<string, string>;
  upstream_files: Record<string, string>;
};

export type UpstreamSyncConflict = {
  path: string;
  upstream_status: string;
  local_status: string;
  reason: 'overlapping' | 'local_unpushed';
};

export type UpstreamSyncPlan = {
  autoApplyFiles: Record<string, string>;
  autoDeleteFiles: string[];
  conflictFiles: UpstreamSyncConflict[];
  alreadySyncedFiles: string[];
  changedUpstreamPaths: string[];
};

export type WorkbenchUpstreamSyncManifest = {
  upstreamHeadCommitId: string | null;
  upstreamTitle: string | null;
  pendingCommits: Array<{ seq: number; author_name: string; message: string }>;
  appliedFiles: string[];
  deletedFiles: string[];
  conflictFiles: UpstreamSyncConflict[];
  verifyIssues?: string[];
  preparedAt: string;
};

function sortJsonKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => sortJsonKeys(item));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortJsonKeys((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/**
 * Normalizes `meta.json` by stripping fork-local identity fields (`id` and `name`) and sorting keys
 * so a forked workbench renaming itself does not create a false conflict during upstream sync.
 */
export function normalizeMetaForUpstreamCompare(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return raw;
    }
    const clone = { ...(parsed as Record<string, unknown>) };
    delete clone.id;
    delete clone.name;
    delete clone.theme;
    return JSON.stringify(sortJsonKeys(clone));
  } catch {
    return raw;
  }
}

function normalizeDependenciesRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string') {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Applies upstream `meta.json` updates while strictly preserving the local fork's `id`, `name`,
 * and merged `dependencies`.
 */
export function mergeUpstreamMetaJson(
  localMetaRaw: string | undefined,
  upstreamMetaRaw: string,
  localAppId: string,
  fallbackName?: string,
): string {
  let localParsed: Record<string, unknown> = {};
  if (localMetaRaw) {
    try {
      const candidate = JSON.parse(localMetaRaw) as unknown;
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        localParsed = candidate as Record<string, unknown>;
      }
    } catch {
      localParsed = {};
    }
  }

  let upstreamParsed: Record<string, unknown>;
  try {
    const candidate = JSON.parse(upstreamMetaRaw) as unknown;
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
      return upstreamMetaRaw;
    }
    upstreamParsed = candidate as Record<string, unknown>;
  } catch {
    return upstreamMetaRaw;
  }

  const localName = typeof localParsed.name === 'string' && localParsed.name.trim() ? localParsed.name : undefined;
  const upstreamName =
    typeof upstreamParsed.name === 'string' && upstreamParsed.name.trim() ? upstreamParsed.name : undefined;
  const resolvedName = localName || fallbackName?.trim() || upstreamName || localAppId;

  const localDeps = normalizeDependenciesRecord(localParsed.dependencies);
  const upstreamDeps = normalizeDependenciesRecord(upstreamParsed.dependencies);
  const mergedDeps = { ...localDeps, ...upstreamDeps };
  const hasDeps = Object.keys(mergedDeps).length > 0;

  const merged: Record<string, unknown> = {
    ...upstreamParsed,
    id: localAppId,
    name: resolvedName,
  };
  if (Object.prototype.hasOwnProperty.call(localParsed, 'theme') && localParsed.theme !== undefined) {
    merged.theme = localParsed.theme;
  }
  if (hasDeps) {
    merged.dependencies = Object.fromEntries(
      Object.keys(mergedDeps)
        .sort()
        .map((key) => [key, mergedDeps[key]!]),
    );
  } else {
    delete merged.dependencies;
  }

  return `${JSON.stringify(merged, null, 2)}\n`;
}

/**
 * Classifies all upstream-changed files into deterministic auto-apply/delete operations and real conflicts,
 * protecting both upstream overlaps and unpushed local edits on disk.
 */
export function planUpstreamSync(input: {
  diff: UpstreamDiffPayload;
  localDiskFiles: Record<string, string>;
  localAppId: string;
  localAppName?: string;
}): UpstreamSyncPlan {
  const { diff, localDiskFiles, localAppId, localAppName } = input;
  const autoApplyFiles: Record<string, string> = {};
  const autoDeleteFiles: string[] = [];
  const conflictFiles: UpstreamSyncConflict[] = [];
  const alreadySyncedFiles: string[] = [];
  const changedUpstreamPaths: string[] = [];

  const sortedComparisons = [...diff.file_comparisons]
    .filter((item) => item.upstream_status !== 'unchanged')
    .sort((a, b) => a.path.localeCompare(b.path));

  for (const item of sortedComparisons) {
    const filePath = item.path;
    changedUpstreamPaths.push(filePath);

    if (filePath === 'meta.json') {
      const diskNorm = normalizeMetaForUpstreamCompare(localDiskFiles['meta.json']);
      const upstreamMeta = diff.upstream_files['meta.json'];
      const upstreamNorm = normalizeMetaForUpstreamCompare(upstreamMeta);
      if (upstreamNorm !== undefined && diskNorm === upstreamNorm) {
        alreadySyncedFiles.push(filePath);
        continue;
      }

      const baseNorm = normalizeMetaForUpstreamCompare(diff.base_files?.['meta.json']);
      const cloudLocalNorm = normalizeMetaForUpstreamCompare(diff.local_files?.['meta.json']);

      const matchesBase = baseNorm !== undefined && diskNorm === baseNorm;
      const matchesCloudLocal = diff.local_files ? diskNorm === cloudLocalNorm : true;
      const localUnpushed = Boolean(diff.local_files) && !matchesCloudLocal && !matchesBase;
      const realOverlap = item.overlapping && !matchesBase;

      if (realOverlap) {
        conflictFiles.push({
          path: filePath,
          upstream_status: item.upstream_status,
          local_status: item.local_status,
          reason: 'overlapping',
        });
        continue;
      }
      if (localUnpushed) {
        conflictFiles.push({
          path: filePath,
          upstream_status: item.upstream_status,
          local_status: item.local_status,
          reason: 'local_unpushed',
        });
        continue;
      }

      if (upstreamMeta !== undefined) {
        autoApplyFiles['meta.json'] = mergeUpstreamMetaJson(
          localDiskFiles['meta.json'],
          upstreamMeta,
          localAppId,
          localAppName,
        );
      }
      continue;
    }

    const diskContent = filePath in localDiskFiles ? localDiskFiles[filePath] : undefined;
    const upstreamContent = filePath in diff.upstream_files ? diff.upstream_files[filePath] : undefined;

    // If local disk already matches the exact upstream target state (e.g. synced in an earlier pass
    // awaiting cloud push), classify it as already synced instead of a local_unpushed conflict.
    if (item.upstream_status === 'deleted') {
      if (!(filePath in localDiskFiles)) {
        alreadySyncedFiles.push(filePath);
        continue;
      }
    } else if (upstreamContent !== undefined && diskContent === upstreamContent) {
      alreadySyncedFiles.push(filePath);
      continue;
    }

    const cloudLocalContent =
      diff.local_files && filePath in diff.local_files ? diff.local_files[filePath] : undefined;
    const localDiskUnpushed = Boolean(diff.local_files) && diskContent !== cloudLocalContent;

    if (item.overlapping) {
      conflictFiles.push({
        path: filePath,
        upstream_status: item.upstream_status,
        local_status: item.local_status,
        reason: 'overlapping',
      });
      continue;
    }

    if (localDiskUnpushed) {
      conflictFiles.push({
        path: filePath,
        upstream_status: item.upstream_status,
        local_status: item.local_status,
        reason: 'local_unpushed',
      });
      continue;
    }

    if (item.upstream_status === 'deleted') {
      if (filePath !== 'App.tsx') {
        autoDeleteFiles.push(filePath);
      }
      continue;
    }

    if (upstreamContent !== undefined) {
      autoApplyFiles[filePath] = upstreamContent;
    }
  }

  return {
    autoApplyFiles,
    autoDeleteFiles,
    conflictFiles,
    alreadySyncedFiles,
    changedUpstreamPaths,
  };
}
