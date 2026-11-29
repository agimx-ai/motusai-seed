import type { ReactNode } from 'react';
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
      className={`flex w-full flex-col gap-2 ${isUser ? 'items-end' : 'items-start'} ${className}`}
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
