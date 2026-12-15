import { computeWorkbenchTreeHash } from './text-files.mjs';

export type SharedRemoteMetaNormalization = {
  localAppId: string;
  title?: string;
  description?: string;
};

export function normalizeRemoteSharedFiles(
  remoteFiles: Record<string, string>,
  meta: SharedRemoteMetaNormalization,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [rel, content] of Object.entries(remoteFiles)) {
    const cleanRel = rel.replace(/\\/g, '/').replace(/^\/+/, '');
    if (cleanRel === 'meta.json') {
      try {
        const parsed = JSON.parse(content) as Record<string, unknown>;
        parsed.id = meta.localAppId;
        if (meta.title) parsed.name = meta.title;
        if (meta.description) parsed.description = meta.description;
        out[rel] = JSON.stringify(parsed, null, 2);
        continue;
      } catch {
        // Keep original content if meta.json is not valid JSON
      }
    }
    out[rel] = content;
  }
  return out;
}

export type SharedSyncDecisionInput = {
  role: 'owner' | 'shared';
  syncCode?: boolean;
  localHeadSeq: number;
  localTreeHash?: string;
  remoteSeq: number;
  remoteFiles: Record<string, string>;
  localAppId: string;
  title?: string;
  description?: string;
};

export type SharedSyncDecision = {
  shouldSync: boolean;
  normalizedFiles: Record<string, string>;
  remoteTreeHash: string;
};

/**
 * Determines whether a locally cached shared workbench should download, verify,
 * and recompile the remote HEAD snapshot.
 */
export function shouldSyncSharedRemoteSnapshot(input: SharedSyncDecisionInput): SharedSyncDecision {
  if (input.syncCode === false || input.role !== 'shared' || Object.keys(input.remoteFiles).length === 0) {
    return {
      shouldSync: false,
      normalizedFiles: {},
      remoteTreeHash: '',
    };
  }
  const normalizedFiles = normalizeRemoteSharedFiles(input.remoteFiles, {
    localAppId: input.localAppId,
    title: input.title,
    description: input.description,
  });
  const remoteTreeHash = computeWorkbenchTreeHash(normalizedFiles);
  const seqMismatch = input.remoteSeq !== input.localHeadSeq;
  const hashMismatch = Boolean(input.localTreeHash && remoteTreeHash !== input.localTreeHash);
  return {
    shouldSync: seqMismatch || hashMismatch,
    normalizedFiles,
    remoteTreeHash,
  };
}
