/**
 * Zero-token episodic digest builder for the Personal Agent's underwater `recent` memory layer.
 *
 * Turns completed Personal Agent exchanges into concise, scrubbed 1-line episodic records
 * (7-day TTL) so the user can close the inline reply (`Esc`) and still say "把刚才那个发给老张"
 * minutes later without keeping a chat sidebar on screen.
 */

const TRIVIAL_PROMPT_RE =
  /^(?:你好|您好|在吗|嗨|哈喽|谢谢|感谢|好的|好呀|知道了|明白|收到|ok|okay|hi|hello|hey|thanks|thx)[!！。,.，?？\s]*$/i;

const SILENT_REPLY_RE = /^HEARTBEAT_OK\b[\s.。!！]*$/i;

const SENSITIVE_ASSIGNMENT_RE =
  /(-----BEGIN [\w ]*PRIVATE KEY-----|\b(?:sk|ghp|github_pat|xox[baprs])[-_][a-z0-9_-]{16,}|\beyJ[a-z0-9_-]+\.[a-z0-9_-]+\.[a-z0-9_-]+|(?:password|api[_ -]?key|access[_ -]?token|密码|验证码|密钥)\s*(?:[:：=]|\bis\b|是|为)\s*\S+)/giu;

const TOOL_ACTION_LABELS: Record<string, string> = {
  personal_home_briefing: '查看今日简报',
  personal_list_workbenches: '检索工作台',
  personal_query_workbench: '查询工作台数据',
  personal_consult_workbench: '委派工作台业务助手',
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
  personal_recall_history: '回溯历史记录',
};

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

function clip(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function formatTimestamp(now: Date): string {
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const hh = String(now.getHours()).padStart(2, '0');
  const min = String(now.getMinutes()).padStart(2, '0');
  return `${mm}-${dd} ${hh}:${min}`;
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
  if (tools.length === 0 && (TRIVIAL_PROMPT_RE.test(rawPrompt) || rawPrompt.length < 4)) {
    return null;
  }

  const cleanPrompt = clip(sanitizeText(rawPrompt), 68);
  const cleanReply = clip(sanitizeText(rawReply), 180);
  if (!cleanPrompt || !cleanReply) return null;

  const stamp = formatTimestamp(input.now ?? new Date());
  const actionTag = summarizeActions(tools);
  const prefix = actionTag ? `[${stamp} · ${actionTag}]` : `[${stamp}]`;
  return clip(`${prefix} ${cleanPrompt} → ${cleanReply}`, 280);
}
