import {
  BadgeCheck,
  Camera,
  ChevronRight,
  Database,
  ImagePlus,
  Loader2,
  Lock,
  Plus,
  Sparkles,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import {
  Button,
  Input,
  Label,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  cn,
} from '@motus-ai/seed-sdk/react';
import type { WorkbenchManifestAppEntry } from '@motus-ai/seed-sdk/workbench/contracts';
import type {
  WorkbenchAppTemplateStatus,
  WorkbenchTemplateCaptureCoverResult,
  WorkbenchTemplateItem,
  WorkbenchTemplatePreviewImageInput,
  WorkbenchTemplatePublishTarget,
} from '../../../shared/workbench-templates';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { LiquidGlassSection } from '../../components/LiquidGlass';
import { userFacingErrorMessage } from '../../lib/errors';

const MAX_PREVIEW_IMAGES = 6;
const DESC_TEXTAREA_MAX_HEIGHT = 112;

type DraftPreviewImage = {
  id: string;
  previewUrl: string;
  kind: 'existing' | 'upload';
  ref?: string;
  originBackend?: 'edge' | 'official' | 'local';
  base64?: string;
  mimeType?: 'image/png' | 'image/jpeg' | 'image/webp';
};

async function fetchUrlAsBase64(
  url: string,
): Promise<{ base64: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp' }> {
  if (url.startsWith('data:')) {
    const match = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/i.exec(url);
    if (match) {
      return {
        mimeType: match[1]!.toLowerCase() as 'image/png' | 'image/jpeg' | 'image/webp',
        base64: match[2]!,
      };
    }
  }
  const resp = await fetch(url);
  if (!resp.ok) throw new Error('读取已有预览图失败');
  const blob = await resp.blob();
  const mime =
    blob.type === 'image/png' || blob.type === 'image/jpeg' || blob.type === 'image/webp'
      ? blob.type
      : 'image/jpeg';
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('读取已有预览图失败'));
    reader.readAsDataURL(blob);
  });
  const commaIdx = dataUrl.indexOf(',');
  return {
    base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
    mimeType: mime,
  };
}

function buildInitialDraftImages(
  tpl: WorkbenchTemplateItem | null,
  originBackend: 'edge' | 'official' | 'local',
): DraftPreviewImage[] {
  if (!tpl) return [];
  const urls =
    Array.isArray(tpl.previewUrls) && tpl.previewUrls.length > 0
      ? tpl.previewUrls
      : tpl.coverUrl
        ? [tpl.coverUrl]
        : [];
  const refs = Array.isArray(tpl.previewImageRefs) ? tpl.previewImageRefs : [];
  return urls.slice(0, MAX_PREVIEW_IMAGES).map((url, idx) => ({
    id: `existing-${originBackend}-${idx}-${refs[idx] ?? url.slice(-16)}`,
    previewUrl: url,
    kind: 'existing',
    ...(refs[idx] ? { ref: refs[idx] } : {}),
    originBackend,
  }));
}

type WorkbenchTemplatePublishSubViewProps = {
  app: WorkbenchManifestAppEntry;
  status: WorkbenchAppTemplateStatus | null;
  canPublishOfficial: boolean;
  teamAllOrg?: boolean;
  teamDepartmentIds: string[];
  teamUserIds: string[];
  onOpenTeamScopePicker: () => void;
  onPublishedOrRemoved: () => Promise<void>;
  onDone: () => void;
};

