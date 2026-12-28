import { Tooltip } from '@motus-ai/seed-sdk/react';
import { Bell, Blocks, BookOpen, ChevronRight, Mic } from 'lucide-react';
import { animate, AnimatePresence, motion, useMotionValue } from 'motion/react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { SeedInstalledPlugin } from '../../shared/contracts';
import { LiquidGlassPopover, LiquidGlassSection, type LiquidGlassAnchor } from '../components/LiquidGlass';
import { notificationCountColors } from '../components/NavigationCount';
import { pluginSidebar } from '../features/plugins/plugin-sidebar';
import { useReducedMotion } from '../hooks/use-reduced-motion';
import { cx } from '../lib/display';
import { SidebarEntryIcon } from './SidebarNavigation';

const digitRoll = {
  enter: (direction: number) => ({ y: `${direction * 100}%` }),
  visible: { y: '0%' },
  exit: (direction: number) => ({ y: `${direction * -100}%` }),
};

export function SidebarNotificationBell({
  pluginUpdateCount,
  experienceTipCount = 0,
  meetingShareCount = 0,
  collapsed = false,
  plugins,
  onShowPluginUpdates,
  onShowExperienceTips,
  onShowSharedMeetings,
}: {
  pluginUpdateCount: number;
  experienceTipCount?: number;
  meetingShareCount?: number;
  collapsed?: boolean;
  plugins?: readonly Pick<SeedInstalledPlugin, 'id' | 'organization' | 'name'>[];
  onShowPluginUpdates: () => void;
  onShowExperienceTips: () => void;
  onShowSharedMeetings?: () => void;
}) {
  const { t } = useTranslation();
  const sidebarEntries = useSyncExternalStore(pluginSidebar.subscribe, pluginSidebar.snapshot);
  const pluginById = plugins ? new Map(plugins.map((plugin) => [plugin.id, plugin])) : null;
  const distinctOrgIds = new Set(
    (plugins ?? [])
      .map((plugin) => plugin.organization?.id?.trim())
      .filter((id): id is string => Boolean(id)),
  );
  const pluginNotifications = sidebarEntries.filter(
    (entry) =>
      entry.parent &&
      'host' in entry.parent &&
      entry.parent.host === 'notifications' &&
      (entry.badge ?? 0) > 0 &&
      (!pluginById || pluginById.has(entry.pluginId)),
  );
  const titleCounts = new Map<string, number>();
  for (const entry of pluginNotifications) {
    titleCounts.set(entry.title, (titleCounts.get(entry.title) ?? 0) + 1);
  }
  const pluginNotificationCount = pluginNotifications.reduce((sum, entry) => sum + (entry.badge ?? 0), 0);
  const count = pluginUpdateCount + experienceTipCount + meetingShareCount + pluginNotificationCount;
  const label = count > 0 ? t('nav.notificationsCount', { count }) : t('nav.notifications');
  const reducedMotion = useReducedMotion();
  const swing = useMotionValue(0);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [badge, setBadge] = useState({ count, direction: 0 });
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<LiquidGlassAnchor | null>(null);

  useEffect(() => {
    if (collapsed) setOpen(false);
  }, [collapsed]);

  useEffect(() => {
    if (count === badge.count) return;
    const direction = count > badge.count ? 1 : -1;
    setBadge({ count, direction });
    if (direction > 0 && !reducedMotion) {
      animate(swing, 0, { type: 'spring', stiffness: 250, damping: 13, velocity: -420 });
    }
  }, [badge.count, count, reducedMotion, swing]);

  useEffect(() => {
    if (reducedMotion) swing.jump(0);
    return () => swing.stop();
  }, [reducedMotion, swing]);

  const badgeCount = reducedMotion ? count : badge.count;
  const badgeText = badgeCount > 9 ? '9+' : String(badgeCount);

  const handleToggle = () => {
    if (!reducedMotion) {
      animate(swing, [swing.get(), -7, 0], { duration: 0.22, ease: 'easeInOut' });
    }
    if (!open && buttonRef.current) {
      const rect = buttonRef.current.getBoundingClientRect();
      setAnchor({
        top: rect.top,
        left: rect.left,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
        element: buttonRef.current,
      });
    }
    setOpen((prev) => !prev);
  };

  return (
    <>
      <Tooltip content={label}>
        <button
          ref={buttonRef}
          className={cx(
            'relative grid h-7 w-7 shrink-0 place-items-center rounded-lg transition-colors focus-visible:outline-none',
            count > 0
              ? 'bg-info-soft text-info hover:bg-info-hover'
              : 'text-muted-foreground/75 hover:bg-[var(--sidebar-item-active)] hover:text-foreground',
          )}
          type="button"
          onClick={handleToggle}
          aria-label={label}
          aria-expanded={open}
          aria-haspopup="dialog"
        >
          <motion.span className="inline-flex" style={{ rotate: swing, transformOrigin: '50% 15%' }} aria-hidden="true">
            <Bell size={15} strokeWidth={1.75} />
          </motion.span>
          {badgeCount > 0 && (
            <span
              className={`absolute -right-0.5 -top-0.5 grid h-[10px] min-w-[10px] place-items-center rounded-full px-[2px] text-[7px] font-semibold leading-none ${notificationCountColors}`}
              aria-hidden="true"
            >
              {reducedMotion ? badgeText : (
                <span className="grid overflow-hidden text-center tabular-nums">
                  <AnimatePresence custom={badge.direction} initial={badge.direction !== 0}>
                    <motion.span
                      key={badgeText}
                      className="col-start-1 row-start-1"
                      variants={digitRoll}
                      custom={badge.direction}
                      initial="enter"
                      animate="visible"
                      exit="exit"
                      transition={{ duration: 0.18, ease: 'easeOut' }}
                    >
                      {badgeText}
                    </motion.span>
                  </AnimatePresence>
                </span>
              )}
            </span>
          )}
        </button>
      </Tooltip>

      {typeof document !== 'undefined' &&
        createPortal(
          <LiquidGlassPopover
            open={open}
            anchor={anchor}
            align="center"
            width={260}
            radius={18}
            onClose={() => setOpen(false)}
            ariaLabel={t('notificationCenter.title')}
            headerLeft={
              <>
                <Bell size={14} className="shrink-0 text-muted-foreground" />
                <span className="truncate text-[13.5px] font-semibold tracking-tight text-foreground">
                  {t('notificationCenter.title')}
                </span>
                {count > 0 && (
                  <span className="shrink-0 rounded-full bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground dark:bg-white/[0.1]">
                    {count}
                  </span>
                )}
              </>
            }
            bodyClassName={count === 0 ? 'px-3.5 py-4' : 'p-2'}
          >
            {count === 0 ? (
              <div className="text-center text-muted-foreground">
                <div className="text-[12.5px] font-medium text-foreground">{t('notificationCenter.emptyTitle')}</div>
                <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                  {t('notificationCenter.emptyDescription')}
                </p>
              </div>
            ) : (
              <LiquidGlassSection divided padded={false} className="overflow-hidden">
                {pluginUpdateCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onShowPluginUpdates();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 px-2.5 py-2 text-left transition-colors hover:bg-black/[0.04] focus-visible:bg-black/[0.04] focus-visible:outline-none dark:hover:bg-white/[0.08] dark:focus-visible:bg-white/[0.08]"
                  >
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-info-soft text-info">
                      <Blocks size={14} strokeWidth={1.8} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12.5px] font-medium text-foreground">
                        {t('notificationCenter.pluginUpdatesTitle')}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {t('notificationCenter.pluginUpdatesDescription', { count: pluginUpdateCount })}
                      </span>
                    </span>
                    <span
                      className={`grid h-5 min-w-5 shrink-0 place-items-center rounded-full px-1.5 text-[10.5px] font-semibold leading-none ${notificationCountColors}`}
                    >
                      {pluginUpdateCount > 99 ? '99+' : pluginUpdateCount}
                    </span>
                    <ChevronRight size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                  </button>
                )}
                {experienceTipCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onShowExperienceTips();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 px-2.5 py-2 text-left transition-colors hover:bg-black/[0.04] focus-visible:bg-black/[0.04] focus-visible:outline-none dark:hover:bg-white/[0.08] dark:focus-visible:bg-white/[0.08]"
                  >
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-info-soft text-info">
                      <BookOpen size={14} strokeWidth={1.8} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12.5px] font-medium text-foreground">
                        {t('notificationCenter.experienceTipsTitle')}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {t('notificationCenter.experienceTipsDescription', { count: experienceTipCount })}
                      </span>
                    </span>
                    <span
                      className={`grid h-5 min-w-5 shrink-0 place-items-center rounded-full px-1.5 text-[10.5px] font-semibold leading-none ${notificationCountColors}`}
                    >
                      {experienceTipCount > 99 ? '99+' : experienceTipCount}
                    </span>
                    <ChevronRight size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                  </button>
                )}
                {meetingShareCount > 0 && onShowSharedMeetings && (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onShowSharedMeetings();
                    }}
                    className="flex w-full cursor-pointer items-center gap-2.5 px-2.5 py-2 text-left transition-colors hover:bg-black/[0.04] focus-visible:bg-black/[0.04] focus-visible:outline-none dark:hover:bg-white/[0.08] dark:focus-visible:bg-white/[0.08]"
                  >
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-info-soft text-info">
                      <Mic size={14} strokeWidth={1.8} aria-hidden="true" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12.5px] font-medium text-foreground">
                        {t('notificationCenter.meetingSharesTitle')}
                      </span>
                      <span className="block truncate text-[11px] text-muted-foreground">
                        {t('notificationCenter.meetingSharesDescription', { count: meetingShareCount })}
                      </span>
                    </span>
                    <span
                      className={`grid h-5 min-w-5 shrink-0 place-items-center rounded-full px-1.5 text-[10.5px] font-semibold leading-none ${notificationCountColors}`}
                    >
                      {meetingShareCount > 99 ? '99+' : meetingShareCount}
                    </span>
                    <ChevronRight size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                  </button>
                )}
                {pluginNotifications.map((entry) => {
                  const itemCount = entry.badge ?? 0;
                  const orgName = pluginById?.get(entry.pluginId)?.organization?.name?.trim() || '';
                  const showOrgTag =
                    Boolean(orgName) &&
                    (distinctOrgIds.size > 1 || (titleCounts.get(entry.title) ?? 0) > 1);
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        pluginSidebar.open(entry.key);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2.5 px-2.5 py-2 text-left transition-colors hover:bg-black/[0.04] focus-visible:bg-black/[0.04] focus-visible:outline-none dark:hover:bg-white/[0.08] dark:focus-visible:bg-white/[0.08]"
                    >
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-lg bg-info-soft text-info">
                        <SidebarEntryIcon name={entry.icon} sources={entry.iconSources} size={15} />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-[12.5px] font-medium text-foreground">{entry.title}</span>
                          {showOrgTag && (
                            <span
                              data-slot="notification-org-badge"
                              className="max-w-[72px] shrink-0 truncate rounded-md bg-black/[0.06] px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground dark:bg-white/[0.1]"
                              title={orgName}
                            >
                              {orgName}
                            </span>
                          )}
                        </span>
                        {entry.description && (
                          <span className="block truncate text-[11px] text-muted-foreground">{entry.description}</span>
                        )}
                      </span>
                      <span
                        className={`grid h-5 min-w-5 shrink-0 place-items-center rounded-full px-1.5 text-[10.5px] font-semibold leading-none ${notificationCountColors}`}
                      >
                        {itemCount > 99 ? '99+' : itemCount}
                      </span>
                      <ChevronRight size={14} className="shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  );
                })}
              </LiquidGlassSection>
            )}
          </LiquidGlassPopover>,
          document.body,
        )}
    </>
  );
}
