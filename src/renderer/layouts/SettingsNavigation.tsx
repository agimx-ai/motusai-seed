import { ArrowLeft, Bell, Blocks, Bot, Building2, History, Keyboard, Plug, Settings } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { NavItem } from '../components/NavItem'
import { UserAvatar } from '../components/UserAvatar'
import type { SettingsView } from '../lib/display'

export function SettingsNavigation({
  view,
  user,
  showPlatformDebug = false,
  onNavigate,
}: {
  view: SettingsView
  user?: { name?: string | null; avatar?: string | null }
  showPlatformDebug?: boolean
  onNavigate: (view: SettingsView | 'workbench') => void
}) {
  const { t } = useTranslation()
  const profileLabel = user?.name?.trim() || t('nav.profile')
  return <>
    <div className="mb-4"><NavItem iconSpacing="compact" active={false} icon={<ArrowLeft size={16} strokeWidth={1.8} />} label={t('nav.backToApp')} onClick={() => onNavigate('workbench')} /></div>
    <span className="mb-2 px-1 text-[14px] font-medium text-muted-foreground">{t('nav.profile')}</span>
    <nav className="grid gap-px" aria-label={t('nav.profile')}>
      <NavItem
        size="default"
        tone="foreground"
        iconSpacing="compact"
        active={view === 'usage'}
        icon={
          <UserAvatar
            className="grid h-5 w-5 shrink-0 place-items-center overflow-hidden rounded-full bg-[#8d9899] text-[9px] font-medium text-white dark:bg-[#718086]"
            imageUrl={user?.avatar ?? undefined}
            name={profileLabel}
          />
        }
        label={profileLabel}
        onClick={() => onNavigate('usage')}
      />
    </nav>
    <span className="mb-2 mt-5 px-1 text-[14px] font-medium text-muted-foreground">{t('nav.app')}</span>
    <nav className="grid gap-px" aria-label={t('nav.app')}>
      <NavItem size="compact" tone="foreground" iconSpacing="compact" active={view === 'settings'} icon={<Settings size={16} strokeWidth={1.8} />} label={t('nav.general')} onClick={() => onNavigate('settings')} />
      <NavItem size="compact" tone="foreground" iconSpacing="compact" active={view === 'notifications'} icon={<Bell size={16} strokeWidth={1.8} />} label={t('nav.notifications')} onClick={() => onNavigate('notifications')} />
      <NavItem size="compact" tone="foreground" iconSpacing="compact" active={view === 'shortcuts'} icon={<Keyboard size={16} strokeWidth={1.8} />} label={t('nav.shortcuts')} onClick={() => onNavigate('shortcuts')} />
      <NavItem size="compact" tone="foreground" iconSpacing="compact" active={view === 'activity'} icon={<History size={16} strokeWidth={1.8} />} label={t('nav.activity')} onClick={() => onNavigate('activity')} />
    </nav>
    <span className="mb-2 mt-5 px-1 text-[14px] font-medium text-muted-foreground">{t('nav.aiAndExtensions')}</span>
    <nav className="grid gap-px" aria-label={t('nav.aiAndExtensions')}>
      <NavItem size="compact" tone="foreground" iconSpacing="compact" active={view === 'agent-settings'} icon={<Bot size={16} strokeWidth={1.8} />} label={t('nav.agent')} onClick={() => onNavigate('agent-settings')} />
      <NavItem size="compact" tone="foreground" iconSpacing="compact" active={view === 'plugin-settings'} icon={<Blocks size={16} strokeWidth={1.8} />} label={t('nav.plugins')} onClick={() => onNavigate('plugin-settings')} />
      <NavItem size="compact" tone="foreground" iconSpacing="compact" active={view === 'external-agent-settings'} icon={<Plug size={16} strokeWidth={1.8} />} label={t('nav.externalAgents')} onClick={() => onNavigate('external-agent-settings')} />
    </nav>
    {showPlatformDebug && (
      <>
        <span className="mb-2 mt-5 px-1 text-[14px] font-medium text-muted-foreground">{t('nav.platformDebug')}</span>
        <nav className="grid gap-px" aria-label={t('nav.platformDebug')}>
          <NavItem
            size="compact"
            tone="foreground"
            iconSpacing="compact"
            active={view === 'organization-debug-settings'}
            icon={<Building2 size={16} strokeWidth={1.8} />}
            label={t('nav.organizationDebug')}
            onClick={() => onNavigate('organization-debug-settings')}
          />
        </nav>
      </>
    )}
  </>
}
