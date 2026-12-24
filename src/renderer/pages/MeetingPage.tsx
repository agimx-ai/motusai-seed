import { toast } from '@motus-ai/seed-sdk';
import { useReducedMotion } from '@motus-ai/seed-sdk/react';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SeedEvent } from '../../shared/contracts';
import type {
  MeetingDetail,
  MeetingLanguage,
  MeetingLiveSnapshot,
  MeetingRecord,
} from '../../shared/meeting';
import { MeetingHistoryList } from '../features/meeting/MeetingHistoryList';
import { MeetingHomeBar } from '../features/meeting/MeetingHomeBar';
import { MeetingSummaryPane } from '../features/meeting/MeetingSummaryPane';
import { MeetingRecorderPane } from '../features/meeting/MeetingRecorderPane';
import { userFacingErrorMessage } from '../lib/errors';

type MeetingPageProps = {
  onHeaderChange?: (header: { title: string; onBack: () => void } | undefined) => void;
  onOpenPlugin?: (pluginId?: string) => void;
  initialMeetingId?: string;
  onClearInitialMeetingId?: () => void;
};

function computeSummaryWidth(containerWidth: number): number {
  return Math.round(Math.min(560, Math.max(320, containerWidth * 0.46)));
}

export function MeetingPage({
  onHeaderChange,
  onOpenPlugin,
  initialMeetingId,
  onClearInitialMeetingId,
}: MeetingPageProps = {}) {
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const [liveSnapshot, setLiveSnapshot] = useState<MeetingLiveSnapshot | null>(null);
  const [history, setHistory] = useState<MeetingRecord[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedDetail, setSelectedDetail] = useState<MeetingDetail | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [exportingTargetKey, setExportingTargetKey] = useState<string | null>(null);
  const [summaryWidth, setSummaryWidth] = useState(440);
  const [drawerEntered, setDrawerEntered] = useState(false);
  const [drawerAnimating, setDrawerAnimating] = useState(false);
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
    setLiveSnapshot(snap);
    setHistory(list);
  }, []);

  useEffect(() => {
    void loadSnapshotAndList(searchQuery);
  }, [loadSnapshotAndList, searchQuery]);

  useEffect(() => {
    if (!initialMeetingId || !window.motusSeed) return;
    const targetId = initialMeetingId;
    onClearInitialMeetingId?.();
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
      }
    });
    return () => unsubscribe();
  }, [searchQuery]);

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
      setSelectedDetail(detail);
    } catch (error) {
      toast.error(userFacingErrorMessage(error));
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
      if (detail) setSelectedDetail(detail);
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
    if (activeOrSelected) {
      onHeaderChange?.({
        title: activeOrSelected.meeting.title.trim() || t('meeting.untitled'),
        onBack: () => setSelectedDetail(null),
      });
    } else {
      onHeaderChange?.(undefined);
    }
  }, [activeOrSelected?.meeting.id, activeOrSelected?.meeting.title, onHeaderChange, t]);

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

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-[var(--seed-canvas-bg)]">
      {!activeOrSelected ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
          <MeetingHomeBar
            busy={busy}
            hasActiveMeeting={hasActiveMeeting}
            query={searchQuery}
            onQueryChange={setSearchQuery}
            onStartRecording={() => void handleStart()}
            onImportAudio={() => void handleImport()}
          />
          <MeetingHistoryList
            items={history}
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
              void window.motusSeed.meetingOpenExternalUrl(url).catch((err) => toast.error(userFacingErrorMessage(err)));
            }}
            onRevealFile={(path) => {
              void window.motusSeed.meetingRevealFile(path).catch((err) => toast.error(userFacingErrorMessage(err)));
            }}
            onImportAudioFile={(filePath) => void handleImport(filePath)}
          />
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
              void window.motusSeed.meetingSwitchSource(source).catch((err) => toast.error(userFacingErrorMessage(err)));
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
            onPause={() => void window.motusSeed.meetingPause().catch((err) => toast.error(userFacingErrorMessage(err)))}
            onResume={() => void window.motusSeed.meetingResume().catch((err) => toast.error(userFacingErrorMessage(err)))}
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
                    void window.motusSeed.meetingOpenExternalUrl(url).catch((err) => toast.error(userFacingErrorMessage(err)));
                  }}
                  onRevealFile={(path) => {
                    void window.motusSeed.meetingRevealFile(path).catch((err) => toast.error(userFacingErrorMessage(err)));
                  }}
                  onOpenPlugin={(pluginId) => onOpenPlugin?.(pluginId)}
                />
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
