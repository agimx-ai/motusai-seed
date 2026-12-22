import { toast } from '@motus-ai/seed-sdk';
import {
  Badge,
  Button,
  buttonVariants,
  cn,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuTrigger,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@motus-ai/seed-sdk/react';
import { ChevronDown, Copy, MoreHorizontal, SmilePlus, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ExperienceCommentAuthor,
  ExperienceCommentDoc,
  ExperienceCommentImage,
  ExperienceCommentItem,
  ExperienceCommentReactionSummary,
  ExperienceCommentReply,
} from '../../../shared/experience-tips';
import { useSeedI18n } from '../../i18n';
import { useRevealIntoView } from '../../lib/reveal-into-view';
import { UserAvatar } from '../UserAvatar';
import { CommentComposer } from './CommentComposer';
import { CommentContent } from './CommentContent';
import {
  COMMENT_EMOJIS,
  commentDocToPlainText,
  createMentionDoc,
  formatCommentTimeAgo,
} from './utils';

export type CommentThreadActions = {
  currentUser: ExperienceCommentAuthor;
  mentionable: ExperienceCommentAuthor[];
  post: (content: ExperienceCommentDoc, images: ExperienceCommentImage[], parentId?: string) => Promise<void>;
  uploadImage: (file: File) => Promise<ExperienceCommentImage>;
  previewImages: (images: ExperienceCommentImage[], index: number) => void;
  react: (id: string, emoji: string) => void;
  remove: (id: string) => void;
};

function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={t('experienceTips.comments.addReaction')}
        className={cn(
          buttonVariants({
            className: 'size-7 rounded-full border border-border text-muted-foreground',
            size: 'icon',
            variant: 'ghost',
          }),
        )}
      >
        <SmilePlus className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent align="start" className="flex w-auto gap-0.5 rounded-full p-1">
        {COMMENT_EMOJIS.map((emoji) => (
          <button
            key={emoji}
            type="button"
            aria-label={t('experienceTips.comments.reactWith', { emoji })}
            className="flex size-8 items-center justify-center rounded-full text-base transition-transform hover:bg-accent active:scale-95"
            onClick={() => {
              onPick(emoji);
              setOpen(false);
            }}
          >
            {emoji}
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
}

function CommentMenu({
  canDelete,
  onCopy,
  onDelete,
}: {
  canDelete: boolean;
  onCopy: () => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  return (
    <DropdownMenuRoot>
      <DropdownMenuTrigger
        aria-label={t('experienceTips.comments.options')}
        className={cn(
          buttonVariants({
            className:
              'size-7 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-100',
            size: 'icon',
            variant: 'ghost',
          }),
        )}
      >
        <MoreHorizontal className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuItem icon={<Copy className="size-3.5" />} onClick={onCopy}>
          {t('experienceTips.comments.copyText')}
        </DropdownMenuItem>
        {canDelete && (
          <DropdownMenuItem
            icon={<Trash2 className="size-3.5" />}
            destructive
            onClick={onDelete}
          >
            {t('experienceTips.comments.delete')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenuRoot>
  );
}

function CommentReactions({
  reactions,
  onReact,
}: {
  reactions: ExperienceCommentReactionSummary[];
  onReact: (emoji: string) => void;
}) {
  return (
    <>
      {reactions.map((reaction) => (
        <button
          key={reaction.emoji}
          type="button"
          aria-pressed={reaction.reacted}
          className={cn(
            'flex h-7 items-center gap-1 rounded-full border px-2 text-xs tabular-nums transition-colors active:scale-95',
            reaction.reacted
              ? 'border-primary/30 bg-primary/10 text-foreground'
              : 'border-border text-muted-foreground hover:bg-accent',
          )}
          onClick={() => onReact(reaction.emoji)}
        >
          <span className="text-sm">{reaction.emoji}</span>
          <span>{reaction.count}</span>
        </button>
      ))}
      <EmojiPicker onPick={onReact} />
    </>
  );
}

function CommentBody({
  actions,
  children,
  comment,
  onReply,
  small,
  stem = false,
}: {
  actions: CommentThreadActions;
  children?: ReactNode;
  comment: ExperienceCommentReply;
  onReply: () => void;
  small: boolean;
  stem?: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useSeedI18n();
  const fullTime = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(comment.created_at),
  );
  const relativeTime = formatCommentTimeAgo(comment.created_at, locale, t('experienceTips.comments.justNow'));

  async function copyText() {
    const plain = commentDocToPlainText(comment.content);
    try {
      if (window.motusWindow?.copyText) await window.motusWindow.copyText(plain);
      else await navigator.clipboard.writeText(plain);
      toast.success(t('experienceTips.comments.copied'));
    } catch {
      toast.error(t('experienceTips.comments.copyFailed'));
    }
  }

  return (
    <div className="group flex gap-3">
      <div className="flex flex-col items-center">
        <UserAvatar
          name={comment.author.name}
          imageUrl={comment.author.avatar_url}
          className={
            small
              ? 'inline-flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-[11px] font-medium text-muted-foreground'
              : 'inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-xs font-medium text-muted-foreground'
          }
        />
        {stem && <div className="mt-1 w-0.5 flex-1 rounded-full bg-border" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-medium text-foreground">{comment.author.name}</span>
          {comment.author.is_tip_author && (
            <Badge
              variant="outline"
              className="h-4 shrink-0 rounded-full border-border bg-background px-1.5 text-[10px] font-normal text-muted-foreground shadow-none"
            >
              {t('experienceTips.comments.authorBadge')}
            </Badge>
          )}
          <time
            className="shrink-0 text-xs text-muted-foreground"
            dateTime={comment.created_at}
            title={fullTime}
          >
            {relativeTime}
          </time>
          <div className="ml-auto">
            <CommentMenu
              canDelete={comment.can_delete}
              onCopy={() => void copyText()}
              onDelete={() => actions.remove(comment.id)}
            />
          </div>
        </div>
        {commentDocToPlainText(comment.content) && <CommentContent content={comment.content} className="mt-0.5" />}
        {comment.images.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-2">
            {comment.images.map((image, index) => (
              <button
                key={image.id}
                type="button"
                aria-label={t('experienceTips.imagePreview.open')}
                className="overflow-hidden rounded-lg border border-border bg-muted p-0 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => actions.previewImages(comment.images, index)}
              >
                <img
                  src={image.url}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="block h-24 max-w-44 cursor-zoom-in object-cover"
                />
              </button>
            ))}
          </div>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-1">
          <CommentReactions reactions={comment.reactions} onReact={(emoji) => actions.react(comment.id, emoji)} />
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 rounded-full px-2.5 text-xs font-medium text-muted-foreground"
            onClick={onReply}
          >
            {t('experienceTips.comments.reply')}
          </Button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function CommentThread({
  actions,
  comment,
}: {
  actions: CommentThreadActions;
  comment: ExperienceCommentItem;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<ExperienceCommentReply | null>(null);
  const replies = comment.replies;
  const showReplies = open && replies.length > 0;
  const repliesRef = useRevealIntoView<HTMLUListElement>(showReplies, {
    margin: 28,
    skipInitial: true,
  });

  const replyBox = (to: ExperienceCommentReply) =>
    target?.id === to.id && (
      <CommentComposer
        author={actions.currentUser}
        autoFocus
        className="mt-2.5"
        initialContent={to.id === comment.id ? undefined : createMentionDoc(to.author)}
        mentionable={actions.mentionable}
        onCancel={() => setTarget(null)}
        onPost={async (content, images) => {
          setOpen(true);
          await actions.post(content, images, comment.id);
          setTarget(null);
        }}
        onUploadImage={actions.uploadImage}
        placeholder={t('experienceTips.comments.replyPlaceholder', { name: to.author.name })}
        submitLabel={t('experienceTips.comments.reply')}
      />
    );

  return (
    <li className="py-4">
      <CommentBody
        actions={actions}
        comment={comment}
        onReply={() => setTarget(comment)}
        small={false}
        stem={showReplies}
      >
        {replyBox(comment)}
      </CommentBody>
      <div className="pl-11">
        {showReplies && (
          <ul ref={repliesRef} className="m-0 flex list-none flex-col p-0">
            {replies.map((reply, index) => (
              <li key={reply.id} className="relative pt-3">
                <span
                  aria-hidden="true"
                  className="absolute top-0 -left-[29px] h-[26px] w-[25px] rounded-bl-xl border-b-2 border-l-2 border-border"
                />
                {index < replies.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 bottom-0 -left-[29px] w-0.5 bg-border"
                  />
                )}
                <CommentBody
                  actions={actions}
                  comment={reply}
                  onReply={() => setTarget(reply)}
                  small
                >
                  {replyBox(reply)}
                </CommentBody>
              </li>
            ))}
          </ul>
        )}
        {replies.length > 0 && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={open}
            className="-ml-2.5 mt-1 h-8 w-fit gap-1.5 rounded-full px-2.5 text-[13px] font-medium text-primary"
            onClick={() => setOpen((value) => !value)}
          >
            <span>
              {open
                ? t('experienceTips.comments.hideReplies')
                : t('experienceTips.comments.showReplies', { count: replies.length })}
            </span>
            <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
          </Button>
        )}
      </div>
    </li>
  );
}
