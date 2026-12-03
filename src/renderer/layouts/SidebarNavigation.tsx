import {
  Blocks,
  BookOpen,
  ChevronDown,
  ChevronRight,
  Circle,
  CirclePlus,
  FolderPlus,
  LayoutGrid,
  Loader2,
  Pin,
  Play,
  RotateCw,
  Search,
  SlidersHorizontal,
  Square,
  X,
  icons,
} from 'lucide-react';
import { ThemedIcon, Tooltip } from '@motus-ai/seed-sdk/react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { cx, type View } from '../lib/display';
import { pluginSidebar, type PluginSidebarEntry } from '../features/plugins/plugin-sidebar';
import { workbenchSidebar } from '../features/workbench/workbench-sidebar-store';
import { NavigationCount } from '../components/NavigationCount';
import { OverflowFadeLabel } from '../components/OverflowFadeLabel';

const WORKBENCH_SIDEBAR_SKELETON_WIDTHS = ['w-28', 'w-20', 'w-24', 'w-32', 'w-[84px]'] as const;

export function SidebarEntryIcon({
  name,
  sources,
  size = 16,
}: {
  name?: string;
  sources?: PluginSidebarEntry['iconSources'];
  size?: 15 | 16;
}) {
  if (sources) {
    return (
      <ThemedIcon
        iconDataUrl={sources.light}
        iconDarkDataUrl={sources.dark}
        className={size === 15 ? 'h-[15px] w-[15px]' : 'h-4 w-4'}
      />
    );
  }
  const key = name?.replace(/(^|-)([a-z])/g, (_match, _dash: string, letter: string) => letter.toUpperCase());
  const Icon = key ? (icons[key as keyof typeof icons] ?? Circle) : Circle;
  return <Icon size={size} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />;
}

function SidebarNavigationLabel({ title }: { title: string }) {
  return <OverflowFadeLabel text={title} className="flex-1" />;
}

