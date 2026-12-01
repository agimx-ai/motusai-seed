import { describe, expect, it } from 'vitest';
import {
  WORKBENCH_DRAW_ENGINE_CSS,
  WORKBENCH_DRAW_ENGINE_SCRIPT,
  buildRoundedRectSvgPath,
  computeStepDurations,
  parseCornerRadius,
  partitionUnitsForPens,
} from './workbench-draw-engine.js';

describe('workbench-draw-engine', () => {
  it('parses pixel and percentage CSS corner radii clamped cleanly to half-axis', () => {
    expect(parseCornerRadius('12px', 50)).toBe(12);
    expect(parseCornerRadius('9999px', 18)).toBe(18);
    expect(parseCornerRadius('50%', 24)).toBe(24);
    expect(parseCornerRadius('16px 8px', 40)).toBe(16);
    expect(parseCornerRadius('0px', 40)).toBe(0);
    expect(parseCornerRadius('', 40)).toBe(0);
  });

  it('builds clockwise SVG paths for rounded cards, pills, and circles', () => {
    const cardPath = buildRoundedRectSvgPath(
      { x: 100, y: 200, width: 240, height: 110 },
      { tl: 12, tr: 12, br: 12, bl: 12 },
    );
    expect(cardPath.startsWith('M 112 200 L 328 200')).toBe(true);
    expect(cardPath).toContain('A 12 12 0 0 1 340 212');
    expect(cardPath.endsWith('Z')).toBe(true);

    const sharpRect = buildRoundedRectSvgPath(
      { x: 0, y: 0, width: 100, height: 40 },
      { tl: 0, tr: 0, br: 0, bl: 0 },
    );
    expect(sharpRect).toBe('M 0 0 L 100 0 L 100 40 L 0 40 L 0 0 Z');
  });

  it('partitions single and multi-card waves across 1 or 2 collaborative pens', () => {
    expect(partitionUnitsForPens(['hero'])).toEqual([['hero']]);
    expect(partitionUnitsForPens(['kpi1', 'kpi2', 'kpi3', 'kpi4'])).toEqual([
      ['kpi1', 'kpi3'],
      ['kpi2', 'kpi4'],
    ]);
  });

  it('keeps total step budgets bounded even for dense grids and tables', () => {
    const light = computeStepDurations(1, 3);
    expect(light.outerMs).toBeGreaterThanOrEqual(200);
    expect(light.outerMs).toBeLessThanOrEqual(290);

    const dense = computeStepDurations(6, 42, 1750);
    expect(dense.outerMs).toBeGreaterThanOrEqual(145);
    expect(dense.innerTextMs).toBeGreaterThanOrEqual(42);
  });

  it('compiles injected browser drawing script cleanly with zero script-closing tags', () => {
    expect(WORKBENCH_DRAW_ENGINE_CSS).toContain('#wb-draw-stage');
    expect(WORKBENCH_DRAW_ENGINE_CSS).toContain("data-wb-draw-shell='pending'");
    expect(WORKBENCH_DRAW_ENGINE_SCRIPT).not.toContain('</script>');
    expect(() => new Function(`${WORKBENCH_DRAW_ENGINE_SCRIPT}\nreturn createWorkbenchDrawEngine;`)).not.toThrow();
  });
});
