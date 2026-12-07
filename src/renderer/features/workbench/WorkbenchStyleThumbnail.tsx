import type { SeedClientThemeVariant } from '../../../shared/contracts';
import type { BuiltinWorkbenchStylePresetId } from './workbench-style-presets';

type WorkbenchStyleThumbnailProps = {
  presetId: BuiltinWorkbenchStylePresetId;
};

/**
 * Renders crisp token-driven SVG mini-layout for the Follow Client workbench option so
 * thumbnails automatically adapt to whichever Seed client theme is active.
 */
export function WorkbenchStyleThumbnail({ presetId: _presetId }: WorkbenchStyleThumbnailProps) {
  return (
    <svg viewBox="0 0 160 100" className="block h-full w-full" aria-hidden="true">
      <rect width="160" height="100" style={{ fill: 'var(--seed-canvas-bg, #ffffff)' }} />
      <rect x="0" y="0" width="38" height="100" style={{ fill: 'var(--seed-shell-bg, #f6f6f7)' }} />
      <line x1="38.5" y1="0" x2="38.5" y2="100" style={{ stroke: 'var(--border, #e5e7eb)' }} strokeWidth="1" />
      <circle cx="13" cy="14" r="3.5" style={{ fill: 'var(--seed-accent, #2563eb)' }} />
      <rect x="9" y="26" width="20" height="3" rx="1.5" style={{ fill: 'var(--muted-foreground, #71717a)' }} opacity="0.5" />
      <rect x="9" y="34" width="22" height="3" rx="1.5" style={{ fill: 'var(--muted-foreground, #71717a)' }} opacity="0.35" />

      <rect x="48" y="12" width="48" height="28" rx="5" style={{ fill: 'var(--card, #ffffff)', stroke: 'var(--border, #e5e7eb)' }} strokeWidth="1" />
      <rect x="55" y="19" width="18" height="2.5" rx="1.25" style={{ fill: 'var(--muted-foreground, #71717a)' }} opacity="0.6" />
      <rect x="55" y="25" width="26" height="5" rx="2" style={{ fill: 'var(--foreground, #171717)' }} />

      <rect x="102" y="12" width="48" height="28" rx="5" style={{ fill: 'var(--card, #ffffff)', stroke: 'var(--border, #e5e7eb)' }} strokeWidth="1" />
      <rect x="109" y="19" width="20" height="2.5" rx="1.25" style={{ fill: 'var(--muted-foreground, #71717a)' }} opacity="0.6" />
      <rect x="109" y="25" width="28" height="5" rx="2" style={{ fill: 'var(--seed-accent, #2563eb)' }} />

      <rect x="48" y="48" width="102" height="40" rx="5" style={{ fill: 'var(--card, #ffffff)', stroke: 'var(--border, #e5e7eb)' }} strokeWidth="1" />
      <rect x="56" y="69" width="10" height="11" rx="2" style={{ fill: 'var(--muted, #e4e4e7)' }} />
      <rect x="72" y="63" width="10" height="17" rx="2" style={{ fill: 'var(--seed-accent-soft, #dbeafe)' }} />
      <rect x="88" y="57" width="10" height="23" rx="2" style={{ fill: 'var(--seed-accent, #2563eb)' }} />
      <rect x="104" y="65" width="10" height="15" rx="2" style={{ fill: 'var(--muted, #e4e4e7)' }} />
      <rect x="120" y="61" width="10" height="19" rx="2" style={{ fill: 'var(--seed-accent-soft, #dbeafe)' }} />
    </svg>
  );
}

