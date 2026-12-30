import { Viewer } from '@bytemd/react';
import type { BytemdPlugin } from 'bytemd';
import gfm from '@bytemd/plugin-gfm';
import frontmatter from '@bytemd/plugin-frontmatter';
import highlight from '@bytemd/plugin-highlight-ssr';
import { createElement } from 'react';
import { themes, highlights } from './theme-styles.mjs';

export type Theme = string;
export const defaultMarkdownTheme = 'smartblue';
export const markdownThemeIds = Object.freeze(Object.keys(themes));
export const remarkRehype = { allowDangerousHtml: false };

export function isTheme(value: unknown): value is Theme {
  return typeof value === 'string' && Object.hasOwn(themes, value);
}

export function markdownSurface(dark: boolean) {
  return dark ? { paper: '#2f2f2f', ink: '#dddddd' } : { paper: '#ffffff', ink: '#252933' };
}

export function articleStyles(theme: Theme, dark: boolean): string {
  if (!isTheme(theme)) throw new Error('Unknown article theme');
  const preset = themes[theme];
  const palette = theme === 'cyanosis' && !dark ? 'github' : preset.highlight;
  return `${preset.style}\n${highlights[palette]}`;
}

// Embedded readers inherit host tokens across the shadow boundary.
const embeddedSurfaceStyles = `
  :host { color: var(--foreground, CanvasText); }
`;

const embeddedDarkStyles = `
  :host {
    color-scheme: dark;
    background-color: var(--background, var(--color-background, Canvas));
  }
  @layer reader-surface {
    :where(.markdown-body, .markdown-body *:not(.hljs, .hljs *, .seed-media-player, .seed-media-player *)) {
      color: inherit !important;
      -webkit-text-fill-color: currentColor !important;
      background-color: transparent !important;
      background-image: none !important;
      border-color: var(--border, #454545) !important;
      box-shadow: none !important;
      text-shadow: none !important;
    }
    :where(.markdown-body, .markdown-body *:not(.seed-media-player, .seed-media-player *))::before,
    :where(.markdown-body, .markdown-body *:not(.seed-media-player, .seed-media-player *))::after {
      color: inherit !important;
      background-color: transparent !important;
      background-image: none !important;
      border-color: var(--border, #454545) !important;
      box-shadow: none !important;
    }
    .markdown-body :where(h1, h2, h3, h4, h5, h6, a) {
      color: var(--color-info, #75a7ff) !important;
    }
    .markdown-body :where(blockquote, pre, th, :not(pre) > code) {
      background-color: var(--muted, var(--color-muted, #292929)) !important;
    }
    .markdown-body pre > code.hljs {
      color: var(--foreground, CanvasText) !important;
      background-color: transparent !important;
      background-image: none !important;
      text-shadow: none !important;
    }
  }
`;

export function embeddedArticleStyles(theme: Theme, dark: boolean): string {
  if (!dark) return `${articleStyles(theme, false)}\n${embeddedSurfaceStyles}`;
  if (!isTheme(theme)) throw new Error('Unknown article theme');
  return `${themes[theme].style}\n${highlights['atom-one-dark']}\n${embeddedSurfaceStyles}\n${embeddedDarkStyles}`;
}

function createPlugin(factory: (() => BytemdPlugin) | { default: () => BytemdPlugin }) {
  return (typeof factory === 'function' ? factory : factory.default)();
}

export function markdownPlugins(plugin: BytemdPlugin, dark: boolean): BytemdPlugin[] {
  return [
    createPlugin(gfm),
    createPlugin(frontmatter),
    createPlugin(highlight),
    plugin,
    {
      viewerEffect: ({ markdownBody }) => {
        markdownBody.classList.toggle('__dark', dark);
      },
    },
  ];
}

type MarkdownNode = {
  type: string;
  url?: string;
  tagName?: string;
  data?: { hProperties?: Record<string, unknown> };
  properties?: Record<string, unknown>;
  children?: MarkdownNode[];
};

function walk(node: MarkdownNode, visit: (node: MarkdownNode) => void) {
  visit(node);
  node.children?.forEach((child) => walk(child, visit));
}

export function restrictedMarkdownMedia(
  images: ReadonlyMap<string, string>,
  videos?: ReadonlyMap<string, string>,
): BytemdPlugin {
  const approvedImages = new Set(images.values());
  const approvedVideos = new Set(videos?.values() ?? []);
  return {
    remark: (processor) => processor.use(() => (tree: unknown) => {
      walk(tree as MarkdownNode, (node) => {
        if (node.type === 'image' || node.type === 'definition') {
          const rawUrl = node.url ?? '';
          const videoUrl = node.type === 'image' ? videos?.get(rawUrl) : undefined;
          if (videoUrl) {
            node.url = videoUrl;
            return;
          }
          const url = images.get(rawUrl);
          if (url) node.url = url;
        }
      });
    }),
    rehype: (processor) => processor.use(() => (tree: unknown) => {
      walk(tree as MarkdownNode, (node) => {
        if (node.tagName === 'img') {
          const src = String(node.properties?.src ?? '');
          if (approvedVideos.has(src)) {
            const alt = typeof node.properties?.alt === 'string' ? node.properties.alt : '';
            node.tagName = 'video';
            node.properties = {
              src,
              controls: true,
              preload: 'none',
              playsInline: true,
              ...(alt ? { ariaLabel: alt } : {}),
            };
            node.children = [];
          } else if (approvedImages.has(src)) {
            node.properties = { ...node.properties, loading: 'lazy', decoding: 'async', referrerPolicy: 'no-referrer' };
          } else {
            node.tagName = 'span';
            node.properties = {};
            node.children = [];
          }
        } else if (node.tagName === 'video') {
          node.tagName = 'span';
          node.properties = {};
          node.children = [];
        }
        if (node.tagName === 'a' && node.properties) delete node.properties.href;
      });
    }),
  };
}

export function MarkdownRenderer({ markdown, plugins }: { markdown: string; plugins: BytemdPlugin[] }) {
  return createElement(Viewer, { value: markdown, plugins, remarkRehype });
}
