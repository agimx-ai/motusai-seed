import { toast } from '@motus-ai/seed-sdk';
import {
  Button,
  buttonVariants,
  cn,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRoot,
  DropdownMenuTrigger,
} from '@motus-ai/seed-sdk/react';
import type { JSONContent } from '@tiptap/core';
import { Placeholder } from '@tiptap/extensions';
import { EditorContent, useEditor, useEditorState, type Editor } from '@tiptap/react';
import { Bold, Code, ImagePlus, Italic, List, Loader2, Strikethrough, Type, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  experienceCommentImageLimitCount,
  experienceCommentImageMaxBytes,
  experienceCommentImageTypes,
  type ExperienceCommentAuthor,
  type ExperienceCommentDoc,
  type ExperienceCommentImage,
} from '../../../shared/experience-tips';
import { UserAvatar } from '../UserAvatar';
import { scheduleRevealIntoView } from '../../lib/reveal-into-view';
import {
  COMMENT_MENTION,
  COMMENT_STARTER_KIT,
  isCommentMentionActive,
  normalizeEditorCommentDoc,
  setCommentMentionable,
} from './utils';

const ALLOWED_IMAGE_MIME_TYPES = new Set<string>(experienceCommentImageTypes);

type PendingImage = {
  localId: string;
  previewUrl: string;
  uploaded?: ExperienceCommentImage;
  uploading: boolean;
};

function normalizeImageMime(type: string): string {
  const lower = type.toLowerCase();
  return lower === 'image/jpg' ? 'image/jpeg' : lower;
}

function extractImageFilesFromTransfer(transfer: DataTransfer | null | undefined): File[] {
  if (!transfer) return [];
  const fromItems: File[] = [];
  if (transfer.items) {
    for (const item of Array.from(transfer.items)) {
      if (item.kind !== 'file') continue;
      const file = item.getAsFile();
      if (file && file.type.toLowerCase().startsWith('image/')) {
        fromItems.push(file);
      }
    }
  }
  if (fromItems.length > 0) return fromItems;
  if (transfer.files) {
    return Array.from(transfer.files).filter((file) => file.type.toLowerCase().startsWith('image/'));
  }
  return [];
}

