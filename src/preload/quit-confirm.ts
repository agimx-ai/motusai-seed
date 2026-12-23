import { contextBridge, ipcRenderer } from 'electron';
import type { QuitConfirmHudState } from '../shared/quit-confirm';

export type QuitConfirmHudApi = {
  subscribe(listener: (state: QuitConfirmHudState) => void): () => void;
};

const api: QuitConfirmHudApi = {
  subscribe(listener) {
    const handler = (_event: Electron.IpcRendererEvent, state: QuitConfirmHudState) => listener(state);
    ipcRenderer.on('seed:quit-confirm:state', handler);
    return () => ipcRenderer.removeListener('seed:quit-confirm:state', handler);
  },
};

contextBridge.exposeInMainWorld('quitConfirmHud', api);
