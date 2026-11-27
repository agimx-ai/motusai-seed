import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleHelp,
  Cloud,
  CloudUpload,
  Copy,
  Eye,
  GitFork,
  Globe,
  Loader2,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { toast } from '@motus-ai/seed-sdk';
import { Tooltip } from '@motus-ai/seed-sdk/react';
import type { WorkbenchManifestAppEntry } from '@motus-ai/workbench-sdk/contracts';
import { userFacingErrorMessage } from '../../lib/errors';
import { WorkbenchScopePicker, type OrgDirectory } from './WorkbenchScopePicker';
import type { WorkbenchPopoverAnchor } from './workbench-sidebar-store';

export type CloudWorkbenchSummary = {
  id: string;
  slug: string;
  title: string;
  description: string;
  owner_username: string;
  owner_display_name: string;
  data_space_id: string;
  head_seq: number;
  is_fork: boolean;
  upstream_title: string | null;
  ahead_count: number;
  behind_count: number;
  fork_count: number;
  share_count: number;
  data_record_count: number;
  public_access?: 'none' | 'view_only' | 'collaborate';
  web_share_mode?: 'off' | 'org' | 'public';
  web_data_access?: 'read' | 'read_write';
  access?: {
    role: 'owner' | 'shared';
    permission: 'owner' | 'view_only' | 'allow_fork';
    data_access: 'read' | 'read_write';
  };
  updated_at: string;
};

type ShareRule = {
  id: string;
  target_type: 'user' | 'department' | 'org' | 'public';
  target_value: string;
  target_display_name?: string;
  target_username?: string;
  target_department?: string;
  permission: 'view_only' | 'allow_fork';
  data_access: 'read' | 'read_write';
};

type ScopeMode = 'private' | 'org' | 'custom';
type WebShareMode = 'off' | 'org' | 'public';
type WebDataAccess = 'read' | 'read_write';

type WorkbenchCloudModalProps = {
  open: boolean;
  anchor?: WorkbenchPopoverAnchor | null;
  onClose: () => void;
  activeApp: WorkbenchManifestAppEntry | undefined;
  pendingAdoptedUpstreamCommitId?: string | null;
  onCloudChanged: (openedAppId?: string) => Promise<void>;
  onAdoptedCommitPushed?: () => void;
};

type SharePreset = 'preview_only' | 'collaborate' | 'collaborate_fork';

function toSharePreset(permission: 'view_only' | 'allow_fork', dataAccess: 'read' | 'read_write'): SharePreset {
  if (permission === 'allow_fork') return 'collaborate_fork';
  return dataAccess === 'read_write' ? 'collaborate' : 'preview_only';
}

function fromSharePreset(preset: SharePreset): { permission: 'view_only' | 'allow_fork'; dataAccess: 'read' | 'read_write' } {
  if (preset === 'collaborate_fork') return { permission: 'allow_fork', dataAccess: 'read_write' };
  if (preset === 'collaborate') return { permission: 'view_only', dataAccess: 'read_write' };
  return { permission: 'view_only', dataAccess: 'read' };
}

function formatSharePresetLabel(permission?: string, dataAccess?: string): string {
  if (permission === 'allow_fork') return '可协作且允许 Fork';
  if (dataAccess === 'read_write') return '可协作使用';
  return '仅预览（只读）';
}

const POPOVER_WIDTH = 344;
const PICKER_POPOVER_WIDTH = 540;

