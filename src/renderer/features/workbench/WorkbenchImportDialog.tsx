import { LayoutGrid, X, icons } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Button,
  DialogContent,
  DialogDescription,
  DialogRoot,
  DialogTitle,
} from '@motus-ai/seed-sdk/react';
import type { SeedAppImportInspection } from '@motus-ai/seed-sdk/workbench/contracts';
import type { WorkbenchSeedAppProgress } from '../../../shared/workbench';
import { SeedAppProgressBar } from './SeedAppProgressBar';

export function WorkbenchImportDialog({
  open,
  inspection,
  inspecting = false,
  fileName,
  importing,
  progress,
  targetOrganizationName,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  inspection: SeedAppImportInspection | null;
  inspecting?: boolean;
  fileName?: string | null;
  importing: boolean;
  progress?: WorkbenchSeedAppProgress | null;
  targetOrganizationName?: string | null;
  onCancel: () => void;
  onConfirm: (options?: { conflictStrategy?: 'copy' | 'overwrite' }) => void;
}) {
  const { t } = useTranslation();
  const confirmRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [conflictStrategy, setConflictStrategy] = useState<'copy' | 'overwrite'>('copy');
  useEffect(() => {
    setConflictStrategy('copy');
  }, [inspection]);

  const conflict = inspection?.ok ? inspection.conflict : undefined;
  const iconKey = inspection?.meta?.icon?.replace(
    /(^|-)([a-z0-9])/g,
    (_match, _dash: string, char: string) => char.toUpperCase(),
  );
  const AppIcon = iconKey ? (icons[iconKey as keyof typeof icons] ?? LayoutGrid) : LayoutGrid;

  const confirmLabel = importing
    ? t('workbench.importModal.importing')
    : conflict
      ? conflictStrategy === 'overwrite'
        ? t('workbench.importModal.confirmOverwrite', '覆盖并导入')
        : t('workbench.importModal.confirmCopy', '导入为新工作台')
      : t('workbench.importModal.confirm');

  const isInspecting = Boolean(inspecting && !inspection);
  const headerTitle =
    inspection?.meta?.name ||
    (isInspecting && fileName ? fileName.replace(/\.seedapp$/i, '') : null) ||
    t('workbench.importModal.fallbackName');
  const description = inspection?.meta?.description?.trim() || '';

  return (
    <DialogRoot
      open={open}
      onOpenChange={(next) => {
        if (!next && !importing) onCancel();
      }}
    >
      <DialogContent
        hideClose
        className="flex max-h-[min(560px,82vh)] max-w-[460px] flex-col gap-0 overflow-hidden rounded-[18px] bg-card p-0"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (inspection?.ok && !isInspecting ? confirmRef : cancelRef).current?.focus();
        }}
      >
        <div className="flex shrink-0 items-center justify-between gap-3 px-5 pt-5 pb-3">
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-muted/80 text-muted-foreground">
              <AppIcon size={18} strokeWidth={1.65} aria-hidden="true" />
            </span>
            <div className="min-w-0 flex-1">
              <DialogTitle
                title={headerTitle}
                className="m-0 min-w-0 truncate text-[15px] font-semibold leading-5 tracking-[-0.2px] text-foreground"
              >
                {headerTitle}
              </DialogTitle>
              {targetOrganizationName && (
                <div
                  data-slot="import-target-organization"
                  className="mt-0.5 truncate text-xs leading-[17px] text-muted-foreground"
                >
                  {t('workbench.importModal.targetOrganization', {
                    name: targetOrganizationName,
                    defaultValue: `将导入至组织：${targetOrganizationName}`,
                  })}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={importing}
            aria-label={t('workbench.importModal.close')}
            onClick={onCancel}
            className="-mr-1 grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 disabled:pointer-events-none disabled:opacity-45"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-2">
          {isInspecting ? (
            <div className="space-y-4">
              <DialogDescription className="sr-only">{t('workbench.importModal.title')}</DialogDescription>
              <SeedAppProgressBar
                className="py-1"
                stage={progress?.operation === 'inspect' ? progress.stage : 'extracting'}
                percent={progress?.operation === 'inspect' ? progress.percent : 15}
                detail={progress?.detail}
              />
            </div>
          ) : !inspection?.ok ? (
            <div className="rounded-[12px] border border-warning/30 bg-warning-soft px-3.5 py-3 text-xs leading-[19px]">
              <div className="mb-[3px] font-semibold text-foreground">{t('workbench.importModal.unavailableTitle')}</div>
              <DialogDescription className="text-xs leading-[19px]">
                {t('workbench.importModal.unavailableDescription')}
              </DialogDescription>
            </div>
          ) : (
            <div className="space-y-4">
              {importing && (
                <SeedAppProgressBar
                  stage={progress?.operation === 'import' ? progress.stage : 'preparing'}
                  percent={progress?.operation === 'import' ? progress.percent : 10}
                  detail={progress?.detail}
                />
              )}

              {conflict ? (
                <section>
                  <DialogDescription className="sr-only">{t('workbench.importModal.title')}</DialogDescription>
                  <div
                    role="radiogroup"
                    aria-label={t('workbench.importModal.conflictTitle', { name: conflict.name })}
                    className="space-y-2"
                  >
                    <button
                      type="button"
                      role="radio"
                      disabled={importing}
                      aria-checked={conflictStrategy === 'copy'}
                      onClick={() => setConflictStrategy('copy')}
                      onKeyDown={(e) => {
                        if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && conflict.canOverwrite) {
                          e.preventDefault();
                          setConflictStrategy('overwrite');
                        }
                      }}
                      className={`w-full rounded-[12px] border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 disabled:cursor-not-allowed disabled:opacity-55 ${
                        conflictStrategy === 'copy'
                          ? 'border-foreground/50 bg-muted/60 dark:bg-white/[0.07]'
                          : 'border-border/60 bg-background hover:bg-muted/40 dark:bg-white/[0.02]'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                        <span
                          className={`grid size-3.5 shrink-0 place-items-center rounded-full border ${
                            conflictStrategy === 'copy' ? 'border-foreground' : 'border-muted-foreground/50'
                          }`}
                        >
                          {conflictStrategy === 'copy' && <span className="size-2 rounded-full bg-foreground" />}
                        </span>
                        <span>{t('workbench.importModal.conflictCopyTitle', '另存为新工作台（推荐）')}</span>
                      </div>
                      <div className="mt-1 pl-[22px] text-[11px] leading-[17px] text-muted-foreground">
                        {t(
                          'workbench.importModal.conflictCopyDescription',
                          '创建独立副本和新的私有业务表，不影响现有工作台。',
                        )}
                      </div>
                    </button>

                    <button
                      type="button"
                      role="radio"
                      aria-checked={conflictStrategy === 'overwrite'}
                      disabled={importing || !conflict.canOverwrite}
                      onClick={() => {
                        if (conflict.canOverwrite) setConflictStrategy('overwrite');
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
                          e.preventDefault();
                          setConflictStrategy('copy');
                        }
                      }}
                      className={`w-full rounded-[12px] border px-3.5 py-2.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/20 disabled:cursor-not-allowed disabled:opacity-55 ${
                        conflictStrategy === 'overwrite'
                          ? 'border-foreground/50 bg-muted/60 dark:bg-white/[0.07]'
                          : 'border-border/60 bg-background hover:bg-muted/40 dark:bg-white/[0.02]'
                      }`}
                    >
                      <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                        <span
                          className={`grid size-3.5 shrink-0 place-items-center rounded-full border ${
                            conflictStrategy === 'overwrite' ? 'border-foreground' : 'border-muted-foreground/50'
                          }`}
                        >
                          {conflictStrategy === 'overwrite' && <span className="size-2 rounded-full bg-foreground" />}
                        </span>
                        <span>{t('workbench.importModal.conflictOverwriteTitle', '覆盖更新现有工作台')}</span>
                      </div>
                      <div className="mt-1 pl-[22px] text-[11px] leading-[17px] text-muted-foreground">
                        {conflict.canOverwrite
                          ? t(
                              'workbench.importModal.conflictOverwriteDescription',
                              '保留云端绑定和已有数据，仅更新代码并增量同步表结构（历史版本仍可回滚）。',
                            )
                          : t(
                              'workbench.importModal.conflictOverwriteDisabledShared',
                              '他人分享的只读工作台不支持覆盖，仅可另存为新工作台。',
                            )}
                      </div>
                    </button>
                  </div>
                </section>
              ) : (
                <DialogDescription className="break-words text-xs leading-[19px] text-muted-foreground">
                  {description ||
                    t(
                      'workbench.importModal.readyDescription',
                      '确认后将导入此工作台，完整信息与运行依赖可在「更多 → 属性」中查看。',
                    )}
                </DialogDescription>
              )}

              {inspection?.bundledPlaybooks && inspection.bundledPlaybooks.length > 0 && (
                <div className="rounded-[10px] border border-border/60 bg-muted/35 px-3 py-2 text-[11.5px] leading-relaxed text-muted-foreground">
                  <div className="font-medium text-foreground">
                    {t('workbench.importModal.bundledPlaybooksTitle', {
                      count: inspection.bundledPlaybooks.length,
                      defaultValue: `随包包含 ${inspection.bundledPlaybooks.length} 个跑腿自动化剧本（仅操作步骤，不含账号密码）`,
                    })}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5">
                    {inspection.bundledPlaybooks.map((pb) => (
                      <span
                        key={pb.slug}
                        className="inline-flex items-center gap-1 rounded-full border border-border/70 bg-background px-2 py-0.5 text-[11px] text-foreground/85"
                      >
                        <span>{pb.name}</span>
                        {pb.siteOrigin ? (
                          <span className="text-muted-foreground">
                            · {pb.siteOrigin.replace(/^https?:\/\//i, '')}
                          </span>
                        ) : null}
                        {pb.snapshotCount && pb.snapshotCount > 0 ? (
                          <span className="text-muted-foreground">
                            · {pb.snapshotCount} 张分镜图
                          </span>
                        ) : null}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="flex shrink-0 justify-end gap-2 px-5 pt-4 pb-5">
          <Button
            ref={cancelRef}
            variant="outline"
            size="sm"
            disabled={importing}
            className="h-[33px] rounded-[9px] px-[15px]"
            onClick={onCancel}
          >
            {t('workbench.importModal.cancel')}
          </Button>
          <Button
            ref={confirmRef}
            size="sm"
            className="h-[33px] rounded-[9px] px-[15px]"
            disabled={isInspecting || !inspection?.ok || importing}
            onClick={() => onConfirm(conflict ? { conflictStrategy } : undefined)}
          >
            {confirmLabel}
          </Button>
        </div>
      </DialogContent>
    </DialogRoot>
  );
}
