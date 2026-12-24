import { contextBridge, ipcRenderer } from 'electron';
import type { MeetingOverlayMode, MeetingOverlayState, MeetingSource } from '../shared/meeting';

export type MeetingOverlayApi = {
  getState(): Promise<MeetingOverlayState>;
  subscribe(listener: (state: MeetingOverlayState) => void): () => void;
  subscribeAudioLevel(listener: (level: number) => void): () => void;
  startReady(source?: MeetingSource): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  setMode(mode: MeetingOverlayMode): Promise<void>;
  openMain(): Promise<void>;
  dismissReady(): Promise<void>;
  startDrag(deltaX: number, deltaY: number): void;
  moveDrag(): void;
  endDrag(): void;
};

const api: MeetingOverlayApi = {
  getState: () => ipcRenderer.invoke('seed:meeting-overlay:get-state'),
  subscribe(listener) {
    const handler = (_event: Electron.IpcRendererEvent, state: MeetingOverlayState) => listener(state);
    ipcRenderer.on('seed:meeting-overlay:state', handler);
    return () => ipcRenderer.removeListener('seed:meeting-overlay:state', handler);
  },
  subscribeAudioLevel(listener) {
    const handler = (_event: Electron.IpcRendererEvent, level: number) => listener(level);
    ipcRenderer.on('seed:meeting-overlay:audio-level', handler);
    return () => ipcRenderer.removeListener('seed:meeting-overlay:audio-level', handler);
  },
  startReady: (source) => ipcRenderer.invoke('seed:meeting-overlay:start-ready', source),
  pause: () => ipcRenderer.invoke('seed:meeting-overlay:pause'),
  resume: () => ipcRenderer.invoke('seed:meeting-overlay:resume'),
  stop: () => ipcRenderer.invoke('seed:meeting-overlay:stop'),
  setMode: (mode) => ipcRenderer.invoke('seed:meeting-overlay:set-mode', mode),
  openMain: () => ipcRenderer.invoke('seed:meeting-overlay:open-main'),
  dismissReady: () => ipcRenderer.invoke('seed:meeting-overlay:dismiss-ready'),
  startDrag: (deltaX, deltaY) => ipcRenderer.send('seed:meeting-overlay:drag-start', { deltaX, deltaY }),
  moveDrag: () => ipcRenderer.send('seed:meeting-overlay:drag-move'),
  endDrag: () => ipcRenderer.send('seed:meeting-overlay:drag-end'),
};

contextBridge.exposeInMainWorld('meetingOverlay', api);
