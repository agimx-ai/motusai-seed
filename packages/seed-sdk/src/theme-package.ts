import type { SeedLocalizedText } from './index.js';

export type SeedPluginKind = 'plugin' | 'theme';
export type SeedThemeMode = 'light' | 'dark';
export type SeedThemeScope = 'app' | 'workbench';
export type SeedThemeHexColor = string;

export const SEED_THEME_SCOPES = ['app', 'workbench'] as const;
export const WORKBENCH_SURFACE_STYLES = ['flat', 'elevated', 'glass', 'wireframe', 'paper'] as const;
export const WORKBENCH_DENSITIES = ['airy', 'balanced', 'compact'] as const;
export const WORKBENCH_RADIUS_STYLES = ['sharp', 'rounded', 'soft'] as const;
export const WORKBENCH_ACCENT_STYLES = ['monochrome', 'subtle', 'vivid'] as const;
export const WORKBENCH_TYPOGRAPHY_STYLES = ['sans', 'serif', 'mono'] as const;
export const MAX_WORKBENCH_CHART_COLORS = 8;

export type SeedWorkbenchStyleSurface = (typeof WORKBENCH_SURFACE_STYLES)[number];
export type SeedWorkbenchStyleDensity = (typeof WORKBENCH_DENSITIES)[number];
export type SeedWorkbenchStyleRadius = (typeof WORKBENCH_RADIUS_STYLES)[number];
export type SeedWorkbenchStyleAccent = (typeof WORKBENCH_ACCENT_STYLES)[number];
export type SeedWorkbenchStyleTypography = (typeof WORKBENCH_TYPOGRAPHY_STYLES)[number];

export type SeedWorkbenchStyleDescriptor = {
  surface?: SeedWorkbenchStyleSurface;
  density?: SeedWorkbenchStyleDensity;
  radius?: SeedWorkbenchStyleRadius;
  accentStyle?: SeedWorkbenchStyleAccent;
  typography?: SeedWorkbenchStyleTypography;
  chartColors?: SeedThemeHexColor[];
};

export type SeedThemePreviewSwatches = {
  light?: [SeedThemeHexColor, SeedThemeHexColor, SeedThemeHexColor];
  dark?: [SeedThemeHexColor, SeedThemeHexColor, SeedThemeHexColor];
};

export type SeedThemeVariantDeclaration = {
  id: string;
  name: string | { $t: string };
  scope?: SeedThemeScope;
  modes: SeedThemeMode[];
  style: string;
  preview?: SeedThemePreviewSwatches;
  workbench?: SeedWorkbenchStyleDescriptor;
};

export type SeedResolvedThemeVariant = {
  id: string;
  name: SeedLocalizedText;
  scope?: SeedThemeScope;
  modes: SeedThemeMode[];
  style: string;
  preview?: SeedThemePreviewSwatches;
  workbench?: SeedWorkbenchStyleDescriptor;
};

export const MAX_THEME_VARIANTS = 12;
export const MAX_THEME_CSS_BYTES = 1 * 1024 * 1024;
export const MAX_THEME_TOTAL_CSS_BYTES = 4 * 1024 * 1024;
export const THEME_VARIANT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;
export const THEME_HEX_COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

const SAFE_DATA_URL_PATTERN =
  /^data:(?:image\/(?:png|jpe?g|webp|gif|svg\+xml)|font\/(?:woff2?|ttf|otf)|application\/(?:font-woff2?|vnd\.ms-fontobject));/i;

const utf8Encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

export function normalizeThemeCss(css: string): string {
  return css.replace(/\r\n?/g, '\n');
}

function stripCssComments(css: string): string {
  let out = '';
  let quote: '"' | "'" | null = null;
  for (let index = 0; index < css.length; index += 1) {
    const ch = css[index]!;
    const next = css[index + 1];
    if (quote) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        index += 1;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = css.indexOf('*/', index + 2);
      if (end === -1) break;
      out += ' ';
      index = end + 1;
      continue;
    }
    out += ch;
  }
  return out;
}

