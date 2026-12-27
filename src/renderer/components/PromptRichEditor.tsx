import Document from '@tiptap/extension-document';
import HardBreak from '@tiptap/extension-hard-break';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { UndoRedo } from '@tiptap/extensions';
import { Extension, mergeAttributes, Node, type JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState as PmEditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { EditorContent, useEditor } from '@tiptap/react';
import { Database, FileText, LayoutGrid, User } from 'lucide-react';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import {
  formatInlineEntityToken,
  MENTION_BOUNDARY_RE,
  parseInlineDatasetHtml,
  parseInlineEntityKind,
  parseInlinePromptTokens,
  type InlinePromptEntity,
} from '../features/workbench/workbench-mentions';
import { needsVoiceWordSpace } from '../features/workbench/use-workbench-voice';

export type PromptRichMentionMatch = {
  from: number;
  to: number;
  query: string;
};

export type PromptRichEditorHandle = {
  focus: (position?: 'start' | 'end' | number) => void;
  blur: () => void;
  getElement: () => HTMLDivElement | null;
  insertInlineEntity: (
    entity: InlinePromptEntity,
    replaceRange?: { from: number; to: number } | null,
  ) => void;
  insertText: (text: string) => void;
  insertVoiceText: (text: string) => string | null;
};

export type PromptRichEditorProps = {
  value: string;
  onChange: (value: string) => void;
  onMentionMatch?: (match: PromptRichMentionMatch | null) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  getEntityTooltip?: (kind: InlinePromptEntity['kind'], id: string) => string | undefined;
  voiceInterimText?: string;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  dataSlot?: string;
};

type VoiceInterimState = {
  from: number;
  to: number;
} | null;

type VoiceInterimMeta =
  | { type: 'set'; range: VoiceInterimState }
  | { type: 'clear' };

const VOICE_INTERIM_PLUGIN_KEY = new PluginKey<VoiceInterimState>('seedVoiceInterim');

function createVoiceInterimExtension() {
  return Extension.create({
    name: 'voiceInterim',
    addProseMirrorPlugins() {
      return [
        new Plugin<VoiceInterimState>({
          key: VOICE_INTERIM_PLUGIN_KEY,
          state: {
            init: () => null,
            apply(tr, prev) {
              const meta = tr.getMeta(VOICE_INTERIM_PLUGIN_KEY) as VoiceInterimMeta | undefined;
              if (meta?.type === 'set') return meta.range;
              if (meta?.type === 'clear') return null;
              if (tr.docChanged) return null;
              return prev;
            },
          },
          props: {
            decorations(state) {
              const range = VOICE_INTERIM_PLUGIN_KEY.getState(state);
              if (!range || range.to <= range.from) return DecorationSet.empty;
              const docMax = state.doc.content.size;
              const from = Math.max(0, Math.min(docMax, range.from));
              const to = Math.max(from, Math.min(docMax, range.to));
              if (to <= from) return DecorationSet.empty;
              return DecorationSet.create(state.doc, [
                Decoration.inline(from, to, {
                  'data-slot': 'voice-interim',
                  'aria-live': 'polite',
                  class:
                    'text-black/58 underline decoration-dotted decoration-black/25 underline-offset-4 dark:text-white/62 dark:decoration-white/28',
                }),
              ]);
            },
          },
        }),
      ];
    },
  });
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function createDatabaseSvgElement(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const ellipse = document.createElementNS(SVG_NS, 'ellipse');
  ellipse.setAttribute('cx', '12');
  ellipse.setAttribute('cy', '5');
  ellipse.setAttribute('rx', '9');
  ellipse.setAttribute('ry', '3');

  const body = document.createElementNS(SVG_NS, 'path');
  body.setAttribute('d', 'M3 5V19A9 3 0 0 0 21 19V5');

  const divider = document.createElementNS(SVG_NS, 'path');
  divider.setAttribute('d', 'M3 12A9 3 0 0 0 21 12');

  svg.append(ellipse, body, divider);
  return svg;
}

function createWorkbenchSvgElement(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const rects: Array<[string, string]> = [
    ['3', '3'],
    ['14', '3'],
    ['14', '14'],
    ['3', '14'],
  ];
  for (const [x, y] of rects) {
    const rect = document.createElementNS(SVG_NS, 'rect');
    rect.setAttribute('width', '7');
    rect.setAttribute('height', '7');
    rect.setAttribute('x', x);
    rect.setAttribute('y', y);
    rect.setAttribute('rx', '1');
    svg.appendChild(rect);
  }
  return svg;
}

function createUserSvgElement(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const circle = document.createElementNS(SVG_NS, 'circle');
  circle.setAttribute('cx', '12');
  circle.setAttribute('cy', '8');
  circle.setAttribute('r', '4');

  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M20 21a8 8 0 0 0-16 0');

  svg.append(circle, path);
  return svg;
}

function createResourceSvgElement(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '13');
  svg.setAttribute('height', '13');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const docPath = document.createElementNS(SVG_NS, 'path');
  docPath.setAttribute('d', 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z');
  const foldPath = document.createElementNS(SVG_NS, 'path');
  foldPath.setAttribute('d', 'M14 2v4a2 2 0 0 0 2 2h4');
  const line1 = document.createElementNS(SVG_NS, 'path');
  line1.setAttribute('d', 'M8 13h8');
  const line2 = document.createElementNS(SVG_NS, 'path');
  line2.setAttribute('d', 'M8 17h5');

  svg.append(docPath, foldPath, line1, line2);
  return svg;
}

function createInlineEntityExtension(
  getEntityTooltipRef: { current?: (kind: InlinePromptEntity['kind'], id: string) => string | undefined },
) {
  return Node.create({
    name: 'inlineEntity',
    group: 'inline',
    inline: true,
    atom: true,
    selectable: true,

    addAttributes() {
      return {
        kind: { default: 'dataset' },
        id: { default: '' },
        label: { default: '' },
      };
    },

    parseHTML() {
      return [
        {
          tag: 'span[data-inline-entity]',
          getAttrs: (element) => {
            if (!(element instanceof HTMLElement)) return false;
            const kind = parseInlineEntityKind(element.getAttribute('data-inline-entity'));
            const id = element.getAttribute('data-entity-id') ?? '';
            const label = element.getAttribute('data-entity-label') ?? element.textContent ?? '';
            return id ? { kind, id, label } : false;
          },
        },
      ];
    },

    renderHTML({ HTMLAttributes }) {
      const id = typeof HTMLAttributes.id === 'string' ? HTMLAttributes.id : '';
      const label = typeof HTMLAttributes.label === 'string' ? HTMLAttributes.label : '';
      const kind = parseInlineEntityKind(
        typeof HTMLAttributes.kind === 'string' ? HTMLAttributes.kind : undefined,
      );
      return [
        'span',
        mergeAttributes({
          'data-inline-entity': kind,
          'data-entity-id': id,
          'data-entity-label': label,
          contenteditable: 'false',
        }),
        label,
      ];
    },

    renderText({ node }) {
      const kind = parseInlineEntityKind(typeof node.attrs.kind === 'string' ? node.attrs.kind : undefined);
      return formatInlineEntityToken(kind, String(node.attrs.id ?? ''), String(node.attrs.label ?? ''));
    },

    addKeyboardShortcuts() {
      const nodeName = this.name;
      return {
        Backspace: ({ editor }) => {
          const { state } = editor;
          const { selection } = state;
          if (!selection.empty) return false;
          const { $from } = selection;
          const before = $from.nodeBefore;
          if (before?.type.name === nodeName) {
            return editor.commands.deleteRange({
              from: $from.pos - before.nodeSize,
              to: $from.pos,
            });
          }
          return false;
        },
        Delete: ({ editor }) => {
          const { state } = editor;
          const { selection } = state;
          if (!selection.empty) return false;
          const { $from } = selection;
          const after = $from.nodeAfter;
          if (after?.type.name === nodeName) {
            return editor.commands.deleteRange({
              from: $from.pos,
              to: $from.pos + after.nodeSize,
            });
          }
          return false;
        },
      };
    },

    addNodeView() {
      return ({ node: initialNode }) => {
        const dom = document.createElement('span');
        const badge = document.createElement('span');
        badge.setAttribute('aria-hidden', 'true');

        const labelEl = document.createElement('span');
        labelEl.setAttribute('data-slot', 'inline-entity-label');

        dom.setAttribute('contenteditable', 'false');
        dom.append(badge, labelEl);

        let renderedKind: InlinePromptEntity['kind'] | null = null;
        const applyAttrs = (node: ProseMirrorNode) => {
          const kind = parseInlineEntityKind(
            typeof node.attrs.kind === 'string' ? node.attrs.kind : undefined,
          );
          const id = String(node.attrs.id ?? '');
          const label = String(node.attrs.label ?? '');
          if (renderedKind !== kind) {
            renderedKind = kind;
            badge.replaceChildren(
              kind === 'workbench'
                ? createWorkbenchSvgElement()
                : kind === 'user'
                  ? createUserSvgElement()
                  : kind === 'resource'
                    ? createResourceSvgElement()
                    : createDatabaseSvgElement(),
            );
            badge.className =
              'relative -top-[1px] -ml-[1px] mr-0.5 inline-flex align-middle shrink-0 items-center select-none';
            dom.className =
              kind === 'workbench'
                ? 'inline whitespace-normal break-words [overflow-wrap:anywhere] font-medium text-[#4f46e5] select-none dark:text-[#818cf8]'
                : kind === 'user'
                  ? 'inline whitespace-normal break-words [overflow-wrap:anywhere] font-medium text-emerald-700 select-none dark:text-emerald-400'
                  : kind === 'resource'
                    ? 'inline whitespace-normal break-words [overflow-wrap:anywhere] font-medium text-[#6d28d9] select-none dark:text-[#c4b5fd]'
                    : 'inline whitespace-normal break-words [overflow-wrap:anywhere] font-medium text-[#007aff] select-none dark:text-[#0a84ff]';
          }
          dom.setAttribute('data-inline-entity', kind);
          dom.setAttribute('data-entity-id', id);
          dom.setAttribute('data-entity-label', label);
          labelEl.textContent = label;
          const tip = getEntityTooltipRef.current?.(kind, id);
          if (tip) {
            dom.title = tip;
          } else {
            dom.removeAttribute('title');
          }
        };

        applyAttrs(initialNode);

        return {
          dom,
          update(updatedNode) {
            if (updatedNode.type !== initialNode.type) return false;
            applyAttrs(updatedNode);
            return true;
          },
          ignoreMutation: () => true,
        };
      };
    },
  });
}

function parseValueToDoc(value: string): JSONContent {
  const lines = value.split(/\r?\n/);
  const content: JSONContent[] = lines.map((line) => {
    const segments = parseInlinePromptTokens(line);
    const children: JSONContent[] = [];
    for (const seg of segments) {
      if (seg.type === 'text') {
        if (seg.text) {
          children.push({ type: 'text', text: seg.text });
        }
      } else {
        children.push({
          type: 'inlineEntity',
          attrs: {
            kind: seg.entity.kind,
            id: seg.entity.id,
            label: seg.entity.label,
          },
        });
      }
    }
    return children.length > 0 ? { type: 'paragraph', content: children } : { type: 'paragraph' };
  });
  return { type: 'doc', content };
}

function serializeParagraph(paragraph: ProseMirrorNode): string {
  let out = '';
  paragraph.forEach((child) => {
    if (child.isText) {
      out += child.text ?? '';
    } else if (child.type.name === 'hardBreak') {
      out += '\n';
    } else if (child.type.name === 'inlineEntity') {
      const kind = parseInlineEntityKind(typeof child.attrs.kind === 'string' ? child.attrs.kind : undefined);
      out += formatInlineEntityToken(kind, String(child.attrs.id ?? ''), String(child.attrs.label ?? ''));
    }
  });
  return out;
}

function serializeDocToValue(doc: ProseMirrorNode): string {
  const paragraphs: string[] = [];
  doc.forEach((child) => {
    paragraphs.push(serializeParagraph(child));
  });
  return paragraphs.join('\n');
}

function detectProseMirrorMention(state: PmEditorState): PromptRichMentionMatch | null {
  const { selection } = state;
  if (!selection.empty) return null;
  const { $from } = selection;
  if (!$from.parent.isTextblock) return null;

  const parentOffset = $from.parentOffset;
  const blockStart = $from.start();

  // Walk backwards across the text immediately before the caret within this paragraph.
  let offset = 0;
  let textRun = '';
  let textRunStart = parentOffset;

  for (let i = 0; i < $from.parent.childCount; i += 1) {
    const child = $from.parent.child(i);
    const childStart = offset;
    const childEnd = offset + child.nodeSize;

    if (childStart >= parentOffset) break;

    const sliceEnd = Math.min(parentOffset, childEnd);
    if (child.isText) {
      const piece = (child.text ?? '').slice(0, sliceEnd - childStart);
      if (textRun.length === 0) {
        textRunStart = childStart;
      }
      textRun += piece;
    } else {
      textRun = '';
      textRunStart = sliceEnd;
    }

    offset = childEnd;
  }

  const minLookback = Math.max(0, textRun.length - 48);
  for (let idx = textRun.length - 1; idx >= minLookback; idx -= 1) {
    const ch = textRun[idx]!;
    if (/\s/.test(ch)) {
      return null;
    }
    if (ch === '@') {
      if (idx > 0 && !MENTION_BOUNDARY_RE.test(textRun[idx - 1]!)) {
        return null;
      }
      return {
        from: blockStart + textRunStart + idx,
        to: blockStart + parentOffset,
        query: textRun.slice(idx + 1),
      };
    }
  }

  return null;
}

export function InlineDatasetBadge({
  kind = 'dataset',
  id,
  label,
  title,
  onDarkSurface = false,
}: {
  kind?: InlinePromptEntity['kind'];
  id?: string;
  label: string;
  title?: string;
  onDarkSurface?: boolean;
}) {
  const isWorkbench = kind === 'workbench';
  const isUser = kind === 'user';
  const isResource = kind === 'resource';
  return (
    <span
      data-inline-entity={kind}
      data-entity-id={id}
      data-entity-label={label}
      title={title}
      className={
        onDarkSurface
          ? 'inline whitespace-normal break-words [overflow-wrap:anywhere] font-medium text-white'
          : isWorkbench
            ? 'inline whitespace-normal break-words [overflow-wrap:anywhere] font-medium text-[#4f46e5] dark:text-[#818cf8]'
            : isUser
              ? 'inline whitespace-normal break-words [overflow-wrap:anywhere] font-medium text-emerald-700 dark:text-emerald-400'
              : isResource
                ? 'inline whitespace-normal break-words [overflow-wrap:anywhere] font-medium text-[#6d28d9] dark:text-[#c4b5fd]'
                : 'inline whitespace-normal break-words [overflow-wrap:anywhere] font-medium text-[#007aff] dark:text-[#0a84ff]'
      }
    >
      <span
        aria-hidden="true"
        className="relative -top-[1px] -ml-[1px] mr-0.5 inline-flex align-middle shrink-0 items-center select-none"
      >
        {isWorkbench ? (
          <LayoutGrid size={13} strokeWidth={2} />
        ) : isUser ? (
          <User size={13} strokeWidth={2} />
        ) : isResource ? (
          <FileText size={13} strokeWidth={2} />
        ) : (
          <Database size={13} strokeWidth={2} />
        )}
      </span>
      <span>{label}</span>
    </span>
  );
}

export const PromptRichEditor = forwardRef<PromptRichEditorHandle, PromptRichEditorProps>(
  function PromptRichEditor(
    {
      value,
      onChange,
      onMentionMatch,
      onKeyDown,
      getEntityTooltip,
      voiceInterimText = '',
      disabled = false,
      ariaLabel,
      className,
      dataSlot = 'prompt-rich-editor',
    },
    ref,
  ) {
    const onChangeRef = useRef(onChange);
    onChangeRef.current = onChange;
    const onMentionMatchRef = useRef(onMentionMatch);
    onMentionMatchRef.current = onMentionMatch;
    const onKeyDownRef = useRef(onKeyDown);
    onKeyDownRef.current = onKeyDown;
    const getEntityTooltipRef = useRef(getEntityTooltip);
    getEntityTooltipRef.current = getEntityTooltip;

    const lastEmittedValueRef = useRef(value);
    const suppressNextUpdateRef = useRef(false);

    const inlineEntityExtRef = useRef(createInlineEntityExtension(getEntityTooltipRef));
    const voiceInterimExtRef = useRef(createVoiceInterimExtension());

    const buildEditorProps = useCallback(
      () => ({
        attributes: {
          role: 'textbox',
          'aria-multiline': 'true',
          ...(ariaLabel ? { 'aria-label': ariaLabel } : {}),
          'data-slot': dataSlot,
          ...(className ? { class: className } : {}),
        },
        handleKeyDown: (_view: EditorView, event: KeyboardEvent) => {
          onKeyDownRef.current?.(event);
          return event.defaultPrevented;
        },
        handlePaste: (view: EditorView, event: ClipboardEvent) => {
          const files = event.clipboardData?.files;
          if (files && files.length > 0) {
            event.preventDefault();
            return true;
          }
          const plain = event.clipboardData?.getData('text/plain');
          const html = event.clipboardData?.getData('text/html');
          const hasPlainEntityTokens =
            typeof plain === 'string' && parseInlinePromptTokens(plain).some((seg) => seg.type === 'entity');
          const htmlTokens =
            !hasPlainEntityTokens && typeof html === 'string' && html.includes('data-inline-entity')
              ? parseInlineDatasetHtml(html)
              : null;
          const tokenizedText = htmlTokens ?? (typeof plain === 'string' ? plain : null);

          if (tokenizedText === null) {
            return false;
          }

          event.preventDefault();
          const normalized = tokenizedText.replace(/\r\n?/g, '\n');
          const lines = normalized.split('\n');
          const tr = view.state.tr;
          const { from, to } = view.state.selection;
          tr.delete(from, to);
          const hardBreakType = view.state.schema.nodes.hardBreak;
          const inlineEntityType = view.state.schema.nodes.inlineEntity;
          let cursor = from;
          lines.forEach((line, idx) => {
            if (idx > 0 && hardBreakType) {
              const br = hardBreakType.create();
              tr.insert(cursor, br);
              cursor += br.nodeSize;
            }
            if (!line) return;
            for (const seg of parseInlinePromptTokens(line)) {
              if (seg.type === 'text') {
                if (seg.text) {
                  tr.insertText(seg.text, cursor);
                  cursor += seg.text.length;
                }
              } else if (inlineEntityType) {
                const entityNode = inlineEntityType.create({
                  kind: seg.entity.kind,
                  id: seg.entity.id,
                  label: seg.entity.label,
                });
                tr.insert(cursor, entityNode);
                cursor += entityNode.nodeSize;
              }
            }
          });
          view.dispatch(tr.scrollIntoView());
          return true;
        },
      }),
      [ariaLabel, className, dataSlot],
    );

    const editor = useEditor({
      extensions: [
        Document,
        Paragraph,
        Text,
        HardBreak,
        UndoRedo,
        inlineEntityExtRef.current,
        voiceInterimExtRef.current,
      ],
      content: parseValueToDoc(value),
      editable: !disabled,
      immediatelyRender: true,
      editorProps: buildEditorProps(),
      onUpdate: ({ editor: currentEditor }) => {
        if (suppressNextUpdateRef.current) {
          suppressNextUpdateRef.current = false;
          return;
        }
        const serialized = serializeDocToValue(currentEditor.state.doc);
        lastEmittedValueRef.current = serialized;
        onChangeRef.current(serialized);
        onMentionMatchRef.current?.(detectProseMirrorMention(currentEditor.state));
      },
      onSelectionUpdate: ({ editor: currentEditor }) => {
        onMentionMatchRef.current?.(detectProseMirrorMention(currentEditor.state));
      },
    });

    // Keep editable and DOM className/aria-label synced without recreating the editor.
    useEffect(() => {
      if (!editor) return;
      editor.setEditable(!disabled);
    }, [disabled, editor]);

    useEffect(() => {
      if (!editor?.view) return;
      editor.setOptions({
        editorProps: buildEditorProps(),
      });
    }, [buildEditorProps, editor]);

    // Stream live voice interim text directly into the document as a real text range
    // (excluded from undo history) so the native caret always trails the latest character.
    useEffect(() => {
      if (!editor?.view) return;
      const { state } = editor;
      const existing = VOICE_INTERIM_PLUGIN_KEY.getState(state) ?? null;
      const clean = voiceInterimText.trim();

      if (!clean) {
        if (!existing) return;
        const docMax = state.doc.content.size;
        const from = Math.max(0, Math.min(docMax, existing.from));
        const to = Math.max(from, Math.min(docMax, existing.to));
        const tr = state.tr
          .delete(from, to)
          .setMeta('addToHistory', false)
          .setMeta(VOICE_INTERIM_PLUGIN_KEY, { type: 'clear' } satisfies VoiceInterimMeta)
          .scrollIntoView();
        editor.view.dispatch(tr);
        return;
      }

      const docMax = state.doc.content.size;
      const from = existing ? Math.max(0, Math.min(docMax, existing.from)) : state.selection.from;
      const to = existing ? Math.max(from, Math.min(docMax, existing.to)) : state.selection.to;
      const before = from > 1 ? state.doc.textBetween(Math.max(1, from - 2), from, '\n', ' ') : '';
      const after = to < docMax ? state.doc.textBetween(to, Math.min(docMax, to + 2), '\n', ' ') : '';
      const leadSpace = !before.endsWith(' ') && !before.endsWith('\n') && needsVoiceWordSpace(before, clean) ? ' ' : '';
      const trailSpace = !after.startsWith(' ') && !after.startsWith('\n') && needsVoiceWordSpace(clean, after) ? ' ' : '';
      const inserted = `${leadSpace}${clean}${trailSpace}`;
      if (existing && state.doc.textBetween(from, to, '\n', ' ') === inserted) {
        return;
      }
      const nextTo = from + inserted.length;
      const tr = state.tr
        .insertText(inserted, from, to)
        .setMeta('addToHistory', false)
        .setMeta(VOICE_INTERIM_PLUGIN_KEY, {
          type: 'set',
          range: { from, to: nextTo },
        } satisfies VoiceInterimMeta)
        .scrollIntoView();
      editor.view.dispatch(tr);
    }, [editor, voiceInterimText]);

    // Sync external value changes (draft switching, reset, voice dictation, Tab suggestion).
    useEffect(() => {
      if (!editor) return;
      if (value === lastEmittedValueRef.current) return;
      lastEmittedValueRef.current = value;
      suppressNextUpdateRef.current = true;
      editor.commands.setContent(parseValueToDoc(value), { emitUpdate: false });
      suppressNextUpdateRef.current = false;
    }, [editor, value]);

    useImperativeHandle(
      ref,
      () => ({
        focus: (position) => {
          editor?.commands.focus(position);
        },
        blur: () => {
          editor?.commands.blur();
        },
        getElement: () => (editor?.view?.dom as HTMLDivElement | null) ?? null,
        insertInlineEntity: (entity, replaceRange) => {
          if (!editor) return;
          const docSize = editor.state.doc.content.size;
          const from = replaceRange
            ? Math.max(0, Math.min(docSize, replaceRange.from))
            : editor.state.selection.from;
          const to = replaceRange
            ? Math.max(from, Math.min(docSize, replaceRange.to))
            : editor.state.selection.to;
          const nextChar =
            to < docSize ? editor.state.doc.textBetween(to, Math.min(docSize, to + 1), '\n') : '';
          const addSpace = nextChar !== ' ' && nextChar !== '\n';
          const content: JSONContent[] = [
            {
              type: 'inlineEntity',
              attrs: { kind: entity.kind, id: entity.id, label: entity.label },
            },
            ...(addSpace ? [{ type: 'text', text: ' ' }] : []),
          ];
          editor.chain().focus().insertContentAt({ from, to }, content).run();
        },
        insertText: (text) => {
          if (!editor || !text) return;
          editor.chain().focus().insertContent(text).run();
        },
        insertVoiceText: (text) => {
          const clean = text.trim();
          if (!editor?.view || !clean) return null;
          const { state } = editor;
          const existing = VOICE_INTERIM_PLUGIN_KEY.getState(state) ?? null;
          const docEnd = state.doc.content.size;
          const from = existing ? Math.max(0, Math.min(docEnd, existing.from)) : state.selection.from;
          const to = existing ? Math.max(from, Math.min(docEnd, existing.to)) : state.selection.to;
          const before = from > 1 ? state.doc.textBetween(Math.max(1, from - 2), from, '\n', ' ') : '';
          const after = to < docEnd ? state.doc.textBetween(to, Math.min(docEnd, to + 2), '\n', ' ') : '';
          const leadSpace = !before.endsWith(' ') && !before.endsWith('\n') && needsVoiceWordSpace(before, clean) ? ' ' : '';
          const trailSpace = !after.startsWith(' ') && !after.startsWith('\n') && needsVoiceWordSpace(clean, after) ? ' ' : '';
          const inserted = `${leadSpace}${clean}${trailSpace}`;
          const tr = state.tr
            .insertText(inserted, from, to)
            .setMeta(VOICE_INTERIM_PLUGIN_KEY, { type: 'clear' } satisfies VoiceInterimMeta)
            .scrollIntoView();
          editor.view.dispatch(tr);
          return serializeDocToValue(editor.state.doc);
        },
      }),
      [editor],
    );

    return <EditorContent editor={editor} />;
  },
);
