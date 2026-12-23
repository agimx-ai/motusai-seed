import type { SeedLocale } from './contracts';

export type QuitConfirmHudState = {
  visible: boolean;
  confirmWindowMs: number;
  elapsedMs: number;
  sequence: number;
  theme: 'light' | 'dark';
  locale: SeedLocale;
  displayName: string;
  recordingActive: boolean;
};
