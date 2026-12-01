import { describe, expect, it } from 'vitest';
import { DEVICE_BEZEL_METRICS, buildContinuousRectPath } from './WorkbenchDeviceBezel';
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

  it('keeps native 1:1 desktop resolution when auto-scaling is disabled outside edit mode', () => {
    const metrics = computeStageViewportMetrics('desktop', 800, 650, 'auto', 'portrait', {
      allowDesktopAutoScale: false,
    });
    expect(metrics).toEqual({
      logicalWidth: 800,
      logicalHeight: 650,
      scale: 1,
      visualWidth: 800,
      visualHeight: 650,
      bezelInset: 0,
      outerLogicalWidth: 800,
      outerLogicalHeight: 650,
      outerVisualWidth: 800,
      outerVisualHeight: 650,
    });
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
    expect(portrait.bezelInset).toBe(33);
    expect(portrait.outerLogicalWidth).toBe(834);
    expect(portrait.outerLogicalHeight).toBe(1090);
    expect(portrait.scale).toBe(1);
    expect(portrait.outerVisualWidth).toBe(834);

    const landscape = computeStageViewportMetrics('tablet', 900, 900, 'auto', 'landscape');
    expect(landscape.logicalWidth).toBe(1024);
    expect(landscape.logicalHeight).toBe(768);
    expect(landscape.outerLogicalWidth).toBe(1090);
    expect(landscape.outerLogicalHeight).toBe(834);
    expect(landscape.scale).toBeCloseTo((900 - 6) / 1090, 4);
    expect(landscape.outerVisualWidth).toBe(Math.floor(1090 * landscape.scale));
  });

  it('fits mobile 390x844 plus Space Black bezel in portrait and landscape', () => {
    const portrait = computeStageViewportMetrics('mobile', 900, 700);
    expect(portrait.logicalWidth).toBe(390);
    expect(portrait.logicalHeight).toBe(844);
    expect(portrait.bezelInset).toBe(14);
    expect(portrait.outerLogicalWidth).toBe(418);
    expect(portrait.outerLogicalHeight).toBe(872);
    expect(portrait.scale).toBeCloseTo((700 - 6) / 872, 4);
    expect(portrait.outerVisualHeight).toBe(Math.floor(872 * portrait.scale));

    const landscape = computeStageViewportMetrics('mobile', 720, 600, 'auto', 'landscape');
    expect(landscape.logicalWidth).toBe(844);
    expect(landscape.logicalHeight).toBe(390);
    expect(landscape.outerLogicalWidth).toBe(872);
    expect(landscape.outerLogicalHeight).toBe(418);
    expect(landscape.scale).toBeCloseTo((720 - 6) / 872, 4);
    expect(landscape.outerVisualWidth).toBe(Math.floor(872 * landscape.scale));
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
    expect(zoomedMobile.outerVisualWidth).toBe(Math.floor(418 * 1.25));
    expect(zoomedMobile.outerVisualHeight).toBe(Math.floor(872 * 1.25));
  });

  it('uses concentric continuous squircle bezel geometry matching official ratios', () => {
    expect(DEVICE_BEZEL_METRICS.tablet.outerRadius - DEVICE_BEZEL_METRICS.tablet.bezelInset).toBe(
      DEVICE_BEZEL_METRICS.tablet.screenRadius,
    );
    expect(DEVICE_BEZEL_METRICS.mobile.outerRadius - DEVICE_BEZEL_METRICS.mobile.bezelInset).toBe(
      DEVICE_BEZEL_METRICS.mobile.screenRadius,
    );

    const squircle = buildContinuousRectPath(0, 0, 418, 872, DEVICE_BEZEL_METRICS.mobile.outerRadius);
    expect(squircle).toMatch(/^M [\d.]+ [\d.]+ .* C .* Z$/);
  });
});
