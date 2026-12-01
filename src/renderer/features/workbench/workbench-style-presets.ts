export type WorkbenchStylePresetId =
  | 'minimal-studio'
  | 'glass-aura'
  | 'seed-mono'
  | 'sage-clarity'
  | 'slate-precision';

export type WorkbenchStylePreset = {
  id: WorkbenchStylePresetId;
  labelKey: string;
  swatches: [string, string, string];
  systemDirective: string;
};

export const DEFAULT_WORKBENCH_STYLE_ID: WorkbenchStylePresetId = 'minimal-studio';

export const WORKBENCH_STYLE_PRESETS: ReadonlyArray<WorkbenchStylePreset> = [
  {
    id: 'minimal-studio',
    labelKey: 'workbench.hero.styles.minimalStudio',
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
    swatches: ['#3b82f6', '#8b5cf6', '#e0f2fe'],
    systemDirective: [
      '[Selected Site Visual Style: Glass Aura / 流光玻璃]',
      '- Aesthetic: Flagship translucent frosted-glass layering with a luminous multi-stop hero/spotlight banner (soft blue-indigo-cyan ambient glow), frosted inset metric capsules (`backdrop-blur-md`, translucent inner highlight borders), and smooth rounded-2xl geometry.',
      '- Restraint: Keep body copy crisp and readable (`foreground` / `muted-foreground`) while elevating featured summary panels and charts with refined depth and subtle luminance.',
    ].join('\n'),
  },
  {
    id: 'seed-mono',
    labelKey: 'workbench.hero.styles.seedMono',
    swatches: ['#ffffff', '#171717', '#e5e7eb'],
    systemDirective: [
      '[Selected Site Visual Style: Pure Monochrome / 纯净素雅]',
      '- Aesthetic: Native MotusAI Seed / Vercel / Notion monochrome efficiency — pure white canvas, #fafafa subtle panels, crisp 1px neutral hairline borders, and charcoal-black (#171717) primary actions with zero decorative color noise.',
      '- Hierarchy: Establish order strictly through whitespace, typography weights, tabular numbers (`tabular-nums`), hairline table dividers, and restrained neutral status pills (reserve semantic color solely for genuine alerts/trends).',
    ].join('\n'),
  },
  {
    id: 'sage-clarity',
    labelKey: 'workbench.hero.styles.sageClarity',
    swatches: ['#f4f9f7', '#0d7377', '#10b981'],
    systemDirective: [
      '[Selected Site Visual Style: Sage Clarity / 清雅青翠]',
      '- Aesthetic: Calm modern operational monitor — ultra-light mist canvas (`#f4f9f7` / `#ffffff` cards), crisp hairline borders, and refined teal/sage-emerald accents (`#0d7377`, `#10b981`) harmonizing with Seed’s entity pills for key metrics, health badges, progress bars, and trend lines.',
      '- Balance: Keep typography dark neutral (`foreground` / `muted-foreground`) and use airy breathing room so metrics, health status, and line charts feel crisp and refreshing.',
    ].join('\n'),
  },
  {
    id: 'slate-precision',
    labelKey: 'workbench.hero.styles.slatePrecision',
    swatches: ['#f1f5f9', '#2563eb', '#334155'],
    systemDirective: [
      '[Selected Site Visual Style: Slate Precision / 精密分析]',
      '- Aesthetic: Bright high-density Stripe / Linear analytical workbench — cool slate-tinted canvas (`#f1f5f9`), crisp pure-white modular containers, compact 3–4 column KPI strips with delta tags, steel-blue & indigo multi-series charts (`#2563eb`, `#4f46e5`), and tightly aligned filterable data tables.',
      '- Precision: Prioritize scannable numeric alignment (`font-semibold tabular-nums`), crisp section headers, and structured multi-table analytical clarity on a light, non-glaring surface.',
    ].join('\n'),
  },
];

export function getWorkbenchStylePreset(id: WorkbenchStylePresetId): WorkbenchStylePreset {
  return WORKBENCH_STYLE_PRESETS.find((item) => item.id === id) ?? WORKBENCH_STYLE_PRESETS[0]!;
}
