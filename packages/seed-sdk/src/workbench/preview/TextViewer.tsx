import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { Check, Copy, WrapText } from 'lucide-react';
import { decodeTextSmart } from './detect.js';

export type TextViewerProps = {
  kind: 'markdown' | 'json' | 'code' | 'text';
  data: ArrayBuffer | Uint8Array;
  allowDownload?: boolean;
  locale?: string;
};

function sanitizeLinkHref(rawHref: string): string | null {
  try {
    const url = new URL(rawHref.trim());
    if (url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'mailto:') {
      return url.href;
    }
    return null;
  } catch {
    return null;
  }
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const tokenRe = /(`[^`]+`|\[[^\]]+\]\([^)]+\)|\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRe.exec(text)) !== null) {
    if (match.index > last) {
      parts.push(text.slice(last, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code
          key={keyIdx++}
          className="rounded bg-muted px-1.5 py-0.5 font-mono text-[12px] text-foreground"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(
        <strong key={keyIdx++} className="font-semibold text-foreground">
          {token.slice(2, -2)}
        </strong>,
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      parts.push(
        <em key={keyIdx++} className="italic">
          {token.slice(1, -1)}
        </em>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const href = sanitizeLinkHref(linkMatch[2]!);
        if (href) {
          parts.push(
            <a
              key={keyIdx++}
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline underline-offset-2 hover:opacity-80"
            >
              {linkMatch[1]}
            </a>,
          );
        } else {
          parts.push(linkMatch[1]);
        }
      } else {
        parts.push(token);
      }
    }
    last = match.index + token.length;
  }

  if (last < text.length) {
    parts.push(text.slice(last));
  }
  return parts;
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('-')) return false;
  return /^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed) || /^\|?\s*:?-{2,}:?\s*\|?$/.test(trimmed);
}

function MarkdownDocument({ source }: { source: string }) {
  const blocks = useMemo(() => {
    const lines = source.replace(/\r\n/g, '\n').split('\n');
    const nodes: ReactNode[] = [];
    let i = 0;
    let blockKey = 0;

    while (i < lines.length) {
      const line = lines[i]!;

      if (!line.trim()) {
        i += 1;
        continue;
      }

      if (line.trim().startsWith('```')) {
        const fenceLines: string[] = [];
        const lang = line.trim().slice(3).trim();
        i += 1;
        while (i < lines.length && !lines[i]!.trim().startsWith('```')) {
          fenceLines.push(lines[i]!);
          i += 1;
        }
        i += 1;
        nodes.push(
          <div key={blockKey++} className="my-3 overflow-hidden rounded-lg border border-border bg-muted/50">
            {lang && (
              <div className="border-b border-border/70 px-3 py-1 text-[11px] font-mono text-muted-foreground">
                {lang}
              </div>
            )}
            <pre className="overflow-x-auto p-3 font-mono text-xs leading-relaxed text-foreground">
              {fenceLines.join('\n')}
            </pre>
          </div>,
        );
        continue;
      }

      const headingMatch = /^(#{1,4})\s+(.+)$/.exec(line.trim());
      if (headingMatch) {
        const level = headingMatch[1]!.length;
        const headingText = headingMatch[2]!;
        const cls =
          level === 1
            ? 'mt-5 mb-2.5 text-xl font-semibold tracking-tight'
            : level === 2
              ? 'mt-4 mb-2 text-lg font-semibold tracking-tight border-b border-border/60 pb-1'
              : level === 3
                ? 'mt-3.5 mb-1.5 text-base font-semibold'
                : 'mt-3 mb-1 text-sm font-semibold';
        nodes.push(
          <div key={blockKey++} className={cls}>
            {renderInlineMarkdown(headingText)}
          </div>,
        );
        i += 1;
        continue;
      }

      if (/^([-*_]){3,}$/.test(line.trim())) {
        nodes.push(<hr key={blockKey++} className="my-4 border-border" />);
        i += 1;
        continue;
      }

      // GFM Table
      if (line.includes('|') && i + 1 < lines.length && isTableSeparatorLine(lines[i + 1]!)) {
        const headers = splitTableRow(line);
        i += 2;
        const bodyRows: string[][] = [];
        while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim()) {
          bodyRows.push(splitTableRow(lines[i]!));
          i += 1;
        }
        nodes.push(
          <div key={blockKey++} className="my-3 overflow-x-auto rounded-lg border border-border">
            <table className="w-full border-collapse text-xs">
              <thead className="bg-muted/60">
                <tr>
                  {headers.map((h, idx) => (
                    <th key={idx} className="border-b border-r last:border-r-0 border-border px-3 py-2 text-left font-semibold">
                      {renderInlineMarkdown(h)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {bodyRows.map((row, rIdx) => (
                  <tr key={rIdx} className="border-b last:border-b-0 border-border/70">
                    {headers.map((_, cIdx) => (
                      <td key={cIdx} className="border-r last:border-r-0 border-border/70 px-3 py-2 align-top">
                        {renderInlineMarkdown(row[cIdx] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>,
        );
        continue;
      }

      // Blockquote
      if (line.trimStart().startsWith('>')) {
        const quoteLines: string[] = [];
        while (i < lines.length && lines[i]!.trimStart().startsWith('>')) {
          quoteLines.push(lines[i]!.trimStart().replace(/^>\s?/, ''));
          i += 1;
        }
        nodes.push(
          <blockquote
            key={blockKey++}
            className="my-3 border-l-2 border-primary/50 pl-3.5 text-sm text-muted-foreground"
          >
            {quoteLines.map((q, qIdx) => (
              <p key={qIdx} className="leading-relaxed">
                {renderInlineMarkdown(q)}
              </p>
            ))}
          </blockquote>,
        );
        continue;
      }

      // Unordered list
      if (/^\s*[-*+]\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i]!)) {
          items.push(lines[i]!.replace(/^\s*[-*+]\s+/, ''));
          i += 1;
        }
        nodes.push(
          <ul key={blockKey++} className="my-2.5 list-disc space-y-1 pl-5 text-sm leading-relaxed">
            {items.map((item, idx) => (
              <li key={idx}>{renderInlineMarkdown(item)}</li>
            ))}
          </ul>,
        );
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const items: string[] = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i]!)) {
          items.push(lines[i]!.replace(/^\s*\d+\.\s+/, ''));
          i += 1;
        }
        nodes.push(
          <ol key={blockKey++} className="my-2.5 list-decimal space-y-1 pl-5 text-sm leading-relaxed">
            {items.map((item, idx) => (
              <li key={idx}>{renderInlineMarkdown(item)}</li>
            ))}
          </ol>,
        );
        continue;
      }

      const paraLines: string[] = [];
      while (
        i < lines.length &&
        lines[i]!.trim() &&
        !lines[i]!.trim().startsWith('```') &&
        !/^(#{1,4})\s+/.test(lines[i]!.trim()) &&
        !/^\s*[-*+]\s+/.test(lines[i]!) &&
        !/^\s*\d+\.\s+/.test(lines[i]!) &&
        !lines[i]!.trimStart().startsWith('>')
      ) {
        paraLines.push(lines[i]!);
        i += 1;
      }
      nodes.push(
        <p key={blockKey++} className="my-2 text-sm leading-relaxed text-foreground">
          {paraLines.map((p, pIdx) => (
            <Fragment key={pIdx}>
              {pIdx > 0 && ' '}
              {renderInlineMarkdown(p)}
            </Fragment>
          ))}
        </p>,
      );
    }

    return nodes;
  }, [source]);

  return (
    <div className="mx-auto max-w-3xl rounded-xl border border-border/70 bg-card px-7 py-6 shadow-xs">
      {blocks}
    </div>
  );
}

export function TextViewer({ kind, data, allowDownload = true, locale }: TextViewerProps) {
  const isZh = (locale ?? 'zh-CN').toLowerCase().startsWith('zh');
  const [wrap, setWrap] = useState(true);
  const [copied, setCopied] = useState(false);

  const decoded = useMemo(() => {
    const raw = decodeTextSmart(data);
    if (kind === 'json') {
      try {
        return JSON.stringify(JSON.parse(raw), null, 2);
      } catch {
        return raw;
      }
    }
    return raw;
  }, [data, kind]);

  const lines = useMemo(() => decoded.split(/\r\n|\n/), [decoded]);

  const handleCopy = async () => {
    if (!allowDownload || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(decoded);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  if (kind === 'markdown') {
    return (
      <div
        data-slot="markdown-preview"
        className="h-full w-full overflow-auto bg-muted/35 px-5 py-6 dark:bg-muted/15"
      >
        <MarkdownDocument source={decoded} />
      </div>
    );
  }

  return (
    <div data-slot="text-preview" className="flex h-full w-full flex-col overflow-hidden bg-background">
      <div className="flex shrink-0 items-center justify-between border-b border-border bg-muted/30 px-3 py-1.5 text-xs text-muted-foreground">
        <span>{isZh ? `共 ${lines.length} 行` : `${lines.length} lines`}</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setWrap((prev) => !prev)}
            className={`inline-flex items-center gap-1 rounded px-2 py-1 text-xs transition-colors ${
              wrap ? 'bg-accent text-foreground' : 'hover:bg-accent/60'
            }`}
          >
            <WrapText className="h-3.5 w-3.5" />
            <span>{isZh ? '自动换行' : 'Wrap'}</span>
          </button>
          {allowDownload && (
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-accent/60"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? (isZh ? '已复制' : 'Copied') : isZh ? '复制' : 'Copy'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-auto p-3 font-mono text-xs leading-6 text-foreground">
        <table className="w-full border-collapse">
          <tbody>
            {lines.slice(0, 5000).map((line, idx) => (
              <tr key={idx} className="hover:bg-muted/35">
                <td className="w-12 select-none pr-3 text-right align-top text-[11px] text-muted-foreground/65">
                  {idx + 1}
                </td>
                <td className={wrap ? 'whitespace-pre-wrap break-all' : 'whitespace-pre'}>
                  {line || ' '}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
