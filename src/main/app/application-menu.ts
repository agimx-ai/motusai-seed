import type { MenuItemConstructorOptions, NativeImage } from 'electron';
import { nativeMenuLabel, type NativeMenuMessages } from '../i18n/native-menu';

export type BuildMacApplicationMenuInput = {
  messages: NativeMenuMessages;
  displayName: string;
  menuSymbol?: (name: string) => NativeImage | undefined;
  warnBeforeQuitting?: boolean;
  onToggleWarnBeforeQuitting?: (enabled: boolean) => void;
  onQuit?: (context: { triggeredByAccelerator: boolean }) => void;
  onOpenShortcuts: () => void;
  onOpenActivity: () => void;
  onUploadDiagnosticPackage: () => void;
  onExportDiagnosticPackage: () => void;
};

/**
 * Builds the macOS application menu template including the native Help menu.
 */
export function buildMacApplicationMenuTemplate(
  input: BuildMacApplicationMenuInput,
): MenuItemConstructorOptions[] {
  const { messages, displayName, menuSymbol } = input;
  const symbolIcon = (name: string): Pick<MenuItemConstructorOptions, 'icon'> => {
    const icon = menuSymbol?.(name);
    return icon ? { icon } : {};
  };

  const quitMenuItem: MenuItemConstructorOptions = input.onQuit
    ? {
        label: nativeMenuLabel(messages.quitApp, displayName),
        accelerator: 'Command+Q',
        click: (_menuItem, _browserWindow, event) => {
          input.onQuit?.({ triggeredByAccelerator: Boolean(event?.triggeredByAccelerator) });
        },
      }
    : { role: 'quit', label: nativeMenuLabel(messages.quitApp, displayName) };

  const warnBeforeQuittingItems: MenuItemConstructorOptions[] = input.onToggleWarnBeforeQuitting
    ? [
        {
          type: 'checkbox',
          label: messages.warnBeforeQuitting,
          checked: input.warnBeforeQuitting ?? true,
          click: (menuItem) => {
            input.onToggleWarnBeforeQuitting?.(Boolean(menuItem.checked));
          },
        },
        { type: 'separator' },
      ]
    : [];

  return [
    {
      label: displayName,
      submenu: [
        { role: 'about', label: nativeMenuLabel(messages.about, displayName) },
        { type: 'separator' },
        { role: 'hide', label: nativeMenuLabel(messages.hide, displayName) },
        { role: 'hideOthers', label: messages.hideOthers },
        { role: 'unhide', label: messages.showAll },
        { type: 'separator' },
        ...warnBeforeQuittingItems,
        quitMenuItem,
      ],
    },
    {
      label: messages.edit,
      submenu: [
        { role: 'undo', label: messages.undo },
        { role: 'redo', label: messages.redo },
        { type: 'separator' },
        { role: 'cut', label: messages.cut },
        { role: 'copy', label: messages.copy },
        { role: 'paste', label: messages.paste },
        { role: 'selectAll', label: messages.selectAll },
      ],
    },
    {
      label: messages.view,
      submenu: [
        {
          role: 'toggleDevTools',
          label: messages.toggleDevTools,
          accelerator: 'Command+Alt+I',
          ...symbolIcon('chevron.left.forwardslash.chevron.right'),
        },
        { type: 'separator' },
        {
          role: 'togglefullscreen',
          label: messages.toggleFullScreen,
          ...symbolIcon('arrow.up.left.and.arrow.down.right'),
        },
      ],
    },
    {
      label: messages.window,
      submenu: [
        { role: 'minimize', label: messages.minimize },
        { role: 'zoom', label: messages.zoom },
        { type: 'separator' },
        { role: 'close', label: messages.closeWindow },
      ],
    },
    {
      role: 'help',
      label: messages.help,
      submenu: [
        {
          label: messages.keyboardShortcuts,
          ...symbolIcon('keyboard'),
          click: input.onOpenShortcuts,
        },
        {
          label: messages.activityLog,
          ...symbolIcon('clock.arrow.circlepath'),
          click: input.onOpenActivity,
        },
        { type: 'separator' },
        {
          label: messages.uploadDiagnosticPackage,
          ...symbolIcon('icloud.and.arrow.up'),
          click: input.onUploadDiagnosticPackage,
        },
        {
          label: messages.exportDiagnosticPackage,
          ...symbolIcon('doc.zipper'),
          click: input.onExportDiagnosticPackage,
        },
      ],
    },
  ];
}
