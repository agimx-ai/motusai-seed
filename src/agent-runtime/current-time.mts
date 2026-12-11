import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';

export const currentTimeToolName = 'get_current_time';

export const currentTimePrompt =
  '用户询问当前日期、时间、星期或时区时，如果提供 get_current_time 必须调用；未提供时只能使用当前可用的网络工具核实或说明无法核实，不得使用终端命令或模型知识代替。';

type CurrentTimeToolOptions = {
  now?: () => Date;
  timeZone?: () => string;
};

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function zonedTime(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const year = Number(values.year);
  const month = Number(values.month);
  const day = Number(values.day);
  const hour = Number(values.hour);
  const minute = Number(values.minute);
  const second = Number(values.second);
  const dayIndex = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  const weekdayNames = [
    { en_US: 'Sunday', zh_Hans: '星期日' },
    { en_US: 'Monday', zh_Hans: '星期一' },
    { en_US: 'Tuesday', zh_Hans: '星期二' },
    { en_US: 'Wednesday', zh_Hans: '星期三' },
    { en_US: 'Thursday', zh_Hans: '星期四' },
    { en_US: 'Friday', zh_Hans: '星期五' },
    { en_US: 'Saturday', zh_Hans: '星期六' },
  ] as const;
  const offsetMinutes = Math.round((Date.UTC(year, month - 1, day, hour, minute, second) - date.getTime()) / 60_000);
  const sign = offsetMinutes >= 0 ? '+' : '-';
  const absoluteOffset = Math.abs(offsetMinutes);
  const utcOffset = `${sign}${pad(Math.floor(absoluteOffset / 60))}:${pad(absoluteOffset % 60)}`;
  return {
    current_time: `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}${utcOffset}`,
    day_of_week: {
      iso_number: dayIndex === 0 ? 7 : dayIndex,
      ...weekdayNames[dayIndex]!,
    },
    time_zone: timeZone,
    utc_offset: utcOffset,
    utc_time: date.toISOString(),
  };
}

export function createCurrentTimeTool(options: CurrentTimeToolOptions = {}) {
  return defineTool({
    name: currentTimeToolName,
    label: 'Read current time',
    description:
      '获取设备当前时间、星期、IANA 时区、UTC 偏移和 UTC 时间。用户询问当前日期、星期、时间、时区或相对日期时必须使用此工具，不要使用 Shell 命令或自行推测。',
    promptSnippet: '需要准确的当前日期、星期、时间或时区时，调用 get_current_time；不要根据模型知识猜测当前时间。',
    parameters: Type.Object({}, { additionalProperties: false }),
    executionMode: 'sequential',
    execute: async () => {
      const date = (options.now || (() => new Date()))();
      const timeZone = (options.timeZone || (() => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'))();
      const result = zonedTime(date, timeZone);
      return {
        content: [{ type: 'text' as const, text: JSON.stringify(result, null, 2) }],
        details: result,
      };
    },
  });
}