function stripCssCommentsAndStrings(css: string): string {
  let out = '';
  let quote: '"' | "'" | null = null;
  for (let index = 0; index < css.length; index += 1) {
    const ch = css[index]!;
    const next = css[index + 1];
    if (quote) {
      if (ch === '\\' && next !== undefined) {
        index += 1;
        continue;
      }
      if (ch === quote) {
        quote = null;
        out += ' ';
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = css.indexOf('*/', index + 2);
      if (end === -1) break;
      out += ' ';
      index = end + 1;
      continue;
    }
    out += ch;
  }
  return out;
}

function resolvePosixRelativeAsset(baseCssPath: string, ref: string): string | null {
  const cleanRef = ref.split('#', 1)[0]!.split('?', 1)[0]!.trim();
  if (!cleanRef) return null;
  if (cleanRef.startsWith('/') || cleanRef.includes('\\') || cleanRef.includes('\0') || cleanRef.includes(':')) {
    return null;
  }
  const normalizedBase = baseCssPath.replaceAll('\\', '/');
  const lastSlash = normalizedBase.lastIndexOf('/');
  const baseSegments = lastSlash >= 0 ? normalizedBase.slice(0, lastSlash).split('/').filter(Boolean) : [];
  for (const segment of cleanRef.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (!baseSegments.length) return null;
      baseSegments.pop();
      continue;
    }
    if (/[. ]$/.test(segment)) return null;
    const winName = segment.split('.', 1)[0]!.toLowerCase();
    if (/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(winName)) return null;
    baseSegments.push(segment);
  }
  if (!baseSegments.length) return null;
  return baseSegments.join('/');
}

export type ValidateThemeCssOptions = {
  path: string;
  declaredPaths?: ReadonlySet<string>;
};

export type ValidateThemeCssResult = { ok: true } | { ok: false; reasons: string[] };

export function validateThemeCss(css: string, options: ValidateThemeCssOptions): ValidateThemeCssResult {
  const reasons: string[] = [];
  if (typeof css !== 'string') {
    return { ok: false, reasons: [`${options.path}: Theme stylesheet must be text.`] };
  }
  const bytes = utf8ByteLength(css);
  if (bytes === 0) {
    reasons.push(`${options.path}: Theme stylesheet cannot be empty.`);
  }
  if (bytes > MAX_THEME_CSS_BYTES) {
    reasons.push(`${options.path}: Theme stylesheet exceeds ${MAX_THEME_CSS_BYTES} byte limit.`);
  }

  const withoutComments = stripCssComments(css);
  const syntaxSurface = stripCssCommentsAndStrings(css);

  if (/@import\b/i.test(syntaxSurface)) {
    reasons.push(`${options.path}: Built theme stylesheets must not contain @import rules.`);
  }
  if (/\bexpression\s*\(/i.test(syntaxSurface)) {
    reasons.push(`${options.path}: Disallowed expression() call in stylesheet.`);
  }
  if (/-moz-binding\s*:/i.test(syntaxSurface) || /\bbehavior\s*:/i.test(syntaxSurface)) {
    reasons.push(`${options.path}: Disallowed legacy CSS behavior binding.`);
  }

  const urlPattern = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"'\s]+))\s*\)/gi;
  let match: RegExpExecArray | null;
  while ((match = urlPattern.exec(withoutComments)) !== null) {
    const rawTarget = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!rawTarget) {
      reasons.push(`${options.path}: Empty url() is not allowed.`);
      continue;
    }
    if (rawTarget.startsWith('#')) {
      continue;
    }
    if (rawTarget.startsWith('//')) {
      reasons.push(`${options.path}: Protocol-relative URL is not allowed (${rawTarget}).`);
      continue;
    }
    const colon = rawTarget.indexOf(':');
    if (colon !== -1) {
      const scheme = rawTarget.slice(0, colon + 1).toLowerCase();
      if (scheme === 'data:') {
        if (!SAFE_DATA_URL_PATTERN.test(rawTarget)) {
          reasons.push(`${options.path}: Unsupported data: URL MIME type in stylesheet.`);
        }
        continue;
      }
      reasons.push(`${options.path}: External or scripted URL scheme is not allowed (${rawTarget}).`);
      continue;
    }
    const resolved = resolvePosixRelativeAsset(options.path, rawTarget);
    if (!resolved) {
      reasons.push(`${options.path}: Invalid or escaping asset path (${rawTarget}).`);
      continue;
    }
    if (options.declaredPaths && !options.declaredPaths.has(resolved.normalize('NFC').toLowerCase())) {
      reasons.push(`${options.path}: Referenced asset is not declared in package resources (${resolved}).`);
    }
  }

  return reasons.length ? { ok: false, reasons } : { ok: true };
}

export function assertValidThemeCss(css: string, options: ValidateThemeCssOptions): void {
  const result = validateThemeCss(css, options);
  if (!result.ok) {
    throw new Error(result.reasons.join(' '));
  }
}

