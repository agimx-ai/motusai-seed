import {
  AlertTriangle,
  Crosshair,
  GitFork,
  History,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import type {
  SeedAppImportInspection,
  WorkbenchGitCommit,
  WorkbenchTemplateId,
} from '@motus-ai/workbench-sdk/contracts';
import type {
  WorkbenchPublishedBundle,
  WorkbenchRuntimeErrorReport,
  WorkbenchSnapshot,
} from '../../shared/workbench';
import { WorkbenchAssistantPanel } from '../features/workbench/WorkbenchAssistantPanel';
import { WorkbenchCloudModal } from '../features/workbench/WorkbenchCloudModal';
import { WorkbenchNewHero } from '../features/workbench/WorkbenchNewHero';
import { WorkbenchSandboxFrame } from '../features/workbench/WorkbenchSandboxFrame';
import type {
  WorkbenchCanvasAiActivity,
  WorkbenchCanvasSelection,
} from '../features/workbench/workbench-canvas-context';
import type { WorkbenchAgentActivityEvent } from '../features/workbench/workbench-chat-transport';
import { workbenchSidebar, type WorkbenchPopoverAnchor } from '../features/workbench/workbench-sidebar-store';
import { userFacingErrorMessage } from '../lib/errors';

type WorkbenchPageProps = {
  resolvedTheme: 'light' | 'dark';
};

function deriveInitialAppName(prompt: string): string {
  const cleaned = prompt
    .replace(/^(请|帮我|给我|帮忙|做一个|构建一个|创建一个|build\s+a\s+|create\s+a\s+)/i, '')
    .replace(/[\r\n]+/g, ' ')
    .trim();
  const short = cleaned.slice(0, 18).trim();
  return short || '新微应用';
}

export function WorkbenchPage({ resolvedTheme }: WorkbenchPageProps) {
  const { t } = useTranslation();
  const [snapshot, setSnapshot] = useState<WorkbenchSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeBundle, setActiveBundle] = useState<WorkbenchPublishedBundle | null>(null);
  const [runtimeError, setRuntimeError] = useState<WorkbenchRuntimeErrorReport | null>(null);

  // Full-canvas New Workbench hero mode
  const [creatingNew, setCreatingNew] = useState(() => workbenchSidebar.snapshot().creatingNew);
  const [scaffolding, setScaffolding] = useState(false);

  const [importDraft, setImportDraft] = useState<{
    archivePath: string;
    inspection: SeedAppImportInspection;
  } | null>(null);
  const [importing, setImporting] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [cloudOpen, setCloudOpen] = useState(false);
  const [cloudAnchor, setCloudAnchor] = useState<WorkbenchPopoverAnchor | null>(null);
  const [syncStatus, setSyncStatus] = useState<{
    is_fork: boolean;
    upstream_alive: boolean;
    upstream_title: string | null;
    ahead_count: number;
    behind_count: number;
    upstream_head_commit_id: string | null;
    pending_commits: Array<{ id: string; seq: number; author_name: string; message: string }>;
  } | null>(null);
  const [adoptingUpstream, setAdoptingUpstream] = useState(false);
  const [pendingAdoptedUpstreamCommitId, setPendingAdoptedUpstreamCommitId] = useState<string | null>(null);
  const [commits, setCommits] = useState<WorkbenchGitCommit[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [restoreDataMap, setRestoreDataMap] = useState<Record<string, boolean>>({});
  const [revertingOid, setRevertingOid] = useState<string | null>(null);

  // Floating AI Builder overlay & Stitch-style canvas visual selection + live AI cursor
  const [builderOpen, setBuilderOpen] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState<{ id: string; text: string; model?: string } | null>(null);
  const [selectMode, setSelectMode] = useState(false);
  const [canvasSelection, setCanvasSelection] = useState<WorkbenchCanvasSelection | null>(null);
  const [aiActivity, setAiActivity] = useState<WorkbenchCanvasAiActivity | null>(null);
  const activeRunTargetRef = useRef<WorkbenchCanvasSelection | null>(null);
  const activitySeqRef = useRef(0);

  const activeAppId = snapshot?.manifest.activeAppId || snapshot?.manifest.apps[0]?.id || '';
  const activeApp = snapshot?.manifest.apps.find((app) => app.id === activeAppId);

  const refreshSnapshot = useCallback(async () => {
    setLoadError(null);
    try {
      const next = await window.motusSeed.workbenchCall<WorkbenchSnapshot>({ type: 'snapshot' });
      setSnapshot(next);
      workbenchSidebar.syncFromSnapshot(next);
      return next;
    } catch (error) {
      setLoadError(userFacingErrorMessage(error));
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const loadBundleForApp = useCallback(async (appId: string) => {
    if (!appId) {
      setActiveBundle(null);
      return;
    }
    try {
      const bundle = await window.motusSeed.workbenchCall<WorkbenchPublishedBundle>({ type: 'app.bundle', appId });
      setActiveBundle(bundle);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    }
  }, []);

  useEffect(() => {
    void refreshSnapshot();
  }, [refreshSnapshot]);

  useEffect(() => {
    if (!activeAppId || creatingNew) {
      if (!activeAppId) {
        setActiveBundle(null);
        setRuntimeError(null);
      }
      return;
    }
    setRuntimeError(snapshot?.lastRuntimeErrors[activeAppId] ?? null);
    void loadBundleForApp(activeAppId);
  }, [activeAppId, creatingNew, loadBundleForApp]);

  // Listen to atomic HMR publish events from Main process
  useEffect(() => {
    if (!window.motusSeed) return;
    return window.motusSeed.subscribe((event) => {
      if (event.type !== 'workbench.bundle_published') return;
      void refreshSnapshot();
      if (event.bundle.appId === activeAppId) {
        void loadBundleForApp(event.bundle.appId);
        setRuntimeError(null);
      }
    });
  }, [activeAppId, loadBundleForApp, refreshSnapshot]);

  // Clear canvas selection / cursor state when switching apps
  useEffect(() => {
    setSelectMode(false);
    setCanvasSelection(null);
    setAiActivity(null);
    activeRunTargetRef.current = null;
    setSyncStatus(null);
    setPendingAdoptedUpstreamCommitId(null);
  }, [activeAppId]);

  const refreshSyncStatus = useCallback(async () => {
    if (!activeApp?.cloud?.isFork) {
      setSyncStatus(null);
      return;
    }
    try {
      const status = await window.motusSeed.workbenchCall<{
        is_fork: boolean;
        upstream_alive: boolean;
        upstream_title: string | null;
        ahead_count: number;
        behind_count: number;
        upstream_head_commit_id: string | null;
        pending_commits: Array<{ id: string; seq: number; author_name: string; message: string }>;
      }>({ type: 'cloud.sync_status', appId: activeApp.id });
      setSyncStatus(status);
    } catch {
      setSyncStatus(null);
    }
  }, [activeApp?.cloud?.isFork, activeApp?.id]);

  useEffect(() => {
    void refreshSyncStatus();
  }, [refreshSyncStatus]);

  // Escape closes select mode / modals / drawers / floating builder
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (selectMode) setSelectMode(false);
      else if (cloudOpen) setCloudOpen(false);
      else if (importDraft) setImportDraft(null);
      else if (historyOpen) setHistoryOpen(false);
      else if (builderOpen) setBuilderOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [builderOpen, cloudOpen, historyOpen, importDraft, selectMode]);

  const handleSelectApp = useCallback(
    async (appId: string) => {
      setCreatingNew(false);
      workbenchSidebar.setCreatingNew(false);
      try {
        await window.motusSeed.workbenchCall({ type: 'app.select', appId });
        await refreshSnapshot();
      } catch (error) {
        toast.error(userFacingErrorMessage(error));
      }
    },
    [refreshSnapshot],
  );

  const handlePickAndInspectSeedApp = useCallback(async () => {
    try {
      const archivePath = await window.motusSeed.workbenchPickSeedAppFile();
      if (!archivePath) return;
      const inspection = await window.motusSeed.workbenchCall<SeedAppImportInspection>({
        type: 'seedapp.inspect',
        archivePath,
      });
      setImportDraft({ archivePath, inspection });
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    }
  }, []);

  const openHistoryDrawer = useCallback(
    async (targetAppId = activeAppId) => {
      if (!targetAppId) return;
      setHistoryOpen(true);
      setLoadingHistory(true);
      try {
        const result = await window.motusSeed.workbenchCall<WorkbenchGitCommit[] | { commits: WorkbenchGitCommit[] }>({
          type: 'git.log',
          appId: targetAppId,
          limit: 30,
        });
        setCommits(Array.isArray(result) ? result : (result?.commits ?? []));
      } catch (error) {
        toast.error(userFacingErrorMessage(error));
      } finally {
        setLoadingHistory(false);
      }
    },
    [activeAppId],
  );

  const handleDeleteApp = useCallback(async () => {
    if (!activeApp) return;
    if (!window.confirm(t('workbench.deleteConfirm', { name: activeApp.name }))) return;
    try {
      await window.motusSeed.workbenchCall({ type: 'app.delete', appId: activeApp.id });
      await refreshSnapshot();
      toast.success(`已删除微应用「${activeApp.name}」`);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    }
  }, [activeApp, refreshSnapshot, t]);

  // Respond to left sidebar & AppHeader actions
  useEffect(() => {
    return workbenchSidebar.onAction((action) => {
      if (action.type === 'create') {
        setCreatingNew(true);
        workbenchSidebar.setCreatingNew(true);
      } else if (action.type === 'import') {
        void handlePickAndInspectSeedApp();
      } else if (action.type === 'select') {
        void handleSelectApp(action.appId);
      } else if (action.type === 'cloud') {
        if (action.anchor) setCloudAnchor(action.anchor);
        setCloudOpen((prev) => !prev);
      } else if (action.type === 'history') {
        void openHistoryDrawer();
      } else if (action.type === 'delete') {
        void handleDeleteApp();
      }
    });
  }, [handleDeleteApp, handlePickAndInspectSeedApp, handleSelectApp, openHistoryDrawer]);

  const handleStartFromHero = async (input: {
    prompt: string;
    template: WorkbenchTemplateId;
    model?: string;
  }) => {
    if (scaffolding) return;
    setScaffolding(true);
    try {
      const suffix = `${Date.now().toString(36).slice(-5)}${Math.random().toString(36).slice(2, 4)}`;
      const appId = `app-${suffix}`;
      const name = deriveInitialAppName(input.prompt);
      await window.motusSeed.workbenchCall({
        type: 'app.create',
        id: appId,
        name,
        description: '',
        template: input.template,
      });
      setCreatingNew(false);
      workbenchSidebar.setCreatingNew(false);
      setBuilderOpen(true);
      await refreshSnapshot();
      await loadBundleForApp(appId);
      setPendingPrompt({
        id: `hero-${Date.now()}`,
        text: input.prompt,
        ...(input.model ? { model: input.model } : {}),
      });
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setScaffolding(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!importDraft || !importDraft.inspection.ok) return;
    setImporting(true);
    try {
      const result = await window.motusSeed.workbenchCall<{ appId: string }>({
        type: 'seedapp.import',
        archivePath: importDraft.archivePath,
        approvedDatasets: importDraft.inspection.requestedDatasets,
        approvedCapabilities: importDraft.inspection.requestedCapabilities,
      });
      setImportDraft(null);
      setCreatingNew(false);
      workbenchSidebar.setCreatingNew(false);
      await refreshSnapshot();
      await loadBundleForApp(result.appId);
      toast.success(`已安全导入微应用「${importDraft.inspection.meta?.name || result.appId}」`);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setImporting(false);
    }
  };

  const handleRollback = async (oid: string) => {
    if (!activeAppId) return;
    setRevertingOid(oid);
    try {
      await window.motusSeed.workbenchCall({
        type: 'git.revert',
        appId: activeAppId,
        oid,
        restoreData: Boolean(restoreDataMap[oid]),
      });
      toast.success(t('workbench.historyDrawer.rolledBack'));
      setHistoryOpen(false);
      await refreshSnapshot();
      await loadBundleForApp(activeAppId);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setRevertingOid(null);
    }
  };

  const handleRequestAutoFix = (targetAppId: string) => {
    const detail = runtimeError?.appId === targetAppId ? runtimeError.message : '请检查最近一次运行错误';
    setBuilderOpen(true);
    setPendingPrompt({
      id: `autofix-${Date.now()}`,
      text: `当前微应用（${targetAppId}）在沙箱运行时报错：${detail}。请先调用 workbench_inspect 查看源码和完整错误堆栈，修复问题后通过 workbench_verify 和 workbench_publish 重新发布。`,
    });
  };

  const handleAdoptUpstreamWithAgent = async () => {
    if (!activeApp?.cloud?.isFork || adoptingUpstream) return;
    setAdoptingUpstream(true);
    try {
      const diff = await window.motusSeed.workbenchCall<{
        sync_status: {
          upstream_title: string | null;
          behind_count: number;
          upstream_head_commit_id: string | null;
          pending_commits: Array<{ seq: number; author_name: string; message: string }>;
        };
        overlapping_files: string[];
        file_comparisons: Array<{
          path: string;
          upstream_status: string;
          local_status: string;
          overlapping: boolean;
        }>;
        upstream_files: Record<string, string>;
      }>({ type: 'cloud.upstream_diff', appId: activeApp.id });

      const commitListText = diff.sync_status.pending_commits
        .map((c) => `- #${c.seq} (${c.author_name || '原作者'}): ${c.message}`)
        .join('\n');
      const changedUpstreamPaths = diff.file_comparisons
        .filter((f) => f.upstream_status !== 'unchanged')
        .map(
          (f) =>
            `- ${f.path}（上游: ${f.upstream_status}，本地: ${f.local_status}${f.overlapping ? '，⚠️ 双方均有改动' : ''}）`,
        )
        .join('\n');
      const upstreamSnippetBlocks = diff.file_comparisons
        .filter((f) => f.upstream_status !== 'unchanged' && diff.upstream_files[f.path] !== undefined)
        .slice(0, 6)
        .map((f) => `### 上游最新文件：${f.path}\n\`\`\`\n${diff.upstream_files[f.path]!.slice(0, 6000)}\n\`\`\``)
        .join('\n\n');

      setPendingAdoptedUpstreamCommitId(diff.sync_status.upstream_head_commit_id);
      setBuilderOpen(true);
      setPendingPrompt({
        id: `adopt-upstream-${Date.now()}`,
        text: [
          `上游工作台「${diff.sync_status.upstream_title || '原工作台'}」新增了 ${diff.sync_status.behind_count} 条提交。请不要粗暴覆盖我的本地代码，而是先调用 workbench_inspect 读取我当前微应用（${activeApp.id}）的现有实现，结合下方上游变更做语义化融合采纳：`,
          '',
          '【上游新增提交】',
          commitListText || '- （无详细提交摘要）',
          '',
          '【三方文件差异总览】',
          changedUpstreamPaths || '- （无文件差异）',
          '',
          upstreamSnippetBlocks,
          '',
          '【执行要求】',
          '1. 保留我在本地新增或定制的所有功能、文案与布局；',
          '2. 将上游的新功能与修复自然融合进当前微应用（注意不要覆盖 meta.json 中的本地 app id）；',
          '3. 写入 .staging 后通过 workbench_verify 和 workbench_publish 完成本地发布，并用中文简要告诉我采纳了哪些变更以及保留了哪些本地定制。',
        ].join('\n'),
      });
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setAdoptingUpstream(false);
    }
  };

  const handleDismissUpstreamSync = async () => {
    if (!activeApp?.cloud?.isFork) return;
    try {
      await window.motusSeed.workbenchCall({ type: 'cloud.dismiss_sync', appId: activeApp.id });
      toast.success('已忽略当前上游更新提醒');
      await refreshSyncStatus();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    }
  };

  const handleAssistantRunFinished = useCallback(() => {
    void refreshSnapshot().then((next) => {
      const targetId = next?.manifest.activeAppId || activeAppId;
      if (targetId) void loadBundleForApp(targetId);
    });
  }, [activeAppId, loadBundleForApp, refreshSnapshot]);

  const handleElementSelected = useCallback((selection: WorkbenchCanvasSelection) => {
    setSelectMode(false);
    setCanvasSelection(selection);
    setBuilderOpen(true);
  }, []);

  const handleSubmitWithSelection = useCallback((selection: WorkbenchCanvasSelection | null) => {
    activeRunTargetRef.current = selection;
    setSelectMode(false);
    setCanvasSelection(null);
  }, []);

  const handleAgentActivity = useCallback(
    (event: WorkbenchAgentActivityEvent) => {
      if (event.appId !== activeAppId) return;
      if (event.phase === 'idle') {
        activeRunTargetRef.current = null;
        setAiActivity({ active: false, phase: 'idle', label: '' });
        return;
      }

      const target = activeRunTargetRef.current;
      const targetName = target?.label;
      let label = t('workbench.canvas.cursorThinking');
      if (event.phase === 'inspect') {
        label = targetName
          ? t('workbench.canvas.cursorInspectTarget', { target: targetName })
          : t('workbench.canvas.cursorInspect');
      } else if (event.phase === 'edit') {
        const fileHint = event.files?.[0];
        label = targetName
          ? t('workbench.canvas.cursorEditTarget', { target: targetName })
          : fileHint
            ? t('workbench.canvas.cursorEditFile', { file: fileHint })
            : t('workbench.canvas.cursorEdit');
      } else if (event.phase === 'verify') {
        label = t('workbench.canvas.cursorVerify');
      } else if (event.phase === 'publish') {
        label = t('workbench.canvas.cursorPublish');
      } else if (event.phase === 'done') {
        label = t('workbench.canvas.cursorDone');
      }

      activitySeqRef.current += 1;
      setAiActivity({
        active: event.phase !== 'done',
        phase: event.phase,
        label,
        ...(target?.selector ? { targetSelector: target.selector } : {}),
        ...(target?.rect ? { targetRect: target.rect } : {}),
        ...(event.hintText ? { hintText: event.hintText } : {}),
        seq: activitySeqRef.current,
      });

      if (event.phase === 'done') {
        activeRunTargetRef.current = null;
      }
    },
    [activeAppId, t],
  );

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 size={16} className="animate-spin" />
        <span>{t('workbench.loading')}</span>
      </div>
    );
  }

  if (loadError && !snapshot) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
        <p className="text-sm text-danger">{loadError}</p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void refreshSnapshot();
          }}
          className="rounded-lg border border-border bg-card px-3 py-1.5 text-sm text-foreground hover:bg-muted"
        >
          {t('workbench.retry')}
        </button>
      </div>
    );
  }

  const apps = snapshot?.manifest.apps ?? [];
  const showHero = creatingNew || apps.length === 0;

  return (
    <div className="relative flex h-full min-h-0 flex-col pb-2">
      {showHero ? (
        <WorkbenchNewHero
          busy={scaffolding}
          onSubmitPrompt={(input) => void handleStartFromHero(input)}
          onImportSeedApp={() => void handlePickAndInspectSeedApp()}
        />
      ) : (
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card">
          {activeApp?.cloud?.role === 'shared' && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3.5 py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2 text-foreground">
                <GitFork size={14} className="shrink-0 text-muted-foreground" />
                <span className="truncate">
                  当前为团队分享的实时预览工作台（{activeApp.cloud.permission === 'allow_fork' ? '支持 Fork 二开' : '仅预览'} · 协作数据实时同步）
                </span>
              </div>
              {activeApp.cloud.permission === 'allow_fork' && (
                <button
                  type="button"
                  onClick={() => setCloudOpen(true)}
                  className="shrink-0 rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground hover:opacity-90"
                >
                  Fork 为我的二开版本
                </button>
              )}
            </div>
          )}

          {activeApp?.cloud?.isFork && syncStatus && syncStatus.behind_count > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-accent/25 bg-accent/10 px-3.5 py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2 text-foreground">
                <GitFork size={14} className="shrink-0 text-accent" />
                <span className="truncate">
                  上游「{syncStatus.upstream_title || '原工作台'}」有 <strong>{syncStatus.behind_count}</strong> 次新提交
                  {syncStatus.ahead_count > 0 ? `（你的版本领先 ${syncStatus.ahead_count} 次提交）` : ''}
                  ，可由 AI 助手审阅差异并选择性采纳。
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={adoptingUpstream}
                  onClick={() => void handleAdoptUpstreamWithAgent()}
                  className="inline-flex items-center gap-1 rounded-md bg-accent px-2.5 py-1 text-xs font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {adoptingUpstream ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                  <span>用 AI 助手审阅并采纳</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDismissUpstreamSync()}
                  className="rounded-md border border-border bg-card px-2 py-1 text-xs text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  忽略
                </button>
              </div>
            </div>
          )}

          {runtimeError && activeApp && runtimeError.appId === activeApp.id && (
            <div className="flex items-center justify-between gap-2 border-b border-danger/30 bg-danger/10 px-3 py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2 text-danger">
                <AlertTriangle size={14} className="shrink-0" />
                <span className="truncate font-medium">
                  {t('workbench.builder.runtimeErrorPrefix')}: {runtimeError.message}
                </span>
              </div>
              <button
                type="button"
                onClick={() => handleRequestAutoFix(activeApp.id)}
                className="shrink-0 rounded-md bg-danger px-2.5 py-1 text-xs font-medium text-white hover:opacity-90"
              >
                {t('workbench.builder.autoFix')}
              </button>
            </div>
          )}

          {selectMode && (
            <div className="pointer-events-none absolute top-3 left-1/2 z-30 -translate-x-1/2">
              <div className="pointer-events-auto inline-flex items-center gap-2 rounded-full border border-accent/35 bg-card/95 px-3.5 py-1.5 text-xs font-medium text-foreground shadow-[0_10px_28px_-8px_rgba(0,0,0,0.22)] backdrop-blur-md">
                <Crosshair size={13} className="text-accent" />
                <span>{t('workbench.canvas.selectModeBanner')}</span>
                <button
                  type="button"
                  onClick={() => setSelectMode(false)}
                  className="ml-1 rounded-full p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  aria-label={t('workbench.importModal.cancel')}
                >
                  <X size={12} />
                </button>
              </div>
            </div>
          )}

          <WorkbenchSandboxFrame
            appId={activeAppId}
            bundle={activeBundle}
            resolvedTheme={resolvedTheme}
            selectMode={selectMode}
            canvasSelection={canvasSelection}
            aiActivity={aiActivity}
            onElementSelected={handleElementSelected}
            onSelectModeChange={setSelectMode}
            onSelectionCleared={() => setCanvasSelection(null)}
            onRuntimeError={(err) => setRuntimeError({ ...err, timestamp: new Date().toISOString() })}
            onRequestAutoFix={handleRequestAutoFix}
            onRequestRollback={(targetAppId) => void openHistoryDrawer(targetAppId)}
          />

          <WorkbenchAssistantPanel
            appId={activeAppId}
            appName={activeApp?.name}
            open={builderOpen}
            onOpenChange={setBuilderOpen}
            selectMode={selectMode}
            onToggleSelectMode={() => setSelectMode((prev) => !prev)}
            canvasSelection={canvasSelection}
            onClearSelection={() => setCanvasSelection(null)}
            onSubmitWithSelection={handleSubmitWithSelection}
            onAgentActivity={handleAgentActivity}
            pendingPrompt={pendingPrompt}
            onPendingPromptConsumed={() => setPendingPrompt(null)}
            onRunFinished={handleAssistantRunFinished}
          />
        </div>
      )}

      <WorkbenchCloudModal
        open={cloudOpen}
        anchor={cloudAnchor}
        onClose={() => setCloudOpen(false)}
        activeApp={activeApp}
        pendingAdoptedUpstreamCommitId={pendingAdoptedUpstreamCommitId}
        onAdoptedCommitPushed={() => setPendingAdoptedUpstreamCommitId(null)}
        onCloudChanged={async (openedAppId) => {
          setCreatingNew(false);
          workbenchSidebar.setCreatingNew(false);
          const next = await refreshSnapshot();
          const targetId = openedAppId || next?.manifest.activeAppId || activeAppId;
          if (targetId) await loadBundleForApp(targetId);
          await refreshSyncStatus();
        }}
      />

      {/* Zero-Trust .seedapp Import Review Modal */}
      {importDraft && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-border bg-card p-5 shadow-xl">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ShieldCheck size={16} className="text-accent" />
                <h3 className="m-0 text-sm font-semibold text-foreground">{t('workbench.importModal.title')}</h3>
              </div>
              <button
                type="button"
                onClick={() => setImportDraft(null)}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X size={15} />
              </button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">{t('workbench.importModal.description')}</p>

            {importDraft.inspection.meta && (
              <div className="mt-3 rounded-lg border border-border bg-background p-3 text-xs">
                <div className="font-semibold text-foreground">{importDraft.inspection.meta.name}</div>
                <div className="mt-0.5 font-mono text-[11px] text-muted-foreground">
                  {importDraft.inspection.meta.id}
                </div>
              </div>
            )}

            <div className="mt-3 grid gap-2.5 text-xs">
              <div>
                <div className="font-medium text-foreground">{t('workbench.importModal.requestedDatasets')}</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {importDraft.inspection.requestedDatasets.length ? (
                    importDraft.inspection.requestedDatasets.map((ds) => (
                      <span key={ds} className="rounded-md bg-muted px-2 py-0.5 font-mono text-[11px]">
                        {ds}
                      </span>
                    ))
                  ) : (
                    <span className="text-muted-foreground">{t('workbench.importModal.none')}</span>
                  )}
                </div>
              </div>

              <div>
                <div className="font-medium text-foreground">{t('workbench.importModal.requestedCapabilities')}</div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {importDraft.inspection.requestedCapabilities.length ? (
                    importDraft.inspection.requestedCapabilities.map((cap) => (
                      <span key={cap} className="rounded-md bg-muted px-2 py-0.5 font-mono text-[11px]">
                        {cap}
                      </span>
                    ))
                  ) : (
                    <span className="text-muted-foreground">{t('workbench.importModal.none')}</span>
                  )}
                </div>
              </div>

              <div>
                <div className="font-medium text-foreground">{t('workbench.importModal.acceptedFiles')}</div>
                <div className="mt-1 font-mono text-[11px] text-muted-foreground">
                  {importDraft.inspection.files.join(', ') || t('workbench.importModal.none')}
                </div>
              </div>

              {importDraft.inspection.rejectedFiles.length > 0 && (
                <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-2.5">
                  <div className="font-medium text-amber-600 dark:text-amber-400">
                    {t('workbench.importModal.rejectedFiles')}
                  </div>
                  <div className="mt-1 font-mono text-[11px]">
                    {importDraft.inspection.rejectedFiles.join(', ')}
                  </div>
                </div>
              )}

              {importDraft.inspection.issues.length > 0 && (
                <div className="rounded-lg border border-danger/30 bg-danger/10 p-2.5">
                  <div className="font-medium text-danger">{t('workbench.importModal.issues')}</div>
                  <ul className="mt-1 list-disc space-y-1 pl-4 text-[11px] text-danger">
                    {importDraft.inspection.issues.map((issue, idx) => (
                      <li key={idx}>
                        [{issue.stage}] {issue.message}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportDraft(null)}
                className="rounded-lg border border-border px-3 py-1.5 text-xs text-foreground hover:bg-muted"
              >
                {t('workbench.importModal.cancel')}
              </button>
              <button
                type="button"
                disabled={!importDraft.inspection.ok || importing}
                onClick={() => void handleConfirmImport()}
                className="rounded-lg bg-accent px-3 py-1.5 text-xs font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50"
              >
                {importing ? t('workbench.importModal.importing') : t('workbench.importModal.confirm')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Git History & Lossless Rollback Drawer */}
      {historyOpen && (
        <div
          className="fixed inset-0 z-50 flex justify-end bg-black/40"
          role="dialog"
          aria-modal="true"
        >
          <div className="flex h-full w-full max-w-md flex-col border-l border-border bg-card shadow-2xl">
            <div className="flex items-center justify-between border-b border-border px-4 py-3">
              <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <History size={15} />
                <span>{t('workbench.historyDrawer.title')}</span>
              </div>
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <X size={15} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4">
              {loadingHistory ? (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <Loader2 size={14} className="animate-spin" />
                  <span>{t('workbench.loading')}</span>
                </div>
              ) : commits.length === 0 ? (
                <p className="text-xs text-muted-foreground">{t('workbench.historyDrawer.empty')}</p>
              ) : (
                <div className="grid gap-2.5">
                  {commits.map((commit) => (
                    <div
                      key={commit.oid}
                      className="rounded-xl border border-border bg-background p-3 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-medium text-foreground">{commit.message.split('\n')[0]}</div>
                          <div className="mt-1 flex items-center gap-2 text-[11px] text-muted-foreground">
                            <span className="font-mono">{commit.oid.slice(0, 7)}</span>
                            <span>{new Date(commit.timestamp * 1000).toLocaleString()}</span>
                          </div>
                        </div>
                        {commit.hasSchemaBackup && (
                          <span className="shrink-0 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                            {t('workbench.historyDrawer.schemaBackupBadge')}
                          </span>
                        )}
                      </div>
                      {commit.hasSchemaBackup && (
                        <label className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <input
                            type="checkbox"
                            checked={Boolean(restoreDataMap[commit.oid])}
                            onChange={(e) =>
                              setRestoreDataMap((prev) => ({ ...prev, [commit.oid]: e.target.checked }))
                            }
                          />
                          <span>{t('workbench.historyDrawer.restoreDataLabel')}</span>
                        </label>
                      )}
                      <div className="mt-2.5 flex justify-end">
                        <button
                          type="button"
                          disabled={revertingOid === commit.oid}
                          onClick={() => void handleRollback(commit.oid)}
                          className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
                        >
                          <RotateCcw size={11} />
                          <span>
                            {revertingOid === commit.oid
                              ? t('workbench.historyDrawer.rollingBack')
                              : t('workbench.historyDrawer.rollback')}
                          </span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
