// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuiltinAgentPendingCapabilityApproval } from '../../../shared/agent-runtime';
import { seedI18nResources } from '../../i18n/resources';
import { PluginToolDisplayNamesProvider } from './ai-elements/tool-presentation';
import {
  WorkbenchCapabilityApprovalCard,
  type CapabilityApprovalDecision,
} from './WorkbenchCapabilityApprovalCard';

const externalSendApproval: BuiltinAgentPendingCapabilityApproval = {
  id: '2cc7ec41-e00a-41dd-8de7-21193f013ead',
  provider_plugin_id: 'com.motusai.seed.email',
  capability: 'email',
  capability_version: 1,
  capability_label: '企业邮箱',
  method: 'send_message',
  method_label: 'send_message',
  display_name: { en_US: 'Send Email', zh_Hans: '发送邮件' },
  risk: 'write',
  risk_tier: 'external',
  allow_for_run_eligible: false,
  arguments: {
    account_id: 'acc_internal_123',
    prepared_id: 'prep_internal_456',
    to: ['manager@example.com', 'ops@example.com'],
    subject: '排产异常通知',
    text: '1 号产线物料短缺，请尽快核查。\n建议明天上午九点复盘。',
  },
};

const repeatableWriteApproval: BuiltinAgentPendingCapabilityApproval = {
  id: '9fd4be12-301a-45bc-9cd1-98113f019999',
  provider_plugin_id: 'com.motusai.seed.office',
  capability: 'office',
  capability_version: 1,
  capability_label: 'Office 文档',
  method: 'write_office_document',
  method_label: 'write_office_document',
  display_name: { en_US: 'Update Office Document', zh_Hans: '修改 Office 文档' },
  risk: 'write',
  risk_tier: 'write',
  allow_for_run_eligible: true,
  queued_count: 2,
  arguments: {
    root_id: 'root-hidden-1',
    operation: 'batch',
    document_path: '/Users/demo/Documents/月度风险简报.docx',
    batch_commands: [
      { command: 'add', properties: { text: '一、油墨供应商证照排查结论' } },
      { command: 'add', properties: { text: '二、印刷线排产与交期应对措施' } },
    ],
  },
};

async function renderCard(
  approval: BuiltinAgentPendingCapabilityApproval = externalSendApproval,
  options?: {
    lng?: 'zh-CN' | 'en-US';
    submitting?: boolean;
    onRespond?: (decision: CapabilityApprovalDecision) => void;
    onStop?: () => void;
  },
) {
  const i18n = i18next.createInstance();
  await i18n.init({
    lng: options?.lng ?? 'zh-CN',
    defaultNS: 'app',
    fallbackLng: 'zh-CN',
    resources: seedI18nResources,
  });
  const onRespond = options?.onRespond ?? vi.fn();
  const onStop = options?.onStop ?? vi.fn();
  const view = render(
    <I18nextProvider i18n={i18n}>
      <PluginToolDisplayNamesProvider
        plugins={[
          {
            id: 'com.motusai.seed.email',
            iconDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
          },
        ]}
      >
        <WorkbenchCapabilityApprovalCard
          approval={approval}
          compact
          submitting={options?.submitting}
          onRespond={onRespond}
          onStop={onStop}
        />
      </PluginToolDisplayNamesProvider>
    </I18nextProvider>,
  );
  return { ...view, onRespond, onStop };
}

