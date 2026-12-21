import type { WorkmateMention, WorkmateMessage } from '../../../shared/workmate-contracts';

export const WORKMATE_CONSECUTIVE_GROUP_WINDOW_MS = 3 * 60 * 1000;

export type WorkmateTextSegment = {
  text: string;
  isMention: boolean;
};

function isSystemKind(kind: WorkmateMessage['kind']): boolean {
  return kind === 'system' || kind === 'receipt_update';
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Resolves the triggering message for a workbench reply ONLY when another
 * non-system message appeared in between (preventing noisy quote headers in
 * clean back-and-forth 1:1 exchanges while clarifying busy group threads).
 */
export function resolveWorkmateReplyTarget(
  messages: readonly WorkmateMessage[],
  index: number,
): WorkmateMessage | null {
  const curr = messages[index];
  if (!curr || curr.sender_kind !== 'workbench' || isSystemKind(curr.kind)) {
    return null;
  }

  let targetIdx = -1;
  const explicitTargetId =
    curr.structured_payload &&
    typeof curr.structured_payload.reply_to_message_id === 'string'
      ? curr.structured_payload.reply_to_message_id.trim()
      : '';

  if (explicitTargetId) {
    for (let i = index - 1; i >= 0; i -= 1) {
      if (messages[i]?.id === explicitTargetId) {
        targetIdx = i;
        break;
      }
    }
  } else {
    const searchFloor = Math.max(0, index - 12);
    const mentionNeedle = `@${curr.sender_name}`;
    for (let i = index - 1; i >= searchFloor; i -= 1) {
      const candidate = messages[i];
      if (!candidate || candidate.sender_kind !== 'user' || isSystemKind(candidate.kind)) {
        continue;
      }
      const matchedMention =
        candidate.mentions?.some(
          (m) => m.kind === 'workbench' && m.id === curr.sender_id,
        ) || (curr.sender_name.length > 0 && candidate.body.includes(mentionNeedle));
      if (matchedMention) {
        targetIdx = i;
        break;
      }
    }
  }

  if (targetIdx < 0) return null;

  // Check whether any non-system message sits between targetIdx and index
  let hasIntervening = false;
  for (let i = targetIdx + 1; i < index; i += 1) {
    const mid = messages[i];
    if (mid && !isSystemKind(mid.kind)) {
      hasIntervening = true;
      break;
    }
  }

  return hasIntervening ? (messages[targetIdx] ?? null) : null;
}

/**
 * Determines whether a message should visually group with the immediately
 * preceding message (hiding duplicate avatar & sender header).
 */
export function shouldGroupWorkmateMessage(
  prev: WorkmateMessage | undefined,
  curr: WorkmateMessage,
  hasVisibleReplyTarget = false,
): boolean {
  if (!prev || hasVisibleReplyTarget) return false;
  if (isSystemKind(prev.kind) || isSystemKind(curr.kind)) return false;
  if (prev.sender_kind !== curr.sender_kind || prev.sender_id !== curr.sender_id) {
    return false;
  }
  const prevMs = Date.parse(prev.created_at);
  const currMs = Date.parse(curr.created_at);
  if (!Number.isFinite(prevMs) || !Number.isFinite(currMs)) return false;
  return Math.abs(currMs - prevMs) <= WORKMATE_CONSECUTIVE_GROUP_WINDOW_MS;
}

/**
 * Splits plain message text into normal text and `@Mention` segments using
 * structured mentions + known room participant labels.
 */
export function splitTextWithWorkmateMentions(
  text: string,
  mentions: readonly WorkmateMention[] = [],
  knownLabels: readonly string[] = [],
): WorkmateTextSegment[] {
  if (!text) return [];
  const labelSet = new Set<string>();
  for (const m of mentions) {
    const label = m.label.trim();
    if (label) labelSet.add(label);
  }
  for (const raw of knownLabels) {
    const label = raw.trim();
    if (label) labelSet.add(label);
  }
  if (labelSet.size === 0) {
    return [{ text, isMention: false }];
  }

  const ordered = Array.from(labelSet).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`@(?:${ordered.map(escapeRegExp).join('|')})`, 'g');
  const segments: WorkmateTextSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    const token = match[0];
    if (start > lastIndex) {
      segments.push({ text: text.slice(lastIndex, start), isMention: false });
    }
    segments.push({ text: token, isMention: true });
    lastIndex = start + token.length;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex), isMention: false });
  }
  return segments;
}

export function formatWorkmateReplyPreview(target: WorkmateMessage): string {
  const compact = target.body.replace(/\s+/g, ' ').trim();
  if (compact) {
    return compact.length > 72 ? `${compact.slice(0, 72)}…` : compact;
  }
  const attachmentCount = target.attachments?.length ?? 0;
  if (attachmentCount > 0) {
    const allImages = target.attachments?.every((a) => a.kind === 'image');
    return allImages
      ? attachmentCount > 1
        ? `[${attachmentCount} 张图片]`
        : '[图片]'
      : `[${attachmentCount} 个附件]`;
  }
  return '一条消息';
}
