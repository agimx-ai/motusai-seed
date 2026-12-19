export type OrgVoiceprintVector = {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  embedding: number[];
};

export type VoiceprintMatchResult = {
  userId: string;
  displayName: string;
  avatarUrl: string | null;
  similarity: number;
  margin: number;
  confidence: 'high' | 'low';
};

export const VOICEPRINT_MIN_SPEECH_MS = 3_000;
export const VOICEPRINT_MIN_RMS = 0.008;
export const VOICEPRINT_SOFT_THRESHOLD = 0.58;
export const VOICEPRINT_HIGH_THRESHOLD = 0.72;
export const VOICEPRINT_MIN_MARGIN = 0.08;

/** Computes RMS energy of a normalized Float32 PCM buffer in [-1, 1]. */
export function computeFloat32Rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const v = samples[i] ?? 0;
    sumSq += v * v;
  }
  return Math.sqrt(sumSq / samples.length);
}

/** Normalizes a vector to unit L2 norm. Returns null if zero-length or invalid. */
export function l2Normalize(vector: ArrayLike<number>): number[] | null {
  if (!vector || vector.length === 0) return null;
  let normSq = 0;
  const result = new Array<number>(vector.length);
  for (let i = 0; i < vector.length; i += 1) {
    const v = Number(vector[i]);
    if (!Number.isFinite(v)) return null;
    result[i] = v;
    normSq += v * v;
  }
  const norm = Math.sqrt(normSq);
  if (!Number.isFinite(norm) || norm <= 1e-8) return null;
  for (let i = 0; i < result.length; i += 1) {
    result[i] = result[i]! / norm;
  }
  return result;
}

/** Gate 2: computes an L2-normalized centroid vector across multiple speech segment embeddings. */
export function averageVoiceprintCentroid(vectors: ReadonlyArray<ArrayLike<number>>): number[] | null {
  if (vectors.length === 0) return null;
  const dim = vectors[0]!.length;
  if (dim <= 0) return null;
  const sum = new Array<number>(dim).fill(0);
  let validCount = 0;
  for (const vec of vectors) {
    const normalized = l2Normalize(vec);
    if (!normalized || normalized.length !== dim) continue;
    validCount += 1;
    for (let i = 0; i < dim; i += 1) {
      sum[i] = sum[i]! + normalized[i]!;
    }
  }
  if (validCount === 0) return null;
  return l2Normalize(sum);
}

export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i += 1) {
    const va = Number(a[i]);
    const vb = Number(b[i]);
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (!Number.isFinite(denom) || denom <= 1e-8) return 0;
  return dot / denom;
}

/**
 * Matches a speaker's centroid voiceprint against the organization directory under 4 anti-false-positive gates:
 * 1) Cumulative valid speech >= 3000ms and RMS >= 0.008 (caller also bypasses voiceprint on local mic in mixed mode);
 * 2) Multi-segment centroid vector;
 * 3) Cosine similarity threshold (<0.58 ignore, 0.58..0.72 soft suggestion, >=0.72 high-confidence suggestion);
 * 4) Top1 - Top2 margin >= 0.08 (when >1 candidate remains) + session uniqueness against already assigned users.
 */
export function matchVoiceprintCandidate(input: {
  centroid: ArrayLike<number>;
  speechDurationMs: number;
  rms: number;
  directory: OrgVoiceprintVector[];
  assignedUserIds: ReadonlySet<string>;
  dismissedUserIds?: ReadonlySet<string>;
}): VoiceprintMatchResult | null {
  if (input.speechDurationMs < VOICEPRINT_MIN_SPEECH_MS) return null;
  if (input.rms < VOICEPRINT_MIN_RMS) return null;

  const query = l2Normalize(input.centroid);
  if (!query) return null;

  const scored: Array<OrgVoiceprintVector & { similarity: number }> = [];
  for (const entry of input.directory) {
    if (input.assignedUserIds.has(entry.userId)) continue;
    if (input.dismissedUserIds?.has(entry.userId)) continue;
    if (entry.embedding.length !== query.length) continue;
    const similarity = cosineSimilarity(query, entry.embedding);
    if (Number.isFinite(similarity)) {
      scored.push({ ...entry, similarity });
    }
  }

  if (scored.length === 0) return null;
  scored.sort((a, b) => b.similarity - a.similarity);

  const top1 = scored[0]!;
  const top2 = scored[1];
  const margin = top2 ? top1.similarity - top2.similarity : top1.similarity;

  if (top1.similarity < VOICEPRINT_SOFT_THRESHOLD) return null;

  if (scored.length === 1) {
    // Without a second speaker for margin comparison, require high confidence threshold directly.
    if (top1.similarity < VOICEPRINT_HIGH_THRESHOLD) return null;
  } else if (margin < VOICEPRINT_MIN_MARGIN) {
    return null;
  }

  return {
    userId: top1.userId,
    displayName: top1.displayName,
    avatarUrl: top1.avatarUrl,
    similarity: Number(top1.similarity.toFixed(4)),
    margin: Number(margin.toFixed(4)),
    confidence: top1.similarity >= VOICEPRINT_HIGH_THRESHOLD ? 'high' : 'low',
  };
}
