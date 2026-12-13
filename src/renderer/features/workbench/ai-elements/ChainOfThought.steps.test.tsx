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

  it('stops spinning in_progress steps once streaming has ended and renders mid-turn note steps in timeline', () => {
    const steps: ChainOfThoughtStep[] = [
      {
        kind: 'tool',
        id: 't1',
        part: makeStepsToolPart('c1', [
          { title: '确认口径', status: 'done' },
          { title: '部署云函数', status: 'in_progress' },
        ]),
      },
      { kind: 'tool', id: 't2', part: makeWriteToolPart('c2') },
      { kind: 'note', id: 'n1', text: '云函数已同步完成，继续更新界面。' },
      { kind: 'tool', id: 't3', part: makeWriteToolPart('c3') },
    ];

    const { container } = render(
      <SeedI18nProvider>
        <ChainOfThought steps={steps} isStreaming={false} durationMs={15_000} />
      </SeedI18nProvider>,
    );

    const card = screen.getByTestId('workbench-steps-card');
    const items = card.querySelectorAll('li');
    expect(items[0]?.getAttribute('data-step-status')).toBe('done');
    expect(items[1]?.getAttribute('data-step-status')).toBe('interrupted');
    expect(card.querySelectorAll('.animate-spin')).toHaveLength(0);

    // Mid-turn note appears inside the expanded timeline in chronological position
    expect(screen.queryByText('云函数已同步完成，继续更新界面。')).toBeNull();
    fireEvent.click(screen.getByText('用时 15s'));
    expect(screen.getByText('云函数已同步完成，继续更新界面。')).toBeTruthy();
    expect(container.querySelector('[data-slot="chain-note-step"]')).toBeTruthy();

    // Interrupted ring must not remain active blue
    const progressRing = container.querySelector('[data-testid="workbench-steps-toggle"] circle:nth-of-type(2)');
    expect(progressRing?.getAttribute('class')).toContain('stroke-muted-foreground/55');
  });

  it('freezes live thinking timer and pauses step spinners while waiting on ask_user/present_plan, and ignores notes in step counts', () => {
    const startedAt = Date.parse('2026-12-13T10:00:00Z');
    const pausedAt = Date.parse('2026-12-13T10:00:12Z');
    const steps: ChainOfThoughtStep[] = [
      {
        kind: 'tool',
        id: 't1',
        part: makeStepsToolPart('c1', [
          { title: '确认需求', status: 'in_progress' },
          { title: '构建页面', status: 'pending' },
        ]),
      },
      { kind: 'tool', id: 't2', part: makeWriteToolPart('c2') },
      { kind: 'note', id: 'n1', text: '先向你确认口径。' },
      { kind: 'reasoning', id: 'r1', text: 'Waiting for user', streaming: true },
    ];

    const { container, rerender } = render(
      <SeedI18nProvider>
        <ChainOfThought steps={steps} isStreaming={true} isPaused={true} startedAt={startedAt} pausedAt={pausedAt} />
      </SeedI18nProvider>,
    );

    expect(screen.getByText(/正在思考 12s/)).toBeTruthy();
    expect(container.querySelectorAll('.animate-spin')).toHaveLength(0);

    // Transitioning out of paused live stream freezes captured duration at 12s (excluding wait)
    rerender(
      <SeedI18nProvider>
        <ChainOfThought steps={steps} isStreaming={false} startedAt={startedAt} pausedAt={pausedAt} />
      </SeedI18nProvider>,
    );
    expect(screen.getByRole('button', { name: '用时 12s' })).toBeTruthy();

    // Persisted message without stored durationMs counts only real tool steps (1 write), excluding mid-turn note
    rerender(
      <SeedI18nProvider>
        <ChainOfThought key="persisted-no-duration" steps={steps} isStreaming={false} />
      </SeedI18nProvider>,
    );
    expect(screen.getByRole('button', { name: '已完成 1 个步骤' })).toBeTruthy();
  });
});
