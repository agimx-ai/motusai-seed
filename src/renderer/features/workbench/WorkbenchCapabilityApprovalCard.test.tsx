// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import i18next from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BuiltinAgentPendingCapabilityApproval } from '../../../shared/agent-runtime';
import { seedI18nResources } from '../../i18n/resources';
import { PluginToolDisplayNamesProvider } from './ai-elements/tool-presentation';
import { WorkbenchCapabilityApprovalCard } from './WorkbenchCapabilityApprovalCard';

const baseApproval: BuiltinAgentPendingCapabilityApproval = {
  id: '2cc7ec41-e00a-41dd-8de7-21193f013ead',
  provider_plugin_id: 'com.motusai.seed.email',
  capability: 'email',
  capability_version: 1,
  capability_label: '企业邮箱',
  method: 'send_email',
  method_label: 'send_email',
  display_name: { en_US: 'Send Email', zh_Hans: '发送邮件' },
  risk: 'write',
  arguments: {
    to: 'manager@example.com',
    subject: '排产异常通知',
    body: '1 号产线物料短缺。',
  },
};

async function renderCard(
  approval: BuiltinAgentPendingCapabilityApproval = baseApproval,
  options?: {
    lng?: 'zh-CN' | 'en-US';
    submitting?: boolean;
    onRespond?: (allowed: boolean) => void;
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

  it('renders localized action title, risk badge, plugin icon, and call arguments', async () => {
    await renderCard();

    expect(screen.getByText('发送邮件')).toBeTruthy();
    expect(screen.getByText('企业邮箱')).toBeTruthy();
    expect(screen.getByText('写入操作')).toBeTruthy();
    expect(screen.getByText('manager@example.com')).toBeTruthy();
    expect(screen.getByText('排产异常通知')).toBeTruthy();
    expect(document.querySelector('img[src="data:image/png;base64,iVBORw0KGgo="]')).toBeTruthy();
  });

  it('renders system control badge for control risk and calls onRespond on click or keyboard shortcuts', async () => {
    const onRespond = vi.fn();
    await renderCard({ ...baseApproval, risk: 'control' }, { onRespond });

    expect(screen.getByText('系统控制')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '允许一次' }));
    expect(onRespond).toHaveBeenNthCalledWith(1, true);

    fireEvent.click(screen.getByRole('button', { name: '拒绝' }));
    expect(onRespond).toHaveBeenNthCalledWith(2, false);

    fireEvent.keyDown(window, { key: 'Enter' });
    expect(onRespond).toHaveBeenNthCalledWith(3, true);

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onRespond).toHaveBeenNthCalledWith(4, false);
  });

  it('disables buttons and ignores keyboard shortcuts while submitting', async () => {
    const onRespond = vi.fn();
    await renderCard(baseApproval, { submitting: true, onRespond });

    expect((screen.getByRole('button', { name: '拒绝' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: '处理中…' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.keyDown(window, { key: 'Enter' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onRespond).not.toHaveBeenCalled();
  });

  it('does not trigger Enter shortcut on focused buttons or while a modal dialog is open', async () => {
    const onRespond = vi.fn();
    await renderCard(baseApproval, { onRespond });

    const denyBtn = screen.getByRole('button', { name: '拒绝' });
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

  it('expands and collapses arguments beyond 8 entries', async () => {
    const manyArgs: Record<string, string> = {};
    for (let i = 1; i <= 10; i += 1) {
      manyArgs[`arg_${i}`] = `value_${i}`;
    }
    await renderCard({ ...baseApproval, arguments: manyArgs });

    expect(screen.getByText('value_1')).toBeTruthy();
    expect(screen.queryByText('value_10')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '展开查看其余 2 项参数' }));
    expect(screen.getByText('value_10')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '收起多余参数' }));
    expect(screen.queryByText('value_10')).toBeNull();
  });
});
