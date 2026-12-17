import { readdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { parseOrgPluginInstanceId } from '../shared/plugin-instance.js';

export const SYSTEM_MANAGED_FIELD_NAMES = new Set([
  'id',
  'created_at',
  'updated_at',
  'deleted_at',
  'created_by',
  'updated_by',
  'version',
]);

const COLLECTION_SLUG_RE = /^[a-z][a-z0-9_]{0,63}$/;

function extractCollectionSlug(col: Record<string, unknown>): string | null {
  const shortRaw = typeof col.short_name === 'string' ? col.short_name.trim() : '';
  if (shortRaw && COLLECTION_SLUG_RE.test(shortRaw)) {
    return shortRaw;
  }
  const keyRaw = typeof col.key === 'string' ? col.key.trim() : '';
  if (keyRaw) {
    const dotIdx = keyRaw.indexOf('.');
    const candidate = dotIdx >= 0 ? keyRaw.slice(dotIdx + 1) : keyRaw;
    if (COLLECTION_SLUG_RE.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

function mapCatalogFieldToSyncSpec(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const f = raw as Record<string, unknown>;
  const name = typeof f.name === 'string' ? f.name.trim() : '';
  const type = typeof f.type === 'string' ? f.type.trim() : '';
  if (!name || !type || SYSTEM_MANAGED_FIELD_NAMES.has(name)) return null;

  const label = typeof f.label === 'string' && f.label.trim() ? f.label.trim() : name;
  const defaultValue = f.default_value !== undefined ? f.default_value : f.default_value_json;
  const enumValues = Array.isArray(f.enum_values)
    ? f.enum_values
    : Array.isArray(f.enum_values_json)
      ? f.enum_values_json
      : undefined;
  const validation =
    f.validation && typeof f.validation === 'object' && !Array.isArray(f.validation)
      ? f.validation
      : f.validation_json && typeof f.validation_json === 'object' && !Array.isArray(f.validation_json)
        ? f.validation_json
        : undefined;

  return {
    name,
    label,
    type,
    nullable: f.nullable !== false,
    is_unique: Boolean(f.is_unique),
    is_indexed: Boolean(f.is_indexed),
    ...(defaultValue !== undefined && defaultValue !== null ? { default_value: defaultValue } : {}),
    ...(Array.isArray(enumValues) && enumValues.length > 0 ? { enum_values: enumValues } : {}),
    ...(validation ? { validation } : {}),
    ...(typeof f.readonly_for_non_admin === 'boolean' ? { readonly_for_non_admin: f.readonly_for_non_admin } : {}),
  };
}

/**
 * Hydrates workbench-private (`scope === 'workbench'`) collection schemas owned directly
 * by `workbenchId` from Edge's unified catalog into `collections/<slug>.json` descriptors
 * (schema only, no data rows), skipping any descriptor already present on disk.
 */
export function buildBundledCollectionFilesFromCatalog(
  catalogCollections: unknown,
  workbenchId: string,
  existingFilePaths: ReadonlySet<string>,
): Record<string, string> {
  if (!Array.isArray(catalogCollections) || !workbenchId) return {};
  const out: Record<string, string> = {};

  for (const item of catalogCollections) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const col = item as Record<string, unknown>;
    if (col.scope !== 'workbench') continue;
    if (col.owner_workbench_id !== workbenchId) continue;
    if (col.inherited_from_upstream === true) continue;
    if (typeof col.status === 'string' && col.status !== 'active') continue;

    const slug = extractCollectionSlug(col);
    if (!slug) continue;

    const rel = `collections/${slug}.json`;
    if (existingFilePaths.has(rel)) continue;

    const rawFields = Array.isArray(col.fields) ? col.fields : [];
    const fields = rawFields
      .map((field) => mapCatalogFieldToSyncSpec(field))
      .filter((field): field is Record<string, unknown> => field !== null);
    if (fields.length === 0) continue;

    const displayName =
      typeof col.display_name === 'string' && col.display_name.trim() ? col.display_name.trim() : slug;
    const description = typeof col.description === 'string' ? col.description.trim() : '';
    const uniqueKeys = Array.isArray(col.unique_keys)
      ? col.unique_keys
      : Array.isArray(col.unique_keys_json)
        ? col.unique_keys_json
        : [];

    const sourceKey =
      typeof col.key === 'string' && /^wb_[a-z0-9]+\.[a-z][a-z0-9_]{0,63}$/i.test(col.key.trim())
        ? col.key.trim()
        : undefined;

    const payload = {
      slug,
      ...(sourceKey ? { source_key: sourceKey } : {}),
      display_name: displayName,
      ...(description ? { description } : {}),
      enable_realtime: col.enable_realtime !== false,
      enable_soft_delete: col.enable_soft_delete !== false,
      unique_keys: uniqueKeys,
      fields,
    };
    out[rel] = `${JSON.stringify(payload, null, 2)}\n`;
  }

  return out;
}

/**
 * Parses and validates a `collections/<slug>.json` descriptor into a payload compatible
 * with Edge's `sync_collection_schema` endpoint.
 */
export function parseBundledCollectionSpec(
  rawJson: string,
  fallbackSlug: string,
): { slug: string; spec: Record<string, unknown> } | null {
  try {
    const parsed = JSON.parse(rawJson) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const slugRaw = typeof parsed.slug === 'string' && parsed.slug.trim() ? parsed.slug.trim() : fallbackSlug.trim();
    if (!COLLECTION_SLUG_RE.test(slugRaw)) return null;
    if (!Array.isArray(parsed.fields) || parsed.fields.length === 0) return null;

    const fields = parsed.fields
      .map((field) => mapCatalogFieldToSyncSpec(field))
      .filter((field): field is Record<string, unknown> => field !== null);
    if (fields.length === 0) return null;

    const displayName =
      typeof parsed.display_name === 'string' && parsed.display_name.trim()
        ? parsed.display_name.trim()
        : slugRaw;
    const description = typeof parsed.description === 'string' ? parsed.description.trim() : '';
    const uniqueKeys = Array.isArray(parsed.unique_keys) ? parsed.unique_keys : [];

    return {
      slug: slugRaw,
      spec: {
        display_name: displayName,
        ...(description ? { description } : {}),
        fields,
        unique_keys: uniqueKeys,
        enable_realtime: parsed.enable_realtime !== false,
        enable_soft_delete: parsed.enable_soft_delete !== false,
      },
    };
  } catch {
    return null;
  }
}

/**
 * Strips org-scoped plugin instance bindings in `meta.json.datasetProviders` that belong
 * to a different organization than `activeOrgId`, preventing cross-org dangling lookups.
 */
export function sanitizeDatasetProvidersForOrg(
  datasetProviders: unknown,
  activeOrgId: string | null | undefined,
): { changed: boolean; next?: Record<string, string> } {
  if (!datasetProviders || typeof datasetProviders !== 'object' || Array.isArray(datasetProviders)) {
    return { changed: false };
  }
  const normalizedActiveOrg = activeOrgId?.trim().toLowerCase() || '';
  const entries = Object.entries(datasetProviders as Record<string, unknown>);
  if (entries.length === 0) {
    return { changed: false };
  }

  const kept: Record<string, string> = {};
  let changed = false;

  for (const [datasetId, rawPluginId] of entries) {
    if (typeof rawPluginId !== 'string' || !rawPluginId.trim()) {
      changed = true;
      continue;
    }
    const pluginId = rawPluginId.trim();
    const parsedOrgPlugin = parseOrgPluginInstanceId(pluginId);
    if (parsedOrgPlugin && parsedOrgPlugin.organizationId !== normalizedActiveOrg) {
      changed = true;
      continue;
    }
    kept[datasetId] = pluginId;
  }

  if (!changed) {
    return { changed: false, next: kept };
  }
  return Object.keys(kept).length > 0 ? { changed: true, next: kept } : { changed: true, next: undefined };
}

/**
 * Appends a localized copy suffix when importing a duplicate workbench in copy mode,
 * keeping the resulting display name within the 80-character workbench title limit.
 */
export function formatImportedCopyName(baseName: string, locale?: string): string {
  const trimmed = baseName.trim() || 'Workbench';
  const suffix = locale?.toLowerCase().startsWith('en') ? ' (Copy)' : '（副本）';
  if (trimmed.endsWith(suffix) || trimmed.endsWith('（副本）') || trimmed.endsWith(' (Copy)')) {
    return trimmed.slice(0, 80);
  }
  const maxBaseLen = Math.max(1, 80 - suffix.length);
  return `${trimmed.slice(0, maxBaseLen)}${suffix}`;
}

export type BundledCollectionRewrite = {
  sourceKey: string;
  slug: string;
};

const SOURCE_WB_COLLECTION_KEY_RE = /^wb_[a-z0-9]+\.([a-z][a-z0-9_]{0,63})$/i;
const REWRITABLE_SOURCE_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mts',
  '.cts',
  '.mjs',
  '.cjs',
  '.json',
]);

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Extracts valid `(sourceKey -> slug)` pairs from hydrated `collections/*.json` files
 * so hardcoded source-workbench prefixes (`wb_<short8>.<slug>`) can be normalized to short names.
 */
export function extractBundledCollectionRewrites(
  collectionFiles: Record<string, string>,
): BundledCollectionRewrite[] {
  const rewrites: BundledCollectionRewrite[] = [];
  const seen = new Set<string>();

  for (const [rel, rawJson] of Object.entries(collectionFiles)) {
    const fileSlug = rel.replace(/^collections\//i, '').replace(/\.json$/i, '').trim();
    try {
      const parsed = JSON.parse(rawJson) as { slug?: unknown; source_key?: unknown };
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) continue;
      const slug = typeof parsed.slug === 'string' && parsed.slug.trim() ? parsed.slug.trim() : fileSlug;
      const sourceKey = typeof parsed.source_key === 'string' ? parsed.source_key.trim() : '';
      if (!slug || !sourceKey) continue;
      const match = SOURCE_WB_COLLECTION_KEY_RE.exec(sourceKey);
      if (!match || match[1]!.toLowerCase() !== slug.toLowerCase()) continue;
      if (seen.has(sourceKey)) continue;
      seen.add(sourceKey);
      rewrites.push({ sourceKey, slug });
    } catch {
      // Ignore malformed descriptor
    }
  }

  return rewrites;
}

/**
 * Replaces hardcoded `wb_<sourceShort8>.<slug>` references with the portable short `slug`.
 * When `quotedOnly` is true (for compiled JS bundles), only quoted string literals are replaced.
 */
export function rewriteBundledCollectionRefsInText(
  content: string,
  rewrites: readonly BundledCollectionRewrite[],
  options?: { quotedOnly?: boolean },
): { content: string; changed: boolean } {
  if (!content || rewrites.length === 0) {
    return { content, changed: false };
  }
  let next = content;
  for (const { sourceKey, slug } of rewrites) {
    const escaped = escapeRegExp(sourceKey);
    if (options?.quotedOnly) {
      const quotedRe = new RegExp(`(['"\`])${escaped}\\1`, 'g');
      next = next.replace(quotedRe, (_m, quote: string) => `${quote}${slug}${quote}`);
    } else {
      const boundaryRe = new RegExp(`(?<![a-zA-Z0-9_.])${escaped}(?![a-zA-Z0-9_])`, 'g');
      next = next.replace(boundaryRe, slug);
    }
  }
  return { content: next, changed: next !== content };
}

/**
 * Rewrites hardcoded source-workbench collection keys to portable short slugs across
 * source and function files inside `rootDir`, leaving `collections/` untouched.
 */
export async function rewriteBundledCollectionRefsInDir(
  rootDir: string,
  rewrites: readonly BundledCollectionRewrite[],
): Promise<boolean> {
  if (rewrites.length === 0) return false;
  let anyChanged = false;

  const walk = async (dir: string): Promise<void> => {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (
        entry.name.startsWith('.') ||
        entry.name === 'node_modules' ||
        entry.name === 'dist' ||
        entry.name === 'collections'
      ) {
        continue;
      }
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        if (!REWRITABLE_SOURCE_EXTENSIONS.has(extname(entry.name).toLowerCase())) continue;
        const original = await readFile(full, 'utf8');
        const res = rewriteBundledCollectionRefsInText(original, rewrites);
        if (res.changed) {
          await writeFile(full, res.content, 'utf8');
          anyChanged = true;
        }
      }
    }
  };

  await walk(rootDir);
  return anyChanged;
}
