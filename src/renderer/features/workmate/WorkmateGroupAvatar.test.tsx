// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  splitGroupAvatarRows,
  WorkmateGroupAvatar,
  type WorkmateGroupAvatarItem,
} from './WorkmateGroupAvatar';

function makeItems(count: number): WorkmateGroupAvatarItem[] {
  return Array.from({ length: count }, (_, idx) =>
    idx === 0
      ? { id: `wb-${idx}`, kind: 'workbench', name: `工作台 ${idx + 1}`, icon: 'calendar-clock' }
      : {
          id: `u-${idx}`,
          kind: 'user',
          name: `成员 ${idx + 1}`,
          avatarUrl: `https://example.test/avatar-${idx}.png`,
        },
  );
}

describe('WorkmateGroupAvatar', () => {
  afterEach(() => cleanup());

  it('computes 1, 4-grid (2..4), and 9-grid (5..9+) row geometry accurately', () => {
    expect(splitGroupAvatarRows(makeItems(1))).toMatchObject({ mode: '1' });
    expect(splitGroupAvatarRows(makeItems(2)).rows.map((r) => r.length)).toEqual([2]);
    expect(splitGroupAvatarRows(makeItems(3)).rows.map((r) => r.length)).toEqual([1, 2]);
    expect(splitGroupAvatarRows(makeItems(4)).rows.map((r) => r.length)).toEqual([2, 2]);
    expect(splitGroupAvatarRows(makeItems(5)).rows.map((r) => r.length)).toEqual([2, 3]);
    expect(splitGroupAvatarRows(makeItems(6)).rows.map((r) => r.length)).toEqual([3, 3]);
    expect(splitGroupAvatarRows(makeItems(7)).rows.map((r) => r.length)).toEqual([1, 3, 3]);
    expect(splitGroupAvatarRows(makeItems(8)).rows.map((r) => r.length)).toEqual([2, 3, 3]);
    expect(splitGroupAvatarRows(makeItems(12)).rows.map((r) => r.length)).toEqual([3, 3, 3]);
  });

  it('renders 4-grid for 4 members and caps 9-grid at 9 tiles for 11 members', () => {
    const { container, rerender } = render(<WorkmateGroupAvatar items={makeItems(4)} />);
    const root4 = container.querySelector('[data-slot="workmate-group-avatar"]');
    expect(root4?.getAttribute('data-grid')).toBe('4');
    expect(container.querySelectorAll('[data-slot="workmate-group-avatar-tile"]')).toHaveLength(4);
    expect(container.querySelectorAll('[data-kind="workbench"]')).toHaveLength(1);
    expect(container.querySelectorAll('img')).toHaveLength(3);

    rerender(<WorkmateGroupAvatar items={makeItems(11)} />);
    const root9 = container.querySelector('[data-slot="workmate-group-avatar"]');
    expect(root9?.getAttribute('data-grid')).toBe('9');
    expect(container.querySelectorAll('[data-slot="workmate-group-avatar-tile"]')).toHaveLength(9);
  });
});