function createLocalImageId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `local-img-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const FORMATS = [
  { Icon: Bold, key: 'bold', mark: 'bold', toggle: 'toggleBold' },
  { Icon: Italic, key: 'italic', mark: 'italic', toggle: 'toggleItalic' },
  { Icon: Strikethrough, key: 'strike', mark: 'strike', toggle: 'toggleStrike' },
  { Icon: Code, key: 'code', mark: 'code', toggle: 'toggleCode' },
  { Icon: List, key: 'bulletList', mark: 'bulletList', toggle: 'toggleBulletList' },
] as const;

function FormatToolbar({ editor }: { editor: Editor | null }) {
  const { t } = useTranslation();
  const activeState = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current?.isActive('bold') ?? false,
      italic: current?.isActive('italic') ?? false,
      strike: current?.isActive('strike') ?? false,
      code: current?.isActive('code') ?? false,
      bulletList: current?.isActive('bulletList') ?? false,
    }),
  });
  const refocus = useRef(false);

  return (
    <>
      <DropdownMenuRoot>
        <DropdownMenuTrigger
          aria-label={t('experienceTips.comments.formatting')}
          onFocus={() => {
            if (refocus.current) {
              refocus.current = false;
              editor?.commands.focus();
            }
          }}
          className={cn(
            buttonVariants({
              className: 'size-7 text-muted-foreground sm:hidden',
              size: 'icon',
              variant: 'ghost',
            }),
          )}
        >
          <Type className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="min-w-40">
          {FORMATS.map(({ Icon, key, mark, toggle }) => (
            <DropdownMenuItem
              key={mark}
              icon={<Icon className="size-3.5" />}
              shortcut={activeState?.[mark] ? '✓' : undefined}
              onClick={() => {
                refocus.current = true;
                editor?.chain().focus()[toggle]().run();
              }}
            >
              {t(`experienceTips.comments.formats.${key}`)}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenuRoot>
      <div className="hidden items-center gap-0.5 sm:flex">
        {FORMATS.map(({ Icon, key, mark, toggle }) => {
          const active = activeState?.[mark] ?? false;
          const label = t(`experienceTips.comments.formats.${key}`);
          return (
            <button
              key={mark}
              type="button"
              aria-label={label}
              aria-pressed={active}
              title={label}
              className={cn(
                'inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground',
                active && 'bg-accent text-foreground',
              )}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => editor?.chain().focus()[toggle]().run()}
            >
              <Icon className="size-3.5" />
            </button>
          );
        })}
      </div>
    </>
  );
}

export interface CommentComposerProps {
  author: ExperienceCommentAuthor;
  autoFocus?: boolean;
  className?: string;
  initialContent?: JSONContent;
  mentionable?: ExperienceCommentAuthor[];
  onCancel?: () => void;
  onPost: (content: ExperienceCommentDoc, images: ExperienceCommentImage[]) => Promise<void>;
  onUploadImage?: (file: File) => Promise<ExperienceCommentImage>;
  placeholder: string;
  submitLabel: string;
}

export function CommentComposer({
  author,
  autoFocus = false,
  className,
  initialContent,
  mentionable = [],
  onCancel,
  onPost,
  onUploadImage,
  placeholder,
  submitLabel,
}: CommentComposerProps) {
  const { t } = useTranslation();
  const handlers = useRef<{ cancel?: () => void; post: () => void; addFiles: (files: File[]) => void } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const [dragging, setDragging] = useState(false);
  const pendingImagesRef = useRef<PendingImage[]>([]);
  const prevImageCountRef = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const mountedRef = useRef(true);
  const extensions = useMemo(
    () => [COMMENT_STARTER_KIT, COMMENT_MENTION, Placeholder.configure({ placeholder })],
    [placeholder],
  );

  const updatePendingImages = useCallback((updater: (prev: PendingImage[]) => PendingImage[]) => {
    const next = updater(pendingImagesRef.current);
    pendingImagesRef.current = next;
    setPendingImages(next);
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      for (const item of pendingImagesRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
      pendingImagesRef.current = [];
    };
  }, []);

  const addImageFiles = useCallback(
    (files: File[]) => {
      if (!onUploadImage || files.length === 0) return;
      const remaining = experienceCommentImageLimitCount - pendingImagesRef.current.length;
      if (remaining <= 0) {
        toast.error(t('experienceTips.comments.imageLimit', { count: experienceCommentImageLimitCount }));
        return;
      }
      if (files.length > remaining) {
        toast.error(t('experienceTips.comments.imageLimit', { count: experienceCommentImageLimitCount }));
      }
      const candidates = files.slice(0, remaining);
      for (const file of candidates) {
        const mime = normalizeImageMime(file.type);
        if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
          toast.error(t('experienceTips.comments.imageUnsupported'));
          continue;
        }
        if (file.size <= 0 || file.size > experienceCommentImageMaxBytes) {
          toast.error(t('experienceTips.comments.imageTooLarge'));
          continue;
        }
        const localId = createLocalImageId();
        const previewUrl = URL.createObjectURL(file);
        updatePendingImages((prev) => [...prev, { localId, previewUrl, uploading: true }]);
        void onUploadImage(file)
          .then((uploaded) => {
            if (!mountedRef.current) return;
            updatePendingImages((prev) =>
              prev.map((item) => (item.localId === localId ? { ...item, uploading: false, uploaded } : item)),
            );
          })
          .catch(() => {
            if (!mountedRef.current) return;
            URL.revokeObjectURL(previewUrl);
            updatePendingImages((prev) => prev.filter((item) => item.localId !== localId));
            toast.error(t('experienceTips.comments.imageUploadFailed'));
          });
      }
    },
    [onUploadImage, t, updatePendingImages],
  );

  const removePendingImage = useCallback(
    (localId: string) => {
      const target = pendingImagesRef.current.find((item) => item.localId === localId);
      if (target) URL.revokeObjectURL(target.previewUrl);
      updatePendingImages((prev) => prev.filter((item) => item.localId !== localId));
    },
    [updatePendingImages],
  );

  const editor = useEditor({
    autofocus: autoFocus ? 'end' : false,
    content: initialContent ?? '',
    editorProps: {
      handleKeyDown: (view, event) => {
        if (isCommentMentionActive(view.state)) return false;
        if (event.key === 'Escape' && handlers.current?.cancel) {
          handlers.current.cancel();
          return true;
        }
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          handlers.current?.post();
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        if (!onUploadImage) return false;
        const files = extractImageFilesFromTransfer(event.clipboardData);
        if (files.length === 0) return false;
        event.preventDefault();
        handlers.current?.addFiles(files);
        return true;
      },
      handleDrop: (_view, event) => {
        if (!onUploadImage) return false;
        const files = extractImageFilesFromTransfer(event.dataTransfer);
        if (files.length === 0) return false;
        event.preventDefault();
        setDragging(false);
        handlers.current?.addFiles(files);
        return true;
      },
    },
    extensions,
    immediatelyRender: true,
    shouldRerenderOnTransaction: false,
  });

  const isEmpty =
    useEditorState({
      editor,
      selector: ({ editor: current }) => !current || current.isEmpty || !current.getText().trim(),
    }) ?? true;

  const hasUploadingImages = pendingImages.some((item) => item.uploading);
  const uploadedImages = pendingImages.flatMap((item) => (item.uploaded ? [item.uploaded] : []));
  const canSubmit = (!isEmpty || uploadedImages.length > 0) && !hasUploadingImages && !submitting;

  const posting = useRef(false);

  const post = useCallback(async () => {
    if (!editor || editor.isDestroyed || posting.current) return;
    if (pendingImagesRef.current.some((item) => item.uploading)) return;
    const readyImages = pendingImagesRef.current.flatMap((item) => (item.uploaded ? [item.uploaded] : []));
    const normalized = normalizeEditorCommentDoc(editor.getJSON());
    if (!normalized && readyImages.length === 0) return;
    const doc: ExperienceCommentDoc = normalized ?? { type: 'doc', content: [{ type: 'paragraph' }] };
    posting.current = true;
    setSubmitting(true);
    try {
      await onPost(doc, readyImages);
      if (!editor.isDestroyed) editor.commands.clearContent();
      for (const item of pendingImagesRef.current) {
        URL.revokeObjectURL(item.previewUrl);
      }
      updatePendingImages(() => []);
    } catch {
      // Preserve draft and uploaded images in composer so the user can edit and retry.
    } finally {
      posting.current = false;
      setSubmitting(false);
    }
  }, [editor, onPost, updatePendingImages]);

  useEffect(() => {
    handlers.current = { cancel: onCancel, post, addFiles: addImageFiles };
  }, [onCancel, post, addImageFiles]);

  useEffect(() => {
    if (editor) setCommentMentionable(editor, mentionable);
  }, [editor, mentionable]);

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files ? Array.from(event.target.files) : [];
    event.target.value = '';
    if (selected.length > 0) addImageFiles(selected);
  };

  const handleWrapperDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!onUploadImage) return;
    const hasFiles = Array.from(event.dataTransfer?.types ?? []).includes('Files');
    if (!hasFiles) return;
    event.preventDefault();
    setDragging(true);
  };

  const handleWrapperDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragging(false);
  };

  const handleWrapperDrop = (event: DragEvent<HTMLDivElement>) => {
    setDragging(false);
    if (!onUploadImage || event.defaultPrevented) return;
    const files = extractImageFilesFromTransfer(event.dataTransfer);
    if (files.length === 0) return;
    event.preventDefault();
    addImageFiles(files);
  };

  useEffect(() => {
    if (!autoFocus) return;
    return scheduleRevealIntoView(rootRef.current, { margin: 28, delayMs: 40 });
  }, [autoFocus]);

  useEffect(() => {
    const prev = prevImageCountRef.current;
    prevImageCountRef.current = pendingImages.length;
    if (pendingImages.length <= prev) return;
    return scheduleRevealIntoView(rootRef.current, { margin: 24 });
  }, [pendingImages.length]);

  const mod = /Mac|iPhone|iPad/.test(globalThis.navigator?.userAgent ?? '') ? '⌘' : 'Ctrl';

  return (
    <div ref={rootRef} className={cn('flex gap-3', className)}>
      <div className="hidden shrink-0 sm:block">
        <UserAvatar
          name={author.name}
          imageUrl={author.avatar_url}
          className="inline-flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-muted text-xs font-medium text-muted-foreground"
        />
      </div>
      <div
        onDragOver={handleWrapperDragOver}
        onDragLeave={handleWrapperDragLeave}
        onDrop={handleWrapperDrop}
        className={cn(
          'group/composer experience-comment-editor min-w-0 flex-1 rounded-[14px] border border-border/80 bg-muted/25 transition-[background-color,border-color,box-shadow] focus-within:border-foreground/25 focus-within:bg-background focus-within:shadow-xs dark:bg-white/[0.03] dark:focus-within:bg-card',
          dragging && 'border-primary bg-primary/[0.03] ring-2 ring-primary/20',
        )}
      >
        <EditorContent
          editor={editor}
          className="[&_.ProseMirror]:min-h-16 [&_.ProseMirror]:px-3 [&_.ProseMirror]:py-2.5 [&_.ProseMirror]:text-sm [&_.ProseMirror]:outline-none"
        />
        {pendingImages.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pb-2">
            {pendingImages.map((item) => (
              <div
                key={item.localId}
                className="relative size-16 shrink-0 overflow-hidden rounded-lg border border-border bg-muted"
              >
                <img
                  src={item.previewUrl}
                  alt=""
                  className="block size-full object-cover"
                />
                {item.uploading && (
                  <div
                    role="status"
                    aria-label={t('experienceTips.comments.uploadingImage')}
                    className="absolute inset-0 flex items-center justify-center bg-black/45"
                  >
                    <Loader2 className="size-4 animate-spin text-white" />
                  </div>
                )}
                <button
                  type="button"
                  aria-label={t('experienceTips.comments.removeImage')}
                  className="absolute top-1 right-1 inline-flex size-4 items-center justify-center rounded-full bg-black/65 text-white transition-colors hover:bg-black/85"
                  onClick={() => removePendingImage(item.localId)}
                >
                  <X className="size-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-2 pb-2">
          <FormatToolbar editor={editor} />
          {onUploadImage && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept={experienceCommentImageTypes.join(',')}
                multiple
                className="hidden"
                onChange={handleFileInputChange}
              />
              <button
                type="button"
                aria-label={t('experienceTips.comments.addImage')}
                title={t('experienceTips.comments.addImage')}
                disabled={pendingImages.length >= experienceCommentImageLimitCount || submitting}
                className="inline-flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus className="size-3.5" />
              </button>
            </>
          )}
          <div className="ml-auto flex items-center gap-2">
            <span
              className={cn(
                'hidden text-[11px] text-muted-foreground/70 transition-opacity sm:inline-flex',
                isEmpty && pendingImages.length === 0
                  ? 'opacity-0 group-focus-within/composer:opacity-100'
                  : 'opacity-100',
              )}
            >
              {mod} + Enter
            </span>
            {onCancel && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 rounded-[8px] px-2.5 text-xs"
                disabled={submitting}
                onClick={onCancel}
              >
                {t('common.cancel')}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              className="h-7 rounded-[8px] px-3 text-xs disabled:opacity-40"
              disabled={!canSubmit}
              onClick={() => void post()}
            >
              {submitLabel}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
