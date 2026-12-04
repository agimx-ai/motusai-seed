import type { MenuItemConstructorOptions } from 'electron';
import type { AudioState } from '../audio/audio-service';
import { nativeMenuLabel, type NativeMenuMessages } from '../i18n/native-menu';

export type TrayIconAssetFileName =
  | 'tray-iconTemplate.png'
  | 'tray-icon-light.png'
  | 'tray-icon-dark.png';

export type TrayWorkbenchAppItem = {
  id: string;
  name: string;
};

export type BuildTrayMenuInput = {
  platform: NodeJS.Platform;
  messages: NativeMenuMessages;
  displayName: string;
  pinned: readonly TrayWorkbenchAppItem[];
  recent: readonly TrayWorkbenchAppItem[];
  audioState?: AudioState;
  onNewWorkbench: () => void;
  onSelectApp: (appId: string) => void;
  onStopRecording: () => void;
  onUploadDiagnosticPackage: () => void;
  onExportDiagnosticPackage: () => void;
  onQuit: () => void;
};

const MAX_PINNED_TRAY_ITEMS = 12;
const MAX_RECENT_TRAY_ITEMS = 8;

export function resolveTrayIconAsset(
  platform: NodeJS.Platform,
  shouldUseDarkColors: boolean,
): { fileName: TrayIconAssetFileName; isTemplate: boolean } {
  if (platform === 'darwin') {
    return { fileName: 'tray-iconTemplate.png', isTemplate: true };
  }
  return {
    fileName: shouldUseDarkColors ? 'tray-icon-dark.png' : 'tray-icon-light.png',
    isTemplate: false,
  };
}

export function buildTrayMenuTemplate(input: BuildTrayMenuInput): MenuItemConstructorOptions[] {
  const pinnedItems = input.pinned.slice(0, MAX_PINNED_TRAY_ITEMS);
  const recentItems = input.recent.slice(0, MAX_RECENT_TRAY_ITEMS);
  const usePinned = pinnedItems.length > 0;
  const visibleApps = usePinned ? pinnedItems : recentItems;
  const sectionLabel = usePinned ? input.messages.pinnedWorkbenches : input.messages.recentWorkbenches;
  const audioActive = input.audioState === 'recording' || input.audioState === 'paused';

  return [
    { label: input.messages.newWorkbench, click: input.onNewWorkbench },
    ...(visibleApps.length > 0
      ? [
          { type: 'separator' as const },
          { label: sectionLabel, enabled: false },
          ...visibleApps.map((app) => ({
            label: app.name,
            click: () => input.onSelectApp(app.id),
          })),
        ]
      : []),
    ...(audioActive
      ? [
          { type: 'separator' as const },
          {
            label:
              input.audioState === 'paused' ? input.messages.recordingPaused : input.messages.recordingActive,
            enabled: false,
          },
          { label: input.messages.stopRecording, click: input.onStopRecording },
        ]
      : []),
    ...(input.platform === 'win32'
      ? [
          { type: 'separator' as const },
          { label: input.messages.uploadDiagnosticPackage, click: input.onUploadDiagnosticPackage },
          { label: input.messages.exportDiagnosticPackage, click: input.onExportDiagnosticPackage },
        ]
      : []),
    { type: 'separator' },
    { label: nativeMenuLabel(input.messages.quitApp, input.displayName), click: input.onQuit },
  ];
}
