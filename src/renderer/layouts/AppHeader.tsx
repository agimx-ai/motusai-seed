import { Check, ChevronLeft, ChevronRight, Cloud, CloudUpload, Download, History, Info, LayoutTemplate, MoreHorizontal, Palette, Pencil, Pin, PinOff, Plus, RotateCw, Trash2, Users, Zap, ZapOff, icons } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Fragment, useRef, useSyncExternalStore, type ReactNode, type Ref } from 'react';
import type { SeedCatalogPlugin, SeedInstalledPlugin } from '../../shared/contracts';
import { resolveSeedLocalizedText } from '../../shared/plugin-manifest';
import {
  Button,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
} from '@motus-ai/seed-sdk/react';
import { formatShortcutTooltip, useKeyboardShortcuts } from '../hooks/use-keyboard-shortcuts';
import { useSeedI18n } from '../i18n';
import type { View } from '../lib/display';
import type { PluginHeaderNavigation } from '../features/plugins/plugin-navigation';
import {
  isPublishedCloudWorkbench,
  workbenchSidebar,
  type WorkbenchPopoverAnchor,
} from '../features/workbench/workbench-sidebar-store';
import { HeaderActionButton, HeaderRefreshButton } from '../components/HeaderActionButton';
import { WorkbenchAssistantIcon } from '../features/workbench/WorkbenchAssistantIcon';

function snapshotPopoverAnchor(el: HTMLElement | null | undefined): WorkbenchPopoverAnchor | undefined {
  if (!el) return undefined;
  const rect = el.getBoundingClientRect();
  return {
    top: rect.top,
    left: rect.left,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
    element: el,
  };
}

type AppHeaderProps = {
  sidebarCollapsed: boolean;
  view: View;
  selectedPlugin?: SeedInstalledPlugin | SeedCatalogPlugin;
  pluginNavigation?: PluginHeaderNavigation;
  pageTitle?: string;
  refreshing: boolean;
  workbenchLoading?: boolean;
  enterpriseCloudActive?: boolean;
  onBackToPlugins: () => void;
  onRefreshPlugins: () => void;
  onEditProfile: () => void;
  onAddCredits: () => void;
  activityActions?: ReactNode;
  homeActionsRef?: Ref<HTMLDivElement>;
  workmateActionsRef?: Ref<HTMLDivElement>;
  meetingActionsRef?: Ref<HTMLDivElement>;
  browserWorkHeaderRef?: Ref<HTMLDivElement>;
  experienceTipsActionsRef?: Ref<HTMLDivElement>;
  experienceArticle?: { onBack: () => void };
  meetingHeader?: { title: string; onBack: () => void };
  workmateHeader?: { title: string; scope?: 'internal' | 'cross_org' };
};

