import { cn } from '@motus-ai/seed-sdk/react';
import { AppWindow, Blocks, BookOpen, Hash, LayoutGrid, Mic, Sparkles, SquareMousePointer, Users } from 'lucide-react';
import type { MouseEvent } from 'react';
import type { ExperienceTag, ExperienceTagTarget } from '../../shared/experience-tips';

export function ExperienceFeatureIcon({
  target,
  className = 'size-3 shrink-0',
}: {
  target: ExperienceTagTarget;
  className?: string;
}) {
  if (target.type === 'plugin') return <Blocks className={className} aria-hidden="true" />;
  if (target.type === 'workbench') return <AppWindow className={className} aria-hidden="true" />;
  switch (target.id) {
    case 'meeting':
      return <Mic className={className} aria-hidden="true" />;
    case 'workbench':
      return <LayoutGrid className={className} aria-hidden="true" />;
    case 'plugins':
      return <Blocks className={className} aria-hidden="true" />;
    case 'xiaohei':
      return <Sparkles className={className} aria-hidden="true" />;
    case 'workmate':
      return <Users className={className} aria-hidden="true" />;
    case 'delegate':
      return <SquareMousePointer className={className} aria-hidden="true" />;
    case 'obsidian':
      return <BookOpen className={className} aria-hidden="true" />;
    default:
      return <Hash className={className} aria-hidden="true" />;
  }
}

export function ExperienceTagPill({
  tag,
  active = false,
  compact = false,
  onClick,
  className,
}: {
  tag: ExperienceTag;
  active?: boolean;
  compact?: boolean;
  onClick?: (event: MouseEvent<HTMLButtonElement>) => void;
  className?: string;
}) {
  const content = (
    <>
      {tag.target ? (
        <ExperienceFeatureIcon target={tag.target} className="size-3 shrink-0 opacity-75" />
      ) : (
        <Hash className="size-3 shrink-0 opacity-65" aria-hidden="true" />
      )}
      <span className="truncate">{tag.name}</span>
    </>
  );

  const classes = cn(
    'inline-flex max-w-44 items-center gap-1 rounded-full border transition-colors',
    compact ? 'h-5 px-2 text-[11px]' : 'h-6 px-2.5 text-xs',
    active
      ? 'border-foreground/25 bg-foreground/8 font-medium text-foreground'
      : tag.target
        ? 'border-primary/25 bg-primary/[0.06] text-foreground hover:bg-primary/12'
        : 'border-border bg-muted/45 text-muted-foreground hover:bg-muted hover:text-foreground',
    className,
  );

  if (!onClick) {
    return <span className={classes}>{content}</span>;
  }

  return (
    <button type="button" className={cn(classes, 'cursor-pointer')} onClick={onClick}>
      {content}
    </button>
  );
}
