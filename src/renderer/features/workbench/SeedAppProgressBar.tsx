import { Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { WorkbenchSeedAppProgressStage } from '../../../shared/workbench';

const STAGE_FALLBACKS: Record<WorkbenchSeedAppProgressStage, string> = {
  extracting: '正在解压并读取应用包…',
  checking_cloud: '正在检查目标组织与业务表状态…',
  preparing: '正在准备工作台文件与表引用…',
  verifying: '正在校验安全规则与运行产物…',
  writing: '正在写入本地工作台与版本历史…',
  syncing_collections: '正在同步私有业务表结构…',
  syncing_functions: '正在同步云函数…',
  collecting: '正在收集源码、私有表结构与云函数…',
  bundling: '正在生成离线运行产物…',
  packing: '正在打包 .seedapp 应用包…',
  done: '即将完成…',
};

export function SeedAppProgressBar({
  stage,
  percent,
  detail,
  className = '',
}: {
  stage: WorkbenchSeedAppProgressStage;
  percent: number;
  detail?: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const clampedPercent = Math.max(0, Math.min(100, Math.round(percent)));
  const stageLabel = t(`workbench.importModal.stages.${stage}`, STAGE_FALLBACKS[stage]);

  return (
    <div className={`space-y-2 ${className}`.trim()}>
      <div className="flex items-center justify-between gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-1.5 text-foreground">
          <Loader2
            size={13}
            className="shrink-0 animate-spin text-muted-foreground motion-reduce:animate-none"
            aria-hidden="true"
          />
          <span className="truncate font-medium">{stageLabel}</span>
          {detail ? <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">({detail})</span> : null}
        </div>
        <span className="shrink-0 text-[11px] font-medium tabular-nums text-muted-foreground">
          {clampedPercent}%
        </span>
      </div>
      <div
        role="progressbar"
        aria-label={stageLabel}
        aria-valuenow={clampedPercent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-foreground transition-[width] duration-200 ease-out motion-reduce:transition-none"
          style={{ width: `${clampedPercent}%` }}
        />
      </div>
    </div>
  );
}
