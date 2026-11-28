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
    });
  });

  it('keeps tablet at 768px and scales down cleanly if the stage narrows further', () => {
    const unscaled = computeStageViewportMetrics('tablet', 1000, 700);
    expect(unscaled.logicalWidth).toBe(768);
    expect(unscaled.scale).toBe(1);
    expect(unscaled.visualWidth).toBe(768);

    const scaled = computeStageViewportMetrics('tablet', 576, 600);
    expect(scaled.logicalWidth).toBe(768);
    expect(scaled.scale).toBeCloseTo(0.75, 4);
    expect(scaled.visualWidth).toBe(576);
  });

  it('locks mobile to 390x844 phone proportions and scales to fit width or height', () => {
    const fitByHeight = computeStageViewportMetrics('mobile', 900, 633);
    expect(fitByHeight.logicalWidth).toBe(390);
    expect(fitByHeight.logicalHeight).toBe(844);
    expect(fitByHeight.scale).toBeCloseTo(633 / 844, 4);
    expect(fitByHeight.visualHeight).toBe(633);

    const fitByWidth = computeStageViewportMetrics('mobile', 312, 900);
    expect(fitByWidth.scale).toBeCloseTo(312 / 390, 4);
    expect(fitByWidth.visualWidth).toBe(312);
  });
});
