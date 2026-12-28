import { isDefaultMeetingTitle } from '../../../shared/meeting';

const ZH_WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'] as const;
const EN_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

export function formatMeetingDuration(ms: number, locale: string): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const isZh = locale.toLowerCase().startsWith('zh');

  if (hours > 0) {
    if (isZh) return minutes > 0 ? `${hours}小时${minutes}分` : `${hours}小时`;
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  if (minutes > 0) {
    if (isZh) return seconds > 0 ? `${minutes}分${seconds}秒` : `${minutes}分钟`;
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }
  return isZh ? `${seconds}秒` : `${seconds}s`;
}

export function formatMeetingListTime(
  iso: string,
  options: { includeDate: boolean; now?: Date },
): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  const hhmm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (!options.includeDate) return hhmm;

  const ref = options.now ?? new Date();
  const mmdd = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  if (date.getFullYear() !== ref.getFullYear()) {
    return `${date.getFullYear()}-${mmdd} ${hhmm}`;
  }
  return `${mmdd} ${hhmm}`;
}

export type MeetingListTitlePresentation = {
  text: string;
  isFallback: boolean;
};

export function formatMeetingListTitle(
  title: string | null | undefined,
  createdAt: string | null | undefined,
  locale: string,
  untitledLabel: string,
): MeetingListTitlePresentation {
  const trimmed = typeof title === 'string' ? title.trim() : '';
  if (!isDefaultMeetingTitle(trimmed)) {
    return { text: trimmed || untitledLabel, isFallback: false };
  }

  const isZh = locale.toLowerCase().startsWith('zh');
  const prefix = isZh ? '面聊记录' : 'Meeting';
  const hhmm = createdAt ? formatMeetingListTime(createdAt, { includeDate: false }) : '';
  if (!hhmm) {
    return { text: trimmed || untitledLabel, isFallback: true };
  }
  return { text: `${prefix} ${hhmm}`, isFallback: true };
}

export function formatMeetingDisplayTitle(
  title: string | null | undefined,
  createdAt: string | null | undefined,
  locale: string,
  labels: { today: string; yesterday: string; untitled: string },
  now: Date = new Date(),
): string {
  const trimmed = typeof title === 'string' ? title.trim() : '';
  if (!isDefaultMeetingTitle(trimmed)) {
    return trimmed || labels.untitled;
  }

  const date = createdAt ? new Date(createdAt) : null;
  if (!date || Number.isNaN(date.getTime())) {
    return trimmed || labels.untitled;
  }

  const isZh = locale.toLowerCase().startsWith('zh');
  const prefix = isZh ? '面聊记录' : 'Meeting';
  const pad = (n: number) => String(n).padStart(2, '0');
  const hhmm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / 86_400_000);

  if (diffDays <= 0) return `${prefix} ${labels.today} ${hhmm}`;
  if (diffDays === 1) return `${prefix} ${labels.yesterday} ${hhmm}`;

  const mmdd = `${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const weekday = isZh ? ZH_WEEKDAYS[date.getDay()] : EN_WEEKDAYS[date.getDay()];
  if (date.getFullYear() !== now.getFullYear()) {
    return `${prefix} ${date.getFullYear()}-${mmdd} ${weekday} ${hhmm}`;
  }
  return `${prefix} ${mmdd} ${weekday} ${hhmm}`;
}

export function resolveMeetingDayGroup(
  iso: string,
  locale: string,
  labels: { today: string; yesterday: string; earlier: string },
  now: Date = new Date(),
): { key: string; label: string } {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return { key: 'earlier', label: labels.earlier };
  }
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / 86_400_000);

  if (diffDays <= 0) return { key: 'today', label: labels.today };
  if (diffDays === 1) return { key: 'yesterday', label: labels.yesterday };

  const pad = (n: number) => String(n).padStart(2, '0');
  const key = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const isZh = locale.toLowerCase().startsWith('zh');
  const sameYear = date.getFullYear() === now.getFullYear();

  if (isZh) {
    const weekday = ZH_WEEKDAYS[date.getDay()];
    const md = `${date.getMonth() + 1}月${date.getDate()}日`;
    return {
      key,
      label: sameYear ? `${md} ${weekday}` : `${date.getFullYear()}年${md} ${weekday}`,
    };
  }

  const label = sameYear
    ? date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
    : date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  return { key, label };
}
