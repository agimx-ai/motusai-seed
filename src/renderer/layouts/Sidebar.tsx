import { Building2, Check, ChevronRight, LoaderCircle, LogOut, Settings, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SeedDebugCatalogOrganization, SeedSnapshot } from '../../shared/contracts';
import { SidebarNavigation } from './SidebarNavigation';
import { SidebarQuickActions } from './SidebarQuickActions';
import type { PluginSidebarEntry } from '../features/plugins/plugin-sidebar';
import { UserAvatar } from '../components/UserAvatar';
import { SidebarToggleButton } from '../components/SidebarToggleButton';
import { CreditUsageButton } from '../components/CreditUsageButton';
import { Tooltip, useReducedMotion } from '@motus-ai/seed-sdk/react';
import { cx, isSettingsView, type View } from '../lib/display';
import { SettingsNavigation } from './SettingsNavigation';
import { SidebarNotificationBell } from './SidebarNotificationBell';
import { ConfirmDialog } from '../components/ConfirmDialog';

const accountMenuSurfaceClass =
  'seed-account-menu absolute bottom-[50px] left-3 right-3 origin-bottom overflow-hidden rounded-[12px] border p-1';

type SidebarProps = {
  collapsed: boolean;
  resizing?: boolean;
  width: number;
  view: View;
  selectedNavigationKey?: string;
  snapshot: SeedSnapshot;
  loggingOut: boolean;
  pluginUpdateCount: number;
  experienceTipCount?: number;
  onNavigate: (view: Exclude<View, 'plugin-view'>) => void;
  onOpenPlugin: (entry: PluginSidebarEntry) => void;
  onShowPluginUpdates: () => void;
  activeOrganization?: { id: string; name: string } | null;
  organizations?: SeedDebugCatalogOrganization[];
  switchingOrganization?: boolean;
  onSelectOrganization?: (organizationId: string) => void;
  onLogout: () => void;
  onDownloadUpdate: () => void;
  onInstallUpdate: () => void;
  onOpenPersonalWallet: () => void;
  onToggle: () => void;
};

