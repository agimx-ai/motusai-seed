import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { MarkdownContent } from '@motus-ai/seed-sdk/react';

export function Message({
  from,
  children,
  className = '',
}: {
  from: 'user' | 'assistant' | 'system';
  children: ReactNode;
  className?: string;
}) {
  const isUser = from === 'user';
  return (
    <div
      data-role={from}
      className={`group/message flex w-full flex-col gap-1.5 ${isUser ? 'items-end' : 'items-start'} ${className}`}
    >
      {children}
    </div>
  );
}

export function MessageContent({
  from,
  children,
  className = '',
}: {
  from: 'user' | 'assistant' | 'system';
  children: ReactNode;
  className?: string;
}) {
  if (from === 'user') {
    return (
      <div
        className={`max-w-[86%] select-text whitespace-pre-wrap break-words rounded-2xl rounded-br-sm bg-primary/10 px-3.5 py-2 text-[13px] leading-relaxed text-foreground ${className}`}
      >
        {children}
      </div>
    );
  }
  return (
    <div className={`flex w-full min-w-0 select-text flex-col gap-2 text-[13px] leading-[1.65] text-foreground ${className}`}>
      {children}
    </div>
  );
}

const LOCAL_BLOCKED_LINK_RE =
  /\[([^\]\n]+)\]\(\s*(?:<(?:file:\/\/|sandbox:)[^>\n]+>|(?:file:\/\/|sandbox:)[^)\s\n]+)(?:\s+"[^"]*")?\s*\)/gi;

/**
 * Replaces `file://` / `sandbox:` Markdown links (which Streamdown's URL sanitizer neutralizes
 * into `[blocked]`) with clean filename/label spans outside fenced code blocks.
 */
export function stripBlockedLocalFileLinks(markdown: string): string {
  if (!/(?:file:\/\/|sandbox:)/i.test(markdown)) return markdown;
  const parts = markdown.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part.replace(LOCAL_BLOCKED_LINK_RE, (_match, rawLabel: string) => {
        const label = rawLabel.trim();
        return label.includes('`') ? label : `\`${label}\``;
      });
    })
    .join('');
}

export function MessageResponse({
  children,
  streaming = false,
  className = '',
}: {
  children: string;
  streaming?: boolean;
  className?: string;
}) {
  if (!children.trim()) return null;
  const sanitized = stripBlockedLocalFileLinks(children);
  return (
    <div
      className={`w-full min-w-0 px-0.5 text-[13px] leading-[1.65] text-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-[11.5px] [&_p]:my-1.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-2.5 [&_ul]:my-1.5 [&_ul]:pl-4 ${className}`}
    >
      <MarkdownContent streaming={streaming}>{sanitized}</MarkdownContent>
    </div>
  );
}

export function formatCalendarTime(
  timestamp: number,
  locale?: string,
  now = Date.now(),
): { label: string; full: string } {
  const target = new Date(timestamp);
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const fallbackTime = `${pad2(target.getHours())}:${pad2(target.getMinutes())}`;
  try {
    const resolvedLocale = locale || undefined;
    const ref = new Date(now);
    const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const dayDiff = Math.round((startOfDay(ref) - startOfDay(target)) / 86_400_000);
    const time = new Intl.DateTimeFormat(resolvedLocale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(target);
    const full = new Intl.DateTimeFormat(resolvedLocale, {
      dateStyle: 'medium',
      timeStyle: 'medium',
      hour12: false,
    }).format(target);

    let label: string;
    if (dayDiff === 0) {
      label = time;
    } else if (dayDiff === 1) {
      const yesterday = new Intl.RelativeTimeFormat(resolvedLocale, { numeric: 'auto' })
        .format(-1, 'day')
        .replace(/^\p{Ll}/u, (c) => c.toLocaleUpperCase(resolvedLocale));
      label = `${yesterday} ${time}`;
    } else if (dayDiff >= 2 && dayDiff <= 6) {
      const weekday = new Intl.DateTimeFormat(resolvedLocale, { weekday: 'short' }).format(target);
      label = `${weekday} ${time}`;
    } else if (target.getFullYear() === ref.getFullYear()) {
      label = new Intl.DateTimeFormat(resolvedLocale, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(target);
    } else {
      label = new Intl.DateTimeFormat(resolvedLocale, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(target);
    }
    return { label, full };
  } catch {
    return { label: fallbackTime, full: target.toLocaleString() };
  }
}

export function MessageToolbar({
  from,
  timestamp,
  copyText,
  alwaysVisible = false,
  copyLabel,
  copiedLabel,
  locale,
}: {
  from: 'user' | 'assistant';
  timestamp?: number;
  copyText?: string;
  alwaysVisible?: boolean;
  copyLabel: string;
  copiedLabel: string;
  locale?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const validTimestamp = typeof timestamp === 'number' && Number.isFinite(timestamp) ? timestamp : undefined;
  const trimmedCopy = copyText?.trim() ?? '';
  const hasCopy = trimmedCopy.length > 0;
  if (validTimestamp === undefined && !hasCopy) return null;

  const formatted = validTimestamp !== undefined ? formatCalendarTime(validTimestamp, locale) : null;

  const handleCopy = async () => {
    if (!trimmedCopy) return;
    const textToCopy = copyText ?? trimmedCopy;
    try {
      if (typeof window.motusWindow?.copyText === 'function') {
        await window.motusWindow.copyText(textToCopy);
      } else if (typeof navigator.clipboard?.writeText === 'function') {
        await navigator.clipboard.writeText(textToCopy);
      } else {
        return;
      }
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1600);
    } catch {
      // Ignore clipboard write rejections in restricted environments.
    }
  };

  const copyButton = hasCopy ? (
    <button
      type="button"
      onClick={() => void handleCopy()}
      title={copied ? copiedLabel : copyLabel}
      aria-label={copied ? copiedLabel : copyLabel}
      className="inline-flex h-6 w-6 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none"
    >
      {copied ? <Check size={12} className="text-emerald-600 dark:text-emerald-400" /> : <Copy size={12} />}
    </button>
  ) : null;

  const timeLabel = formatted ? (
    <time
      dateTime={new Date(validTimestamp!).toISOString()}
      title={formatted.full}
      className="px-0.5 tabular-nums select-none"
    >
      {formatted.label}
    </time>
  ) : null;

  return (
    <div
      data-slot="message-toolbar"
      data-role={from}
      className={`flex flex-wrap items-center gap-1 text-[11px] leading-none text-muted-foreground/85 transition-opacity duration-150 ${
        from === 'user' ? 'justify-end' : 'justify-start px-0.5'
      } ${
        alwaysVisible
          ? 'opacity-80 hover:opacity-100 focus-within:opacity-100'
          : 'opacity-0 group-hover/message:opacity-100 group-focus-within/message:opacity-100'
      }`}
    >
      {from === 'user' ? (
        <>
          {timeLabel}
          {copyButton}
        </>
      ) : (
        <>
          {copyButton}
          {timeLabel}
        </>
      )}
    </div>
  );
}
