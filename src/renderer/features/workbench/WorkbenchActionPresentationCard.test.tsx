// @vitest-environment jsdom
import type { DynamicToolUIPart } from 'ai';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { seedI18nResources } from '../../i18n/resources';
import {
  extractActionPresentation,
  WorkbenchActionPresentationCard,
} from './WorkbenchActionPresentationCard';

describe('WorkbenchActionPresentationCard', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it('extracts presentation metadata from object and JSON-string outputs and ignores plain results', () => {
    const plainPart = {
      type: 'dynamic-tool',
      toolName: 'workbench_invoke_action',
      toolCallId: 'tc-plain',
      state: 'output-available',
      input: {},
      output: { ok: true, updated: 3 },
    } as unknown as DynamicToolUIPart;
    expect(extractActionPresentation(plainPart)).toBeNull();

    const jsonPart = {
      type: 'dynamic-tool',
      toolName: 'workbench_invoke_action',
      toolCallId: 'tc-json',
      state: 'output-available',
      input: {},
      output: JSON.stringify({
        ok: true,
        presentation: {
          title: '策略重排结果',
          metrics: [
            { label: '设备硬冲突', before: 1, after: 0, polarity: 'lower-is-better' },
            { label: '达成率', before: 82, after: 76, unit: '%', polarity: 'higher-is-better' },
            { label: '调整工单数', after: 5, polarity: 'neutral' },
          ],
          actions: [
            { label: '撤回本轮', action: 'presched.undo_or_reset', args: { action: 'undo' } },
            { label: '去回写 SCM', action: 'presched.open_writeback_review', variant: 'primary' },
          ],
        },
      }),
    } as unknown as DynamicToolUIPart;

    const extracted = extractActionPresentation(jsonPart);
    expect(extracted).toEqual({
      title: '策略重排结果',
      metrics: [
        { label: '设备硬冲突', before: 1, after: 0, polarity: 'lower-is-better' },
        { label: '达成率', before: 82, after: 76, unit: '%', polarity: 'higher-is-better' },
        { label: '调整工单数', after: 5, polarity: 'neutral' },
      ],
      actions: [
        { label: '撤回本轮', action: 'presched.undo_or_reset', args: { action: 'undo' }, variant: 'secondary' },
        { label: '去回写 SCM', action: 'presched.open_writeback_review', variant: 'primary' },
      ],
    });
  });

  it('renders delta chips with sentiment and invokes quick actions directly via bridge', async () => {
    const invokeAction = vi.fn(async () => ({ ok: true, summary: '已撤回本轮排产调整' }));
    Object.defineProperty(window, 'motusSeed', {
      configurable: true,
      value: { workbenchCopilotInvokeAction: invokeAction },
    });
    const successSpy = vi.spyOn(toast, 'success').mockImplementation(() => '');

    const i18n = i18next.createInstance();
    await i18n.init({ lng: 'zh-CN', defaultNS: 'app', resources: seedI18nResources, initAsync: false });

    const data = extractActionPresentation({
      type: 'dynamic-tool',
      toolName: 'workbench_invoke_action',
      toolCallId: 'tc-pres',
      state: 'output-available',
      input: {},
      output: {
        ok: true,
        presentation: {
          summary: '冲突指标已更新',
          metrics: [
            { label: '设备硬冲突', before: 1, after: 0, polarity: 'lower-is-better' },
            { label: '超时工单', before: 2, after: 4, polarity: 'lower-is-better' },
            { label: '变动数', before: 3, after: 3, polarity: 'lower-is-better' },
          ],
          actions: [
            { label: '撤回本轮', action: 'presched.undo_or_reset', args: { action: 'undo' } },
          ],
        },
      },
    } as unknown as DynamicToolUIPart)!;

    const { container } = render(
      <I18nextProvider i18n={i18n}>
        <WorkbenchActionPresentationCard data={data} appId="app-presched" />
      </I18nextProvider>,
    );

    const chips = container.querySelectorAll('[data-slot="workbench-action-metrics"] > div');
    expect(chips).toHaveLength(3);
    expect(chips[0]?.getAttribute('data-sentiment')).toBe('improved');
    expect(chips[1]?.getAttribute('data-sentiment')).toBe('regressed');
    expect(chips[2]?.getAttribute('data-sentiment')).toBe('neutral');

    fireEvent.click(screen.getByRole('button', { name: '撤回本轮' }));
    await waitFor(() => {
      expect(invokeAction).toHaveBeenCalledWith({
        appId: 'app-presched',
        action: 'presched.undo_or_reset',
        args: { action: 'undo' },
      });
    });
    expect(successSpy).toHaveBeenCalledWith('已撤回本轮排产调整');
  });
});
