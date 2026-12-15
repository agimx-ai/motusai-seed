import {
  Check,
  ChevronDown,
  ChevronRight,
  CornerUpLeft,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Loader2,
  Pencil,
  Pin,
  Play,
  Radio,
  RotateCw,
  Square,
  Trash2,
  Users,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type {
  WorkbenchBadgeTone,
  WorkbenchManifestAppEntry,
  WorkbenchManifestFolderEntry,
} from '@motus-ai/seed-sdk/workbench/contracts';
import {
  canCreateSubfolderUnder,
  computeWorkbenchDropReorder,
  type WorkbenchDragItem,
  type WorkbenchDropTarget,
  type WorkbenchReorderResult,
  type WorkbenchSidebarTree as WorkbenchSidebarTreeData,
  type WorkbenchSortMode,
  type WorkbenchTreeFolderNode,
} from '../../../shared/workbench-tree';
import { OverflowFadeLabel } from '../../components/OverflowFadeLabel';
import { cx, type View } from '../../lib/display';
import { isPointInSubmenuCone, type Point2D } from './submenu-safe-cone';
import { workbenchSidebar, type WorkbenchAppBadge } from './workbench-sidebar-store';

const EMPTY_BADGES: Readonly<Record<string, WorkbenchAppBadge>> = {};

const WORKBENCH_BADGE_TONE_CLASS: Record<WorkbenchBadgeTone, string> = {
  danger: 'bg-[#ff3b30] dark:bg-[#ff453a]',
  warning: 'bg-[#ff9500] dark:bg-[#ff9f0a]',
  info: 'bg-info',
};

const WORKBENCH_BADGE_TONE_PRIORITY: Record<WorkbenchBadgeTone, number> = {
  danger: 3,
  warning: 2,
  info: 1,
};

// Match the opaque composite of --sidebar-item-active over --seed-shell-bg so the badge cutout stays seamless on selected/hovered rows.
const WORKBENCH_BADGE_ACTIVE_RING_CLASS =
  '[--workbench-badge-ring:color-mix(in_srgb,var(--seed-shell-bg)_94%,var(--foreground))] dark:[--workbench-badge-ring:color-mix(in_srgb,var(--seed-shell-bg)_92%,var(--foreground))]';

const WORKBENCH_BADGE_HOVER_RING_CLASS =
  'hover:[--workbench-badge-ring:color-mix(in_srgb,var(--seed-shell-bg)_94%,var(--foreground))] dark:hover:[--workbench-badge-ring:color-mix(in_srgb,var(--seed-shell-bg)_92%,var(--foreground))]';

function WorkbenchIconBadge({ badge }: { badge: Pick<WorkbenchAppBadge, 'count' | 'dot' | 'tone'> }) {
  const toneClass = WORKBENCH_BADGE_TONE_CLASS[badge.tone] ?? WORKBENCH_BADGE_TONE_CLASS.info;
  if (badge.count <= 0) {
    if (!badge.dot) return null;
    return (
      <span
        aria-hidden="true"
        data-workbench-badge="dot"
        data-workbench-badge-tone={badge.tone}
        className={cx(
          'pointer-events-none absolute -right-0.5 -top-0.5 size-[7px] rounded-full ring-[1.5px] ring-[var(--workbench-badge-ring,var(--seed-shell-bg))]',
          toneClass,
        )}
      />
    );
  }
  const text = badge.count > 9 ? '9+' : String(badge.count);
  return (
    <span
      aria-hidden="true"
      data-workbench-badge={text}
      data-workbench-badge-tone={badge.tone}
      className={cx(
        'pointer-events-none absolute -right-1.5 -top-1 grid h-[12px] min-w-[12px] place-items-center rounded-full px-[3px] text-[8px] font-semibold leading-none tabular-nums text-white ring-[1.5px] ring-[var(--workbench-badge-ring,var(--seed-shell-bg))]',
        toneClass,
      )}
    >
      {text}
    </span>
  );
}

function aggregateFolderBadge(
  node: WorkbenchTreeFolderNode,
  badgesByAppId: Readonly<Record<string, WorkbenchAppBadge>>,
): Pick<WorkbenchAppBadge, 'count' | 'dot' | 'tone'> | null {
  let count = 0;
  let dot = false;
  let tone: WorkbenchBadgeTone | null = null;

  const merge = (entry: Pick<WorkbenchAppBadge, 'count' | 'dot' | 'tone'> | undefined) => {
    if (!entry) return;
    if (entry.count > 0) count += entry.count;
    else if (entry.dot) dot = true;
    else return;
    if (!tone || WORKBENCH_BADGE_TONE_PRIORITY[entry.tone] > WORKBENCH_BADGE_TONE_PRIORITY[tone]) {
      tone = entry.tone;
    }
  };

  for (const app of node.apps) {
    merge(badgesByAppId[app.id]);
  }
  for (const childFolder of node.childFolders) {
    const childAgg = aggregateFolderBadge(childFolder, badgesByAppId);
    if (childAgg) merge(childAgg);
  }

  if (count <= 0 && !dot) return null;
  return {
    count: Math.min(999, count),
    dot: count > 0 ? false : dot,
    tone: tone ?? 'danger',
  };
}

const TREE_INDENT_BASE = 12;
const TREE_INDENT_STEP = 16;

type ContextMenuState =
  | { kind: 'app'; appId: string; x: number; y: number }
  | { kind: 'folder'; folderId: string; x: number; y: number };

type InlineFolderEditorProps = {
  initialValue: string;
  placeholder?: string;
  depth: number;
  ariaLabel: string;
  onSubmit: (name: string) => void;
  onCancel: () => void;
};

function InlineFolderEditor({
  initialValue,
  placeholder,
  depth,
  ariaLabel,
  onSubmit,
  onCancel,
}: InlineFolderEditorProps) {
  const [value, setValue] = useState(initialValue);
  const inputRef = useRef<HTMLInputElement>(null);
  const settledRef = useRef(false);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    if (initialValue) input.select();
  }, [initialValue]);

  const commit = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    const trimmed = value.trim();
    if (trimmed) onSubmit(trimmed);
    else onCancel();
  };

  const cancel = () => {
    if (settledRef.current) return;
    settledRef.current = true;
    onCancel();
  };

  return (
    <div
      className="flex h-8 min-w-0 items-center gap-2.5 rounded-[10px] bg-[var(--sidebar-item-active)] pr-3"
      style={{ paddingInlineStart: TREE_INDENT_BASE + depth * TREE_INDENT_STEP }}
    >
      <span className="inline-flex size-[18px] shrink-0 items-center justify-center text-foreground/65">
        <Folder size={15} strokeWidth={1.8} aria-hidden="true" />
      </span>
      <input
        ref={inputRef}
        type="text"
        aria-label={ariaLabel}
        value={value}
        placeholder={placeholder}
        maxLength={80}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            commit();
          } else if (e.key === 'Escape') {
            e.preventDefault();
            cancel();
          }
        }}
        onBlur={commit}
        className="h-6 min-w-0 flex-1 rounded-md border border-primary/50 bg-background px-1.5 text-[13px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
      />
    </div>
  );
}