describe('WorkbenchCapabilityApprovalCard', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders clean human-readable preview without exposing technical IDs or raw JSON', async () => {
    await renderCard(externalSendApproval);

    expect(screen.getByText('发送邮件')).toBeTruthy();
    expect(screen.getByText('不可撤回')).toBeTruthy();
    expect(screen.getByText('收件人')).toBeTruthy();
    expect(screen.getByText('manager@example.com、ops@example.com')).toBeTruthy();
    expect(screen.getByText('排产异常通知')).toBeTruthy();
    expect(screen.getByText(/1 号产线物料短缺/)).toBeTruthy();
    expect(document.querySelector('img[src="data:image/png;base64,iVBORw0KGgo="]')).toBeTruthy();

    // Technical internal IDs and JSON toggle must NEVER be shown
    expect(screen.queryByText(/account_id|acc_internal_123|prepared_id|prep_internal_456/)).toBeNull();
    expect(screen.queryByText(/技术参数/)).toBeNull();
    // L2 external send must NOT show bulk "本轮都交给你" button
    expect(screen.queryByRole('button', { name: '本轮都交给你' })).toBeNull();
    expect(screen.getByRole('button', { name: '确认发送' })).toBeTruthy();
  });

  it('shows allow-for-run and queue badge on repeatable L1 writes and extracts readable document preview', async () => {
    const onRespond = vi.fn();
    await renderCard(repeatableWriteApproval, { onRespond });

    expect(screen.getByText('修改 Office 文档')).toBeTruthy();
    expect(screen.getByText('还有 2 项')).toBeTruthy();
    expect(screen.getByText('月度风险简报.docx')).toBeTruthy();
    expect(screen.getByText('写入文档内容')).toBeTruthy();
    expect(screen.getByText(/一、油墨供应商证照排查结论/)).toBeTruthy();
    expect(screen.queryByText(/root-hidden-1|batch_commands/)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '本轮都交给你' }));
    expect(onRespond).toHaveBeenCalledWith({ allowed: true, allowForRun: true });
  });

  it('supports inline "改一下" revision feedback without blocking other actions', async () => {
    const onRespond = vi.fn();
    await renderCard(externalSendApproval, { onRespond });

    expect(screen.queryByLabelText('修改意见')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '改一下' }));

    const input = screen.getByLabelText('修改意见');
    fireEvent.change(input, { target: { value: '语气柔和一点，加上明早十点前回复' } });
    fireEvent.click(screen.getByRole('button', { name: '发给小黑改' }));

    expect(onRespond).toHaveBeenCalledWith({
      allowed: false,
      feedback: '语气柔和一点，加上明早十点前回复',
    });
  });

  it('renders system control badge and calls onRespond on click or keyboard shortcuts', async () => {
    const onRespond = vi.fn();
    await renderCard(
      { ...externalSendApproval, risk: 'control', risk_tier: 'control', method: 'run_bash_command' },
      { onRespond },
    );

    expect(screen.getByText('系统操作')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '确认执行' }));
    expect(onRespond).toHaveBeenNthCalledWith(1, { allowed: true });

    fireEvent.click(screen.getByRole('button', { name: '先等等' }));
    expect(onRespond).toHaveBeenNthCalledWith(2, { allowed: false });

    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onRespond).toHaveBeenNthCalledWith(3, { allowed: true });

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onRespond).toHaveBeenNthCalledWith(4, { allowed: false });
  });

  it('disables buttons and ignores keyboard shortcuts while submitting', async () => {
    const onRespond = vi.fn();
    await renderCard(externalSendApproval, { submitting: true, onRespond });

    expect((screen.getByRole('button', { name: '先等等' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '处理中…' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onRespond).not.toHaveBeenCalled();
  });

  it('does not trigger Enter shortcut on focused buttons or while a modal dialog is open', async () => {
    const onRespond = vi.fn();
    await renderCard(externalSendApproval, { onRespond });

    const denyBtn = screen.getByRole('button', { name: '先等等' });
    denyBtn.focus();
    fireEvent.keyDown(denyBtn, { key: 'Enter' });
    expect(onRespond).not.toHaveBeenCalled();

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    try {
      fireEvent.keyDown(window, { key: 'Enter' });
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(onRespond).not.toHaveBeenCalled();
    } finally {
      dialog.remove();
    }
  });

  it('offers full-text preview modal for long content', async () => {
    const longBody = Array.from({ length: 12 }, (_, i) => `第 ${i + 1} 段：这是详细的业务汇报正文内容。`).join('\n');
    await renderCard({
      ...externalSendApproval,
      arguments: {
        to: ['boss@example.com'],
        subject: '季度经营简报',
        text: longBody,
      },
    });

    const expandBtn = screen.getByRole('button', { name: '展开全文' });
    expect(expandBtn).toBeTruthy();
    fireEvent.click(expandBtn);

    expect(screen.getByRole('button', { name: '返回卡片' })).toBeTruthy();
  });
});
