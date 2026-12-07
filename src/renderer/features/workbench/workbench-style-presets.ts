import type { SeedWorkbenchStyleDescriptor } from '@motus-ai/seed-sdk';
import type { WorkbenchThemeBinding } from '@motus-ai/seed-sdk/workbench/contracts';
import type { SeedClientThemeVariant, SeedInstalledPlugin } from '../../../shared/contracts';

export type BuiltinWorkbenchStylePresetId = 'follow-app';

export type WorkbenchStylePresetId = string;

export type WorkbenchStylePreset = {
  id: BuiltinWorkbenchStylePresetId;
  labelKey: string;
  swatches: [string, string, string];
  systemDirective: string;
};

export type InstalledWorkbenchThemeOption = {
  key: string;
  binding: Extract<WorkbenchThemeBinding, { kind: 'plugin' }>;
  plugin: SeedInstalledPlugin;
  variant: SeedClientThemeVariant;
};

export const DEFAULT_WORKBENCH_STYLE_ID: BuiltinWorkbenchStylePresetId = 'follow-app';

const SHARED_SEMANTIC_TOKEN_RULE =
  '- Color Tokens: NEVER hardcode background, card, or text hex colors; always use semantic CSS tokens (`bg-background`, `bg-card`, `bg-muted`, `text-foreground`, `text-muted-foreground`, `border-border`, `bg-primary`, `var(--seed-accent)`, `var(--wb-chart-1..5)`) so the workbench stays compatible with active light/dark themes.';

export const WORKBENCH_STYLE_PRESETS: ReadonlyArray<WorkbenchStylePreset> = [
  {
    id: 'follow-app',
    labelKey: 'workbench.hero.styles.followApp',
    swatches: ['var(--seed-canvas-bg)', 'var(--card)', 'var(--seed-accent)'],
    systemDirective: [
      '[Selected Workbench Visual Style: Follow Client Theme / 跟随客户端]',
      '- Aesthetic: Clean adaptive Seed layout — let the active Seed client theme palette drive all surfaces, contrast, and accent hues cleanly with modern spacing and clear hierarchy.',
      SHARED_SEMANTIC_TOKEN_RULE,
    ].join('\n'),
  },
];

const BUILTIN_IDS = new Set<string>(WORKBENCH_STYLE_PRESETS.map((item) => item.id));
const PLUGIN_THEME_KEY_PATTERN =
  /^plugin:([a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+):([a-z0-9][a-z0-9._-]{0,63})$/;

export function isValidWorkbenchStyleKey(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  return BUILTIN_IDS.has(value) || PLUGIN_THEME_KEY_PATTERN.test(value);
}

export function workbenchThemeKey(binding?: WorkbenchThemeBinding | null): string {
  if (!binding || binding.kind === 'follow-app' || binding.kind === 'builtin') {
    return 'follow-app';
  }
  return `plugin:${binding.pluginId}:${binding.themeId}`;
}

export function parseWorkbenchThemeKey(key: string): WorkbenchThemeBinding {
  const pluginMatch = PLUGIN_THEME_KEY_PATTERN.exec(key);
  if (pluginMatch) {
    return {
      kind: 'plugin',
      pluginId: pluginMatch[1]!,
      themeId: pluginMatch[2]!,
    };
  }
  return { kind: 'follow-app' };
}

export function getWorkbenchStylePreset(id: WorkbenchStylePresetId): WorkbenchStylePreset {
  return WORKBENCH_STYLE_PRESETS.find((item) => item.id === id) ?? WORKBENCH_STYLE_PRESETS[0]!;
}

export function collectInstalledWorkbenchThemes(
  plugins: readonly SeedInstalledPlugin[] = [],
): InstalledWorkbenchThemeOption[] {
  const result: InstalledWorkbenchThemeOption[] = [];
  for (const plugin of plugins) {
    if (plugin.kind !== 'theme' || plugin.status !== 'ready' || !plugin.enabled || !plugin.themes?.length) {
      continue;
    }
    for (const variant of plugin.themes) {
      if (variant.scope !== 'workbench') continue;
      result.push({
        key: `plugin:${plugin.id}:${variant.id}`,
        binding: { kind: 'plugin', pluginId: plugin.id, themeId: variant.id },
        plugin,
        variant,
      });
    }
  }
  return result;
}

export function buildWorkbenchStyleDirective(
  variantName: string,
  descriptor?: SeedWorkbenchStyleDescriptor,
): string {
  const lines = [`[Selected Workbench Visual Style: ${variantName}]`];
  if (descriptor?.surface) lines.push(`- Surface treatment: ${descriptor.surface}`);
  if (descriptor?.density) lines.push(`- Information density: ${descriptor.density}`);
  if (descriptor?.radius) lines.push(`- Corner radius preference: ${descriptor.radius}`);
  if (descriptor?.accentStyle) lines.push(`- Accent intensity: ${descriptor.accentStyle}`);
  if (descriptor?.typography) lines.push(`- Typography style: ${descriptor.typography}`);
  if (descriptor?.chartColors?.length) {
    lines.push(`- Chart palette tokens: use \`--wb-chart-1\`..\`--wb-chart-${descriptor.chartColors.length}\` for multi-series charts.`);
  }
  lines.push(SHARED_SEMANTIC_TOKEN_RULE);
  return lines.join('\n');
}

