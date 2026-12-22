import { Fragment, type ReactNode } from 'react';
import { cn } from '@motus-ai/seed-sdk/react';
import type { ExperienceCommentDoc } from '../../../shared/experience-tips';

type ParagraphNode = Extract<ExperienceCommentDoc['content'][number], { type: 'paragraph' }>;
type InlineNode = NonNullable<ParagraphNode['content']>[number];

function renderInline(node: InlineNode, key: number): ReactNode {
  if (node.type === 'hardBreak') return <br key={key} />;
  if (node.type === 'mention') {
    return (
      <span
        key={key}
        data-type="mention"
        className="experience-comment-mention"
      >
        @{node.attrs.label}
      </span>
    );
  }
  let content: ReactNode = node.text;
  for (const mark of node.marks ?? []) {
    switch (mark.type) {
      case 'code':
        content = (
          <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em] text-foreground">
            {content}
          </code>
        );
        break;
      case 'bold':
        content = <strong className="font-semibold">{content}</strong>;
        break;
      case 'italic':
        content = <em>{content}</em>;
        break;
      case 'strike':
        content = <s>{content}</s>;
        break;
    }
  }
  return <Fragment key={key}>{content}</Fragment>;
}

function renderParagraph(node: ParagraphNode, key: number) {
  return (
    <p key={key} className="m-0 min-h-[1.25em] whitespace-pre-wrap break-words leading-relaxed">
      {node.content?.length ? node.content.map(renderInline) : null}
    </p>
  );
}

export function CommentContent({ content, className }: { content: ExperienceCommentDoc; className?: string }) {
  return (
    <div className={cn('space-y-1.5 text-sm text-foreground/90', className)}>
      {content.content.map((block, index) => {
        if (block.type === 'paragraph') return renderParagraph(block, index);
        if (block.type === 'bulletList') {
          return (
            <ul key={index} className="m-0 list-disc space-y-0.5 pl-5">
              {block.content.map((item, itemIndex) => (
                <li key={itemIndex} className="pl-0.5">
                  {item.content.map(renderParagraph)}
                </li>
              ))}
            </ul>
          );
        }
        return (
          <ol key={index} start={block.attrs?.start} className="m-0 list-decimal space-y-0.5 pl-5">
            {block.content.map((item, itemIndex) => (
              <li key={itemIndex} className="pl-0.5">
                {item.content.map(renderParagraph)}
              </li>
            ))}
          </ol>
        );
      })}
    </div>
  );
}
