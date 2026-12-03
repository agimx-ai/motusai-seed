// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DynamicToolUIPart } from 'ai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SeedI18nProvider } from '../../../i18n';
import { ChainOfThought, extractLatestPlanSteps, type ChainOfThoughtStep } from './ChainOfThought';

beforeEach(() => {
  vi.stubGlobal('motusSeed', {
    snapshot: async () => ({ locale: 'zh-CN', languagePreference: 'zh-CN' }),
    subscribe: () => () => {},
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function makeStepsToolPart(
  id: string,
  steps: Array<{ title: string; status: 'pending' | 'in_progress' | 'done' | 'skipped' | 'failed' }>,
): DynamicToolUIPart {
  const completed = steps.filter((s) => s.status === 'done' || s.status === 'skipped').length;
  return {
    type: 'dynamic-tool',
    toolName: 'workbench_update_steps',
    toolCallId: id,
    state: 'output-available',
    input: { steps },
    output: { steps, completed, total: steps.length },
  };
}

function makeWriteToolPart(id: string): DynamicToolUIPart {
  return {
    type: 'dynamic-tool',
    toolName: 'workbench_write_staging',
    toolCallId: id,
    state: 'output-available',
    input: { files: { 'App.tsx': 'x' } },
    output: { written: ['App.tsx'] },
  };
}

describe('ChainOfThought live step checklist', () => {
  it('extracts latest step list and hides internal workbench_update_steps rows by default', () => {
    const steps: ChainOfThoughtStep[] = [
      {
        kind: 'tool',
        id: 't1',
        part: makeStepsToolPart('c1', [
          { title: '搭建页面框架', status: 'in_progress' },
          { title: '验证并发布', status: 'pending' },
        ]),
      },
      { kind: 'tool', id: 't2', part: makeWriteToolPart('c2') },
      {
        kind: 'tool',
        id: 't3',
        part: makeStepsToolPart('c3', [
          { title: '搭建页面框架', status: 'done' },
          { title: '验证并发布', status: 'done' },
        ]),
      },
    ];

    expect(extractLatestPlanSteps(steps)).toEqual([
      { title: '搭建页面框架', status: 'done' },
      { title: '验证并发布', status: 'done' },
    ]);

    render(
      <SeedI18nProvider>
        <ChainOfThought steps={steps} durationMs={18_000} />
      </SeedI18nProvider>,
    );

    const toggle = screen.getByTestId('workbench-steps-toggle');
    expect(toggle.textContent).toContain('2/2 步');
    expect(screen.getByTestId('workbench-steps-card').textContent).toContain('搭建页面框架');
    expect(screen.getByTestId('workbench-steps-card').textContent).toContain('验证并发布');

    // Toggle collapses and expands cleanly
    fireEvent.click(toggle);
    expect(screen.queryByTestId('workbench-steps-card')).toBeNull();
    fireEvent.click(toggle);
    expect(screen.getByTestId('workbench-steps-card')).toBeTruthy();

    // Expanding chain tool log does not spam workbench_update_steps rows in business mode
    fireEvent.click(screen.getByText('用时 18s'));
    expect(screen.queryByText('更新执行步骤')).toBeNull();
    expect(screen.getByText('调整页面内容')).toBeTruthy();
  });

  it('falls back to approved initialPlanSteps before the first workbench_update_steps call', () => {
    const steps: ChainOfThoughtStep[] = [{ kind: 'tool', id: 't1', part: makeWriteToolPart('c1') }];

    render(
      <SeedI18nProvider>
        <ChainOfThought
          steps={steps}
          isStreaming={true}
          initialPlanSteps={['构建指标概览', '添加筛选交互']}
        />
      </SeedI18nProvider>,
    );

    expect(screen.getByTestId('workbench-steps-toggle').textContent).toContain('0/2 步');
    const items = screen.getByTestId('workbench-steps-card').querySelectorAll('li');
    expect(items).toHaveLength(2);
    expect(items[0]?.getAttribute('data-step-status')).toBe('in_progress');
    expect(items[1]?.getAttribute('data-step-status')).toBe('pending');
  });

  it('hides workbench_update_steps streaming label from non-developer header', () => {
    const steps: ChainOfThoughtStep[] = [
      {
        kind: 'tool',
        id: 't1',
        part: makeStepsToolPart('c1', [
          { title: '搭建页面', status: 'in_progress' },
          { title: '验收发布', status: 'pending' },
        ]),
      },
    ];

    render(
      <SeedI18nProvider>
        <ChainOfThought steps={steps} isStreaming={true} />
      </SeedI18nProvider>,
    );

    expect(screen.getByTestId('workbench-steps-toggle').textContent).toContain('0/2 步');
    expect(screen.getByTestId('workbench-steps-card').textContent).toContain('搭建页面');
    expect(screen.queryByText(/更新执行步骤/)).toBeNull();
  });
});
