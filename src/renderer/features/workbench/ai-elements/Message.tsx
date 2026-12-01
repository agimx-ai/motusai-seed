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
  return (
    <div
      className={`w-full min-w-0 px-0.5 text-[13px] leading-[1.65] text-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-[11.5px] [&_p]:my-1.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-2.5 [&_ul]:my-1.5 [&_ul]:pl-4 ${className}`}
    >
      <MarkdownContent streaming={streaming}>{children}</MarkdownContent>
    </div>
  );
}

function formatMessageTime(timestamp: number, locale?: string): { short: string; full: string } {
  try {
    const resolvedLocale = locale || undefined;
    const short = new Intl.DateTimeFormat(resolvedLocale, {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(timestamp);
    const full = new Intl.DateTimeFormat(resolvedLocale, {
      dateStyle: 'medium',
      timeStyle: 'medium',
      hour12: false,
    }).format(timestamp);
    return { short, full };
  } catch {
    const d = new Date(timestamp);
    const short = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return { short, full: d.toLocaleString() };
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

  const formatted = validTimestamp !== undefined ? formatMessageTime(validTimestamp, locale) : null;

  const handleCopy = async () => {
    if (!trimmedCopy) return;
    try {
      await navigator.clipboard?.writeText(copyText ?? trimmedCopy);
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
      {formatted.short}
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
