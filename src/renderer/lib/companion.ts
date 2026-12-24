export type CompanionVisualState =
  | 'idle'
  | 'running'
  | 'working'
  | 'waiting'
  | 'review'
  | 'failed'
  | 'listening'
  | 'paused'
  | 'processing';

export type CompanionInteraction =
  | 'surprise'
  | 'wave'
  | 'sprout'
  | 'acknowledge'
  | 'heart'
  | 'point'
  | 'comfort';

const playfulInteractions = ['surprise', 'wave', 'sprout'] as const;

export function companionInteraction(
  state: CompanionVisualState,
  sequence: number,
): CompanionInteraction {
  if (state === 'listening' || state === 'paused') return 'heart';
  if (state === 'waiting') return 'point';
  if (state === 'failed') return 'comfort';
  if (state === 'running' || state === 'working' || state === 'processing') return 'acknowledge';
  return playfulInteractions[sequence % playfulInteractions.length];
}
