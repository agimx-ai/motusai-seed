import Document from '@tiptap/extension-document';
import HardBreak from '@tiptap/extension-hard-break';
import Paragraph from '@tiptap/extension-paragraph';
import Text from '@tiptap/extension-text';
import { UndoRedo } from '@tiptap/extensions';
import { mergeAttributes, Node, type JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import type { EditorState as PmEditorState } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { EditorContent, useEditor } from '@tiptap/react';
import { Database } from 'lucide-react';
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
} from 'react';
import {
  formatInlineDatasetToken,
  MENTION_BOUNDARY_RE,
  parseInlineDatasetHtml,
  parseInlineDatasetTokens,
  type InlinePromptEntity,
} from '../features/workbench/workbench-mentions';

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
};

export type PromptRichEditorProps = {
  value: string;
  onChange: (value: string) => void;
  onMentionMatch?: (match: PromptRichMentionMatch | null) => void;
  onKeyDown?: (event: KeyboardEvent) => void;
  getEntityTooltip?: (kind: InlinePromptEntity['kind'], id: string) => string | undefined;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
  dataSlot?: string;
};

const SVG_NS = 'http://www.w3.org/2000/svg';

function createDatabaseSvgElement(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '11');
  svg.setAttribute('height', '11');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.1');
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
            const kind = element.getAttribute('data-inline-entity') === 'dataset' ? 'dataset' : 'dataset';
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
      const kind = HTMLAttributes.kind === 'dataset' ? 'dataset' : 'dataset';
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
      return formatInlineDatasetToken(String(node.attrs.id ?? ''), String(node.attrs.label ?? ''));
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
        badge.className =
          'relative -top-[1px] mr-1 inline-grid size-[16px] align-middle shrink-0 place-items-center rounded-[4px] bg-[#007aff] text-white dark:bg-[#0a84ff] dark:text-white';
        badge.appendChild(createDatabaseSvgElement());

        const labelEl = document.createElement('span');
        labelEl.setAttribute('data-slot', 'inline-entity-label');

        dom.setAttribute('contenteditable', 'false');
        dom.className =
          'inline whitespace-nowrap rounded-[5px] px-0.5 font-medium text-[#007aff] select-none dark:text-[#0a84ff]';
        dom.append(badge, labelEl);

        const applyAttrs = (node: ProseMirrorNode) => {
          const kind = node.attrs.kind === 'dataset' ? 'dataset' : 'dataset';
          const id = String(node.attrs.id ?? '');
          const label = String(node.attrs.label ?? '');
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
    const segments = parseInlineDatasetTokens(line);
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
      out += formatInlineDatasetToken(String(child.attrs.id ?? ''), String(child.attrs.label ?? ''));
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
  id,
  label,
  title,
  onDarkSurface = false,
}: {
  id?: string;
  label: string;
  title?: string;
  onDarkSurface?: boolean;
}) {
  return (
    <span
      data-inline-entity="dataset"
      data-entity-id={id}
      data-entity-label={label}
      title={title}
      className={
        onDarkSurface
          ? 'inline whitespace-nowrap rounded-[5px] px-0.5 font-medium text-white'
          : 'inline whitespace-nowrap rounded-[5px] px-0.5 font-medium text-[#007aff] dark:text-[#0a84ff]'
      }
    >
      <span
        aria-hidden="true"
        className={
          onDarkSurface
            ? 'relative -top-[1px] mr-1 inline-grid size-[16px] align-middle shrink-0 place-items-center rounded-[4px] bg-white/22 text-white select-none'
            : 'relative -top-[1px] mr-1 inline-grid size-[16px] align-middle shrink-0 place-items-center rounded-[4px] bg-[#007aff] text-white select-none dark:bg-[#0a84ff] dark:text-white'
        }
      >
        <Database size={11} strokeWidth={2.1} />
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
            typeof plain === 'string' && parseInlineDatasetTokens(plain).some((seg) => seg.type === 'entity');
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
            for (const seg of parseInlineDatasetTokens(line)) {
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
      }),
      [editor],
    );

    return <EditorContent editor={editor} />;
  },
);