export function SidebarNavigation({
  view,
  selectedKey,
  onNavigate,
  onOpenPlugin,
}: {
  view: View;
  selectedKey?: string;
  onNavigate(view: Exclude<View, 'plugin-view'>): void;
  onOpenPlugin(entry: PluginSidebarEntry): void;
}) {
  const { t, i18n } = useTranslation();
  const entries = useSyncExternalStore(pluginSidebar.subscribe, pluginSidebar.snapshot);
  const workbenchState = useSyncExternalStore(workbenchSidebar.subscribe, workbenchSidebar.snapshot);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<'recent' | 'name'>('recent');
  const [contextMenu, setContextMenu] = useState<{ appId: string; x: number; y: number } | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    if (!contextMenu) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (contextMenuRef.current && event.target instanceof Node && contextMenuRef.current.contains(event.target)) {
        return;
      }
      setContextMenu(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setContextMenu(null);
    };
    const handleDismiss = () => setContextMenu(null);
    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('scroll', handleDismiss, true);
    window.addEventListener('blur', handleDismiss);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('scroll', handleDismiss, true);
      window.removeEventListener('blur', handleDismiss);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (view !== 'plugin-view' || !selectedKey) return;
    const ancestors = new Set<string>();
    let entry = entries.find((candidate) => candidate.key === selectedKey);
    while (entry?.parent) {
      const key = 'host' in entry.parent ? 'host:' + entry.parent.host : entry.pluginId + ':' + entry.parent.item;
      ancestors.add(key);
      entry = entries.find((candidate) => candidate.key === key);
    }
    setCollapsed((current) => new Set([...current].filter((key) => !ancestors.has(key))));
  }, [view, selectedKey, entries]);

  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q
      ? workbenchState.apps.filter(
          (app) => app.name.toLowerCase().includes(q) || app.id.toLowerCase().includes(q),
        )
      : [...workbenchState.apps];
    if (sortMode === 'name') {
      list.sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return a.name.localeCompare(b.name, i18n.language);
      });
    } else {
      list.sort((a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        return (b.updatedAt || '').localeCompare(a.updatedAt || '');
      });
    }
    return list;
  }, [i18n.language, searchQuery, sortMode, workbenchState.apps]);

  const node = (
    key: string,
    title: string,
    icon: ReactNode,
    active: boolean,
    children: readonly PluginSidebarEntry[],
    open?: () => void,
    badge?: { count: number; max?: number },
    depth = 0,
  ): ReactNode => {
    const expanded = !collapsed.has(key);
    return (
      <li key={key} className="min-w-0 list-none">
        <div
          className={cx(
            'group/nav flex min-w-0 items-center rounded-[10px] text-[13.5px] transition-colors',
            active
              ? 'bg-[var(--sidebar-item-active)] font-medium text-foreground'
              : 'text-foreground/82 hover:bg-[var(--sidebar-item-active)] hover:text-foreground dark:text-foreground/85',
          )}
        >
          <button
            type="button"
            className="flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-[10px] px-3 text-left focus-visible:outline-none"
            style={depth ? { paddingInlineStart: 12 + depth * 12 } : undefined}
            onClick={open ?? (() => toggle(key))}
            aria-current={active ? 'page' : undefined}
            aria-label={badge ? `${title}, ${badge.count}` : undefined}
            {...(!open ? { 'aria-expanded': expanded } : {})}
          >
            <span
              className={cx(
                'inline-flex shrink-0 items-center transition-colors',
                active ? 'text-foreground' : 'text-foreground/55 group-hover/nav:text-foreground/80',
              )}
            >
              {icon}
            </span>
            <SidebarNavigationLabel title={title} />
            {badge && (
              <NavigationCount>
                {badge.max !== undefined && badge.count > badge.max
                  ? `${badge.max}+`
                  : new Intl.NumberFormat(i18n.language).format(badge.count)}
              </NavigationCount>
            )}
            {!open && children.length > 0 && (expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />)}
          </button>
          {open && children.length > 0 && (
            <button
              type="button"
              className="mr-1 grid h-7 w-6 shrink-0 place-items-center rounded-md focus-visible:outline-none"
              aria-label={t(expanded ? 'nav.collapseSection' : 'nav.expandSection', { name: title })}
              aria-expanded={expanded}
              onClick={() => toggle(key)}
            >
              {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            </button>
          )}
        </div>
        {children.length > 0 && expanded && (
          <ul className="m-0 grid gap-0.5 py-0.5 pl-0">{children.map((child) => pluginNode(child, depth + 1))}</ul>
        )}
      </li>
    );
  };

  const pluginNode = (entry: PluginSidebarEntry, depth: number): ReactNode =>
    node(
      entry.key,
      entry.title,
      <SidebarEntryIcon name={entry.icon} sources={entry.iconSources} />,
      view === 'plugin-view' && entry.key === selectedKey,
      entries.filter(
        (child) =>
          child.pluginId === entry.pluginId && child.parent && 'item' in child.parent && child.parent.item === entry.id,
      ),
      entry.onSelect
        ? () => {
            pluginSidebar.open(entry.key);
          }
        : entry.view
          ? () => {
              onOpenPlugin(entry);
            }
          : undefined,
      entry.badge ? { count: entry.badge, max: 99 } : undefined,
      depth,
    );

  const builtin = (id: 'plugins' | 'experience-tips', icon: ReactNode) =>
    node(
      'host:' + id,
      t('nav.' + id),
      icon,
      view === id,
      entries.filter((entry) => entry.parent && 'host' in entry.parent && entry.parent.host === id),
      () => onNavigate(id),
    );

  // Hoist top-level plugin entries (excluding quick-actions and notifications host slots)
  const topLevelPluginEntries = entries.filter(
    (entry) =>
      !entry.parent ||
      ('host' in entry.parent &&
        entry.parent.host !== 'plugins' &&
        entry.parent.host !== 'experience-tips' &&
        entry.parent.host !== 'quick-actions' &&
        entry.parent.host !== 'notifications'),
  );

  const handleNewWorkbench = () => {
    onNavigate('workbench');
    workbenchSidebar.dispatchAction({ type: 'create' });
  };

  const handleImportWorkbench = () => {
    onNavigate('workbench');
    workbenchSidebar.dispatchAction({ type: 'import' });
  };

  const handleSelectWorkbenchApp = (appId: string) => {
    onNavigate('workbench');
    workbenchSidebar.dispatchAction({ type: 'select', appId });
  };

  const newWorkbenchActive = view === 'workbench' && workbenchState.creatingNew;

  return (
    <nav
      className="-mx-2 flex min-h-0 flex-1 flex-col overflow-hidden px-0.5 [&_svg.lucide-message-circle]:scale-95"
      aria-label={t('nav.mainNavigation')}
    >
      {/* Primary Built-in Nav: New Workbench, Plugins & Tips */}
      <ul className="m-0 grid shrink-0 gap-0.5 p-0">
        <li className="min-w-0 list-none">
          <button
            type="button"
            onClick={handleNewWorkbench}
            aria-current={newWorkbenchActive ? 'page' : undefined}
            className={cx(
              'group/new flex h-8 w-full min-w-0 items-center gap-2.5 rounded-[10px] px-3 text-left text-[13.5px] transition-colors focus-visible:outline-none',
              newWorkbenchActive
                ? 'bg-[var(--sidebar-item-active)] font-medium text-foreground'
                : 'text-foreground/82 hover:bg-[var(--sidebar-item-active)] hover:text-foreground dark:text-foreground/85',
            )}
          >
            <span
              className={cx(
                'inline-flex shrink-0 items-center transition-colors',
                newWorkbenchActive ? 'text-foreground' : 'text-foreground/55 group-hover/new:text-foreground/80',
              )}
            >
              <CirclePlus size={16} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
            </span>
            <span className="truncate">{t('nav.newWorkbench')}</span>
          </button>
        </li>
        {builtin('plugins', <Blocks size={16} strokeWidth={1.8} aria-hidden="true" />)}
        {builtin('experience-tips', <BookOpen size={16} strokeWidth={1.8} aria-hidden="true" />)}
        {topLevelPluginEntries.map((entry) => pluginNode(entry, 0))}
      </ul>

      {/* Workbench Apps Section Header (matches Fig. 2: Workspace + Search / Sort / Import icons) */}
      <div className="mt-5 mb-1.5 flex shrink-0 items-center justify-between px-3">
        <span className="truncate text-[12px] font-medium text-muted-foreground">{t('nav.workbench')}</span>
        <div className="flex shrink-0 items-center gap-0.5">
          <Tooltip content={t('nav.searchWorkbenchApps')}>
            <button
              type="button"
              aria-label={t('nav.searchWorkbenchApps')}
              aria-pressed={searchOpen}
              onClick={() => {
                setSearchOpen((prev) => {
                  if (prev) setSearchQuery('');
                  return !prev;
                });
              }}
              className={cx(
                'grid h-6 w-6 place-items-center rounded-md transition-colors focus-visible:outline-none',
                searchOpen
                  ? 'bg-[var(--sidebar-item-active)] text-foreground'
                  : 'text-muted-foreground/75 hover:bg-[var(--sidebar-item-active)] hover:text-foreground',
              )}
            >
              <Search size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip content={`${t('nav.sortWorkbenchApps')} · ${t(sortMode === 'recent' ? 'nav.sortByRecent' : 'nav.sortByName')}`}>
            <button
              type="button"
              aria-label={t('nav.sortWorkbenchApps')}
              onClick={() => setSortMode((prev) => (prev === 'recent' ? 'name' : 'recent'))}
              className={cx(
                'grid h-6 w-6 place-items-center rounded-md transition-colors focus-visible:outline-none',
                sortMode === 'name'
                  ? 'bg-[var(--sidebar-item-active)] text-foreground'
                  : 'text-muted-foreground/75 hover:bg-[var(--sidebar-item-active)] hover:text-foreground',
              )}
            >
              <SlidersHorizontal size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </Tooltip>
          <Tooltip content={t('nav.importWorkbenchApp')}>
            <button
              type="button"
              aria-label={t('nav.importWorkbenchApp')}
              onClick={handleImportWorkbench}
              className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground/75 transition-colors hover:bg-[var(--sidebar-item-active)] hover:text-foreground focus-visible:outline-none"
            >
              <FolderPlus size={14} strokeWidth={1.75} aria-hidden="true" />
            </button>
          </Tooltip>
        </div>
      </div>

      {/* Inline Search Input */}
      {searchOpen && (
        <div className="mb-2 shrink-0 px-1">
          <div className="flex items-center gap-1.5 rounded-lg border border-border bg-background/80 px-2 py-1">
            <Search size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  setSearchQuery('');
                  setSearchOpen(false);
                }
              }}
              placeholder={t('nav.searchWorkbenchApps')}
              className="min-w-0 flex-1 bg-transparent text-[12px] text-foreground placeholder:text-muted-foreground focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="text-muted-foreground hover:text-foreground"
                aria-label="Clear"
              >
                <X size={12} />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Workbench Micro-Apps List (independently scrollable below fixed nav & header) */}
      <div
        data-slot="workbench-apps-scroll"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2"
      >
        {!workbenchState.loaded && workbenchState.apps.length === 0 ? (
          <div
            role="status"
            aria-busy="true"
            aria-label={t('workbench.loading')}
            data-slot="workbench-sidebar-skeleton"
            className="grid gap-0.5"
          >
            {WORKBENCH_SIDEBAR_SKELETON_WIDTHS.map((widthClass, index) => (
              <div
                key={index}
                aria-hidden="true"
                className="flex h-8 items-center gap-2.5 rounded-[10px] px-3"
              >
                <span
                  className="seed-skeleton-shimmer h-[15px] w-[15px] shrink-0 rounded-[4px]"
                  style={{ '--seed-shimmer-delay': `${index * 65}ms` } as CSSProperties}
                />
                <span
                  className={`seed-skeleton-shimmer h-3 rounded-full ${widthClass}`}
                  style={{ '--seed-shimmer-delay': `${index * 65 + 35}ms` } as CSSProperties}
                />
              </div>
            ))}
          </div>
        ) : filteredApps.length > 0 ? (
          <ul className="m-0 grid gap-0.5 p-0" aria-label={t('nav.workbench')}>
            {filteredApps.map((app) => {
              const active = view === 'workbench' && !workbenchState.creatingNew && workbenchState.activeAppId === app.id;
              const isMounted = workbenchState.mountedAppIds.includes(app.id);
              const running =
                workbenchState.runningAppIds.includes(app.id) ||
                workbenchState.pendingAskAppIds.includes(app.id);
              return (
                <li key={app.id} className="min-w-0 list-none">
                  <button
                    type="button"
                    onClick={() => handleSelectWorkbenchApp(app.id)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      setContextMenu({
                        appId: app.id,
                        x: Math.max(8, Math.min(event.clientX, window.innerWidth - 168)),
                        y: Math.max(8, Math.min(event.clientY, window.innerHeight - 120)),
                      });
                    }}
                    aria-current={active ? 'page' : undefined}
                    className={cx(
                      'group/app flex h-8 w-full min-w-0 items-center gap-2.5 rounded-[10px] px-3 text-left text-[13.5px] transition-colors focus-visible:outline-none',
                      active
                        ? 'bg-[var(--sidebar-item-active)] font-medium text-foreground'
                        : 'text-foreground/82 hover:bg-[var(--sidebar-item-active)] hover:text-foreground dark:text-foreground/85',
                    )}
                  >
                    {running ? (
                      <Loader2 size={15} strokeWidth={2} aria-hidden="true" className="shrink-0 animate-spin text-primary" />
                    ) : (
                      <span
                        data-workbench-running-icon={isMounted ? 'true' : undefined}
                        title={isMounted ? t('workbench.header.running', '运行中') : undefined}
                        className={cx(
                          'inline-flex shrink-0 items-center transition-colors',
                          isMounted
                            ? 'text-[#007aff] dark:text-[#0a84ff]'
                            : active
                              ? 'text-foreground'
                              : 'text-foreground/55 group-hover/app:text-foreground/80',
                        )}
                      >
                        {app.icon && app.icon !== 'layout-grid' ? (
                          <SidebarEntryIcon name={app.icon} size={15} />
                        ) : (
                          <LayoutGrid size={15} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
                        )}
                      </span>
                    )}
                    <SidebarNavigationLabel title={app.name} />
                    {app.pinned && (
                      <Pin
                        size={12}
                        strokeWidth={1.8}
                        aria-label={t('workbench.header.pinnedAria', '已置顶')}
                        className="shrink-0 text-muted-foreground/70"
                      />
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="px-3 py-2 text-[12px] leading-relaxed text-muted-foreground/80">
            {searchQuery.trim() ? t('nav.noMatchingWorkbenchApps') : t('nav.emptyWorkbenchApps')}
          </div>
        )}
      </div>
      {contextMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={contextMenuRef}
            role="menu"
            style={{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }}
            className="fixed z-[80] min-w-[144px] rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg"
          >
            {workbenchState.mountedAppIds.includes(contextMenu.appId) ? (
              <>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const targetId = contextMenu.appId;
                    setContextMenu(null);
                    workbenchSidebar.dispatchAction({ type: 'reload', appId: targetId });
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-foreground transition-colors hover:bg-muted focus-visible:outline-none"
                >
                  <RotateCw size={13.5} strokeWidth={1.8} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                  <span>{t('workbench.header.reload', '重新加载')}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const targetId = contextMenu.appId;
                    setContextMenu(null);
                    workbenchSidebar.dispatchAction({ type: 'stop', appId: targetId });
                  }}
                  className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-destructive transition-colors hover:bg-destructive/10 focus-visible:bg-destructive/10 focus-visible:outline-none"
                >
                  <Square size={13.5} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
                  <span>{t('workbench.header.stop', '停止运行')}</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  const targetId = contextMenu.appId;
                  setContextMenu(null);
                  handleSelectWorkbenchApp(targetId);
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] text-foreground transition-colors hover:bg-muted focus-visible:outline-none"
              >
                <Play size={13.5} strokeWidth={1.8} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                <span>{t('workbench.header.open', '打开')}</span>
              </button>
            )}
          </div>,
          document.body,
        )}
    </nav>
  );
}
