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
  now?: Date;
}): string | null {
  const rawPrompt = input.prompt.trim();
  const rawReply = input.reply.trim();
  if (!rawPrompt || !rawReply || SILENT_REPLY_RE.test(rawReply)) {
    return null;
  }

  const tools = input.toolNames ?? [];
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

  const cleanPrompt = clip(sanitizeText(rawPrompt), 68);
  const cleanReply = clip(sanitizeText(rawReply), 180);
  if (!cleanPrompt || !cleanReply) return null;

  const actionTag = summarizeActions(tools);
  const body = actionTag
    ? `${actionTag} · ${cleanPrompt} → ${cleanReply}`
    : `${cleanPrompt} → ${cleanReply}`;
  return clip(body, 280);
}
