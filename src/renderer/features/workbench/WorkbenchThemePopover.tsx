import { Moon, Palette, Sun } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { cn } from '@motus-ai/seed-sdk/react';
import type { WorkbenchThemeBinding } from '@motus-ai/seed-sdk/workbench/contracts';
import type { SeedInstalledPlugin, SeedLocale } from '../../../shared/contracts';
import { resolveSeedLocalizedText } from '../../../shared/plugin-manifest';
import { LiquidGlassPopover, LiquidGlassSection } from '../../components/LiquidGlass';
import type { WorkbenchPopoverAnchor } from './workbench-sidebar-store';
import {
  WORKBENCH_STYLE_PRESETS,
  collectInstalledWorkbenchThemes,
  workbenchThemeKey,
} from './workbench-style-presets';
import {
  WorkbenchPluginThemeThumbnail,
  WorkbenchStyleThumbnail,
} from './WorkbenchStyleThumbnail';

type WorkbenchThemePopoverProps = {
  open: boolean;
  anchor?: WorkbenchPopoverAnchor | null;
  activeBinding?: WorkbenchThemeBinding | null;
  resolvedTheme?: 'light' | 'dark';
  plugins?: readonly SeedInstalledPlugin[];
  onSelectTheme: (binding: WorkbenchThemeBinding) => void | Promise<void>;
  onBrowseThemes?: () => void;
  onClose: () => void;
};

/**
 * Anchored Liquid Glass floating popover for switching a single workbench app's
 * visual theme with live canvas preview (stays open across selections).
 */
export function WorkbenchThemePopover({
  open,
  anchor,
  activeBinding,
  resolvedTheme = 'light',
  plugins,
  onSelectTheme,
  onBrowseThemes,
  onClose,
}: WorkbenchThemePopoverProps) {
  const { t, i18n } = useTranslation();
  const locale: SeedLocale = (i18n.resolvedLanguage || i18n.language || '').startsWith('en') ? 'en-US' : 'zh-CN';
  const committedKey = workbenchThemeKey(activeBinding);
  const [optimisticKey, setOptimisticKey] = useState<string>(committedKey);

  useEffect(() => {
    setOptimisticKey(committedKey);
  }, [committedKey, open]);

  const installedThemes = collectInstalledWorkbenchThemes(plugins);
  const effectiveActiveKey =
    optimisticKey.startsWith('plugin:') && !installedThemes.some((item) => item.key === optimisticKey)
      ? 'follow-app'
      : optimisticKey;

  const handleSelect = (key: string, binding: WorkbenchThemeBinding) => {
    setOptimisticKey(key);
    void Promise.resolve(onSelectTheme(binding)).catch(() => {
      setOptimisticKey(committedKey);
    });
  };

  const cardButtonClass =
    'group relative flex w-full cursor-pointer flex-col items-center rounded-[10px] text-left transition-opacity duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/40';
  const cardFrameClass = (active: boolean) =>
    cn(
      'relative aspect-[16/10] w-full overflow-hidden rounded-[8px] transition-all duration-150',
      active
        ? 'border border-[#007aff]/75 opacity-100 saturate-100 ring-[2.5px] ring-[#007aff]/14 shadow-[0_2px_6px_-2px_rgba(0,122,255,0.18)] dark:border-[#0a84ff]/80 dark:ring-[#0a84ff]/20'
        : 'border border-black/[0.08] opacity-80 saturate-[0.82] group-hover:border-black/[0.16] group-hover:opacity-100 group-hover:saturate-100 dark:border-white/[0.12] dark:group-hover:border-white/[0.24]',
    );
  const cardLabelClass = (active: boolean) =>
    cn(
      'mt-1.5 block w-full truncate text-center text-[11px] leading-tight transition-colors',
      active ? 'font-medium text-[#007aff] dark:text-[#4da3ff]' : 'text-foreground/80 group-hover:text-foreground',
    );

  return (
    <LiquidGlassPopover
      open={open}
      anchor={anchor}
      align="right"
      width={344}
      radius={12}
      caretWidth={16}
      caretHeight={7}
      caretEdgeClearance={0}
      viewportEdgeInset={6}
      onClose={onClose}
      ariaLabel={t('workbench.header.workbenchThemeTitle', '主题')}
      headerLeft={
        <>
          <Palette size={14} className="shrink-0 text-muted-foreground" />
          <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
            {t('workbench.header.workbenchThemeTitle', '主题')}
          </span>
        </>
      }
      headerRight={
        onBrowseThemes ? (
          <button
            type="button"
            onClick={() => {
              onClose();
              onBrowseThemes();
            }}
            className="cursor-pointer rounded-md px-2 py-0.5 text-[11.5px] font-medium text-[#007aff] transition-colors hover:bg-black/[0.05] dark:text-[#4da3ff] dark:hover:bg-white/[0.08]"
          >
            {t('workbench.header.themeMarket', '主题市场')}
          </button>
        ) : undefined
      }
      bodyClassName="p-3"
    >
      <div className="text-xs">
        <div className="max-h-[min(340px,calc(100vh-150px))] overflow-y-auto p-1 -m-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <div
            role="radiogroup"
            aria-label={t('workbench.header.workbenchThemeTitle', '主题')}
            className="grid grid-cols-3 gap-2.5"
          >
            {WORKBENCH_STYLE_PRESETS.map((preset) => {
              const active = effectiveActiveKey === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => handleSelect(preset.id, { kind: 'follow-app' })}
                  className={cardButtonClass}
                >
                  <div className={cardFrameClass(active)}>
                    <WorkbenchStyleThumbnail presetId={preset.id} />
                  </div>
                  <span className={cardLabelClass(active)}>{t(preset.labelKey)}</span>
                </button>
              );
            })}

            {installedThemes.map((option) => {
              const active = effectiveActiveKey === option.key;
              const label = resolveSeedLocalizedText(option.variant.name, locale);
              const singleMode = option.variant.modes.length === 1 ? option.variant.modes[0] : null;
              return (
                <button
                  key={option.key}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => handleSelect(option.key, option.binding)}
                  className={cardButtonClass}
                >
                  <div className={cardFrameClass(active)}>
                    <WorkbenchPluginThemeThumbnail variant={option.variant} resolvedTheme={resolvedTheme} />
                    {singleMode && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute right-1 bottom-1 flex h-3.5 w-3.5 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-[2px]"
                      >
                        {singleMode === 'dark' ? <Moon size={8} /> : <Sun size={8} />}
                      </span>
                    )}
                  </div>
                  <span className={cardLabelClass(active)}>{label}</span>
                </button>
              );
            })}
          </div>

          {installedThemes.length === 0 && (
            <LiquidGlassSection className="mt-2.5 flex items-center justify-between gap-2 py-2.5 text-[11px] text-muted-foreground">
              <span>{t('workbench.header.workbenchThemeEmpty', '暂未安装工作台主题插件')}</span>
              {onBrowseThemes && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onBrowseThemes();
                  }}
                  className="shrink-0 cursor-pointer font-medium text-[#007aff] hover:underline dark:text-[#4da3ff]"
                >
                  {t('workbench.header.browseWorkbenchThemes', '浏览更多工作台主题')}
                </button>
              )}
            </LiquidGlassSection>
          )}
        </div>
      </div>
    </LiquidGlassPopover>
  );
}
