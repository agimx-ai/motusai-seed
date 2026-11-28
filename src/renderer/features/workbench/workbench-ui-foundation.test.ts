import { describe, expect, it } from 'vitest';
import {
  computeNiceScale,
  computePieSlices,
  formatCompactChartValue,
} from '../../../../packages/seed-sdk/src/react/patterns/Chart.js';
import {
  buildCalendarDays,
  formatDateValue,
  formatMonthValue,
  parseDateValue,
  parseMonthValue,
} from '../../../../packages/seed-sdk/src/react/primitives/date-picker.js';
import { WORKBENCH_UI_CATALOG_MD, WORKBENCH_UI_DTS } from '../../../../packages/workbench-sdk/src/runtime-docs.js';
import {
  AlertDialog,
  BarChart,
  Checkbox,
  Combobox,
  DatePicker,
  DropdownMenu,
  LineChart,
  MonthPicker,
  PieChart,
} from '../../../../packages/workbench-sdk/src/ui.js';

describe('workbench L1 primitives & L2 charting foundation', () => {
  it('formats and parses dates and calendar grids accurately', () => {
    expect(formatDateValue(2026, 11, 5)).toBe('2026-11-05');
    expect(parseDateValue('2026-11-05')).toEqual({ year: 2026, month: 11, day: 5 });
    expect(parseDateValue('2026-02-30')).toBeNull();
    expect(parseDateValue('invalid')).toBeNull();

    expect(formatMonthValue(2026, 11, 'YYYY-MM')).toBe('2026-11');
    expect(formatMonthValue(2026, 11, 'YYYYMM')).toBe('202611');
    expect(parseMonthValue('2026-11')).toEqual({ year: 2026, month: 11 });
    expect(parseMonthValue('202611')).toEqual({ year: 2026, month: 11 });
    expect(parseMonthValue('202613')).toBeNull();

    const grid = buildCalendarDays(2026, 11);
    expect(grid).toHaveLength(42);
    expect(grid.filter((cell) => cell.inMonth)).toHaveLength(30);
    expect(grid.find((cell) => cell.inMonth && cell.day === 1)?.value).toBe('2026-11-01');
  });

  it('computes chart scales, compact formatting, and pie slices cleanly', () => {
    expect(formatCompactChartValue(0)).toBe('0');
    expect(formatCompactChartValue(850, '件')).toBe('850件');
    expect(formatCompactChartValue(12500, '元')).toBe('1.3万元');
    expect(formatCompactChartValue(250000000)).toBe('2.5亿');
    expect(formatCompactChartValue(Number.NaN)).toBe('—');

    expect(computeNiceScale(0, 5)).toEqual({ max: 4, ticks: [0, 1, 2, 3, 4] });
    const scale = computeNiceScale(340, 5);
    expect(scale.max).toBeGreaterThanOrEqual(340);
    expect(scale.ticks[0]).toBe(0);
    expect(scale.ticks[scale.ticks.length - 1]).toBe(scale.max);

    expect(computePieSlices([{ label: '空', value: 0 }])).toEqual([]);
    const singleSlice = computePieSlices([{ label: '唯一渠道', value: 120 }]);
    expect(singleSlice).toHaveLength(1);
    expect(singleSlice[0]?.ratio).toBe(1);

    const multiSlices = computePieSlices([
      { label: '天猫', value: 60 },
      { label: '抖音', value: 40 },
      { label: '忽略零值', value: 0 },
    ]);
    expect(multiSlices).toHaveLength(2);
    expect(multiSlices[0]?.ratio).toBeCloseTo(0.6);
    expect(multiSlices[1]?.ratio).toBeCloseTo(0.4);
  });

  it('exposes all L1 primitives and L2 charts from @workbench/ui and runtime docs', () => {
    const components = [
      Checkbox,
      Combobox,
      DropdownMenu,
      DatePicker,
      MonthPicker,
      AlertDialog,
      BarChart,
      LineChart,
      PieChart,
    ];
    for (const component of components) {
      expect(typeof component).toBe('function');
    }

    const expectedNames = [
      'Checkbox',
      'Combobox',
      'DropdownMenu',
      'DatePicker',
      'MonthPicker',
      'AlertDialog',
      'BarChart',
      'LineChart',
      'PieChart',
    ];
    for (const name of expectedNames) {
      expect(WORKBENCH_UI_DTS).toContain(`function ${name}`);
      expect(WORKBENCH_UI_CATALOG_MD).toContain(name);
    }
  });
});
