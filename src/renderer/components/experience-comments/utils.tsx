import type { Editor, JSONContent } from '@tiptap/core';
import TiptapMention from '@tiptap/extension-mention';
import type { EditorState } from '@tiptap/pm/state';
import { PluginKey } from '@tiptap/pm/state';
import { ReactRenderer } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import type { SuggestionKeyDownProps, SuggestionProps } from '@tiptap/suggestion';
import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import type {
  ExperienceCommentAuthor,
  ExperienceCommentDoc,
  ExperienceCommentItem,
  ExperienceCommentReactionSummary,
  ExperienceCommentReply,
} from '../../../shared/experience-tips';
import { UserAvatar } from '../UserAvatar';

export const COMMENT_EMOJIS = ['👍', '❤️', '🎉', '😄', '👀', '🚀'] as const;

export const COMMENT_MENU_ITEM = "rounded-md py-1 text-[13px] [&_svg:not([class*='size-'])]:size-3.5";

export const COMMENT_STARTER_KIT = StarterKit.configure({
  blockquote: false,
  codeBlock: false,
  heading: false,
  horizontalRule: false,
  link: false,
  underline: false,
});

export const commentMentionPluginKey = new PluginKey('experienceCommentMention');

export function isCommentMentionActive(state: EditorState): boolean {
  return Boolean((commentMentionPluginKey.getState(state) as { active?: boolean } | undefined)?.active);
}

const mentionableByEditor = new WeakMap<Editor, ExperienceCommentAuthor[]>();

export function setCommentMentionable(editor: Editor, members: ExperienceCommentAuthor[]) {
  mentionableByEditor.set(editor, members);
}

type MentionOption = {
  id: string;
  label: string;
  avatar_url?: string;
};

type MentionListHandle = {
  onKeyDown: (props: SuggestionKeyDownProps) => boolean;
};

