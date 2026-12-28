import { toast } from '@motus-ai/seed-sdk';
import { Button, Tooltip, useReducedMotion } from '@motus-ai/seed-sdk/react';
import { CloudUpload, FileAudio, Loader2, Mic, Users } from 'lucide-react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import type { SeedEvent } from '../../shared/contracts';
import type {
  MeetingCloudProvider,
  MeetingCloudStatus,
  MeetingDetail,
  MeetingLanguage,
  MeetingLiveSnapshot,
  MeetingRecord,
  SharedMeetingDetail,
  SharedMeetingSummary,
} from '../../shared/meeting';
import type { LiquidGlassAnchor } from '../components/LiquidGlass';
import { MeetingCloudModal } from '../features/meeting/MeetingCloudModal';
import { formatMeetingDisplayTitle } from '../features/meeting/meeting-format';
import { MeetingHistoryList } from '../features/meeting/MeetingHistoryList';
import { MeetingHomeBar, type MeetingListTab } from '../features/meeting/MeetingHomeBar';
import { MeetingRecorderPane } from '../features/meeting/MeetingRecorderPane';
import { MeetingSummaryPane } from '../features/meeting/MeetingSummaryPane';
import { SharedMeetingList } from '../features/meeting/SharedMeetingList';
import { SharedMeetingViewer } from '../features/meeting/SharedMeetingViewer';
import { userFacingErrorMessage } from '../lib/errors';

export type InitialSharedMeetingTarget = {
  provider: MeetingCloudProvider;
  remoteId: string;
  providerPluginId?: string | null;
};

type MeetingPageProps = {
  actionsContainer?: HTMLDivElement | null;
  onHeaderChange?: (header: { title: string; onBack: () => void } | undefined) => void;
  onOpenPlugin?: (pluginId?: string) => void;
  initialMeetingId?: string;
  onClearInitialMeetingId?: () => void;
  initialSharedMeeting?: InitialSharedMeetingTarget;
  onClearInitialSharedMeeting?: () => void;
  initialTab?: MeetingListTab;
  onClearInitialTab?: () => void;
};

function computeSummaryWidth(containerWidth: number): number {
  return Math.round(Math.min(560, Math.max(320, containerWidth * 0.46)));
}

function snapshotAnchor(el: HTMLElement | null | undefined): LiquidGlassAnchor | null {
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return {
    top: rect.top,
    left: rect.left,
    right: rect.right,
    bottom: rect.bottom,
    width: rect.width,
    height: rect.height,
    element: el,
  };
}

