import type { MeetingDetail, MeetingSummary, MeetingSummaryTopic } from '../../shared/meeting';
import { formatTimestampMs } from './meeting-markdown';

export type MeetingObjectGenerator = (input: {
  prompt: string;
  systemPrompt?: string;
  jsonSchema: Record<string, unknown>;
}) => Promise<{ object: unknown; raw_text: string }>;

const summaryJsonSchema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: ['title', 'overview', 'topics', 'action_items'],
  properties: {
    title: { type: 'string' },
    overview: { type: 'string' },
    topics: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['heading', 'items'],
        properties: {
          heading: { type: 'string' },
          items: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['label', 'detail'],
              properties: {
                label: { type: 'string' },
                detail: { type: 'string' },
              },
            },
          },
        },
      },
    },
    action_items: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['text'],
        properties: {
          text: { type: 'string' },
          owner: { type: 'string' },
          done: { type: 'boolean' },
        },
      },
    },
  },
};

export function normalizeGeneratedSummary(raw: unknown, fallbackTitle: string): MeetingSummary {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const title = typeof obj.title === 'string' && obj.title.trim() ? obj.title.trim() : fallbackTitle;
  const overview = typeof obj.overview === 'string' ? obj.overview.trim() : '';

  const topics: MeetingSummaryTopic[] = [];
  if (Array.isArray(obj.topics)) {
    for (const candidate of obj.topics) {
      if (!candidate || typeof candidate !== 'object') continue;
      const t = candidate as Record<string, unknown>;
      const heading = typeof t.heading === 'string' ? t.heading.trim() : '';
      const rawItems = Array.isArray(t.items) ? t.items : [];
      const items = rawItems
        .map((item) => {
          if (!item || typeof item !== 'object') return null;
          const record = item as Record<string, unknown>;
          const label = typeof record.label === 'string' ? record.label.trim() : '';
          const detail = typeof record.detail === 'string' ? record.detail.trim() : '';
          if (!label && !detail) return null;
          return { label: label || detail, detail: detail || label };
        })
        .filter((x): x is { label: string; detail: string } => Boolean(x));
      if (heading || items.length > 0) {
        topics.push({ heading: heading || '讨论要点', items });
      }
    }
  }

  const action_items: MeetingSummary['action_items'] = [];
  if (Array.isArray(obj.action_items)) {
    for (const item of obj.action_items) {
      if (!item || typeof item !== 'object') continue;
      const record = item as Record<string, unknown>;
      const text = typeof record.text === 'string' ? record.text.trim() : '';
      if (!text) continue;
      const owner = typeof record.owner === 'string' && record.owner.trim() ? record.owner.trim() : undefined;
      action_items.push({
        text,
        ...(owner ? { owner } : {}),
        done: record.done === true,
      });
    }
  }

  return {
    title,
    overview,
    topics,
    action_items,
    generated_at: new Date().toISOString(),
  };
}

export function buildMeetingSummaryPrompt(detail: MeetingDetail, locale: string): {
  systemPrompt: string;
  prompt: string;
} {
  const isEnglish = locale === 'en-US';
  const transcriptLines = detail.segments.map((seg) => {
    const time = formatTimestampMs(seg.start_ms);
    return `[${time}] ${seg.speaker_name}: ${seg.text}`;
  });

  const systemPrompt = isEnglish
    ? [
        'You are a senior executive meeting assistant.',
        'Synthesize the conversation transcript into a crisp, structured JSON meeting summary.',
        'Rules:',
        '- Preserve speaker attributions, concrete numbers, decisions, and risks accurately.',
        '- Group related points into 2 to 5 clear topic headings, each with 1 to 5 concise label/detail points.',
        '- Extract concrete action items with owners when mentioned.',
        '- Do not invent facts not present in the transcript.',
      ].join('\n')
    : [
        '你是一位资深会议纪要与产品分析助手。',
        '请将完整的对话转写内容提炼成结构化 JSON 会议总结。',
        '要求：',
        '- 忠实保留发言人归属、具体数字、产品结论、采购/选型意见与风险点；不得编造转写中不存在的信息。',
        '- 提炼 2 到 5 个核心主题节点（`topics`），每个节点下 1 到 5 条要点（`label` 为简短小标题，`detail` 为清晰结论）。',
        '- 提取明确的待办事项（`action_items`），如有明确责任人填写 `owner`。',
        '- 使用与转写主语言一致的语言输出（中文讨论输出简体中文）。',
      ].join('\n');

  const prompt = [
    `Meeting Title: ${detail.meeting.title}`,
    `Duration: ${formatTimestampMs(detail.meeting.duration_ms)}`,
    '',
    '### Full Transcript',
    transcriptLines.join('\n') || '(Empty)',
  ].join('\n');

  return { systemPrompt, prompt };
}

/** Generates structured tree/outline MeetingSummary from the full transcript. */
export async function generateMeetingSummary(
  detail: MeetingDetail,
  generator: MeetingObjectGenerator,
  locale: string,
): Promise<MeetingSummary> {
  if (detail.segments.length === 0) {
    return {
      title: detail.meeting.title,
      overview: locale === 'en-US' ? 'No transcript recorded yet.' : '暂无可总结的转写内容。',
      topics: [],
      action_items: [],
      generated_at: new Date().toISOString(),
    };
  }
  const { systemPrompt, prompt } = buildMeetingSummaryPrompt(detail, locale);
  const result = await generator({
    prompt,
    systemPrompt,
    jsonSchema: summaryJsonSchema,
  });
  let raw = result.object;
  if ((!raw || typeof raw !== 'object') && typeof result.raw_text === 'string') {
    try {
      raw = JSON.parse(result.raw_text);
    } catch {
      raw = null;
    }
  }
  return normalizeGeneratedSummary(raw, detail.meeting.title);
}
