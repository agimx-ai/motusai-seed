import {
  AlertTriangle,
  ArrowLeft,
  BadgeCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Database,
  FolderKanban,
  Images,
  LayoutGrid,
  Loader2,
  Lock,
  Palette,
  Sparkles,
  Trash2,
  Users,
  Wand2,
  X,
  icons,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import {
  Badge,
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
  EmptyState,
  ImagePreview,
  SearchInput,
  Tabs,
  TabsList,
  TabsTrigger,
  cn,
  type ImagePreviewImage,
} from '@motus-ai/seed-sdk/react';
import type {
  WorkbenchTemplateDetail,
  WorkbenchTemplateInstantiateResult,
  WorkbenchTemplateItem,
  WorkbenchTemplateListResponse,
} from '../../../shared/workbench-templates';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { userFacingErrorMessage } from '../../lib/errors';

export type WorkbenchTemplateGalleryScope = 'all' | 'official' | 'team' | 'mine';

type WorkbenchTemplateGalleryDialogProps = {
  open: boolean;
  canPublishOfficial?: boolean;
  onClose: () => void;
  onStartBlank?: () => void;
  onImportSeedApp?: () => void;
  onTemplateRemoved?: () => Promise<void> | void;
  onInstantiated: (result: WorkbenchTemplateInstantiateResult, mode: 'use' | 'customize') => Promise<void> | void;
};

const DEFAULT_SECTION_LIMIT = 6;

function resolveTemplateAppIcon(iconName: string | undefined) {
  const iconKey = iconName?.replace(
    /(^|-)([a-z0-9])/g,
    (_match, _dash: string, char: string) => char.toUpperCase(),
  );
  return iconKey ? (icons[iconKey as keyof typeof icons] ?? LayoutGrid) : LayoutGrid;
}

function TemplatePreviewArtwork({
  coverUrl,
  previewCount = 0,
  title,
  includeSampleData,
  sampleRowCount,
  docked = false,
  className,
}: {
  coverUrl: string | null;
  previewCount?: number;
  title: string;
  includeSampleData: boolean;
  sampleRowCount: number;
  docked?: boolean;
  className?: string;
}) {
  const { t } = useTranslation();
  return (
    <div
      className={cn(
        'relative w-full overflow-hidden bg-card',
        docked
          ? 'h-[136px] rounded-t-[10px] border-x border-t border-border/80 shadow-[0_-2px_10px_rgba(15,23,42,0.03)] dark:shadow-none'
          : 'aspect-[16/10] rounded-xl border border-border/80 bg-muted/30',
        className,
      )}
    >
      {coverUrl ? (
        <img
          src={coverUrl}
          alt={title}
          loading="lazy"
          className="h-full w-full object-cover object-top transition-transform duration-300 group-hover:scale-[1.02]"
        />
      ) : (
        <div aria-hidden="true" className="flex h-full w-full flex-col gap-2.5 p-3 text-left">
          <div className="flex items-center justify-between gap-2">
            <div className="h-2 w-16 rounded-full bg-foreground/[0.09]" />
            <div className="flex gap-1">
              <span className="h-2 w-6 rounded-full bg-foreground/[0.11]" />
              <span className="h-2 w-6 rounded-full bg-foreground/[0.06]" />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {Array.from({ length: 3 }, (_, idx) => (
              <div key={idx} className="rounded-md bg-foreground/[0.04] p-1.5">
                <div className="h-1.5 w-8 rounded bg-foreground/[0.09]" />
                <div className="mt-1.5 h-3 w-9 rounded bg-foreground/[0.07]" />
              </div>
            ))}
          </div>
          <div className="space-y-1.5 rounded-md border border-border/70 p-2">
            <div className="flex items-center gap-2">
              <div className="h-1.5 flex-1 rounded bg-foreground/[0.08]" />
              <div className="h-1.5 w-10 rounded bg-foreground/[0.06]" />
            </div>
            <div className="flex items-center gap-2">
              <div className="h-1.5 flex-1 rounded bg-foreground/[0.05]" />
              <div className="h-1.5 w-12 rounded bg-foreground/[0.05]" />
            </div>
          </div>
        </div>
      )}
      {docked && previewCount > 1 && (
        <Badge
          variant="outline"
          className="pointer-events-none absolute bottom-2 left-2 gap-1 bg-card/90 px-1.5 py-0 text-[10px] tabular-nums text-foreground backdrop-blur-md"
        >
          <Images size={10} className="text-muted-foreground" />
          <span>{previewCount}</span>
        </Badge>
      )}
      {includeSampleData && sampleRowCount > 0 && (
        <Badge
          variant="outline"
          className="pointer-events-none absolute right-2 bottom-2 bg-card/90 px-1.5 py-0 text-[10px] text-foreground backdrop-blur-md"
        >
          <Database size={10} className="text-muted-foreground" />
          <span>
            {t('workbench.templates.sampleDataTag', {
              count: sampleRowCount,
              defaultValue: '含示例数据',
            })}
          </span>
        </Badge>
      )}
    </div>
  );
}

function TemplatePreviewCarousel({
  templateId,
  previewUrls,
  coverUrl,
  title,
  includeSampleData,
  sampleRowCount,
  keyboardDisabled = false,
  onOpenLightbox,
}: {
  templateId: string;
  previewUrls?: string[];
  coverUrl: string | null;
  title: string;
  includeSampleData: boolean;
  sampleRowCount: number;
  keyboardDisabled?: boolean;
  onOpenLightbox?: (slides: ImagePreviewImage[], index: number) => void;
}) {
  const { t } = useTranslation();
  const images = useMemo(() => {
    if (Array.isArray(previewUrls) && previewUrls.length > 0) return previewUrls;
    return coverUrl ? [coverUrl] : [];
  }, [previewUrls, coverUrl]);

  const lightboxSlides = useMemo<ImagePreviewImage[]>(
    () =>
      images.map((src, idx) => ({
        src,
        alt: images.length > 1 ? `${title} (${idx + 1}/${images.length})` : title,
      })),
    [images, title],
  );

  const [activeIndex, setActiveIndex] = useState(0);
  const pointerStartXRef = useRef<number | null>(null);
  const suppressClickRef = useRef(false);
  const wheelLockUntilRef = useRef(0);

  useEffect(() => {
    setActiveIndex(0);
  }, [templateId]);

  const safeIndex = images.length === 0 ? 0 : Math.min(activeIndex, images.length - 1);
  const hasMultiple = images.length > 1;

  const goPrev = useCallback(() => {
    setActiveIndex((idx) => (idx > 0 ? idx - 1 : idx));
  }, []);

  const goNext = useCallback(() => {
    setActiveIndex((idx) => (idx < images.length - 1 ? idx + 1 : idx));
  }, [images.length]);

  useEffect(() => {
    if (!hasMultiple || keyboardDisabled) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) {
        return;
      }
      if (event.key === 'ArrowLeft') {
        event.preventDefault();
        goPrev();
      } else if (event.key === 'ArrowRight') {
        event.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasMultiple, keyboardDisabled, goPrev, goNext]);

  const handleOpenFullscreen = (index: number) => {
    if (!onOpenLightbox || lightboxSlides.length === 0) return;
    onOpenLightbox(lightboxSlides, index);
  };

  if (images.length === 0) {
    return (
      <div className="w-full">
        <TemplatePreviewArtwork
          coverUrl={null}
          title={title}
          includeSampleData={includeSampleData}
          sampleRowCount={sampleRowCount}
          className="h-[396px] aspect-auto rounded-2xl border-border/80 bg-muted/40"
        />
      </div>
    );
  }

  if (!hasMultiple) {
    return (
      <div className="w-full">
        <div className="relative flex h-[396px] w-full items-center justify-center overflow-hidden rounded-2xl border border-border/80 bg-muted/40 p-3">
          <img
            src={images[0]}
            alt={title}
            draggable={false}
            title={t('workbench.templates.clickToZoomPreview', '点击查看大图')}
            onClick={() => handleOpenFullscreen(0)}
            className="max-h-full max-w-full cursor-zoom-in rounded-lg object-contain shadow-[0_6px_24px_-10px_rgba(15,23,42,0.16)] ring-1 ring-black/[0.06] transition-transform duration-200 hover:scale-[1.008] dark:shadow-[0_10px_30px_-10px_rgba(0,0,0,0.5)] dark:ring-white/[0.08]"
          />
          {includeSampleData && sampleRowCount > 0 && (
            <Badge
              variant="outline"
              className="pointer-events-none absolute right-3 bottom-3 bg-card/90 px-2 py-0.5 text-[10.5px] text-foreground backdrop-blur-md"
            >
              <Database size={10} className="text-muted-foreground" />
              <span>
                {t('workbench.templates.sampleDataTag', {
                  count: sampleRowCount,
                  defaultValue: '含示例数据',
                })}
              </span>
            </Badge>
          )}
        </div>
      </div>
    );
  }

  const isFirst = safeIndex === 0;
  const isLast = safeIndex === images.length - 1;

  return (
    <div className="w-full">
      <div
        className="group/carousel relative h-[396px] w-full overflow-hidden rounded-2xl border border-border/80 bg-muted/40 select-none"
        onPointerDown={(event) => {
          pointerStartXRef.current = event.clientX;
          suppressClickRef.current = false;
        }}
        onPointerUp={(event) => {
          if (pointerStartXRef.current === null) return;
          const dx = event.clientX - pointerStartXRef.current;
          pointerStartXRef.current = null;
          if (Math.abs(dx) >= 8) {
            suppressClickRef.current = true;
          }
          if (dx <= -40) goNext();
          else if (dx >= 40) goPrev();
        }}
        onPointerCancel={() => {
          pointerStartXRef.current = null;
        }}
        onWheel={(event) => {
          if (Math.abs(event.deltaX) <= Math.abs(event.deltaY) || Math.abs(event.deltaX) < 24) return;
          const now = Date.now();
          if (now < wheelLockUntilRef.current) return;
          wheelLockUntilRef.current = now + 320;
          if (event.deltaX > 0) goNext();
          else goPrev();
        }}
      >
        <div
          className="flex h-full w-full transition-transform duration-300 ease-out"
          style={{ transform: `translateX(-${safeIndex * 100}%)` }}
        >
          {images.map((url, idx) => (
            <div key={`${templateId}-slide-${idx}`} className="flex h-full w-full shrink-0 items-center justify-center p-3">
              <img
                src={url}
                alt={`${title} (${idx + 1}/${images.length})`}
                draggable={false}
                title={t('workbench.templates.clickToZoomPreview', '点击查看大图')}
                onClick={() => {
                  if (suppressClickRef.current) {
                    suppressClickRef.current = false;
                    return;
                  }
                  handleOpenFullscreen(idx);
                }}
                className="max-h-full max-w-full cursor-zoom-in rounded-lg object-contain shadow-[0_6px_24px_-10px_rgba(15,23,42,0.16)] ring-1 ring-black/[0.06] transition-transform duration-200 hover:scale-[1.008] dark:shadow-[0_10px_30px_-10px_rgba(0,0,0,0.5)] dark:ring-white/[0.08]"
              />
            </div>
          ))}
        </div>

        {!isFirst && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              goPrev();
            }}
            aria-label={t('workbench.templates.prevPreview', '上一张预览图')}
            className="absolute top-1/2 left-3 z-10 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-border/80 bg-card/90 text-foreground opacity-0 shadow-md backdrop-blur-md transition-all group-hover/carousel:opacity-100 hover:scale-105 hover:bg-card focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
          >
            <ChevronLeft size={16} />
          </button>
        )}
        {!isLast && (
          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              goNext();
            }}
            aria-label={t('workbench.templates.nextPreview', '下一张预览图')}
            className="absolute top-1/2 right-3 z-10 grid size-9 -translate-y-1/2 cursor-pointer place-items-center rounded-full border border-border/80 bg-card/90 text-foreground opacity-0 shadow-md backdrop-blur-md transition-all group-hover/carousel:opacity-100 hover:scale-105 hover:bg-card focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
          >
            <ChevronRight size={16} />
          </button>
        )}

        {includeSampleData && sampleRowCount > 0 && (
          <Badge
            variant="outline"
            className="pointer-events-none absolute right-3 bottom-3 bg-card/90 px-2 py-0.5 text-[10.5px] text-foreground backdrop-blur-md"
          >
            <Database size={10} className="text-muted-foreground" />
            <span>
              {t('workbench.templates.sampleDataTag', {
                count: sampleRowCount,
                defaultValue: '含示例数据',
              })}
            </span>
          </Badge>
        )}
      </div>

      {/* Minimal Pill-Dot Pagination */}
      <div className="mt-3.5 flex items-center justify-center gap-2">
        {images.map((_url, idx) => {
          const active = idx === safeIndex;
          return (
            <button
              key={`${templateId}-dot-${idx}`}
              type="button"
              onClick={() => setActiveIndex(idx)}
              aria-label={t('workbench.templates.selectPreviewIndex', {
                index: idx + 1,
                defaultValue: `查看第 ${idx + 1} 张预览图`,
              })}
              aria-current={active ? 'true' : undefined}
              className={cn(
                'relative h-1.5 cursor-pointer rounded-full transition-all duration-200 before:absolute before:-inset-x-1 before:-inset-y-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/25',
                active
                  ? 'w-6 bg-foreground'
                  : 'w-1.5 bg-muted-foreground/35 hover:bg-muted-foreground/65',
              )}
            />
          );
        })}
      </div>
    </div>
  );
}