export function WorkbenchPluginThemeThumbnail({
  variant,
  resolvedTheme = 'light',
}: {
  variant: Pick<SeedClientThemeVariant, 'preview' | 'modes' | 'workbench'>;
  resolvedTheme?: 'light' | 'dark';
}) {
  const mode = variant.modes.length === 1 ? variant.modes[0]! : resolvedTheme;
  const palette = variant.preview?.[mode] ?? variant.preview?.light ?? variant.preview?.dark;
  const bg = palette?.[0] ?? (mode === 'dark' ? '#18181b' : '#f8fafc');
  const surface = palette?.[1] ?? (mode === 'dark' ? '#27272a' : '#ffffff');
  const accent = palette?.[2] ?? '#2563eb';
  const ink = mode === 'dark' ? 'rgba(255,255,255,0.78)' : 'rgba(15,23,42,0.78)';
  const subtleInk = mode === 'dark' ? 'rgba(255,255,255,0.34)' : 'rgba(15,23,42,0.28)';
  const border = mode === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.1)';
  const c1 = variant.workbench?.chartColors?.[0] ?? accent;
  const c2 = variant.workbench?.chartColors?.[1] ?? c1;
  const c3 = variant.workbench?.chartColors?.[2] ?? c2;

  return (
    <svg viewBox="0 0 160 100" className="block h-full w-full" aria-hidden="true">
      <rect width="160" height="100" fill={bg} />
      <rect x="0" y="0" width="160" height="14" fill={surface} />
      <line x1="0" y1="14.5" x2="160" y2="14.5" stroke={border} strokeWidth="1" />
      <circle cx="11" cy="7" r="2.5" fill={accent} />
      <rect x="17" y="5.5" width="24" height="3" rx="1.5" fill={ink} />
      <rect x="126" y="4.5" width="24" height="5" rx="2.5" fill={accent} />

      <rect x="10" y="20" width="67" height="25" rx="5" fill={surface} stroke={border} strokeWidth="1" />
      <rect x="16" y="26" width="20" height="2.4" rx="1.2" fill={subtleInk} />
      <rect x="16" y="32" width="32" height="5" rx="2" fill={ink} />

      <rect x="83" y="20" width="67" height="25" rx="5" fill={surface} stroke={border} strokeWidth="1" />
      <rect x="89" y="26" width="22" height="2.4" rx="1.2" fill={subtleInk} />
      <rect x="89" y="32" width="28" height="5" rx="2" fill={accent} />

      <rect x="10" y="51" width="140" height="39" rx="5" fill={surface} stroke={border} strokeWidth="1" />
      <rect x="20" y="69" width="12" height="13" rx="2" fill={c1} />
      <rect x="40" y="61" width="12" height="21" rx="2" fill={c2} />
      <rect x="60" y="65" width="12" height="17" rx="2" fill={c3} />
      <rect x="80" y="58" width="12" height="24" rx="2" fill={accent} />
      <rect x="100" y="64" width="12" height="18" rx="2" fill={c1} opacity="0.72" />
      <rect x="120" y="60" width="12" height="22" rx="2" fill={c2} opacity="0.82" />
    </svg>
  );
}

/**
 * Renders a 16:10 Seed desktop preview thumbnail for app-scoped theme variants.
 */
export function ClientThemePreviewThumbnail({
  variant,
  resolvedTheme = 'light',
}: {
  variant: Pick<SeedClientThemeVariant, 'preview' | 'modes'>;
  resolvedTheme?: 'light' | 'dark';
}) {
  const mode = variant.modes.length === 1 ? variant.modes[0]! : resolvedTheme;
  const palette = variant.preview?.[mode] ?? variant.preview?.light ?? variant.preview?.dark;
  const shellBg = palette?.[0] ?? (mode === 'dark' ? '#141417' : '#f4f4f6');
  const canvasBg = palette?.[1] ?? (mode === 'dark' ? '#1e1e24' : '#ffffff');
  const accent = palette?.[2] ?? '#007aff';
  const ink = mode === 'dark' ? 'rgba(255,255,255,0.78)' : 'rgba(15,23,42,0.76)';
  const subtleInk = mode === 'dark' ? 'rgba(255,255,255,0.34)' : 'rgba(15,23,42,0.28)';
  const border = mode === 'dark' ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.1)';
  const cardFill = mode === 'dark' ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.03)';

  return (
    <svg viewBox="0 0 160 100" className="block h-full w-full" aria-hidden="true">
      <rect width="160" height="100" fill={shellBg} />
      <circle cx="11" cy="11" r="2.2" fill={subtleInk} />
      <circle cx="18" cy="11" r="2.2" fill={subtleInk} />
      <circle cx="25" cy="11" r="2.2" fill={subtleInk} />
      <rect x="8" y="21" width="26" height="6" rx="3" fill={accent} opacity="0.22" />
      <rect x="12" y="23" width="16" height="2" rx="1" fill={accent} />
      <rect x="10" y="33" width="20" height="2.6" rx="1.3" fill={subtleInk} />
      <rect x="10" y="40" width="22" height="2.6" rx="1.3" fill={subtleInk} />
      <rect x="10" y="47" width="18" height="2.6" rx="1.3" fill={subtleInk} />

      <rect x="42" y="8" width="110" height="84" rx="7" fill={canvasBg} stroke={border} strokeWidth="1" />
      <rect x="52" y="18" width="38" height="4.5" rx="2" fill={ink} />
      <rect x="126" y="17" width="16" height="6" rx="3" fill={accent} />
      <rect x="52" y="30" width="90" height="22" rx="5" fill={cardFill} stroke={border} strokeWidth="0.9" />
      <rect x="58" y="36" width="28" height="3" rx="1.5" fill={ink} opacity="0.8" />
      <rect x="58" y="42" width="52" height="2.4" rx="1.2" fill={subtleInk} />
      <rect x="52" y="57" width="42" height="26" rx="5" fill={cardFill} stroke={border} strokeWidth="0.9" />
      <rect x="58" y="64" width="18" height="3" rx="1.5" fill={accent} />
      <rect x="58" y="71" width="26" height="2.4" rx="1.2" fill={subtleInk} />
      <rect x="100" y="57" width="42" height="26" rx="5" fill={cardFill} stroke={border} strokeWidth="0.9" />
      <rect x="106" y="64" width="22" height="3" rx="1.5" fill={ink} opacity="0.75" />
      <rect x="106" y="71" width="24" height="2.4" rx="1.2" fill={subtleInk} />
    </svg>
  );
}
