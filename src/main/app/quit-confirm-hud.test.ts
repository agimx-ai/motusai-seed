import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  BrowserWindow: class {},
  screen: {
    getPrimaryDisplay: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
    getDisplayMatching: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
    getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1440, height: 900 } }),
    getCursorScreenPoint: () => ({ x: 720, y: 450 }),
  },
}));

import { computeQuitConfirmHudBounds } from './quit-confirm-hud';

describe('computeQuitConfirmHudBounds', () => {
  const workArea = { x: 0, y: 25, width: 1728, height: 1080 };

  it('centers directly over the visible client window', () => {
    const windowBounds = { x: 80, y: 120, width: 960, height: 700 };
    const result = computeQuitConfirmHudBounds(windowBounds, workArea, { width: 480, height: 136 });
    expect(result).toEqual({
      x: 80 + (960 - 480) / 2,
      y: 120 + (700 - 136) / 2,
      width: 480,
      height: 136,
    });
  });

  it('clamps cleanly inside the display workArea when the client window is partially off-screen', () => {
    const offscreenLeft = { x: -400, y: 120, width: 600, height: 700 };
    const result = computeQuitConfirmHudBounds(offscreenLeft, workArea, { width: 480, height: 136 });
    expect(result.x).toBe(0);
    expect(result.y).toBe(120 + (700 - 136) / 2);
  });

  it('falls back to optical screen center when no client window is visible', () => {
    const result = computeQuitConfirmHudBounds(null, workArea, { width: 480, height: 136 });
    expect(result).toEqual({
      x: Math.round((1728 - 480) / 2),
      y: Math.round(25 + (1080 - 136) * 0.42),
      width: 480,
      height: 136,
    });
  });
});
