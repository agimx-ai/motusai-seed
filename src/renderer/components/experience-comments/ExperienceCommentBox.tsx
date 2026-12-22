import { toast } from '@motus-ai/seed-sdk';
import { Button, cn, ImagePreview, Skeleton, type ImagePreviewImage } from '@motus-ai/seed-sdk/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type {
  ExperienceCommentAuthor,
  ExperienceCommentDoc,
  ExperienceCommentImage,
  ExperienceCommentItem,
} from '../../../shared/experience-tips';
import { userFacingErrorMessage } from '../../lib/errors';
import { CommentComposer } from './CommentComposer';
import { CommentThread, type CommentThreadActions } from './CommentThread';
import { createTempCommentId, mapCommentThread, toggleCommentReaction } from './utils';

export function ExperienceCommentBox({
  tipId,
  className,
  currentUserAvatarUrl,
  onCountChange,
}: {
  tipId: string;
  className?: string;
  currentUserAvatarUrl?: string;
  onCountChange?: (count: number) => void;
}) {
  const { t } = useTranslation();
  const [comments, setComments] = useState<ExperienceCommentItem[]>([]);
  const [currentUser, setCurrentUser] = useState<ExperienceCommentAuthor | null>(null);
  const [mentionable, setMentionable] = useState<ExperienceCommentAuthor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [preview, setPreview] = useState<{ slides: ImagePreviewImage[]; index: number }>();
  const saves = useRef(new Map<string, Promise<string>>());
  const mounted = useRef(true);

  const loadComments = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError(false);
    }
    try {
      const response = await window.motusSeed.readExperienceTips({ kind: 'comments', tipId });
      if (!mounted.current || !('comments' in response)) return;
      setComments(response.comments);
      setCurrentUser(response.current_user);
      setMentionable(response.mentionable_members);
      setError(false);
    } catch {
      if (mounted.current && !silent) setError(true);
    } finally {
      if (mounted.current && !silent) setLoading(false);
    }
  }, [tipId]);

  useEffect(() => {
    mounted.current = true;
    saves.current.clear();
    setPreview(undefined);
    void loadComments(false);
    const unsubscribe = window.motusSeed.subscribe((event) => {
      if (event.type === 'experience.comments.changed') void loadComments(true);
    });
    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, [loadComments]);

  const savedIdFor = (id: string) => saves.current.get(id) ?? id;

  const afterSave = async (id: string, run: (savedId: string) => Promise<void>) => {
    let savedId: string;
    try {
      savedId = await savedIdFor(id);
    } catch {
      return;
    }
    await run(savedId);
  };

  const removeLocal = (id: string) =>
    setComments((prev) => mapCommentThread(prev, (item) => (item.id === id ? null : item)));

  const total = comments.reduce((sum, item) => sum + 1 + item.replies.length, 0);

  useEffect(() => {
    if (!loading && !error) onCountChange?.(total);
  }, [loading, error, total, onCountChange]);

  const resolvedCurrentUser = useMemo<ExperienceCommentAuthor | null>(() => {
    if (!currentUser) return null;
    if (!currentUser.avatar_url && currentUserAvatarUrl) {
      return { ...currentUser, avatar_url: currentUserAvatarUrl };
    }
    return currentUser;
  }, [currentUser, currentUserAvatarUrl]);

  const resolvedComments = useMemo<ExperienceCommentItem[]>(() => {
    const fallbackAvatar = resolvedCurrentUser?.avatar_url;
    if (!resolvedCurrentUser || !fallbackAvatar) return comments;
    const withAvatar = (author: ExperienceCommentAuthor) =>
      author.id === resolvedCurrentUser.id && !author.avatar_url
        ? { ...author, avatar_url: fallbackAvatar }
        : author;
    return comments.map((comment) => ({
      ...comment,
      author: withAvatar(comment.author),
      replies: comment.replies.map((reply) => ({
        ...reply,
        author: withAvatar(reply.author),
      })),
    }));
  }, [comments, resolvedCurrentUser]);

  const actions: CommentThreadActions | null = resolvedCurrentUser
    ? {
        currentUser: resolvedCurrentUser,
        mentionable,
        uploadImage: async (file: File) => {
          const rawType = file.type.toLowerCase();
          const mimeType = rawType === 'image/jpg' ? 'image/jpeg' : rawType;
          const bytes = new Uint8Array(await file.arrayBuffer());
          const uploaded = await window.motusSeed.uploadExperienceTipCommentImage({
            tipId,
            mimeType,
            bytes,
          });
          return { id: uploaded.id, url: uploaded.url };
        },
        previewImages: (images: ExperienceCommentImage[], index: number) => {
          setPreview({
            slides: images.map((image) => ({ src: image.url, alt: '' })),
            index,
          });
        },
        post: async (content: ExperienceCommentDoc, images: ExperienceCommentImage[], parentId?: string) => {
          const tempId = createTempCommentId();
          const optimistic = {
            id: tempId,
            parent_id: parentId ?? null,
            author: resolvedCurrentUser,
            content,
            images,
            created_at: new Date().toISOString(),
            reactions: [],
            can_delete: true,
          };
          setComments((prev) =>
            parentId
              ? prev.map((item) =>
                  item.id === parentId ? { ...item, replies: [...item.replies, optimistic] } : item,
                )
              : [...prev, { ...optimistic, replies: [] }],
          );

          const save = (async () => {
            const savedParentId = parentId ? await savedIdFor(parentId) : undefined;
            const created = await window.motusSeed.createExperienceTipComment({
              tipId,
              content,
              ...(savedParentId ? { parentId: savedParentId } : {}),
              ...(images.length > 0 ? { imageIds: images.map((image) => image.id) } : {}),
            });
            if (mounted.current) {
              setComments((prev) =>
                mapCommentThread(prev, (item) => (item.id === tempId ? created : item)),
              );
            }
            return created.id;
          })();
          saves.current.set(tempId, save);
          try {
            await save;
          } catch (cause) {
            if (mounted.current) {
              removeLocal(tempId);
              toast.error(userFacingErrorMessage(cause));
            }
            throw cause;
          }
        },
        react: (id, emoji) => {
          setComments((prev) =>
            mapCommentThread(prev, (item) =>
              item.id === id ? { ...item, reactions: toggleCommentReaction(item.reactions, emoji) } : item,
            ),
          );
          void afterSave(id, async (savedId) => {
            try {
              const { reactions } = await window.motusSeed.toggleExperienceTipCommentReaction({
                tipId,
                commentId: savedId,
                emoji,
              });
              if (mounted.current) {
                setComments((prev) =>
                  mapCommentThread(prev, (item) => (item.id === savedId ? { ...item, reactions } : item)),
                );
              }
            } catch (cause) {
              if (mounted.current) {
                toast.error(userFacingErrorMessage(cause));
                void loadComments(true);
              }
            }
          });
        },
        remove: (id) => {
          removeLocal(id);
          void afterSave(id, async (savedId) => {
            try {
              await window.motusSeed.deleteExperienceTipComment({ tipId, commentId: savedId });
            } catch (cause) {
              if (mounted.current) {
                toast.error(userFacingErrorMessage(cause));
                void loadComments(true);
              }
            }
          });
        },
      }
    : null;

  return (
    <section
      aria-label={t('experienceTips.comments.title')}
      className={cn('mt-10 flex flex-col border-t border-border/70 pt-7', className)}
    >
      <header className="mb-4 flex shrink-0 flex-wrap items-center gap-2">
        <h2 className="m-0 text-[15px] font-semibold tracking-tight text-foreground">
          {t('experienceTips.comments.title')}
        </h2>
        {total > 0 && (
          <span className="text-xs font-medium tabular-nums text-muted-foreground">
            {total}
          </span>
        )}

      </header>
      {loading ? (
        <div className="space-y-3 py-3" role="status" aria-label={t('experienceTips.loading')}>
          <div className="flex gap-3">
            <Skeleton className="size-8 shrink-0 rounded-full" />
            <div className="flex-1 space-y-2">
              <Skeleton className="h-3.5 w-32" />
              <Skeleton className="h-3.5 w-4/5" />
            </div>
          </div>
        </div>
      ) : error ? (
        <div role="alert" className="flex flex-col items-center gap-2 py-6 text-center">
          <p className="m-0 text-sm text-muted-foreground">{t('experienceTips.comments.loadFailed')}</p>
          <Button type="button" variant="outline" size="sm" onClick={() => void loadComments(false)}>
            {t('experienceTips.retry')}
          </Button>
        </div>
      ) : (
        <>
          {actions && resolvedCurrentUser && (
            <CommentComposer
              author={resolvedCurrentUser}
              className="shrink-0"
              mentionable={mentionable}
              onPost={(content, images) => actions.post(content, images)}
              onUploadImage={actions.uploadImage}
              placeholder={t('experienceTips.comments.placeholder')}
              submitLabel={t('experienceTips.comments.submit')}
            />
          )}
          {resolvedComments.length > 0 && actions ? (
            <ul className="m-0 mt-5 flex list-none flex-col divide-y divide-border/50 p-0">
              {resolvedComments.map((comment) => (
                <CommentThread key={comment.id} actions={actions} comment={comment} />
              ))}
            </ul>
          ) : (
            !(actions && resolvedCurrentUser) && (
              <p className="m-0 py-4 text-xs text-muted-foreground">
                {t('experienceTips.comments.empty')}
              </p>
            )
          )}
        </>
      )}
      {preview && (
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
    </section>
  );
}