export type WorkbenchSidebarTreeProps = {
  tree: WorkbenchSidebarTreeData;
  folders: readonly WorkbenchManifestFolderEntry[];
  apps: readonly WorkbenchManifestAppEntry[];
  activeAppId: string;
  creatingNew: boolean;
  view: View;
  sortMode: WorkbenchSortMode;
  searchActive: boolean;
  mountedAppIds: readonly string[];
  backgroundRunAppIds?: readonly string[];
  runningAppIds: readonly string[];
  pendingAskAppIds: readonly string[];
  badgesByAppId?: Readonly<Record<string, WorkbenchAppBadge>>;
  collapsedFolderIds: ReadonlySet<string>;
  newFolderDraft: { parentId: string | null } | null;
  dragItem: WorkbenchDragItem | null;
  rootDropActive: boolean;
  renderAppIcon: (iconName: string | undefined) => ReactNode;
  onSelectApp: (appId: string) => void;
  onToggleFolderCollapse: (folderId: string) => void;
  onExpandFolder: (folderId: string) => void;
  onCommitNewFolder: (name: string, parentId: string | null) => void;
  onCancelNewFolder: () => void;
  onStartNewSubfolder: (parentId: string | null) => void;
  onRenameFolder: (folderId: string, name: string) => void;
  onDeleteFolder: (folderId: string) => void;
  onMoveFolderToRoot: (folderId: string) => void;
  onMoveAppToFolder: (appId: string, folderId: string | null) => void;
  onReorder: (result: WorkbenchReorderResult) => void;
  onDragItemChange: (item: WorkbenchDragItem | null) => void;
  onRootDropActiveChange: (active: boolean) => void;
};

const EMPTY_BACKGROUND_RUN_IDS: readonly string[] = [];