export function AppHeader({
  sidebarCollapsed,
  view,
  selectedPlugin,
  pluginNavigation,
  pageTitle,
  refreshing,
  workbenchLoading = false,
  enterpriseCloudActive = false,
  onBackToPlugins,
  onRefreshPlugins,
  onEditProfile,
  onAddCredits,
  activityActions,
  homeActionsRef,
  workmateActionsRef,
  meetingActionsRef,
  browserWorkHeaderRef,
  experienceTipsActionsRef,
  experienceArticle,
  meetingHeader,
  workmateHeader,
}: AppHeaderProps) {
  const { t } = useTranslation();
  const { locale } = useSeedI18n();
  const { bindings: shortcutBindings } = useKeyboardShortcuts();
  const workbenchState = useSyncExternalStore(workbenchSidebar.subscribe, workbenchSidebar.snapshot);
  const activeWorkbenchApp =
    view === 'workbench' && !workbenchLoading && !workbenchState.creatingNew
      ? workbenchState.apps.find((app) => app.id === workbenchState.activeAppId)
      : undefined;
  const navigation = pluginNavigation?.pluginId === selectedPlugin?.id ? pluginNavigation : undefined;
  const article = view === 'experience-tips' ? experienceArticle : undefined;
  const meetingDetail = view === 'meeting' ? meetingHeader : undefined;
  const workmateDetail = view === 'workmate' ? workmateHeader : undefined;
  const hasBreadcrumbRoot = view === 'plugins' || Boolean(meetingDetail) || Boolean(workmateDetail);
  const breadcrumbs = meetingDetail
    ? [{ id: 'meeting-detail', label: meetingDetail.title }]
    : workmateDetail
      ? [{ id: 'workmate-room', label: workmateDetail.title }]
      : [
          { id: null, label: view === 'plugin-view' ? pageTitle ?? '' : selectedPlugin ? resolveSeedLocalizedText(selectedPlugin.name, locale) : '' },
          ...(navigation?.path ?? []),
        ];
  const isMac = window.motusWindow.platform === 'darwin';
  const isWindows = window.motusWindow.platform === 'win32';
  const title =
    view === 'plugin-view'
      ? pageTitle ?? ''
      : view === 'home'
        ? t('nav.home')
      : view === 'workmate'
        ? t('nav.workmate')
      : view === 'workbench'
        ? activeWorkbenchApp?.name ?? ''
      : view === 'meeting'
        ? t('nav.meeting')
      : view === 'browser-work'
        ? t('nav.browserWork')
      : view === 'agent-settings'
        ? t('nav.agent')
        : view === 'browser-settings'
          ? t('nav.browser')
        : view === 'external-agent-settings'
          ? t('nav.externalAgents')
        : view === 'plugins' || view === 'plugin-settings'
      ? t('nav.plugins')
      : view === 'activity'
        ? t('nav.activity')
        : view === 'experience-tips'
          ? t('nav.experience-tips')
          : view === 'usage'
          ? t('nav.profile')
          : view === 'settings'
            ? t('nav.general')
            : view === 'notifications'
              ? t('nav.notifications')
              : view === 'shortcuts'
                ? t('nav.shortcuts')
                : '';
  const profileButton = (
    <Button variant="ghost" size="sm" onClick={onEditProfile} type="button">
      <Pencil size={13} />
      <span>{t('profile.editButton')}</span>
    </Button>
  );
  const refreshButton = (
    <Tooltip content={t('plugins.refresh')} side="bottom">
      <HeaderRefreshButton label={t('plugins.refresh')} refreshing={refreshing} onClick={onRefreshPlugins} />
    </Tooltip>
  );
  const profileActions = (
    <div className="flex items-center gap-2 [-webkit-app-region:no-drag]">
      {!enterpriseCloudActive && (
        <Button variant="ghost" size="sm" onClick={onAddCredits} type="button">
          <Plus size={14} />
          <span>{t('nav.addCredits')}</span>
        </Button>
      )}
      {profileButton}
    </div>
  );
  const isWorkbenchPublished = isPublishedCloudWorkbench(activeWorkbenchApp?.cloud);
  const isWorkbenchShared = activeWorkbenchApp?.cloud?.role === 'shared';
  const isWorkbenchViewOnlyShared = Boolean(
    isWorkbenchShared && activeWorkbenchApp?.cloud?.permission === 'view_only',
  );
  const sharedWorkbenchOwner =
    activeWorkbenchApp?.cloud?.ownerDisplayName?.trim() || activeWorkbenchApp?.cloud?.ownerUsername?.trim();
  const hasWorkbenchCloudUpdates = Boolean(
    isWorkbenchPublished &&
      activeWorkbenchApp?.cloud?.role === 'owner' &&
      workbenchState.cloudDirtyAppIds.includes(activeWorkbenchApp.id),
  );
  const isWorkbenchClarifying = Boolean(
    activeWorkbenchApp && workbenchState.clarifyingAppIds.includes(activeWorkbenchApp.id),
  );
  const isWorkbenchBackgroundRun = Boolean(
    activeWorkbenchApp && workbenchState.backgroundRunAppIds.includes(activeWorkbenchApp.id),
  );
  const moreMenuAnchorRef = useRef<HTMLSpanElement | null>(null);
  const workbenchMoreMenu = activeWorkbenchApp ? (
    <DropdownMenuRoot>
      <Tooltip content={t('workbench.header.moreActions', '更多操作')} side="bottom">
        <span ref={moreMenuAnchorRef} className="inline-flex">
          <DropdownMenuTrigger asChild>
            <HeaderActionButton
              compact
              aria-label={t('workbench.header.moreActions', '更多操作')}
              aria-haspopup="menu"
            >
              <MoreHorizontal size={15} strokeWidth={1.8} aria-hidden="true" />
            </HeaderActionButton>
          </DropdownMenuTrigger>
        </span>
      </Tooltip>
      <DropdownMenuContent align="end" side="bottom" className="min-w-[124px]">
        {!isWorkbenchClarifying && (
          <>
            <DropdownMenuItem
              icon={<RotateCw size={14} strokeWidth={1.8} aria-hidden="true" />}
              onSelect={() => workbenchSidebar.dispatchAction({ type: 'reload', appId: activeWorkbenchApp.id })}
            >
              {t('workbench.header.reload', '重新加载')}
            </DropdownMenuItem>
            {isWorkbenchBackgroundRun ? (
              <DropdownMenuItem
                destructive
                icon={<ZapOff size={14} strokeWidth={1.8} aria-hidden="true" />}
                onSelect={() => workbenchSidebar.dispatchAction({ type: 'stop', appId: activeWorkbenchApp.id })}
              >
                {t('workbench.header.stop', '停止运行')}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem
                icon={<Zap size={14} strokeWidth={1.8} aria-hidden="true" />}
                onSelect={() =>
                  workbenchSidebar.dispatchAction({ type: 'toggle-background-run', appId: activeWorkbenchApp.id })
                }
              >
                {t('workbench.header.enableBackgroundRun', '后台运行')}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem
          icon={<Palette size={14} strokeWidth={1.8} aria-hidden="true" />}
          onSelect={() => {
            const anchor = snapshotPopoverAnchor(moreMenuAnchorRef.current);
            workbenchSidebar.dispatchAction({
              type: 'workbench-theme',
              ...(anchor ? { anchor } : {}),
            });
          }}
        >
          {t('workbench.header.workbenchTheme', '主题')}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<Pencil size={14} strokeWidth={1.8} aria-hidden="true" />}
          onSelect={() => workbenchSidebar.dispatchAction({ type: 'rename' })}
        >
          {t('workbench.header.rename', '重命名')}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={
            activeWorkbenchApp.pinned ? (
              <PinOff size={14} strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <Pin size={14} strokeWidth={1.8} aria-hidden="true" />
            )
          }
          onSelect={() => workbenchSidebar.dispatchAction({ type: 'toggle-pin' })}
        >
          {activeWorkbenchApp.pinned
            ? t('workbench.header.unpin', '取消置顶')
            : t('workbench.header.pin', '置顶')}
        </DropdownMenuItem>
        {!isWorkbenchViewOnlyShared && (
          <DropdownMenuItem
            icon={<Download size={14} strokeWidth={1.8} aria-hidden="true" />}
            onSelect={() => workbenchSidebar.dispatchAction({ type: 'export-seedapp' })}
          >
            {t('workbench.header.exportSeedApp', '导出')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          icon={<Info size={14} strokeWidth={1.8} aria-hidden="true" />}
          onSelect={() => workbenchSidebar.dispatchAction({ type: 'properties' })}
        >
          {t('workbench.header.properties', '属性')}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          destructive
          icon={<Trash2 size={14} strokeWidth={1.8} aria-hidden="true" />}
          onSelect={() => workbenchSidebar.dispatchAction({ type: 'delete' })}
        >
          {t('workbench.header.delete', '删除')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenuRoot>
  ) : null;
  const workbenchActions = workbenchLoading ? null : (
    <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">
      {activeWorkbenchApp && !isWorkbenchShared && (
        workbenchState.editMode ? (
          <Tooltip
            content={t('workbench.header.exitEdit', '退出编辑')}
            shortcut={formatShortcutTooltip(shortcutBindings.toggleEditMode)}
            side="bottom"
          >
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-7 gap-1.5 rounded-[8px] border border-black/[0.10] bg-white px-2.5 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(10,10,12,0.05)] hover:bg-white/90 hover:text-foreground dark:border-white/[0.14] dark:bg-white/[0.10] dark:hover:bg-white/[0.16]"
              onClick={() => workbenchSidebar.dispatchAction({ type: 'exit-edit' })}
            >
              <Check size={14} strokeWidth={2} aria-hidden="true" />
              <span>{t('workbench.header.exitEdit', '退出编辑')}</span>
            </Button>
          </Tooltip>
        ) : (
          <Tooltip
            content={t('workbench.header.editWorkbench', '编辑工作台')}
            shortcut={formatShortcutTooltip(shortcutBindings.toggleEditMode)}
            side="bottom"
          >
            <Button
              type="button"
              variant="ghost"
              size="xs"
              className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => workbenchSidebar.dispatchAction({ type: 'enter-edit' })}
            >
              <Pencil size={13} strokeWidth={1.8} aria-hidden="true" />
              <span>{t('workbench.header.edit', '编辑')}</span>
            </Button>
          </Tooltip>
        )
      )}
      {activeWorkbenchApp ? (
        <Tooltip
          side="bottom"
          content={
            hasWorkbenchCloudUpdates
              ? t('workbench.header.publishUpdateTooltip', '本地有新修改待同步到企业云端 · 点击发布更新')
              : isWorkbenchShared
                ? sharedWorkbenchOwner
                  ? t('workbench.header.sharedByTooltip', {
                      owner: sharedWorkbenchOwner,
                      defaultValue: `由 ${sharedWorkbenchOwner} 分享 · 点击查看或复制为我的工作台`,
                    })
                  : t('workbench.header.sharedTooltip', '同事分享的工作台 · 点击查看或复制为我的工作台')
                : isWorkbenchPublished
                  ? t('workbench.header.publishedTooltip', '已发布到企业云端 · 点击管理分享与更新')
                  : t('workbench.header.publishTooltip', '发布到企业云端与团队协作')
          }
        >
          <Button
            type="button"
            variant="ghost"
            size="xs"
            aria-label={
              hasWorkbenchCloudUpdates
                ? t('workbench.header.publishUpdate', '发布更新')
                : isWorkbenchShared
                  ? t('workbench.header.shared', '共享')
                  : isWorkbenchPublished
                    ? t('workbench.header.published', '已发布')
                    : t('workbench.header.publish', '发布')
            }
            className={
              hasWorkbenchCloudUpdates
                ? 'h-7 gap-1.5 rounded-[8px] border border-[#007aff]/25 bg-[#007aff]/[0.08] px-2.5 text-xs font-medium text-[#007aff] shadow-[0_1px_2px_rgba(10,10,12,0.04)] hover:bg-[#007aff]/[0.13] hover:text-[#007aff] dark:border-[#0a84ff]/30 dark:bg-[#0a84ff]/[0.14] dark:text-[#0a84ff] dark:hover:bg-[#0a84ff]/[0.20] dark:hover:text-[#0a84ff]'
                : isWorkbenchPublished
                  ? 'h-7 gap-1.5 rounded-[8px] border border-black/[0.08] bg-white px-2.5 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(10,10,12,0.04)] hover:bg-white/90 dark:border-white/[0.12] dark:bg-white/[0.08] dark:hover:bg-white/[0.14]'
                  : 'h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground'
            }
            onClick={(event) => {
              workbenchSidebar.dispatchAction({
                type: 'cloud',
                anchor: snapshotPopoverAnchor(event.currentTarget),
              });
            }}
          >
            {hasWorkbenchCloudUpdates ? (
              <CloudUpload
                size={15}
                strokeWidth={1.9}
                className="text-[#007aff] dark:text-[#0a84ff]"
                aria-hidden="true"
              />
            ) : isWorkbenchShared ? (
              <Users
                size={14}
                strokeWidth={1.9}
                className="text-[#007aff] dark:text-[#0a84ff]"
                aria-hidden="true"
              />
            ) : (
              <Cloud
                size={16}
                strokeWidth={isWorkbenchPublished ? 1.9 : 1.8}
                className={isWorkbenchPublished ? 'text-[#007aff] dark:text-[#0a84ff]' : undefined}
                aria-hidden="true"
              />
            )}
            <span>
              {hasWorkbenchCloudUpdates
                ? t('workbench.header.publishUpdate', '发布更新')
                : isWorkbenchShared
                  ? t('workbench.header.shared', '共享')
                  : isWorkbenchPublished
                    ? t('workbench.header.published', '已发布')
                    : t('workbench.header.publish', '发布')}
            </span>
          </Button>
        </Tooltip>
      ) : (
        <>
          <Tooltip side="bottom" content={t('workbench.header.templatesTooltip', '从官方、企业团队或个人模板快速创建工作台')}>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label={t('workbench.header.templates', '模板')}
              className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={() => {
                workbenchSidebar.dispatchAction({ type: 'templates' });
              }}
            >
              <LayoutTemplate size={14} strokeWidth={1.8} aria-hidden="true" />
              <span>{t('workbench.header.templates', '模板')}</span>
            </Button>
          </Tooltip>
          <Tooltip side="bottom" content={t('workbench.header.teamShareTooltip', '查看团队分享的工作台')}>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label={t('workbench.header.teamShare', '团队分享')}
              className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={(event) => {
                workbenchSidebar.dispatchAction({
                  type: 'cloud',
                  anchor: snapshotPopoverAnchor(event.currentTarget),
                });
              }}
            >
              <Users size={14} strokeWidth={1.8} aria-hidden="true" />
              <span>{t('workbench.header.teamShare', '团队分享')}</span>
            </Button>
          </Tooltip>
        </>
      )}
      {activeWorkbenchApp && !workbenchState.editMode && workbenchMoreMenu}
      {activeWorkbenchApp && workbenchState.editMode && (
        <>
          <span
            aria-hidden="true"
            className="mx-0.5 h-3.5 w-px bg-black/[0.08] dark:bg-white/[0.12]"
          />
          <Tooltip content={t('workbench.history')} side="bottom">
            <HeaderActionButton
              compact
              aria-label={t('workbench.history')}
              onClick={(event) => {
                workbenchSidebar.dispatchAction({
                  type: 'history',
                  anchor: snapshotPopoverAnchor(event.currentTarget),
                });
              }}
            >
              <History size={15} strokeWidth={1.8} aria-hidden="true" />
            </HeaderActionButton>
          </Tooltip>
          {workbenchMoreMenu}
          <Tooltip
            content={workbenchState.builderPanelOpen ? t('workbench.hideAiBuilder') : t('workbench.showAiBuilder')}
            shortcut={formatShortcutTooltip(shortcutBindings.toggleAssistant)}
            side="bottom"
          >
            <HeaderActionButton
              compact
              aria-label={workbenchState.builderPanelOpen ? t('workbench.hideAiBuilder') : t('workbench.showAiBuilder')}
              aria-pressed={workbenchState.builderPanelOpen}
              className={
                workbenchState.builderPanelOpen
                  ? 'rounded-[8px] bg-black/[0.07] text-foreground hover:bg-black/[0.11] dark:bg-white/[0.12] dark:hover:bg-white/[0.18]'
                  : 'rounded-[8px]'
              }
              onClick={() => workbenchSidebar.dispatchAction({ type: 'toggle-builder' })}
            >
              <WorkbenchAssistantIcon className="h-[14.5px] w-[14.5px]" />
            </HeaderActionButton>
          </Tooltip>
        </>
      )}
    </div>
  );
  const actions =
    view === 'workbench'
      ? workbenchLoading
        ? null
        : isWorkbenchClarifying
          ? <div className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag]">{workbenchMoreMenu}</div>
          : workbenchActions
      : view === 'home'
        ? <div ref={homeActionsRef} className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag] ms-auto ps-3" />
      : view === 'workmate'
        ? <div ref={workmateActionsRef} className="flex shrink-0 items-center gap-1 [-webkit-app-region:no-drag] ms-auto ps-3" />
      : view === 'meeting'
        ? <div ref={meetingActionsRef} className="flex shrink-0 items-center gap-1.5 [-webkit-app-region:no-drag] ms-auto ps-3" />
      : view === 'plugins' && !selectedPlugin
      ? refreshButton
      : view === 'activity'
        ? activityActions
        : view === 'experience-tips' && !article
          ? <div ref={experienceTipsActionsRef} className="shrink-0 [-webkit-app-region:no-drag] ms-auto ps-3" />
          : view === 'usage'
            ? profileActions
            : null;

  const hasBreadcrumbNav = Boolean(
    (view === 'plugins' && selectedPlugin) ||
      (view === 'plugin-view' && navigation?.path.length) ||
      meetingDetail ||
      workmateDetail,
  );
  const hasHeaderContent = Boolean(
    article || hasBreadcrumbNav || title || (view === 'plugin-view' && navigation?.actions?.length) || actions,
  );

  return (
    <header
      className={`seed-app-header flex min-w-0 items-center justify-between${isMac ? ' seed-app-header--mac' : ''}${isMac && sidebarCollapsed ? ' seed-app-header--sidebar-collapsed' : ''}${!isMac && !isWindows && sidebarCollapsed ? ' seed-app-header--window-navigation-collapsed' : ''}${isWindows ? ' seed-app-header--win-card' : ''}${isWindows && !hasHeaderContent ? ' seed-app-header--win-empty' : ''}`}
    >
      {article ? (
        <button
          className="-mx-2 inline-flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[14px] font-medium text-foreground [-webkit-app-region:no-drag] hover:bg-muted"
          type="button"
          onClick={article.onBack}
          aria-label={t('experienceTips.backToList')}
        >
          <ChevronLeft size={16} aria-hidden="true" />
          {title}
        </button>
      ) : hasBreadcrumbNav ? (
        <nav
          className={`seed-header-breadcrumbs flex min-w-0 items-center whitespace-nowrap text-[13.5px] font-normal leading-none [-webkit-app-region:no-drag] ${hasBreadcrumbRoot ? 'gap-1' : 'gap-2'}`}
          aria-label={
            meetingDetail
              ? t('nav.meeting')
              : workmateDetail
                ? t('nav.workmate')
                : t('plugins.breadcrumb')
          }
          aria-busy={navigation?.busy || undefined}
        >
          {hasBreadcrumbRoot && (
            workmateDetail ? (
              <span className="inline-flex h-8 shrink-0 items-center text-[14px] font-medium text-foreground">
                {title}
              </span>
            ) : (
              <button
                className="-mx-2 inline-flex h-8 shrink-0 items-center rounded-lg px-2 text-[14px] font-medium text-foreground transition"
                type="button"
                onClick={meetingDetail ? meetingDetail.onBack : onBackToPlugins}
              >
                {title}
              </button>
            )
          )}
          {breadcrumbs.map((item, index) => (
            <Fragment key={item.id === null ? 'root' : `item:${item.id}`}>
              {(hasBreadcrumbRoot || index > 0) && <ChevronRight size={15} className="min-w-0 shrink-0 text-muted-foreground" aria-hidden="true" />}
              {index === breadcrumbs.length - 1 ? (
                <>
                  <span className="seed-header-breadcrumb seed-header-breadcrumb--tail min-w-0 truncate text-foreground" aria-current="page" title={item.label}>{item.label}</span>
                  {workmateDetail?.scope === 'cross_org' && (
                    <span className="ms-1 inline-flex shrink-0 items-center rounded-full bg-blue-500/12 px-1.5 py-0.5 text-[10.5px] font-medium text-blue-700 dark:text-blue-300">
                      外部
                    </span>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  className={`seed-header-breadcrumb seed-header-breadcrumb--${index < breadcrumbs.length - 2 ? 'middle' : 'tail'} -mx-2 inline-flex h-8 min-w-0 items-center rounded-lg px-2 text-muted-foreground transition hover:text-foreground disabled:cursor-wait`}
                  disabled={navigation?.busy}
                  onClick={() => void navigation?.navigate(item.id)}
                  aria-label={item.label}
                >
                  <span className="truncate">{item.label}</span>
                </button>
              )}
            </Fragment>
          ))}
        </nav>
      ) : view === 'browser-work' ? (
        <div className="flex h-full min-w-0 flex-1 items-center gap-2.5">
          <h1 className="m-0 shrink-0 truncate text-[13.5px] font-medium">{title}</h1>
          <span aria-hidden="true" className="h-3.5 w-px shrink-0 bg-border" />
          <div
            ref={browserWorkHeaderRef}
            data-slot="browser-work-header-slot"
            className="flex h-full min-w-0 flex-1 items-center"
          />
        </div>
      ) : view === 'plugin-view' ? (
        <h1 className="m-0 min-w-0 truncate text-[13.5px] font-medium" title={title}>{title}</h1>
      ) : (
        <h1 className="m-0 truncate text-[13.5px] font-medium">{title}</h1>
      )}
      {view === 'plugin-view' && navigation?.actions?.length ? <div className="flex shrink-0 items-center gap-0.5 [-webkit-app-region:no-drag]">{navigation.actions.map((action) => {
        const key = action.icon.replace(/(^|-)([a-z])/g, (_match, _dash: string, letter: string) => letter.toUpperCase());
        const Icon = icons[key as keyof typeof icons];
        const size = key === 'Pencil' ? 13 : 15;
        const lowerIcon = key === 'Pencil' || key === 'UserPlus' || key === 'Trash2';
        return <HeaderActionButton compact key={action.id} aria-label={action.label} onClick={action.onClick}>
          {Icon && <Icon size={size} strokeWidth={1.8} className={lowerIcon ? 'translate-y-[0.75px]' : undefined} aria-hidden="true" />}
        </HeaderActionButton>;
      })}</div> : view === 'browser-work' ? null : (actions || <span />)}
    </header>
  );
}
