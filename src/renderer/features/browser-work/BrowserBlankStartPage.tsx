import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Globe, Play, Search, SquareMousePointer } from 'lucide-react';
import { toast } from '@motus-ai/seed-sdk';
import { Input } from '@motus-ai/seed-sdk/react';
import type { BrowserOmniboxSuggestion, BrowserPlaybookSummary } from '../../../shared/browser-work';
import { getLiquidGlassFloatingStyle, useResolvedGlassAppearance } from '../../components/LiquidGlass';

function SuggestionFavicon({ url }: { url?: string }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (url && failedUrl !== url) {
    return (
      <img
        src={url}
        alt=""
        onError={() => setFailedUrl(url)}
        className="h-4 w-4 shrink-0 rounded-[4px] object-contain"
      />
    );
  }
  return <Globe size={14} strokeWidth={1.8} className="shrink-0 text-muted-foreground/70" aria-hidden="true" />;
}

export function BrowserBlankStartPage({
  playbooks = [],
}: {
  playbooks?: BrowserPlaybookSummary[];
}) {
  const { t } = useTranslation();
  const glassAppearance = useResolvedGlassAppearance();
  const floatingGlassPanelStyle = useMemo(
    () => getLiquidGlassFloatingStyle(glassAppearance, 'panel'),
    [glassAppearance],
  );
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const [suggestions, setSuggestions] = useState<BrowserOmniboxSuggestion[]>([]);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [runningPlaybookId, setRunningPlaybookId] = useState<string | null>(null);
  const [dropdownLayout, setDropdownLayout] = useState<{
    placement: 'bottom' | 'top';
    maxHeight: number;
  }>({ placement: 'bottom', maxHeight: 308 });
  const containerRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<HTMLDivElement>(null);
  const listboxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    void window.motusSeed
      .browserWorkSuggest(query, 8)
      .then((items) => {
        if (cancelled) return;
        setSuggestions(items);
        setActiveIndex(-1);
      })
      .catch(() => {
        if (!cancelled) setSuggestions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [focused, query]);

  const navigateTo = (targetUrl: string) => {
    const target = targetUrl.trim();
    if (!target) return;
    setFocused(false);
    setActiveIndex(-1);
    void window.motusSeed.browserWorkNavigate({ url: target });
  };

  const handleGo = (event: React.FormEvent) => {
    event.preventDefault();
    if (activeIndex >= 0 && suggestions[activeIndex]) {
      navigateTo(suggestions[activeIndex]!.url);
      return;
    }
    navigateTo(query);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (!focused || suggestions.length === 0) {
      if (event.key === 'Escape') {
        setFocused(false);
        inputRef.current?.blur();
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % suggestions.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? suggestions.length - 1 : prev - 1));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      setFocused(false);
      setActiveIndex(-1);
    }
  };

  const showDropdown = focused && suggestions.length > 0;

  const updateDropdownLayout = useCallback(() => {
    const container = containerRef.current;
    const anchor = anchorRef.current;
    if (!container || !anchor) return;
    const cRect = container.getBoundingClientRect();
    const aRect = anchor.getBoundingClientRect();
    const margin = 20;
    const spaceBelow = Math.floor(cRect.bottom - aRect.bottom - margin);
    const spaceAbove = Math.floor(aRect.top - cRect.top - margin);
    const placement: 'bottom' | 'top' =
      spaceBelow < 180 && spaceAbove > spaceBelow ? 'top' : 'bottom';
    const available = placement === 'bottom' ? spaceBelow : spaceAbove;
    const maxHeight = Math.max(108, Math.min(308, available));
    setDropdownLayout((prev) =>
      prev.placement === placement && prev.maxHeight === maxHeight ? prev : { placement, maxHeight },
    );
  }, []);

  useLayoutEffect(() => {
    if (!showDropdown) return;
    updateDropdownLayout();
    const container = containerRef.current;
    const ro = container ? new ResizeObserver(() => updateDropdownLayout()) : null;
    if (container && ro) ro.observe(container);
    window.addEventListener('resize', updateDropdownLayout);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateDropdownLayout);
    };
  }, [showDropdown, suggestions.length, updateDropdownLayout]);

  useEffect(() => {
    if (!showDropdown || activeIndex < 0) return;
    const list = listboxRef.current;
    const activeEl = list?.querySelectorAll<HTMLElement>('[role="option"]')[activeIndex];
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, showDropdown]);

  return (
    <div
      ref={containerRef}
      className="flex h-full w-full flex-col items-center justify-center overflow-hidden px-6 py-10 text-foreground"
    >
      <div className="w-full max-w-[600px] -translate-y-8">
        <div className="mb-6 flex flex-col items-center text-center">
          <div className="mb-3 inline-flex h-11 w-11 items-center justify-center rounded-2xl border border-border/70 bg-muted/60 text-foreground shadow-sm">
            <SquareMousePointer size={20} strokeWidth={1.8} />
          </div>
          <h1 className="text-[20px] font-semibold tracking-tight">
            {t('nav.browserWork', '代劳')}
          </h1>
          <p className="mt-1.5 text-[13.5px] text-muted-foreground">
            {t('browserWork.welcomeSubtitle', '你教一遍，重复操作交给小黑。')}
          </p>
        </div>

        <div ref={anchorRef} className="relative">
          <form
            onSubmit={handleGo}
            className="relative flex w-full items-center"
          >
            <Search
              size={16}
              className="pointer-events-none absolute left-4 shrink-0 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              ref={inputRef}
              type="text"
              value={query}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="输入网址（如 oa.company.com）或直接搜索..."
              className="h-11 rounded-full border-input/80 pl-10 pr-4 text-[13.5px] shadow-none"
            />
          </form>

          {showDropdown && (
            <div
              onMouseDown={(e) => e.preventDefault()}
              style={floatingGlassPanelStyle}
              className={`absolute right-0 left-0 z-20 overflow-hidden rounded-[14px] text-popover-foreground ${
                dropdownLayout.placement === 'top' ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
              }`}
            >
              <div
                ref={listboxRef}
                role="listbox"
                aria-label="浏览记录与快捷建议"
                style={{ maxHeight: dropdownLayout.maxHeight }}
                className="space-y-0.5 overflow-y-auto overscroll-contain p-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {suggestions.map((item, idx) => (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={idx === activeIndex}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => navigateTo(item.url)}
                    className={`flex min-h-8 w-full cursor-pointer items-center gap-2.5 rounded-[9px] px-2.5 py-1.5 text-left text-[13px] leading-5 transition-colors outline-none select-none ${
                      idx === activeIndex
                        ? 'bg-black/[0.055] dark:bg-white/[0.10]'
                        : 'hover:bg-black/[0.055] dark:hover:bg-white/[0.10]'
                    }`}
                  >
                    <SuggestionFavicon url={item.faviconUrl} />
                    <span className="flex min-w-0 flex-1 items-baseline gap-1.5 overflow-hidden whitespace-nowrap">
                      <span className="max-w-[58%] shrink-0 truncate font-normal text-foreground">
                        {item.title}
                      </span>
                      <span className="shrink-0 text-muted-foreground/55">—</span>
                      <span className="min-w-0 flex-1 truncate text-muted-foreground/75">
                        {item.displayUrl}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Clean Saved Playbooks Quick Launch Strip — shown only after the user has recorded at least one playbook */}
        {playbooks.length > 0 && (
          <div className="mt-5 flex flex-col items-center gap-2">
            <span className="text-[11.5px] text-muted-foreground/80">一键运行已录制的代劳剧本</span>
            <div className="flex flex-wrap items-center justify-center gap-2">
              {playbooks.slice(0, 6).map((pb) => {
                const host = (() => {
                  try {
                    return new URL(pb.site_origin).host || pb.site_origin;
                  } catch {
                    return pb.site_origin;
                  }
                })();
                const needsInput = pb.inputs.some((p) => !p.default);
                const busy = runningPlaybookId === pb.id;
                return (
                  <button
                    key={pb.id}
                    type="button"
                    disabled={Boolean(runningPlaybookId)}
                    title={pb.description || `${pb.name} · ${host}`}
                    onClick={(e) => {
                      if (needsInput) {
                        const rect = e.currentTarget.getBoundingClientRect();
                        void window.motusSeed.browserWorkOpenPopover('playbooks', {
                          x: Math.round(rect.left),
                          y: Math.round(rect.top),
                          width: Math.round(rect.width),
                          height: Math.round(rect.height),
                        });
                        return;
                      }
                      setRunningPlaybookId(pb.id);
                      void window.motusSeed
                        .browserWorkPlaybookRun({ playbookId: pb.id })
                        .then((res) => {
                          if (res.ok) {
                            toast.success(`代劳剧本「${pb.name}」执行完成`);
                          } else {
                            toast.error(res.error || `代劳剧本「${pb.name}」执行未完成`);
                          }
                        })
                        .catch((err) => {
                          toast.error(err instanceof Error ? err.message : '运行代劳剧本失败');
                        })
                        .finally(() => setRunningPlaybookId(null));
                    }}
                    className="inline-flex h-8 max-w-[220px] cursor-pointer items-center gap-1.5 rounded-full border border-border/75 bg-background px-3 text-[12.5px] font-medium text-foreground/85 transition-colors hover:border-foreground/30 hover:bg-muted/60 hover:text-foreground disabled:opacity-55"
                  >
                    <Play size={11} strokeWidth={2.2} className="shrink-0 fill-current text-foreground/70" />
                    <span className="truncate">{busy ? '正在启动…' : pb.name}</span>
                    {host && (
                      <span className="hidden shrink-0 text-[11px] font-normal text-muted-foreground sm:inline">
                        {host}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
