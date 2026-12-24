import {
  AlertTriangle,
  ArrowDown,
  AudioLines,
  Check,
  ChevronDown,
  Globe,
  Languages,
  LocateFixed,
  Mic,
  MonitorSpeaker,
  Pause,
  Play,
  Square,
  WifiOff,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { Popover, PopoverContent, PopoverTrigger, Tooltip } from '@motus-ai/seed-sdk/react';
import { getLiquidGlassFloatingStyle, useResolvedGlassAppearance } from '../../components/LiquidGlass';
import { userFacingErrorMessage } from '../../lib/errors';
import {
  MeetingLiveWaveformCanvas,
  MeetingWaveformPlayer,
  type MeetingTimeUpdateSource,
} from './MeetingWaveform';
import type {
  MeetingDetail,
  MeetingLanguage,
  MeetingSource,
  MeetingSpeakerSuggestion,
  MeetingTranscriptionState,
  MeetingTranslationLanguage,
  OrgVoiceprintMember,
} from '../../../shared/meeting';

function formatClock(ms: number): string {
  const sec = Math.max(0, Math.floor(ms / 1000));
  const min = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${String(min).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

const SPEAKER_COLORS = [
  'bg-blue-500/15 text-blue-600 dark:bg-blue-400/20 dark:text-blue-300',
  'bg-teal-500/15 text-teal-600 dark:bg-teal-400/20 dark:text-teal-300',
  'bg-violet-500/15 text-violet-600 dark:bg-violet-400/20 dark:text-violet-300',
  'bg-amber-500/15 text-amber-600 dark:bg-amber-400/20 dark:text-amber-300',
  'bg-rose-500/15 text-rose-600 dark:bg-rose-400/20 dark:text-rose-300',
];

type MeetingRecorderPaneProps = {
  detail: MeetingDetail;
  singlePane?: boolean;
  partialText: string;
  partialSpeakerIndex: number;
  audioLevelRef: RefObject<number>;
  initialWaveformPeaks?: number[];
  transcriptionState?: MeetingTranscriptionState;
  lowDiskWarning: boolean;
  orgMembers: OrgVoiceprintMember[];
  audioUrl: string | null;
  onUpdateTitle: (title: string) => void;
  onUpdateLanguage: (lang: MeetingLanguage) => void;
  onUpdateTranslation: (lang: MeetingTranslationLanguage) => void;
  onToggleKeepAudio: () => void;
  onSwitchSource: (source: MeetingSource) => void;
  onRenameSpeaker: (speakerIndex: number, displayName: string, userId?: string | null) => void;
  onRespondSuggestion: (suggestion: MeetingSpeakerSuggestion, action: 'accept' | 'dismiss') => void;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
};

export function MeetingRecorderPane({
  detail,
  singlePane = false,
  partialText,
  partialSpeakerIndex,
  audioLevelRef,
  initialWaveformPeaks,
  transcriptionState = 'idle',
  lowDiskWarning,
  orgMembers,
  audioUrl,
  onUpdateTitle,
  onUpdateLanguage,
  onUpdateTranslation,
  onToggleKeepAudio,
  onSwitchSource,
  onRenameSpeaker,
  onRespondSuggestion,
  onPause,
  onResume,
  onStop,
}: MeetingRecorderPaneProps) {
  const { t } = useTranslation();
  const glassAppearance = useResolvedGlassAppearance();
  const floatingGlassPillStyle = useMemo(
    () => getLiquidGlassFloatingStyle(glassAppearance, 'pill'),
    [glassAppearance],
  );
  const floatingGlassPanelStyle = useMemo(
    () => getLiquidGlassFloatingStyle(glassAppearance, 'panel'),
    [glassAppearance],
  );
  const { meeting, segments, suggestions } = detail;
  const isRecording = meeting.status === 'recording';
  const isPaused = meeting.status === 'paused';
  const isLive = isRecording || isPaused || meeting.status === 'stopping';

  const [titleDraft, setTitleDraft] = useState(meeting.title);
  const [editingSegmentId, setEditingSegmentId] = useState<string | null>(null);
  const [customSpeakerName, setCustomSpeakerName] = useState('');
  const [autoFollow, setAutoFollow] = useState(true);
  const [followPlayback, setFollowPlayback] = useState(true);
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [seekRequest, setSeekRequest] = useState<{ ms: number; nonce: number } | null>(null);
  const [playbackMs, setPlaybackMs] = useState<number | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const segmentRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const programmaticScrollUntilRef = useRef(0);
  const lastScrolledSegmentIdRef = useRef<string | null>(null);

  useEffect(() => {
    setTitleDraft(meeting.title);
  }, [meeting.id, meeting.title]);

  useEffect(() => {
    setSeekRequest(null);
    setPlaybackMs(null);
    setFollowPlayback(true);
    setIsScrubbing(false);
    lastScrolledSegmentIdRef.current = null;
  }, [meeting.id]);

  useEffect(() => {
    if (!isLive || !autoFollow || !scrollRef.current) return;
    scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [isLive, segments.length, partialText, autoFollow]);

  const activeSegmentId = useMemo(() => {
    if (isLive || !audioUrl || playbackMs === null || segments.length === 0) return null;
    const direct = segments.find(
      (seg) => playbackMs >= seg.start_ms && playbackMs <= Math.max(seg.end_ms, seg.start_ms + 1000),
    );
    if (direct) return direct.id;
    let fallback: string | null = null;
    for (const seg of segments) {
      if (seg.start_ms <= playbackMs) {
        fallback = seg.id;
      } else {
        break;
      }
    }
    if (fallback) return fallback;
    return playbackMs > 0 ? segments[0]!.id : null;
  }, [isLive, audioUrl, playbackMs, segments]);

  const scrollSegmentIntoView = useCallback((segmentId: string, behavior: ScrollBehavior) => {
    const container = scrollRef.current;
    const el = segmentRefs.current.get(segmentId);
    if (!container || !el) return;
    const containerRect = container.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const currentTop = elRect.top - containerRect.top + container.scrollTop;
    const anchorOffset = Math.min(140, Math.round(container.clientHeight * 0.28));
    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    const targetTop = Math.min(maxScroll, Math.max(0, currentTop - anchorOffset));
    if (Math.abs(container.scrollTop - targetTop) < 4) return;
    programmaticScrollUntilRef.current = Date.now() + (behavior === 'smooth' ? 500 : 80);
    container.scrollTo({ top: targetTop, behavior });
  }, []);

  useEffect(() => {
    if (isLive || !audioUrl || !followPlayback || !activeSegmentId) return;
    if (lastScrolledSegmentIdRef.current === activeSegmentId && !isScrubbing) return;
    lastScrolledSegmentIdRef.current = activeSegmentId;
    scrollSegmentIntoView(activeSegmentId, isScrubbing ? 'auto' : 'smooth');
  }, [isLive, audioUrl, followPlayback, activeSegmentId, isScrubbing, scrollSegmentIntoView]);

  const suggestionsBySpeaker = useMemo(() => {
    const map = new Map<number, MeetingSpeakerSuggestion>();
    for (const s of suggestions) {
      if (s.status === 'pending' && !map.has(s.speaker_index)) {
        map.set(s.speaker_index, s);
      }
    }
    return map;
  }, [suggestions]);

  const handleScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    if (isLive) {
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
      setAutoFollow(distance < 48);
    } else if (Date.now() > programmaticScrollUntilRef.current) {
      setFollowPlayback((prev) => (prev ? false : prev));
    }
  };

  const handleManualScrollIntent = () => {
    if (!isLive && followPlayback) {
      programmaticScrollUntilRef.current = 0;
      setFollowPlayback(false);
    }
  };

  const handleTimeUpdate = useCallback((ms: number, meta?: { source: MeetingTimeUpdateSource }) => {
    setPlaybackMs(ms);
    if (meta?.source === 'scrub' || meta?.source === 'seek') {
      setFollowPlayback(true);
      lastScrolledSegmentIdRef.current = null;
    }
  }, []);

  const handleSeekSegment = useCallback(
    (segId: string, startMs: number) => {
      if (isLive || !audioUrl) return;
      setFollowPlayback(true);
      lastScrolledSegmentIdRef.current = segId;
      scrollSegmentIntoView(segId, 'smooth');
      setSeekRequest({ ms: startMs, nonce: Date.now() });
    },
    [isLive, audioUrl, scrollSegmentIntoView],
  );

  const jumpToLatest = () => {
    setAutoFollow(true);
    if (scrollRef.current) {
      scrollRef.current.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
    }
  };

  const jumpToPlayingSegment = () => {
    setFollowPlayback(true);
    if (activeSegmentId) {
      lastScrolledSegmentIdRef.current = activeSegmentId;
      scrollSegmentIntoView(activeSegmentId, 'smooth');
    }
  };

  return (
    <div className="relative flex min-h-0 flex-1 flex-col bg-white dark:bg-[var(--seed-canvas-bg)]">
      {/* Editable Title + Subtle Pills */}
      <div className="shrink-0 px-7 pt-6 pb-3">
        <div className={singlePane ? 'mx-auto w-full max-w-3xl' : ''}>
        <input
          type="text"
          value={titleDraft}
          onChange={(e) => setTitleDraft(e.target.value)}
          onBlur={() => {
            const clean = titleDraft.trim();
            if (clean && clean !== meeting.title) {
              onUpdateTitle(clean);
            } else {
              setTitleDraft(meeting.title);
            }
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              (e.currentTarget as HTMLInputElement).blur();
            }
          }}
          placeholder={t('meeting.untitled')}
          className="w-full bg-transparent text-[22px] font-semibold tracking-tight text-foreground placeholder:text-foreground/35 focus:outline-none"
        />

        {/* Subtle Pills matching Screenshot 4 */}
        <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[12.5px] text-foreground/60">
          <label className="inline-flex cursor-pointer items-center gap-1 rounded-full px-1.5 py-0.5 transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
            <Globe size={13} className="text-foreground/50" />
            <select
              value={meeting.language}
              onChange={(e) => onUpdateLanguage(e.target.value as MeetingLanguage)}
              className="cursor-pointer bg-transparent text-[12.5px] text-foreground/75 focus:outline-none"
            >
              <option value="auto">{t('meeting.pills.langAuto')}</option>
              <option value="zh">{t('meeting.pills.langZh')}</option>
              <option value="en">{t('meeting.pills.langEn')}</option>
            </select>
          </label>

          <label className="inline-flex cursor-pointer items-center gap-1 rounded-full px-1.5 py-0.5 transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
            <Languages size={13} className="text-foreground/50" />
            <select
              value={meeting.translation_language}
              onChange={(e) => onUpdateTranslation(e.target.value as MeetingTranslationLanguage)}
              className="cursor-pointer bg-transparent text-[12.5px] text-foreground/75 focus:outline-none"
            >
              <option value="">{t('meeting.pills.noTranslate')}</option>
              <option value="en">English</option>
              <option value="zh">中文</option>
              <option value="ja">日本語</option>
              <option value="ko">한국어</option>
              <option value="fr">Français</option>
              <option value="de">Deutsch</option>
              <option value="es">Español</option>
            </select>
          </label>

          {isLive && (
            <>
              <label className="inline-flex cursor-pointer items-center gap-1 rounded-full px-1.5 py-0.5 transition-colors hover:bg-black/[0.04] dark:hover:bg-white/[0.06]">
                <MonitorSpeaker size={13} className="text-foreground/50" />
                <select
                  value={meeting.source}
                  onChange={(e) => onSwitchSource(e.target.value as MeetingSource)}
                  aria-label={t('meeting.pills.sourceMixed')}
                  className="cursor-pointer bg-transparent text-[12.5px] text-foreground/75 focus:outline-none"
                >
                  <option value="mixed">{t('meeting.pills.sourceMixed')}</option>
                  <option value="microphone">{t('meeting.pills.sourceMic')}</option>
                  <option value="system">{t('meeting.pills.sourceSystem')}</option>
                </select>
              </label>

              <button
                type="button"
                onClick={onToggleKeepAudio}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 transition-colors ${
                  meeting.keep_audio
                    ? 'text-foreground/75 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                    : 'text-foreground/45 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                }`}
              >
                <AudioLines size={13} />
                <span>{meeting.keep_audio ? t('meeting.pills.keepAudioOn') : t('meeting.pills.keepAudioOff')}</span>
              </button>
            </>
          )}
        </div>

        {(lowDiskWarning ||
          meeting.error_message ||
          (meeting.status === 'recording' &&
            (transcriptionState === 'reconnecting' || transcriptionState === 'unavailable'))) && (
          <div className="mt-2.5 grid gap-1.5">
            {meeting.status === 'recording' && transcriptionState === 'reconnecting' && (
              <div className="flex items-center gap-2 rounded-xl bg-amber-500/12 px-3 py-1.5 text-[12px] text-amber-800 dark:text-amber-300">
                <WifiOff size={14} className="shrink-0" />
                <span>{t('meeting.stream.reconnectingWarning')}</span>
              </div>
            )}
            {meeting.status === 'recording' && transcriptionState === 'unavailable' && (
              <div className="flex items-center gap-2 rounded-xl bg-rose-500/10 px-3 py-1.5 text-[12px] text-rose-700 dark:text-rose-300">
                <WifiOff size={14} className="shrink-0" />
                <span>{t('meeting.stream.disconnectedWarning')}</span>
              </div>
            )}
            {lowDiskWarning && (
              <div className="flex items-center gap-2 rounded-xl bg-rose-500/10 px-3 py-1.5 text-[12px] text-rose-700 dark:text-rose-300">
                <AlertTriangle size={14} className="shrink-0" />
                <span>{t('meeting.stream.lowDiskWarning')}</span>
              </div>
            )}
            {meeting.error_message && (
              <div className="flex items-center gap-2 rounded-xl bg-rose-500/10 px-3 py-1.5 text-[12px] text-rose-700 dark:text-rose-300">
                <AlertTriangle size={14} className="shrink-0" />
                <span>{userFacingErrorMessage(meeting.error_message)}</span>
              </div>
            )}
          </div>
        )}
        </div>
      </div>

      {/* Transcript Stream */}
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        onWheel={handleManualScrollIntent}
        onTouchMove={handleManualScrollIntent}
        className={`relative min-h-0 flex-1 overflow-y-auto px-7 ${!isLive && audioUrl ? 'pb-24' : 'pb-6'}`}
      >
        <div className={singlePane ? 'mx-auto w-full max-w-3xl' : ''}>
        {segments.length === 0 && !partialText && (
          <div className="flex flex-col items-center justify-center py-20 text-center text-foreground/40">
            <Mic size={24} className="mb-2 opacity-60" />
            <span className="text-[13.5px]">{t('meeting.stream.noTranscriptYet')}</span>
          </div>
        )}

        <div className="grid gap-5">
          {segments.map((seg, idx) => {
            const prevSeg = segments[idx - 1];
            const showHeader = !prevSeg || prevSeg.speaker_index !== seg.speaker_index;
            const colorClass = SPEAKER_COLORS[(seg.speaker_index - 1) % SPEAKER_COLORS.length]!;
            const suggestion = suggestionsBySpeaker.get(seg.speaker_index);
            const showSuggestionAbove = suggestion && showHeader;
            const canSeek = !isLive && Boolean(audioUrl);
            const isSegmentActive = canSeek && activeSegmentId === seg.id;

            return (
              <div
                key={seg.id}
                ref={(el) => {
                  if (el) segmentRefs.current.set(seg.id, el);
                  else segmentRefs.current.delete(seg.id);
                }}
                className={`-mx-2.5 grid gap-2 rounded-xl px-2.5 py-1.5 transition-colors ${
                  isSegmentActive
                    ? 'bg-black/[0.04] dark:bg-white/[0.06]'
                    : canSeek
                      ? 'hover:bg-black/[0.025] dark:hover:bg-white/[0.035]'
                      : ''
                }`}
              >
                {showSuggestionAbove && (
                  <div className="my-1 flex flex-wrap items-center justify-center gap-2 rounded-xl bg-black/[0.025] px-3 py-1.5 text-[12px] text-foreground/60 dark:bg-white/[0.04]">
                    <span>
                      {t('meeting.stream.speakerSuggestion', {
                        name: suggestion.candidate_name,
                        index: suggestion.speaker_index,
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => onRespondSuggestion(suggestion, 'accept')}
                      className="rounded-md bg-blue-500/15 px-2 py-0.5 font-medium text-blue-600 transition-colors hover:bg-blue-500/25 dark:text-blue-400"
                    >
                      {t('meeting.confirm')}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRespondSuggestion(suggestion, 'dismiss')}
                      className="rounded-md px-1.5 py-0.5 text-foreground/50 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
                    >
                      {t('meeting.dismiss')}
                    </button>
                  </div>
                )}

                {showHeader && (
                  <div className="flex items-center gap-2">
                    <Popover
                      open={editingSegmentId === seg.id}
                      onOpenChange={(open) => {
                        if (open) {
                          setEditingSegmentId(seg.id);
                          setCustomSpeakerName(seg.speaker_name);
                        } else {
                          setEditingSegmentId((cur) => (cur === seg.id ? null : cur));
                        }
                      }}
                    >
                      <PopoverTrigger asChild>
                        <button
                          type="button"
                          className={`inline-flex cursor-pointer items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-medium transition-opacity hover:opacity-85 ${colorClass}`}
                        >
                          <span className="h-2 w-2 rounded-full bg-current opacity-80" />
                          <span>{seg.speaker_name}</span>
                          <ChevronDown size={12} className="opacity-70" />
                        </button>
                      </PopoverTrigger>
                      <PopoverContent
                        align="start"
                        sideOffset={6}
                        collisionPadding={16}
                        style={floatingGlassPanelStyle}
                        className="w-[248px] rounded-[14px] border-0 p-2.5 text-popover-foreground shadow-none"
                      >
                        <div className="mb-1.5 px-0.5 text-[11.5px] font-medium text-muted-foreground">
                          {t('meeting.stream.renameSpeaker')}
                        </div>
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            const trimmed = customSpeakerName.trim();
                            if (!trimmed) return;
                            onRenameSpeaker(seg.speaker_index, trimmed, null);
                            setEditingSegmentId(null);
                          }}
                          className="flex gap-1.5"
                        >
                          <input
                            type="text"
                            autoFocus
                            value={customSpeakerName}
                            onChange={(e) => setCustomSpeakerName(e.target.value)}
                            placeholder={t('meeting.stream.customNamePlaceholder')}
                            className="h-7 min-w-0 flex-1 rounded-lg border border-black/[0.08] bg-white/85 px-2.5 text-[12.5px] text-foreground outline-none transition-colors focus:border-foreground/30 dark:border-white/[0.12] dark:bg-white/[0.06]"
                          />
                          <button
                            type="submit"
                            disabled={!customSpeakerName.trim()}
                            className="h-7 shrink-0 cursor-pointer rounded-lg bg-foreground px-2.5 text-[12px] font-medium text-background transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            {t('meeting.stream.apply')}
                          </button>
                        </form>
                        {orgMembers.length > 0 && (
                          <div className="mt-2 border-t border-black/[0.08] pt-2 dark:border-white/[0.10]">
                            <div className="mb-1 px-0.5 text-[11px] text-muted-foreground">
                              {t('meeting.stream.bindOrgMember')}
                            </div>
                            <div className="grid max-h-36 gap-0.5 overflow-y-auto">
                              {orgMembers.map((m) => {
                                const isCurrent = seg.speaker_user_id === m.user_id;
                                return (
                                  <button
                                    key={m.user_id}
                                    type="button"
                                    onClick={() => {
                                      onRenameSpeaker(seg.speaker_index, m.display_name, m.user_id);
                                      setEditingSegmentId(null);
                                    }}
                                    className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] text-foreground transition-colors hover:bg-black/[0.055] dark:hover:bg-white/[0.10]"
                                  >
                                    <span className="truncate">{m.display_name}</span>
                                    {isCurrent && (
                                      <Check size={13} className="shrink-0 text-foreground" aria-hidden="true" />
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </PopoverContent>
                    </Popover>
                    {canSeek ? (
                      <button
                        type="button"
                        onClick={() => handleSeekSegment(seg.id, seg.start_ms)}
                        className="cursor-pointer font-mono text-[11.5px] tabular-nums text-foreground/45 transition-colors hover:text-foreground"
                      >
                        · {formatClock(seg.start_ms)}
                      </button>
                    ) : (
                      <span className="font-mono text-[11.5px] tabular-nums text-foreground/40">
                        · {formatClock(seg.start_ms)}
                      </span>
                    )}
                  </div>
                )}

                <div
                  onClick={() => {
                    if (!canSeek) return;
                    const selected = window.getSelection()?.toString().trim();
                    if (selected) return;
                    handleSeekSegment(seg.id, seg.start_ms);
                  }}
                  className={`pl-1 text-[14.5px] leading-[1.7] text-foreground/90 ${canSeek ? 'cursor-pointer' : ''}`}
                >
                  <p>{seg.text}</p>
                  {seg.translated_text && (
                    <p className="mt-1 text-[13px] italic text-foreground/55">{seg.translated_text}</p>
                  )}
                </div>
              </div>
            );
          })}

          {partialText && (
            <div className="grid gap-1.5 opacity-70">
              <div className="flex items-center gap-2 text-[12px] text-foreground/50">
                <span>{t('meeting.stream.speaking')}</span>
                <span>({partialSpeakerIndex})</span>
              </div>
              <p className="pl-1 text-[14.5px] leading-[1.7] italic text-foreground/75">{partialText}</p>
            </div>
          )}
        </div>
        </div>
      </div>

      {/* Floating Jump-to-Latest (live) or Follow-Playback (review) */}
      {isLive && !autoFollow && (
        <Tooltip content={t('meeting.stream.jumpToLatest')} side="left">
          <button
            type="button"
            onClick={jumpToLatest}
            aria-label={t('meeting.stream.jumpToLatest')}
            style={floatingGlassPillStyle}
            className="absolute right-6 bottom-32 z-20 flex h-9 w-9 cursor-pointer items-center justify-center rounded-full text-foreground/75 transition-transform hover:scale-105 hover:text-foreground"
          >
            <ArrowDown size={15} />
          </button>
        </Tooltip>
      )}
      {!isLive && audioUrl && !followPlayback && activeSegmentId && (
        <button
          type="button"
          onClick={jumpToPlayingSegment}
          style={floatingGlassPillStyle}
          className="absolute right-7 bottom-20 z-20 inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-medium text-foreground/85 transition-opacity hover:opacity-90"
        >
          <LocateFixed size={13} className="text-foreground/65" />
          <span>{t('meeting.stream.followPlayback')}</span>
        </button>
      )}

      {/* Bottom Dock: Persistent live Canvas while live; wavesurfer.js playback after stop */}
      {isLive ? (
        <div className="shrink-0 border-t border-black/[0.05] bg-white px-7 pt-3 pb-5 dark:border-white/[0.06] dark:bg-[var(--seed-canvas-bg)]">
          <div className={singlePane ? 'mx-auto w-full max-w-3xl' : ''}>
          <div className="mx-auto mb-3 w-full max-w-xl">
            <MeetingLiveWaveformCanvas
              levelRef={audioLevelRef}
              initialPeaks={initialWaveformPeaks}
              active={isRecording}
              paused={isPaused}
              meetingId={meeting.id}
            />
          </div>

          <div className="relative flex items-center justify-center gap-3">
            <span className="absolute left-0 font-mono text-[14px] font-medium tabular-nums text-foreground/80">
              {formatClock(meeting.duration_ms)}
            </span>

            <Tooltip content={isPaused ? t('meeting.stream.resume') : t('meeting.stream.pause')}>
              <button
                type="button"
                onClick={isPaused ? onResume : onPause}
                aria-label={isPaused ? t('meeting.stream.resume') : t('meeting.stream.pause')}
                className="flex h-10 w-16 cursor-pointer items-center justify-center rounded-full bg-foreground text-background transition-opacity hover:opacity-90"
              >
                {isPaused ? <Play size={17} fill="currentColor" /> : <Pause size={17} fill="currentColor" />}
              </button>
            </Tooltip>

            <Tooltip content={t('meeting.stream.stop')}>
              <button
                type="button"
                onClick={onStop}
                aria-label={t('meeting.stream.stop')}
                className="flex h-10 w-16 items-center justify-center rounded-full bg-black/[0.05] text-foreground transition-colors hover:bg-rose-500/15 hover:text-rose-600 dark:bg-white/[0.08] dark:hover:bg-rose-500/20"
              >
                <Square size={14} fill="currentColor" />
              </button>
            </Tooltip>
          </div>
          </div>
        </div>
      ) : audioUrl ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-4 z-20 px-7">
          <div className={singlePane ? 'mx-auto w-full max-w-3xl' : 'w-full'}>
            <div
              style={floatingGlassPillStyle}
              className="pointer-events-auto rounded-full py-1.5 pr-2.5 pl-2 text-foreground"
            >
              <MeetingWaveformPlayer
                audioUrl={audioUrl}
                durationMs={meeting.duration_ms}
                seekRequest={seekRequest}
                onTimeUpdate={handleTimeUpdate}
                onScrubStateChange={setIsScrubbing}
              />
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
