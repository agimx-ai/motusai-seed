import { describe, expect, it } from 'vitest';
import { companionInteraction } from './companion';

describe('companion interaction', () => {
  it('cycles playful idle reactions', () => {
    expect([0, 1, 2, 3].map((sequence) => companionInteraction('idle', sequence))).toEqual([
      'surprise',
      'wave',
      'sprout',
      'surprise',
    ]);
  });

  it.each([
    ['working', 'acknowledge'],
    ['listening', 'heart'],
    ['paused', 'heart'],
    ['waiting', 'point'],
    ['failed', 'comfort'],
  ] as const)('uses the %s-aware reaction', (state, interaction) => {
    expect(companionInteraction(state, 0)).toBe(interaction);
  });
});
