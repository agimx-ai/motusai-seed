import { describe, expect, it } from 'vitest';
import {
  averageVoiceprintCentroid,
  computeFloat32Rms,
  l2Normalize,
  matchVoiceprintCandidate,
} from './voiceprint-matcher';

function basis(dim: number, index: number, extraIndex?: number, extraWeight = 0): number[] {
  const vec = new Array<number>(dim).fill(0);
  vec[index] = 1;
  if (extraIndex !== undefined) vec[extraIndex] = extraWeight;
  return l2Normalize(vec)!;
}

describe('voiceprint-matcher 4-gate safety', () => {
  const dim = 16;
  const alice = { userId: 'u-alice', displayName: 'Alice', avatarUrl: null, embedding: basis(dim, 0) };
  const bob = { userId: 'u-bob', displayName: 'Bob', avatarUrl: null, embedding: basis(dim, 1) };

  it('Gate 1: rejects segments shorter than 3000ms or below RMS noise floor', () => {
    expect(
      matchVoiceprintCandidate({
        centroid: basis(dim, 0),
        speechDurationMs: 2_500,
        rms: 0.05,
        directory: [alice, bob],
        assignedUserIds: new Set(),
      }),
    ).toBeNull();

    expect(
      matchVoiceprintCandidate({
        centroid: basis(dim, 0),
        speechDurationMs: 4_000,
        rms: 0.002,
        directory: [alice, bob],
        assignedUserIds: new Set(),
      }),
    ).toBeNull();

    expect(computeFloat32Rms(new Float32Array([0.1, -0.1, 0.1, -0.1]))).toBeCloseTo(0.1, 4);
  });

  it('Gate 2 & 3: averages multi-segment centroid and classifies high vs low vs ignored similarity', () => {
    const seg1 = basis(dim, 0, 2, 0.2);
    const seg2 = basis(dim, 0, 3, 0.2);
    const centroid = averageVoiceprintCentroid([seg1, seg2])!;

    const high = matchVoiceprintCandidate({
      centroid,
      speechDurationMs: 3_500,
      rms: 0.04,
      directory: [alice, bob],
      assignedUserIds: new Set(),
    });
    expect(high?.userId).toBe('u-alice');
    expect(high?.confidence).toBe('high');

    // Cosine around ~0.65 against Alice (index 0 = 0.65, orthogonal axis = 0.76) -> low confidence soft match
    const lowQuery = l2Normalize([0.65, 0, 0.76, ...new Array(dim - 3).fill(0)])!;
    const low = matchVoiceprintCandidate({
      centroid: lowQuery,
      speechDurationMs: 3_500,
      rms: 0.04,
      directory: [alice, bob],
      assignedUserIds: new Set(),
    });
    expect(low?.userId).toBe('u-alice');
    expect(low?.confidence).toBe('low');

    // Below 0.58 threshold -> ignored
    const weakQuery = l2Normalize([0.4, 0, 0.9, ...new Array(dim - 3).fill(0)])!;
    expect(
      matchVoiceprintCandidate({
        centroid: weakQuery,
        speechDurationMs: 3_500,
        rms: 0.04,
        directory: [alice, bob],
        assignedUserIds: new Set(),
      }),
    ).toBeNull();
  });

  it('Gate 4: enforces margin >= 0.08 and excludes already-assigned or dismissed users', () => {
    // Ambiguous vector nearly equidistant between Alice (dim 0) and Bob (dim 1)
    const ambiguous = l2Normalize([0.72, 0.68, ...new Array(dim - 2).fill(0)])!;
    expect(
      matchVoiceprintCandidate({
        centroid: ambiguous,
        speechDurationMs: 5_000,
        rms: 0.05,
        directory: [alice, bob],
        assignedUserIds: new Set(),
      }),
    ).toBeNull();

    // Once Alice is already assigned to another speaker, she is excluded and Bob matches cleanly.
    const bobQuery = basis(dim, 1, 2, 0.25);
    const res = matchVoiceprintCandidate({
      centroid: bobQuery,
      speechDurationMs: 5_000,
      rms: 0.05,
      directory: [alice, bob],
      assignedUserIds: new Set(['u-alice']),
    });
    expect(res?.userId).toBe('u-bob');
    expect(res?.confidence).toBe('high');

    // Dismissed candidate is also excluded.
    expect(
      matchVoiceprintCandidate({
        centroid: bobQuery,
        speechDurationMs: 5_000,
        rms: 0.05,
        directory: [alice, bob],
        assignedUserIds: new Set(['u-alice']),
        dismissedUserIds: new Set(['u-bob']),
      }),
    ).toBeNull();
  });
});
