export type WorkbenchStylePresetId =
  | 'minimal-studio'
  | 'glass-aura'
  | 'warm-editorial'
  | 'data-command'
  | 'swiss-grid';

export type WorkbenchStylePreset = {
  id: WorkbenchStylePresetId;
  labelKey: string;
  descKey: string;
  swatches: [string, string, string];
  systemDirective: string;
};

export const DEFAULT_WORKBENCH_STYLE_ID: WorkbenchStylePresetId = 'minimal-studio';

export const WORKBENCH_STYLE_PRESETS: ReadonlyArray<WorkbenchStylePreset> = [
  {
    id: 'minimal-studio',
    labelKey: 'workbench.hero.styles.minimalStudio',
    descKey: 'workbench.hero.styles.minimalStudioDesc',
    swatches: ['#fafafa', '#007aff', '#171717'],
    systemDirective: [
      '[Selected Site Visual Style: Minimal Studio / 极简工坊]',
      '- Aesthetic: Apple / Linear studio clarity — generous breathing whitespace, crisp 1px subtle borders, muted neutral surfaces, and restrained primary blue (#007aff) or soft indigo accents reserved for key metrics, chart focal points, and active controls.',
      '- Cards & Radius: Clean rounded-xl / rounded-2xl cards (`shadow-xs`, subtle border contrast), tabular numbers (`tabular-nums`), clear visual rhythm without clutter or heavy gradients.',
    ].join('\n'),
  },
  {
    id: 'glass-aura',
    labelKey: 'workbench.hero.styles.glassAura',
    descKey: 'workbench.hero.styles.glassAuraDesc',
    swatches: ['#3b82f6', '#8b5cf6', '#e0f2fe'],
    systemDirective: [
      '[Selected Site Visual Style: Glass Aura / 流光玻璃]',
      '- Aesthetic: Flagship translucent frosted-glass layering with a luminous multi-stop hero/spotlight banner (soft blue-indigo-cyan ambient glow), frosted inset metric capsules (`backdrop-blur-md`, translucent inner highlight borders), and smooth rounded-2xl geometry.',
      '- Restraint: Keep body copy crisp and readable (`foreground` / `muted-foreground`) while elevating featured summary panels and charts with refined depth and subtle luminance.',
    ].join('\n'),
  },
  {
    id: 'warm-editorial',
    labelKey: 'workbench.hero.styles.warmEditorial',
    descKey: 'workbench.hero.styles.warmEditorialDesc',
    swatches: ['#faf7f2', '#d97706', '#292524'],
    systemDirective: [
      '[Selected Site Visual Style: Warm Editorial / 暖调编辑风]',
      '- Aesthetic: Refined magazine/editorial paper warmth — warm stone/ivory surface accents (`bg-stone-50/70 dark:bg-stone-900/40`), hairline dividers, editorial typographic hierarchy (bold tight display headlines paired with relaxed readable descriptions and quiet uppercase metadata labels), and terracotta/amber/emerald muted accents.',
      '- Layout: Generous vertical cadence, crisp tabular stats, and calm tactile framing without neon saturation.',
    ].join('\n'),
  },
  {
    id: 'data-command',
    labelKey: 'workbench.hero.styles.dataCommand',
    descKey: 'workbench.hero.styles.dataCommandDesc',
    swatches: ['#0f172a', '#0ea5e9', '#10b981'],
    systemDirective: [
      '[Selected Site Visual Style: Data Command / 数据指挥舱]',
      '- Aesthetic: High-precision telemetry & operations command center — structured multi-panel layout featuring an executive dark-contrast or slate telemetry header card, compact dense KPI strips with trend deltas, vivid cyan/emerald/amber semantic chart series, status indicators, and tight filterable data tables.',
      '- Precision: Prioritize scannable numbers (`font-semibold tabular-nums`), crisp alignment, and high-signal visual hierarchy.',
    ].join('\n'),
  },
  {
    id: 'swiss-grid',
    labelKey: 'workbench.hero.styles.swissGrid',
    descKey: 'workbench.hero.styles.swissGridDesc',
    swatches: ['#f4f4f5', '#ef4444', '#18181b'],
    systemDirective: [
      '[Selected Site Visual Style: Swiss Grid / 瑞士网格]',
      '- Aesthetic: Swiss International Typographic Style — disciplined 1px hairline grid cells, sharper crisp corners (`rounded-md` / `rounded-lg`), strong high-contrast typography scale, monospace index/code micro-labels, and punchy singular accent markers (vermilion `#ef4444` or cobalt `#2563eb`) on clean architectural surfaces.',
      '- Discipline: Avoid soft blur blobs; let alignment, proportions, typography, and structured borders create unmistakable visual authority.',
    ].join('\n'),
  },
];

export function getWorkbenchStylePreset(id: WorkbenchStylePresetId): WorkbenchStylePreset {
  return WORKBENCH_STYLE_PRESETS.find((item) => item.id === id) ?? WORKBENCH_STYLE_PRESETS[0]!;
}
