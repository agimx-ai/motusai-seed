import type { SeedLocale } from './contracts';

export type QuitConfirmHudPhase = 'hidden' | 'holding' | 'hint' | 'quitting';
export type QuitConfirmHudMode = 'hold' | 'press-again';

export type QuitConfirmHudState = {
  visible: boolean;
  phase: QuitConfirmHudPhase;
  mode: QuitConfirmHudMode;
  holdDurationMs: number;
  elapsedMs: number;
  sequence: number;
  theme: 'light' | 'dark';
  locale: SeedLocale;
  displayName: string;
  recordingActive: boolean;
};
