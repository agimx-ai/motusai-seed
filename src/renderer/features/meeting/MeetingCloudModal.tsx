import {
  ArrowUpRight,
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  CloudUpload,
  Copy,
  Eye,
  FileText,
  Globe,
  KeyRound,
  Loader2,
  Lock,
  QrCode,
  RefreshCw,
  RotateCw,
  Trash2,
  Users,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from '@motus-ai/seed-sdk';
import {
  Button,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tooltip,
} from '@motus-ai/seed-sdk/react';
import type {
  MeetingCloudStatus,
  MeetingContentScope,
  MeetingDetail,
  MeetingOrgDirectory,
  MeetingShareRule,
  MeetingSnapshotAccessMode,
  MeetingViewStats,
  MeetingWebSnapshot,
  SharedMeetingDetail,
} from '../../../shared/meeting';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import {
  LiquidGlassPopover,
  LiquidGlassSection,
  type LiquidGlassAnchor,
} from '../../components/LiquidGlass';
import { copyTextToClipboard } from '../../lib/clipboard';
import { userFacingErrorMessage } from '../../lib/errors';
import { encodeQrSvg } from '../../lib/qr-svg';
import { WorkbenchScopePicker, type OrgDirectory } from '../workbench/WorkbenchScopePicker';

type ScopeMode = 'private' | 'org' | 'custom';
type SnapshotExpiryPreset = '7' | '30' | 'never';

type QrTarget = {
  title: string;
  url: string;
  passcode?: string | null;
};

const SHARE_SELECT_TRIGGER_CLASS =
  'h-7 w-auto gap-1 rounded-lg border-transparent bg-transparent px-2 text-xs text-muted-foreground shadow-none hover:bg-black/[0.055] hover:text-foreground data-[state=open]:bg-black/[0.055] data-[state=open]:text-foreground dark:bg-transparent dark:hover:bg-white/[0.10] dark:data-[state=open]:bg-white/[0.10]';
const SHARE_SELECT_CONTENT_CLASS =
  'w-max min-w-[var(--radix-select-trigger-width)] whitespace-nowrap';

const POPOVER_WIDTH = 348;
const PICKER_POPOVER_WIDTH = 540;

const PASSCODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function generateLocalPasscode(length = 4): string {
  let out = '';
  const values = new Uint32Array(length);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(values);
    for (let i = 0; i < length; i += 1) {
      out += PASSCODE_CHARS[values[i]! % PASSCODE_CHARS.length];
    }
    return out;
  }
  for (let i = 0; i < length; i += 1) {
    out += PASSCODE_CHARS[Math.floor(Math.random() * PASSCODE_CHARS.length)];
  }
  return out;
}

function formatShortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export type MeetingCloudModalProps = {
  open: boolean;
  anchor?: LiquidGlassAnchor | null;
  onClose: () => void;
  localDetail: MeetingDetail | null;
  sharedDetail?: SharedMeetingDetail | null;
  onLocalDetailUpdated?: (detail: MeetingDetail) => void;
  onCloudStatusChange?: (status: MeetingCloudStatus | null) => void;
  onSaveSharedToLocal?: () => Promise<void>;
  savingSharedToLocal?: boolean;
};

