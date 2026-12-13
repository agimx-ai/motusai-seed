// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  BuiltinAgentPendingQuestion,
  BuiltinAgentQuestionResponseItem,
} from '../../../shared/agent-runtime';
import { seedI18nResources } from '../../i18n/resources';
import { WorkbenchQuestionCard } from './WorkbenchQuestionCard';

async function renderCard(
  question: BuiltinAgentPendingQuestion,
  handlers?: {
    onSubmit?: (answers: BuiltinAgentQuestionResponseItem[]) => void;
    onSkip?: () => void;
    onStop?: () => void;
    compact?: boolean;
  },
) {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng: 'zh-CN',
    defaultNS: 'app',
    fallbackLng: 'zh-CN',
    resources: seedI18nResources,
  });
  const onSubmit = handlers?.onSubmit ?? vi.fn();
  const onSkip = handlers?.onSkip ?? vi.fn();
  const onStop = handlers?.onStop ?? vi.fn();

  const view = render(
    <I18nextProvider i18n={i18n}>
      <WorkbenchQuestionCard
        question={question}
        compact={handlers?.compact}
        onSubmit={onSubmit}
        onSkip={onSkip}
        onStop={onStop}
      />
    </I18nextProvider>,
  );
  return { ...view, onSubmit, onSkip, onStop };
}

describe('WorkbenchQuestionCard', () => {
  afterEach(() => {
    cleanup();
  });

  it('omits generic default header for a single untitled question and promotes the prompt directly', async () => {
    await renderCard({
      run_id: 'run-single',
      question_id: 'q-single-untitled',
      title: '',
      created_at: '2026-12-01T00:00:00Z',
      questions: [
        {
          id: 'goal',
          question: '你好！你希望我帮你做什么？',
          options: [
            { label: '搭建业务工作台', description: '例如库存、渠道填报、生产进度或销售分析' },
            { label: '整理个人任务', description: '做待办清单、进度看板或任务跟踪' },
          ],
          allow_other: true,
        },
      ],
    });

    expect(screen.queryByText('需要你确认以下问题')).toBeNull();
    expect(document.querySelector('[data-slot="question-stepper"]')).toBeNull();
    expect(screen.getByText('你好！你希望我帮你做什么？')).toBeTruthy();
    expect(screen.getByRole('button', { name: '搭建业务工作台' })).toBeTruthy();
    expect(screen.queryByText('例如库存、渠道填报、生产进度或销售分析')).toBeNull();
    expect(screen.queryByText('做待办清单、进度看板或任务跟踪')).toBeNull();
    expect(screen.getByRole('button', { name: '确认' })).toBeTruthy();
  });

  it('supports number keys (1-9), Enter to confirm, Escape to skip, and avoids stealing keys inside the input', async () => {
    const onSubmit = vi.fn();
    const onSkip = vi.fn();
    await renderCard(
      {
        run_id: 'run-keys',
        question_id: 'q-keys',
        title: '确认偏好',
        created_at: '2026-12-01T00:00:00Z',
        questions: [
          {
            id: 'theme',
            question: '希望哪种呈现方式？',
            options: [{ label: '总览看板' }, { label: '明细台账' }],
            allow_other: true,
          },
        ],
      },
      { onSubmit, onSkip },
    );

    const otherInput = screen.getByLabelText('希望哪种呈现方式？ 自定义补充') as HTMLInputElement;

    // Typing "1" while focused inside the custom input should NOT toggle option 1
    otherInput.focus();
    fireEvent.keyDown(otherInput, { key: '1' });
    expect(screen.getByRole('button', { name: '总览看板' }).getAttribute('aria-pressed')).toBe('false');

    // Pressing "2" outside inputs selects option 2, then Enter confirms
    otherInput.blur();
    fireEvent.keyDown(window, { key: '2' });
    expect(screen.getByRole('button', { name: '明细台账' }).getAttribute('aria-pressed')).toBe('true');

    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onSubmit).toHaveBeenCalledWith([
      {
        question_id: 'theme',
        question: '希望哪种呈现方式？',
        selected: ['明细台账'],
      },
    ]);

    // Pressing Escape outside inputs skips clarification
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onSkip).toHaveBeenCalledTimes(1);
  });

  it('steps through multiple questions via stepper and submits combined answers', async () => {
    const { onSubmit } = await renderCard({
      run_id: 'run-multi',
      question_id: 'q-multi',
      title: '确认工作台结构',
      created_at: '2026-12-01T00:00:00Z',
      questions: [
        {
          id: 'q1',
          question: '核心用途是？',
          options: [{ label: '销售分析' }, { label: '库存监控' }],
          allow_other: false,
        },
        {
          id: 'q2',
          question: '重点维度是？',
          multi_select: true,
          options: [{ label: '按渠道' }, { label: '按品类' }],
          allow_other: true,
        },
      ],
    });

    expect(document.querySelector('[data-slot="question-step-counter"]')?.textContent).toBe('1 / 2');
    fireEvent.click(screen.getByRole('button', { name: '库存监控' }));

    await waitFor(() => {
      expect(document.querySelector('[data-slot="question-step-counter"]')?.textContent).toBe('2 / 2');
    });

    fireEvent.click(await screen.findByRole('button', { name: '按渠道' }));
    fireEvent.click(screen.getByRole('button', { name: '按品类' }));
    fireEvent.click(screen.getByRole('button', { name: '确认' }));

    expect(onSubmit).toHaveBeenCalledWith([
      { question_id: 'q1', question: '核心用途是？', selected: ['库存监控'] },
      { question_id: 'q2', question: '重点维度是？', selected: ['按渠道', '按品类'] },
    ]);
  });
});