export function MeetingPage({
  actionsContainer = null,
  onHeaderChange,
  onOpenPlugin,
  initialMeetingId,
  onClearInitialMeetingId,
  initialSharedMeeting,
  onClearInitialSharedMeeting,
  initialTab,
  onClearInitialTab,
}: MeetingPageProps = {}) {
  const { t, i18n } = useTranslation();
  const reducedMotion = useReducedMotion();
  const [liveSnapshot, setLiveSnapshot] = useState<MeetingLiveSnapshot | null>(null);
  const [history, setHistory] = useState<MeetingRecord[]>([]);
  const [sharedMeetings, setSharedMeetings] = useState<SharedMeetingSummary[]>([]);
  const [loadingSharedList, setLoadingSharedList] = useState(false);
  const [listTab, setListTab] = useState<MeetingListTab>('mine');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDetail, setSelectedDetail] = useState<MeetingDetail | null>(null);
  const [selectedShared, setSelectedShared] = useState<SharedMeetingDetail | null>(null);
  const [loadingSharedDetail, setLoadingSharedDetail] = useState(false);
  const [savingSharedToLocal, setSavingSharedToLocal] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportingTargetKey, setExportingTargetKey] = useState<string | null>(null);
  const [summaryWidth, setSummaryWidth] = useState(440);
  const [drawerEntered, setDrawerEntered] = useState(false);
  const [drawerAnimating, setDrawerAnimating] = useState(false);
  const [cloudModalOpen, setCloudModalOpen] = useState(false);
  const [cloudModalAnchor, setCloudModalAnchor] = useState<LiquidGlassAnchor | null>(null);
  const [cloudStatus, setCloudStatus] = useState<MeetingCloudStatus | null>(null);

  const splitContainerRef = useRef<HTMLDivElement>(null);
  const prevDrawerVisibleRef = useRef(false);
  const audioLevelRef = useRef(0);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedDetail?.meeting.id ?? null;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadSnapshotAndList = useCallback(async (query?: string) => {
    const api = window.motusSeed;
    if (!api) return;
    const [snap, list] = await Promise.all([api.meetingSnapshot(), api.meetingList(query)]);
    if (!mountedRef.current) return;
    setLiveSnapshot(snap);
    setHistory(list);
  }, []);

  const loadSharedList = useCallback(async () => {
    const api = window.motusSeed;
    if (!api?.meetingCloud) return;
    setLoadingSharedList(true);
    try {
      const res = await api.meetingCloud<{ items?: SharedMeetingSummary[] }>({
        type: 'shared.list',
      });
      if (mountedRef.current) {
        setSharedMeetings(Array.isArray(res?.items) ? res.items : []);
      }
    } catch {
      // Ignore offline/disconnected errors when loading shared list
    } finally {
      if (mountedRef.current) setLoadingSharedList(false);
    }
  }, []);

  const openSharedMeeting = useCallback(async (target: InitialSharedMeetingTarget) => {
    const api = window.motusSeed;
    if (!api?.meetingCloud) return;
    setLoadingSharedDetail(true);
    setSelectedDetail(null);
    setCloudModalOpen(false);
    try {
      const res = await api.meetingCloud<{ meeting: SharedMeetingDetail }>({
        type: 'shared.get',
        provider: target.provider,
        remoteId: target.remoteId,
        providerPluginId: target.providerPluginId ?? null,
      });
      if (mountedRef.current && res?.meeting) {
        setSelectedShared(res.meeting);
        setListTab('shared');
      }
    } catch (error) {
      if (mountedRef.current) {
        toast.error(userFacingErrorMessage(error));
      }
    } finally {
      if (mountedRef.current) setLoadingSharedDetail(false);
    }
  }, []);

  useEffect(() => {
    void loadSnapshotAndList(searchQuery);
  }, [loadSnapshotAndList, searchQuery]);

  useEffect(() => {
    void loadSharedList();
  }, [loadSharedList]);

  useEffect(() => {
    if (!initialTab) return;
    setListTab(initialTab);
    onClearInitialTab?.();
  }, [initialTab, onClearInitialTab]);

  useEffect(() => {
    if (!initialMeetingId || !window.motusSeed) return;
    const targetId = initialMeetingId;
    onClearInitialMeetingId?.();
    setSelectedShared(null);
    void window.motusSeed
      .meetingGet(targetId)
      .then((detail) => {
        if (mountedRef.current && detail) {
          setSelectedDetail(detail);
        }
      })
      .catch((error) => {
        if (mountedRef.current) toast.error(userFacingErrorMessage(error));
      });
  }, [initialMeetingId, onClearInitialMeetingId]);

  useEffect(() => {
    if (!initialSharedMeeting) return;
    const target = initialSharedMeeting;
    onClearInitialSharedMeeting?.();
    void openSharedMeeting(target);
  }, [initialSharedMeeting, onClearInitialSharedMeeting, openSharedMeeting]);

  useEffect(() => {
    const api = window.motusSeed;
    if (!api) return;
    const unsubscribe = api.subscribe((event: SeedEvent) => {
      if (event.type === 'meeting.live') {
        setLiveSnapshot(event.snapshot);
        if (!event.snapshot.activeMeeting || event.snapshot.activeMeeting.meeting.status !== 'recording') {
          audioLevelRef.current = 0;
        }
        if (event.snapshot.activeMeeting) {
          const activeId = event.snapshot.activeMeeting.meeting.id;
          setSelectedDetail((current) => {
            if (current && current.meeting.id === activeId) {
              return event.snapshot.activeMeeting;
            }
            return current;
          });
        }
      } else if (event.type === 'meeting.audio_level') {
        audioLevelRef.current = event.level;
      } else if (event.type === 'meeting.list.changed') {
        void api.meetingList(searchQuery).then(setHistory).catch(() => undefined);
        const targetId = selectedIdRef.current;
        if (targetId) {
          void api
            .meetingGet(targetId)
            .then((detail) => {
              if (detail) {
                setSelectedDetail((current) => (current?.meeting.id === targetId ? detail : current));
              }
            })
            .catch(() => undefined);
        }
      } else if (event.type === 'meeting.shared.changed') {
        void loadSharedList();
      }
    });
    return () => unsubscribe();
  }, [loadSharedList, searchQuery]);

  // Keep cloud dirty status synchronized when viewing a published local meeting
  useEffect(() => {
    const meeting = selectedDetail?.meeting;
    if (!meeting?.cloud || !window.motusSeed?.meetingCloud) {
      setCloudStatus(null);
      return;
    }
    let active = true;
    void window.motusSeed
      .meetingCloud<MeetingCloudStatus>({
        type: 'status',
        localMeetingId: meeting.id,
      })
      .then((res) => {
        if (active) setCloudStatus(res);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [
    selectedDetail?.meeting.id,
    selectedDetail?.meeting.updated_at,
    selectedDetail?.meeting.cloud?.remote_id,
    selectedDetail?.meeting.cloud?.content_hash,
  ]);

  // Load archived audio data URL whenever viewing a post-recording session with preserved audio
  useEffect(() => {
    const id = selectedDetail?.meeting.id;
    const hasAudio = Boolean(selectedDetail?.meeting.audio_file_path);
    const status = selectedDetail?.meeting.status;
    const isPlayable = status === 'completed' || status === 'summarizing' || status === 'failed';
    if (!id || !hasAudio || !isPlayable || !window.motusSeed) {
      setAudioUrl(null);
      return;
    }
    let active = true;
    void window.motusSeed
      .meetingReadAudio(id)
      .then((res) => {
        if (active) setAudioUrl(res?.dataUrl ?? null);
      })
      .catch(() => {
        if (active) setAudioUrl(null);
      });
    return () => {
      active = false;
    };
  }, [selectedDetail?.meeting.id, selectedDetail?.meeting.audio_file_path, selectedDetail?.meeting.status]);

  const handleSelectMeeting = async (id: string) => {
    try {
      const detail = await window.motusSeed.meetingGet(id);
      setSelectedShared(null);
      setCloudModalOpen(false);
      setSelectedDetail(detail);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    }
  };

  const handleSaveSharedToLocal = async () => {
    if (!selectedShared || savingSharedToLocal || !window.motusSeed?.meetingCloud) return;
    setSavingSharedToLocal(true);
    try {
      const saved = await window.motusSeed.meetingCloud<MeetingDetail>({
        type: 'shared.save_local',
        provider: selectedShared.provider,
        remoteId: selectedShared.id,
        providerPluginId: selectedShared.provider_plugin_id ?? null,
      });
      if (mountedRef.current && saved) {
        toast.success(t('meeting.share.toastSavedToLocal'));
        setCloudModalOpen(false);
        setSelectedShared(null);
        setSelectedDetail(saved);
        setListTab('mine');
        await loadSnapshotAndList(searchQuery);
      }
    } catch (error) {
      if (mountedRef.current) toast.error(userFacingErrorMessage(error));
    } finally {
      if (mountedRef.current) setSavingSharedToLocal(false);
    }
  };

  const hasActiveMeeting = Boolean(
    liveSnapshot?.activeMeeting &&
      ['recording', 'paused', 'stopping'].includes(liveSnapshot.activeMeeting.meeting.status),
  );

  const handleStart = async () => {
    if (hasActiveMeeting) return;
    setBusy(true);
    try {
      const detail = await window.motusSeed.meetingStart({ origin: 'desktop' });
      setSelectedShared(null);
      setSelectedDetail(detail);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async (filePath?: string) => {
    setBusy(true);
    try {
      const detail = await window.motusSeed.meetingImportAudio(filePath ? { filePath } : {});
      if (detail) {
        setSelectedShared(null);
        setSelectedDetail(detail);
      }
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const activeOrSelected = selectedDetail;
  const isLiveSession = Boolean(
    activeOrSelected &&
      (activeOrSelected.meeting.status === 'recording' || activeOrSelected.meeting.status === 'paused'),
  );
  const showSummaryPane = Boolean(activeOrSelected && !isLiveSession);
  const drawerVisible = showSummaryPane && (reducedMotion || drawerEntered);

  useLayoutEffect(() => {
    const el = splitContainerRef.current;
    if (!el || !activeOrSelected) return;
    const sync = () => {
      if (el.clientWidth > 0) {
        setSummaryWidth(computeSummaryWidth(el.clientWidth));
      }
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(sync);
    observer.observe(el);
    return () => observer.disconnect();
  }, [Boolean(activeOrSelected)]);

  useEffect(() => {
    if (!showSummaryPane) {
      setDrawerEntered(false);
      return;
    }
    if (reducedMotion) {
      setDrawerEntered(true);
      return;
    }
    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setDrawerEntered(true);
      });
    });
    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [showSummaryPane, reducedMotion]);

  useEffect(() => {
    if (reducedMotion) {
      prevDrawerVisibleRef.current = drawerVisible;
      setDrawerAnimating(false);
      return;
    }
    if (prevDrawerVisibleRef.current === drawerVisible) return;
    prevDrawerVisibleRef.current = drawerVisible;
    setDrawerAnimating(true);
    const timer = window.setTimeout(() => setDrawerAnimating(false), 340);
    return () => window.clearTimeout(timer);
  }, [drawerVisible, reducedMotion]);

  useEffect(() => {
    const titleLabels = {
      today: t('meeting.groups.today'),
      yesterday: t('meeting.groups.yesterday'),
      untitled: t('meeting.untitled'),
    };
    if (activeOrSelected) {
      onHeaderChange?.({
        title: formatMeetingDisplayTitle(
          activeOrSelected.meeting.title,
          activeOrSelected.meeting.created_at,
          i18n.language,
          titleLabels,
        ),
        onBack: () => {
          setCloudModalOpen(false);
          setSelectedDetail(null);
        },
      });
    } else if (selectedShared) {
      onHeaderChange?.({
        title: formatMeetingDisplayTitle(
          selectedShared.title,
          selectedShared.meeting_created_at || selectedShared.created_at,
          i18n.language,
          titleLabels,
        ),
        onBack: () => {
          setCloudModalOpen(false);
          setSelectedShared(null);
        },
      });
    } else {
      onHeaderChange?.(undefined);
    }
  }, [
    activeOrSelected?.meeting.id,
    activeOrSelected?.meeting.title,
    activeOrSelected?.meeting.created_at,
    selectedShared?.id,
    selectedShared?.title,
    selectedShared?.meeting_created_at,
    selectedShared?.created_at,
    i18n.language,
    onHeaderChange,
    t,
  ]);

  useEffect(() => () => onHeaderChange?.(undefined), [onHeaderChange]);

  const isViewingActive = Boolean(
    activeOrSelected &&
      liveSnapshot?.activeMeeting &&
      activeOrSelected.meeting.id === liveSnapshot.activeMeeting.meeting.id,
  );
  const partialText = isViewingActive ? (liveSnapshot?.partialText ?? '') : '';
  const partialSpeakerIndex = isViewingActive ? (liveSnapshot?.partialSpeakerIndex ?? 1) : 1;
  const lowDisk = isViewingActive ? Boolean(liveSnapshot?.lowDiskWarning) : false;
  const summarizing = Boolean(
    activeOrSelected &&
      ((isViewingActive && liveSnapshot?.summarizing) || activeOrSelected.meeting.status === 'summarizing'),
  );

  const settings = liveSnapshot?.settings ?? {
    preferredExportTarget: 'markdown',
    defaultSource: 'mixed' as const,
  };
  const exporters = liveSnapshot?.exporters ?? [];
  const voiceprint = liveSnapshot?.voiceprint ?? {
    ready: false,
    localCount: 0,
    members: [],
    hasOwnVoiceprint: false,
  };

  // Top-right header share pill (only shows "已分享" when actively shared to colleagues or has live web snapshots)
  const canShowLocalPublishButton = Boolean(activeOrSelected && !isLiveSession);
  const isCloudSynced = Boolean(activeOrSelected?.meeting.cloud && !cloudStatus?.remoteMissing);
  const isPublished = Boolean(
    isCloudSynced &&
      (cloudStatus
        ? (cloudStatus.shareCount ?? 0) > 0 || (cloudStatus.activeSnapshotCount ?? 0) > 0
        : activeOrSelected?.meeting.cloud?.is_actively_shared),
  );
  const hasUpdates = Boolean(isPublished && cloudStatus?.hasLocalChanges);
  const sharedOwnerName =
    selectedShared?.owner_display_name?.trim() || selectedShared?.owner_username?.trim();

  const headerPublishPortal =
    actionsContainer && (canShowLocalPublishButton || selectedShared)
      ? createPortal(
          <Tooltip
            side="bottom"
            content={
              selectedShared
                ? sharedOwnerName
                  ? t('meeting.share.headerSharedByTooltip', { owner: sharedOwnerName })
                  : t('meeting.share.headerSharedTooltip')
                : hasUpdates
                  ? t('meeting.share.headerPublishUpdateTooltip')
                  : isPublished
                    ? t('meeting.share.headerPublishedTooltip')
                    : t('meeting.share.headerPublishTooltip')
            }
          >
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label={
                selectedShared
                  ? t('meeting.share.headerShared')
                  : hasUpdates
                    ? t('meeting.share.publishUpdate')
                    : isPublished
                      ? t('meeting.share.headerPublished')
                      : t('meeting.share.headerPublish')
              }
              className={
                hasUpdates
                  ? 'h-7 gap-1.5 rounded-[8px] border border-[#007aff]/25 bg-[#007aff]/[0.08] px-2.5 text-xs font-medium text-[#007aff] shadow-[0_1px_2px_rgba(10,10,12,0.04)] hover:bg-[#007aff]/[0.13] hover:text-[#007aff] dark:border-[#0a84ff]/30 dark:bg-[#0a84ff]/[0.14] dark:text-[#0a84ff] dark:hover:bg-[#0a84ff]/[0.20] dark:hover:text-[#0a84ff]'
                  : isPublished || selectedShared
                    ? 'h-7 gap-1.5 rounded-[8px] border border-black/[0.08] bg-white px-2.5 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(10,10,12,0.04)] hover:bg-white/90 dark:border-white/[0.12] dark:bg-white/[0.08] dark:hover:bg-white/[0.14]'
                    : 'h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground'
              }
              onClick={(event) => {
                setCloudModalAnchor(snapshotAnchor(event.currentTarget));
                setCloudModalOpen((open) => !open);
              }}
            >
              {hasUpdates ? (
                <CloudUpload
                  size={15}
                  strokeWidth={1.9}
                  className="text-[#007aff] dark:text-[#0a84ff]"
                  aria-hidden="true"
                />
              ) : (
                <Users
                  size={14}
                  strokeWidth={selectedShared || isPublished ? 1.9 : 1.8}
                  className={selectedShared || isPublished ? 'text-[#007aff] dark:text-[#0a84ff]' : undefined}
                  aria-hidden="true"
                />
              )}
              <span>
                {selectedShared
                  ? t('meeting.share.headerShared')
                  : hasUpdates
                    ? t('meeting.share.publishUpdate')
                    : isPublished
                      ? t('meeting.share.headerPublished')
                      : t('meeting.share.headerPublish')}
              </span>
            </Button>
          </Tooltip>,
          actionsContainer,
        )
      : null;

  const showListHeaderActions = Boolean(
    actionsContainer && !loadingSharedDetail && !selectedShared && !activeOrSelected,
  );

  const headerListActionsPortal = showListHeaderActions && actionsContainer
    ? createPortal(
        <>
          <Tooltip content={t('meeting.importAudioDesc')} side="bottom">
            <span className="inline-flex">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={busy}
                className="h-7 gap-1.5 rounded-[8px] px-2 text-xs text-muted-foreground hover:text-foreground"
                onClick={() => void handleImport()}
              >
                <FileAudio size={14} strokeWidth={1.8} aria-hidden="true" />
                <span>{t('meeting.importAudio')}</span>
              </Button>
            </span>
          </Tooltip>
          <Tooltip
            content={
              hasActiveMeeting ? t('meeting.startMeetingDisabledActive') : t('meeting.startMeetingDesc')
            }
            side="bottom"
          >
            <span className="inline-flex">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                disabled={busy || hasActiveMeeting}
                className="h-7 gap-1.5 rounded-[8px] border border-black/[0.08] bg-white px-2.5 text-xs font-medium text-foreground shadow-[0_1px_2px_rgba(10,10,12,0.04)] hover:bg-white/90 dark:border-white/[0.12] dark:bg-white/[0.08] dark:hover:bg-white/[0.14]"
                onClick={() => void handleStart()}
              >
                <Mic size={14} strokeWidth={1.9} aria-hidden="true" />
                <span>{t('meeting.startMeeting')}</span>
              </Button>
            </span>
          </Tooltip>
        </>,
        actionsContainer,
      )
    : null;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--seed-canvas-bg)]">
      {headerListActionsPortal}
      {headerPublishPortal}

      {loadingSharedDetail ? (
        <div className="flex flex-1 items-center justify-center gap-2 text-[13px] text-muted-foreground">
          <Loader2 size={16} className="animate-spin" />
          <span>{t('meeting.share.loading')}</span>
        </div>
      ) : selectedShared ? (
        <SharedMeetingViewer
          shared={selectedShared}
          onSaveToLocal={() => void handleSaveSharedToLocal()}
          savingToLocal={savingSharedToLocal}
          onOpenExternalUrl={(url) => {
            void window.motusSeed
              .meetingOpenExternalUrl(url)
              .catch((err) => toast.error(userFacingErrorMessage(err)));
          }}
        />
      ) : !activeOrSelected ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
          <MeetingHomeBar
            tab={listTab}
            sharedCount={sharedMeetings.length}
            onTabChange={(nextTab) => {
              setListTab(nextTab);
              if (nextTab === 'shared') {
                void loadSharedList();
              }
            }}
            query={searchQuery}
            onQueryChange={setSearchQuery}
          />
          {listTab === 'shared' ? (
            <SharedMeetingList
              items={sharedMeetings}
              loading={loadingSharedList}
              query={searchQuery}
              onSelect={(item) =>
                void openSharedMeeting({
                  provider: item.provider,
                  remoteId: item.id,
                  providerPluginId: item.provider_plugin_id ?? null,
                })
              }
            />
          ) : (
            <MeetingHistoryList
              items={history}
              exporters={exporters}
              query={searchQuery}
              onSelect={(id) => void handleSelectMeeting(id)}
              onDelete={async (id) => {
                await window.motusSeed.meetingDelete(id);
                toast.success(t('meeting.deleted'));
                await loadSnapshotAndList(searchQuery);
              }}
              onBatchDelete={async (ids) => {
                const results = await Promise.allSettled(ids.map((id) => window.motusSeed.meetingDelete(id)));
                const deleted = results.filter((res) => res.status === 'fulfilled').length;
                const failed = results.length - deleted;
                await loadSnapshotAndList(searchQuery);
                if (failed === 0) {
                  toast.success(t('meeting.batch.deleted', { count: deleted }));
                } else {
                  toast.warning(t('meeting.batch.partialFailed', { deleted, failed }));
                }
              }}
              onOpenExternalUrl={(url) => {
                void window.motusSeed
                  .meetingOpenExternalUrl(url)
                  .catch((err) => toast.error(userFacingErrorMessage(err)));
              }}
              onRevealFile={(path) => {
                void window.motusSeed
                  .meetingRevealFile(path)
                  .catch((err) => toast.error(userFacingErrorMessage(err)));
              }}
              onImportAudioFile={(filePath) => void handleImport(filePath)}
            />
          )}
        </div>
      ) : (
        <div ref={splitContainerRef} className="flex min-h-0 flex-1 overflow-hidden">
          <MeetingRecorderPane
            detail={activeOrSelected}
            singlePane={!showSummaryPane}
            partialText={partialText}
            partialSpeakerIndex={partialSpeakerIndex}
            audioLevelRef={audioLevelRef}
            initialWaveformPeaks={isViewingActive ? (liveSnapshot?.waveformPeaks ?? []) : []}
            transcriptionState={isViewingActive ? (liveSnapshot?.transcriptionState ?? 'idle') : 'idle'}
            lowDiskWarning={lowDisk}
            orgMembers={voiceprint.members}
            audioUrl={audioUrl}
            onUpdateTitle={(title) => {
              void window.motusSeed
                .meetingUpdate({ id: activeOrSelected.meeting.id, title })
                .then((updated) => {
                  if (updated) setSelectedDetail(updated);
                })
                .catch((err) => toast.error(userFacingErrorMessage(err)));
            }}
            onUpdateLanguage={(language: MeetingLanguage) => {
              void window.motusSeed
                .meetingUpdate({ id: activeOrSelected.meeting.id, language })
                .then((updated) => {
                  if (updated) setSelectedDetail(updated);
                })
                .catch((err) => toast.error(userFacingErrorMessage(err)));
            }}
            onUpdateTranslation={(translation_language) => {
              void window.motusSeed
                .meetingUpdate({ id: activeOrSelected.meeting.id, translation_language })
                .then((updated) => {
                  if (updated) setSelectedDetail(updated);
                })
                .catch((err) => toast.error(userFacingErrorMessage(err)));
            }}
            onToggleKeepAudio={() => {
              void window.motusSeed
                .meetingUpdate({
                  id: activeOrSelected.meeting.id,
                  keep_audio: !activeOrSelected.meeting.keep_audio,
                })
                .then((updated) => {
                  if (updated) setSelectedDetail(updated);
                })
                .catch((err) => toast.error(userFacingErrorMessage(err)));
            }}
            onSwitchSource={(source) => {
              void window.motusSeed
                .meetingSwitchSource(source)
                .catch((err) => toast.error(userFacingErrorMessage(err)));
            }}
            onRenameSpeaker={(speakerIndex, displayName, userId) => {
              void window.motusSeed
                .meetingRenameSpeaker({
                  meetingId: activeOrSelected.meeting.id,
                  speakerIndex,
                  displayName,
                  userId,
                })
                .then((updated) => {
                  if (updated) setSelectedDetail(updated);
                })
                .catch((err) => toast.error(userFacingErrorMessage(err)));
            }}
            onRespondSuggestion={(suggestion, action) => {
              void window.motusSeed
                .meetingRespondSuggestion({
                  meetingId: suggestion.meeting_id,
                  speakerIndex: suggestion.speaker_index,
                  candidateUserId: suggestion.candidate_user_id,
                  action,
                })
                .then((updated) => {
                  if (updated) setSelectedDetail(updated);
                })
                .catch((err) => toast.error(userFacingErrorMessage(err)));
            }}
            onPause={() =>
              void window.motusSeed.meetingPause().catch((err) => toast.error(userFacingErrorMessage(err)))
            }
            onResume={() =>
              void window.motusSeed.meetingResume().catch((err) => toast.error(userFacingErrorMessage(err)))
            }
            onStop={() => {
              const stoppingId = activeOrSelected.meeting.id;
              void window.motusSeed
                .meetingStop()
                .then((updated) => {
                  if (updated && selectedIdRef.current === stoppingId) {
                    setSelectedDetail(updated);
                  }
                })
                .catch((err) => toast.error(userFacingErrorMessage(err)));
            }}
          />

          <div
            data-slot="meeting-summary-drawer"
            aria-hidden={!drawerVisible}
            inert={!drawerVisible ? true : undefined}
            className={
              drawerVisible
                ? 'flex h-full min-h-0 shrink-0 overflow-hidden'
                : 'pointer-events-none flex h-full min-h-0 shrink-0 overflow-hidden'
            }
            style={{
              width: drawerVisible ? `${summaryWidth}px` : '0px',
              transition:
                drawerAnimating && !reducedMotion
                  ? 'width 300ms cubic-bezier(0.22, 1, 0.36, 1)'
                  : 'none',
            }}
          >
            <div
              data-slot="meeting-summary-drawer-inner"
              className="flex h-full min-h-0 shrink-0"
              style={{
                width: `${summaryWidth}px`,
                opacity: drawerVisible ? 1 : 0,
                transform: drawerVisible ? 'translate3d(0, 0, 0)' : 'translate3d(20px, 0, 0)',
                transition:
                  drawerAnimating && !reducedMotion
                    ? 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease-out'
                    : 'none',
              }}
            >
              {showSummaryPane && (
                <MeetingSummaryPane
                  detail={activeOrSelected}
                  summarizing={summarizing}
                  exporters={exporters}
                  exportingTargetKey={exportingTargetKey}
                  preferredExportTarget={settings.preferredExportTarget}
                  onUpdateSummary={(summary) => {
                    void window.motusSeed
                      .meetingUpdate({ id: activeOrSelected.meeting.id, summary })
                      .then((updated) => {
                        if (updated) setSelectedDetail(updated);
                      })
                      .catch((err) => toast.error(userFacingErrorMessage(err)));
                  }}
                  onGenerateSummary={() => {
                    void window.motusSeed
                      .meetingSummarize(activeOrSelected.meeting.id)
                      .then((updated) => {
                        if (updated) setSelectedDetail(updated);
                      })
                      .catch((err) => toast.error(userFacingErrorMessage(err)));
                  }}
                  onExportToPlugin={(targetKey) => {
                    const target = exporters.find((item) => item.target_key === targetKey);
                    setExportingTargetKey(targetKey);
                    void window.motusSeed
                      .meetingExportToPlugin({ meetingId: activeOrSelected.meeting.id, targetKey })
                      .then((updated) => {
                        if (updated) setSelectedDetail(updated);
                        toast.success(t('meeting.export.exportedTo', { target: target?.label ?? targetKey }));
                      })
                      .catch((err) => toast.error(userFacingErrorMessage(err)))
                      .finally(() => setExportingTargetKey(null));
                  }}
                  onExportMarkdown={() => {
                    void window.motusSeed
                      .meetingExportMarkdownFile(activeOrSelected.meeting.id)
                      .then((result) => {
                        if (result) toast.success(t('meeting.export.exportedMarkdown'));
                      })
                      .catch((err) => toast.error(userFacingErrorMessage(err)));
                  }}
                  onSelectExportTarget={(target) => {
                    void window.motusSeed
                      .meetingUpdateSettings({ preferredExportTarget: target })
                      .catch(() => undefined);
                  }}
                  onOpenExternalUrl={(url) => {
                    void window.motusSeed
                      .meetingOpenExternalUrl(url)
                      .catch((err) => toast.error(userFacingErrorMessage(err)));
                  }}
                  onRevealFile={(path) => {
                    void window.motusSeed
                      .meetingRevealFile(path)
                      .catch((err) => toast.error(userFacingErrorMessage(err)));
                  }}
                  onOpenPlugin={(pluginId) => onOpenPlugin?.(pluginId)}
                />
              )}
            </div>
          </div>
        </div>
      )}

      <MeetingCloudModal
        open={cloudModalOpen}
        anchor={cloudModalAnchor}
        onClose={() => setCloudModalOpen(false)}
        localDetail={activeOrSelected}
        sharedDetail={selectedShared}
        onLocalDetailUpdated={(updated) => setSelectedDetail(updated)}
        onCloudStatusChange={setCloudStatus}
        onSaveSharedToLocal={selectedShared ? handleSaveSharedToLocal : undefined}
        savingSharedToLocal={savingSharedToLocal}
      />
    </div>
  );
}