const MentionList = forwardRef<MentionListHandle, SuggestionProps<MentionOption, MentionOption>>(
  ({ command, items }, ref) => {
    const [selected, setSelected] = useState(0);
    const listRef = useRef<HTMLDivElement>(null);
    const [prevItems, setPrevItems] = useState(items);
    if (prevItems !== items) {
      setPrevItems(items);
      setSelected(0);
    }

    useLayoutEffect(() => {
      const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>('[data-mention-item]');
      buttons?.[selected]?.scrollIntoView({ block: 'nearest' });
    }, [items, selected]);

    const select = (index: number) => {
      const item = items[index];
      if (item) command(item);
    };

    useImperativeHandle(ref, () => ({
      onKeyDown: ({ event }) => {
        if (!items.length) return false;
        if (event.key === 'ArrowUp') {
          setSelected((selected + items.length - 1) % items.length);
          return true;
        }
        if (event.key === 'ArrowDown') {
          setSelected((selected + 1) % items.length);
          return true;
        }
        const composing = event.isComposing || event.keyCode === 229;
        if ((event.key === 'Enter' && !composing) || event.key === 'Tab') {
          select(selected);
          return true;
        }
        return false;
      },
    }));

    if (!items.length) return null;

    return (
      <div
        ref={listRef}
        role="listbox"
        className="z-50 max-h-60 min-w-52 max-w-72 overflow-y-auto rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-md"
      >
        {items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="option"
            data-mention-item
            aria-selected={index === selected}
            className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors ${
              index === selected ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60'
            }`}
            onMouseDown={(event) => event.preventDefault()}
            onMouseEnter={() => setSelected(index)}
            onClick={() => select(index)}
          >
            <UserAvatar
              name={item.label}
              imageUrl={item.avatar_url}
              className="inline-flex size-6 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-[11px] font-medium text-muted-foreground"
            />
            <span className="truncate font-medium">{item.label}</span>
          </button>
        ))}
      </div>
    );
  },
);
MentionList.displayName = 'ExperienceCommentMentionList';

function renderMentionPopup() {
  let component: ReactRenderer<MentionListHandle, SuggestionProps<MentionOption, MentionOption>> | null = null;
  let popup: HTMLDivElement | null = null;

  const updatePosition = (clientRect?: (() => DOMRect | null) | null) => {
    if (!popup || !clientRect) return;
    const rect = clientRect();
    if (!rect) return;
    const left = Math.min(rect.left, Math.max(8, window.innerWidth - 240));
    const spaceBelow = window.innerHeight - rect.bottom;
    popup.style.left = `${left}px`;
    if (spaceBelow < 180 && rect.top > spaceBelow) {
      popup.style.top = '';
      popup.style.bottom = `${window.innerHeight - rect.top + 6}px`;
    } else {
      popup.style.bottom = '';
      popup.style.top = `${rect.bottom + 6}px`;
    }
  };

  return {
    onStart(props: SuggestionProps<MentionOption, MentionOption>) {
      component = new ReactRenderer(MentionList, { editor: props.editor, props });
      popup = document.createElement('div');
      popup.style.position = 'fixed';
      popup.style.zIndex = '60';
      popup.appendChild(component.element);
      document.body.appendChild(popup);
      updatePosition(props.clientRect);
    },
    onUpdate(props: SuggestionProps<MentionOption, MentionOption>) {
      component?.updateProps(props);
      updatePosition(props.clientRect);
    },
    onKeyDown(props: SuggestionKeyDownProps) {
      if (props.event.key === 'Escape') {
        popup?.remove();
        popup = null;
        return true;
      }
      return component?.ref?.onKeyDown(props) ?? false;
    },
    onExit() {
      popup?.remove();
      popup = null;
      component?.destroy();
      component = null;
    },
  };
}

export const COMMENT_MENTION = TiptapMention.configure({
  HTMLAttributes: { class: 'experience-comment-mention' },
  deleteTriggerWithBackspace: true,
  renderText: ({ node }) => `@${String(node.attrs.label ?? node.attrs.id ?? '')}`,
  suggestion: {
    char: '@',
    pluginKey: commentMentionPluginKey,
    items: ({ editor, query }) => {
      const normalized = query.trim().toLowerCase();
      return (mentionableByEditor.get(editor) ?? [])
        .filter((member) => !normalized || member.name.toLowerCase().includes(normalized))
        .slice(0, 6)
        .map((member) => ({
          id: member.id,
          label: member.name,
          ...(member.avatar_url ? { avatar_url: member.avatar_url } : {}),
        }));
    },
    render: renderMentionPopup,
  },
});

const TIME_UNITS: Array<[Intl.RelativeTimeFormatUnit, number]> = [
  ['year', 31_536_000],
  ['month', 2_592_000],
  ['week', 604_800],
  ['day', 86_400],
  ['hour', 3_600],
  ['minute', 60],
];

export function formatCommentTimeAgo(iso: string, locale: string, justNowLabel: string): string {
  const seconds = (new Date(iso).getTime() - Date.now()) / 1000;
  const format = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  const match = TIME_UNITS.find(([, size]) => Math.abs(seconds) >= size);
  return match ? format.format(Math.round(seconds / match[1]), match[0]) : justNowLabel;
}

export function toggleCommentReaction(
  reactions: ExperienceCommentReactionSummary[],
  emoji: string,
): ExperienceCommentReactionSummary[] {
  const existing = reactions.find((item) => item.emoji === emoji);
  if (!existing) return [...reactions, { emoji, count: 1, reacted: true }];
  return reactions
    .map((item) =>
      item.emoji === emoji
        ? { ...item, count: item.count + (item.reacted ? -1 : 1), reacted: !item.reacted }
        : item,
    )
    .filter((item) => item.count > 0);
}

export function createMentionDoc(author: ExperienceCommentAuthor): JSONContent {
  return {
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'mention', attrs: { id: author.id, label: author.name } },
          { type: 'text', text: ' ' },
        ],
      },
    ],
  };
}

export function createTempCommentId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

function mapCommentLevel<T extends ExperienceCommentReply>(
  list: T[],
  update: (comment: ExperienceCommentReply) => ExperienceCommentReply | null,
): T[] {
  return list.flatMap((comment) => {
    const next = update(comment);
    return next ? [{ ...comment, ...next }] : [];
  });
}

export function mapCommentThread(
  list: ExperienceCommentItem[],
  update: (comment: ExperienceCommentReply) => ExperienceCommentReply | null,
): ExperienceCommentItem[] {
  return mapCommentLevel(list, update).map((comment) => ({
    ...comment,
    replies: mapCommentLevel(comment.replies, update),
  }));
}

export function commentDocToPlainText(doc: ExperienceCommentDoc): string {
  const lines: string[] = [];
  const collectParagraph = (
    paragraph: Extract<ExperienceCommentDoc['content'][number], { type: 'paragraph' }>,
  ) => {
    if (!paragraph.content?.length) return '';
    return paragraph.content
      .map((node) => {
        if (node.type === 'hardBreak') return '\n';
        if (node.type === 'mention') return `@${node.attrs.label}`;
        return node.text;
      })
      .join('');
  };
  for (const block of doc.content) {
    if (block.type === 'paragraph') {
      lines.push(collectParagraph(block));
    } else {
      for (const item of block.content) {
        lines.push(item.content.map(collectParagraph).join('\n'));
      }
    }
  }
  return lines.join('\n').trim();
}

export function normalizeEditorCommentDoc(json: JSONContent): ExperienceCommentDoc | null {
  if (json.type !== 'doc' || !Array.isArray(json.content)) return null;
  type Paragraph = Extract<ExperienceCommentDoc['content'][number], { type: 'paragraph' }>;
  type Inline = NonNullable<Paragraph['content']>[number];
  type Block = ExperienceCommentDoc['content'][number];

  const normalizeInline = (node: JSONContent): Inline | null => {
    if (node.type === 'hardBreak') return { type: 'hardBreak' };
    if (node.type === 'mention' && typeof node.attrs?.id === 'string' && typeof node.attrs?.label === 'string') {
      const label = node.attrs.label.trim();
      if (!label) return null;
      return { type: 'mention', attrs: { id: node.attrs.id, label } };
    }
    if (node.type === 'text' && typeof node.text === 'string' && node.text.length > 0) {
      const allowedMarks: Array<{ type: 'bold' | 'italic' | 'strike' | 'code' }> = (node.marks ?? []).flatMap((mark) =>
        mark.type === 'bold' || mark.type === 'italic' || mark.type === 'strike' || mark.type === 'code'
          ? [{ type: mark.type }]
          : [],
      );
      return {
        type: 'text',
        text: node.text,
        ...(allowedMarks.length ? { marks: allowedMarks } : {}),
      };
    }
    return null;
  };

  const normalizeParagraph = (node: JSONContent): Paragraph => {
    const inline = (node.content ?? []).map(normalizeInline).filter((item): item is Inline => item !== null);
    return inline.length ? { type: 'paragraph', content: inline } : { type: 'paragraph' };
  };

  const blocks: Block[] = [];
  for (const node of json.content) {
    if (node.type === 'paragraph') {
      blocks.push(normalizeParagraph(node));
    } else if (node.type === 'bulletList' || node.type === 'orderedList') {
      const items = (node.content ?? [])
        .filter((child) => child.type === 'listItem' && Array.isArray(child.content))
        .map((child) => ({
          type: 'listItem' as const,
          content: (child.content ?? [])
            .filter((entry) => entry.type === 'paragraph')
            .map(normalizeParagraph),
        }))
        .filter((item) => item.content.length > 0);
      if (items.length) {
        if (node.type === 'bulletList') {
          blocks.push({ type: 'bulletList', content: items });
        } else {
          const start = typeof node.attrs?.start === 'number' && node.attrs.start > 0 ? node.attrs.start : undefined;
          blocks.push({ type: 'orderedList', ...(start ? { attrs: { start } } : {}), content: items });
        }
      }
    }
  }
  return blocks.length ? { type: 'doc', content: blocks } : null;
}
