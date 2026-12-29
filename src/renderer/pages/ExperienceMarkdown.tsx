import { useCallback, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { ImagePreview, type ImagePreviewImage } from '@motus-ai/seed-sdk/react';
import {
  MarkdownRenderer,
  defaultMarkdownTheme,
  embeddedArticleStyles,
  isTheme,
  markdownPlugins,
  restrictedMarkdownMedia,
} from '@motus-ai/seed-sdk/reader';
import type { ExperienceTipArticle } from '../../shared/experience-tips';
import type { ExperienceTocItem } from '../components/ExperienceArticleToc';

const wordSegmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
const wordsPerMinute = 200;

export function ExperienceMarkdown({ article, dark, onReadingMinutes, onImageError, onHeadingsChange }: {
  article: ExperienceTipArticle;
  dark: boolean;
  onReadingMinutes: (minutes: number) => void;
  onImageError: () => void;
  onHeadingsChange?: (headings: ExperienceTocItem[]) => void;
}) {
  const { t } = useTranslation();
  const [root, setRoot] = useState<ShadowRoot>();
  const [preview, setPreview] = useState<{ articleId: string; slides: ImagePreviewImage[]; index: number }>();
  const attachRoot = useCallback((host: HTMLDivElement | null) => {
    if (host) setRoot(host.shadowRoot ?? host.attachShadow({ mode: 'open' }));
  }, []);
  const theme = isTheme(article.theme) ? article.theme : defaultMarkdownTheme;
  const plugins = useMemo(() => {
    const images = new Map<string, string>();
    const videos = new Map<string, string>();
    for (const { id, url, mime_type } of article.images) {
      if (mime_type?.startsWith('video/')) {
        videos.set('experience-video:' + id, url);
      } else {
        images.set('experience-image:' + id, url);
      }
    }
    return markdownPlugins({
      ...restrictedMarkdownMedia(images, videos),
      viewerEffect: ({ markdownBody }) => {
        const tableScrollers = Array.from(markdownBody.querySelectorAll('table'), (table) => {
          const scroller = table.ownerDocument.createElement('div');
          scroller.className = 'experience-table-scroll';
          table.before(scroller);
          scroller.append(table);
          return scroller;
        });
        let words = 0;
        const text = markdownBody.innerText ?? markdownBody.textContent ?? '';
        for (const line of text.split('\n')) {
          for (const segment of wordSegmenter.segment(line)) {
            if (segment.isWordLike) words++;
          }
        }
        onReadingMinutes(Math.ceil(words / wordsPerMinute));

        const headings: ExperienceTocItem[] = [];
        Array.from(markdownBody.querySelectorAll<HTMLElement>('h1, h2, h3, h4')).forEach((heading, index) => {
          const label = (heading.innerText ?? heading.textContent ?? '').trim();
          if (!label) return;
          const depth = Number(heading.tagName[1]);
          headings.push({
            id: `experience-heading-${index}`,
            label,
            depth: Number.isFinite(depth) ? depth : 2,
            element: heading,
          });
        });
        onHeadingsChange?.(headings);

        const approvedUrls = new Set(images.values());
        const previewable = Array.from(markdownBody.querySelectorAll('img')).filter((image) =>
          approvedUrls.has(image.getAttribute('src') ?? ''),
        );
        const open = (event: MouseEvent | KeyboardEvent) => {
          const image = event.target;
          if (!(image instanceof HTMLImageElement) || !previewable.includes(image)) return;
          if (event instanceof KeyboardEvent && (event.repeat || (event.key !== 'Enter' && event.key !== ' '))) return;
          if (image.complete && !image.naturalWidth) return;
          event.preventDefault();
          image.focus({ preventScroll: true });
          const gallery = previewable.filter((item) => !item.complete || item.naturalWidth > 0);
          setPreview({
            articleId: article.id,
            slides: gallery.map(({ src, alt }) => ({ src, alt })),
            index: gallery.indexOf(image),
          });
        };
        for (const image of previewable) {
          image.tabIndex = 0;
          image.setAttribute('role', 'button');
          image.setAttribute('aria-haspopup', 'dialog');
          image.setAttribute('aria-label', image.alt
            ? t('experienceTips.imagePreview.openNamed', { name: image.alt })
            : t('experienceTips.imagePreview.open'));
        }
        markdownBody.addEventListener('click', open);
        markdownBody.addEventListener('keydown', open);
        return () => {
          onHeadingsChange?.([]);
          for (const scroller of tableScrollers) scroller.replaceWith(...scroller.childNodes);
          markdownBody.removeEventListener('click', open);
          markdownBody.removeEventListener('keydown', open);
          for (const image of previewable) {
            image.removeAttribute('tabindex');
            image.removeAttribute('role');
            image.removeAttribute('aria-haspopup');
            image.removeAttribute('aria-label');
          }
        };
      },
    }, dark);
  }, [article.id, article.images, dark, onHeadingsChange, onReadingMinutes, t]);
  const body = useMemo(() => <MarkdownRenderer markdown={article.body} plugins={plugins} />, [article.body, plugins]);

  return (
    <div ref={attachRoot} className="experience-article-body">
      {root && createPortal(
        <>
          <style>{`
            :where(.markdown-body, .markdown-body *) { box-sizing: border-box; margin: 0; padding: 0; border: 0 solid; }
            :where(.markdown-body h1, .markdown-body h2, .markdown-body h3, .markdown-body h4, .markdown-body h5, .markdown-body h6) { font: inherit; scroll-margin-top: 1.5rem; }
            :where(.markdown-body img) { display: block; max-width: 100%; height: auto; }
            :where(.markdown-body video) { display: block; max-width: 100%; max-height: 65vh; border-radius: 10px; background: #000; margin-block: 0.75rem; }
            .markdown-body img[role="button"] { cursor: zoom-in; }
            .markdown-body img[role="button"]:focus-visible { outline: 2px solid var(--color-info, Highlight); outline-offset: 3px; }
            :where(.markdown-body ol) { list-style: decimal; padding-inline-start: 1.75rem; }
            :where(.markdown-body ul) { list-style: disc; padding-inline-start: 1.75rem; }
            :where(.markdown-body .contains-task-list, .markdown-body .task-list-item) { list-style: none; }
            :where(.markdown-body .contains-task-list) { padding-inline-start: 0; }
            :where(.markdown-body table) { border-collapse: collapse; }
            ${embeddedArticleStyles(theme, dark)}
            .markdown-body { max-inline-size: 100%; margin-inline: 0; padding-inline: 0; padding-block-end: 0; overflow-wrap: anywhere; }
            .markdown-body > :first-child { margin-top: 0; padding-top: 0; }
            .markdown-body pre, .experience-table-scroll { overflow-x: auto; }
          `}</style>
          <div onErrorCapture={onImageError}>
            {body}
          </div>
        </>,
        root,
      )}
      {preview?.articleId === article.id && (
        <ImagePreview
          images={preview.slides}
          initialIndex={preview.index}
          title={t('experienceTips.imagePreview.title')}
          labels={{
            close: t('experienceTips.imagePreview.close'),
            previous: t('experienceTips.imagePreview.previous'),
            next: t('experienceTips.imagePreview.next'),
            loadFailed: t('experienceTips.imagePreview.loadFailed'),
          }}
          onClose={() => setPreview(undefined)}
        />
      )}
    </div>
  );
}
