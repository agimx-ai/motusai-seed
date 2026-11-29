// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { Tooltip, TooltipProvider } from '@motus-ai/seed-sdk/react';
import { afterEach, describe, expect, it } from 'vitest';

describe('SDK Tooltip primitive', () => {
  afterEach(() => {
    cleanup();
  });

  it('forwards trigger props directly without wrapping a button in an extra span', () => {
    const { container } = render(
      <TooltipProvider>
        <Tooltip content="历史版本">
          <button type="button">历史</button>
        </Tooltip>
      </TooltipProvider>,
    );

    const btn = screen.getByRole('button', { name: '历史' });
    expect(container.querySelector('span')).toBeNull();
    expect(btn.parentElement).toBe(container);
  });

  it('renders compact pointer-events-none styled content under a root TooltipProvider', async () => {
    render(
      <TooltipProvider delayDuration={0}>
        <Tooltip content="收起构建助手" delayMs={0} side="bottom">
          <button type="button" aria-label="收起构建助手">
            开关
          </button>
        </Tooltip>
      </TooltipProvider>,
    );

    const trigger = screen.getByRole('button', { name: '收起构建助手' });
    trigger.focus();

    const tooltip = (await screen.findByRole('tooltip')).closest('[data-slot="tooltip-content"]') ?? document.querySelector('[data-slot="tooltip-content"]');
    expect(tooltip).toBeTruthy();
    expect(tooltip?.className).toContain('seed-tooltip-content');
    expect(tooltip?.className).toContain('pointer-events-none');
    expect(tooltip?.className).toContain('z-[120]');
    expect(tooltip?.className).toContain('px-2');
    expect(tooltip?.className).toContain('py-1');
    expect(tooltip?.textContent).toContain('收起构建助手');
  });

  it('falls back safely with its own scoped provider when mounted standalone', async () => {
    render(
      <Tooltip content="独立插件提示" delayMs={0}>
        <button type="button">插件操作</button>
      </Tooltip>,
    );

    const trigger = screen.getByRole('button', { name: '插件操作' });
    trigger.focus();

    const roleTooltip = await screen.findByRole('tooltip');
    expect(roleTooltip.textContent).toContain('独立插件提示');
  });
});
