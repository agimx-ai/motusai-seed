import { describe, expect, it } from 'vitest';
import { computeStageViewportMetrics } from './WorkbenchPreviewStage';

describe('WorkbenchPreviewStage viewport scaling', () => {
  it('scales desktop viewports proportionally when stage is narrower than 1120px instead of reflowing', () => {
    const metrics = computeStageViewportMetrics('desktop', 800, 650);
    expect(metrics.logicalWidth).toBe(1120);
    expect(metrics.scale).toBeCloseTo(800 / 1120, 4);
    expect(metrics.visualWidth).toBe(800);
    expect(metrics.visualHeight).toBe(Math.floor(metrics.logicalHeight * metrics.scale));
    expect(metrics.logicalHeight).toBe(Math.round(650 / (800 / 1120)));
  });

  it('uses native 1:1 resolution for desktop when stage is at least 1120px wide', () => {
    const metrics = computeStageViewportMetrics('desktop', 1600, 900);
    expect(metrics).toEqual({
      logicalWidth: 1600,
      logicalHeight: 900,
      scale: 1,
      visualWidth: 1600,
      visualHeight: 900,
      bezelInset: 0,
      outerLogicalWidth: 1600,
      outerLogicalHeight: 900,
      outerVisualWidth: 1600,
      outerVisualHeight: 900,
    });
  });

  it('fits tablet 768x1024 plus Space Black bezel in portrait and supports landscape orientation', () => {
    const portrait = computeStageViewportMetrics('tablet', 1000, 1200);
    expect(portrait.logicalWidth).toBe(768);
    expect(portrait.logicalHeight).toBe(1024);
    expect(portrait.bezelInset).toBe(28);
    expect(portrait.outerLogicalWidth).toBe(824);
    expect(portrait.outerLogicalHeight).toBe(1080);
    expect(portrait.scale).toBe(1);
    expect(portrait.outerVisualWidth).toBe(824);

    const landscape = computeStageViewportMetrics('tablet', 900, 900, 'auto', 'landscape');
    expect(landscape.logicalWidth).toBe(1024);
    expect(landscape.logicalHeight).toBe(768);
    expect(landscape.outerLogicalWidth).toBe(1080);
    expect(landscape.outerLogicalHeight).toBe(824);
    expect(landscape.scale).toBeCloseTo((900 - 6) / 1080, 4);
    expect(landscape.outerVisualWidth).toBe(Math.floor(1080 * landscape.scale));
  });

  it('fits mobile 390x844 plus Space Black bezel in portrait and landscape', () => {
    const portrait = computeStageViewportMetrics('mobile', 900, 700);
    expect(portrait.logicalWidth).toBe(390);
    expect(portrait.logicalHeight).toBe(844);
    expect(portrait.bezelInset).toBe(15);
    expect(portrait.outerLogicalWidth).toBe(420);
    expect(portrait.outerLogicalHeight).toBe(874);
    expect(portrait.scale).toBeCloseTo((700 - 6) / 874, 4);
    expect(portrait.outerVisualHeight).toBe(694);

    const landscape = computeStageViewportMetrics('mobile', 720, 600, 'auto', 'landscape');
    expect(landscape.logicalWidth).toBe(844);
    expect(landscape.logicalHeight).toBe(390);
    expect(landscape.outerLogicalWidth).toBe(874);
    expect(landscape.outerLogicalHeight).toBe(420);
    expect(landscape.scale).toBeCloseTo((720 - 6) / 874, 4);
    expect(landscape.outerVisualWidth).toBe(714);
  });

  it('supports manual zoom presets as well as auto scaling', () => {
    const halfDesktop = computeStageViewportMetrics('desktop', 900, 700, 0.5);
    expect(halfDesktop.logicalWidth).toBe(1120);
    expect(halfDesktop.scale).toBe(0.5);
    expect(halfDesktop.visualWidth).toBe(560);
    expect(halfDesktop.logicalHeight).toBe(1400);
    expect(halfDesktop.visualHeight).toBe(700);

    const zoomedMobile = computeStageViewportMetrics('mobile', 900, 700, 1.25);
    expect(zoomedMobile.logicalWidth).toBe(390);
    expect(zoomedMobile.logicalHeight).toBe(844);
    expect(zoomedMobile.scale).toBe(1.25);
    expect(zoomedMobile.visualWidth).toBe(487);
    expect(zoomedMobile.visualHeight).toBe(1055);
    expect(zoomedMobile.outerVisualWidth).toBe(525);
    expect(zoomedMobile.outerVisualHeight).toBe(1092);
  });
});
