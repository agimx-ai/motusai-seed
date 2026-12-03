import type { WorkbenchBuildMode } from '../../../shared/agent-runtime';

export type ParsedWorkbenchSlashCommand = {
  modeOverride?: WorkbenchBuildMode;
  cleanText: string;
};

export type WorkbenchSlashCommandItem = {
  command: string;
  mode: Exclude<WorkbenchBuildMode, 'direct'>;
  labelKey: string;
  labelDefault: string;
  descKey: string;
  descDefault: string;
  keywords: readonly string[];
};

export const WORKBENCH_SLASH_COMMANDS: readonly WorkbenchSlashCommandItem[] = [
  {
    command: '/plan',
    mode: 'plan',
    labelKey: 'workbench.buildMode.plan',
    labelDefault: '先出方案',
    descKey: 'workbench.buildMode.planDesc',
    descDefault: '需求模糊时先提问理清要点，列出方案经你确认后再构建',
    keywords: ['/plan', 'plan', '方案', '计划', '规划'],
  },
];

/**
 * 解析消息开头的 `/plan` 指令，支持仅输入 `/plan` 或 `/plan <需求描述>`。
 */
export function parseWorkbenchSlashCommand(rawText: string): ParsedWorkbenchSlashCommand {
  const trimmed = rawText.trim();
  if (!trimmed.startsWith('/')) {
    return { cleanText: rawText };
  }

  const planMatch = /^\/plan(?:\s+([\s\S]*))?$/i.exec(trimmed);
  if (planMatch) {
    return {
      modeOverride: 'plan',
      cleanText: (planMatch[1] ?? '').trim(),
    };
  }

  return { cleanText: rawText };
}

/**
 * 匹配输入中的斜杠指令联想：
 * 仅当输入以 `/` 开头且尚未包含空白或换行时返回匹配结果；
 * 键入空格后（如 `/plan 做一个看板`）自动返回 `null` 以收起弹层。
 */
export function matchWorkbenchSlashQuery(rawText: string): {
  query: string;
  items: WorkbenchSlashCommandItem[];
} | null {
  const trimmedStart = rawText.replace(/^[ \t]+/, '');
  if (!trimmedStart.startsWith('/')) return null;
  if (/[\s\r\n]/.test(trimmedStart)) return null;
  const query = trimmedStart.toLowerCase();
  const needle = query.slice(1);
  const items = WORKBENCH_SLASH_COMMANDS.filter((item) => {
    if (!needle) return true;
    return (
      item.command.toLowerCase().includes(query) ||
      item.keywords.some((kw) => kw.toLowerCase().includes(needle))
    );
  });
  return { query, items };
}
