import {
  WorkbenchThemeBindingSchema,
  type WorkbenchThemeBinding,
} from '@motus-ai/seed-sdk/workbench/contracts';

export type WorkbenchThemePublishMode = 'preserve-local' | 'prefer-meta' | 'replace-from-meta';

/**
 * Collapses explicit `follow-app` / nullish bindings to `undefined` so manifests
 * and `meta.json` stay clean when using the default client theme.
 */
export function normalizePersistedWorkbenchTheme(
  theme?: WorkbenchThemeBinding | null,
): WorkbenchThemeBinding | undefined {
  if (!theme || theme.kind === 'follow-app') {
    return undefined;
  }
  return theme;
}

/**
 * Compares two theme bindings after normalization (`follow-app` == `undefined`).
 */
export function areWorkbenchThemesEqual(
  a?: WorkbenchThemeBinding | null,
  b?: WorkbenchThemeBinding | null,
): boolean {
  const normA = normalizePersistedWorkbenchTheme(a);
  const normB = normalizePersistedWorkbenchTheme(b);
  if (!normA && !normB) return true;
  if (!normA || !normB) return false;
  if (normA.kind !== normB.kind) return false;
  if (normA.kind === 'builtin' && normB.kind === 'builtin') {
    return normA.styleId === normB.styleId;
  }
  if (normA.kind === 'plugin' && normB.kind === 'plugin') {
    return normA.pluginId === normB.pluginId && normA.themeId === normB.themeId;
  }
  return false;
}

/**
 * Resolves the persisted manifest `entry.theme` during publish/import/cloud sync.
 */
export function resolvePublishedWorkbenchTheme(input: {
  mode?: WorkbenchThemePublishMode;
  existingTheme?: WorkbenchThemeBinding | null;
  metaTheme?: WorkbenchThemeBinding | null;
}): WorkbenchThemeBinding | undefined {
  const mode = input.mode ?? 'preserve-local';
  const existing = normalizePersistedWorkbenchTheme(input.existingTheme);
  const meta = normalizePersistedWorkbenchTheme(input.metaTheme);
  if (mode === 'replace-from-meta') {
    return meta;
  }
  if (mode === 'prefer-meta') {
    return meta ?? existing;
  }
  return existing ?? meta;
}

function parseValidThemeBinding(raw: unknown): {
  valid: boolean;
  normalized: WorkbenchThemeBinding | undefined;
} {
  if (raw === undefined) {
    return { valid: true, normalized: undefined };
  }
  const parsed = WorkbenchThemeBindingSchema.safeParse(raw);
  if (!parsed.success) {
    return { valid: false, normalized: undefined };
  }
  return { valid: true, normalized: normalizePersistedWorkbenchTheme(parsed.data) };
}

/**
 * Synchronizes `theme` inside a `meta.json` string without altering unrelated fields.
 * Removes `theme` when cleared to `follow-app` / `undefined`.
 */
export function syncThemeInMetaJson(
  rawMeta: string,
  theme?: WorkbenchThemeBinding | null,
): { content: string; changed: boolean } {
  try {
    const parsed = JSON.parse(rawMeta) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { content: rawMeta, changed: false };
    }
    const record = { ...(parsed as Record<string, unknown>) };
    const target = normalizePersistedWorkbenchTheme(theme);
    const current = parseValidThemeBinding(record.theme);
    if (target) {
      if (current.valid && areWorkbenchThemesEqual(current.normalized, target)) {
        return { content: rawMeta, changed: false };
      }
      record.theme = target;
      return { content: `${JSON.stringify(record, null, 2)}\n`, changed: true };
    }
    if (!Object.prototype.hasOwnProperty.call(record, 'theme')) {
      return { content: rawMeta, changed: false };
    }
    delete record.theme;
    return { content: `${JSON.stringify(record, null, 2)}\n`, changed: true };
  } catch {
    return { content: rawMeta, changed: false };
  }
}

/**
 * Preserves existing persisted `theme` when staging writes overwrite `meta.json`
 * without specifying a `theme` property (while still allowing explicit `theme` updates).
 */
export function preserveMetaTheme(incomingContent: string, existingMetaContent: string | null): string {
  if (!existingMetaContent) return incomingContent;
  try {
    const incoming = JSON.parse(incomingContent) as unknown;
    if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
      return incomingContent;
    }
    if (Object.prototype.hasOwnProperty.call(incoming, 'theme')) {
      return incomingContent;
    }
    const existing = JSON.parse(existingMetaContent) as unknown;
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      return incomingContent;
    }
    const parsedExistingTheme = WorkbenchThemeBindingSchema.safeParse(
      (existing as Record<string, unknown>).theme,
    );
    if (!parsedExistingTheme.success) {
      return incomingContent;
    }
    const normalized = normalizePersistedWorkbenchTheme(parsedExistingTheme.data);
    if (!normalized) {
      return incomingContent;
    }
    return `${JSON.stringify({ ...(incoming as Record<string, unknown>), theme: normalized }, null, 2)}\n`;
  } catch {
    return incomingContent;
  }
}
