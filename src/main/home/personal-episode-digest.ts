import type {
  BuiltinAgentMemoryAttachment,
  BuiltinAgentSessionMessage,
  WorkbenchBuildAttachment,
} from '../../shared/agent-runtime';

const IMAGE_FILE_EXT_RE = /\.(?:png|jpe?g|webp|gif|bmp|heic|heif|svg)$/i;
const TEXT_PREVIEWABLE_EXT_RE =
  /\.(?:txt|md|markdown|csv|tsv|json|jsonl|xml|yaml|yml|log|ini|conf|toml|html|htm|css|scss|js|jsx|mjs|cjs|ts|tsx|py|sql|sh|bash|zsh|go|rs|java|kt|swift|c|cpp|h|hpp|rb|php)$/i;
const MAX_MEMORY_ATTACHMENTS = 4;
const MAX_TEXT_PREVIEW_CHARS = 2000;

export function isTextPreviewableFile(name: string, mimeType?: string): boolean {
  const mime = typeof mimeType === 'string' ? mimeType.trim().toLowerCase() : '';
  if (
    mime.startsWith('text/') ||
    mime === 'application/json' ||
    mime === 'application/xml' ||
    mime === 'application/yaml' ||
    mime === 'application/x-yaml' ||
    mime === 'application/javascript'
  ) {
    return true;
  }
  return TEXT_PREVIEWABLE_EXT_RE.test(name.trim());
}
const ATTACHMENT_CONTENT_PREFIX_RE = /\[附件[：:]\s*([^\]]+)\]/;
const ATTACHED_TEXT_FILE_BLOCK_RE =
  /<attached_file\s+name="([^"]+)"(?:\s+path="([^"]*)")?>\n([\s\S]*?)\n<\/attached_file>/g;
const ATTACHED_LOCAL_FILE_LINE_RE =
  /^-\s+path="([^"]+)"\s+name="([^"]+)"(?:\s+mime="([^"]*)")?/gm;
const OVERFLOW_SUFFIX_RE = /\s+等\s*\d+\s*个$/;

function isImageAttachmentName(name: string, mimeType?: string): boolean {
  if (typeof mimeType === 'string' && mimeType.toLowerCase().startsWith('image/')) return true;
  return IMAGE_FILE_EXT_RE.test(name.trim());
}

function sanitizeTextPreview(raw: string): string | undefined {
  const scrubbed = raw.replace(SENSITIVE_ASSIGNMENT_RE, '[已脱敏]').trim();
  if (!scrubbed) return undefined;
  return scrubbed.length > MAX_TEXT_PREVIEW_CHARS
    ? `${scrubbed.slice(0, MAX_TEXT_PREVIEW_CHARS - 1).trimEnd()}…`
    : scrubbed;
}

export function buildMemoryAttachments(
  attachments: readonly WorkbenchBuildAttachment[] | undefined,
  resizeImage?: (mimeType: string, base64Data: string) => string | undefined,
  readLocalTextPreview?: (filePath: string, name: string, mimeType?: string) => string | undefined,
): BuiltinAgentMemoryAttachment[] {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  const result: BuiltinAgentMemoryAttachment[] = [];
  const seen = new Set<string>();
  for (const item of attachments) {
    if (item.kind !== 'image' && item.kind !== 'text' && item.kind !== 'local_file') continue;
    const name = typeof item.name === 'string' ? item.name.trim() : '';
    if (!name) continue;
    const isImage = item.kind === 'image' || isImageAttachmentName(name, item.mimeType);
    const kind: 'image' | 'file' = isImage ? 'image' : 'file';
    const key = `${kind}:${name}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const thumbnail =
      item.kind === 'image' && typeof item.data === 'string' && item.data
        ? resizeImage?.(item.mimeType, item.data)
        : undefined;
    const mimeType = typeof item.mimeType === 'string' && item.mimeType.trim() ? item.mimeType.trim().slice(0, 80) : undefined;
    const localPath =
      typeof item.path === 'string' && item.path.trim() ? item.path.trim().slice(0, 512) : undefined;
    const rawPreview =
      kind === 'file'
        ? item.kind === 'text' && typeof item.content === 'string'
          ? item.content
          : item.kind === 'local_file' && localPath && isTextPreviewableFile(name, mimeType)
            ? readLocalTextPreview?.(localPath, name, mimeType)
            : undefined
        : undefined;
    const textPreview = typeof rawPreview === 'string' ? sanitizeTextPreview(rawPreview) : undefined;

    result.push({
      name: name.slice(0, 160),
      kind,
      ...(mimeType ? { mime_type: mimeType } : {}),
      ...(thumbnail ? { thumbnail_data_url: thumbnail } : {}),
      ...(textPreview ? { text_preview: textPreview } : {}),
      ...(localPath ? { local_path: localPath } : {}),
    });
    if (result.length >= MAX_MEMORY_ATTACHMENTS) break;
  }
  return result;
}

/**
 * Hydrates structured attachment metadata (compressed image thumbnails + text file previews/paths)
 * for legacy or incomplete `recent` memory entries directly from their persisted session messages.
 */
export function extractMemoryAttachmentsFromSessionMessages(
  messages: readonly Pick<BuiltinAgentSessionMessage, 'role' | 'text' | 'images'>[],
  entryContent: string,
  existingAttachments?: readonly BuiltinAgentMemoryAttachment[],
  resizeImage?: (mimeType: string, base64Data: string) => string | undefined,
  readLocalTextPreview?: (filePath: string, name: string, mimeType?: string) => string | undefined,
): BuiltinAgentMemoryAttachment[] {
  const userMessages = messages.filter((msg) => msg.role === 'user');
  if (userMessages.length === 0) return existingAttachments ? [...existingAttachments] : [];

  const sessionImages: Array<{ mime_type: string; data: string }> = [];
  const textFilesByName = new Map<string, { name: string; text_preview?: string; local_path?: string }>();
  const localFilesByName = new Map<string, { name: string; mime_type?: string; local_path: string }>();

  for (const msg of userMessages) {
    if (Array.isArray(msg.images)) {
      for (const img of msg.images) {
        if (img && typeof img.data === 'string' && img.data && typeof img.mime_type === 'string' && img.mime_type) {
          sessionImages.push({ mime_type: img.mime_type, data: img.data });
        }
      }
    }
    const text = typeof msg.text === 'string' ? msg.text : '';
    if (!text) continue;
    ATTACHED_TEXT_FILE_BLOCK_RE.lastIndex = 0;
    for (const match of text.matchAll(ATTACHED_TEXT_FILE_BLOCK_RE)) {
      const name = (match[1] ?? '').trim();
      const localPath = (match[2] ?? '').trim();
      const content = match[3] ?? '';
      if (!name) continue;
      textFilesByName.set(name, {
        name,
        ...(sanitizeTextPreview(content) ? { text_preview: sanitizeTextPreview(content) } : {}),
        ...(localPath ? { local_path: localPath.slice(0, 512) } : {}),
      });
    }
    ATTACHED_LOCAL_FILE_LINE_RE.lastIndex = 0;
    for (const match of text.matchAll(ATTACHED_LOCAL_FILE_LINE_RE)) {
      const localPath = (match[1] ?? '').trim();
      const name = (match[2] ?? '').trim();
      const mimeType = (match[3] ?? '').trim();
      if (!name || !localPath) continue;
      localFilesByName.set(name, {
        name,
        ...(mimeType ? { mime_type: mimeType.slice(0, 80) } : {}),
        local_path: localPath.slice(0, 512),
      });
    }
  }

  // Determine ordered attachment slots from existing metadata or legacy `[附件：…]` content prefix
  const baseList: BuiltinAgentMemoryAttachment[] = [];
  if (existingAttachments && existingAttachments.length > 0) {
    baseList.push(...existingAttachments.map((item) => ({ ...item })));
  } else {
    const prefixMatch = ATTACHMENT_CONTENT_PREFIX_RE.exec(entryContent);
    if (prefixMatch?.[1]) {
      const cleanedList = prefixMatch[1].replace(OVERFLOW_SUFFIX_RE, '').trim();
      const names = cleanedList
        .split(/[、,]/)
        .map((part) => part.trim())
        .filter(Boolean);
      for (const name of names) {
        baseList.push({
          name: name.slice(0, 160),
          kind: isImageAttachmentName(name) ? 'image' : 'file',
        });
      }
    }
  }

  // If neither existing nor content prefix listed files, synthesize directly from session images & files
  if (baseList.length === 0) {
    sessionImages.slice(0, MAX_MEMORY_ATTACHMENTS).forEach((img, index) => {
      const ext = img.mime_type.split('/')[1]?.replace(/[^a-z0-9]/gi, '') || 'png';
      baseList.push({
        name: `图片 ${index + 1}.${ext}`,
        kind: 'image',
        mime_type: img.mime_type,
      });
    });
    for (const file of textFilesByName.values()) {
      baseList.push({ name: file.name, kind: 'file' });
    }
    for (const file of localFilesByName.values()) {
      baseList.push({
        name: file.name,
        kind: isImageAttachmentName(file.name, file.mime_type) ? 'image' : 'file',
        ...(file.mime_type ? { mime_type: file.mime_type } : {}),
        local_path: file.local_path,
      });
    }
  }

  let imageCursor = 0;
  const hydrated: BuiltinAgentMemoryAttachment[] = [];
  const seen = new Set<string>();
  for (const item of baseList) {
    const key = `${item.kind}:${item.name}`;
    if (seen.has(key)) continue;
    seen.add(key);

    if (item.kind === 'image') {
      let thumb = item.thumbnail_data_url;
      let mimeType = item.mime_type;
      if (!thumb && imageCursor < sessionImages.length) {
        const img = sessionImages[imageCursor++]!;
        mimeType = mimeType || img.mime_type;
        thumb = resizeImage?.(img.mime_type, img.data);
      }
      const localMatch = localFilesByName.get(item.name);
      hydrated.push({
        name: item.name,
        kind: 'image',
        ...(mimeType ? { mime_type: mimeType } : {}),
        ...(thumb ? { thumbnail_data_url: thumb } : {}),
        ...(item.local_path || localMatch?.local_path
          ? { local_path: item.local_path || localMatch?.local_path }
          : {}),
      });
    } else {
      const textMatch = textFilesByName.get(item.name);
      const localMatch = localFilesByName.get(item.name);
      const localPath = item.local_path || textMatch?.local_path || localMatch?.local_path;
      const mimeType = item.mime_type || localMatch?.mime_type;
      const diskPreview =
        !item.text_preview && !textMatch?.text_preview && localPath && isTextPreviewableFile(item.name, mimeType)
          ? readLocalTextPreview?.(localPath, item.name, mimeType)
          : undefined;
      const textPreview =
        item.text_preview ||
        textMatch?.text_preview ||
        (typeof diskPreview === 'string' ? sanitizeTextPreview(diskPreview) : undefined);
      hydrated.push({
        name: item.name,
        kind: 'file',
        ...(mimeType ? { mime_type: mimeType } : {}),
        ...(textPreview ? { text_preview: textPreview } : {}),
        ...(localPath ? { local_path: localPath } : {}),
      });
    }
    if (hydrated.length >= MAX_MEMORY_ATTACHMENTS) break;
  }

  return hydrated;
}

/**
 * Zero-token episodic digest builder for the Personal Agent's underwater `recent` memory layer.
 *
 * Turns substantive completed Personal Agent exchanges into concise, scrubbed 1-line episodic
 * records (7-day TTL) so the user can close the inline reply (`Esc`) and still say
 * "把刚才那个发给老张" minutes later without keeping a chat sidebar on screen.
 *
 * Strictly filters out:
 * - Trivial greetings / voice ASR stutters ("你你好", "喂喂", "在吗", "测试一下")
 * - Pure meta-recall / repeat questions ("刚刚问了什么？", "再说一遍") so memory never nests on itself
 * - Silent heartbeat acknowledgements (`HEARTBEAT_OK`)
 */

const TRIVIAL_TOKEN =
  '(?:小黑|嘿小黑|嗨小黑|你好|您好|在吗|在不在|嗨|哈喽|喂|早|早安|早上好|晚上好|午安|谢谢|多谢|感谢|好的|好呀|好滴|行|嗯|哦|哈|呵|嘿|嘻|哇|啊|呀|唉|哎|额|呃|知道了|明白|收到|没事|没事了|算了|拜拜|再见|测试|测试一下|试试|试一下|听得到吗|能听到吗|听得见吗|能听见吗|ok|okay|hi|hello|hey|thanks|thx|bye|test|testing|haha|lol)';

const TRIVIAL_PROMPT_RE = new RegExp(
  `^${TRIVIAL_TOKEN}(?:[,，、\\s]+${TRIVIAL_TOKEN})*[!！。,.，?？~～\\s]*$`,
  'i',
);

const META_RECALL_PROMPT_RE =
  /^(?:(?:我|你)?(?:刚刚|刚才|上一句|上一条|上一次|前面|之前)(?:问|说|聊|讲|回答|回)(?:了|的|过|了我)?(?:什么|啥|哪些)|(?:再说|重复|再念|再读)(?:一?遍|一下)|what did (?:i|you) just (?:ask|say)|repeat (?:that|last))/i;

const GENERIC_GREETING_REPLY_RE =
  /^(?:你好|您好|嗨|我在)[，,！!。\s]*(?:我在[。！!，,\s]*)?(?:有什么(?:想让我看|可以帮|需要我处理|事)|直接说|请说)/;

const SILENT_REPLY_RE = /^HEARTBEAT_OK\b[\s.。!！]*$/i;

const SENSITIVE_ASSIGNMENT_RE =
  /(-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk|ghp|github_pat|xox[baprs])[-_][a-z0-9_-]{16,}|\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+|(?:password|api[_ -]?key|access[_ -]?token|密码|验证码|密钥)\s*(?:[:：=]|\bis\b|是|为)\s*\S+)/giu;

const TOOL_ACTION_LABELS: Record<string, string> = {
  personal_home_briefing: '查看今日简报',
  personal_list_workbenches: '检索工作台',
  personal_query_workbench: '查询工作台数据',
  personal_consult_workbench: '委派业务专家核查',
  personal_open_workbench: '打开工作台',
  workbench_build_delegate: '新建或改建工作台',
  personal_open_browser_work: '打开代劳浏览器',
  browser_task: '后台浏览查证网页',
  browser_list_playbooks: '查看代劳剧本',
  browser_run_playbook: '运行代劳剧本',
  browser_save_playbook: '保存代劳剧本',
  personal_resolve_home_signal: '销项归档首页事项',
  personal_list_workmate_rooms: '查看搭子群聊',
  personal_read_workmate_room: '读取搭子上下文',
  personal_send_workmate_message: '发送搭子消息',
  personal_decide_workmate_receipt: '处理搭子回执',
  personal_list_meetings: '查看面聊列表',
  personal_read_meeting: '读取面聊纪要',
  personal_list_automations: '查看定时任务',
  personal_create_automation: '创建定时任务',
  personal_update_automation: '调整定时任务',
  personal_delete_automation: '删除定时任务',
  personal_get_proactive_policy: '查看陪伴节奏',
  personal_update_proactive_policy: '调整陪伴节奏',
  personal_recall_history: '回溯历史记录',
};

const SUBSTANTIVE_TOOLS_EXCLUDE_RECALL = new Set(['personal_recall_history', 'search_memories']);

function sanitizeText(raw: string): string {
  return raw
    .replace(SENSITIVE_ASSIGNMENT_RE, '[已脱敏]')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#+\s*/gm, '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Collapse voice ASR stutter repetitions on short utterances (e.g. "你你好。" -> "你好。").
 */
function collapseStutters(text: string): string {
  return text.replace(/([\u4e00-\u9fa5a-zA-Z])\1{1,3}/g, '$1');
}

function isTrivialPrompt(rawPrompt: string): boolean {
  const trimmed = rawPrompt.trim();
  if (!trimmed) return true;
  if (TRIVIAL_PROMPT_RE.test(trimmed)) return true;
  if (trimmed.length <= 16) {
    const collapsed = collapseStutters(trimmed);
    if (TRIVIAL_PROMPT_RE.test(collapsed)) return true;
  }
  return false;
}

function isPureMetaRecallPrompt(rawPrompt: string, tools: readonly string[]): boolean {
  const trimmed = rawPrompt.trim().replace(/[？?！!。,.，\s]+$/g, '');
  if (!META_RECALL_PROMPT_RE.test(trimmed)) return false;
  // If the turn also triggered a real business/action tool (e.g. sent a message or created a reminder),
  // keep the episode; skip only pure meta-recall / repeat turns.
  const hasRealActionTool = tools.some((name) => !SUBSTANTIVE_TOOLS_EXCLUDE_RECALL.has(name));
  return !hasRealActionTool;
}

function clip(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function summarizeActions(toolNames: readonly string[]): string {
  const seen = new Set<string>();
  const labels: string[] = [];
  for (const name of toolNames) {
    const label = TOOL_ACTION_LABELS[name];
    if (!label || seen.has(label)) continue;
    seen.add(label);
    labels.push(label);
    if (labels.length >= 2) break;
  }
  return labels.join('、');
}

export function buildPersonalEpisodeDigest(input: {
  prompt: string;
  reply: string;
  toolNames?: readonly string[];
  attachmentNames?: readonly string[];
  now?: Date;
}): string | null {
  const rawPrompt = input.prompt.trim();
  const rawReply = input.reply.trim();
  const attachedNames = (input.attachmentNames ?? []).map((name) => name.trim()).filter(Boolean);
  if ((!rawPrompt && attachedNames.length === 0) || !rawReply || SILENT_REPLY_RE.test(rawReply)) {
    return null;
  }

  const tools = input.toolNames ?? [];
  if (attachedNames.length === 0) {
    if (isPureMetaRecallPrompt(rawPrompt, tools)) {
      return null;
    }
    if (tools.length === 0) {
      if (isTrivialPrompt(rawPrompt) || rawPrompt.length < 4) {
        return null;
      }
      if (rawPrompt.length <= 12 && GENERIC_GREETING_REPLY_RE.test(rawReply)) {
        return null;
      }
    }
  }

  const cleanPrompt = clip(sanitizeText(rawPrompt), 68);
  const cleanReply = clip(sanitizeText(rawReply), 180);
  if ((!cleanPrompt && attachedNames.length === 0) || !cleanReply) return null;

  const attachmentPrefix =
    attachedNames.length > 0
      ? `[附件：${attachedNames
          .slice(0, 3)
          .map((name) => clip(sanitizeText(name), 32))
          .join('、')}${attachedNames.length > 3 ? ` 等${attachedNames.length}个` : ''}]`
      : '';
  const promptSegment = attachmentPrefix
    ? cleanPrompt
      ? `${attachmentPrefix} ${cleanPrompt}`
      : attachmentPrefix
    : cleanPrompt;

  const actionTag = summarizeActions(tools);
  const body = actionTag
    ? `${actionTag} · ${promptSegment} → ${cleanReply}`
    : `${promptSegment} → ${cleanReply}`;
  return clip(body, attachmentPrefix ? 340 : 280);
}
