import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
} from '@motus-ai/seed-sdk/react';
import type { SeedWindowEditAction } from '../../shared/contracts';
import { cx } from '../lib/display';
import { AppLogo, WindowDragRegion } from './AppBrand';
import { SidebarToggleButton } from './SidebarToggleButton';

export type WindowChromeShellMenu = {
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  appName: string;
  appVersion: string;
  architecture: NodeJS.Architecture;
  onNavigate: (view: 'shortcuts' | 'activity' | 'settings') => void;
  onOpenDiagnostic: (mode: 'upload' | 'export') => void;
};

type MenuKey = 'edit' | 'window' | 'help';

function formatWindowsArchitecture(architecture: NodeJS.Architecture) {
  return `Windows ${architecture === 'ia32' ? 'x86' : architecture}`;
}

export function WindowChrome({ shellMenu }: { shellMenu?: WindowChromeShellMenu } = {}) {
  const { t } = useTranslation();
  const isWindows = window.motusWindow.platform === 'win32';
  const [maximized, setMaximized] = useState(false);
  const [openMenu, setOpenMenu] = useState<MenuKey | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);

  useEffect(() => {
    if (!isWindows) return;
    void window.motusWindow.isMaximized?.().then(setMaximized);
    return window.motusWindow.subscribeMaximized?.(setMaximized);
  }, [isWindows]);

  useEffect(() => {
    if (!shellMenu) {
      setOpenMenu(null);
      setAboutOpen(false);
    }
  }, [shellMenu]);

  if (!isWindows) return <WindowDragRegion />;

  const toggleMaximize = () => {
    void window.motusWindow.toggleMaximize().then(setMaximized);
  };

  const runEditAction = (action: SeedWindowEditAction) => {
    void window.motusWindow.editAction?.(action);
  };

  const windowControls = (
    <div className="seed-window-controls">
      <Tooltip content={t('window.minimize')} side="bottom">
        <button
          className="seed-window-control seed-window-control--minimize"
          type="button"
          onClick={() => void window.motusWindow.minimize()}
          aria-label={t('window.minimize')}
        >
          <span aria-hidden="true" />
        </button>
      </Tooltip>
      <Tooltip content={t(maximized ? 'window.restore' : 'window.maximize')} side="bottom">
        <button
          className="seed-window-control seed-window-control--maximize"
          type="button"
          onClick={toggleMaximize}
          aria-label={t(maximized ? 'window.restore' : 'window.maximize')}
        >
          <span className={maximized ? 'is-restore' : ''} aria-hidden="true" />
        </button>
      </Tooltip>
      <Tooltip content={t('window.close')} side="bottom">
        <button
          className="seed-window-control seed-window-control--close"
          type="button"
          onClick={() => void window.motusWindow.close()}
          aria-label={t('window.close')}
        >
          <span aria-hidden="true" />
        </button>
      </Tooltip>
    </div>
  );

  if (!shellMenu) {
    return (
      <div className={`seed-window-chrome${maximized ? ' is-maximized' : ''}`} aria-label={t('window.titleBar')}>
        {windowControls}
      </div>
    );
  }

  const menuTriggerClass = (key: MenuKey) =>
    cx(
      'inline-flex h-6 items-center rounded-md px-2 text-[12px] leading-none text-foreground/85 transition-colors hover:bg-[var(--sidebar-item-active)] hover:text-foreground focus-visible:outline-none',
      openMenu === key && 'bg-[var(--sidebar-item-active)] text-foreground',
    );

  const handleOpenChange = (key: MenuKey) => (next: boolean) => {
    setOpenMenu((current) => (next ? key : current === key ? null : current));
  };

  return (
    <>
      <div
        data-slot="windows-titlebar"
        className={`seed-window-chrome seed-window-chrome--shell${maximized ? ' is-maximized' : ''}`}
        aria-label={t('window.titleBar')}
      >
        <div className="flex h-full shrink-0 items-center gap-1 pl-2.5 [-webkit-app-region:no-drag]">
          <SidebarToggleButton
            className="h-7 w-7"
            collapsed={shellMenu.sidebarCollapsed}
            onToggle={shellMenu.onToggleSidebar}
          />
          <span className="mx-1 h-3.5 w-px bg-[var(--seed-canvas-border)]" aria-hidden="true" />
          <div role="menubar" aria-label={t('window.menu.label')} className="flex items-center gap-0.5">
            <DropdownMenuRoot open={openMenu === 'edit'} onOpenChange={handleOpenChange('edit')}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={openMenu === 'edit'}
                  className={menuTriggerClass('edit')}
                  onMouseDown={(event) => event.preventDefault()}
                  onMouseEnter={() => {
                    if (openMenu && openMenu !== 'edit') setOpenMenu('edit');
                  }}
                >
                  {t('window.menu.edit')}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="bottom" sideOffset={4} className="z-[80] min-w-[188px]">
                <DropdownMenuItem
                  shortcut="Ctrl+Z"
                  onMouseDown={(event) => event.preventDefault()}
                  onSelect={() => runEditAction('undo')}
                >
                  {t('window.menu.undo')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  shortcut="Ctrl+Y"
                  onMouseDown={(event) => event.preventDefault()}
                  onSelect={() => runEditAction('redo')}
                >
                  {t('window.menu.redo')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  shortcut="Ctrl+X"
                  onMouseDown={(event) => event.preventDefault()}
                  onSelect={() => runEditAction('cut')}
                >
                  {t('window.menu.cut')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  shortcut="Ctrl+C"
                  onMouseDown={(event) => event.preventDefault()}
                  onSelect={() => runEditAction('copy')}
                >
                  {t('window.menu.copy')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  shortcut="Ctrl+V"
                  onMouseDown={(event) => event.preventDefault()}
                  onSelect={() => runEditAction('paste')}
                >
                  {t('window.menu.paste')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  shortcut="Ctrl+A"
                  onMouseDown={(event) => event.preventDefault()}
                  onSelect={() => runEditAction('selectAll')}
                >
                  {t('window.menu.selectAll')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenuRoot>

            <DropdownMenuRoot open={openMenu === 'window'} onOpenChange={handleOpenChange('window')}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={openMenu === 'window'}
                  className={menuTriggerClass('window')}
                  onMouseEnter={() => {
                    if (openMenu && openMenu !== 'window') setOpenMenu('window');
                  }}
                >
                  {t('window.menu.window')}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="bottom" sideOffset={4} className="z-[80] min-w-[208px]">
                <DropdownMenuItem onSelect={() => void window.motusWindow.minimize()}>
                  {t('window.minimize')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={toggleMaximize}>
                  {t(maximized ? 'window.restore' : 'window.maximize')}
                </DropdownMenuItem>
                <DropdownMenuItem
                  shortcut="F11"
                  onSelect={() => void window.motusWindow.toggleFullScreen?.()}
                >
                  {t('window.menu.toggleFullScreen')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  shortcut="Ctrl+Shift+I"
                  onSelect={() => void window.motusWindow.toggleDevTools?.()}
                >
                  {t('window.menu.toggleDevTools')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  shortcut="Alt+F4"
                  onSelect={() => void window.motusWindow.close()}
                >
                  {t('window.menu.closeWindow')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenuRoot>

            <DropdownMenuRoot open={openMenu === 'help'} onOpenChange={handleOpenChange('help')}>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  role="menuitem"
                  aria-haspopup="menu"
                  aria-expanded={openMenu === 'help'}
                  className={menuTriggerClass('help')}
                  onMouseEnter={() => {
                    if (openMenu && openMenu !== 'help') setOpenMenu('help');
                  }}
                >
                  {t('window.menu.help')}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="bottom" sideOffset={4} className="z-[80] min-w-[196px]">
                <DropdownMenuItem onSelect={() => shellMenu.onNavigate('shortcuts')}>
                  {t('window.menu.keyboardShortcuts')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => shellMenu.onNavigate('activity')}>
                  {t('window.menu.activityLog')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={() => shellMenu.onOpenDiagnostic('upload')}>
                  {t('window.menu.uploadDiagnosticPackage')}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => shellMenu.onOpenDiagnostic('export')}>
                  {t('window.menu.exportDiagnosticPackage')}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenuRoot>

            <button
              type="button"
              role="menuitem"
              className="inline-flex h-6 items-center rounded-md px-2 text-[12px] leading-none text-foreground/85 transition-colors hover:bg-[var(--sidebar-item-active)] hover:text-foreground focus-visible:outline-none"
              onMouseEnter={() => {
                if (openMenu) setOpenMenu(null);
              }}
              onClick={() => {
                setOpenMenu(null);
                setAboutOpen(true);
              }}
            >
              {t('window.menu.about')}
            </button>
          </div>
        </div>
        {windowControls}
      </div>

      <DialogRoot open={aboutOpen} onOpenChange={setAboutOpen}>
        <DialogContent hideClose className="max-w-[360px] gap-0 p-5">
          <div className="flex items-center gap-3.5">
            <AppLogo />
            <div className="min-w-0">
              <DialogTitle className="text-[15px]">
                {t('window.aboutDialog.title', { appName: shellMenu.appName })}
              </DialogTitle>
              <DialogDescription className="mt-1 text-xs leading-5">
                {`${t('window.aboutDialog.version', { version: shellMenu.appVersion })} · ${formatWindowsArchitecture(shellMenu.architecture)}`}
              </DialogDescription>
            </div>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setAboutOpen(false);
                shellMenu.onNavigate('settings');
              }}
            >
              {t('window.aboutDialog.openSettings')}
            </Button>
            <Button type="button" size="sm" onClick={() => setAboutOpen(false)}>
              {t('common.close')}
            </Button>
          </div>
        </DialogContent>
      </DialogRoot>
    </>
  );
}
