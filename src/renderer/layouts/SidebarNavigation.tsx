import {
  ChevronDown,
  ChevronRight,
  Circle,
  CirclePlus,
  FolderPlus,
  Import,
  Search,
  X,
  icons,
} from 'lucide-react';
import { toast } from '@motus-ai/seed-sdk';
import { ThemedIcon, Tooltip } from '@motus-ai/seed-sdk/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type DragEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { cx, type View } from '../lib/display';
import { pluginSidebar, type PluginSidebarEntry } from '../features/plugins/plugin-sidebar';
import {
  findSeedAppFileInList,
  isFileDragEvent,
  resolveLocalFilePath,
} from '../features/workbench/workbench-attachments';
import { workbenchSidebar } from '../features/workbench/workbench-sidebar-store';
import { WorkbenchSidebarTree } from '../features/workbench/WorkbenchSidebarTree';
import {
  buildWorkbenchSidebarTree,
  computeWorkbenchDropReorder,
  type WorkbenchDragItem,
  type WorkbenchReorderResult,
  type WorkbenchSortMode,
} from '../../shared/workbench-tree';
import { NavigationCount } from '../components/NavigationCount';
import { OverflowFadeLabel } from '../components/OverflowFadeLabel';
import { SidebarIconPop, SidebarPrimaryNavIcon, SidebarWorkbenchDefaultIcon } from './SidebarNavIcons';

const WORKBENCH_SIDEBAR_SKELETON_WIDTHS = ['w-28', 'w-20', 'w-24', 'w-32', 'w-[84px]'] as const;

export function SidebarEntryIcon({
  name,
  sources,
  size = 16,
  active = false,
}: {
  name?: string;
  sources?: PluginSidebarEntry['iconSources'];
  size?: 15 | 16;
  active?: boolean;
}) {
  if (sources) {
    return (
      <SidebarIconPop active={active}>
        <ThemedIcon
          iconDataUrl={sources.light}
          iconDarkDataUrl={sources.dark}
          className={size === 15 ? 'h-[15px] w-[15px]' : 'h-4 w-4'}
        />
      </SidebarIconPop>
    );
  }
  const key = name?.replace(/(^|-)([a-z0-9])/g, (_match, _dash: string, char: string) => char.toUpperCase());
  const Icon = key ? (icons[key as keyof typeof icons] ?? Circle) : Circle;
  return (
    <SidebarIconPop active={active}>
      <Icon
        size={size}
        strokeWidth={active ? 2.05 : 1.8}
        aria-hidden="true"
        className="shrink-0 transition-[stroke-width] duration-150"
      />
    </SidebarIconPop>
  );
}

function SidebarNavigationLabel({ title }: { title: string }) {
  return <OverflowFadeLabel text={title} className="flex-1" />;
}