export function isValidThemeStylePath(path: string): boolean {
  if (
    typeof path !== 'string' ||
    !path.length ||
    path.length > 512 ||
    path.startsWith('/') ||
    path.includes('\\') ||
    path.includes('\0') ||
    path.includes(':')
  ) {
    return false;
  }
  const normalized = resolvePosixRelativeAsset('seed-root.css', path);
  return Boolean(normalized && normalized === path && /\.css$/i.test(path));
}

export function validateThemeVariants(variants: unknown): { ok: true; value: SeedThemeVariantDeclaration[] } | { ok: false; reasons: string[] } {
  const reasons: string[] = [];
  if (!Array.isArray(variants) || variants.length === 0) {
    return { ok: false, reasons: ['Theme packages must declare at least 1 theme variant.'] };
  }
  if (variants.length > MAX_THEME_VARIANTS) {
    return { ok: false, reasons: [`Theme packages may declare at most ${MAX_THEME_VARIANTS} variants.`] };
  }

  const ids = new Set<string>();
  const validated: SeedThemeVariantDeclaration[] = [];

  for (const [index, raw] of variants.entries()) {
    const labelPrefix = `themes[${index}]`;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      reasons.push(`${labelPrefix} must be an object.`);
      continue;
    }
    const record = raw as Record<string, unknown>;
    const id = typeof record.id === 'string' ? record.id : '';
    if (!THEME_VARIANT_ID_PATTERN.test(id)) {
      reasons.push(`${labelPrefix}.id must match ${THEME_VARIANT_ID_PATTERN.source}.`);
    } else if (ids.has(id)) {
      reasons.push(`${labelPrefix}.id duplicates "${id}".`);
    } else {
      ids.add(id);
    }

    const name = record.name;
    const validStringName = typeof name === 'string' && name.trim().length > 0 && name.length <= 100;
    const validTranslatedName =
      typeof name === 'object' &&
      name !== null &&
      !Array.isArray(name) &&
      typeof (name as { $t?: unknown }).$t === 'string' &&
      (name as { $t: string }).$t.trim().length > 0 &&
      (name as { $t: string }).$t.length <= 512 &&
      Object.keys(name).length === 1;
    if (!validStringName && !validTranslatedName) {
      reasons.push(`${labelPrefix}.name must be a non-empty string or { $t } translation reference.`);
    }

    const rawModes = Array.isArray(record.modes) ? record.modes : [];
    const modes: SeedThemeMode[] = [];
    for (const mode of rawModes) {
      if (mode !== 'light' && mode !== 'dark') {
        reasons.push(`${labelPrefix}.modes contains unsupported mode "${String(mode)}".`);
      } else if (!modes.includes(mode)) {
        modes.push(mode);
      }
    }
    if (modes.length === 0 || rawModes.length !== modes.length) {
      reasons.push(`${labelPrefix}.modes must be a unique non-empty list of "light" and/or "dark".`);
    }

    const style = typeof record.style === 'string' ? record.style : '';
    if (!isValidThemeStylePath(style)) {
      reasons.push(`${labelPrefix}.style must be a safe relative .css path.`);
    }

    let scope: SeedThemeScope | undefined;
    if (record.scope !== undefined) {
      if (record.scope !== 'app' && record.scope !== 'workbench') {
        reasons.push(`${labelPrefix}.scope must be "app" or "workbench".`);
      } else {
        scope = record.scope;
      }
    }

    let workbench: SeedWorkbenchStyleDescriptor | undefined;
    if (record.workbench !== undefined) {
      if (!record.workbench || typeof record.workbench !== 'object' || Array.isArray(record.workbench)) {
        reasons.push(`${labelPrefix}.workbench must be an object.`);
      } else {
        const wbRecord = record.workbench as Record<string, unknown>;
        const outWb: SeedWorkbenchStyleDescriptor = {};
        const allowedKeys = new Set(['surface', 'density', 'radius', 'accentStyle', 'typography', 'chartColors']);
        for (const key of Object.keys(wbRecord)) {
          if (!allowedKeys.has(key)) {
            reasons.push(`${labelPrefix}.workbench contains unsupported key "${key}".`);
          }
        }
        if (wbRecord.surface !== undefined) {
          if (typeof wbRecord.surface !== 'string' || !(WORKBENCH_SURFACE_STYLES as readonly string[]).includes(wbRecord.surface)) {
            reasons.push(`${labelPrefix}.workbench.surface is invalid.`);
          } else {
            outWb.surface = wbRecord.surface as SeedWorkbenchStyleSurface;
          }
        }
        if (wbRecord.density !== undefined) {
          if (typeof wbRecord.density !== 'string' || !(WORKBENCH_DENSITIES as readonly string[]).includes(wbRecord.density)) {
            reasons.push(`${labelPrefix}.workbench.density is invalid.`);
          } else {
            outWb.density = wbRecord.density as SeedWorkbenchStyleDensity;
          }
        }
        if (wbRecord.radius !== undefined) {
          if (typeof wbRecord.radius !== 'string' || !(WORKBENCH_RADIUS_STYLES as readonly string[]).includes(wbRecord.radius)) {
            reasons.push(`${labelPrefix}.workbench.radius is invalid.`);
          } else {
            outWb.radius = wbRecord.radius as SeedWorkbenchStyleRadius;
          }
        }
        if (wbRecord.accentStyle !== undefined) {
          if (typeof wbRecord.accentStyle !== 'string' || !(WORKBENCH_ACCENT_STYLES as readonly string[]).includes(wbRecord.accentStyle)) {
            reasons.push(`${labelPrefix}.workbench.accentStyle is invalid.`);
          } else {
            outWb.accentStyle = wbRecord.accentStyle as SeedWorkbenchStyleAccent;
          }
        }
        if (wbRecord.typography !== undefined) {
          if (typeof wbRecord.typography !== 'string' || !(WORKBENCH_TYPOGRAPHY_STYLES as readonly string[]).includes(wbRecord.typography)) {
            reasons.push(`${labelPrefix}.workbench.typography is invalid.`);
          } else {
            outWb.typography = wbRecord.typography as SeedWorkbenchStyleTypography;
          }
        }
        if (wbRecord.chartColors !== undefined) {
          if (
            !Array.isArray(wbRecord.chartColors) ||
            wbRecord.chartColors.length === 0 ||
            wbRecord.chartColors.length > MAX_WORKBENCH_CHART_COLORS ||
            wbRecord.chartColors.some((c) => typeof c !== 'string' || !THEME_HEX_COLOR_PATTERN.test(c))
          ) {
            reasons.push(`${labelPrefix}.workbench.chartColors must contain 1-${MAX_WORKBENCH_CHART_COLORS} hex colors.`);
          } else {
            outWb.chartColors = [...(wbRecord.chartColors as string[])];
          }
        }
        if (Object.keys(outWb).length > 0) workbench = outWb;
      }
    }

    let preview: SeedThemePreviewSwatches | undefined;
    if (record.preview !== undefined) {
      if (!record.preview || typeof record.preview !== 'object' || Array.isArray(record.preview)) {
        reasons.push(`${labelPrefix}.preview must be an object.`);
      } else {
        const previewObj = record.preview as Record<string, unknown>;
        const outPreview: SeedThemePreviewSwatches = {};
        for (const [key, swatches] of Object.entries(previewObj)) {
          if (key !== 'light' && key !== 'dark') {
            reasons.push(`${labelPrefix}.preview contains unsupported key "${key}".`);
            continue;
          }
          if (!modes.includes(key)) {
            reasons.push(`${labelPrefix}.preview.${key} requires "${key}" in ${labelPrefix}.modes.`);
            continue;
          }
          if (
            !Array.isArray(swatches) ||
            swatches.length !== 3 ||
            swatches.some((c) => typeof c !== 'string' || !THEME_HEX_COLOR_PATTERN.test(c))
          ) {
            reasons.push(`${labelPrefix}.preview.${key} must contain 3 hex colors.`);
            continue;
          }
          outPreview[key] = [swatches[0] as string, swatches[1] as string, swatches[2] as string];
        }
        if (Object.keys(outPreview).length > 0) preview = outPreview;
      }
    }

    if (
      THEME_VARIANT_ID_PATTERN.test(id) &&
      (validStringName || validTranslatedName) &&
      modes.length > 0 &&
      isValidThemeStylePath(style)
    ) {
      validated.push({
        id,
        name: name as string | { $t: string },
        ...(scope ? { scope } : {}),
        modes,
        style,
        ...(preview ? { preview } : {}),
        ...(workbench ? { workbench } : {}),
      });
    }
  }

  return reasons.length ? { ok: false, reasons } : { ok: true, value: validated };
}