export function Sidebar({
  collapsed,
  resizing = false,
  width,
  view,
  selectedNavigationKey,
  snapshot,
  loggingOut,
  pluginUpdateCount,
  experienceTipCount,
  onNavigate,
  onOpenPlugin,
  onShowPluginUpdates,
  activeOrganization,
  organizations,
  switchingOrganization = false,
  onSelectOrganization,
  onLogout,
  onDownloadUpdate,
  onInstallUpdate,
  onOpenPersonalWallet,
  onToggle,
}: SidebarProps) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [confirmingLogout, setConfirmingLogout] = useState(false);
  const [personalWallet, setPersonalWallet] = useState<{
    userId: string;
    available: number | null;
    total: number | null;
    unavailable: boolean;
  } | null>(null);
  const [dismissedLowCredits, setDismissedLowCredits] = useState<{ userId: string; balance: number } | null>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const accountMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (collapsed) setAccountMenuOpen(false);
  }, [collapsed]);

  const userId = snapshot.user?.id;
  const currentWallet = personalWallet?.userId === userId ? personalWallet : null;
  const personalBalance = currentWallet?.available ?? null;
  const walletUnavailable = currentWallet?.unavailable ?? false;
  const showLowCredits =
    !accountMenuOpen &&
    userId &&
    personalBalance !== null &&
    personalBalance < 20 &&
    (dismissedLowCredits?.userId !== userId || dismissedLowCredits.balance !== personalBalance);

  useEffect(() => {
    if (personalBalance !== null && personalBalance >= 20) setDismissedLowCredits(null);
  }, [personalBalance]);

  useEffect(() => {
    if (!userId) return;
    let active = true;
    let requestNumber = 0;
    const refreshWallet = () => {
      const request = ++requestNumber;
      void window.motusSeed
        .personalCreditWallet()
        .then((wallet) => {
          if (active && request === requestNumber)
            setPersonalWallet({ userId, available: wallet.available, total: wallet.total ?? null, unavailable: false });
        })
        .catch(() => {
          if (active && request === requestNumber)
            setPersonalWallet({ userId, available: null, total: null, unavailable: true });
        });
    };
    const refreshWhenVisible = () => {
      if (!document.hidden) refreshWallet();
    };
    refreshWallet();
    const interval = window.setInterval(refreshWhenVisible, 60_000);
    window.addEventListener('focus', refreshWhenVisible);
    document.addEventListener('visibilitychange', refreshWhenVisible);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshWhenVisible);
      document.removeEventListener('visibilitychange', refreshWhenVisible);
    };
  }, [accountMenuOpen, userId]);

  useEffect(() => {
    if (!accountMenuOpen) return;

    const closeOnOutsidePress = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!accountButtonRef.current?.contains(target) && !accountMenuRef.current?.contains(target))
        setAccountMenuOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setAccountMenuOpen(false);
      accountButtonRef.current?.focus();
    };
    const closeOnWindowBlur = () => setAccountMenuOpen(false);

    document.addEventListener('pointerdown', closeOnOutsidePress);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('blur', closeOnWindowBlur);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePress);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('blur', closeOnWindowBlur);
    };
  }, [accountMenuOpen]);

  const navigate = (nextView: Exclude<View, 'plugin-view'>) => {
    setAccountMenuOpen(false);
    onNavigate(nextView);
  };
  const appName = t('common.appName');
  const displayName = snapshot.user ? snapshot.user.displayName : appName;
  const avatar = snapshot.user?.avatarDataUrl;

  return (
    <aside
      id="seed-left-sidebar"
      data-slot="seed-left-sidebar"
      data-state={collapsed ? 'closed' : 'open'}
      className={cx(
        'seed-sidebar relative z-20 min-h-0 min-w-0 overflow-hidden text-sidebar-foreground',
        collapsed && 'pointer-events-none',
      )}
      aria-hidden={collapsed}
      inert={collapsed}
    >
      <div
        data-slot="seed-left-sidebar-inner"
        className="flex h-full min-h-0 shrink-0 flex-col pl-3 pr-2.5 pb-1.5"
        style={{
          width,
          opacity: collapsed ? 0 : 1,
          transform: collapsed ? 'translate3d(-20px, 0, 0)' : 'translate3d(0, 0, 0)',
          transition:
            resizing || reducedMotion
              ? 'none'
              : 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out',
        }}
      >
        <div className="mb-3 flex min-h-7 items-center gap-1.5 px-1.5">
          <div className="min-w-0 flex-1 truncate font-display text-[15.5px] font-semibold leading-6 tracking-[-0.02em] text-foreground">
            {appName}
          </div>
          <div className="-mr-1.5 flex shrink-0 items-center gap-1">
            <SidebarNotificationBell
              pluginUpdateCount={pluginUpdateCount}
              experienceTipCount={experienceTipCount}
              collapsed={collapsed}
              plugins={snapshot.plugins}
              onShowPluginUpdates={onShowPluginUpdates}
              onShowExperienceTips={() => navigate('experience-tips')}
            />
            <SidebarQuickActions collapsed={collapsed} />
            {window.motusWindow.platform !== 'darwin' && (
              <SidebarToggleButton className="h-6 w-6" collapsed={false} onToggle={onToggle} />
            )}
          </div>
        </div>
        {isSettingsView(view) ? (
          <SettingsNavigation
            view={view}
            user={{ name: displayName, avatar }}
            onNavigate={navigate}
          />
        ) : (
          <>
            <SidebarNavigation
              view={view}
              selectedKey={selectedNavigationKey}
              onNavigate={navigate}
              onOpenPlugin={onOpenPlugin}
            />
            <div className="relative -ml-3 -mr-2.5 mt-auto px-1">
              {showLowCredits && (
                <div className={accountMenuSurfaceClass}>
                  <div className="px-2 py-2 text-foreground">
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-[12px] font-medium leading-4" role="status" aria-live="polite">
                        {t('nav.lowCreditsTitle', { count: personalBalance.toLocaleString() })}
                      </span>
                      <button
                        className="-mr-1 -mt-1 grid h-6 w-6 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-[var(--sidebar-item-active)] hover:text-foreground focus-visible:outline-none"
                        type="button"
                        aria-label={t('nav.dismissLowCredits')}
                        onClick={() => setDismissedLowCredits({ userId, balance: personalBalance })}
                      >
                        <X size={13} strokeWidth={1.8} />
                      </button>
                    </div>
                    <p className="m-0 mt-0.5 text-[11px] leading-[15px] text-muted-foreground">
                      {t('nav.lowCreditsDescription')}
                    </p>
                    <div
                      className="mt-2.5 h-1 overflow-hidden rounded-full bg-[var(--sidebar-menu-divider)]"
                      role="meter"
                      aria-label={t('nav.lowCreditsMeter')}
                      aria-valuemin={0}
                      aria-valuemax={20}
                      aria-valuenow={Math.max(0, personalBalance)}
                    >
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${(Math.max(0, personalBalance) / 20) * 100}%` }}
                      />
                    </div>
                    <div className="mt-2">
                      <button
                        className="w-full rounded-full bg-primary px-3 py-1 text-[11px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none"
                        type="button"
                        onClick={onOpenPersonalWallet}
                      >
                        {t('nav.addCredits')}
                      </button>
                    </div>
                  </div>
                </div>
              )}
              {accountMenuOpen && (
                <div
                  ref={accountMenuRef}
                  id="account-menu"
                  className={`${accountMenuSurfaceClass} seed-full-motion:animate-[rise_.12s_ease-out_both]`}
                  role="menu"
                >
                  <div className="border-b border-[var(--sidebar-menu-divider)] pb-1">
                    <button
                      className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[11px] text-foreground transition-colors hover:bg-[var(--sidebar-item-active)] focus-visible:bg-[var(--sidebar-item-active)] focus-visible:outline-none"
                      type="button"
                      role="menuitem"
                      aria-label={`${displayName} · ${t('nav.profile')}`}
                      onClick={() => navigate('usage')}
                    >
                      <UserAvatar
                        className="grid h-5 w-5 place-items-center overflow-hidden rounded-full bg-[#8d9899] text-[8px] text-white dark:bg-[#718086]"
                        imageUrl={avatar}
                        name={displayName}
                      />
                      <span className="truncate">{displayName}</span>
                    </button>
                  </div>
                  <div className="my-1.5 rounded-[10px] bg-muted/60 px-2.5 py-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-muted-foreground">{t('nav.creditBalance')}</span>
                      <button
                        type="button"
                        role="menuitem"
                        className="inline-flex cursor-pointer items-center gap-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-none"
                        onClick={() => navigate('usage')}
                      >
                        {t('nav.creditDetails')}
                        <ChevronRight size={11} strokeWidth={1.9} aria-hidden="true" />
                      </button>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="min-w-0 truncate text-[15px] font-semibold leading-5 tracking-[-0.01em] tabular-nums text-foreground">
                        {walletUnavailable
                          ? t('nav.creditsUnavailable')
                          : personalBalance === null
                            ? '—'
                            : personalBalance.toLocaleString()}
                      </span>
                      <button
                        type="button"
                        role="menuitem"
                        className="inline-flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/85 bg-card px-2.5 text-[11px] font-medium text-foreground transition-colors hover:bg-[var(--sidebar-item-active)] focus-visible:outline-none"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          onOpenPersonalWallet();
                        }}
                      >
                        {t('nav.topUpCredits')}
                      </button>
                    </div>
                  </div>
                  {(snapshot.user?.role === 'admin' || snapshot.user?.role === 'developer') &&
                    organizations &&
                    organizations.length > 0 &&
                    onSelectOrganization && (
                      <div className="my-1 border-t border-[var(--sidebar-menu-divider)] pt-1.5">
                        <div className="flex items-center justify-between px-2 pb-1 text-[11px] font-medium text-muted-foreground">
                          <span>{t('nav.switchOrganization')}</span>
                          {switchingOrganization && <LoaderCircle size={11} className="animate-spin" />}
                        </div>
                        <div className="max-h-[168px] space-y-0.5 overflow-y-auto" role="group" aria-label={t('nav.switchOrganization')}>
                          {organizations.map((org) => {
                            const selected = org.id === activeOrganization?.id;
                            return (
                              <button
                                key={org.id}
                                type="button"
                                role="menuitemradio"
                                aria-checked={selected}
                                disabled={switchingOrganization}
                                className={cx(
                                  'flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-[12px] transition-colors focus-visible:outline-none disabled:opacity-50',
                                  selected
                                    ? 'bg-[var(--sidebar-item-active)] font-medium text-foreground'
                                    : 'text-foreground hover:bg-[var(--sidebar-item-active)]',
                                )}
                                onClick={() => {
                                  setAccountMenuOpen(false);
                                  if (!selected) onSelectOrganization(org.id);
                                }}
                              >
                                <Building2 size={12} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                                <span className="min-w-0 flex-1 truncate">{org.name}</span>
                                {selected && <Check size={12} className="shrink-0 text-primary" aria-hidden="true" />}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  <div className="py-0.5">
                    <button
                      type="button"
                      role="menuitem"
                      className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[12px] text-foreground transition hover:bg-[var(--sidebar-item-active)]"
                      onClick={() => navigate('settings')}
                    >
                      <Settings size={12} />
                      {t('nav.settings')}
                    </button>
                    <button
                      className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[12px] text-foreground transition hover:bg-[var(--sidebar-item-active)] disabled:cursor-default disabled:opacity-50"
                      type="button"
                      role="menuitem"
                      disabled={loggingOut}
                      onClick={() => {
                        setAccountMenuOpen(false);
                        setConfirmingLogout(true);
                      }}
                    >
                      {loggingOut ? <LoaderCircle className="seed-full-motion:animate-spin" size={12} /> : <LogOut size={12} />}
                      {t(loggingOut ? 'nav.loggingOut' : 'nav.logout')}
                    </button>
                  </div>
                </div>
              )}
              <div className="grid h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-2">
                <button
                  ref={accountButtonRef}
                  className={cx(
                    'grid h-8 min-w-0 grid-cols-[24px_minmax(0,1fr)] items-center gap-2.5 rounded-[10px] px-2 text-left transition-colors hover:bg-[var(--sidebar-item-active)] focus-visible:bg-[var(--sidebar-item-active)] focus-visible:outline-none',
                    accountMenuOpen && 'bg-[var(--sidebar-item-active)]',
                  )}
                  onClick={() => setAccountMenuOpen((open) => !open)}
                  aria-expanded={accountMenuOpen}
                  aria-controls="account-menu"
                  aria-haspopup="menu"
                >
                  <UserAvatar
                    className="grid h-6 w-6 place-items-center overflow-hidden rounded-full bg-[#8d9899] text-[9px] font-medium text-white dark:bg-[#718086]"
                    imageUrl={avatar}
                    name={displayName}
                  />
                  {activeOrganization ? (
                    <span className="min-w-0">
                      <strong className="block truncate text-[12.5px] font-normal leading-4">{displayName}</strong>
                      <span
                        data-slot="sidebar-active-org-name"
                        className="block truncate text-[10.5px] leading-3.5 text-muted-foreground"
                        title={activeOrganization.name}
                      >
                        {activeOrganization.name}
                      </span>
                    </span>
                  ) : (
                    <strong className="block truncate text-[13px] font-normal">{displayName}</strong>
                  )}
                </button>
                <UpdateControl
                  snapshot={snapshot}
                  onDownload={onDownloadUpdate}
                  onInstall={onInstallUpdate}
                  available={personalBalance}
                  total={currentWallet?.total ?? null}
                  onUsage={() => navigate('usage')}
                />
              </div>
            </div>
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirmingLogout}
        title={t('nav.logout')}
        description={t('nav.logoutConfirm')}
        confirmLabel={t(loggingOut ? 'nav.loggingOut' : 'nav.logout')}
        cancelLabel={t('common.cancel')}
        busy={loggingOut}
        onConfirm={onLogout}
        onCancel={() => {
          setConfirmingLogout(false);
          window.requestAnimationFrame(() => accountButtonRef.current?.focus());
        }}
      />
    </aside>
  );
}

function UpdateControl({
  snapshot,
  onDownload,
  onInstall,
  available,
  total,
  onUsage,
}: {
  snapshot: SeedSnapshot;
  onDownload: () => void;
  onInstall: () => void;
  available: number | null;
  total: number | null;
  onUsage: () => void;
}) {
  const { t } = useTranslation();
  const update = snapshot.update;
  const retryable = update.status === 'error' && Boolean(update.availableVersion);
  if (update.status === 'available' || retryable) {
    const title = t('settings.updateAvailableDescription', { version: update.availableVersion });
    const label = snapshot.platform === 'darwin' ? t('nav.downloadNewVersion') : t('nav.update');
    return (
      <Tooltip content={title}>
        <button
          className="h-[22px] rounded-full bg-[#3095ec] px-2.5 text-[10px] font-medium text-white shadow-[0_1px_2px_rgba(25,118,210,.18)] transition hover:bg-[#2588df] focus-visible:outline-none"
          type="button"
          onClick={onDownload}
          aria-label={title}
        >
          {label}
        </button>
      </Tooltip>
    );
  }
  if (update.status === 'downloading') {
    const percent = Math.round(update.percent || 0);
    const title = t('settings.downloadingUpdate', { percent });
    return (
      <Tooltip content={title}>
        <span
          className="grid h-[22px] min-w-9 place-items-center rounded-full bg-[#3095ec] px-2 text-[10px] font-medium tabular-nums text-white shadow-[0_1px_2px_rgba(25,118,210,.18)]"
          role="status"
          aria-label={title}
        >
          {percent}%
        </span>
      </Tooltip>
    );
  }
  if (update.status === 'downloaded') {
    const title = t('settings.updateReadyDescription', { version: update.availableVersion });
    return (
      <Tooltip content={title}>
        <button
          className="h-[22px] rounded-full bg-[#3095ec] px-2.5 text-[10px] font-medium text-white shadow-[0_1px_2px_rgba(25,118,210,.18)] transition hover:bg-[#2588df] focus-visible:outline-none"
          type="button"
          onClick={onInstall}
          aria-label={title}
        >
          {t('settings.restartToUpdate')}
        </button>
      </Tooltip>
    );
  }
  return <CreditUsageButton available={available} total={total} onClick={onUsage} />;
}
