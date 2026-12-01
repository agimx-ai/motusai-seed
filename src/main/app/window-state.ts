import type { BrowserWindow } from 'electron';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_WIDTH = 960;
export const DEFAULT_HEIGHT = 640;
export const MIN_WIDTH = 960;
export const MIN_HEIGHT = 640;
export const STATE_FILENAME = 'window-state.json';

const DEBOUNCE_MS = 250;
const MIN_OVERLAP_WIDTH = 120;
const MIN_OVERLAP_HEIGHT = 60;

export type WindowBounds = {
  x?: number;
  y?: number;
  width: number;
  height: number;
};

export type MainWindowState = WindowBounds & {
  isMaximized: boolean;
};

export type DisplayWorkArea = {
  x: number;
  y: number;
  width: number;
  height: number;
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function intersectionArea(a: DisplayWorkArea, b: DisplayWorkArea): { width: number; height: number } {
  const left = Math.max(a.x, b.x);
  const top = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return {
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

function clampSizeToWorkArea(width: number, height: number, workArea?: DisplayWorkArea): { width: number; height: number } {
  const minW = MIN_WIDTH;
  const minH = MIN_HEIGHT;
  if (!workArea) {
    return {
      width: Math.max(minW, Math.round(width)),
      height: Math.max(minH, Math.round(height)),
    };
  }
  const maxW = Math.max(minW, Math.floor(workArea.width));
  const maxH = Math.max(minH, Math.floor(workArea.height));
  return {
    width: clamp(Math.round(width), minW, maxW),
    height: clamp(Math.round(height), minH, maxH),
  };
}

/**
 * Validates persisted window geometry and ensures the restored window fits on an active display.
 */
export function resolveRestoredWindowState(
  saved: unknown,
  workAreas: readonly DisplayWorkArea[],
  primaryWorkArea?: DisplayWorkArea,
): MainWindowState {
  const fallback: MainWindowState = {
    width: DEFAULT_WIDTH,
    height: DEFAULT_HEIGHT,
    isMaximized: false,
  };
  if (!saved || typeof saved !== 'object') return fallback;

  const record = saved as Record<string, unknown>;
  if (!isFiniteNumber(record.width) || !isFiniteNumber(record.height)) return fallback;

  const isMaximized = typeof record.isMaximized === 'boolean' ? record.isMaximized : false;
  const hasPosition = isFiniteNumber(record.x) && isFiniteNumber(record.y);

  let matchedWorkArea: DisplayWorkArea | undefined;
  if (hasPosition && workAreas.length > 0) {
    const candidateRect: DisplayWorkArea = {
      x: record.x as number,
      y: record.y as number,
      width: Math.max(MIN_WIDTH, record.width),
      height: Math.max(MIN_HEIGHT, record.height),
    };
    let bestScore = 0;
    for (const area of workAreas) {
      const overlap = intersectionArea(candidateRect, area);
      if (overlap.width >= MIN_OVERLAP_WIDTH && overlap.height >= MIN_OVERLAP_HEIGHT) {
        const score = overlap.width * overlap.height;
        if (score > bestScore) {
          bestScore = score;
          matchedWorkArea = area;
        }
      }
    }
  }

  if (matchedWorkArea) {
    const { width, height } = clampSizeToWorkArea(record.width, record.height, matchedWorkArea);
    const x = clamp(Math.round(record.x as number), matchedWorkArea.x, matchedWorkArea.x + Math.max(0, matchedWorkArea.width - width));
    const y = clamp(Math.round(record.y as number), matchedWorkArea.y, matchedWorkArea.y + Math.max(0, matchedWorkArea.height - height));
    return { x, y, width, height, isMaximized };
  }

  const targetWorkArea = primaryWorkArea ?? workAreas[0];
  const { width, height } = clampSizeToWorkArea(record.width, record.height, targetWorkArea);
  return { width, height, isMaximized };
}

/**
 * Loads saved main window bounds from `userData/window-state.json`, falling back safely on errors.
 */
export function loadMainWindowState(
  userDataDir: string,
  workAreas: readonly DisplayWorkArea[],
  primaryWorkArea?: DisplayWorkArea,
): MainWindowState {
  try {
    const raw = readFileSync(join(userDataDir, STATE_FILENAME), 'utf8');
    const parsed: unknown = JSON.parse(raw);
    return resolveRestoredWindowState(parsed, workAreas, primaryWorkArea);
  } catch {
    return {
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      isMaximized: false,
    };
  }
}

/**
 * Atomically persists main window state into `userData/window-state.json`.
 */
export function saveMainWindowState(userDataDir: string, state: MainWindowState): void {
  const filePath = join(userDataDir, STATE_FILENAME);
  const tempPath = `${filePath}.tmp`;
  try {
    mkdirSync(userDataDir, { recursive: true });
    writeFileSync(tempPath, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    renameSync(tempPath, filePath);
  } catch {
    // Ignore disk write errors so window lifecycle never crashes.
  }
}

/**
 * Subscribes to BrowserWindow geometry/lifecycle events and persists normal bounds + maximized state.
 */
export function attachMainWindowStatePersistence(
  window: BrowserWindow,
  userDataDir: string,
  initialState: MainWindowState,
): { flush: () => void } {
  const currentState: MainWindowState = { ...initialState };
  let timer: ReturnType<typeof setTimeout> | null = null;

  const captureState = () => {
    if (window.isDestroyed() || window.isMinimized() || window.isFullScreen()) return;
    const isMaximized = window.isMaximized();
    if (!isMaximized) {
      const bounds = window.getNormalBounds();
      currentState.x = Math.round(bounds.x);
      currentState.y = Math.round(bounds.y);
      currentState.width = Math.max(MIN_WIDTH, Math.round(bounds.width));
      currentState.height = Math.max(MIN_HEIGHT, Math.round(bounds.height));
    }
    currentState.isMaximized = isMaximized;
  };

  const clearPendingTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const scheduleSave = () => {
    captureState();
    clearPendingTimer();
    timer = setTimeout(() => {
      timer = null;
      saveMainWindowState(userDataDir, currentState);
    }, DEBOUNCE_MS);
  };

  const flush = () => {
    clearPendingTimer();
    captureState();
    saveMainWindowState(userDataDir, currentState);
  };

  window.on('resize', scheduleSave);
  window.on('move', scheduleSave);
  window.on('maximize', flush);
  window.on('unmaximize', flush);
  window.on('close', flush);
  window.once('closed', clearPendingTimer);

  return { flush };
}