export function WorkbenchCloudModal({
  open,
  anchor,
  onClose,
  activeApp,
  pendingAdoptedUpstreamCommitId,
  onCloudChanged,
  onAdoptedCommitPushed,
}: WorkbenchCloudModalProps) {
  const [tab, setTab] = useState<'publish' | 'shared'>('publish');
  const [loading, setLoading] = useState(false);
  const [cloudAvailable, setCloudAvailable] = useState(true);
  const [cloudConnected, setCloudConnected] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [showCommitInput, setShowCommitInput] = useState(false);
  const [commitMessage, setCommitMessage] = useState('');

  const [shares, setShares] = useState<ShareRule[]>([]);
  const [scopeMode, setScopeMode] = useState<ScopeMode>('private');
  const [sharePreset, setSharePreset] = useState<SharePreset>('collaborate_fork');
  const [savingShare, setSavingShare] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [directory, setDirectory] = useState<OrgDirectory | null>(null);
  const [loadingDirectory, setLoadingDirectory] = useState(false);

  const [webShareMode, setWebShareMode] = useState<WebShareMode>('off');
  const [webDataAccess, setWebDataAccess] = useState<WebDataAccess>('read');
  const [savingWebShare, setSavingWebShare] = useState(false);

  const [webOrigin, setWebOrigin] = useState<string>('');
  const [sharedWithMe, setSharedWithMe] = useState<CloudWorkbenchSummary[]>([]);
  const [forkDataMode, setForkDataMode] = useState<'shared' | 'isolated'>('shared');
  const [busyWorkbenchId, setBusyWorkbenchId] = useState<string | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<'client' | 'web' | null>(null);
  const [pasteTarget, setPasteTarget] = useState('');
  const [openingByLink, setOpeningByLink] = useState(false);

  const loadCloudState = useCallback(async () => {
    setLoading(true);
    try {
      const avail = await window.motusSeed.workbenchCall<{ available: boolean }>({
        type: 'cloud.available',
      });
      setCloudAvailable(Boolean(avail?.available));
      if (!avail?.available) return;

      const listRes = await window.motusSeed.workbenchCall<{
        owned: CloudWorkbenchSummary[];
        shared_with_me: CloudWorkbenchSummary[];
        web_origin?: string;
      }>({ type: 'cloud.list' });
      setCloudConnected(true);
      if (typeof listRes?.web_origin === 'string' && listRes.web_origin.trim()) {
        setWebOrigin(listRes.web_origin.trim().replace(/\/+$/, ''));
      }
      const ownedList = Array.isArray(listRes?.owned) ? listRes.owned : [];
      setSharedWithMe(Array.isArray(listRes?.shared_with_me) ? listRes.shared_with_me : []);

      if (activeApp?.cloud && activeApp.cloud.role === 'owner') {
        const currentOwned = ownedList.find((w) => w.id === activeApp.cloud?.workbenchId);
        if (currentOwned) {
          const derivedMode: WebShareMode =
            currentOwned.web_share_mode ??
            (currentOwned.public_access && currentOwned.public_access !== 'none' ? 'public' : 'off');
          const derivedAccess: WebDataAccess =
            currentOwned.web_data_access ??
            (currentOwned.public_access === 'collaborate' ? 'read_write' : 'read');
          setWebShareMode(derivedMode);
          setWebDataAccess(derivedAccess);
        } else {
          setWebShareMode('off');
          setWebDataAccess('read');
        }

        const shareRes = await window.motusSeed.workbenchCall<{ shares: ShareRule[] }>({
          type: 'cloud.shares',
          appId: activeApp.id,
        });
        const rules = (Array.isArray(shareRes?.shares) ? shareRes.shares : []).filter(
          (r) => r.target_type !== 'public',
        );
        setShares(rules);
        const orgRule = rules.find((r) => r.target_type === 'org');
        const primary = orgRule ?? rules[0];
        if (!primary) {
          setScopeMode('private');
        } else if (orgRule) {
          setScopeMode('org');
          setSharePreset(toSharePreset(orgRule.permission, orgRule.data_access));
        } else {
          setScopeMode('custom');
          setSharePreset(toSharePreset(primary.permission, primary.data_access));
        }
      } else {
        setShares([]);
        setScopeMode('private');
        setWebShareMode('off');
        setWebDataAccess('read');
      }
    } catch (error) {
      const msg = userFacingErrorMessage(error);
      if (/not connected|not_connected|尚未连接/i.test(msg)) {
        setCloudConnected(false);
      } else {
        toast.error(msg);
      }
    } finally {
      setLoading(false);
    }
  }, [activeApp]);

  const openScopePicker = useCallback(async () => {
    setPickerOpen(true);
    setLoadingDirectory(true);
    try {
      const res = await window.motusSeed.workbenchCall<OrgDirectory>({ type: 'cloud.directory' });
      if (res && typeof res === 'object') {
        setDirectory(res);
      }
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setLoadingDirectory(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setShowCommitInput(false);
    setPickerOpen(false);
    void loadCloudState();
  }, [open, loadCloudState]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (pickerOpen) {
        event.preventDefault();
        setPickerOpen(false);
      } else {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, pickerOpen, onClose]);

  if (!open) return null;

  const buildClientShareLink = (workbenchId: string): string => `motusai-seed://workbench/${workbenchId}`;

  const buildWebUrl = (workbenchId: string): string => {
    if (activeApp?.cloud?.workbenchId === workbenchId && activeApp.cloud.webUrl && /^https?:\/\//i.test(activeApp.cloud.webUrl)) {
      return activeApp.cloud.webUrl;
    }
    if (webOrigin && /^https?:\/\//i.test(webOrigin)) {
      return `${webOrigin}/w/${encodeURIComponent(workbenchId)}`;
    }
    return '';
  };

  const parseWorkbenchIdFromInput = (raw: string): string => {
    const trimmed = raw.trim();
    const webMatch = trimmed.match(/https?:\/\/[^/\s]+\/w\/([a-zA-Z0-9_-]+)/i);
    if (webMatch?.[1]) return decodeURIComponent(webMatch[1]);
    const match = trimmed.match(/motusai-seed:\/\/workbench\/([a-zA-Z0-9-]+)/i);
    if (match?.[1]) return match[1];
    const uuidMatch = trimmed.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    return uuidMatch?.[0] ?? trimmed;
  };

  const handleCopyClientLink = async (fullInvite = false) => {
    if (!activeApp?.cloud?.workbenchId) return;
    const link = buildClientShareLink(activeApp.cloud.workbenchId);
    const text = fullInvite
      ? `【MotusAI Seed 工作台】${activeApp.name}\n打开 Seed → 工作台右上角云朵图标 →「团队分享」即可查看，或粘贴链接直达：\n${link}`
      : link;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget('client');
      toast.success(fullInvite ? '已复制客户端邀请口令' : '已复制 Seed 客户端链接');
      setTimeout(() => setCopiedTarget(null), 1800);
    } catch {
      toast.error('写入剪贴板失败');
    }
  };

  const handleCopyWebLink = async () => {
    if (!activeApp?.cloud?.workbenchId) return;
    const webUrl = buildWebUrl(activeApp.cloud.workbenchId);
    if (!webUrl) {
      toast.error('网页链接尚未就绪，请点击刷新重试');
      return;
    }
    try {
      await navigator.clipboard.writeText(webUrl);
      setCopiedTarget('web');
      toast.success('已复制网页链接，可在任意浏览器打开');
      setTimeout(() => setCopiedTarget(null), 1800);
    } catch {
      toast.error('写入剪贴板失败');
    }
  };

  const handlePublishOrPush = async () => {
    if (!activeApp) return;
    setPublishing(true);
    try {
      const res = await window.motusSeed.workbenchCall<{
        mode: 'created' | 'committed';
        notified_forks?: number;
      }>({
        type: 'cloud.publish',
        appId: activeApp.id,
        commitMessage:
          commitMessage.trim() ||
          (pendingAdoptedUpstreamCommitId ? '由 AI 助手采纳上游更新并同步' : undefined),
        ...(pendingAdoptedUpstreamCommitId
          ? { adoptedUpstreamCommitId: pendingAdoptedUpstreamCommitId }
          : {}),
      });
      setCommitMessage('');
      setShowCommitInput(false);
      if (pendingAdoptedUpstreamCommitId) onAdoptedCommitPushed?.();
      toast.success(
        res.mode === 'created'
          ? `已发布「${activeApp.name}」到企业云端`
          : res.notified_forks && res.notified_forks > 0
            ? `已再次发布，并提醒 ${res.notified_forks} 个下游 Fork`
            : '已同步最新版本到云端',
      );
      await onCloudChanged();
      await loadCloudState();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setPublishing(false);
    }
  };

  const applyShareChange = async (next: {
    scope: ScopeMode;
    preset: SharePreset;
  }) => {
    if (!activeApp?.cloud) return;
    setSavingShare(true);
    try {
      const mapped = fromSharePreset(next.preset);
      let targets: Array<{ targetType: 'org' | 'department' | 'user'; targetValue: string }> = [];
      if (next.scope === 'org') {
        targets = [{ targetType: 'org', targetValue: '*' }];
      } else if (next.scope === 'custom') {
        targets = shares
          .filter((s): s is ShareRule & { target_type: 'department' | 'user' } =>
            s.target_type === 'department' || s.target_type === 'user',
          )
          .map((s) => ({ targetType: s.target_type, targetValue: s.target_value }));
      }
      await window.motusSeed.workbenchCall({
        type: 'cloud.sync_shares',
        appId: activeApp.id,
        targets,
        permission: mapped.permission,
        dataAccess: mapped.dataAccess,
      });
      toast.success(next.scope === 'private' ? '已设为仅自己可在 Seed 查看' : 'Seed 团队分享权限已更新');
      await loadCloudState();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setSavingShare(false);
    }
  };

  const applyCustomSelection = async (selection: { departments: string[]; userIds: string[] }) => {
    if (!activeApp?.cloud) return;
    setSavingShare(true);
    try {
      const mapped = fromSharePreset(sharePreset);
      const targets: Array<{ targetType: 'org' | 'department' | 'user'; targetValue: string }> = [
        ...selection.departments.map((d) => ({ targetType: 'department' as const, targetValue: d })),
        ...selection.userIds.map((id) => ({ targetType: 'user' as const, targetValue: id })),
      ];
      await window.motusSeed.workbenchCall({
        type: 'cloud.sync_shares',
        appId: activeApp.id,
        targets,
        permission: mapped.permission,
        dataAccess: mapped.dataAccess,
      });
      setPickerOpen(false);
      toast.success(
        targets.length > 0
          ? `已更新指定范围（${targets.length} 项）`
          : '未选择任何成员或部门，已恢复为仅自己可见',
      );
      await loadCloudState();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setSavingShare(false);
    }
  };

  const applyWebShareChange = async (next: {
    mode: WebShareMode;
    dataAccess: WebDataAccess;
  }) => {
    if (!activeApp?.cloud) return;
    setSavingWebShare(true);
    try {
      await window.motusSeed.workbenchCall({
        type: 'cloud.web_share',
        appId: activeApp.id,
        webShareMode: next.mode,
        webDataAccess: next.dataAccess,
      });
      toast.success(
        next.mode === 'off'
          ? '已关闭网页分享'
          : next.mode === 'public'
            ? '已开启公开网页分享（免登录）'
            : '已开启企业内网页分享（需登录）',
      );
      await onCloudChanged();
      await loadCloudState();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setSavingWebShare(false);
    }
  };

  const handleRevokeShare = async (shareId: string) => {
    if (!activeApp) return;
    try {
      await window.motusSeed.workbenchCall({
        type: 'cloud.revoke_share',
        appId: activeApp.id,
        shareId,
      });
      toast.success('已移除授权');
      await loadCloudState();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    }
  };

  const handleOpenShared = async (wb: CloudWorkbenchSummary) => {
    setBusyWorkbenchId(wb.id);
    try {
      const res = await window.motusSeed.workbenchCall<{ appId: string }>({
        type: 'cloud.open_shared',
        workbenchId: wb.id,
      });
      toast.success(`已打开「${wb.title}」`);
      await onCloudChanged(res.appId);
      onClose();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setBusyWorkbenchId(null);
    }
  };

  const handleFork = async (wb: CloudWorkbenchSummary) => {
    setBusyWorkbenchId(wb.id);
    try {
      const res = await window.motusSeed.workbenchCall<{ appId: string }>({
        type: 'cloud.fork',
        workbenchId: wb.id,
        dataMode: forkDataMode,
      });
      toast.success(`已 Fork「${wb.title}」为你的独立版本`);
      await onCloudChanged(res.appId);
      onClose();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setBusyWorkbenchId(null);
    }
  };

  const handleOpenByLink = async (mode: 'preview' | 'fork') => {
    const workbenchId = parseWorkbenchIdFromInput(pasteTarget);
    if (!workbenchId) {
      toast.error('请粘贴分享链接或工作台 ID');
      return;
    }
    setOpeningByLink(true);
    try {
      const res = await window.motusSeed.workbenchCall<{ appId: string }>(
        mode === 'fork'
          ? { type: 'cloud.fork', workbenchId, dataMode: forkDataMode }
          : { type: 'cloud.open_shared', workbenchId },
      );
      toast.success(mode === 'fork' ? '已 Fork 为你的独立版本' : '已打开实时预览');
      setPasteTarget('');
      await onCloudChanged(res.appId);
      onClose();
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setOpeningByLink(false);
    }
  };

  // Compute anchored popover coordinates right below the top-right Cloud button (Figure 3 style)
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const activeWidth = pickerOpen ? Math.min(PICKER_POPOVER_WIDTH, vw - 24) : POPOVER_WIDTH;
  const topPx = anchor ? Math.round(anchor.bottom + 10) : 54;
  const desiredLeft = anchor ? Math.round(anchor.left + anchor.width / 2 - activeWidth + 32) : vw - activeWidth - 16;
  const leftPx = Math.max(12, Math.min(vw - activeWidth - 12, desiredLeft));
  const caretLeftPx = anchor
    ? Math.max(20, Math.min(activeWidth - 24, Math.round(anchor.left + anchor.width / 2 - leftPx)))
    : activeWidth - 40;

  const isOwner = !activeApp?.cloud || activeApp.cloud.role === 'owner';
  const customDepartments = shares
    .filter((s) => s.target_type === 'department')
    .map((s) => s.target_value);
  const customUserIds = shares
    .filter((s) => s.target_type === 'user')
    .map((s) => s.target_value);

  return (
    <>
      {/* Transparent click-outside layer (no heavy dark backdrop) */}
      <div className="fixed inset-0 z-40" onClick={onClose} aria-hidden="true" />

      <div
        role="dialog"
        aria-label={pickerOpen ? '选择可查看范围' : '发布与分享'}
        style={{ top: topPx, left: leftPx, width: activeWidth }}
        className="fixed z-50 rounded-[14px] border border-border bg-muted/95 text-foreground shadow-[var(--overlay-shadow)] backdrop-blur-xl transition-[width,left] duration-150 dark:bg-card/98"
      >
        {/* Top caret arrow anchored to Cloud icon (matches Seed native popover menu) */}
        <span
          aria-hidden="true"
          style={{ left: caretLeftPx - 6 }}
          className="pointer-events-none absolute -top-[6px] h-3 w-3 rotate-45 rounded-[2px] border-t border-l border-border bg-muted/95 dark:bg-card/98"
        />

        {/* Compact Header (Primary vs Secondary Scope Picker) */}
        {pickerOpen ? (
          <div className="relative flex items-center justify-between border-b border-border/70 px-3 py-2.5">
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="inline-flex items-center gap-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-background/80"
            >
              <ChevronLeft size={15} />
              <span>选择可查看范围</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-md p-1 text-muted-foreground hover:bg-background/80 hover:text-foreground"
              aria-label="关闭"
            >
              <X size={14} />
            </button>
          </div>
        ) : (
          <div className="relative flex items-center justify-between border-b border-border/70 px-4 py-2.5">
            <div className="flex items-center gap-3 text-[13px]">
              <button
                type="button"
                onClick={() => setTab('publish')}
                className={`font-semibold transition-colors ${
                  tab === 'publish' ? 'text-foreground' : 'font-normal text-muted-foreground hover:text-foreground'
                }`}
              >
                发布
              </button>
              <button
                type="button"
                onClick={() => setTab('shared')}
                className={`inline-flex items-center gap-1 transition-colors ${
                  tab === 'shared' ? 'font-semibold text-foreground' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                <span>团队分享</span>
                {sharedWithMe.length > 0 && (
                  <span className="rounded-full bg-accent/15 px-1.5 text-[10px] font-medium text-accent">
                    {sharedWithMe.length}
                  </span>
                )}
              </button>
            </div>
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => void loadCloudState()}
                className="rounded-md p-1 text-muted-foreground hover:bg-background/80 hover:text-foreground"
                aria-label="刷新"
              >
                <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="rounded-md p-1 text-muted-foreground hover:bg-background/80 hover:text-foreground"
                aria-label="关闭"
              >
                <X size={14} />
              </button>
            </div>
          </div>
        )}

        {/* Secondary Panel: Enterprise Department & Member Picker */}
        {pickerOpen ? (
          <WorkbenchScopePicker
            directory={directory}
            loading={loadingDirectory}
            initialDepartments={customDepartments}
            initialUserIds={customUserIds}
            saving={savingShare}
            onCancel={() => {
              setPickerOpen(false);
              if (customDepartments.length === 0 && customUserIds.length === 0) {
                setScopeMode(shares.some((s) => s.target_type === 'org') ? 'org' : 'private');
              }
            }}
            onConfirm={(sel) => void applyCustomSelection(sel)}
          />
        ) : (
        /* Scrollable Compact Grouped Cards */
        <div className="max-h-[74vh] space-y-2.5 overflow-y-auto p-3 text-xs">
          {!cloudAvailable ? (
            <div className="rounded-[12px] border border-border/60 bg-card p-4 text-center">
              <Cloud size={20} className="mx-auto text-muted-foreground" />
              <div className="mt-1.5 font-medium text-foreground">未启用企业云端插件</div>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                请先在「插件」中启用并登录 MotusAI Seed Edge。
              </p>
            </div>
          ) : !cloudConnected ? (
            <div className="rounded-[12px] border border-border/60 bg-card p-4 text-center">
              <Cloud size={20} className="mx-auto text-muted-foreground" />
              <div className="mt-1.5 font-medium text-foreground">尚未登录 Seed Edge</div>
              <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                请前往左侧「插件 → MotusAI Seed Edge」点击「登录并连接」完成授权。
              </p>
            </div>
          ) : tab === 'publish' ? (
            !activeApp ? (
              <div className="rounded-[12px] border border-border/60 bg-card p-4 text-center text-muted-foreground">
                请先打开一个工作台微应用
              </div>
            ) : !isOwner ? (
              <div className="space-y-2.5">
                <div className="rounded-[12px] border border-border/60 bg-card p-3.5">
                  <div className="flex items-center gap-2 font-medium text-foreground">
                    <Eye size={14} className="text-muted-foreground" />
                    <span>实时预览他人分享的工作台</span>
                  </div>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                    协作数据实时同步。如需按自己习惯修改页面，可 Fork 为独立版本，原工作台删除也不影响你。
                  </p>
                  {activeApp.cloud?.permission === 'allow_fork' && (
                    <button
                      type="button"
                      disabled={busyWorkbenchId === activeApp.cloud.workbenchId}
                      onClick={() =>
                        void handleFork({
                          id: activeApp.cloud!.workbenchId,
                          slug: activeApp.id,
                          title: activeApp.name,
                          description: activeApp.description,
                          owner_username: '',
                          owner_display_name: '',
                          data_space_id: activeApp.cloud!.dataSpaceId,
                          head_seq: activeApp.cloud!.headSeq,
                          is_fork: false,
                          upstream_title: null,
                          ahead_count: 0,
                          behind_count: 0,
                          fork_count: 0,
                          share_count: 0,
                          data_record_count: 0,
                          updated_at: activeApp.updatedAt,
                        })
                      }
                      className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent py-1.5 text-xs font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50"
                    >
                      <GitFork size={13} />
                      <span>Fork 为我的二开版本</span>
                    </button>
                  )}
                </div>
              </div>
            ) : !activeApp.cloud ? (
              /* Unpublished State — Ultra Clean 1-Click Publish */
              <div className="rounded-[12px] border border-border/60 bg-card p-3.5">
                <div className="flex items-center gap-2">
                  <Globe size={15} className="text-muted-foreground" />
                  <span className="font-medium text-foreground">{activeApp.name}</span>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                  发布到企业内网云端后，即可分享给同事预览或 Fork 二开，并启用多人实时协作数据空间。
                </p>
                <button
                  type="button"
                  disabled={publishing}
                  onClick={() => void handlePublishOrPush()}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-lg bg-accent py-2 text-xs font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50"
                >
                  {publishing ? <Loader2 size={13} className="animate-spin" /> : <CloudUpload size={13} />}
                  <span>发布到企业云端</span>
                </button>
              </div>
            ) : (
              /* Published State — Modeled Directly on Figure 2 */
              <>
                {/* Card 1: Publish Status + Re-publish strip */}
                <div className="rounded-[12px] border border-border/60 bg-card p-2.5">
                  <div className="flex items-center justify-between gap-2 rounded-[8px] bg-accent/10 px-2.5 py-2 text-[12px]">
                    <span className="truncate text-accent">
                      {pendingAdoptedUpstreamCommitId ? '已采纳上游更新待同步' : '本地修改可同步到云端'}
                    </span>
                    <button
                      type="button"
                      disabled={publishing}
                      onClick={() => {
                        if (showCommitInput) void handlePublishOrPush();
                        else setShowCommitInput(true);
                      }}
                      className="shrink-0 font-medium text-accent hover:underline disabled:opacity-50"
                    >
                      {publishing ? '发布中...' : '再次发布'}
                    </button>
                  </div>

                  {showCommitInput && (
                    <div className="mt-2 flex gap-1.5 px-0.5">
                      <input
                        type="text"
                        autoFocus
                        value={commitMessage}
                        onChange={(e) => setCommitMessage(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handlePublishOrPush();
                        }}
                        placeholder="更新说明（回车直接发布）"
                        className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] text-foreground outline-none focus:border-accent"
                      />
                      <button
                        type="button"
                        disabled={publishing}
                        onClick={() => void handlePublishOrPush()}
                        className="shrink-0 rounded-md bg-accent px-2.5 py-1 text-[11px] font-medium text-accent-foreground hover:opacity-90"
                      >
                        发布
                      </button>
                    </div>
                  )}

                  <div className="mt-2 flex items-center justify-between px-1 py-1 text-[12px]">
                    <div className="flex items-center gap-2 font-medium text-foreground">
                      <Cloud size={14} className="text-muted-foreground" />
                      <span>已发布到企业云端</span>
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      #{activeApp.cloud.headSeq}
                    </span>
                  </div>
                </div>

                {/* Section 1: 企业云端分享（Seed 客户端内使用） */}
                <div className="flex items-center justify-between px-1 pt-0.5 text-[11px] text-muted-foreground">
                  <span>Seed 团队分享</span>
                  <span>客户端内协作 / Fork</span>
                </div>

                <div className="divide-y divide-border/60 rounded-[12px] border border-border/60 bg-card">
                  {/* Row 1: 谁可查看 (仅自己 / 企业内 / 指定范围 -> 二级选人面板) */}
                  <div className="px-3 py-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-[12px] text-foreground">
                        <Lock size={14} className="text-muted-foreground" />
                        <span>谁可查看</span>
                      </div>
                      <div className="relative flex items-center">
                        <select
                          disabled={savingShare}
                          value={scopeMode}
                          onChange={(e) => {
                            const next = e.target.value as ScopeMode;
                            if (next === 'custom') {
                              setScopeMode('custom');
                              void openScopePicker();
                              return;
                            }
                            setScopeMode(next);
                            void applyShareChange({ scope: next, preset: sharePreset });
                          }}
                          className="cursor-pointer appearance-none bg-transparent pr-4 text-right text-[12px] text-muted-foreground outline-none hover:text-foreground"
                        >
                          <option value="private">仅自己</option>
                          <option value="org">企业内</option>
                          <option value="custom">指定范围</option>
                        </select>
                        <ChevronDown size={13} className="pointer-events-none absolute right-0 text-muted-foreground" />
                      </div>
                    </div>

                    {scopeMode === 'custom' && (
                      <button
                        type="button"
                        onClick={() => void openScopePicker()}
                        className="mt-2 flex w-full items-center justify-between rounded-lg bg-muted/60 px-2.5 py-1.5 text-[11px] text-foreground transition-colors hover:bg-muted"
                      >
                        <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                          <Users size={12} className="shrink-0 text-muted-foreground" />
                          <span className="truncate">
                            {customDepartments.length === 0 && customUserIds.length === 0
                              ? '点击勾选部门或成员'
                              : [
                                  customDepartments.length > 0 ? `${customDepartments.length} 个部门` : '',
                                  customUserIds.length > 0 ? `${customUserIds.length} 位成员` : '',
                                ]
                                  .filter(Boolean)
                                  .join('、')}
                          </span>
                        </span>
                        <span className="inline-flex shrink-0 items-center gap-0.5 text-accent">
                          <span>调整</span>
                          <ChevronRight size={12} />
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Row 2: Unified Collaboration Permission (Seed client) */}
                  {scopeMode !== 'private' && (
                    <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <div className="flex items-center gap-2 text-[12px] text-foreground">
                        <ShieldCheck size={14} className="text-muted-foreground" />
                        <span className="inline-flex items-center gap-1">
                          <span>协作权限</span>
                          <Tooltip
                            delayMs={150}
                            content={
                              <div className="space-y-1 text-left text-[11px] leading-relaxed">
                                <div>
                                  <strong>仅预览（只读）</strong>：仅实时查看页面与数据，不可编辑、不可 Fork
                                </div>
                                <div>
                                  <strong>可协作使用</strong>：使用原版页面，可多人实时读写协作记录
                                </div>
                                <div>
                                  <strong>可协作且允许 Fork</strong>：可实时读写协作，也可 Fork 二开（上游更新自动提醒）
                                </div>
                              </div>
                            }
                          >
                            <span
                              tabIndex={0}
                              aria-label="Seed 协作权限说明"
                              className="grid h-4 w-4 shrink-0 cursor-help place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                            >
                              <CircleHelp size={12} strokeWidth={1.8} aria-hidden="true" />
                            </span>
                          </Tooltip>
                        </span>
                      </div>
                      <div className="relative flex items-center">
                        <select
                          disabled={savingShare}
                          value={sharePreset}
                          onChange={(e) => {
                            const nextPreset = e.target.value as SharePreset;
                            setSharePreset(nextPreset);
                            void applyShareChange({ scope: scopeMode, preset: nextPreset });
                          }}
                          className="cursor-pointer appearance-none bg-transparent pr-4 text-right text-[12px] text-muted-foreground outline-none hover:text-foreground"
                        >
                          <option value="preview_only">仅预览（只读）</option>
                          <option value="collaborate">可协作使用</option>
                          <option value="collaborate_fork">可协作且允许 Fork</option>
                        </select>
                        <ChevronDown size={13} className="pointer-events-none absolute right-0 text-muted-foreground" />
                      </div>
                    </div>
                  )}

                  {/* Row 3: Client Share Link (only when shared in Seed) */}
                  {scopeMode !== 'private' && (
                    <div className="px-3 py-2">
                      <div className="flex items-center gap-1.5 rounded-[8px] border border-border bg-background px-2 py-1.5">
                        <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                          {buildClientShareLink(activeApp.cloud.workbenchId)}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopyClientLink(false)}
                          className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                          title="复制 Seed 客户端链接"
                          aria-label="复制 Seed 客户端链接"
                        >
                          {copiedTarget === 'client' ? (
                            <Check size={13} className="text-emerald-600" />
                          ) : (
                            <Copy size={13} />
                          )}
                        </button>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                        <span>同事可在 Seed「团队分享」直接打开</span>
                        <button
                          type="button"
                          onClick={() => void handleCopyClientLink(true)}
                          className="font-medium text-accent hover:underline"
                        >
                          复制口令
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Active fine-grained share chips (department / user with human-readable names) */}
                {shares.some((s) => s.target_type !== 'org') && (
                  <div className="flex flex-wrap gap-1.5 px-0.5">
                    {shares
                      .filter((s) => s.target_type !== 'org')
                      .map((s) => (
                        <span
                          key={s.id}
                          className="inline-flex items-center gap-1 rounded-full border border-border bg-card px-2 py-0.5 text-[11px] text-muted-foreground"
                        >
                          <span>
                            {s.target_type === 'department'
                              ? `部门 · ${s.target_value}`
                              : s.target_display_name || s.target_username || s.target_value}
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleRevokeShare(s.id)}
                            className="hover:text-danger"
                            aria-label="移除该授权"
                          >
                            <Trash2 size={10} />
                          </button>
                        </span>
                      ))}
                  </div>
                )}

                {/* Section 2: 网页分享（任意浏览器直接访问，独立开关） */}
                <div className="flex items-center justify-between px-1 pt-0.5 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <span>网页分享</span>
                    {webShareMode === 'public' && (
                      <span className="rounded-full bg-amber-500/15 px-1.5 py-0.2 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                        公开免登录
                      </span>
                    )}
                  </span>
                  <span>浏览器直接访问</span>
                </div>

                <div className="divide-y divide-border/60 rounded-[12px] border border-border/60 bg-card">
                  {/* Row 1: 网页访问开关 */}
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <div className="flex items-center gap-2 text-[12px] text-foreground">
                      <Globe size={14} className="text-muted-foreground" />
                      <span>网页访问</span>
                    </div>
                    <div className="relative flex items-center">
                      <select
                        disabled={savingWebShare}
                        value={webShareMode}
                        onChange={(e) => {
                          const nextMode = e.target.value as WebShareMode;
                          setWebShareMode(nextMode);
                          void applyWebShareChange({ mode: nextMode, dataAccess: webDataAccess });
                        }}
                        className="cursor-pointer appearance-none bg-transparent pr-4 text-right text-[12px] text-muted-foreground outline-none hover:text-foreground"
                      >
                        <option value="off">关闭</option>
                        <option value="org">企业内（需登录）</option>
                        <option value="public">公开（免登录）</option>
                      </select>
                      <ChevronDown size={13} className="pointer-events-none absolute right-0 text-muted-foreground" />
                    </div>
                  </div>

                  {/* Row 2 & 3: Enabled Web Share permissions & real http(s) URL */}
                  {webShareMode !== 'off' && (
                    <>
                      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                        <div className="flex items-center gap-2 text-[12px] text-foreground">
                          <ShieldCheck size={14} className="text-muted-foreground" />
                          <span className="inline-flex items-center gap-1">
                            <span>网页权限</span>
                            <Tooltip
                              delayMs={150}
                              content={
                                <div className="space-y-1 text-left text-[11px] leading-relaxed">
                                  <div>
                                    <strong>仅预览（只读）</strong>：浏览器实时查看页面与数据，不可编辑
                                  </div>
                                  <div>
                                    <strong>可协作使用</strong>：浏览器直接使用，多人实时读写协作记录
                                  </div>
                                  <div className="text-amber-600 dark:text-amber-400">
                                    {webShareMode === 'public'
                                      ? '公开免登录仅访问本工作台协作数据，无法查询企业外部数据库且不支持匿名 Fork。'
                                      : '企业内网页登录后按员工行级权限查看只读数据集与实时协作数据；如需 Fork 二开请在 Seed 客户端打开。'}
                                  </div>
                                </div>
                              }
                            >
                              <span
                                tabIndex={0}
                                aria-label="网页权限说明"
                                className="grid h-4 w-4 shrink-0 cursor-help place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                              >
                                <CircleHelp size={12} strokeWidth={1.8} aria-hidden="true" />
                              </span>
                            </Tooltip>
                          </span>
                        </div>
                        <div className="relative flex items-center">
                          <select
                            disabled={savingWebShare}
                            value={webDataAccess}
                            onChange={(e) => {
                              const nextAccess = e.target.value as WebDataAccess;
                              setWebDataAccess(nextAccess);
                              void applyWebShareChange({ mode: webShareMode, dataAccess: nextAccess });
                            }}
                            className="cursor-pointer appearance-none bg-transparent pr-4 text-right text-[12px] text-muted-foreground outline-none hover:text-foreground"
                          >
                            <option value="read">仅预览（只读）</option>
                            <option value="read_write">可协作使用</option>
                          </select>
                          <ChevronDown size={13} className="pointer-events-none absolute right-0 text-muted-foreground" />
                        </div>
                      </div>

                      {(() => {
                        const webUrl = buildWebUrl(activeApp.cloud.workbenchId);
                        return (
                          <div className="px-3 py-2.5">
                            <div className="flex items-center justify-between text-[11px]">
                              <span className="text-muted-foreground">网页链接</span>
                              {webUrl ? (
                                <a
                                  href={webUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-0.5 font-medium text-accent hover:underline"
                                >
                                  <span>查看</span>
                                  <ChevronRight size={12} />
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => void loadCloudState()}
                                  className="text-accent hover:underline"
                                >
                                  刷新链接
                                </button>
                              )}
                            </div>
                            <div className="mt-1.5 flex items-center gap-1.5 rounded-[8px] border border-border bg-background px-2 py-1.5">
                              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">
                                {webUrl || '正在获取 http(s) 网页地址...'}
                              </span>
                              <button
                                type="button"
                                disabled={!webUrl}
                                onClick={() => void handleCopyWebLink()}
                                className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                                title="复制网页链接"
                                aria-label="复制网页链接"
                              >
                                {copiedTarget === 'web' ? (
                                  <Check size={13} className="text-emerald-600" />
                                ) : (
                                  <Copy size={13} />
                                )}
                              </button>
                            </div>
                          </div>
                        );
                      })()}
                    </>
                  )}
                </div>
              </>
            )
          ) : (
            /* Tab 2: 团队分享给我 */
            <>
              <div className="rounded-[12px] border border-border/60 bg-card p-3">
                <div className="text-[11px] font-medium text-foreground">粘贴链接打开</div>
                <div className="mt-1.5 flex gap-1.5">
                  <input
                    type="text"
                    value={pasteTarget}
                    onChange={(e) => setPasteTarget(e.target.value)}
                    placeholder="粘贴网页链接 https://.../w/... 或工作台 ID"
                    className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-1 text-[11px] text-foreground outline-none focus:border-accent"
                  />
                  <button
                    type="button"
                    disabled={openingByLink || !pasteTarget.trim()}
                    onClick={() => void handleOpenByLink('preview')}
                    className="shrink-0 rounded-md border border-border bg-card px-2 py-1 text-[11px] font-medium text-foreground hover:bg-muted disabled:opacity-50"
                  >
                    预览
                  </button>
                  <button
                    type="button"
                    disabled={openingByLink || !pasteTarget.trim()}
                    onClick={() => void handleOpenByLink('fork')}
                    className="shrink-0 rounded-md bg-accent px-2 py-1 text-[11px] font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50"
                  >
                    Fork
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between rounded-[12px] border border-border/60 bg-card px-3 py-2 text-[11px]">
                <span className="text-muted-foreground">Fork 数据模式</span>
                <div className="relative flex items-center">
                  <select
                    value={forkDataMode}
                    onChange={(e) => setForkDataMode(e.target.value as 'shared' | 'isolated')}
                    className="cursor-pointer appearance-none bg-transparent pr-4 text-right text-[11px] text-foreground outline-none"
                  >
                    <option value="shared">共享实时协作数据</option>
                    <option value="isolated">克隆独立数据副本</option>
                  </select>
                  <ChevronDown size={12} className="pointer-events-none absolute right-0 text-muted-foreground" />
                </div>
              </div>

              <div className="divide-y divide-border/60 rounded-[12px] border border-border/60 bg-card">
                {sharedWithMe.length === 0 ? (
                  <div className="p-4 text-center text-[11px] text-muted-foreground">
                    暂无同事分享给你的工作台
                  </div>
                ) : (
                  sharedWithMe.map((wb) => (
                    <div key={wb.id} className="flex items-center justify-between gap-2 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-foreground">{wb.title}</div>
                        <div className="mt-0.5 truncate text-[10px] text-muted-foreground">
                          {wb.owner_display_name || wb.owner_username} ·{' '}
                          {formatSharePresetLabel(wb.access?.permission, wb.access?.data_access)}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          disabled={busyWorkbenchId === wb.id}
                          onClick={() => void handleOpenShared(wb)}
                          className="rounded-md border border-border px-2 py-1 text-[11px] text-foreground hover:bg-muted disabled:opacity-50"
                        >
                          预览
                        </button>
                        {wb.access?.permission === 'allow_fork' && (
                          <button
                            type="button"
                            disabled={busyWorkbenchId === wb.id}
                            onClick={() => void handleFork(wb)}
                            className="rounded-md bg-accent px-2 py-1 text-[11px] font-medium text-accent-foreground hover:opacity-90 disabled:opacity-50"
                          >
                            Fork
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>
        )}
      </div>
    </>
  );
}
