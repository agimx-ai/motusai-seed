// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Tooltip } from './tooltip';

describe('SDK Tooltip shortcut pill', () => {
  afterEach(() => {
    cleanup();
  });

  it('renders rounded pill tooltip with inline <kbd> when shortcut string is provided', async () => {
    render(
      <Tooltip content="搜索" shortcut="⌘K" delayMs={0}>
        <button type="button">搜索</button>
      </Tooltip>,
    );

    fireEvent.focus(screen.getByRole('button', { name: '搜索' }));
    const tooltip = await screen.findByRole('tooltip');
    expect(tooltip.textContent).toContain('搜索');
    const kbd = document.querySelector('[data-slot="tooltip-kbd"]');
    expect(kbd?.tagName.toLowerCase()).toBe('kbd');
    expect(kbd?.textContent).toBe('⌘K');
  });

  it('joins compact single-char tokens and omits <kbd> when shortcut is absent', async () => {
    const { rerender } = render(
      <Tooltip content="圈选区域" shortcut={['⌘', '⇧', 'C']} delayMs={0}>
        <button type="button">圈选</button>
      </Tooltip>,
    );

    fireEvent.focus(screen.getByRole('button', { name: '圈选' }));
    await screen.findByRole('tooltip');
    expect(document.querySelector('[data-slot="tooltip-kbd"]')?.textContent).toBe('⌘⇧C');

    rerender(
      <Tooltip content="普通提示" delayMs={0}>
        <button type="button">普通</button>
      </Tooltip>,
    );
    fireEvent.focus(screen.getByRole('button', { name: '普通' }));
    const plainTooltip = await screen.findByRole('tooltip');
    expect(plainTooltip.textContent).toContain('普通提示');
    expect(document.querySelector('[data-slot="tooltip-kbd"]')).toBeNull();
  });
});