export function MeetingCloudModal({
  open,
  anchor,
  onClose,
  localDetail,
  sharedDetail = null,
  onLocalDetailUpdated,
  onCloudStatusChange,
  onSaveSharedToLocal,
  savingSharedToLocal = false,
}: MeetingCloudModalProps) {
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<MeetingCloudStatus | null>(null);
  const [publishing, setPublishing] = useState(false);
  const [unpublishing, setUnpublishing] = useState(false);
  const [unpublishConfirmOpen, setUnpublishConfirmOpen] = useState(false);

  const [contentScope, setContentScope] = useState<MeetingContentScope>(
    localDetail?.meeting.cloud?.content_scope ?? 'summary_only',
  );
  const [shares, setShares] = useState<MeetingShareRule[]>([]);
  const [scopeMode, setScopeMode] = useState<ScopeMode>('private');
  const [savingShare, setSavingShare] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [directory, setDirectory] = useState<OrgDirectory | null>(null);
  const [loadingDirectory, setLoadingDirectory] = useState(false);

  const [views, setViews] = useState<MeetingViewStats | null>(null);
  const [viewersSubViewOpen, setViewersSubViewOpen] = useState(false);
  const [loadingViews, setLoadingViews] = useState(false);

  const [snapshots, setSnapshots] = useState<MeetingWebSnapshot[]>([]);
  const [snapshotsEnabled, setSnapshotsEnabled] = useState(true);
  const [snapshotAccessMode, setSnapshotAccessMode] = useState<'off' | MeetingSnapshotAccessMode>('off');
  const [snapshotPasscode, setSnapshotPasscode] = useState(() => generateLocalPasscode(4));
  const [snapshotExpiry, setSnapshotExpiry] = useState<SnapshotExpiryPreset>('7');
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);
  const [togglingSnapshots, setTogglingSnapshots] = useState(false);
  const [revokingSnapshotId, setRevokingSnapshotId] = useState<string | null>(null);

  const [qrTarget, setQrTarget] = useState<QrTarget | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const loadSeqRef = useRef(0);
  const localMeeting = localDetail?.meeting ?? null;
  const binding = localMeeting?.cloud ?? null;
  const isSharedView = Boolean(sharedDetail && !localDetail);

  useEffect(() => {
    setContentScope(localDetail?.meeting.cloud?.content_scope ?? 'summary_only');
  }, [localDetail?.meeting.id, localDetail?.meeting.cloud?.content_scope]);

  useEffect(() => {
    if (!open) {
      setPickerOpen(false);
      setViewersSubViewOpen(false);
      setQrTarget(null);
      setUnpublishConfirmOpen(false);
    }
  }, [open]);

  const markCopied = (key: string) => {
    setCopiedKey(key);
    window.setTimeout(() => {
      setCopiedKey((prev) => (prev === key ? null : prev));
    }, 1500);
  };

  const loadCloudState = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!localMeeting || !window.motusSeed?.meetingCloud) return;
      const reqSeq = ++loadSeqRef.current;
      if (!opts?.silent) setLoading(true);
      try {
        const nextStatus = await window.motusSeed.meetingCloud<MeetingCloudStatus>({
          type: 'status',
          localMeetingId: localMeeting.id,
        });
        if (reqSeq !== loadSeqRef.current) return;
        setStatus(nextStatus);
        onCloudStatusChange?.(nextStatus);

        if (!nextStatus.available || !nextStatus.connected || !localMeeting.cloud || nextStatus.remoteMissing) {
          setShares([]);
          setScopeMode('private');
          setViews(null);
          setSnapshots([]);
          setSnapshotsEnabled(true);
          setSnapshotAccessMode('off');
          return;
        }

        const [sharesRes, viewsRes, snapshotsRes] = await Promise.all([
          nextStatus.hasOrg
            ? window.motusSeed
                .meetingCloud<{ shares?: MeetingShareRule[] }>({
                  type: 'shares.list',
                  localMeetingId: localMeeting.id,
                })
                .catch(() => ({ shares: [] as MeetingShareRule[] }))
            : Promise.resolve({ shares: [] as MeetingShareRule[] }),
          nextStatus.hasOrg
            ? window.motusSeed
                .meetingCloud<MeetingViewStats>({
                  type: 'views.list',
                  localMeetingId: localMeeting.id,
                })
                .catch(() => null)
            : Promise.resolve(null),
          window.motusSeed
            .meetingCloud<{ enabled?: boolean; snapshots?: MeetingWebSnapshot[] }>({
              type: 'snapshots.list',
              localMeetingId: localMeeting.id,
            })
            .catch(() => ({ enabled: true, snapshots: [] as MeetingWebSnapshot[] })),
        ]);
        if (reqSeq !== loadSeqRef.current) return;

        const loadedShares = Array.isArray(sharesRes?.shares) ? sharesRes.shares : [];
        setShares(loadedShares);
        if (loadedShares.some((s) => s.target_type === 'org')) {
          setScopeMode('org');
        } else if (loadedShares.some((s) => s.target_type === 'department' || s.target_type === 'user')) {
          setScopeMode('custom');
        } else {
          setScopeMode('private');
        }

        setViews(viewsRes);

        const loadedSnaps = Array.isArray(snapshotsRes?.snapshots) ? snapshotsRes.snapshots : [];
        const loadedEnabled = snapshotsRes?.enabled !== false;
        setSnapshots(loadedSnaps);
        setSnapshotsEnabled(loadedEnabled);
        setSnapshotAccessMode(
          loadedEnabled && loadedSnaps.length > 0 ? loadedSnaps[0]!.access_mode : 'off',
        );
      } catch (error) {
        if (reqSeq === loadSeqRef.current && !opts?.silent) {
          toast.error(userFacingErrorMessage(error));
        }
      } finally {
        if (reqSeq === loadSeqRef.current) setLoading(false);
      }
    },
    [localMeeting?.id, localMeeting?.cloud?.remote_id, onCloudStatusChange],
  );

  useEffect(() => {
    if (open && localMeeting && !isSharedView) {
      void loadCloudState();
    }
  }, [open, localMeeting?.id, localMeeting?.cloud?.remote_id, isSharedView, loadCloudState]);

  const loadDirectoryIfNeeded = useCallback(async () => {
    if (loadingDirectory || !window.motusSeed?.meetingCloud) return;
    setLoadingDirectory(true);
    try {
      const dir = await window.motusSeed.meetingCloud<MeetingOrgDirectory | null>({
        type: 'directory',
        ...(status?.provider ? { provider: status.provider } : {}),
        ...(status?.providerPluginId ? { providerPluginId: status.providerPluginId } : {}),
      });
      setDirectory(dir);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setLoadingDirectory(false);
    }
  }, [loadingDirectory, status?.provider, status?.providerPluginId]);

  const departmentLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const dept of directory?.departments ?? []) {
      const label = dept.full_path || dept.name;
      if (dept.id) map.set(dept.id, label);
      map.set(dept.name, label);
      if (dept.full_path) map.set(dept.full_path, label);
    }
    return map;
  }, [directory]);

  const refreshLocalDetail = async (id: string) => {
    const latest = await window.motusSeed.meetingGet(id);
    if (latest) onLocalDetailUpdated?.(latest);
  };

  const handlePublishOrUpdate = async (opts?: {
    scope?: MeetingContentScope;
    recreate?: boolean;
  }) => {
    if (!localMeeting) return;
    const targetScope = opts?.scope ?? contentScope;
    setPublishing(true);
    try {
      await window.motusSeed.meetingCloud({
        type: 'publish',
        localMeetingId: localMeeting.id,
        contentScope: targetScope,
        recreate: opts?.recreate,
      });
      await refreshLocalDetail(localMeeting.id);
      toast.success(
        binding && !opts?.recreate
          ? t('meeting.share.toastUpdated')
          : t('meeting.share.toastPublished'),
      );
      await loadCloudState({ silent: true });
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setPublishing(false);
    }
  };

  const handleUnpublish = async () => {
    if (!localMeeting) return;
    setUnpublishing(true);
    try {
      await window.motusSeed.meetingCloud({
        type: 'unpublish',
        localMeetingId: localMeeting.id,
      });
      setUnpublishConfirmOpen(false);
      await refreshLocalDetail(localMeeting.id);
      toast.success(t('meeting.share.toastUnpublished'));
      await loadCloudState({ silent: true });
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setUnpublishing(false);
    }
  };

  const handleUnbind = async () => {
    if (!localMeeting) return;
    setUnpublishing(true);
    try {
      await window.motusSeed.meetingCloud({
        type: 'unbind',
        localMeetingId: localMeeting.id,
      });
      await refreshLocalDetail(localMeeting.id);
      toast.success(t('meeting.share.toastUnbound'));
      await loadCloudState({ silent: true });
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setUnpublishing(false);
    }
  };

  const syncCloudCounts = (patch: Partial<Pick<MeetingCloudStatus, 'shareCount' | 'activeSnapshotCount'>>) => {
    setStatus((prev) => {
      if (!prev) return prev;
      const next = { ...prev, ...patch };
      onCloudStatusChange?.(next);
      return next;
    });
  };

  const applyScopeTargets = async (
    targets: Array<{ target_type: 'user' | 'department' | 'org'; target_value: string }>,
    toastMessage: string,
  ) => {
    if (!localMeeting) return;
    setSavingShare(true);
    try {
      const res = await window.motusSeed.meetingCloud<{ shares: MeetingShareRule[] }>({
        type: 'shares.sync',
        localMeetingId: localMeeting.id,
        targets,
      });
      const nextShares = Array.isArray(res?.shares) ? res.shares : [];
      setShares(nextShares);
      syncCloudCounts({ shareCount: nextShares.length });
      if (nextShares.some((s) => s.target_type === 'org')) setScopeMode('org');
      else if (nextShares.length > 0) setScopeMode('custom');
      else setScopeMode('private');
      setPickerOpen(false);
      toast.success(toastMessage);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setSavingShare(false);
    }
  };

  const handleRevokeShare = async (shareId: string) => {
    if (!localMeeting) return;
    setSavingShare(true);
    try {
      const res = await window.motusSeed.meetingCloud<{ shares: MeetingShareRule[] }>({
        type: 'shares.delete',
        localMeetingId: localMeeting.id,
        shareId,
      });
      const nextShares = Array.isArray(res?.shares) ? res.shares : [];
      setShares(nextShares);
      syncCloudCounts({ shareCount: nextShares.length });
      if (nextShares.some((s) => s.target_type === 'org')) setScopeMode('org');
      else if (nextShares.length > 0) setScopeMode('custom');
      else setScopeMode('private');
      toast.success(t('meeting.share.toastShareRevoked'));
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setSavingShare(false);
    }
  };

  const handleOpenScopePicker = async () => {
    setPickerOpen(true);
    await loadDirectoryIfNeeded();
  };

  const handleOpenViewers = async () => {
    setViewersSubViewOpen(true);
    if (!localMeeting) return;
    setLoadingViews(true);
    try {
      const res = await window.motusSeed.meetingCloud<MeetingViewStats>({
        type: 'views.list',
        localMeetingId: localMeeting.id,
      });
      setViews(res);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setLoadingViews(false);
    }
  };

  const handleToggleSnapshots = async (nextMode: 'off' | MeetingSnapshotAccessMode) => {
    if (!localMeeting) return;
    setSnapshotAccessMode(nextMode);
    if (nextMode === 'off') {
      if (snapshots.length === 0) return;
      setTogglingSnapshots(true);
      try {
        const res = await window.motusSeed.meetingCloud<{
          enabled: boolean;
          snapshots: MeetingWebSnapshot[];
        }>({
          type: 'snapshots.set_enabled',
          localMeetingId: localMeeting.id,
          enabled: false,
        });
        setSnapshotsEnabled(res.enabled);
        setSnapshots(res.snapshots ?? []);
        syncCloudCounts({
          activeSnapshotCount: res.enabled ? (res.snapshots ?? []).filter((s) => !s.expired).length : 0,
        });
        toast.success(t('meeting.share.toastSnapshotsPaused'));
      } catch (error) {
        toast.error(userFacingErrorMessage(error));
      } finally {
        setTogglingSnapshots(false);
      }
      return;
    }

    if (!snapshotsEnabled && snapshots.length > 0) {
      setTogglingSnapshots(true);
      try {
        const res = await window.motusSeed.meetingCloud<{
          enabled: boolean;
          snapshots: MeetingWebSnapshot[];
        }>({
          type: 'snapshots.set_enabled',
          localMeetingId: localMeeting.id,
          enabled: true,
        });
        setSnapshotsEnabled(res.enabled);
        setSnapshots(res.snapshots ?? []);
        syncCloudCounts({
          activeSnapshotCount: res.enabled ? (res.snapshots ?? []).filter((s) => !s.expired).length : 0,
        });
      } catch (error) {
        toast.error(userFacingErrorMessage(error));
      } finally {
        setTogglingSnapshots(false);
      }
    }
  };

  const handleCreateSnapshot = async () => {
    if (!localMeeting || snapshotAccessMode === 'off') return;
    const cleanCode = snapshotPasscode.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    if (snapshotAccessMode === 'passcode' && (cleanCode.length < 4 || cleanCode.length > 16)) {
      toast.error(t('meeting.share.passcodeInvalid'));
      return;
    }
    setCreatingSnapshot(true);
    try {
      const expiresInDays = snapshotExpiry === 'never' ? null : Number(snapshotExpiry);
      const res = await window.motusSeed.meetingCloud<{ snapshot: MeetingWebSnapshot }>({
        type: 'snapshots.create',
        localMeetingId: localMeeting.id,
        accessMode: snapshotAccessMode,
        ...(snapshotAccessMode === 'passcode' ? { passcode: cleanCode } : {}),
        expiresInDays,
        contentScope,
      });
      if (res?.snapshot) {
        const nextList = [res.snapshot, ...snapshots.filter((s) => s.id !== res.snapshot.id)];
        setSnapshots(nextList);
        setSnapshotsEnabled(true);
        syncCloudCounts({ activeSnapshotCount: nextList.filter((s) => !s.expired).length });
        const link = resolveSnapshotUrl(res.snapshot);
        if (link) {
          const textToCopy =
            res.snapshot.access_mode === 'passcode' && res.snapshot.passcode
              ? `${link}\n${t('meeting.share.passcodeCopyPrefix')}${res.snapshot.passcode}`
              : link;
          await copyTextToClipboard(textToCopy).catch(() => undefined);
          toast.success(t('meeting.share.toastSnapshotCreatedCopied'));
        } else {
          toast.success(t('meeting.share.toastSnapshotCreated'));
        }
      }
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const handleRevokeSnapshot = async (snapshotId: string) => {
    if (!localMeeting) return;
    setRevokingSnapshotId(snapshotId);
    try {
      await window.motusSeed.meetingCloud({
        type: 'snapshots.revoke',
        localMeetingId: localMeeting.id,
        snapshotId,
      });
      const nextList = snapshots.filter((s) => s.id !== snapshotId);
      setSnapshots(nextList);
      syncCloudCounts({
        activeSnapshotCount: snapshotsEnabled ? nextList.filter((s) => !s.expired).length : 0,
      });
      toast.success(t('meeting.share.toastSnapshotRevoked'));
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setRevokingSnapshotId(null);
    }
  };

  const resolveSnapshotUrl = (snap: MeetingWebSnapshot): string => {
    if (snap.share_url && /^https?:\/\//i.test(snap.share_url)) return snap.share_url;
    if (status?.webOrigin && snap.share_path) {
      return `${status.webOrigin.replace(/\/+$/, '')}${snap.share_path.startsWith('/') ? '' : '/'}${snap.share_path}`;
    }
    return snap.share_url || snap.share_path || '';
  };

  const handleCopyText = async (key: string, text: string, successMessage: string) => {
    try {
      await copyTextToClipboard(text);
      markCopied(key);
      toast.success(successMessage);
    } catch {
      toast.error(t('meeting.export.copyFailed'));
    }
  };

  const openExternal = (url: string) => {
    void window.motusSeed.meetingOpenExternalUrl(url).catch((err) => toast.error(userFacingErrorMessage(err)));
  };

  const customDepartments = shares
    .filter((s) => s.target_type === 'department')
    .map((s) => s.target_value);
  const customUserIds = shares
    .filter((s) => s.target_type === 'user')
    .map((s) => s.target_value);

  const subViewOpen = pickerOpen || viewersSubViewOpen || qrTarget !== null;
  const activeWidth = pickerOpen ? PICKER_POPOVER_WIDTH : POPOVER_WIDTH;
  const isPublished = Boolean(binding && !status?.remoteMissing);
  const showUpdateStrip = Boolean(isPublished && status?.hasLocalChanges);
  const viewerCount = views?.viewer_count ?? status?.viewerCount ?? 0;

  const qrSvg = useMemo(() => (qrTarget ? encodeQrSvg(qrTarget.url) : null), [qrTarget]);

  const formatExpiryLabel = (snap: MeetingWebSnapshot): string => {
    if (snap.expired) return t('meeting.share.snapshotExpired');
    if (!snap.expires_at) return t('meeting.share.snapshotNeverExpires');
    return t('meeting.share.snapshotExpiresAt', { time: formatShortTime(snap.expires_at) });
  };

  return (
    <>
      <LiquidGlassPopover
        open={open}
        anchor={anchor}
        width={activeWidth}
        closeOnEscape={!unpublishConfirmOpen}
        onClose={onClose}
        ariaLabel={
          pickerOpen
            ? t('meeting.share.selectScopeTitle')
            : viewersSubViewOpen
              ? t('meeting.share.viewersTitle')
              : qrTarget
                ? t('meeting.share.qrTitle')
                : isSharedView
                  ? t('meeting.share.sharedBadge')
                  : t('meeting.share.popoverTitle')
        }
        headerLeft={
          pickerOpen ? (
            <button
              type="button"
              onClick={() => setPickerOpen(false)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <ChevronLeft size={15} />
              <span>{t('meeting.share.selectScopeTitle')}</span>
            </button>
          ) : viewersSubViewOpen ? (
            <button
              type="button"
              onClick={() => setViewersSubViewOpen(false)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <ChevronLeft size={15} />
              <span>{t('meeting.share.viewersTitle')}</span>
            </button>
          ) : qrTarget ? (
            <button
              type="button"
              onClick={() => setQrTarget(null)}
              className="inline-flex cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-[13px] font-semibold text-foreground transition-colors hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
            >
              <ChevronLeft size={15} />
              <span>{qrTarget.title}</span>
            </button>
          ) : (
            <span className="text-[13px] font-semibold text-foreground">
              {isSharedView ? t('meeting.share.sharedBadge') : t('meeting.share.popoverTitle')}
            </span>
          )
        }
        headerRight={
          subViewOpen || isSharedView ? undefined : (
            <button
              type="button"
              disabled={loading}
              onClick={() => void loadCloudState()}
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-50 dark:hover:bg-white/[0.08]"
              aria-label={t('meeting.share.refresh')}
            >
              <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            </button>
          )
        }
        bodyClassName="p-0"
      >
        {pickerOpen ? (
          <WorkbenchScopePicker
            directory={directory}
            organizationName={status?.organizationName}
            loading={loadingDirectory}
            initialDepartments={customDepartments}
            initialUserIds={customUserIds}
            saving={savingShare}
            onCancel={() => {
              if (customDepartments.length === 0 && customUserIds.length === 0) {
                setScopeMode(shares.some((s) => s.target_type === 'org') ? 'org' : 'private');
              }
              setPickerOpen(false);
            }}
            onConfirm={(sel) => {
              const targets: Array<{ target_type: 'user' | 'department' | 'org'; target_value: string }> = [
                ...sel.departments.map((d) => ({ target_type: 'department' as const, target_value: d })),
                ...sel.userIds.map((u) => ({ target_type: 'user' as const, target_value: u })),
              ];
              const total = targets.length;
              void applyScopeTargets(
                targets,
                total === 0
                  ? t('meeting.share.toastScopePrivate')
                  : t('meeting.share.toastScopeCustomUpdated', { count: total }),
              );
            }}
          />
        ) : viewersSubViewOpen ? (
          <div className="max-h-[68vh] space-y-2.5 overflow-y-auto p-3.5 text-xs">
            <div className="flex items-center justify-between px-1 text-[11px] text-muted-foreground">
              <span>
                {t('meeting.share.viewersSummary', {
                  people: views?.viewer_count ?? 0,
                  views: views?.view_count ?? 0,
                })}
              </span>
              {loadingViews && <Loader2 size={12} className="animate-spin" />}
            </div>
            {!views || views.viewers.length === 0 ? (
              <div className="rounded-xl bg-black/[0.03] px-3 py-8 text-center text-[12px] text-muted-foreground dark:bg-white/[0.05]">
                {t('meeting.share.viewersEmpty')}
              </div>
            ) : (
              <LiquidGlassSection divided padded={false}>
                {views.viewers.map((viewer) => (
                  <div key={viewer.user_id} className="flex items-center justify-between gap-2.5 px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-black/[0.07] text-[11.5px] font-semibold text-foreground dark:bg-white/[0.12]">
                        {(viewer.display_name || viewer.username || '?').slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0">
                        <div className="truncate text-[12px] font-medium text-foreground">
                          {viewer.display_name || viewer.username}
                        </div>
                        {viewer.department && (
                          <div className="truncate text-[10.5px] text-muted-foreground">{viewer.department}</div>
                        )}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-mono text-[10.5px] text-muted-foreground">
                        {formatShortTime(viewer.last_viewed_at)}
                      </div>
                      {viewer.view_count > 1 && (
                        <div className="text-[10px] text-muted-foreground/80">
                          {t('meeting.share.viewerTimes', { count: viewer.view_count })}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </LiquidGlassSection>
            )}
          </div>
        ) : qrTarget ? (
          <div className="space-y-3 p-4 text-center text-xs">
            <div className="mx-auto inline-flex rounded-2xl bg-white p-3 shadow-sm ring-1 ring-black/[0.08]">
              {qrSvg ? (
                <svg
                  width={184}
                  height={184}
                  viewBox={`0 0 ${qrSvg.viewBoxSize} ${qrSvg.viewBoxSize}`}
                  shapeRendering="crispEdges"
                  aria-label={qrTarget.title}
                >
                  <rect width={qrSvg.viewBoxSize} height={qrSvg.viewBoxSize} fill="#ffffff" />
                  <path d={qrSvg.pathData} fill="#111827" />
                </svg>
              ) : (
                <div className="grid h-[184px] w-[184px] place-items-center text-[11px] text-muted-foreground">
                  {t('meeting.share.qrTooLong')}
                </div>
              )}
            </div>
            <p className="break-all px-2 font-mono text-[10.5px] text-muted-foreground">
              {qrTarget.url}
            </p>
            {qrTarget.passcode && (
              <div className="inline-flex items-center gap-1.5 rounded-full bg-blue-500/12 px-2.5 py-1 font-mono text-[11px] font-medium text-blue-600 dark:text-blue-400">
                <KeyRound size={11} />
                <span>{t('meeting.share.passcodeBadge', { code: qrTarget.passcode })}</span>
              </div>
            )}
            <Button
              type="button"
              size="sm"
              className="w-full"
              onClick={() => {
                const payload = qrTarget.passcode
                  ? `${qrTarget.url}\n${t('meeting.share.passcodeCopyPrefix')}${qrTarget.passcode}`
                  : qrTarget.url;
                void handleCopyText('qr', payload, t('meeting.share.toastLinkCopied'));
              }}
            >
              {copiedKey === 'qr' ? <Check size={13} /> : <Copy size={13} />}
              <span>{t('meeting.share.copyLink')}</span>
            </Button>
          </div>
        ) : isSharedView && sharedDetail ? (
          <div className="space-y-3 p-3.5 text-xs">
            <div className="flex items-start gap-2.5 px-0.5">
              <Users size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="text-[13px] font-semibold text-foreground">
                  {t('meeting.share.sharedByTitle', {
                    owner: sharedDetail.owner_display_name || sharedDetail.owner_username || t('meeting.share.colleague'),
                  })}
                </div>
                <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                  {sharedDetail.content_scope === 'summary_and_transcript'
                    ? t('meeting.share.sharedScopeFullDesc')
                    : t('meeting.share.sharedScopeSummaryDesc')}
                </p>
              </div>
            </div>
            {sharedDetail.web_url && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="w-full"
                onClick={() => openExternal(sharedDetail.web_url!)}
              >
                <ArrowUpRight size={13} />
                <span>{t('meeting.share.openInBrowser')}</span>
              </Button>
            )}
            {onSaveSharedToLocal && (
              <Button
                type="button"
                size="default"
                disabled={savingSharedToLocal}
                className="w-full"
                onClick={() => void onSaveSharedToLocal()}
              >
                {savingSharedToLocal ? <Loader2 size={14} className="animate-spin" /> : <BookmarkPlus size={14} />}
                <span>{t('meeting.share.saveToLocal')}</span>
              </Button>
            )}
          </div>
        ) : (
          <div className="max-h-[74vh] space-y-2.5 overflow-y-auto p-3.5 text-xs">
            {loading && !status ? (
              <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
                <Loader2 size={14} className="animate-spin" />
                <span>{t('meeting.share.loading')}</span>
              </div>
            ) : !status?.available ? (
              <div className="px-2 py-4 text-center">
                <Cloud size={20} className="mx-auto text-muted-foreground" />
                <div className="mt-1.5 text-[13px] font-semibold text-foreground">
                  {t('meeting.share.unavailableTitle')}
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                  {t('meeting.share.unavailableDesc')}
                </p>
              </div>
            ) : !status.connected ? (
              <div className="px-2 py-4 text-center">
                <Cloud size={20} className="mx-auto text-muted-foreground" />
                <div className="mt-1.5 text-[13px] font-semibold text-foreground">
                  {t('meeting.share.notConnectedTitle', {
                    name: status.providerName || 'MotusAI Seed',
                  })}
                </div>
                <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                  {t('meeting.share.notConnectedDesc', {
                    name: status.providerName || 'MotusAI Seed',
                  })}
                </p>
              </div>
            ) : status.edgeUnsupported ? (
              <div className="space-y-3 px-2 py-4 text-center">
                <CloudOff size={20} className="mx-auto text-amber-500" />
                <div>
                  <div className="text-[13px] font-semibold text-foreground">
                    {t('meeting.share.edgeUnsupportedTitle')}
                  </div>
                  <p className="mt-1 text-[12px] leading-relaxed text-muted-foreground">
                    {t('meeting.share.edgeUnsupportedDesc', {
                      name: status.providerName || 'MotusAI Seed Edge',
                    })}
                  </p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => void loadCloudState()}>
                  <RefreshCw size={12.5} />
                  <span>{t('meeting.share.refresh')}</span>
                </Button>
              </div>
            ) : status.probeError ? (
              <div className="space-y-3 px-2 py-4 text-center">
                <CloudOff size={20} className="mx-auto text-muted-foreground" />
                <div>
                  <div className="text-[13px] font-semibold text-foreground">
                    {t('meeting.share.probeErrorTitle')}
                  </div>
                  <p className="mt-1 break-words text-[12px] leading-relaxed text-muted-foreground">
                    {userFacingErrorMessage(status.probeError)}
                  </p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => void loadCloudState()}>
                  <RefreshCw size={12.5} />
                  <span>{t('meeting.share.refresh')}</span>
                </Button>
              </div>
            ) : !binding ? (
              /* Unpublished State */
              <div className="space-y-3 px-0.5 py-0.5">
                <div className="flex items-start gap-2.5">
                  <Globe size={16} className="mt-0.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-semibold text-foreground">
                      {localMeeting?.title.trim() || t('meeting.untitled')}
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                      {status.hasOrg
                        ? t('meeting.share.unpublishedOrgDesc')
                        : t('meeting.share.unpublishedPersonalDesc')}
                    </p>
                  </div>
                </div>

                <LiquidGlassSection padded={false}>
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <div className="flex items-center gap-2 text-[12px] text-foreground">
                      <FileText size={14} className="text-muted-foreground" />
                      <span>{t('meeting.share.contentScopeLabel')}</span>
                    </div>
                    <Select
                      disabled={publishing}
                      value={contentScope}
                      onValueChange={(v) => setContentScope(v as MeetingContentScope)}
                    >
                      <SelectTrigger size="sm" className={SHARE_SELECT_TRIGGER_CLASS}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                        <SelectItem value="summary_only">{t('meeting.share.scopeSummaryOnly')}</SelectItem>
                        <SelectItem value="summary_and_transcript">{t('meeting.share.scopeFull')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </LiquidGlassSection>

                <Button
                  type="button"
                  size="default"
                  disabled={publishing}
                  onClick={() => void handlePublishOrUpdate()}
                  className="w-full"
                >
                  {publishing ? <Loader2 size={14} className="animate-spin" /> : <CloudUpload size={14} />}
                  <span>
                    {status.hasOrg
                      ? t('meeting.share.publishToOrgCloud')
                      : t('meeting.share.publishToCloud')}
                  </span>
                </Button>
              </div>
            ) : status.remoteMissing ? (
              /* Stale Binding State */
              <div className="space-y-3 px-0.5 py-0.5">
                <div className="flex items-start gap-2.5">
                  <CloudOff size={16} className="mt-0.5 shrink-0 text-amber-500" />
                  <div className="min-w-0">
                    <div className="text-[13.5px] font-semibold text-foreground">
                      {t('meeting.share.missingRemoteTitle')}
                    </div>
                    <p className="mt-1 text-[11.5px] leading-relaxed text-muted-foreground">
                      {t('meeting.share.missingRemoteDesc')}
                    </p>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Button
                    type="button"
                    size="default"
                    disabled={publishing || unpublishing}
                    onClick={() => void handlePublishOrUpdate({ recreate: true })}
                    className="w-full"
                  >
                    {publishing ? <Loader2 size={14} className="animate-spin" /> : <CloudUpload size={14} />}
                    <span>{t('meeting.share.republish')}</span>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="default"
                    disabled={publishing || unpublishing}
                    onClick={() => void handleUnbind()}
                    className="w-full"
                  >
                    {unpublishing ? <Loader2 size={14} className="animate-spin" /> : null}
                    <span>{t('meeting.share.unbind')}</span>
                  </Button>
                </div>
              </div>
            ) : (
              /* Published State — Unified with Workbench Cloud Modal */
              <>
                {/* Card 1: Publish Status + Conditional Update Strip + Content Scope */}
                <LiquidGlassSection divided padded={false}>
                  <div className="p-2.5">
                    {showUpdateStrip && (
                      <div className="mb-2 flex items-center justify-between gap-2 rounded-[9px] bg-black/[0.04] px-2.5 py-1.5 text-[12px] dark:bg-white/[0.06]">
                        <span className="truncate text-foreground/85">
                          {t('meeting.share.localChangesReady')}
                        </span>
                        <button
                          type="button"
                          disabled={publishing}
                          onClick={() => void handlePublishOrUpdate()}
                          className="inline-flex h-[22px] shrink-0 cursor-pointer items-center rounded-[6px] bg-white/90 px-2 text-[11.5px] font-medium leading-none text-[#007aff] shadow-[0_1px_1.5px_rgba(10,10,12,0.06)] transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#007aff]/30 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-white/[0.12] dark:text-[#0a84ff] dark:hover:bg-white/[0.18]"
                        >
                          {publishing ? t('meeting.share.publishing') : t('meeting.share.publishUpdate')}
                        </button>
                      </div>
                    )}

                    <div className="flex items-center justify-between gap-2 px-1 py-0.5 text-[12px]">
                      <div className="flex min-w-0 items-center gap-2 font-medium text-foreground">
                        <Cloud size={14} className="shrink-0 text-muted-foreground" />
                        <span className="truncate">
                          {status.hasOrg
                            ? t('meeting.share.publishedOrgBadge')
                            : t('meeting.share.publishedCloudBadge')}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-mono text-[11px] text-muted-foreground">
                          v{status.remoteVersion ?? binding.content_version}
                        </span>
                        {(status.webUrl || binding.web_url) && (
                          <button
                            type="button"
                            onClick={() => openExternal((status.webUrl || binding.web_url)!)}
                            className="inline-flex cursor-pointer items-center gap-0.5 text-[11.5px] font-medium text-[#007aff] hover:underline dark:text-[#0a84ff]"
                          >
                            <span>{t('meeting.share.viewWeb')}</span>
                            <ChevronRight size={12} />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 px-3 py-2">
                    <div className="flex items-center gap-2 text-[12px] text-foreground">
                      <FileText size={14} className="text-muted-foreground" />
                      <span>{t('meeting.share.contentScopeLabel')}</span>
                    </div>
                    <Select
                      disabled={publishing}
                      value={contentScope}
                      onValueChange={(v) => {
                        const nextScope = v as MeetingContentScope;
                        setContentScope(nextScope);
                        void handlePublishOrUpdate({ scope: nextScope });
                      }}
                    >
                      <SelectTrigger size="sm" className={SHARE_SELECT_TRIGGER_CLASS}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                        <SelectItem value="summary_only">{t('meeting.share.scopeSummaryOnly')}</SelectItem>
                        <SelectItem value="summary_and_transcript">{t('meeting.share.scopeFull')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                </LiquidGlassSection>

                {/* Card 2: Team Sharing (Organizations only; hidden cleanly for personal users) */}
                {status.hasOrg && (
                  <>
                    <div className="px-1 pt-0.5 text-[11px] text-muted-foreground">
                      {t('meeting.share.teamSection')}
                    </div>

                    <LiquidGlassSection divided padded={false}>
                      {/* Row 1: Who can view */}
                      <div className="px-3 py-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 text-[12px] text-foreground">
                            <Lock size={14} className="text-muted-foreground" />
                            <span>{t('meeting.share.whoCanView')}</span>
                          </div>
                          <Select
                            disabled={savingShare}
                            value={scopeMode}
                            onValueChange={(val) => {
                              const next = val as ScopeMode;
                              if (next === 'custom') {
                                setScopeMode('custom');
                                void handleOpenScopePicker();
                                return;
                              }
                              setScopeMode(next);
                              if (next === 'private') {
                                void applyScopeTargets([], t('meeting.share.toastScopePrivate'));
                              } else {
                                void applyScopeTargets(
                                  [{ target_type: 'org', target_value: '*' }],
                                  t('meeting.share.toastScopeOrg'),
                                );
                              }
                            }}
                          >
                            <SelectTrigger size="sm" className={SHARE_SELECT_TRIGGER_CLASS}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                              <SelectItem value="private">{t('meeting.share.scopePrivate')}</SelectItem>
                              <SelectItem value="org">{t('meeting.share.scopeOrg')}</SelectItem>
                              <SelectItem value="custom">{t('meeting.share.scopeCustom')}</SelectItem>
                            </SelectContent>
                          </Select>
                        </div>

                        {scopeMode === 'custom' && (
                          <button
                            type="button"
                            onClick={() => void handleOpenScopePicker()}
                            className="mt-2 flex w-full cursor-pointer items-center justify-between rounded-[10px] bg-black/[0.04] px-2.5 py-1.5 text-[11px] text-foreground transition-colors hover:bg-black/[0.07] dark:bg-white/[0.07] dark:hover:bg-white/[0.11]"
                          >
                            <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                              <Users size={12} className="shrink-0 text-muted-foreground" />
                              <span className="truncate">
                                {customDepartments.length === 0 && customUserIds.length === 0
                                  ? t('meeting.share.pickMembersOrDepts')
                                  : [
                                      customDepartments.length > 0
                                        ? t('meeting.share.deptCount', { count: customDepartments.length })
                                        : '',
                                      customUserIds.length > 0
                                        ? t('meeting.share.memberCount', { count: customUserIds.length })
                                        : '',
                                    ]
                                      .filter(Boolean)
                                      .join('、')}
                              </span>
                            </span>
                            <span className="inline-flex shrink-0 items-center gap-0.5 font-medium text-primary">
                              <span>{t('meeting.share.adjust')}</span>
                              <ChevronRight size={12} />
                            </span>
                          </button>
                        )}
                      </div>

                      {/* Row 2: Real-name Viewers count */}
                      <button
                        type="button"
                        onClick={() => void handleOpenViewers()}
                        className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-black/[0.03] dark:hover:bg-white/[0.05]"
                      >
                        <div className="flex items-center gap-2 text-[12px] text-foreground">
                          <Eye size={14} className="text-muted-foreground" />
                          <span>{t('meeting.share.viewerCountLabel')}</span>
                        </div>
                        <span className="inline-flex items-center gap-0.5 text-[12px] text-muted-foreground">
                          <span>{t('meeting.share.viewerCountValue', { count: viewerCount })}</span>
                          <ChevronRight size={13} />
                        </span>
                      </button>
                    </LiquidGlassSection>

                    {/* Removable chips for fine-grained targets */}
                    {shares.some((s) => s.target_type !== 'org') && (
                      <div className="flex flex-wrap gap-1.5 px-0.5">
                        {shares
                          .filter((s) => s.target_type !== 'org')
                          .map((s) => (
                            <span
                              key={s.id}
                              className="inline-flex items-center gap-1 rounded-full bg-black/[0.05] px-2 py-0.5 text-[11px] text-muted-foreground dark:bg-white/[0.1]"
                            >
                              <span>
                                {s.target_type === 'department'
                                  ? t('meeting.share.departmentChip', {
                                      name:
                                        s.target_display_name ||
                                        departmentLabelMap.get(s.target_value) ||
                                        s.target_value,
                                    })
                                  : s.target_display_name || s.target_username || s.target_value}
                              </span>
                              <button
                                type="button"
                                disabled={savingShare}
                                onClick={() => void handleRevokeShare(s.id)}
                                className="cursor-pointer hover:text-destructive disabled:opacity-40"
                                aria-label={t('meeting.share.revokeShare')}
                              >
                                <Trash2 size={10} />
                              </button>
                            </span>
                          ))}
                      </div>
                    )}
                  </>
                )}

                {/* Card 3: External Web Snapshots (Available for both Org and Personal) */}
                <div className="flex items-center justify-between gap-1.5 px-1 pt-0.5 text-[11px] text-muted-foreground">
                  <span>{t('meeting.share.webSnapshotSection')}</span>
                  {snapshots.length > 0 && (
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {snapshotsEnabled
                        ? t('meeting.share.snapshotCount', { count: snapshots.length })
                        : t('meeting.share.snapshotCountPaused', { count: snapshots.length })}
                    </span>
                  )}
                </div>

                <LiquidGlassSection divided padded={false}>
                  <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                    <div className="flex items-center gap-2 text-[12px] text-foreground">
                      {snapshotAccessMode === 'passcode' ? (
                        <KeyRound size={14} className="text-muted-foreground" />
                      ) : (
                        <Globe size={14} className="text-muted-foreground" />
                      )}
                      <span>{t('meeting.share.webAccess')}</span>
                    </div>
                    <Select
                      disabled={creatingSnapshot || togglingSnapshots}
                      value={snapshotAccessMode}
                      onValueChange={(val) =>
                        void handleToggleSnapshots(val as 'off' | MeetingSnapshotAccessMode)
                      }
                    >
                      <SelectTrigger size="sm" className={SHARE_SELECT_TRIGGER_CLASS}>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                        <SelectItem value="off">{t('meeting.share.webOff')}</SelectItem>
                        <SelectItem value="public">{t('meeting.share.webPublic')}</SelectItem>
                        <SelectItem value="passcode">{t('meeting.share.webPasscode')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {snapshotAccessMode !== 'off' && (
                    <>
                      {snapshotAccessMode === 'passcode' && (
                        <div className="flex items-center justify-between gap-2 px-3 py-2">
                          <span className="text-[12px] text-muted-foreground">
                            {t('meeting.share.passcodeLabel')}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <Input
                              type="text"
                              size="xs"
                              disabled={creatingSnapshot || togglingSnapshots}
                              value={snapshotPasscode}
                              maxLength={16}
                              onChange={(e) =>
                                setSnapshotPasscode(
                                  e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase(),
                                )
                              }
                              placeholder={t('meeting.share.passcodePlaceholder')}
                              aria-label={t('meeting.share.passcodeLabel')}
                              className="h-7 w-24 text-center font-mono text-[12px] tracking-[0.18em] uppercase"
                            />
                            <Tooltip content={t('meeting.share.refreshPasscode')}>
                              <button
                                type="button"
                                disabled={creatingSnapshot || togglingSnapshots}
                                onClick={() => setSnapshotPasscode(generateLocalPasscode(4))}
                                className="grid h-7 w-7 shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-50 dark:hover:bg-white/[0.08]"
                                aria-label={t('meeting.share.refreshPasscode')}
                              >
                                <RotateCw size={12.5} />
                              </button>
                            </Tooltip>
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                        <span className="text-[12px] text-foreground">
                          {t('meeting.share.expiryLabel')}
                        </span>
                        <Select
                          disabled={creatingSnapshot || togglingSnapshots}
                          value={snapshotExpiry}
                          onValueChange={(val) => setSnapshotExpiry(val as SnapshotExpiryPreset)}
                        >
                          <SelectTrigger size="sm" className={SHARE_SELECT_TRIGGER_CLASS}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent align="end" className={SHARE_SELECT_CONTENT_CLASS}>
                            <SelectItem value="7">{t('meeting.share.expiry7d')}</SelectItem>
                            <SelectItem value="30">{t('meeting.share.expiry30d')}</SelectItem>
                            <SelectItem value="never">{t('meeting.share.expiryNever')}</SelectItem>
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="px-3 py-2.5">
                        <Button
                          type="button"
                          size="sm"
                          disabled={creatingSnapshot || togglingSnapshots}
                          onClick={() => void handleCreateSnapshot()}
                          className="w-full"
                        >
                          {creatingSnapshot ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Globe size={13} />
                          )}
                          <span>
                            {creatingSnapshot
                              ? t('meeting.share.snapshotCreating')
                              : t('meeting.share.snapshotCreateAction')}
                          </span>
                        </Button>
                      </div>
                    </>
                  )}
                </LiquidGlassSection>

                {snapshots.length > 0 && (
                  <LiquidGlassSection divided padded={false}>
                    {snapshots.map((snap) => {
                      const snapUrl = resolveSnapshotUrl(snap);
                      const revoking = revokingSnapshotId === snap.id;
                      const copyPayload =
                        snap.access_mode === 'passcode' && snap.passcode
                          ? `${snapUrl}\n${t('meeting.share.passcodeCopyPrefix')}${snap.passcode}`
                          : snapUrl;
                      return (
                        <div key={snap.id} className="flex items-center justify-between gap-2 px-3 py-2">
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[11px] font-medium text-foreground">
                                {formatShortTime(snap.created_at)}
                              </span>
                              <span
                                className={
                                  !snapshotsEnabled
                                    ? 'rounded-full bg-black/[0.06] px-1.5 py-0.2 text-[10px] font-medium text-muted-foreground dark:bg-white/[0.10]'
                                    : snap.access_mode === 'passcode'
                                      ? 'rounded-full bg-blue-500/15 px-1.5 py-0.2 font-mono text-[10px] font-medium text-blue-600 dark:text-blue-400'
                                      : 'rounded-full bg-emerald-500/15 px-1.5 py-0.2 text-[10px] font-medium text-emerald-700 dark:text-emerald-400'
                                }
                              >
                                {!snapshotsEnabled
                                  ? t('meeting.share.snapshotPausedBadge')
                                  : snap.access_mode === 'passcode'
                                    ? t('meeting.share.passcodeBadge', { code: snap.passcode || '****' })
                                    : t('meeting.share.snapshotPublicBadge')}
                              </span>
                            </div>
                            <div
                              className={`text-[10.5px] ${
                                snap.expired ? 'text-destructive' : 'text-muted-foreground'
                              }`}
                            >
                              {formatExpiryLabel(snap)}
                              {snap.view_count > 0
                                ? ` · ${t('meeting.share.snapshotViews', { count: snap.view_count })}`
                                : ''}
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            {snapUrl && !snap.expired && snapshotsEnabled && (
                              <Tooltip content={t('meeting.share.openInBrowser')}>
                                <button
                                  type="button"
                                  onClick={() => openExternal(snapUrl)}
                                  className="grid h-6 w-6 cursor-pointer place-items-center rounded text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                                  aria-label={t('meeting.share.openInBrowser')}
                                >
                                  <ArrowUpRight size={13} />
                                </button>
                              </Tooltip>
                            )}
                            {snapUrl && !snap.expired && snapshotsEnabled && (
                              <Tooltip content={t('meeting.share.showQr')}>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setQrTarget({
                                      title: t('meeting.share.qrSnapshotTitle'),
                                      url: snapUrl,
                                      passcode: snap.access_mode === 'passcode' ? snap.passcode : null,
                                    })
                                  }
                                  className="grid h-6 w-6 cursor-pointer place-items-center rounded text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground dark:hover:bg-white/[0.08]"
                                  aria-label={t('meeting.share.showQr')}
                                >
                                  <QrCode size={12} />
                                </button>
                              </Tooltip>
                            )}
                            <Tooltip
                              content={
                                snap.access_mode === 'passcode'
                                  ? t('meeting.share.copyLinkWithCode')
                                  : t('meeting.share.copyLink')
                              }
                            >
                              <button
                                type="button"
                                disabled={!snapUrl}
                                onClick={() =>
                                  void handleCopyText(
                                    `snap-${snap.id}`,
                                    copyPayload,
                                    t('meeting.share.toastLinkCopied'),
                                  )
                                }
                                className="grid h-6 w-6 cursor-pointer place-items-center rounded text-muted-foreground transition-colors hover:bg-black/[0.05] hover:text-foreground disabled:opacity-40 dark:hover:bg-white/[0.08]"
                                aria-label={t('meeting.share.copyLink')}
                              >
                                {copiedKey === `snap-${snap.id}` ? (
                                  <Check size={12} className="text-emerald-600" />
                                ) : (
                                  <Copy size={12} />
                                )}
                              </button>
                            </Tooltip>
                            <Tooltip content={t('meeting.share.revokeSnapshot')}>
                              <button
                                type="button"
                                disabled={revoking}
                                onClick={() => void handleRevokeSnapshot(snap.id)}
                                className="grid h-6 w-6 cursor-pointer place-items-center rounded text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:opacity-40"
                                aria-label={t('meeting.share.revokeSnapshot')}
                              >
                                {revoking ? (
                                  <Loader2 size={11} className="animate-spin" />
                                ) : (
                                  <Trash2 size={12} />
                                )}
                              </button>
                            </Tooltip>
                          </div>
                        </div>
                      );
                    })}
                  </LiquidGlassSection>
                )}

                {/* Bottom Unpublish Button (matching user's confirmed layout) */}
                <div className="pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={unpublishing}
                    onClick={() => setUnpublishConfirmOpen(true)}
                    className="w-full text-muted-foreground hover:border-destructive/30 hover:bg-destructive/5 hover:text-destructive"
                  >
                    {unpublishing ? <Loader2 size={13} className="animate-spin" /> : null}
                    <span>{t('meeting.share.unpublish')}</span>
                  </Button>
                </div>
              </>
            )}
          </div>
        )}
      </LiquidGlassPopover>

      <ConfirmDialog
        open={unpublishConfirmOpen}
        title={t('meeting.share.unpublishConfirmTitle')}
        description={t('meeting.share.unpublishConfirmDesc')}
        tone="danger"
        confirmLabel={t('meeting.share.unpublish')}
        cancelLabel={t('meeting.cancel')}
        busy={unpublishing}
        onConfirm={() => void handleUnpublish()}
        onCancel={() => {
          if (!unpublishing) setUnpublishConfirmOpen(false);
        }}
      />
    </>
  );
}
