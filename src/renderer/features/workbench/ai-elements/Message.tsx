import { Check, Copy, Download, RotateCw } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ImagePreview, MarkdownContent, Tooltip, type MarkdownImage } from '@motus-ai/seed-sdk/react';

export type ToolImageResource = {
  data: string;
  mime_type: string;
  size: number;
  name?: string;
};

export type ToolImageLoader = (uri: string, signal: AbortSignal) => Promise<ToolImageResource>;

const TOOL_IMAGE_PROTOCOL = 'motusai-tool-image';
const TOOL_IMAGE_PROTOCOLS = [TOOL_IMAGE_PROTOCOL] as const;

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

function WorkbenchInlineToolImage({
  image,
  loadImage,
}: {
  image: MarkdownImage;
  loadImage: ToolImageLoader;
}) {
  const { t } = useTranslation();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  const [attempt, setAttempt] = useState(0);
  const [url, setUrl] = useState('');
  const [failed, setFailed] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [filename, setFilename] = useState('image.png');
  const label = image.alt?.trim() || t('workbench.toolImage.defaultAlt', '工具图片');

  useEffect(() => {
    if (visible || !anchorRef.current || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(anchorRef.current);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    const controller = new AbortController();
    setUrl('');
    setFailed(false);
    setPreviewOpen(false);
    void loadImage(image.src, controller.signal)
      .then((resource) => {
        if (controller.signal.aborted) return;
        const mime = resource.mime_type || 'image/png';
        setUrl(`data:${mime};base64,${resource.data}`);
        setFilename(resource.name || `tool-image.${mime.split('/')[1] || 'png'}`);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [attempt, image.src, loadImage, visible]);

  return (
    <span
      ref={anchorRef}
      data-slot="workbench-inline-tool-image"
      className="group/toolimg relative my-1.5 inline-flex max-w-full overflow-hidden rounded-[12px] border border-black/[0.08] bg-black/[0.018] align-top dark:border-white/[0.09] dark:bg-white/[0.03]"
    >
      {url && !failed ? (
        <>
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              setPreviewOpen(true);
            }}
            aria-label={t('workbench.toolImage.previewAria', {
              name: label,
              defaultValue: `预览 ${label}`,
            })}
            className="block max-w-full cursor-zoom-in focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/40"
          >
            <img
              src={url}
              alt={label}
              title={image.title || label}
              onError={() => setFailed(true)}
              decoding="async"
              className="block max-h-[280px] max-w-full object-contain"
            />
          </button>
          <Tooltip content={t('workbench.toolImage.download', '下载图片')} side="top">
            <button
              type="button"
              aria-label={t('workbench.toolImage.download', '下载图片')}
              onClick={(event) => {
                event.stopPropagation();
                const link = document.createElement('a');
                link.href = url;
                link.download = filename;
                link.click();
              }}
              className="absolute top-1.5 right-1.5 grid size-7 cursor-pointer place-items-center rounded-[8px] border border-black/[0.08] bg-white/90 text-black/65 opacity-0 shadow-[0_1px_2px_rgba(0,0,0,0.06)] backdrop-blur-xs transition-opacity hover:bg-white hover:text-black/90 group-hover/toolimg:opacity-100 focus-visible:opacity-100 focus-visible:outline-none dark:border-white/[0.12] dark:bg-[#1e1f22]/90 dark:text-white/75 dark:hover:text-white"
            >
              <Download size={13.5} strokeWidth={1.75} />
            </button>
          </Tooltip>
          {previewOpen && (
            <ImagePreview
              images={[{ src: url, alt: label }]}
              initialIndex={0}
              title={label}
              labels={{
                close: t('workbench.attachment.closePreviewAria', '关闭预览'),
                previous: t('experienceTips.imagePreview.previous', '上一张图片'),
                next: t('experienceTips.imagePreview.next', '下一张图片'),
                loadFailed: t('workbench.attachment.imageLoadFailed', '无法加载图片预览'),
              }}
              onClose={() => setPreviewOpen(false)}
            />
          )}
        </>
      ) : (
        <span
          role="status"
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11.5px] text-black/50 dark:text-white/50"
        >
          <span>
            {failed
              ? t('workbench.toolImage.unavailable', '工具图片不可用')
              : t('workbench.toolImage.loading', '正在加载图片…')}
          </span>
          {failed && (
            <button
              type="button"
              aria-label={t('workbench.toolImage.retry', '重试')}
              onClick={(event) => {
                event.stopPropagation();
                setAttempt((prev) => prev + 1);
              }}
              className="grid size-5 cursor-pointer place-items-center rounded text-black/55 hover:bg-black/[0.06] hover:text-black/85 dark:text-white/60 dark:hover:bg-white/[0.08] dark:hover:text-white/90"
            >
              <RotateCw size={12} strokeWidth={1.85} />
            </button>
          )}
        </span>
      )}
    </span>
  );
}

export function MessageResponse({
  children,
  streaming = false,
  className = '',
  loadToolImage,
}: {
  children: string;
  streaming?: boolean;
  className?: string;
  loadToolImage?: ToolImageLoader;
}) {
  const renderImage = useCallback(
    (image: MarkdownImage) => {
      if (loadToolImage && image.src.startsWith(`${TOOL_IMAGE_PROTOCOL}:`)) {
        return <WorkbenchInlineToolImage image={image} loadImage={loadToolImage} />;
      }
      return <span>{image.alt || ''}</span>;
    },
    [loadToolImage],
  );

  if (!children.trim()) return null;
  const sanitized = stripBlockedLocalFileLinks(children);
  return (
    <div
      className={`w-full min-w-0 px-0.5 text-[13px] leading-[1.65] text-foreground [&_code]:rounded [&_code]:bg-muted [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:text-[11.5px] [&_p]:my-1.5 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0 [&_pre]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-muted [&_pre]:p-2.5 [&_ul]:my-1.5 [&_ul]:pl-4 ${className}`}
    >
      <MarkdownContent
        streaming={streaming}
        {...(loadToolImage ? { renderImage, imageProtocols: TOOL_IMAGE_PROTOCOLS } : {})}
      >
        {sanitized}
      </MarkdownContent>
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
  copyHtml,
  alwaysVisible = false,
  copyLabel,
  copiedLabel,
  locale,
}: {
  from: 'user' | 'assistant';
  timestamp?: number;
  copyText?: string;
  copyHtml?: string;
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
    const htmlToCopy = copyHtml?.trim() ? copyHtml : undefined;
    try {
      if (typeof window.motusWindow?.copyText === 'function') {
        if (htmlToCopy) {
          await window.motusWindow.copyText(textToCopy, htmlToCopy);
        } else {
          await window.motusWindow.copyText(textToCopy);
        }
      } else if (htmlToCopy && typeof navigator.clipboard?.write === 'function' && typeof ClipboardItem !== 'undefined') {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({
              'text/plain': new Blob([textToCopy], { type: 'text/plain' }),
              'text/html': new Blob([htmlToCopy], { type: 'text/html' }),
            }),
          ]);
        } catch {
          if (typeof navigator.clipboard?.writeText === 'function') {
            await navigator.clipboard.writeText(textToCopy);
          } else {
            return;
          }
        }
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