function SourceBadge({
  source,
  featured: _featured,
}: {
  source: WorkbenchTemplateItem['source'];
  featured?: boolean;
}) {
  const { t } = useTranslation();
  if (source === 'official') {
    return (
      <Badge variant="secondary" className="border-info-border bg-info-soft px-1.5 py-0 text-[11px] text-info">
        <BadgeCheck size={11} />
        <span>{t('workbench.templates.sourceOfficial', '官方精选')}</span>
      </Badge>
    );
  }
  if (source === 'team') {
    return (
      <Badge variant="success" className="px-1.5 py-0 text-[11px]">
        <Users size={10} />
        <span>{t('workbench.templates.sourceTeam', '企业团队')}</span>
      </Badge>
    );
  }
  return (
    <Badge variant="secondary" className="px-1.5 py-0 text-[11px] text-muted-foreground">
      <Lock size={10} />
      <span>{t('workbench.templates.sourceMine', '我的模板')}</span>
    </Badge>
  );
}

export function WorkbenchTemplateGalleryDialog({
  open,
  canPublishOfficial = false,
  onClose,
  onTemplateRemoved,
  onInstantiated,
}: WorkbenchTemplateGalleryDialogProps) {
  const { t } = useTranslation();
  const [scope, setScope] = useState<WorkbenchTemplateGalleryScope>('all');
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [listData, setListData] = useState<WorkbenchTemplateListResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({});

  const [selectedPreview, setSelectedPreview] = useState<WorkbenchTemplateItem | null>(null);
  const [previewDetail, setPreviewDetail] = useState<WorkbenchTemplateDetail | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [instantiating, setInstantiating] = useState(false);
  const [confirmingUnpublish, setConfirmingUnpublish] = useState(false);
  const [removingTemplate, setRemovingTemplate] = useState(false);
  const [lightboxState, setLightboxState] = useState<{
    images: ImagePreviewImage[];
    initialIndex: number;
    title: string;
  } | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const loadSeqRef = useRef(0);
  const previewSeqRef = useRef(0);

  const fetchTemplates = useCallback(
    async (searchText = '') => {
      if (!window.motusSeed?.workbenchTemplateCall) return;
      const seq = ++loadSeqRef.current;
      setLoading(true);
      setLoadError(null);
      try {
        const res = await window.motusSeed.workbenchTemplateCall<WorkbenchTemplateListResponse>({
          kind: 'list',
          scope: 'all',
          ...(searchText.trim() ? { query: searchText.trim() } : {}),
        });
        if (seq !== loadSeqRef.current) return;
        setListData(res);
      } catch (err) {
        if (seq !== loadSeqRef.current) return;
        setLoadError(userFacingErrorMessage(err) || t('workbench.templates.loadFailed', '加载模板库失败'));
      } finally {
        if (seq === loadSeqRef.current) setLoading(false);
      }
    },
    [t],
  );

  useEffect(() => {
    if (!open) {
      setSelectedPreview(null);
      setPreviewDetail(null);
      setPreviewError(null);
      setInstantiating(false);
      setConfirmingUnpublish(false);
      setRemovingTemplate(false);
      setLightboxState(null);
      return;
    }
    const timer = window.setTimeout(() => {
      void fetchTemplates(query);
    }, query ? 220 : 0);
    return () => window.clearTimeout(timer);
  }, [open, query, fetchTemplates]);

  const openPreview = useCallback(
    async (item: WorkbenchTemplateItem) => {
      setSelectedPreview(item);
      setPreviewDetail(null);
      setPreviewError(null);
      setLightboxState(null);
      if (!window.motusSeed?.workbenchTemplateCall) return;
      const seq = ++previewSeqRef.current;
      setPreviewLoading(true);
      try {
        const detail = await window.motusSeed.workbenchTemplateCall<WorkbenchTemplateDetail>({
          kind: 'detail',
          templateId: item.id,
          source: item.source,
        });
        if (seq !== previewSeqRef.current) return;
        setPreviewDetail(detail);
      } catch (err) {
        if (seq !== previewSeqRef.current) return;
        setPreviewError(userFacingErrorMessage(err) || t('workbench.templates.detailLoadFailed', '加载模板详情失败'));
      } finally {
        if (seq === previewSeqRef.current) setPreviewLoading(false);
      }
    },
    [t],
  );

  const handleInstantiate = async (mode: 'use' | 'customize') => {
    const target = previewDetail ?? selectedPreview;
    if (!target || instantiating || removingTemplate || !window.motusSeed?.workbenchTemplateCall) return;
    setInstantiating(true);
    try {
      const result = await window.motusSeed.workbenchTemplateCall<WorkbenchTemplateInstantiateResult>({
        kind: 'instantiate',
        input: {
          templateId: target.id,
          source: target.source,
          title: target.title,
        },
      });
      await onInstantiated(result, mode);
      onClose();
    } catch (err) {
      toast.error(userFacingErrorMessage(err) || t('workbench.templates.instantiateFailed', '使用模板创建工作台失败'));
    } finally {
      setInstantiating(false);
    }
  };

  const handleUnpublishSelected = async () => {
    const target = previewDetail ?? selectedPreview;
    if (!target || removingTemplate || !window.motusSeed?.workbenchTemplateCall) return;
    setRemovingTemplate(true);
    try {
      const publishTarget =
        target.source === 'official' ? 'official' : target.source === 'team' ? 'team' : 'personal';
      await window.motusSeed.workbenchTemplateCall({
        kind: 'unpublish',
        target: publishTarget,
        templateId: target.id,
      });
      toast.success(
        t('workbench.templates.unpublishedTemplateToast', {
          title: target.title,
          defaultValue: `已下架模板「${target.title}」`,
        }),
      );
      setConfirmingUnpublish(false);
      setSelectedPreview(null);
      setPreviewDetail(null);
      setPreviewError(null);
      await fetchTemplates(query);
      await onTemplateRemoved?.();
    } catch (err) {
      toast.error(userFacingErrorMessage(err) || t('workbench.templates.unpublishFailed', '下架模板失败'));
    } finally {
      setRemovingTemplate(false);
    }
  };

  const templates = listData?.templates ?? [];
  const officialTemplates = useMemo(() => templates.filter((item) => item.source === 'official'), [templates]);
  const teamTemplates = useMemo(() => templates.filter((item) => item.source === 'team'), [templates]);
  const mineTemplates = useMemo(
    () => templates.filter((item) => item.source === 'personal' || item.source === 'local'),
    [templates],
  );

  const activeList = useMemo(() => {
    if (scope === 'official') return officialTemplates;
    if (scope === 'team') return teamTemplates;
    if (scope === 'mine') return mineTemplates;
    return templates;
  }, [mineTemplates, officialTemplates, scope, teamTemplates, templates]);

  const renderTemplateCard = (item: WorkbenchTemplateItem) => (
    <button
      key={`${item.source}:${item.id}`}
      type="button"
      onClick={() => void openPreview(item)}
      className="group flex h-[224px] cursor-pointer flex-col overflow-hidden rounded-xl border border-border/80 bg-muted/35 pt-3.5 text-left transition-all duration-150 hover:border-foreground/20 hover:bg-muted/55 hover:shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20"
    >
      <div className="px-4 pb-2.5">
        <h4 className="m-0 truncate text-[13.5px] font-semibold text-foreground">{item.title}</h4>
        <p className="mt-1 mb-0 line-clamp-2 text-xs leading-[17px] text-muted-foreground">
          {item.description || t('workbench.templates.noDescription', '基于此模板快速搭建你的业务工作台')}
        </p>
      </div>

      <div className="mt-auto px-3.5">
        <TemplatePreviewArtwork
          docked
          coverUrl={item.coverUrl}
          previewCount={item.previewUrls?.length ?? (item.coverUrl ? 1 : 0)}
          title={item.title}
          includeSampleData={item.includeSampleData}
          sampleRowCount={item.sampleRowCount}
        />
      </div>
    </button>
  );

  const renderSection = (
    sectionKey: 'official' | 'team' | 'mine',
    heading: string,
    sectionItems: WorkbenchTemplateItem[],
    emptyHint?: string,
  ) => {
    const expanded = Boolean(expandedSections[sectionKey]);
    const visibleItems = expanded ? sectionItems : sectionItems.slice(0, DEFAULT_SECTION_LIMIT);
    const hasMore = sectionItems.length > DEFAULT_SECTION_LIMIT;

    return (
      <section key={sectionKey} className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="m-0 text-[13.5px] font-semibold tracking-tight text-foreground">{heading}</h3>
            <span className="text-xs tabular-nums text-muted-foreground">{sectionItems.length}</span>
          </div>
          {sectionKey === 'team' && listData && !listData.edgeConnected && (
            <span className="text-[11.5px] text-muted-foreground">
              {t('workbench.templates.edgeDisconnectedHint', '未连接企业节点，连接后将自动同步企业团队模板')}
            </span>
          )}
        </div>

        {sectionItems.length === 0 ? (
          emptyHint ? (
            <div className="rounded-xl border border-dashed border-border bg-muted/20 px-4 py-5 text-center text-xs text-muted-foreground">
              {emptyHint}
            </div>
          ) : null
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
              {visibleItems.map(renderTemplateCard)}
            </div>
            {hasMore && (
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setExpandedSections((prev) => ({ ...prev, [sectionKey]: !prev[sectionKey] }))}
                className="text-muted-foreground hover:text-foreground"
              >
                <span>
                  {expanded
                    ? t('workbench.templates.collapseMore', '收起')
                    : t('workbench.templates.expandMore', {
                        count: sectionItems.length - DEFAULT_SECTION_LIMIT,
                        defaultValue: `展开更多 (${sectionItems.length - DEFAULT_SECTION_LIMIT})`,
                      })}
                </span>
                <ChevronDown size={13} className={cn('transition-transform', expanded && 'rotate-180')} />
              </Button>
            )}
          </>
        )}
      </section>
    );
  };

  const detailModel = previewDetail ?? selectedPreview;
  const dependencies = previewDetail?.dependencies ?? [];
  const missingDepCount = dependencies.filter((d) => d.status === 'missing').length;
  const recommendCustomize = missingDepCount > 0;
  const hasStructuredContents = Boolean(
    detailModel &&
      (detailModel.manifestSummary.collections.length > 0 ||
        detailModel.manifestSummary.playbooks.length > 0 ||
        detailModel.manifestSummary.functions.length > 0 ||
        (detailModel.manifestSummary.theme && detailModel.manifestSummary.theme.kind !== 'follow-app') ||
        (detailModel.includeSampleData && detailModel.sampleRowCount > 0)),
  );
  const showDependenciesCard = dependencies.length > 0;

  const emptyTitle =
    scope === 'team' && listData && !listData.edgeConnected
      ? t('workbench.templates.teamNeedsEdgeTitle', '尚未连接企业节点')
      : query.trim()
        ? t('workbench.templates.searchEmptyTitle', '未找到匹配的模板')
        : scope === 'all'
          ? t('workbench.templates.emptyTitle', '暂无模板')
          : t('workbench.templates.emptyTabTitle', '该分组暂无模板');
  const emptyDescription =
    scope === 'team' && listData && !listData.edgeConnected
      ? t('workbench.templates.edgeConnectToViewTeam', '连接企业节点后，可在此浏览和一键复用团队成员发布的企业模板。')
      : query.trim()
        ? t('workbench.templates.searchEmptyDesc', '试试更换关键词，或直接创建空白工作台。')
        : scope === 'mine'
          ? t(
              'workbench.templates.emptyMineDesc',
              '在工作台右上角点「发布 → 发布为模板」，即可保存到我的模板',
            )
          : scope === 'team'
            ? t(
                'workbench.templates.emptyTeamDesc',
                '团队成员发布到企业团队的模板会显示在这里',
              )
            : scope === 'official'
              ? t(
                  'workbench.templates.emptyOfficialDesc',
                  '官方精选模板正在陆续上架',
                )
              : t(
                  'workbench.templates.emptyDesc',
                  '在工作台右上角点「发布 → 发布为模板」，即可保存供自己或团队复用',
                );
  const isShowingEmptyState =
    !(loading && !listData) &&
    (Boolean(loadError) || (scope === 'all' ? templates.length === 0 : activeList.length === 0));

  return (
    <>
    <DialogRoot
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          if (instantiating || lightboxState) return;
          if (selectedPreview) {
            setSelectedPreview(null);
            setPreviewDetail(null);
            setPreviewError(null);
            return;
          }
          onClose();
        }
      }}
    >
      <DialogContent
        hideClose
        onPointerDownOutside={(event) => {
          if (lightboxState || confirmingUnpublish || removingTemplate) event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (lightboxState || confirmingUnpublish || removingTemplate) event.preventDefault();
        }}
        onEscapeKeyDown={(event) => {
          if (instantiating || lightboxState || confirmingUnpublish || removingTemplate) {
            event.preventDefault();
            return;
          }
          if (selectedPreview) {
            event.preventDefault();
            setSelectedPreview(null);
            setPreviewDetail(null);
            setPreviewError(null);
          }
        }}
        className="flex h-[min(680px,calc(100vh-72px))] w-[min(920px,calc(100vw-48px))] max-w-[920px] flex-col gap-0 p-0"
      >
        <DialogTitle className="sr-only">
          {selectedPreview ? selectedPreview.title : t('workbench.templates.dialogTitle', '工作台模板')}
        </DialogTitle>
        <DialogDescription className="sr-only">
          {t('workbench.templates.dialogDesc', '浏览官方精选、企业团队与个人工作台模板并快速复用')}
        </DialogDescription>

        {/* Shared Top Bar — keeps title/back row and close button locked at identical coordinates */}
        <div className="flex shrink-0 items-center justify-between gap-3 px-6 pt-5 pb-3">
          {selectedPreview && detailModel ? (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={instantiating}
              onClick={() => {
                setSelectedPreview(null);
                setPreviewDetail(null);
                setPreviewError(null);
              }}
              className="-ml-2 text-muted-foreground hover:text-foreground"
            >
              <ArrowLeft size={14} />
              <span>{t('workbench.templates.backToGallery', '返回模板库')}</span>
            </Button>
          ) : (
            <h2 className="m-0 truncate text-[16px] leading-7 font-semibold tracking-tight text-foreground">
              {t('workbench.templates.dialogTitle', '工作台模板')}
            </h2>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            disabled={instantiating}
            onClick={onClose}
            aria-label={t('common.close', '关闭')}
            className="-mr-1.5 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <X size={16} />
          </Button>
        </div>

        {/* Body */}
        {selectedPreview && detailModel ? (
          (() => {
            const DetailAppIcon = resolveTemplateAppIcon(detailModel.icon);
            const authorLabel = detailModel.authorName
              ? detailModel.authorName
              : detailModel.source === 'official'
                ? t('workbench.templates.officialAuthor', 'MotusAI 官方')
                : t('workbench.templates.localAuthor', '本机模板');
            return (
              <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-card">
                {/* Seamless Scrollable App Store Detail Canvas (reserved 12px scrollbar track + pr-3 = exact 24px right inset) */}
                <div className="min-h-0 flex-1 overflow-y-scroll pr-3 pb-6 pl-6">
                  {/* App Store Hero Header */}
                  <div className="pt-1 pb-5">
                    <div className="flex items-center justify-between gap-5">
                      <div className="flex min-w-0 items-center gap-4">
                        <span className="grid size-14 shrink-0 place-items-center rounded-[14px] border border-border/80 bg-muted/60 text-foreground/85">
                          <DetailAppIcon size={24} strokeWidth={1.7} aria-hidden="true" />
                        </span>
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="m-0 text-[20px] font-semibold leading-tight tracking-tight text-foreground">
                              {detailModel.title}
                            </h3>
                            <SourceBadge source={detailModel.source} featured={detailModel.featured} />
                          </div>
                          <p className="mt-1 mb-0 line-clamp-2 text-[13px] leading-snug text-muted-foreground">
                            {detailModel.description ||
                              t('workbench.templates.noDescription', '基于此模板快速搭建你的业务工作台')}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        {(detailModel.source === 'official'
                          ? canPublishOfficial
                          : detailModel.source === 'local' || detailModel.isOwner) && (
                          <Button
                            type="button"
                            variant="outline"
                            size="default"
                            disabled={instantiating || removingTemplate}
                            onClick={() => setConfirmingUnpublish(true)}
                            className="shrink-0 rounded-full px-3.5 text-muted-foreground hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                          >
                            <Trash2 size={14} />
                            <span>{t('workbench.templates.unpublishShortAction', '下架')}</span>
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="default"
                          size="default"
                          disabled={instantiating || removingTemplate}
                          onClick={() => void handleInstantiate(recommendCustomize ? 'customize' : 'use')}
                          className="shrink-0 rounded-full px-5"
                        >
                          {instantiating ? (
                            <Loader2 size={14} className="animate-spin" />
                          ) : recommendCustomize ? (
                            <Wand2 size={14} />
                          ) : (
                            <Sparkles size={14} />
                          )}
                          <span>
                            {recommendCustomize
                              ? t('workbench.templates.useAndAdaptDeps', '使用并适配依赖')
                              : t('workbench.templates.useTemplate', '使用此模板')}
                          </span>
                        </Button>
                      </div>
                    </div>

                    {/* App Store Hairline Metadata Strip */}
                    <div className="mt-4 grid grid-cols-4 divide-x divide-border/70 border-y border-border/70 py-2.5 text-center">
                      <div className="min-w-0 px-2">
                        <div className="text-[11px] text-muted-foreground">
                          {t('workbench.templates.metaAuthorLabel', '作者')}
                        </div>
                        <div className="mt-0.5 truncate text-xs font-semibold text-foreground">{authorLabel}</div>
                      </div>
                      <div className="min-w-0 px-2">
                        <div className="text-[11px] text-muted-foreground">
                          {t('workbench.templates.metaVersionLabel', '版本')}
                        </div>
                        <div className="mt-0.5 font-mono text-xs font-semibold text-foreground">
                          v{detailModel.version}
                        </div>
                      </div>
                      <div className="min-w-0 px-2">
                        <div className="text-[11px] text-muted-foreground">
                          {t('workbench.templates.metaUseCountLabel', '使用次数')}
                        </div>
                        <div className="mt-0.5 text-xs font-semibold tabular-nums text-foreground">
                          {t('workbench.templates.useCountCompact', {
                            count: detailModel.useCount,
                            defaultValue: `${detailModel.useCount} 次`,
                          })}
                        </div>
                      </div>
                      <div className="min-w-0 px-2">
                        <div className="text-[11px] text-muted-foreground">
                          {t('workbench.templates.metaEnvLabel', '运行环境')}
                        </div>
                        <div className="mt-0.5 text-xs font-semibold">
                          {previewLoading ? (
                            <Loader2 size={12} className="inline animate-spin text-muted-foreground" />
                          ) : missingDepCount > 0 ? (
                            <span className="text-warning">
                              {t('workbench.templates.metaEnvNeedAdapt', {
                                count: missingDepCount,
                                defaultValue: `需适配 ${missingDepCount} 项`,
                              })}
                            </span>
                          ) : (
                            <span className="text-success">
                              {t('workbench.templates.readyOutOfTheBoxShort', '开箱即用')}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Full-Width Uncropped Showcase Gallery */}
                  <TemplatePreviewCarousel
                    templateId={detailModel.id}
                    previewUrls={detailModel.previewUrls}
                    coverUrl={detailModel.coverUrl}
                    title={detailModel.title}
                    includeSampleData={detailModel.includeSampleData}
                    sampleRowCount={detailModel.sampleRowCount}
                    keyboardDisabled={Boolean(lightboxState) || confirmingUnpublish}
                    onOpenLightbox={(slides, initialIndex) =>
                      setLightboxState({
                        images: slides,
                        initialIndex,
                        title: detailModel.title,
                      })
                    }
                  />

                  {/* On-demand Structured Contents & Dependencies */}
                  {(previewError || hasStructuredContents || showDependenciesCard) && (
                    <div className="mt-6 space-y-3 border-t border-border/60 pt-5">
                      {previewError && (
                        <div className="rounded-xl border border-warning/30 bg-warning-soft px-3 py-2 text-xs text-warning">
                          {previewError}
                        </div>
                      )}

                      <div
                        className={cn(
                          'grid grid-cols-1 gap-3.5',
                          hasStructuredContents && showDependenciesCard && 'md:grid-cols-2',
                        )}
                      >
                        {hasStructuredContents && (
                          <div className="space-y-2.5 rounded-xl border border-border/75 bg-muted/25 p-3.5 text-xs">
                            <div className="font-medium text-foreground">
                              {t('workbench.templates.includedContents', '模板包含内容')}
                            </div>

                            {detailModel.manifestSummary.collections.length > 0 && (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between text-muted-foreground">
                                  <span className="inline-flex items-center gap-1.5">
                                    <Database size={13} />
                                    <span>{t('workbench.templates.includedTables', '数据表结构')}</span>
                                  </span>
                                  <span className="font-mono text-[11px]">
                                    {detailModel.manifestSummary.collections.length}
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-1.5 pl-4">
                                  {detailModel.manifestSummary.collections.map((col) => (
                                    <Badge key={col.slug} variant="outline" className="text-[11px] font-normal">
                                      <span>{col.displayName}</span>
                                      {col.fieldCount > 0 && (
                                        <span className="text-muted-foreground">({col.fieldCount})</span>
                                      )}
                                      {col.sampleRowCount && col.sampleRowCount > 0 ? (
                                        <span className="text-info">· {col.sampleRowCount}</span>
                                      ) : null}
                                    </Badge>
                                  ))}
                                </div>
                              </div>
                            )}

                            {detailModel.includeSampleData && detailModel.sampleRowCount > 0 && (
                              <div className="rounded-lg border border-info-border bg-info-soft px-2.5 py-1.5 text-[11px] leading-relaxed text-info">
                                {t('workbench.templates.sampleDataReadyHint', {
                                  count: detailModel.sampleRowCount,
                                  defaultValue: `包含 ${detailModel.sampleRowCount} 条演示示例数据，创建后顶部提供「一键清空示例数据」且不会误删你新增的数据。`,
                                })}
                              </div>
                            )}

                            {detailModel.manifestSummary.playbooks.length > 0 && (
                              <div className="space-y-1.5 border-t border-border/60 pt-2.5 first:border-t-0 first:pt-0">
                                <div className="flex items-center justify-between text-muted-foreground">
                                  <span className="inline-flex items-center gap-1.5">
                                    <FolderKanban size={13} />
                                    <span>{t('workbench.templates.includedPlaybooks', '随包代劳剧本')}</span>
                                  </span>
                                  <span className="font-mono text-[11px]">
                                    {detailModel.manifestSummary.playbooks.length}
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-1.5 pl-4">
                                  {detailModel.manifestSummary.playbooks.map((pb) => (
                                    <Badge key={pb.slug} variant="outline" className="text-[11px] font-normal">
                                      <span>{pb.name}</span>
                                      <span className="text-muted-foreground">
                                        ({pb.stepCount} {t('workbench.templates.stepsUnit', '步')})
                                      </span>
                                    </Badge>
                                  ))}
                                </div>
                              </div>
                            )}

                            {detailModel.manifestSummary.functions.length > 0 && (
                              <div className="space-y-1.5 border-t border-border/60 pt-2.5 first:border-t-0 first:pt-0">
                                <div className="flex items-center justify-between text-muted-foreground">
                                  <span className="inline-flex items-center gap-1.5">
                                    <Code2 size={13} />
                                    <span>{t('workbench.templates.includedFunctions', '服务端函数')}</span>
                                  </span>
                                  <span className="font-mono text-[11px]">
                                    {detailModel.manifestSummary.functions.length}
                                  </span>
                                </div>
                                <div className="flex flex-wrap gap-1.5 pl-4">
                                  {detailModel.manifestSummary.functions.map((fn) => (
                                    <Badge key={fn.slug} variant="outline" className="text-[11px] font-normal">
                                      {fn.name}
                                    </Badge>
                                  ))}
                                </div>
                              </div>
                            )}

                            {detailModel.manifestSummary.theme &&
                              detailModel.manifestSummary.theme.kind !== 'follow-app' && (
                                <div className="flex items-center justify-between border-t border-border/60 pt-2.5 text-muted-foreground first:border-t-0 first:pt-0">
                                  <span className="inline-flex items-center gap-1.5">
                                    <Palette size={13} />
                                    <span>{t('workbench.templates.includedTheme', '专属外观主题')}</span>
                                  </span>
                                  <span className="text-foreground">
                                    {t('workbench.templates.themeIncluded', '随模板保留')}
                                  </span>
                                </div>
                              )}
                          </div>
                        )}

                        {showDependenciesCard && (
                          <div className="space-y-2 rounded-xl border border-border/75 bg-muted/25 p-3.5 text-xs">
                            <div className="flex items-center justify-between">
                              <span className="font-medium text-foreground">
                                {t('workbench.templates.dependenciesTitle', '外部依赖检查')}
                              </span>
                              {previewLoading && <Loader2 size={13} className="animate-spin text-muted-foreground" />}
                            </div>

                            {dependencies.length > 0 && (
                              <div className="space-y-1.5">
                                {dependencies.map((dep) => (
                                  <div
                                    key={`${dep.kind}:${dep.id}`}
                                    className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-background px-2.5 py-1.5"
                                  >
                                    <div className="min-w-0 truncate">
                                      <span className="mr-1.5 text-[11px] text-muted-foreground">
                                        {dep.kind === 'dataset'
                                          ? t('workbench.templates.depDataset', '数据集')
                                          : t('workbench.templates.depCapability', '插件能力')}
                                      </span>
                                      <span className="font-medium text-foreground">{dep.label}</span>
                                    </div>
                                    {dep.status === 'ready' ? (
                                      <Badge variant="success" className="shrink-0 px-1.5 py-0 text-[10px]">
                                        {t('workbench.templates.depReady', '已就绪')}
                                      </Badge>
                                    ) : dep.status === 'missing' ? (
                                      <Badge variant="warning" className="shrink-0 px-1.5 py-0 text-[10px]">
                                        {t('workbench.templates.depMissing', '需适配')}
                                      </Badge>
                                    ) : (
                                      <Badge
                                        variant="outline"
                                        className="shrink-0 px-1.5 py-0 text-[10px] text-muted-foreground"
                                      >
                                        {t('workbench.templates.depUnknown', '未校验')}
                                      </Badge>
                                    )}
                                  </div>
                                ))}
                                {missingDepCount > 0 && (
                                  <div className="flex items-start gap-1.5 rounded-lg border border-warning/25 bg-warning-soft px-2.5 py-1.5 text-[11px] leading-relaxed text-warning">
                                    <AlertTriangle size={13} className="mt-0.5 shrink-0" />
                                    <span>
                                      {t('workbench.templates.missingDepsGuide', {
                                        count: missingDepCount,
                                        defaultValue: `有 ${missingDepCount} 项依赖当前账号暂不可用。创建后将自动打开 AI 构建助手，引导你替换为可用数据源或私有表。`,
                                      })}
                                    </span>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })()
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {/* Single-row Filter + Search Toolbar */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 px-6 pb-3.5">
              <Tabs value={scope} onValueChange={(value) => setScope(value as WorkbenchTemplateGalleryScope)}>
                <TabsList size="sm" aria-label={t('workbench.templates.sourceFilterAria', '模板来源筛选')}>
                  {(
                    [
                      { id: 'all', label: t('workbench.templates.tabAll', '全部'), count: templates.length },
                      {
                        id: 'official',
                        label: t('workbench.templates.sourceOfficial', '官方精选'),
                        count: officialTemplates.length,
                      },
                      {
                        id: 'team',
                        label: t('workbench.templates.sourceTeam', '企业团队'),
                        count: teamTemplates.length,
                      },
                      {
                        id: 'mine',
                        label: t('workbench.templates.sourceMine', '我的模板'),
                        count: mineTemplates.length,
                      },
                    ] as const
                  ).map((tab) => (
                    <TabsTrigger
                      key={tab.id}
                      value={tab.id}
                      onClick={() => setScope(tab.id)}
                      className="gap-1.5"
                    >
                      <span>{tab.label}</span>
                      <span className="text-[11px] tabular-nums text-muted-foreground">{tab.count}</span>
                    </TabsTrigger>
                  ))}
                </TabsList>
              </Tabs>

              <SearchInput
                ref={searchInputRef}
                size="sm"
                value={query}
                onValueChange={setQuery}
                placeholder={t('workbench.templates.searchPlaceholder', '搜索模板名称或简介')}
                clearLabel={t('workbench.templates.clearSearch', '清空搜索')}
                className="w-[220px] sm:w-[250px]"
              />
            </div>

            {/* Template Grid (reserved 12px scrollbar track + pr-3 = exact 24px right inset matching toolbar & detail) */}
            <div
              className={cn(
                'min-h-0 flex-1 overflow-y-scroll pt-1 pr-3 pb-6 pl-6',
                isShowingEmptyState ? 'flex flex-col' : 'space-y-6',
              )}
            >
              {loading && !listData ? (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {Array.from({ length: 6 }, (_, idx) => (
                    <div
                      key={idx}
                      className="seed-skeleton-shimmer h-[224px] rounded-xl border border-border/60"
                    />
                  ))}
                </div>
              ) : loadError ? (
                <EmptyState
                  role="alert"
                  className="flex-1 border-0 bg-transparent pb-16"
                  title={loadError}
                  action={
                    <Button type="button" variant="outline" size="xs" onClick={() => void fetchTemplates(query)}>
                      {t('common.retry', '重试')}
                    </Button>
                  }
                />
              ) : scope === 'all' ? (
                templates.length === 0 ? (
                  <EmptyState
                    className="flex-1 border-0 bg-transparent pb-16"
                    title={emptyTitle}
                    description={emptyDescription}
                  />
                ) : (
                  <>
                    {officialTemplates.length > 0 &&
                      renderSection(
                        'official',
                        t('workbench.templates.sourceOfficial', '官方精选'),
                        officialTemplates,
                      )}
                    {(teamTemplates.length > 0 || (listData && !listData.edgeConnected && !query.trim())) &&
                      renderSection(
                        'team',
                        t('workbench.templates.sourceTeam', '企业团队'),
                        teamTemplates,
                        !listData?.edgeConnected
                          ? t(
                              'workbench.templates.edgeConnectToViewTeam',
                              '连接企业节点后，可在此浏览和一键复用团队成员发布的企业模板。',
                            )
                          : undefined,
                      )}
                    {mineTemplates.length > 0 &&
                      renderSection('mine', t('workbench.templates.sourceMine', '我的模板'), mineTemplates)}
                  </>
                )
              ) : activeList.length === 0 ? (
                <EmptyState
                  className="flex-1 border-0 bg-transparent pb-16"
                  title={emptyTitle}
                  description={emptyDescription}
                />
              ) : (
                <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
                  {activeList.map(renderTemplateCard)}
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </DialogRoot>
    {lightboxState && (
      <ImagePreview
        images={lightboxState.images}
        initialIndex={lightboxState.initialIndex}
        title={lightboxState.title}
        labels={{
          close: t('workbench.attachment.closePreviewAria', '关闭预览'),
          previous: t('experienceTips.imagePreview.previous', '上一张图片'),
          next: t('experienceTips.imagePreview.next', '下一张图片'),
          loadFailed: t('workbench.attachment.imageLoadFailed', '无法加载图片预览'),
        }}
        onClose={() => setLightboxState(null)}
      />
    )}
    <ConfirmDialog
      open={confirmingUnpublish && Boolean(detailModel)}
      title={t('workbench.templates.unpublishTemplateConfirmTitle', {
        title: detailModel?.title ?? '',
        defaultValue: `确认下架「${detailModel?.title ?? ''}」？`,
      })}
      description={t(
        'workbench.templates.unpublishConfirmDesc',
        '下架后模板库不再展示，原工作台和已创建的工作台均不受影响。',
      )}
      icon={
        <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-destructive/10 text-destructive">
          <Trash2 size={17} strokeWidth={1.8} />
        </span>
      }
      tone="danger"
      confirmLabel={t('workbench.templates.confirmUnpublish', '确认下架')}
      cancelLabel={t('common.cancel', '取消')}
      busy={removingTemplate}
      onConfirm={() => void handleUnpublishSelected()}
      onCancel={() => {
        if (!removingTemplate) setConfirmingUnpublish(false);
      }}
    />
    </>
  );
}