function readFileAsDataUrl(
  file: File,
): Promise<{ base64: string; mimeType: 'image/png' | 'image/jpeg' | 'image/webp'; dataUrl: string }> {
  return new Promise((resolve, reject) => {
    const mime =
      file.type === 'image/png' || file.type === 'image/jpeg' || file.type === 'image/webp' ? file.type : null;
    if (!mime) {
      reject(new Error('仅支持 PNG、JPEG 或 WebP 格式图片'));
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      reject(new Error('封面图片不能超过 4 MB'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = dataUrl.indexOf(',');
      resolve({
        dataUrl,
        base64: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
        mimeType: mime,
      });
    };
    reader.onerror = () => reject(reader.error ?? new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });
}

export function WorkbenchTemplatePublishSubView({
  app,
  status,
  canPublishOfficial,
  teamAllOrg = false,
  teamDepartmentIds,
  teamUserIds,
  onOpenTeamScopePicker,
  onPublishedOrRemoved,
  onDone,
}: WorkbenchTemplatePublishSubViewProps) {
  const { t } = useTranslation();
  const existingEdge = status?.edgeTemplate ?? null;
  const existingLocal = status?.localTemplate ?? null;
  const existingOfficial = status?.officialTemplate ?? null;
  const edgeConnected = Boolean(status?.edgeConnected);
  const effectiveCanOfficial = Boolean(canPublishOfficial && (status ? status.canPublishOfficial : true));

  const getPublishedEntryForTarget = (
    tTarget: WorkbenchTemplatePublishTarget,
  ): { item: WorkbenchTemplateItem; backend: 'edge' | 'official' | 'local' } | null => {
    if (tTarget === 'official') {
      return existingOfficial && effectiveCanOfficial ? { item: existingOfficial, backend: 'official' } : null;
    }
    if (tTarget === 'team') {
      return existingEdge && existingEdge.visibility !== 'private' ? { item: existingEdge, backend: 'edge' } : null;
    }
    if (existingEdge && existingEdge.visibility === 'private') {
      return { item: existingEdge, backend: 'edge' };
    }
    if (existingLocal) {
      return { item: existingLocal, backend: 'local' };
    }
    return null;
  };

  const publishedPersonal = getPublishedEntryForTarget('personal');
  const publishedTeam = getPublishedEntryForTarget('team');
  const publishedOfficial = getPublishedEntryForTarget('official');

  const resolvePreferredTarget = (): WorkbenchTemplatePublishTarget =>
    publishedOfficial ? 'official' : publishedTeam ? 'team' : 'personal';

  const initialTarget = resolvePreferredTarget();
  const initialEntry = getPublishedEntryForTarget(initialTarget);

  const [target, setTarget] = useState<WorkbenchTemplatePublishTarget>(initialTarget);
  const [title, setTitle] = useState(
    initialEntry?.item.title || existingEdge?.title || existingOfficial?.title || existingLocal?.title || app.name,
  );
  const [description, setDescription] = useState(
    initialEntry?.item.description ??
      existingEdge?.description ??
      existingOfficial?.description ??
      existingLocal?.description ??
      app.description ??
      '',
  );
  const [includeSampleData, setIncludeSampleData] = useState(Boolean(initialEntry?.item.includeSampleData ?? false));
  const [officialFeatured, setOfficialFeatured] = useState(Boolean(existingOfficial?.featured ?? true));
  const [previewImages, setPreviewImages] = useState<DraftPreviewImage[]>(() => {
    if (initialEntry) return buildInitialDraftImages(initialEntry.item, initialEntry.backend);
    if (existingEdge) return buildInitialDraftImages(existingEdge, 'edge');
    if (existingOfficial) return buildInitialDraftImages(existingOfficial, 'official');
    if (existingLocal) return buildInitialDraftImages(existingLocal, 'local');
    return [];
  });
  const [activeImageIdx, setActiveImageIdx] = useState(0);
  const [capturingCover, setCapturingCover] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  const [removing, setRemoving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const descTextareaRef = useRef<HTMLTextAreaElement>(null);
  const autoCapturedRef = useRef(false);
  const imageSeqRef = useRef(0);
  const statusHydratedRef = useRef(Boolean(status));
  const userTouchedRef = useRef(false);

  const syncFormFromEntry = useCallback(
    (entry: { item: WorkbenchTemplateItem; backend: 'edge' | 'official' | 'local' }) => {
      setTitle(entry.item.title || app.name);
      setDescription(entry.item.description ?? '');
      setIncludeSampleData(Boolean(entry.item.includeSampleData));
      if (entry.backend === 'official') {
        setOfficialFeatured(Boolean(entry.item.featured));
      }
      const nextImgs = buildInitialDraftImages(entry.item, entry.backend);
      if (nextImgs.length > 0) {
        setPreviewImages(nextImgs);
        setActiveImageIdx(0);
      }
    },
    [app.name],
  );

  useEffect(() => {
    if (!status || statusHydratedRef.current) return;
    statusHydratedRef.current = true;
    if (userTouchedRef.current) return;
    const preferred = resolvePreferredTarget();
    setTarget(preferred);
    const entry = getPublishedEntryForTarget(preferred);
    if (entry) {
      syncFormFromEntry(entry);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const handleSelectTarget = (nextTarget: WorkbenchTemplatePublishTarget) => {
    userTouchedRef.current = true;
    setTarget(nextTarget);
    const entry = getPublishedEntryForTarget(nextTarget);
    if (entry) {
      syncFormFromEntry(entry);
    }
  };

  useLayoutEffect(() => {
    const el = descTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const contentHeight = el.scrollHeight;
    if (contentHeight <= 0) return;
    el.style.height = `${Math.min(contentHeight, DESC_TEXTAREA_MAX_HEIGHT)}px`;
    el.style.overflowY = contentHeight > DESC_TEXTAREA_MAX_HEIGHT ? 'auto' : 'hidden';
  }, [description]);

  const activeExistingForTarget: WorkbenchTemplateItem | null = getPublishedEntryForTarget(target)?.item ?? null;
  const otherPublishedTarget: WorkbenchTemplatePublishTarget | null =
    target !== 'official' && publishedOfficial
      ? 'official'
      : target !== 'team' && publishedTeam
        ? 'team'
        : target !== 'personal' && publishedPersonal
          ? 'personal'
          : null;
  const targetDisplayLabel =
    target === 'official'
      ? t('workbench.templates.sourceOfficial', '官方精选')
      : target === 'team'
        ? t('workbench.templates.sourceTeam', '企业团队')
        : t('workbench.templates.sourceMine', '我的模板');

  const safeActiveIdx = previewImages.length === 0 ? 0 : Math.min(activeImageIdx, previewImages.length - 1);
  const activeImage = previewImages[safeActiveIdx] ?? null;

  const captureCurrentCover = useCallback(
    async (silent = false) => {
      if (!window.motusSeed?.workbenchTemplateCall) return;
      if (previewImages.length >= MAX_PREVIEW_IMAGES) {
        if (!silent) {
          toast.warning(
            t('workbench.templates.previewMaxReached', {
              max: MAX_PREVIEW_IMAGES,
              defaultValue: `最多可添加 ${MAX_PREVIEW_IMAGES} 张预览截图`,
            }),
          );
        }
        return;
      }
      setCapturingCover(true);
      try {
        const res = await window.motusSeed.workbenchTemplateCall<WorkbenchTemplateCaptureCoverResult>({
          kind: 'capture_cover',
          appId: app.id,
        });
        if (res.ok && res.base64 && res.dataUrl) {
          const nextItem: DraftPreviewImage = {
            id: `capture-${++imageSeqRef.current}`,
            previewUrl: res.dataUrl,
            kind: 'upload',
            base64: res.base64,
            mimeType: res.mimeType ?? 'image/jpeg',
          };
          setPreviewImages((prev) => {
            if (prev.length >= MAX_PREVIEW_IMAGES) return prev;
            const next = [...prev, nextItem];
            setActiveImageIdx(next.length - 1);
            return next;
          });
        } else if (!silent) {
          toast.error(res.error || t('workbench.templates.captureFailed', '自动截取封面失败，请手动上传图片'));
        }
      } catch (err) {
        if (!silent) {
          toast.error(userFacingErrorMessage(err) || t('workbench.templates.captureFailed', '自动截取封面失败'));
        }
      } finally {
        setCapturingCover(false);
      }
    },
    [app.id, previewImages.length, t],
  );

  useEffect(() => {
    if (autoCapturedRef.current) return;
    if (previewImages.length === 0) {
      autoCapturedRef.current = true;
      void captureCurrentCover(true);
    }
  }, [previewImages.length, captureCurrentCover]);

  const handleSetAsCover = (index: number) => {
    if (index <= 0 || index >= previewImages.length) return;
    setPreviewImages((prev) => {
      const chosen = prev[index];
      if (!chosen) return prev;
      return [chosen, ...prev.slice(0, index), ...prev.slice(index + 1)];
    });
    setActiveImageIdx(0);
  };

  const handleRemoveImage = (index: number) => {
    setPreviewImages((prev) => {
      const next = prev.filter((_, i) => i !== index);
      setActiveImageIdx((cur) => {
        if (next.length === 0) return 0;
        if (cur === index) return Math.min(index, next.length - 1);
        if (cur > index) return cur - 1;
        return cur;
      });
      return next;
    });
  };

  const handleUploadFiles = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const remaining = MAX_PREVIEW_IMAGES - previewImages.length;
    if (remaining <= 0) {
      toast.warning(
        t('workbench.templates.previewMaxReached', {
          max: MAX_PREVIEW_IMAGES,
          defaultValue: `最多可添加 ${MAX_PREVIEW_IMAGES} 张预览截图`,
        }),
      );
      return;
    }
    const files = Array.from(fileList).slice(0, remaining);
    if (fileList.length > remaining) {
      toast.info(
        t('workbench.templates.previewTrimmedNotice', {
          max: MAX_PREVIEW_IMAGES,
          defaultValue: `已截取前 ${remaining} 张（最多共 ${MAX_PREVIEW_IMAGES} 张）`,
        }),
      );
    }
    const added: DraftPreviewImage[] = [];
    for (const file of files) {
      try {
        const res = await readFileAsDataUrl(file);
        added.push({
          id: `upload-${++imageSeqRef.current}`,
          previewUrl: res.dataUrl,
          kind: 'upload',
          base64: res.base64,
          mimeType: res.mimeType,
        });
      } catch (err) {
        toast.error(err instanceof Error ? err.message : String(err));
      }
    }
    if (added.length > 0) {
      setPreviewImages((prev) => {
        const next = [...prev, ...added].slice(0, MAX_PREVIEW_IMAGES);
        setActiveImageIdx(next.length - 1);
        return next;
      });
    }
  };

  const handlePublish = async () => {
    const trimmedTitle = title.trim();
    if (!trimmedTitle) {
      toast.error(t('workbench.templates.titleRequired', '请输入模板名称'));
      return;
    }
    if (target === 'team' && !teamAllOrg && teamDepartmentIds.length === 0 && teamUserIds.length === 0) {
      toast.warning(t('workbench.templates.pickScopeFirst', '请先选择可见范围'));
      onOpenTeamScopePicker();
      return;
    }
    if (!window.motusSeed?.workbenchTemplateCall) return;
    setSaving(true);
    try {
      const targetBackend: 'edge' | 'official' | 'local' =
        target === 'official' ? 'official' : edgeConnected ? 'edge' : 'local';
      const serializedPreviews: WorkbenchTemplatePreviewImageInput[] = [];
      for (const img of previewImages.slice(0, MAX_PREVIEW_IMAGES)) {
        if (img.kind === 'upload' && img.base64) {
          serializedPreviews.push({
            kind: 'upload',
            base64: img.base64,
            ...(img.mimeType ? { mimeType: img.mimeType } : {}),
          });
        } else if (img.kind === 'existing' && img.ref && img.originBackend === targetBackend) {
          serializedPreviews.push({ kind: 'existing', ref: img.ref });
        } else {
          // Cross-tier reuse (e.g. published to Edge, now also publishing to Official): convert seamlessly
          try {
            const fetched = await fetchUrlAsBase64(img.previewUrl);
            serializedPreviews.push({
              kind: 'upload',
              base64: fetched.base64,
              mimeType: fetched.mimeType,
            });
          } catch {
            // Skip unreadable legacy preview rather than blocking publish
          }
        }
      }

      const saved = await window.motusSeed.workbenchTemplateCall<WorkbenchTemplateItem>({
        kind: 'publish',
        input: {
          appId: app.id,
          target,
          title: trimmedTitle,
          description: description.trim(),
          ...(target === 'team'
            ? teamAllOrg
              ? { visibility: 'org' as const }
              : {
                  visibility: 'custom' as const,
                  departmentIds: teamDepartmentIds,
                  userIds: teamUserIds,
                }
            : target === 'personal'
              ? { visibility: 'private' as const }
              : { featured: officialFeatured, officialStatus: 'published' as const }),
          includeSampleData,
          previewImages: serializedPreviews,
          ...(serializedPreviews.length === 0 ? { removeCover: true } : {}),
        },
      });
      toast.success(
        activeExistingForTarget
          ? t('workbench.templates.updatedToast', {
              target: targetDisplayLabel,
              version: saved.version,
              defaultValue: `已更新「${targetDisplayLabel}」至 v${saved.version}`,
            })
          : t('workbench.templates.publishedToast', {
              target: targetDisplayLabel,
              defaultValue: `已发布到「${targetDisplayLabel}」`,
            }),
      );
      await onPublishedOrRemoved();
      onDone();
    } catch (err) {
      toast.error(userFacingErrorMessage(err) || t('workbench.templates.publishFailed', '发布模板失败'));
    } finally {
      setSaving(false);
    }
  };

  const handleUnpublish = async () => {
    if (!activeExistingForTarget || !window.motusSeed?.workbenchTemplateCall) return;
    const remainingTarget = otherPublishedTarget;
    const removedLabel = targetDisplayLabel;
    setRemoving(true);
    try {
      await window.motusSeed.workbenchTemplateCall({
        kind: 'unpublish',
        appId: app.id,
        target,
        templateId: activeExistingForTarget.id,
      });
      toast.success(
        t('workbench.templates.unpublishedTargetToast', {
          target: removedLabel,
          defaultValue: `已下架「${removedLabel}」`,
        }),
      );
      setConfirmingRemove(false);
      await onPublishedOrRemoved();
      if (remainingTarget) {
        handleSelectTarget(remainingTarget);
      } else {
        onDone();
      }
    } catch (err) {
      toast.error(userFacingErrorMessage(err) || t('workbench.templates.unpublishFailed', '下架模板失败'));
    } finally {
      setRemoving(false);
    }
  };

  const samplePreview = status?.sampleDataPreview;
  const hasSampleTables = Boolean(samplePreview && samplePreview.tables.length > 0);

  return (
    <div className="flex max-h-[74vh] flex-col text-xs">
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
        {/* Multi-image Preview & Cover Picker */}
        <LiquidGlassSection padded={false} className="p-2.5">
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <span className="text-[11.5px] font-medium text-foreground">
                {t('workbench.templates.previewImagesLabel', '预览图')}
              </span>
              <span className="font-mono text-[10.5px] tabular-nums text-muted-foreground">
                {previewImages.length}/{MAX_PREVIEW_IMAGES}
              </span>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              {activeImage && safeActiveIdx > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={saving}
                  onClick={() => handleSetAsCover(safeActiveIdx)}
                  className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                >
                  <Star size={11} />
                  <span>{t('workbench.templates.setAsCover', '设为封面')}</span>
                </Button>
              )}
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={capturingCover || saving || previewImages.length >= MAX_PREVIEW_IMAGES}
                onClick={() => void captureCurrentCover(false)}
                className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
              >
                {capturingCover ? <Loader2 size={11} className="animate-spin" /> : <Camera size={11} />}
                <span>{t('workbench.templates.capturePreview', '截图')}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={capturingCover || saving || previewImages.length >= MAX_PREVIEW_IMAGES}
                onClick={() => fileInputRef.current?.click()}
                className="h-6 px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
              >
                <ImagePlus size={11} />
                <span>{t('workbench.templates.uploadCover', '上传')}</span>
              </Button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={(event) => {
                const files = event.target.files;
                void handleUploadFiles(files);
                event.target.value = '';
              }}
            />
          </div>

          <div className="relative flex h-[138px] w-full items-center justify-center overflow-hidden rounded-lg border border-border/70 bg-muted/40 p-2">
            {activeImage ? (
              <img
                src={activeImage.previewUrl}
                alt={title}
                className="max-h-full max-w-full rounded-[6px] object-contain shadow-xs ring-1 ring-black/[0.06] dark:ring-white/[0.08]"
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-[11px] text-muted-foreground">
                {capturingCover ? (
                  <>
                    <Loader2 size={16} className="animate-spin" />
                    <span>{t('workbench.templates.capturingCover', '正在自动截取工作台封面…')}</span>
                  </>
                ) : (
                  <span>{t('workbench.templates.noCoverYet', '暂无预览图，可截取不同页面或批量上传（最多 6 张）')}</span>
                )}
              </div>
            )}
          </div>

          {(previewImages.length > 0 || capturingCover) && (
            <div className="mt-1.5 flex items-center gap-2 overflow-x-auto px-0.5 pt-1.5 pb-1">
              {previewImages.length === 0 ? (
                <div className="seed-skeleton-shimmer h-[32px] w-[50px] shrink-0 rounded-[6px] ring-1 ring-border/70" />
              ) : (
                <>
                  {previewImages.map((img, idx) => {
                    const selected = idx === safeActiveIdx;
                    return (
                      <div
                        key={img.id}
                        className={cn(
                          'group relative h-[32px] w-[50px] shrink-0 rounded-[6px] transition-all',
                          selected
                            ? 'ring-[1.5px] ring-foreground'
                            : 'ring-1 ring-border/80 opacity-75 hover:opacity-100',
                        )}
                      >
                        <div className="relative h-full w-full overflow-hidden rounded-[6px] bg-muted/40">
                          <button
                            type="button"
                            onClick={() => setActiveImageIdx(idx)}
                            aria-label={t('workbench.templates.selectPreviewIndex', {
                              index: idx + 1,
                              defaultValue: `查看第 ${idx + 1} 张预览图`,
                            })}
                            className="block h-full w-full cursor-pointer"
                          >
                            <img src={img.previewUrl} alt="" className="h-full w-full object-cover object-top" />
                          </button>
                          {idx === 0 && (
                            <span className="pointer-events-none absolute -inset-x-px -bottom-px bg-foreground/85 text-center text-[8.5px] leading-[13px] font-medium text-background">
                              {t('workbench.templates.coverBadge', '封面')}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleRemoveImage(idx);
                          }}
                          aria-label={t('workbench.templates.removePreviewImage', '删除截图')}
                          className="absolute -top-1 -right-1 hidden size-4 cursor-pointer place-items-center rounded-full border border-border/80 bg-card text-foreground shadow-xs group-focus-within:grid group-hover:grid"
                        >
                          <X size={8} />
                        </button>
                      </div>
                    );
                  })}
                  {previewImages.length < MAX_PREVIEW_IMAGES && (
                    <button
                      type="button"
                      disabled={saving || capturingCover}
                      onClick={() => fileInputRef.current?.click()}
                      aria-label={t('workbench.templates.addMorePreviews', '继续上传截图')}
                      className="grid h-[32px] w-[40px] shrink-0 cursor-pointer place-items-center rounded-[6px] border border-dashed border-border/80 text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground disabled:opacity-50"
                    >
                      <Plus size={13} />
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </LiquidGlassSection>

        {/* Basic Info */}
        <LiquidGlassSection padded={false} className="space-y-2 p-2.5">
          <div className="space-y-1">
            <Label htmlFor="tpl-publish-title" className="text-[11px] font-normal text-muted-foreground">
              {t('workbench.templates.publishTitleLabel', '名称')}
            </Label>
            <Input
              id="tpl-publish-title"
              type="text"
              size="xs"
              maxLength={160}
              disabled={saving}
              value={title}
              onChange={(event) => {
                userTouchedRef.current = true;
                setTitle(event.target.value);
              }}
              placeholder={app.name}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="tpl-publish-desc" className="text-[11px] font-normal text-muted-foreground">
              {t('workbench.templates.publishDescLabel', '简介')}
            </Label>
            <Textarea
              ref={descTextareaRef}
              id="tpl-publish-desc"
              rows={1}
              maxLength={600}
              disabled={saving}
              value={description}
              onChange={(event) => {
                userTouchedRef.current = true;
                setDescription(event.target.value);
              }}
              placeholder={t('workbench.templates.publishDescPlaceholder', '简单介绍用途和主要功能')}
              className="min-h-7 max-h-[112px] resize-none overflow-hidden px-2 py-1.5 text-xs leading-4"
            />
          </div>
        </LiquidGlassSection>

        {/* Publish Target */}
        <div className="px-1 pt-0.5 text-[11px] text-muted-foreground">
          {t('workbench.templates.publishTargetLabel', '发布到')}
        </div>

        <LiquidGlassSection padded={false} className="space-y-2.5 p-2.5">
          <Tabs value={target} onValueChange={(value) => handleSelectTarget(value as WorkbenchTemplatePublishTarget)}>
            <TabsList
              size="xs"
              aria-label={t('workbench.templates.publishTargetLabel', '发布到')}
              className={cn('grid w-full', effectiveCanOfficial ? 'grid-cols-3' : 'grid-cols-2')}
            >
              <TabsTrigger
                value="personal"
                disabled={saving}
                onClick={() => handleSelectTarget('personal')}
                className="gap-1 px-1.5 text-[11.5px]"
              >
                <Lock size={12} className="shrink-0" />
                <span className="truncate">{t('workbench.templates.sourceMine', '我的模板')}</span>
                {publishedPersonal && (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-emerald-500"
                    title={t('workbench.templates.tierPublishedDot', '已上架')}
                  />
                )}
              </TabsTrigger>
              <TabsTrigger
                value="team"
                disabled={saving || !edgeConnected}
                onClick={() => handleSelectTarget('team')}
                className="gap-1 px-1.5 text-[11.5px]"
              >
                <Users size={12} className="shrink-0" />
                <span className="truncate">{t('workbench.templates.sourceTeam', '企业团队')}</span>
                {publishedTeam && (
                  <span
                    className="size-1.5 shrink-0 rounded-full bg-emerald-500"
                    title={t('workbench.templates.tierPublishedDot', '已上架')}
                  />
                )}
              </TabsTrigger>
              {effectiveCanOfficial && (
                <TabsTrigger
                  value="official"
                  disabled={saving}
                  onClick={() => handleSelectTarget('official')}
                  className="gap-1 px-1.5 text-[11.5px]"
                >
                  <BadgeCheck size={12} className="shrink-0" />
                  <span className="truncate">{t('workbench.templates.sourceOfficial', '官方精选')}</span>
                  {publishedOfficial && (
                    <span
                      className="size-1.5 shrink-0 rounded-full bg-emerald-500"
                      title={t('workbench.templates.tierPublishedDot', '已上架')}
                    />
                  )}
                </TabsTrigger>
              )}
            </TabsList>
          </Tabs>

          {target === 'team' && edgeConnected && (
            <button
              type="button"
              disabled={saving}
              onClick={onOpenTeamScopePicker}
              className="flex w-full cursor-pointer items-center justify-between rounded-[10px] bg-black/[0.04] px-2.5 py-2 text-[11px] text-foreground transition-colors hover:bg-black/[0.07] dark:bg-white/[0.07] dark:hover:bg-white/[0.11]"
            >
              <span className="truncate">
                {teamAllOrg
                  ? t('workbench.templates.teamScopeOrg', '企业全员')
                  : teamDepartmentIds.length === 0 && teamUserIds.length === 0
                    ? t('workbench.templates.pickTeamScopeHint', '点击选择可见范围')
                    : [
                        teamDepartmentIds.length > 0 ? `${teamDepartmentIds.length} 个部门` : '',
                        teamUserIds.length > 0 ? `${teamUserIds.length} 位成员` : '',
                      ]
                        .filter(Boolean)
                        .join('、')}
              </span>
              <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-primary">
                <span>
                  {teamAllOrg || teamDepartmentIds.length > 0 || teamUserIds.length > 0
                    ? t('workbench.cloud.adjust', '调整')
                    : t('workbench.templates.selectScopeAction', '选择')}
                </span>
                <ChevronRight size={12} />
              </span>
            </button>
          )}

          {target === 'official' && effectiveCanOfficial && (
            <div className="flex items-center justify-between px-0.5">
              <span className="inline-flex items-center gap-1.5 text-[11.5px] text-foreground">
                <Sparkles size={12.5} className="text-muted-foreground" />
                <span>{t('workbench.templates.pinAsFeatured', '设为精选置顶')}</span>
              </span>
              <Switch
                checked={officialFeatured}
                onCheckedChange={setOfficialFeatured}
                aria-label={t('workbench.templates.pinAsFeatured', '设为精选置顶')}
              />
            </div>
          )}
        </LiquidGlassSection>

        {/* Sample Data Option */}
        <LiquidGlassSection padded={false} className="px-3 py-2.5">
          <div className="flex items-center justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
              <Database size={13.5} className="shrink-0 text-muted-foreground" />
              <span className="truncate">{t('workbench.templates.includeSampleToggle', '附带示例数据')}</span>
            </div>
            <Switch
              checked={includeSampleData}
              disabled={saving}
              onCheckedChange={setIncludeSampleData}
              aria-label={t('workbench.templates.includeSampleToggle', '附带示例数据')}
            />
          </div>

          {includeSampleData && hasSampleTables && samplePreview && (
            <div className="mt-2.5 space-y-1 border-t border-border/60 pt-2.5">
              {samplePreview.tables.map((tbl) => (
                <div key={`${tbl.storage}:${tbl.slug}`} className="flex items-center justify-between text-[11px]">
                  <span className="truncate text-foreground">{tbl.displayName}</span>
                  <span className="shrink-0 font-mono text-muted-foreground">
                    {tbl.truncated
                      ? `${tbl.cappedRowCount} / ${tbl.rowCount} 条（仅保留前 200 条）`
                      : `${tbl.rowCount} 条`}
                  </span>
                </div>
              ))}
            </div>
          )}
        </LiquidGlassSection>
      </div>

      {/* Footer */}
      <div className="shrink-0 space-y-1.5 border-t border-border/60 px-3.5 py-2.5">
        <Button
          type="button"
          size="sm"
          disabled={saving || removing || !title.trim()}
          onClick={() => void handlePublish()}
          className="w-full"
        >
          {saving ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
          <span>
            {saving
              ? t('workbench.templates.publishingAction', {
                  target: targetDisplayLabel,
                  defaultValue: `正在发布到${targetDisplayLabel}…`,
                })
              : activeExistingForTarget
                ? t('workbench.templates.updateTemplateAction', {
                    target: targetDisplayLabel,
                    version: activeExistingForTarget.version + 1,
                    defaultValue: `更新${targetDisplayLabel}（v${activeExistingForTarget.version + 1}）`,
                  })
                : t('workbench.templates.publishTemplateAction', {
                    target: targetDisplayLabel,
                    defaultValue: `发布到${targetDisplayLabel}`,
                  })}
          </span>
        </Button>

        {activeExistingForTarget && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={saving || removing}
            onClick={() => setConfirmingRemove(true)}
            className="w-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 size={12.5} />
            <span>
              {t('workbench.templates.unpublishTargetAction', {
                target: targetDisplayLabel,
                defaultValue: `下架${targetDisplayLabel}`,
              })}
            </span>
          </Button>
        )}
      </div>

      <ConfirmDialog
        open={confirmingRemove && Boolean(activeExistingForTarget)}
        title={t('workbench.templates.unpublishTargetConfirmTitle', {
          target: targetDisplayLabel,
          defaultValue: `确认下架「${targetDisplayLabel}」？`,
        })}
        description={
          otherPublishedTarget
            ? t(
                'workbench.templates.unpublishTargetConfirmDescMulti',
                '仅从当前层级下架，其他已上架层级、原工作台及已创建的工作台均不受影响。',
              )
            : t(
                'workbench.templates.unpublishConfirmDesc',
                '下架后模板库不再展示，原工作台和已创建的工作台均不受影响。',
              )
        }
        icon={
          <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-destructive/10 text-destructive">
            <Trash2 size={17} strokeWidth={1.8} />
          </span>
        }
        tone="danger"
        confirmLabel={t('workbench.templates.confirmUnpublish', '确认下架')}
        cancelLabel={t('common.cancel', '取消')}
        busy={removing}
        onConfirm={() => void handleUnpublish()}
        onCancel={() => {
          if (!removing) setConfirmingRemove(false);
        }}
      />
    </div>
  );
}
