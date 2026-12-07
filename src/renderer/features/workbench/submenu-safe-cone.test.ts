import { describe, expect, it } from 'vitest';
import { isPointInSubmenuCone } from './submenu-safe-cone';

describe('isPointInSubmenuCone', () => {
  const rightMenu = { left: 160, right: 280, top: 100, bottom: 260 };
  const leftMenu = { left: 20, right: 140, top: 100, bottom: 260 };

  it('keeps submenu open while pointer moves diagonally inside the right aiming cone', () => {
    const origin = { x: 120, y: 140 };
    expect(isPointInSubmenuCone({ x: 140, y: 125 }, origin, rightMenu, 'right')).toBe(true);
    expect(isPointInSubmenuCone({ x: 150, y: 220 }, origin, rightMenu, 'right')).toBe(true);
    expect(isPointInSubmenuCone({ x: 200, y: 180 }, origin, rightMenu, 'right')).toBe(true);
  });

  it('closes submenu when pointer moves outside the right cone vertically or backwards', () => {
    const origin = { x: 120, y: 140 };
    expect(isPointInSubmenuCone({ x: 120, y: 110 }, origin, rightMenu, 'right')).toBe(false);
    expect(isPointInSubmenuCone({ x: 122, y: 175 }, origin, rightMenu, 'right')).toBe(false);
    expect(isPointInSubmenuCone({ x: 105, y: 140 }, origin, rightMenu, 'right')).toBe(false);
  });

  it('supports flipped left-side submenu geometry symmetrically', () => {
    const origin = { x: 160, y: 140 };
    expect(isPointInSubmenuCone({ x: 148, y: 125 }, origin, leftMenu, 'left')).toBe(true);
    expect(isPointInSubmenuCone({ x: 145, y: 220 }, origin, leftMenu, 'left')).toBe(true);
    expect(isPointInSubmenuCone({ x: 158, y: 180 }, origin, leftMenu, 'left')).toBe(false);
    expect(isPointInSubmenuCone({ x: 175, y: 140 }, origin, leftMenu, 'left')).toBe(false);
  });
});