export function SidebarNavigation({
  view,
  selectedKey,
  activeOrganizationId = null,
  workbenchLoading = false,
  xiaoheiEnabled = true,
  meetingEnabled = true,
  workmateEnabled = true,
  delegateEnabled = true,
  meetingLive = null,
  onNavigate,
  onOpenPlugin,
}: {
  view: View;
  selectedKey?: string;
  activeOrganizationId?: string | null;
  workbenchLoading?: boolean;
  xiaoheiEnabled?: boolean;
  meetingEnabled?: boolean;
  workmateEnabled?: boolean;
  delegateEnabled?: boolean;
  meetingLive?: { status: 'recording' | 'paused'; durationMs: number } | null;
  onNavigate(view: Exclude<View, 'plugin-view'>): void;
  onOpenPlugin(entry: PluginSidebarEntry): void;
}) {
  const { t, i18n } = useTranslation();
  const entries = useSyncExternalStore(pluginSidebar.subscribe, pluginSidebar.snapshot);
  const workbenchState = useSyncExternalStore(workbenchSidebar.subscribe, workbenchSidebar.snapshot);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<WorkbenchSortMode>(() => workbenchSidebar.readSortMode());
  const [collapsedFolderIds, setCollapsedFolderIds] = useState<ReadonlySet<string>>(
    () => new Set(workbenchSidebar.readCollapsedFolderIds()),
  );
  const [newFolderDraft, setNewFolderDraft] = useState<{ parentId: string | null } | null>(null);
  const [dragItem, setDragItem] = useState<WorkbenchDragItem | null>(null);
  const [rootDropActive, setRootDropActive] = useState(false);
  const [fileDropActive, setFileDropActive] = useState(false);
  const [workmateBadgeCount, setWorkmateBadgeCount] = useState(0);
  const [browserWorkStatus, setBrowserWorkStatus] = useState<'idle' | 'running' | 'handover' | 'recording'>('idle');
  const [isScrolled, setIsScrolled] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrollContainerRef = useRef<HTMLDivElement>(null);

  const syncScrollState = useCallback(() => {
    const el = scrollContainerRef.current;
    setIsScrolled(Boolean(el && el.scrollTop > 0));
  }, []);

  useEffect(() => {
    syncScrollState();
    const el = scrollContainerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncScrollState);
    observer.observe(el);
    if (el.firstElementChild) observer.observe(el.firstElementChild);
    return () => observer.disconnect();
  }, [syncScrollState, workbenchState.scopeKey, searchQuery, workbenchState.apps.length, workbenchState.folders.length]);

  useEffect(() => {
    setBrowserWorkStatus('idle');
    if (!delegateEnabled) return;
    if (!window.motusSeed?.browserWorkGetState || !window.motusSeed?.subscribe) return;
    let active = true;
    const applyState = (s?: { mode?: string; handover?: unknown; agentActivity?: { status?: string } } | null) => {
      if (!active || !s) return;
      if (s.handover || s.mode === 'waiting_user') {
        setBrowserWorkStatus('handover');
      } else if (s.mode === 'recording') {
        setBrowserWorkStatus('recording');
      } else if (s.agentActivity?.status === 'running' || s.mode === 'agent_driving') {
        setBrowserWorkStatus('running');
      } else {
        setBrowserWorkStatus('idle');
      }
    };
    void window.motusSeed.browserWorkGetState().then(applyState).catch(() => undefined);
    const unsub = window.motusSeed.subscribe((ev) => {
      if (ev.type === 'browser_work.changed') {
        applyState(ev.state);
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, [delegateEnabled]);

  useEffect(() => {
    // Immediately clear previous organization's badge when switching orgs or disabling Workmate
    setWorkmateBadgeCount(0);
    if (!workmateEnabled) {
      return;
    }
    if (!window.motusSeed?.workmateListRooms || !window.motusSeed?.subscribe) return;
    let active = true;
    const loadWorkmateBadge = async () => {
      try {
        const rooms = await window.motusSeed.workmateListRooms({ scope: 'all' });
        if (!active || !Array.isArray(rooms)) return;
        const total = rooms.reduce((acc, r) => acc + r.unread_count + r.pending_receipt_count, 0);
        setWorkmateBadgeCount(total);
      } catch {
        // Ignore offline/signed-out badge failure
      }
    };
    void loadWorkmateBadge();
    const unsub = window.motusSeed.subscribe((event) => {
      if (event.type === 'workmate.changed') {
        void loadWorkmateBadge();
      }
    });
    return () => {
      active = false;
      unsub();
    };
  }, [workmateEnabled, activeOrganizationId]);

  useEffect(() => {
    if (workbenchLoading) {
      setFileDropActive(false);
    }
  }, [workbenchLoading]);

  useEffect(() => {
    if (!fileDropActive) return;
    const clearFileDrop = () => setFileDropActive(false);
    window.addEventListener('dragend', clearFileDrop);
    window.addEventListener('blur', clearFileDrop);
    return () => {
      window.removeEventListener('dragend', clearFileDrop);
      window.removeEventListener('blur', clearFileDrop);
    };
  }, [fileDropActive]);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    setSortMode(workbenchSidebar.readSortMode());
    setCollapsedFolderIds(new Set(workbenchSidebar.readCollapsedFolderIds()));
    setSearchQuery('');
    setSearchOpen(false);
    setNewFolderDraft(null);
  }, [workbenchState.scopeKey]);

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

  const workbenchTree = useMemo(
    () =>
      buildWorkbenchSidebarTree({
        folders: workbenchState.folders,
        apps: workbenchState.apps,
        sortMode,
        searchQuery,
        locale: i18n.language,
      }),
    [i18n.language, searchQuery, sortMode, workbenchState.apps, workbenchState.folders],
  );

  const handleToggleFolderCollapse = useCallback((folderId: string) => {
    setCollapsedFolderIds((prev) => {
      const next = new Set(prev);
      if (next.has(folderId)) next.delete(folderId);
      else next.add(folderId);
      workbenchSidebar.writeCollapsedFolderIds(next);
      return next;
    });
  }, []);

  const handleExpandFolder = useCallback((folderId: string) => {
    setCollapsedFolderIds((prev) => {
      if (!prev.has(folderId)) return prev;
      const next = new Set(prev);
      next.delete(folderId);
      workbenchSidebar.writeCollapsedFolderIds(next);
      return next;
    });
  }, []);

  const handleCommitNewFolder = useCallback(
    (name: string, parentId: string | null) => {
      setNewFolderDraft(null);
      if (parentId) handleExpandFolder(parentId);
      void workbenchSidebar.createFolder(name, parentId).catch(() => undefined);
    },
    [handleExpandFolder],
  );

  const handleReorderTree = useCallback(
    (result: WorkbenchReorderResult) => {
      if (result.expandFolderId) {
        handleExpandFolder(result.expandFolderId);
      }
      if (result.switchToManual) {
        setSortMode('manual');
        workbenchSidebar.writeSortMode('manual');
      }
      void workbenchSidebar
        .reorderTree({ folderUpdates: result.folderUpdates, appUpdates: result.appUpdates })
        .catch(() => undefined);
    },
    [handleExpandFolder],
  );

  const canDropToRoot = Boolean(
    dragItem &&
      ((dragItem.kind === 'app' && workbenchState.apps.find((a) => a.id === dragItem.id)?.folderId) ||
        (dragItem.kind === 'folder' && workbenchState.folders.find((f) => f.id === dragItem.id)?.parentId)),
  );

  const isExternalFileDrag = (event: DragEvent<HTMLElement>) =>
    !dragItem && !workbenchLoading && isFileDragEvent(event.dataTransfer);

  const handleWorkbenchSectionDragEnter = (event: DragEvent<HTMLElement>) => {
    if (!isExternalFileDrag(event)) return;
    event.preventDefault();
    setFileDropActive(true);
  };

  const handleWorkbenchSectionDragOver = (event: DragEvent<HTMLElement>) => {
    if (!isExternalFileDrag(event)) return;
    event.preventDefault();
    if (event.dataTransfer) {
      event.dataTransfer.dropEffect = 'copy';
    }
    setFileDropActive(true);
  };

  const handleWorkbenchSectionDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setFileDropActive(false);
    }
  };

  const handleWorkbenchSectionDrop = (event: DragEvent<HTMLElement>) => {
    if (!isExternalFileDrag(event)) return;
    event.preventDefault();
    event.stopPropagation();
    setFileDropActive(false);
    const seedAppFile = findSeedAppFileInList(event.dataTransfer?.files);
    if (!seedAppFile) {
      toast.warning(t('nav.importWorkbenchAppDropInvalid'));
      return;
    }
    const archivePath = resolveLocalFilePath(seedAppFile);
    if (!archivePath) {
      toast.error(
        t('workbench.attachment.missingLocalPath', {
          name: seedAppFile.name,
          defaultValue: `未能获取「${seedAppFile.name}」的本地文件路径，请从本地磁盘拖入或选择该文件。`,
        }),
      );
      return;
    }
    onNavigate('workbench');
    workbenchSidebar.dispatchAction({ type: 'import', archivePath });
  };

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
                active
                  ? 'text-foreground/88 dark:text-foreground/90'
                  : 'text-foreground/55 group-hover/nav:text-foreground/80',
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

  const pluginNode = (entry: PluginSidebarEntry, depth: number): ReactNode => {
    const entryActive = view === 'plugin-view' && entry.key === selectedKey;
    return node(
      entry.key,
      entry.title,
      <SidebarEntryIcon name={entry.icon} sources={entry.iconSources} active={entryActive} />,
      entryActive,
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
  };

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
  const hasPinnedPrimaryNav = xiaoheiEnabled || meetingEnabled || workmateEnabled || delegateEnabled;
  const hasVisibleTreeContent =
    workbenchTree.pinnedApps.length > 0 ||
    workbenchTree.rootFolders.length > 0 ||
    workbenchTree.rootApps.length > 0 ||
    Boolean(newFolderDraft);

  return (
    <nav
      className="-ml-3 -mr-2.5 flex min-h-0 flex-1 flex-col overflow-hidden [&_svg.lucide-message-circle]:scale-95"
      aria-label={t('nav.mainNavigation')}
    >
      {/* Partial Sticky Header: Core AI Spaces (Xiaohei, Meeting, Workmate, Delegate) stay pinned on scroll */}
      {hasPinnedPrimaryNav && (
        <div
          data-slot="sidebar-pinned-nav"
          data-scrolled={isScrolled ? 'true' : 'false'}
          className="relative shrink-0 pb-0.5 pl-1.5 pr-1"
        >
          <ul className="m-0 grid gap-0.5 p-0">
            {xiaoheiEnabled && (
              <li className="min-w-0 list-none">
                <button
                  type="button"
                  onClick={() => onNavigate('home')}
                  aria-current={view === 'home' ? 'page' : undefined}
                  className={cx(
                    'group/home flex h-8 w-full min-w-0 items-center gap-2.5 rounded-[10px] px-3 text-left text-[13.5px] transition-colors focus-visible:outline-none',
                    view === 'home'
                      ? 'bg-[var(--sidebar-item-active)] font-medium text-foreground'
                      : 'text-foreground/82 hover:bg-[var(--sidebar-item-active)] hover:text-foreground dark:text-foreground/85',
                  )}
                >
                  <span
                    className={cx(
                      'inline-flex shrink-0 items-center transition-colors',
                      view === 'home'
                        ? 'text-foreground/88 dark:text-foreground/90'
                        : 'text-foreground/55 group-hover/home:text-foreground/80',
                    )}
                  >
                    <SidebarPrimaryNavIcon kind="home" active={view === 'home'} />
                  </span>
                  <span className="truncate">{t('nav.home')}</span>
                </button>
              </li>
            )}
            {meetingEnabled && (
              <li className="min-w-0 list-none">
                <button
                  type="button"
                  onClick={() => onNavigate('meeting')}
                  aria-current={view === 'meeting' ? 'page' : undefined}
                  className={cx(
                    'group/meeting flex h-8 w-full min-w-0 items-center gap-2.5 rounded-[10px] px-3 text-left text-[13.5px] transition-colors focus-visible:outline-none',
                    view === 'meeting'
                      ? 'bg-[var(--sidebar-item-active)] font-medium text-foreground'
                      : 'text-foreground/82 hover:bg-[var(--sidebar-item-active)] hover:text-foreground dark:text-foreground/85',
                  )}
                >
                  <span
                    className={cx(
                      'inline-flex shrink-0 items-center transition-colors',
                      meetingLive
                        ? 'text-blue-600 dark:text-blue-400'
                        : view === 'meeting'
                          ? 'text-foreground/88 dark:text-foreground/90'
                          : 'text-foreground/55 group-hover/meeting:text-foreground/80',
                    )}
                  >
                    <SidebarPrimaryNavIcon kind="meeting" active={view === 'meeting'} />
                  </span>
                  <span className="flex-1 truncate">{t('nav.meeting')}</span>
                  {meetingLive && (
                    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-blue-500/12 px-1.5 py-0.5 font-mono text-[10.5px] font-medium text-blue-600 dark:bg-blue-400/15 dark:text-blue-400">
                      <span
                        className={cx(
                          'h-1.5 w-1.5 rounded-full bg-blue-500',
                          meetingLive.status === 'recording' && 'animate-pulse',
                        )}
                      />
                      {`${String(Math.floor(meetingLive.durationMs / 60_000)).padStart(2, '0')}:${String(Math.floor((meetingLive.durationMs % 60_000) / 1000)).padStart(2, '0')}`}
                    </span>
                  )}
                </button>
              </li>
            )}
            {workmateEnabled && (
              <li className="min-w-0 list-none">
                <button
                  type="button"
                  onClick={() => onNavigate('workmate')}
                  aria-current={view === 'workmate' ? 'page' : undefined}
                  className={cx(
                    'group/workmate flex h-8 w-full min-w-0 items-center gap-2.5 rounded-[10px] px-3 text-left text-[13.5px] transition-colors focus-visible:outline-none',
                    view === 'workmate'
                      ? 'bg-[var(--sidebar-item-active)] font-medium text-foreground'
                      : 'text-foreground/82 hover:bg-[var(--sidebar-item-active)] hover:text-foreground dark:text-foreground/85',
                  )}
                >
                  <span
                    className={cx(
                      'inline-flex shrink-0 items-center transition-colors',
                      view === 'workmate'
                        ? 'text-foreground/88 dark:text-foreground/90'
                        : 'text-foreground/55 group-hover/workmate:text-foreground/80',
                    )}
                  >
                    <SidebarPrimaryNavIcon kind="workmate" active={view === 'workmate'} />
                  </span>
                  <span className="flex-1 truncate">{t('nav.workmate')}</span>
                  {workmateBadgeCount > 0 && (
                    <span className="inline-flex min-w-[18px] shrink-0 items-center justify-center rounded-full bg-amber-500/18 px-1.5 py-0.5 text-[10.5px] font-semibold text-amber-700 dark:bg-amber-400/20 dark:text-amber-300">
                      {workmateBadgeCount > 99 ? '99+' : workmateBadgeCount}
                    </span>
                  )}
                </button>
              </li>
            )}
            {delegateEnabled && (
              <li className="min-w-0 list-none">
                <button
                  type="button"
                  onClick={() => onNavigate('browser-work')}
                  aria-current={view === 'browser-work' ? 'page' : undefined}
                  className={cx(
                    'group/browser flex h-8 w-full min-w-0 items-center gap-2.5 rounded-[10px] px-3 text-left text-[13.5px] transition-colors focus-visible:outline-none',
                    view === 'browser-work'
                      ? 'bg-[var(--sidebar-item-active)] font-medium text-foreground'
                      : 'text-foreground/82 hover:bg-[var(--sidebar-item-active)] hover:text-foreground dark:text-foreground/85',
                  )}
                >
                  <span
                    className={cx(
                      'inline-flex shrink-0 items-center transition-colors',
                      view === 'browser-work'
                        ? 'text-foreground/88 dark:text-foreground/90'
                        : 'text-foreground/55 group-hover/browser:text-foreground/80',
                    )}
                  >
                    <SidebarPrimaryNavIcon kind="browser-work" active={view === 'browser-work'} />
                  </span>
                  <span className="flex-1 truncate">{t('nav.browserWork')}</span>
                  {browserWorkStatus === 'handover' && (
                    <span className="inline-flex shrink-0 items-center rounded-full bg-amber-500/18 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:bg-amber-400/20 dark:text-amber-300">
                      {t('browserWork.sidebar.handoverBadge')}
                    </span>
                  )}
                  {browserWorkStatus === 'recording' && (
                    <span
                      aria-label={t('browserWork.sidebar.recordingTitle')}
                      className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-red-500"
                    />
                  )}
                  {browserWorkStatus === 'running' && view !== 'browser-work' && (
                    <span
                      aria-label={t('browserWork.sidebar.runningTitle')}
                      className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[#007aff] dark:bg-[#0a84ff]"
                    />
                  )}
                </button>
              </li>
            )}
          </ul>
          <div
            aria-hidden="true"
            data-slot="sidebar-scroll-divider"
            className={cx(
              'pointer-events-none absolute right-2.5 bottom-0 left-3 h-px rounded-full bg-[var(--seed-canvas-border)] transition-opacity duration-150',
              isScrolled ? 'opacity-100' : 'opacity-0',
            )}
          />
        </div>
      )}

      {/* Scrollable Region: Plugins, Tips, Top-Level Plugin Items & Workbench Apps */}
      <div
        ref={scrollContainerRef}
        data-slot="workbench-apps-scroll"
        onScroll={syncScrollState}
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain pl-1.5 pr-1 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="flex min-h-full flex-col">
          <ul className="m-0 grid shrink-0 gap-0.5 p-0">
            {builtin('plugins', <SidebarPrimaryNavIcon kind="plugins" active={view === 'plugins'} />)}
            {builtin('experience-tips', <SidebarPrimaryNavIcon kind="experience-tips" active={view === 'experience-tips'} />)}
            {topLevelPluginEntries.map((entry) => pluginNode(entry, 0))}
          </ul>

          {/* Workbench Apps Section: Header + Search + Tree (also accepts external .seedapp drops) */}
          <div
            data-slot="workbench-sidebar-dropzone"
            onDragEnter={handleWorkbenchSectionDragEnter}
            onDragOver={handleWorkbenchSectionDragOver}
            onDragLeave={handleWorkbenchSectionDragLeave}
            onDrop={handleWorkbenchSectionDrop}
            className="relative mt-3 flex flex-1 flex-col"
          >
        {fileDropActive && !workbenchLoading && (
          <div
            data-slot="workbench-sidebar-drop-overlay"
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-[#007aff]/50 bg-background/85 px-3 text-center backdrop-blur-[2px] dark:border-[#0a84ff]/55"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-full border border-[#007aff]/25 bg-[#007aff]/10 text-[#007aff] dark:border-[#0a84ff]/30 dark:text-[#4da3ff]">
              <Import size={16} strokeWidth={1.8} aria-hidden="true" />
            </div>
            <p className="m-0 text-[12.5px] font-medium text-foreground">{t('nav.importWorkbenchAppDropTitle')}</p>
            <p className="m-0 text-[11px] text-muted-foreground">{t('nav.importWorkbenchAppDropHint')}</p>
          </div>
        )}
        {/* Sticky Workbench Section Header + Inline Search */}
        <div
          data-slot="workbench-section-sticky-header"
          className="sticky top-0 z-[15] shrink-0 bg-[var(--seed-shell-bg)] pt-2 pb-1.5"
        >
          {/* Workbench Apps Section Header: Workspace + New / Search / New Folder / Import icons */}
          <div
            onDragOver={(event) => {
              if (!canDropToRoot) return;
              event.preventDefault();
              setRootDropActive(true);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setRootDropActive(false);
              }
            }}
            onDrop={(event) => {
              if (!dragItem || !canDropToRoot) return;
              const result = computeWorkbenchDropReorder({
                folders: workbenchState.folders,
                apps: workbenchState.apps,
                dragged: dragItem,
                target: { kind: 'root' },
                sortMode,
                locale: i18n.language,
              });
              if (!result) return;
              event.preventDefault();
              handleReorderTree(result);
              setRootDropActive(false);
              setDragItem(null);
            }}
            className={cx(
              'flex shrink-0 items-center justify-between rounded-lg px-3 transition-colors',
              canDropToRoot && rootDropActive && 'bg-[#007aff]/10 text-[#007aff] dark:bg-[#0a84ff]/15 dark:text-[#0a84ff]',
            )}
          >
            <span className="truncate text-[12px] font-medium text-muted-foreground">{t('nav.workbench')}</span>
            <div className="flex shrink-0 items-center gap-0.5">
              <Tooltip content={t('nav.newWorkbench')}>
                <button
                  type="button"
                  disabled={workbenchLoading}
                  aria-label={t('nav.newWorkbench')}
                  aria-current={newWorkbenchActive ? 'page' : undefined}
                  onClick={handleNewWorkbench}
                  className={cx(
                    'grid h-6 w-6 place-items-center rounded-md transition-colors focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40',
                    newWorkbenchActive
                      ? 'bg-[var(--sidebar-item-active)] text-foreground'
                      : 'text-muted-foreground/75 hover:bg-[var(--sidebar-item-active)] hover:text-foreground',
                  )}
                >
                  <CirclePlus size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </Tooltip>
              <Tooltip content={t('nav.searchWorkbenchApps')}>
                <button
                  type="button"
                  disabled={workbenchLoading}
                  aria-label={t('nav.searchWorkbenchApps')}
                  aria-pressed={searchOpen}
                  onClick={() => {
                    setSearchOpen((prev) => {
                      if (prev) setSearchQuery('');
                      return !prev;
                    });
                  }}
                  className={cx(
                    'grid h-6 w-6 place-items-center rounded-md transition-colors focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40',
                    searchOpen
                      ? 'bg-[var(--sidebar-item-active)] text-foreground'
                      : 'text-muted-foreground/75 hover:bg-[var(--sidebar-item-active)] hover:text-foreground',
                  )}
                >
                  <Search size={13} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </Tooltip>
              <Tooltip content={t('nav.newWorkbenchFolder', '新建文件夹')}>
                <button
                  type="button"
                  disabled={workbenchLoading}
                  aria-label={t('nav.newWorkbenchFolder', '新建文件夹')}
                  onClick={() => setNewFolderDraft({ parentId: null })}
                  className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground/75 transition-colors hover:bg-[var(--sidebar-item-active)] hover:text-foreground focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40"
                >
                  <FolderPlus size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </Tooltip>
              <Tooltip content={t('nav.importWorkbenchApp')}>
                <button
                  type="button"
                  disabled={workbenchLoading}
                  aria-label={t('nav.importWorkbenchApp')}
                  onClick={handleImportWorkbench}
                  className="grid h-6 w-6 place-items-center rounded-md text-muted-foreground/75 transition-colors hover:bg-[var(--sidebar-item-active)] hover:text-foreground focus-visible:outline-none disabled:pointer-events-none disabled:opacity-40"
                >
                  <Import size={14} strokeWidth={1.75} aria-hidden="true" />
                </button>
              </Tooltip>
            </div>
          </div>

          {/* Inline Search Input */}
          {searchOpen && !workbenchLoading && (
            <div className="mt-2 shrink-0 px-1">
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
        </div>

        {/* Workbench Micro-Apps List */}
        <div className="flex-1">
          {workbenchLoading || (!workbenchState.loaded && workbenchState.apps.length === 0) ? (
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
          ) : hasVisibleTreeContent ? (
            <WorkbenchSidebarTree
              tree={workbenchTree}
              folders={workbenchState.folders}
              apps={workbenchState.apps}
              activeAppId={workbenchState.activeAppId}
              creatingNew={workbenchState.creatingNew}
              view={view}
              sortMode={sortMode}
              searchActive={Boolean(searchQuery.trim())}
              mountedAppIds={workbenchState.mountedAppIds}
              backgroundRunAppIds={workbenchState.backgroundRunAppIds}
              runningAppIds={workbenchState.runningAppIds}
              pendingAskAppIds={workbenchState.pendingAskAppIds}
              badgesByAppId={workbenchState.badgesByAppId}
              collapsedFolderIds={collapsedFolderIds}
              newFolderDraft={newFolderDraft}
              dragItem={dragItem}
              rootDropActive={rootDropActive}
              renderAppIcon={(iconName, active) =>
                iconName && iconName !== 'layout-grid' ? (
                  <SidebarEntryIcon name={iconName} size={15} active={Boolean(active)} />
                ) : (
                  <SidebarWorkbenchDefaultIcon active={Boolean(active)} size={15} />
                )
              }
              onSelectApp={handleSelectWorkbenchApp}
              onToggleFolderCollapse={handleToggleFolderCollapse}
              onExpandFolder={handleExpandFolder}
              onCommitNewFolder={handleCommitNewFolder}
              onCancelNewFolder={() => setNewFolderDraft(null)}
              onStartNewSubfolder={(parentId) => setNewFolderDraft({ parentId })}
              onRenameFolder={(folderId, name) => {
                void workbenchSidebar.updateFolder(folderId, { name }).catch(() => undefined);
              }}
              onDeleteFolder={(folderId) => {
                void workbenchSidebar.deleteFolder(folderId).catch(() => undefined);
              }}
              onMoveFolderToRoot={(folderId) => {
                void workbenchSidebar.updateFolder(folderId, { parentId: null }).catch(() => undefined);
              }}
              onMoveAppToFolder={(appId, folderId) => {
                void workbenchSidebar.moveAppToFolder(appId, folderId).catch(() => undefined);
              }}
              onReorder={handleReorderTree}
              onDragItemChange={setDragItem}
              onRootDropActiveChange={setRootDropActive}
            />
          ) : (
            <div className="px-3 py-2 text-[12px] leading-relaxed text-muted-foreground/80">
              {searchQuery.trim() ? t('nav.noMatchingWorkbenchApps') : t('nav.emptyWorkbenchApps')}
            </div>
          )}
        </div>
          </div>
        </div>
      </div>
    </nav>
  );
}
