// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { DynamicToolUIPart } from 'ai';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PRESENT_PLAN_APPROVE_VALUE,
  PRESENT_PLAN_DECISION_QUESTION_ID,
  PRESENT_PLAN_REVISE_VALUE,
  type BuiltinAgentPendingQuestion,
} from '../../../shared/agent-runtime';
import { seedI18nResources } from '../../i18n/resources';
import {
  WorkbenchAnsweredPlanSummary,
  WorkbenchPlanCard,
  WorkbenchPlanDocument,
} from './WorkbenchPlanCard';

function createPlanQuestion(overrides: Partial<BuiltinAgentPendingQuestion> = {}): BuiltinAgentPendingQuestion {
  return {
    question_id: 'q-plan-1',
    run_id: 'run-1',
    tool_call_id: 'tc-plan-1',
    kind: 'plan',
    title: '供应链生产与回货看板',
    plan_summary: '提供订单、生产进度与成品回货的总览和可筛选明细。',
    plan_steps: [
      '确认实时数据字段与状态口径',
      '搭建全览看板与核心指标',
      '实现状态概览与分页工作区',
    ],
    plan_markdown: '### 页面结构\n\n- **顶部经营指标**：4 张紧凑指标卡。',
    questions: [],
    created_at: '2026-12-04T04:00:00.000Z',
    ...overrides,
  };
}

function renderWithI18n(ui: React.ReactElement) {
  const i18n = i18next.createInstance();
  void i18n.init({
    lng: 'zh-CN',
    defaultNS: 'app',
    resources: seedI18nResources,
    initAsync: false,
  });
  return render(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
}

describe('WorkbenchPlanCard & WorkbenchPlanDocument', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders WorkbenchPlanDocument inline without max-h-[280px] clipping', () => {
    const question = createPlanQuestion();
    renderWithI18n(<WorkbenchPlanDocument question={question} />);

    const doc = screen.getByTestId('workbench-plan-document');
    expect(doc.textContent).toContain('供应链生产与回货看板');
    expect(doc.textContent).toContain('待确认');
    expect(doc.textContent).toContain('提供订单、生产进度与成品回货的总览和可筛选明细。');
    expect(doc.textContent).toContain('确认实时数据字段与状态口径');
    expect(doc.textContent).toContain('页面结构');
    expect(doc.innerHTML).not.toContain('max-h-[280px]');
  });

  it('renders compact bottom action bar and handles approve and stop actions', async () => {
    const question = createPlanQuestion();
    const onSubmit = vi.fn();
    const onDismiss = vi.fn();

    renderWithI18n(
      <WorkbenchPlanCard
        question={question}
        onSubmit={onSubmit}
        onDismiss={onDismiss}
      />,
    );

    const card = screen.getByTestId('workbench-plan-card');
    expect(card.textContent).toContain('停止');
    expect(card.textContent).toContain('补充修改');
    expect(card.textContent).toContain('确认并开始构建');

    fireEvent.click(screen.getByRole('button', { name: '停止' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId('workbench-plan-approve-btn'));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith([
        {
          question_id: PRESENT_PLAN_DECISION_QUESTION_ID,
          question: '是否按此方案开始构建？',
          selected: [PRESENT_PLAN_APPROVE_VALUE],
        },
      ]);
    });
  });

  it('expands revise textarea, respects IME composition on Enter, submits feedback, and closes on Escape', async () => {
    const question = createPlanQuestion();
    const onSubmit = vi.fn();

    renderWithI18n(<WorkbenchPlanCard question={question} onSubmit={onSubmit} />);

    fireEvent.click(screen.getByTestId('workbench-plan-revise-btn'));
    const textarea = screen.getByPlaceholderText('说说你想调整的地方，例如界面布局、数据结构或交互方式…');

    fireEvent.change(textarea, { target: { value: '加上按仓库筛选' } });

    // Enter during IME composition must not submit
    fireEvent.keyDown(textarea, { key: 'Enter', isComposing: true });
    expect(onSubmit).not.toHaveBeenCalled();

    // Non-composing Enter submits feedback
    fireEvent.keyDown(textarea, { key: 'Enter', isComposing: false });
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith([
        {
          question_id: PRESENT_PLAN_DECISION_QUESTION_ID,
          question: '是否按此方案开始构建？',
          selected: [PRESENT_PLAN_REVISE_VALUE],
          other_text: '加上按仓库筛选',
        },
      ]);
    });

    // Escape collapses revise form back to action bar
    fireEvent.keyDown(textarea, { key: 'Escape' });
    expect(screen.getByTestId('workbench-plan-revise-btn')).toBeTruthy();
    expect(screen.getByTestId('workbench-plan-approve-btn')).toBeTruthy();
  });

  it('toggles WorkbenchAnsweredPlanSummary expansion and renders approved/revised status', () => {
    const approvedPart = {
      type: 'dynamic-tool',
      toolName: 'present_plan',
      toolCallId: 'tc-approved',
      state: 'output-available',
      input: {
        title: '库存健康看板',
        summary: '汇总仓库库存与周转天数。',
        steps: ['校验字段', '构建视图'],
        plan_markdown: '### 模块说明\n\n- 概览卡片',
      },
      output: { status: 'approved' },
    } as unknown as DynamicToolUIPart;

    const revisedPart = {
      type: 'dynamic-tool',
      toolName: 'present_plan',
      toolCallId: 'tc-revised',
      state: 'output-available',
      input: {
        title: '库存健康看板 v2',
        summary: '补充预警阈值配置。',
      },
      output: { status: 'revise', feedback: '增加低库存阈值筛选' },
    } as unknown as DynamicToolUIPart;

    renderWithI18n(
      <div>
        <WorkbenchAnsweredPlanSummary part={approvedPart} />
        <WorkbenchAnsweredPlanSummary part={revisedPart} />
      </div>,
    );

    const summaries = screen.getAllByTestId('workbench-answered-plan-summary');
    expect(summaries[0].textContent).toContain('已确认构建');
    expect(summaries[1].textContent).toContain('已提出修改');

    // Collapsed initially
    expect(summaries[0].textContent).not.toContain('汇总仓库库存与周转天数。');
    expect(summaries[1].textContent).not.toContain('增加低库存阈值筛选');

    // Expand both
    fireEvent.click(summaries[0].querySelector('button')!);
    fireEvent.click(summaries[1].querySelector('button')!);

    expect(summaries[0].textContent).toContain('汇总仓库库存与周转天数。');
    expect(summaries[0].textContent).toContain('模块说明');
    expect(summaries[1].textContent).toContain('增加低库存阈值筛选');
  });
});