export function WorkbenchSidebarTree({
  tree,
  folders,
  apps,
  activeAppId,
  creatingNew,
  view,
  sortMode,
  searchActive,
  mountedAppIds,
  backgroundRunAppIds = EMPTY_BACKGROUND_RUN_IDS,
  runningAppIds,
  pendingAskAppIds,
  badgesByAppId = EMPTY_BADGES,
  collapsedFolderIds,
  newFolderDraft,
  dragItem,
  rootDropActive,
  renderAppIcon,
  onSelectApp,
  onToggleFolderCollapse,
  onExpandFolder,
  onCommitNewFolder,
  onCancelNewFolder,
  onStartNewSubfolder,
  onRenameFolder,
  onDeleteFolder,
  onMoveFolderToRoot,
  onMoveAppToFolder,
  onReorder,
  onDragItemChange,
  onRootDropActiveChange,
}: WorkbenchSidebarTreeProps) {
  const { t, i18n } = useTranslation();
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [menuPos, setMenuPos] = useState<Point2D | null>(null);
  const [moveSubmenuOpen, setMoveSubmenuOpen] = useState(false);
  const [submenuPos, setSubmenuPos] = useState<{ left: number; top: number; side: 'right' | 'left' } | null>(null);
  const [dropTarget, setDropTarget] = useState<WorkbenchDropTarget | null>(null);
  const contextMenuRef = useRef<HTMLDivElement>(null);
  const moveTriggerRef = useRef<HTMLButtonElement>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const coneOriginRef = useRef<Point2D | null>(null);
  const submenuCloseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoExpandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoExpandTargetRef = useRef<string | null>(null);
  // Keep ref in sync so drag events in same frame/jsdom always see latest dragged item
  const dragItemRef = useRef<WorkbenchDragItem | null>(dragItem);
  dragItemRef.current = dragItem;

  const clearSubmenuCloseTimer = useCallback(() => {
    if (submenuCloseTimerRef.current !== null) {
      clearTimeout(submenuCloseTimerRef.current);
      submenuCloseTimerRef.current = null;
    }
  }, []);

  const clearAutoExpand = useCallback(() => {
    if (autoExpandTimerRef.current !== null) {
      clearTimeout(autoExpandTimerRef.current);
      autoExpandTimerRef.current = null;
    }
    autoExpandTargetRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      clearAutoExpand();
      clearSubmenuCloseTimer();
    };
  }, [clearAutoExpand, clearSubmenuCloseTimer]);

  useEffect(() => {
    if (!dragItem) {
      setDropTarget(null);
      clearAutoExpand();
    }
  }, [clearAutoExpand, dragItem]);

  useEffect(() => {
    if (!contextMenu) {
      setMoveSubmenuOpen(false);
      setMenuPos(null);
      setSubmenuPos(null);
      coneOriginRef.current = null;
      clearSubmenuCloseTimer();
      return;
    }
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node) {
        if (contextMenuRef.current?.contains(target) || submenuRef.current?.contains(target)) {
          return;
        }
      }
      setContextMenu(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setContextMenu(null);
      } else if (event.key === 'ArrowLeft' && moveSubmenuOpen) {
        event.preventDefault();
        setMoveSubmenuOpen(false);
        moveTriggerRef.current?.focus();
      }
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
  }, [clearSubmenuCloseTimer, contextMenu, moveSubmenuOpen]);

  useLayoutEffect(() => {
    if (!contextMenu || !contextMenuRef.current) return;
    const rect = contextMenuRef.current.getBoundingClientRect();
    const width = rect.width || 160;
    const height = rect.height || 160;
    const clampedX = Math.max(8, Math.min(contextMenu.x, window.innerWidth - width - 8));
    const clampedY = Math.max(8, Math.min(contextMenu.y, window.innerHeight - height - 8));
    setMenuPos({ x: clampedX, y: clampedY });
  }, [contextMenu]);

  const flattenedFolderOptions = useMemo(() => {
    const out: Array<{ folder: WorkbenchManifestFolderEntry; depth: number }> = [];
    const walk = (nodes: readonly WorkbenchTreeFolderNode[]) => {
      for (const node of nodes) {
        out.push({ folder: node.folder, depth: node.depth });
        walk(node.childFolders);
      }
    };
    walk(tree.rootFolders);
    return out;
  }, [tree.rootFolders]);

  useLayoutEffect(() => {
    if (!moveSubmenuOpen || !contextMenu) {
      setSubmenuPos(null);
      return;
    }
    const menuRect = contextMenuRef.current?.getBoundingClientRect();
    const triggerRect = moveTriggerRef.current?.getBoundingClientRect();
    const subRect = submenuRef.current?.getBoundingClientRect();
    const subWidth = subRect?.width || 140;
    const subHeight = subRect?.height || 160;
    const gap = 4;

    const anchorRight = menuRect && menuRect.width > 0 ? menuRect.right : contextMenu.x + 120;
    const anchorLeft = menuRect && menuRect.width > 0 ? menuRect.left : contextMenu.x;
    const anchorTop = triggerRect && triggerRect.height > 0 ? triggerRect.top - 4 : contextMenu.y;

    let side: 'right' | 'left' = 'right';
    let left = anchorRight + gap;
    if (left + subWidth > window.innerWidth - 8 && anchorLeft - gap - subWidth >= 8) {
      side = 'left';
      left = anchorLeft - gap - subWidth;
    } else {
      left = Math.max(8, Math.min(left, window.innerWidth - subWidth - 8));
    }
    const top = Math.max(8, Math.min(anchorTop, window.innerHeight - subHeight - 8));
    setSubmenuPos({ left, top, side });
  }, [contextMenu, moveSubmenuOpen, flattenedFolderOptions.length, menuPos]);

  const submenuSideRef = useRef<'right' | 'left'>('right');
  submenuSideRef.current = submenuPos?.side ?? 'right';

  useEffect(() => {
    if (!moveSubmenuOpen) {
      clearSubmenuCloseTimer();
      return;
    }
    const handleMouseMove = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Node) {
        if (submenuRef.current?.contains(target)) {
          clearSubmenuCloseTimer();
          return;
        }
        if (moveTriggerRef.current?.contains(target)) {
          clearSubmenuCloseTimer();
          coneOriginRef.current = { x: event.clientX, y: event.clientY };
          return;
        }
      }
      const subRect = submenuRef.current?.getBoundingClientRect();
      const origin = coneOriginRef.current;
      const side = submenuSideRef.current;
      if (subRect && subRect.width > 0 && origin) {
        const point = { x: event.clientX, y: event.clientY };
        if (isPointInSubmenuCone(point, origin, subRect, side, 8)) {
          if (
            (side === 'right' && point.x > origin.x) ||
            (side === 'left' && point.x < origin.x)
          ) {
            coneOriginRef.current = point;
          }
          if (submenuCloseTimerRef.current === null) {
            submenuCloseTimerRef.current = setTimeout(() => {
              submenuCloseTimerRef.current = null;
              setMoveSubmenuOpen(false);
            }, 300);
          }
          return;
        }
      }
      clearSubmenuCloseTimer();
      setMoveSubmenuOpen(false);
    };
    window.addEventListener('mousemove', handleMouseMove, true);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove, true);
    };
  }, [clearSubmenuCloseTimer, moveSubmenuOpen]);

  const activeDrag = dragItem ?? dragItemRef.current;
  const canDropToRoot = useMemo(() => {
    if (!activeDrag) return false;
    if (activeDrag.kind === 'app') {
      const app = apps.find((item) => item.id === activeDrag.id);
      return Boolean(app && !app.pinned && app.folderId);
    }
    const folder = folders.find((item) => item.id === activeDrag.id);
    return Boolean(folder?.parentId);
  }, [activeDrag, apps, folders]);

  const previewDrop = useCallback(
    (dragged: WorkbenchDragItem | null, candidate: WorkbenchDropTarget): WorkbenchReorderResult | null => {
      if (!dragged) return null;
      return computeWorkbenchDropReorder({
        folders,
        apps,
        dragged,
        target: candidate,
        sortMode,
        locale: i18n.language,
      });
    },
    [apps, folders, i18n.language, sortMode],
  );

  const scheduleAutoExpand = useCallback(
    (folderId: string, expanded: boolean) => {
      if (expanded || searchActive) {
        clearAutoExpand();
        return;
      }
      if (autoExpandTargetRef.current === folderId) return;
      clearAutoExpand();
      autoExpandTargetRef.current = folderId;
      autoExpandTimerRef.current = setTimeout(() => {
        autoExpandTimerRef.current = null;
        autoExpandTargetRef.current = null;
        onExpandFolder(folderId);
      }, 500);
    },
    [clearAutoExpand, onExpandFolder, searchActive],
  );

  const handleDragStart = (item: WorkbenchDragItem) => (event: DragEvent<HTMLElement>) => {
    if (searchActive || renamingFolderId || newFolderDraft) {
      event.preventDefault();
      return;
    }
    dragItemRef.current = item;
    onDragItemChange(item);
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('application/x-motus-workbench', JSON.stringify(item));
      event.dataTransfer.setData('text/plain', item.id);
    }
  };

  const resetDragState = useCallback(() => {
    clearAutoExpand();
    dragItemRef.current = null;
    setDropTarget(null);
    onRootDropActiveChange(false);
    onDragItemChange(null);
  }, [clearAutoExpand, onDragItemChange, onRootDropActiveChange]);

  const isFolderExpanded = (folderId: string) =>
    searchActive
      ? tree.autoExpandedFolderIds.has(folderId) || !collapsedFolderIds.has(folderId)
      : !collapsedFolderIds.has(folderId);

  const renderAppItem = (app: WorkbenchManifestAppEntry, depth: number) => {
    const active = view === 'workbench' && !creatingNew && activeAppId === app.id;
    const isMounted = mountedAppIds.includes(app.id);
    const running = runningAppIds.includes(app.id) || pendingAskAppIds.includes(app.id);
    const showBefore = dropTarget?.kind === 'app' && dropTarget.id === app.id && dropTarget.position === 'before';
    const showAfter = dropTarget?.kind === 'app' && dropTarget.id === app.id && dropTarget.position === 'after';

    return (
      <li
        key={app.id}
        className="relative min-w-0 list-none"
        data-workbench-app-id={app.id}
        onDragOver={(event) => {
          const currentDrag = dragItemRef.current;
          if (!currentDrag || currentDrag.kind !== 'app' || currentDrag.id === app.id) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const position: 'before' | 'after' =
            rect.height > 0 && (event.clientY - rect.top) / rect.height < 0.5 ? 'before' : 'after';
          const candidate: WorkbenchDropTarget = { kind: 'app', id: app.id, position };
          if (!previewDrop(currentDrag, candidate)) return;
          event.preventDefault();
          event.stopPropagation();
          onRootDropActiveChange(false);
          clearAutoExpand();
          setDropTarget(candidate);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDropTarget((prev) => (prev?.kind === 'app' && prev.id === app.id ? null : prev));
          }
        }}
        onDrop={(event) => {
          const currentDrag = dragItemRef.current;
          if (!currentDrag || currentDrag.kind !== 'app' || currentDrag.id === app.id) return;
          const rect = event.currentTarget.getBoundingClientRect();
          const fallbackPos: 'before' | 'after' =
            rect.height > 0 && (event.clientY - rect.top) / rect.height < 0.5 ? 'before' : 'after';
          const candidate: WorkbenchDropTarget =
            dropTarget?.kind === 'app' && dropTarget.id === app.id
              ? dropTarget
              : { kind: 'app', id: app.id, position: fallbackPos };
          const result = previewDrop(currentDrag, candidate);
          if (!result) return;
          event.preventDefault();
          event.stopPropagation();
          onReorder(result);
          resetDragState();
        }}
      >
        {showBefore && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 right-2 left-2 z-10 h-0.5 rounded-full bg-[#007aff] dark:bg-[#0a84ff]"
          />
        )}
        <button
          type="button"
          draggable={!searchActive && !renamingFolderId && !newFolderDraft}
          onDragStart={handleDragStart({ kind: 'app', id: app.id })}
          onDragEnd={resetDragState}
          onClick={() => onSelectApp(app.id)}
          onContextMenu={(event) => {
            event.preventDefault();
            setMoveSubmenuOpen(false);
            setContextMenu({
              kind: 'app',
              appId: app.id,
              x: event.clientX,
              y: event.clientY,
            });
          }}
          aria-current={active ? 'page' : undefined}
          style={depth > 0 ? { paddingInlineStart: TREE_INDENT_BASE + depth * TREE_INDENT_STEP } : undefined}
          className={cx(
            'group/app flex h-8 w-full min-w-0 items-center gap-2.5 rounded-[10px] px-3 text-left text-[13.5px] transition-colors focus-visible:outline-none',
            active
              ? cx('bg-[var(--sidebar-item-active)] font-medium text-foreground', WORKBENCH_BADGE_ACTIVE_RING_CLASS)
              : cx(
                  'text-foreground/82 hover:bg-[var(--sidebar-item-active)] hover:text-foreground dark:text-foreground/85',
                  WORKBENCH_BADGE_HOVER_RING_CLASS,
                ),
            activeDrag?.kind === 'app' && activeDrag.id === app.id && 'opacity-50',
          )}
        >
          {(() => {
            const appBadge = badgesByAppId[app.id];
            if (running) {
              return (
                <span className="relative inline-flex size-[18px] shrink-0 items-center justify-center">
                  <Loader2 size={15} strokeWidth={2} aria-hidden="true" className="shrink-0 animate-spin text-primary" />
                  {appBadge && <WorkbenchIconBadge badge={appBadge} />}
                </span>
              );
            }
            const isBackgroundRun = isMounted && !active && backgroundRunAppIds.includes(app.id);
            return (
              <span
                data-workbench-running-icon={isMounted ? 'true' : undefined}
                data-workbench-bg-running={isBackgroundRun ? 'true' : undefined}
                title={
                  isBackgroundRun
                    ? t('workbench.header.runningInBackground', '后台运行中')
                    : isMounted
                      ? t('workbench.header.running', '运行中')
                      : undefined
                }
                className={cx(
                  'relative inline-flex size-[18px] shrink-0 items-center justify-center transition-colors',
                  isMounted
                    ? 'text-[#007aff] dark:text-[#0a84ff]'
                    : active
                      ? 'text-foreground'
                      : 'text-foreground/55 group-hover/app:text-foreground/80',
                )}
              >
                {renderAppIcon(app.icon)}
                {appBadge && <WorkbenchIconBadge badge={appBadge} />}
              </span>
            );
          })()}
          <OverflowFadeLabel text={app.name} className="flex-1" />
          {(() => {
            const isShared = app.cloud?.role === 'shared';
            if (!isShared && !app.pinned) return null;
            const sharedOwner = isShared
              ? app.cloud?.ownerDisplayName?.trim() || app.cloud?.ownerUsername?.trim() || ''
              : '';
            const sharedLabel = sharedOwner
              ? t('workbench.header.sharedByAria', {
                  owner: sharedOwner,
                  defaultValue: `由 ${sharedOwner} 分享`,
                })
              : t('workbench.header.sharedAria', '同事分享的工作台');
            return (
              <span className="inline-flex shrink-0 items-center gap-1.5">
                {isShared && (
                  <span
                    data-workbench-shared-icon="true"
                    title={sharedLabel}
                    aria-label={sharedLabel}
                    className="inline-flex shrink-0 items-center justify-center text-muted-foreground/65"
                  >
                    <Users size={12} strokeWidth={1.8} aria-hidden="true" />
                  </span>
                )}
                {app.pinned && (
                  <Pin
                    size={12}
                    strokeWidth={1.8}
                    aria-label={t('workbench.header.pinnedAria', '已置顶')}
                    className="shrink-0 text-muted-foreground/70"
                  />
                )}
              </span>
            );
          })()}
        </button>
        {showAfter && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute right-2 bottom-0 left-2 z-10 h-0.5 rounded-full bg-[#007aff] dark:bg-[#0a84ff]"
          />
        )}
      </li>
    );
  };

  const renderFolderNode = (node: WorkbenchTreeFolderNode): ReactNode => {
    const { folder, depth, childFolders, apps: folderApps } = node;
    const expanded = isFolderExpanded(folder.id);
    const isRenaming = renamingFolderId === folder.id;
    const hasDraftInside = newFolderDraft?.parentId === folder.id;
    const showBefore = dropTarget?.kind === 'folder' && dropTarget.id === folder.id && dropTarget.position === 'before';
    const showInside = dropTarget?.kind === 'folder' && dropTarget.id === folder.id && dropTarget.position === 'inside';
    const showAfter = dropTarget?.kind === 'folder' && dropTarget.id === folder.id && dropTarget.position === 'after';
    const showEmptyHint = expanded && childFolders.length === 0 && folderApps.length === 0 && !hasDraftInside && !searchActive;

    return (
      <li
        key={folder.id}
        className="relative min-w-0 list-none"
        data-workbench-folder-id={folder.id}
      >
        <div
          className="relative min-w-0"
          onDragOver={(event) => {
            const currentDrag = dragItemRef.current;
            if (!currentDrag || (currentDrag.kind === 'folder' && currentDrag.id === folder.id)) return;
            const rect = event.currentTarget.getBoundingClientRect();
            let position: 'before' | 'inside' | 'after' = 'inside';
            if (currentDrag.kind === 'folder' && rect.height > 0) {
              const ratio = (event.clientY - rect.top) / rect.height;
              if (ratio < 0.25) position = 'before';
              else if (ratio > 0.75) position = 'after';
            }
            const candidate: WorkbenchDropTarget = { kind: 'folder', id: folder.id, position };
            if (!previewDrop(currentDrag, candidate)) return;
            event.preventDefault();
            event.stopPropagation();
            onRootDropActiveChange(false);
            setDropTarget(candidate);
            if (position === 'inside') {
              scheduleAutoExpand(folder.id, expanded);
            } else {
              clearAutoExpand();
            }
          }}
          onDragLeave={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
              clearAutoExpand();
              setDropTarget((prev) => (prev?.kind === 'folder' && prev.id === folder.id ? null : prev));
            }
          }}
          onDrop={(event) => {
            const currentDrag = dragItemRef.current;
            if (!currentDrag || (currentDrag.kind === 'folder' && currentDrag.id === folder.id)) return;
            const rect = event.currentTarget.getBoundingClientRect();
            let fallbackPosition: 'before' | 'inside' | 'after' = 'inside';
            if (currentDrag.kind === 'folder' && rect.height > 0) {
              const ratio = (event.clientY - rect.top) / rect.height;
              if (ratio < 0.25) fallbackPosition = 'before';
              else if (ratio > 0.75) fallbackPosition = 'after';
            }
            const candidate: WorkbenchDropTarget =
              dropTarget?.kind === 'folder' && dropTarget.id === folder.id
                ? dropTarget
                : { kind: 'folder', id: folder.id, position: fallbackPosition };
            const result = previewDrop(currentDrag, candidate);
            if (!result) return;
            event.preventDefault();
            event.stopPropagation();
            onReorder(result);
            resetDragState();
          }}
        >
          {showBefore && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute top-0 right-2 left-2 z-10 h-0.5 rounded-full bg-[#007aff] dark:bg-[#0a84ff]"
            />
          )}
          {isRenaming ? (
            <InlineFolderEditor
              initialValue={folder.name}
              depth={depth}
              ariaLabel={t('nav.folderRename', '重命名')}
              onSubmit={(nextName) => {
                setRenamingFolderId(null);
                if (nextName !== folder.name) {
                  onRenameFolder(folder.id, nextName);
                }
              }}
              onCancel={() => setRenamingFolderId(null)}
            />
          ) : (
            <button
              type="button"
              draggable={!searchActive && !renamingFolderId && !newFolderDraft}
              onDragStart={handleDragStart({ kind: 'folder', id: folder.id })}
              onDragEnd={resetDragState}
              onClick={() => onToggleFolderCollapse(folder.id)}
              onDoubleClick={() => setRenamingFolderId(folder.id)}
              onContextMenu={(event) => {
                event.preventDefault();
                setContextMenu({
                  kind: 'folder',
                  folderId: folder.id,
                  x: event.clientX,
                  y: event.clientY,
                });
              }}
              aria-expanded={expanded}
              style={{ paddingInlineStart: TREE_INDENT_BASE + depth * TREE_INDENT_STEP }}
              className={cx(
                'group/folder flex h-8 w-full min-w-0 items-center gap-2.5 rounded-[10px] pr-3 text-left text-[13.5px] transition-colors focus-visible:outline-none',
                showInside
                  ? 'bg-[#007aff]/12 text-foreground ring-1 ring-inset ring-[#007aff]/60 dark:bg-[#0a84ff]/15 dark:ring-[#0a84ff]/65'
                  : cx(
                      'text-foreground/82 hover:bg-[var(--sidebar-item-active)] hover:text-foreground dark:text-foreground/85',
                      WORKBENCH_BADGE_HOVER_RING_CLASS,
                    ),
                activeDrag?.kind === 'folder' && activeDrag.id === folder.id && 'opacity-50',
              )}
            >
              <span className="relative inline-flex size-[18px] shrink-0 items-center justify-center">
                <span className="inline-flex items-center justify-center text-foreground/55 group-hover/folder:hidden group-focus-visible/folder:hidden">
                  {expanded ? (
                    <FolderOpen size={15} strokeWidth={1.8} aria-hidden="true" />
                  ) : (
                    <Folder size={15} strokeWidth={1.8} aria-hidden="true" />
                  )}
                </span>
                <span className="hidden items-center justify-center text-foreground/75 group-hover/folder:inline-flex group-focus-visible/folder:inline-flex">
                  {expanded ? (
                    <ChevronDown size={14} strokeWidth={1.9} aria-hidden="true" />
                  ) : (
                    <ChevronRight size={14} strokeWidth={1.9} aria-hidden="true" />
                  )}
                </span>
                {!expanded && (() => {
                  const folderBadge = aggregateFolderBadge(node, badgesByAppId);
                  return folderBadge ? <WorkbenchIconBadge badge={folderBadge} /> : null;
                })()}
              </span>
              <OverflowFadeLabel text={folder.name} className="flex-1" />
            </button>
          )}
          {showAfter && (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute right-2 bottom-0 left-2 z-10 h-0.5 rounded-full bg-[#007aff] dark:bg-[#0a84ff]"
            />
          )}
        </div>
        {(expanded || hasDraftInside) && (
          <ul className="m-0 grid gap-0.5 py-0.5 pl-0">
            {hasDraftInside && (
              <li className="min-w-0 list-none">
                <InlineFolderEditor
                  initialValue=""
                  placeholder={t('nav.folderNewPlaceholder', '输入文件夹名称…')}
                  depth={depth + 1}
                  ariaLabel={t('nav.newWorkbenchFolder', '新建文件夹')}
                  onSubmit={(name) => onCommitNewFolder(name, folder.id)}
                  onCancel={onCancelNewFolder}
                />
              </li>
            )}
            {childFolders.map((child) => renderFolderNode(child))}
            {folderApps.map((app) => renderAppItem(app, depth + 1))}
            {showEmptyHint && (
              <li
                className="flex h-7 items-center text-[12px] text-muted-foreground/60 select-none"
                style={{ paddingInlineStart: TREE_INDENT_BASE + (depth + 1) * TREE_INDENT_STEP }}
              >
                {t('nav.folderEmpty', '空文件夹')}
              </li>
            )}
          </ul>
        )}
      </li>
    );
  };

  const contextApp = contextMenu?.kind === 'app' ? apps.find((app) => app.id === contextMenu.appId) : null;
  const contextFolder =
    contextMenu?.kind === 'folder' ? folders.find((folder) => folder.id === contextMenu.folderId) : null;

  return (
    <div className="flex min-h-full flex-col">
      <ul className="m-0 grid shrink-0 gap-0.5 p-0" aria-label={t('nav.workbench')}>
        {tree.pinnedApps.map((app) => renderAppItem(app, 0))}
        {newFolderDraft && newFolderDraft.parentId === null && (
          <li className="min-w-0 list-none">
            <InlineFolderEditor
              initialValue=""
              placeholder={t('nav.folderNewPlaceholder', '输入文件夹名称…')}
              depth={0}
              ariaLabel={t('nav.newWorkbenchFolder', '新建文件夹')}
              onSubmit={(name) => onCommitNewFolder(name, null)}
              onCancel={onCancelNewFolder}
            />
          </li>
        )}
        {tree.rootFolders.map((node) => renderFolderNode(node))}
        {tree.rootApps.map((app) => renderAppItem(app, 0))}
      </ul>

      {/* Empty space below the list acts as a drop zone to move nested items back to root */}
      <div
        data-workbench-root-drop="true"
        onDragOver={(event) => {
          if (!canDropToRoot) return;
          event.preventDefault();
          setDropTarget({ kind: 'root' });
          onRootDropActiveChange(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            onRootDropActiveChange(false);
            setDropTarget((prev) => (prev?.kind === 'root' ? null : prev));
          }
        }}
        onDrop={(event) => {
          const currentDrag = dragItemRef.current;
          if (!currentDrag || !canDropToRoot) return;
          const result = previewDrop(currentDrag, { kind: 'root' });
          if (!result) return;
          event.preventDefault();
          onReorder(result);
          resetDragState();
        }}
        className={cx(
          'mt-1 min-h-[28px] flex-1 rounded-[10px] transition-colors',
          canDropToRoot && rootDropActive
            ? 'flex items-center justify-center border border-dashed border-[#007aff]/60 bg-[#007aff]/8 px-2 py-1.5 text-[11.5px] text-[#007aff] dark:border-[#0a84ff]/65 dark:bg-[#0a84ff]/12 dark:text-[#0a84ff]'
            : '',
        )}
      >
        {canDropToRoot && rootDropActive ? t('nav.dropToRootHint', '松开以移至根目录') : null}
      </div>

      {contextMenu &&
        typeof document !== 'undefined' &&
        createPortal(
          <>
            <div
              ref={contextMenuRef}
              role="menu"
              style={{
                left: `${(menuPos ?? contextMenu).x}px`,
                top: `${(menuPos ?? contextMenu).y}px`,
              }}
              className="fixed z-[80] w-max max-w-[260px] rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg"
            >
              {contextApp && (() => {
                const closeStaleMoveSubmenu = () => {
                  if (!moveSubmenuOpen) return;
                  const subRect = submenuRef.current?.getBoundingClientRect();
                  if (!subRect || subRect.width === 0) setMoveSubmenuOpen(false);
                };
                const isContextMounted = mountedAppIds.includes(contextApp.id);
                const isContextBackgroundRun = backgroundRunAppIds.includes(contextApp.id);
                return (
                <>
                  {isContextMounted ? (
                    <button
                      type="button"
                      role="menuitem"
                      onMouseEnter={closeStaleMoveSubmenu}
                      onClick={() => {
                        const targetId = contextApp.id;
                        setContextMenu(null);
                        workbenchSidebar.dispatchAction({ type: 'reload', appId: targetId });
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:outline-none"
                    >
                      <RotateCw size={13.5} strokeWidth={1.8} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                      <span>{t('workbench.header.reload', '重新加载')}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      onMouseEnter={closeStaleMoveSubmenu}
                      onClick={() => {
                        const targetId = contextApp.id;
                        setContextMenu(null);
                        onSelectApp(targetId);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:outline-none"
                    >
                      <Play size={13.5} strokeWidth={1.8} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                      <span>{t('workbench.header.open', '打开')}</span>
                    </button>
                  )}
                  {isContextBackgroundRun ? (
                    <button
                      type="button"
                      role="menuitem"
                      onMouseEnter={closeStaleMoveSubmenu}
                      onClick={() => {
                        const targetId = contextApp.id;
                        setContextMenu(null);
                        workbenchSidebar.dispatchAction({ type: 'stop', appId: targetId });
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] whitespace-nowrap text-destructive transition-colors hover:bg-destructive/10 focus-visible:bg-destructive/10 focus-visible:outline-none"
                    >
                      <Square size={13.5} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
                      <span>{t('workbench.header.stop', '停止运行')}</span>
                    </button>
                  ) : isContextMounted ? (
                    <button
                      type="button"
                      role="menuitem"
                      onMouseEnter={closeStaleMoveSubmenu}
                      onClick={() => {
                        const targetId = contextApp.id;
                        setContextMenu(null);
                        workbenchSidebar.dispatchAction({ type: 'toggle-background-run', appId: targetId });
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:outline-none"
                    >
                      <Radio size={13.5} strokeWidth={1.8} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                      <span>{t('workbench.header.enableBackgroundRun', '后台运行')}</span>
                    </button>
                  ) : null}
                  {(folders.length > 0 || contextApp.folderId) && (
                    <>
                      <div className="my-1 h-px bg-border/80" role="separator" />
                      <button
                        ref={moveTriggerRef}
                        type="button"
                        role="menuitem"
                        aria-haspopup="menu"
                        aria-expanded={moveSubmenuOpen}
                        onMouseEnter={(event) => {
                          clearSubmenuCloseTimer();
                          coneOriginRef.current = { x: event.clientX, y: event.clientY };
                          setMoveSubmenuOpen(true);
                        }}
                        onMouseMove={(event) => {
                          coneOriginRef.current = { x: event.clientX, y: event.clientY };
                        }}
                        onKeyDown={(event) => {
                          if (event.key === 'ArrowRight') {
                            event.preventDefault();
                            setMoveSubmenuOpen(true);
                          }
                        }}
                        onClick={() => setMoveSubmenuOpen(true)}
                        className={cx(
                          'flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:outline-none',
                          moveSubmenuOpen && 'bg-muted',
                        )}
                      >
                        <span className="flex items-center gap-2">
                          <FolderInput size={13.5} strokeWidth={1.8} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                          <span>{t('nav.moveToFolder', '移动到…')}</span>
                        </span>
                        <ChevronRight size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                      </button>
                    </>
                  )}
                </>
                );
              })()}

              {contextFolder && (
                <>
                  {canCreateSubfolderUnder(folders, contextFolder.id) && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const targetId = contextFolder.id;
                        setContextMenu(null);
                        onExpandFolder(targetId);
                        onStartNewSubfolder(targetId);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:outline-none"
                    >
                      <FolderPlus size={13.5} strokeWidth={1.8} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                      <span>{t('nav.folderNewSubfolder', '新建子文件夹')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const targetId = contextFolder.id;
                      setContextMenu(null);
                      setRenamingFolderId(targetId);
                    }}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:outline-none"
                  >
                    <Pencil size={13.5} strokeWidth={1.8} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                    <span>{t('nav.folderRename', '重命名')}</span>
                  </button>
                  {contextFolder.parentId && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        const targetId = contextFolder.id;
                        setContextMenu(null);
                        onMoveFolderToRoot(targetId);
                      }}
                      className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:outline-none"
                    >
                      <CornerUpLeft size={13.5} strokeWidth={1.8} aria-hidden="true" className="shrink-0 text-muted-foreground" />
                      <span>{t('nav.folderMoveToRoot', '移至根目录')}</span>
                    </button>
                  )}
                  <div className="my-1 h-px bg-border/80" role="separator" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const targetId = contextFolder.id;
                      setContextMenu(null);
                      onDeleteFolder(targetId);
                    }}
                    className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] whitespace-nowrap text-destructive transition-colors hover:bg-destructive/10 focus-visible:bg-destructive/10 focus-visible:outline-none"
                  >
                    <Trash2 size={13.5} strokeWidth={1.8} aria-hidden="true" className="shrink-0" />
                    <span>{t('nav.folderDelete', '删除文件夹')}</span>
                  </button>
                </>
              )}
            </div>

            {contextApp && moveSubmenuOpen && (
              <div
                ref={submenuRef}
                role="menu"
                data-workbench-move-submenu="true"
                style={{
                  left: `${submenuPos?.left ?? (menuPos ?? contextMenu).x + 120}px`,
                  top: `${submenuPos?.top ?? (menuPos ?? contextMenu).y}px`,
                }}
                onMouseEnter={clearSubmenuCloseTimer}
                className="fixed z-[81] max-h-[240px] w-max max-w-[260px] space-y-0.5 overflow-y-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const targetId = contextApp.id;
                    setContextMenu(null);
                    onMoveAppToFolder(targetId, null);
                  }}
                  className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:outline-none"
                >
                  <span className="truncate">{t('nav.rootFolder', '根目录')}</span>
                  {!contextApp.folderId && !contextApp.pinned && (
                    <Check size={12} className="shrink-0 text-primary" aria-hidden="true" />
                  )}
                </button>
                {flattenedFolderOptions.map(({ folder, depth }) => (
                  <button
                    key={folder.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      const targetId = contextApp.id;
                      setContextMenu(null);
                      onExpandFolder(folder.id);
                      onMoveAppToFolder(targetId, folder.id);
                    }}
                    style={{ paddingInlineStart: 10 + depth * 12 }}
                    className="flex w-full items-center justify-between gap-3 rounded-lg pr-2.5 py-1.5 text-left text-[12.5px] whitespace-nowrap text-foreground transition-colors hover:bg-muted focus-visible:outline-none"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Folder size={13} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                      <span className="truncate">{folder.name}</span>
                    </span>
                    {contextApp.folderId === folder.id && !contextApp.pinned && (
                      <Check size={12} className="shrink-0 text-primary" aria-hidden="true" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </>,
          document.body,
        )}
    </div>
  );
}
