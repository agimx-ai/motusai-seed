import { randomUUID } from 'node:crypto';
import { rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { BrowserWindow, dialog, shell } from 'electron';
import type { SeedEvent } from '../../shared/contracts';
import type {
  MeetingDetail,
  MeetingEvent,
  MeetingExportPayload,
  MeetingExportResult,
  MeetingExporterTarget,
  MeetingLanguage,
  MeetingLiveSnapshot,
  MeetingOverlayMode,
  MeetingOverlayState,
  MeetingOrigin,
  MeetingRecord,
  MeetingSettings,
  MeetingSource,
  MeetingSummary,
  MeetingTranslationLanguage,
  MeetingVoiceprintState,
  OrgVoiceprintMember,
} from '../../shared/meeting';
import type { SeedStore } from '../store';
import type { AudioService } from '../audio/audio-service';
import type { CreditBillingClient } from '../cloud/credit-billing';
import { MeetingCloudVoiceprints, type CloudOrgVoiceprintDirectory } from './meeting-cloud-voiceprints';
import {
  buildMeetingExportPayload,
  buildMeetingMarkdown,
  defaultMeetingExportFilename,
} from './meeting-markdown';
import { MeetingOverlayWindow } from './meeting-overlay-window';
import { MeetingStore } from './meeting-store';
import { generateMeetingSummary, type MeetingObjectGenerator } from './meeting-summarizer';
import {
  MeetingTranscriptionSession,
  importAudioFileToMeeting,
  readMeetingAudioDataUrl,
  resolveAudioExtFromMimeOrFilename,
  transcribeAudioInput,
  translateMeetingSentence,
} from './meeting-transcription';
import { VoiceprintExtractor } from './voiceprint-extractor';
import {
  averageVoiceprintCentroid,
  computeFloat32Rms,
  matchVoiceprintCandidate,
  type OrgVoiceprintVector,
} from './voiceprint-matcher';

const LIVE_WAVEFORM_SAMPLE_MS = 65;
const LIVE_WAVEFORM_MAX_PEAKS = 360;

type SpeakerVoiceStats = {
  vectors: number[][];
  speechMs: number;
  rmsSumSq: number;
  rmsCount: number;
};

const ALLOWED_EXTERNAL_PROTOCOLS = new Set([
  'http:',
  'https:',
  'obsidian:',
  'notion:',
  'feishu:',
  'lark:',
  'dingtalk:',
  'logseq:',
]);

export type MeetingLifecycleEventData = {
  meeting_id: string;
  title: string;
  status: string;
  source: MeetingSource;
  duration_ms: number;
  has_summary: boolean;
  segment_count: number;
  created_at: string;
  ended_at: string | null;
};

export type MeetingManagerDeps = {
  userDataPath: string;
  store: SeedStore;
  audioService: AudioService;
  creditBilling: Pick<CreditBillingClient, 'prepare' | 'cancel' | 'relay' | 'relayControl'>;
  seedCloudUrl: string;
  getAccessToken: (rejectedToken?: string) => Promise<string>;
  getCurrentUser: () => { id: string; displayName: string } | null;
  getLocale: () => string;
  getTheme?: () => 'light' | 'dark';
  resolveTranscriptionPluginVersion: () => Promise<string>;
  runAI: MeetingObjectGenerator;
  emitEvent: (event: SeedEvent) => void;
  listExporters?: () => MeetingExporterTarget[];
  invokeExporter?: (target: MeetingExporterTarget, payload: MeetingExportPayload) => Promise<MeetingExportResult>;
  publishPluginEvent?: (
    eventName: 'meeting.completed' | 'meeting.summarized',
    data: MeetingLifecycleEventData,
  ) => Promise<void>;
  onCharge?: (pluginId: string, amount: number) => void;
  onRequestMainWindowFocus?: () => void;
  onNavigateToMeeting?: () => void;
};

export class MeetingManager {
  readonly meetingStore: MeetingStore;
  readonly cloudVoiceprints: MeetingCloudVoiceprints;
  readonly voiceprintExtractor: VoiceprintExtractor;
  readonly overlayWindow = new MeetingOverlayWindow();

  private mainWindow: BrowserWindow | null = null;
  private activeSession: MeetingTranscriptionSession | null = null;
  private activeMeetingId: string | null = null;
  private partialText = '';
  private partialSpeakerIndex = 1;
  private audioLevel = 0;
  private liveWaveformPeaks: number[] = [];
  private livePeakBucketMax = 0;
  private livePeakLastAt = 0;
  private activeRecording = false;
  private transcriptionState: MeetingLiveSnapshot['transcriptionState'] = 'idle';
  private lowDiskWarning = false;
  private summarizingIds = new Set<string>();
  private speakerVoiceStats = new Map<number, SpeakerVoiceStats>();
  private orgDirectory: CloudOrgVoiceprintDirectory | null = null;
  private modelReady = false;
  private importAbortController: AbortController | null = null;
  private durationTicker: ReturnType<typeof setInterval> | null = null;

  constructor(private readonly deps: MeetingManagerDeps) {
    this.meetingStore = new MeetingStore(join(deps.userDataPath, 'meetings.sqlite'));
    this.cloudVoiceprints = new MeetingCloudVoiceprints(deps.seedCloudUrl, deps.getAccessToken);
    this.voiceprintExtractor = new VoiceprintExtractor();
  }

  initialize(): void {
    this.meetingStore.open();
    this.meetingStore.recoverInterruptedSessions();
    const savedPos = this.deps.store.meetingSettings().overlayPosition ?? null;
    this.overlayWindow.setSavedPosition(savedPos);
    this.overlayWindow.setOnPositionCommit((overlayPosition) => {
      void this.deps.store.setMeetingSettings({ overlayPosition }).catch(() => undefined);
    });
    this.overlayWindow.updateState(this.resolveAppearance());
    void this.refreshVoiceprintDirectory().catch(() => undefined);
  }

  private resolveAppearance(): { theme: 'light' | 'dark'; locale: 'zh-CN' | 'en-US' } {
    return {
      theme: this.deps.getTheme?.() === 'dark' ? 'dark' : 'light',
      locale: this.deps.getLocale() === 'en-US' ? 'en-US' : 'zh-CN',
    };
  }

  setAppearance(appearance: { theme: 'light' | 'dark'; locale: 'zh-CN' | 'en-US' }): void {
    const next = this.overlayWindow.updateState(appearance);
    if (next.visible) {
      this.broadcastOverlay();
    }
  }

  handleAudioLevel(sessionId: string, level: number): void {
    this.activeSession?.handleAudioLevel(sessionId, level);
  }

  isRecordingActive(): boolean {
    return Boolean(this.activeSession);
  }

  async handleCapabilityInvoke(
    method: string,
    args: Record<string, unknown>,
    callerPluginId?: string,
  ): Promise<unknown> {
    if (method === 'status') {
      const snap = this.snapshot();
      return {
        active: Boolean(snap.activeMeeting && ['recording', 'paused'].includes(snap.activeMeeting.meeting.status)),
        meeting: snap.activeMeeting?.meeting ?? null,
        segments: snap.activeMeeting?.segments ?? [],
        transcription_state: snap.transcriptionState,
      };
    }
    if (method === 'start') {
      const source = args.source === 'system' || args.source === 'mixed' ? args.source : 'microphone';
      const title = typeof args.title === 'string' ? args.title : undefined;
      const language = args.language === 'zh' || args.language === 'en' ? args.language : 'auto';
      return await this.start({ source, title, language, origin: 'agent' });
    }
    if (method === 'pause') {
      return await this.pause();
    }
    if (method === 'resume') {
      return await this.resume();
    }
    if (method === 'stop') {
      return await this.stop();
    }
    if (method === 'cancel') {
      return await this.cancel();
    }
    if (method === 'switch_source') {
      if (args.source !== 'microphone' && args.source !== 'system' && args.source !== 'mixed') {
        throw Object.assign(new Error('无效的音频来源，仅支持 microphone、system 或 mixed。'), {
          code: 'invalid_request',
        });
      }
      return await this.switchSource(args.source);
    }
    if (method === 'list') {
      const query = typeof args.query === 'string' ? args.query : undefined;
      return { meetings: this.list(query) };
    }
    if (method === 'get') {
      const meetingId = typeof args.meeting_id === 'string' ? args.meeting_id.trim() : '';
      const detail = meetingId ? this.get(meetingId) : null;
      if (!detail) {
        throw Object.assign(new Error('未找到对应的面聊记录。'), { code: 'meeting_not_found' });
      }
      const previousExport = callerPluginId
        ? (detail.meeting.exports.find((item) => item.provider_plugin_id === callerPluginId) ?? null)
        : null;
      return buildMeetingExportPayload(detail, previousExport);
    }
    if (method === 'record_export') {
      if (!callerPluginId) {
        throw Object.assign(new Error('仅已授权的转存插件可登记面聊同步结果。'), {
          code: 'meeting_exporter_unauthorized',
        });
      }
      const meetingId = typeof args.meeting_id === 'string' ? args.meeting_id.trim() : '';
      const capability = typeof args.capability === 'string' ? args.capability.trim() : '';
      const exportMethod = typeof args.method === 'string' ? args.method.trim() : '';
      const detail = meetingId ? this.get(meetingId) : null;
      if (!detail) {
        throw Object.assign(new Error('未找到对应的面聊记录。'), { code: 'meeting_not_found' });
      }
      const targetKey = `${callerPluginId}/${capability}/${exportMethod}`;
      const target = this.listExporters().find(
        (candidate) =>
          candidate.target_key === targetKey && candidate.provider_plugin_id === callerPluginId,
      );
      if (!target) {
        throw Object.assign(new Error('当前插件未注册对应的面聊转存目标。'), {
          code: 'meeting_exporter_unavailable',
        });
      }
      const previousExport = detail.meeting.exports.find((item) => item.target_key === targetKey) ?? null;
      const status = args.status === 'failed' ? 'failed' : 'succeeded';
      const label =
        typeof args.label === 'string' && args.label.trim() ? args.label.trim() : target.label;
      const externalId =
        typeof args.external_id === 'string' && args.external_id.trim()
          ? args.external_id.trim()
          : status === 'failed'
            ? (previousExport?.external_id ?? null)
            : null;
      const externalUrl =
        typeof args.external_url === 'string' && args.external_url.trim()
          ? args.external_url.trim()
          : status === 'failed'
            ? (previousExport?.external_url ?? null)
            : null;
      const localPath =
        typeof args.local_path === 'string' && args.local_path.trim()
          ? args.local_path.trim()
          : status === 'failed'
            ? (previousExport?.local_path ?? null)
            : null;
      const errorMessage =
        status === 'failed' && typeof args.error_message === 'string' && args.error_message.trim()
          ? args.error_message.trim()
          : null;
      this.meetingStore.upsertExport({
        meeting_id: meetingId,
        target_key: target.target_key,
        provider_plugin_id: target.provider_plugin_id,
        capability: target.capability,
        method: target.method,
        target_label: label,
        status,
        external_id: externalId,
        external_url: externalUrl,
        local_path: localPath,
        error_message: errorMessage,
      });
      this.broadcastListChanged();
      this.broadcastLive();
      return { ok: true, target_key: target.target_key };
    }
    if (method === 'transcribe_audio') {
      const language: MeetingLanguage =
        args.language === 'zh' || args.language === 'en' ? args.language : 'auto';
      return await this.transcribeAudio({
        ...(typeof args.file_path === 'string' ? { filePath: args.file_path } : {}),
        ...(typeof args.audio_base64 === 'string' ? { audioBase64: args.audio_base64 } : {}),
        ...(typeof args.filename === 'string' ? { filename: args.filename } : {}),
        ...(typeof args.mime_type === 'string' ? { mimeType: args.mime_type } : {}),
        language,
        saveToMeeting: args.save_to_meeting === true,
        ...(typeof args.title === 'string' ? { title: args.title } : {}),
      });
    }
    throw Object.assign(new Error(`未知面聊能力方法: ${method}`), { code: 'meeting_method_unsupported' });
  }

  async transcribeAudio(input: {
    filePath?: string;
    audioBase64?: string;
    filename?: string;
    mimeType?: string;
    language?: MeetingLanguage;
    saveToMeeting?: boolean;
    title?: string;
  }): Promise<{
    text: string;
    duration_ms: number;
    language: MeetingLanguage;
    segments: Array<{
      speaker: string;
      speaker_index: number;
      start_ms: number;
      end_ms: number;
      text: string;
    }>;
    meeting_id?: string;
  }> {
    const filePath = input.filePath?.trim();
    const rawBase64 = input.audioBase64?.trim();
    if (!filePath && !rawBase64) {
      throw Object.assign(new Error('请提供 file_path 或 audio_base64 参数。'), {
        code: 'invalid_request',
      });
    }

    let audioBuffer: Buffer | undefined;
    let ext: string | undefined;
    if (rawBase64) {
      const dataUrlMatch = rawBase64.match(/^data:([^;]+);base64,(.+)$/i);
      const mimeFromDataUrl = dataUrlMatch?.[1];
      const base64Body = (dataUrlMatch?.[2] ?? rawBase64).replace(/\s+/g, '');
      audioBuffer = Buffer.from(base64Body, 'base64');
      if (audioBuffer.length === 0) {
        throw Object.assign(new Error('音频数据为空或 Base64 格式无效。'), {
          code: 'invalid_request',
        });
      }
      if (audioBuffer.length > 25 * 1024 * 1024) {
        throw Object.assign(new Error('音频数据超过 25 MB 上限。'), {
          code: 'audio_too_large',
        });
      }
      ext = resolveAudioExtFromMimeOrFilename(input.filename, input.mimeType ?? mimeFromDataUrl);
      if (!ext) {
        throw Object.assign(
          new Error('无法识别音频格式，请传入 filename（如 demo.wav）或受支持的 mime_type。'),
          { code: 'unsupported_audio_format' },
        );
      }
    }

    const language: MeetingLanguage = input.language ?? 'auto';
    const isEn = this.deps.getLocale() === 'en-US';
    const collected: Array<{
      speaker: string;
      speaker_index: number;
      start_ms: number;
      end_ms: number;
      text: string;
    }> = [];
    let durationMs = 0;

    const ac = new AbortController();
    await transcribeAudioInput({
      ...(audioBuffer ? { audioBuffer, ext } : { filePath }),
      language,
      deps: {
        audioService: this.deps.audioService,
        creditBilling: this.deps.creditBilling,
        resolvePluginVersion: this.deps.resolveTranscriptionPluginVersion,
        recordingsRoot: join(this.deps.userDataPath, 'meetings', 'audio'),
        onCharge: this.deps.onCharge,
      },
      signal: ac.signal,
      onDurationResolved: (ms) => {
        durationMs = ms;
      },
      onSegment: (seg) => {
        const speakerLabel = isEn ? `Speaker ${seg.speakerIndex}` : `说话人 ${seg.speakerIndex}`;
        collected.push({
          speaker: speakerLabel,
          speaker_index: seg.speakerIndex,
          start_ms: seg.startMs,
          end_ms: seg.endMs,
          text: seg.text,
        });
      },
    });

    const text = collected
      .map((s) => s.text.trim())
      .filter(Boolean)
      .join('\n');

    let meetingId: string | undefined;
    if (input.saveToMeeting) {
      const fallbackTitle =
        input.title?.trim() ||
        input.filename?.trim().replace(/\.[^.]+$/, '') ||
        (filePath ? filePath.split(/[/\\]/).pop()?.replace(/\.[^.]+$/, '') : '') ||
        (isEn ? 'Transcribed Audio' : '音频转写记录');
      const record = this.meetingStore.create({
        title: fallbackTitle,
        source: 'microphone',
        status: 'completed',
        language,
        keep_audio: false,
        origin: 'import',
      });
      this.meetingStore.update(record.id, {
        duration_ms: durationMs,
        ended_at: new Date().toISOString(),
      });
      for (const seg of collected) {
        this.meetingStore.appendSegment({
          meeting_id: record.id,
          speaker_index: seg.speaker_index,
          speaker_name: seg.speaker,
          start_ms: seg.start_ms,
          end_ms: seg.end_ms,
          text: seg.text,
          is_final: true,
        });
      }
      meetingId = record.id;
      this.broadcastListChanged();
    }

    return {
      text,
      duration_ms: durationMs,
      language,
      segments: collected,
      ...(meetingId ? { meeting_id: meetingId } : {}),
    };
  }

  async destroy(): Promise<void> {
    this.stopDurationTicker();
    this.importAbortController?.abort();
    if (this.activeSession) {
      await this.activeSession.cancel().catch(() => undefined);
      this.activeSession = null;
    }
    this.overlayWindow.destroy();
    this.meetingStore.close();
  }

  attachMainWindow(win: BrowserWindow): void {
    this.mainWindow = win;
    const syncVisibility = () => {
      this.syncOverlayVisibility();
    };
    win.on('minimize', syncVisibility);
    win.on('hide', syncVisibility);
    win.on('restore', syncVisibility);
    win.on('show', syncVisibility);
    win.on('focus', syncVisibility);
    win.on('blur', syncVisibility);
    win.on('closed', () => {
      if (this.mainWindow === win) this.mainWindow = null;
    });
  }

  private isMainWindowForeground(): boolean {
    if (!this.mainWindow || this.mainWindow.isDestroyed()) return false;
    return this.mainWindow.isVisible() && !this.mainWindow.isMinimized() && this.mainWindow.isFocused();
  }

  private syncOverlayVisibility(): void {
    const active = this.activeMeetingId ? this.meetingStore.getRecord(this.activeMeetingId) : null;
    const hasLiveMeeting = Boolean(active && ['recording', 'paused', 'stopping'].includes(active.status));
    const current = this.overlayWindow.getState();

    if (!hasLiveMeeting) {
      if (!current.readyPrompt && current.visible) {
        this.overlayWindow.updateState({
          visible: false,
          meetingId: null,
          title: '',
          status: 'idle',
          transcriptionState: 'idle',
          durationMs: 0,
          audioLevel: 0,
        });
        this.broadcastOverlay();
      }
      return;
    }

    const shouldShow = !this.isMainWindowForeground();
    const durationMs = this.activeSession?.elapsedMs() ?? active!.duration_ms;
    this.overlayWindow.updateState({
      visible: shouldShow,
      readyPrompt: false,
      ...this.resolveAppearance(),
      meetingId: active!.id,
      title: active!.title,
      status: active!.status,
      transcriptionState: this.transcriptionState,
      source: active!.source,
      durationMs,
      audioLevel: this.audioLevel,
    });
    this.broadcastOverlay();
  }

  private startDurationTicker(): void {
    if (this.durationTicker) return;
    this.durationTicker = setInterval(() => {
      if (!this.activeSession || !this.activeMeetingId) return;
      const elapsed = this.activeSession.elapsedMs();
      this.meetingStore.update(this.activeMeetingId, { duration_ms: elapsed });
      this.syncOverlayVisibility();
      this.broadcastLive();
    }, 1000);
    this.durationTicker.unref?.();
  }

  private stopDurationTicker(): void {
    if (this.durationTicker) {
      clearInterval(this.durationTicker);
      this.durationTicker = null;
    }
  }

  private currentVoiceprintState(): MeetingVoiceprintState {
    const members: OrgVoiceprintMember[] = [];
    const vpUserIds = new Set((this.orgDirectory?.voiceprints ?? []).map((v) => v.user_id));
    for (const member of this.orgDirectory?.members ?? []) {
      members.push({
        user_id: member.user_id,
        display_name: member.display_name,
        avatar_url: member.avatar_url,
        has_voiceprint: vpUserIds.has(member.user_id),
      });
    }
    const localCount = this.meetingStore.listLocalVoiceprints().length;
    const me = this.deps.getCurrentUser();
    return {
      ready: this.modelReady,
      localCount,
      members,
      hasOwnVoiceprint: localCount > 0 || Boolean(me && vpUserIds.has(me.id)),
    };
  }

  async refreshVoiceprintDirectory(): Promise<MeetingVoiceprintState> {
    this.modelReady = await this.voiceprintExtractor.isReady();
    const me = this.deps.getCurrentUser();
    const orgId = this.deps.store.activeOrganizationId(me?.id);
    if (orgId) {
      try {
        this.orgDirectory = await this.cloudVoiceprints.fetchOrgVoiceprints(orgId);
      } catch {
        // Keep last cached org directory or silently fall back to local voiceprints.
      }
    } else {
      this.orgDirectory = null;
    }
    this.broadcastLive();
    return this.currentVoiceprintState();
  }

  private resetLiveWaveform(): void {
    this.liveWaveformPeaks = [];
    this.livePeakBucketMax = 0;
    this.livePeakLastAt = 0;
  }

  private recordLiveWaveformSample(level: number): void {
    if (!this.activeRecording) return;
    const clamped = Math.max(0, Math.min(1, level));
    if (clamped > this.livePeakBucketMax) {
      this.livePeakBucketMax = clamped;
    }
    const now = Date.now();
    if (this.livePeakLastAt === 0) {
      this.livePeakLastAt = now;
      return;
    }
    const elapsed = now - this.livePeakLastAt;
    if (elapsed >= LIVE_WAVEFORM_SAMPLE_MS) {
      const steps = Math.min(8, Math.floor(elapsed / LIVE_WAVEFORM_SAMPLE_MS));
      const peak = Math.round(Math.max(0.07, Math.min(1, this.livePeakBucketMax)) * 1000) / 1000;
      for (let i = 0; i < steps; i += 1) {
        this.liveWaveformPeaks.push(peak);
      }
      if (this.liveWaveformPeaks.length > LIVE_WAVEFORM_MAX_PEAKS) {
        this.liveWaveformPeaks.splice(0, this.liveWaveformPeaks.length - LIVE_WAVEFORM_MAX_PEAKS);
      }
      this.livePeakBucketMax = clamped;
      this.livePeakLastAt = now - (elapsed % LIVE_WAVEFORM_SAMPLE_MS);
    }
  }

  snapshot(): MeetingLiveSnapshot {
    const activeMeeting = this.activeMeetingId ? this.meetingStore.get(this.activeMeetingId) : null;
    return {
      activeMeeting,
      partialText: this.partialText,
      partialSpeakerIndex: this.partialSpeakerIndex,
      audioLevel: this.audioLevel,
      waveformPeaks: this.liveWaveformPeaks.slice(),
      transcriptionState: this.transcriptionState,
      lowDiskWarning: this.lowDiskWarning,
      summarizing: Boolean(this.activeMeetingId && this.summarizingIds.has(this.activeMeetingId)),
      overlay: this.overlayWindow.getState(),
      settings: this.deps.store.meetingSettings(),
      exporters: this.listExporters(),
      voiceprint: this.currentVoiceprintState(),
    };
  }

  listExporters(): MeetingExporterTarget[] {
    return this.deps.listExporters?.() ?? [];
  }

  notifyExportersChanged(): void {
    this.broadcastLive();
  }

  private buildLifecycleEventData(detail: MeetingDetail): MeetingLifecycleEventData {
    return {
      meeting_id: detail.meeting.id,
      title: detail.meeting.title,
      status: detail.meeting.status,
      source: detail.meeting.source,
      duration_ms: Math.max(0, Math.round(detail.meeting.duration_ms)),
      has_summary: Boolean(detail.meeting.summary),
      segment_count: detail.segments.length,
      created_at: detail.meeting.created_at,
      ended_at: detail.meeting.ended_at,
    };
  }

  private emitPluginLifecycleEvent(
    eventName: 'meeting.completed' | 'meeting.summarized',
    detail: MeetingDetail | null,
  ): void {
    if (!detail || !this.deps.publishPluginEvent) return;
    void this.deps.publishPluginEvent(eventName, this.buildLifecycleEventData(detail)).catch(() => undefined);
  }

  private emit(event: MeetingEvent): void {
    this.deps.emitEvent(event);
  }

  private broadcastLive(): void {
    this.emit({ type: 'meeting.live', snapshot: this.snapshot() });
  }

  private broadcastListChanged(): void {
    this.emit({ type: 'meeting.list.changed' });
  }

  private broadcastOverlay(): void {
    this.emit({ type: 'meeting.overlay', overlay: this.overlayWindow.getState() });
  }

  list(query?: string): MeetingRecord[] {
    return this.meetingStore.list(query);
  }

  get(id: string): MeetingDetail | null {
    return this.meetingStore.get(id);
  }

  listHomeSignals(limit = 10): import('../../shared/home-contracts').HomeSignalCard[] {
    const cutoffMs = Date.now() - 7 * 86_400_000;
    const meetings = this.meetingStore.list();
    const anonymousSpeakerRe = /^(?:说话人|发言人|参会人|speaker)\s*\d*$/i;
    const cards: import('../../shared/home-contracts').HomeSignalCard[] = [];
    for (const meeting of meetings) {
      if (cards.length >= limit) break;
      if (meeting.status !== 'completed' || !meeting.summary) continue;
      const updatedMs = Date.parse(meeting.ended_at || meeting.updated_at || meeting.created_at);
      if (!Number.isFinite(updatedMs) || updatedMs < cutoffMs) continue;
      const allItems = meeting.summary.action_items ?? [];
      for (let rawIdx = 0; rawIdx < allItems.length; rawIdx += 1) {
        if (cards.length >= limit) break;
        const item = allItems[rawIdx];
        if (!item || item.done || !item.text?.trim()) continue;
        const rawOwner = item.owner?.trim() ?? '';
        const ownerName = rawOwner && !anonymousSpeakerRe.test(rawOwner) ? rawOwner : undefined;
        const title = item.text.trim().slice(0, 120);
        const signalId = `meeting:${meeting.id}:action:${rawIdx}`;
        cards.push({
          id: signalId,
          source_kind: 'meeting',
          signal_key: 'meeting_action',
          mode: 'action_queue',
          severity: 'normal',
          title,
          summary: `来自面聊「${meeting.title}」的待办事项`,
          source_label: '面聊纪要',
          ...(ownerName ? { owner_name: ownerName } : {}),
          certainty: 'estimated',
          actions: [
            {
              id: 'delegate_assistant',
              label: '交给小黑跟进',
              kind: 'open_assistant',
              primary: true,
              payload: {
                signal_id: signalId,
                meeting_id: meeting.id,
                meeting_title: meeting.title,
                action_index: rawIdx,
                action_text: title,
                ...(ownerName ? { owner_name: ownerName } : {}),
              },
            },
            { id: 'complete_meeting_action', label: '已完成', kind: 'resolve' },
            { id: 'open_meeting', label: '前往面聊', kind: 'open_meeting' },
            { id: 'dismiss', label: '忽略', kind: 'dismiss' },
          ],
          deep_link: { target: 'meeting', meetingId: meeting.id },
          updated_at: meeting.ended_at || meeting.updated_at || meeting.created_at,
        });
      }
    }
    return cards;
  }

  completeHomeActionItem(signalId: string): boolean {
    const match = /^meeting:([^:]+):action:(\d+)$/.exec(signalId.trim());
    if (!match) return false;
    const meetingId = match[1]!;
    const actionIdx = Number.parseInt(match[2]!, 10);
    if (!Number.isInteger(actionIdx) || actionIdx < 0) return false;
    const detail = this.meetingStore.get(meetingId);
    const summary = detail?.meeting.summary;
    if (!summary || !Array.isArray(summary.action_items) || actionIdx >= summary.action_items.length) {
      return false;
    }
    const targetItem = summary.action_items[actionIdx];
    if (!targetItem) return false;
    if (targetItem.done) return true;
    const nextItems = summary.action_items.map((item, idx) =>
      idx === actionIdx ? { ...item, done: true } : item,
    );
    this.meetingStore.update(meetingId, {
      summary: {
        ...summary,
        action_items: nextItems,
      },
    });
    return true;
  }

  private defaultMeetingTitle(): string {
    const now = new Date();
    const hh = String(now.getHours()).padStart(2, '0');
    const mm = String(now.getMinutes()).padStart(2, '0');
    const isEnglish = this.deps.getLocale() === 'en-US';
    return isEnglish ? `Meeting ${hh}:${mm}` : `面聊记录 ${hh}:${mm}`;
  }

  async start(input: {
    source?: MeetingSource;
    title?: string;
    language?: MeetingLanguage;
    translation_language?: MeetingTranslationLanguage;
    keep_audio?: boolean;
    origin?: MeetingOrigin;
  }): Promise<MeetingDetail> {
    if (this.activeSession) {
      throw Object.assign(new Error('已有正在进行的面聊，请先结束或取消当前面聊。'), {
        code: 'meeting_already_active',
      });
    }
    const settings = this.deps.store.meetingSettings();
    let source: MeetingSource = input.source ?? settings.defaultSource;
    const language: MeetingLanguage = input.language ?? 'auto';
    const translationLanguage: MeetingTranslationLanguage = input.translation_language ?? '';
    const keepAudio = input.keep_audio ?? true;
    const origin: MeetingOrigin = input.origin ?? 'desktop';
    const title = input.title?.trim() || this.defaultMeetingTitle();

    void this.refreshVoiceprintDirectory().catch(() => undefined);

    const record = this.meetingStore.create({
      title,
      source,
      status: 'recording',
      language,
      translation_language: translationLanguage,
      keep_audio: keepAudio,
      origin,
    });

    this.activeMeetingId = record.id;
    this.partialText = '';
    this.partialSpeakerIndex = 1;
    this.audioLevel = 0;
    this.activeRecording = false;
    this.resetLiveWaveform();
    this.lowDiskWarning = false;
    this.speakerVoiceStats.clear();

    const recordingsRoot = join(this.deps.userDataPath, 'meetings', 'audio');
    const buildSession = (captureSource: MeetingSource) =>
      new MeetingTranscriptionSession(
        record.id,
        captureSource,
        language,
        keepAudio,
        {
          audioService: this.deps.audioService,
          creditBilling: this.deps.creditBilling,
          resolvePluginVersion: this.deps.resolveTranscriptionPluginVersion,
          recordingsRoot,
          onCharge: this.deps.onCharge,
        },
        {
          onTranscript: (evt) => {
            void this.handleTranscriptEvent(record.id, evt);
          },
          onStateChange: (state) => {
            this.transcriptionState = state;
            if (state === 'active' && this.activeMeetingId === record.id) {
              const current = this.meetingStore.getRecord(record.id);
              if (current?.error_message) {
                this.meetingStore.update(record.id, { error_message: null });
              }
            }
            if (this.activeMeetingId === record.id) {
              this.overlayWindow.updateState({ transcriptionState: state });
              this.broadcastOverlay();
            }
            this.broadcastLive();
          },
          onAudioLevel: (level) => {
            this.audioLevel = level;
            this.recordLiveWaveformSample(level);
            this.emit({ type: 'meeting.audio_level', meetingId: record.id, level });
            this.overlayWindow.pushAudioLevel(level);
          },
          onLowDisk: (warn) => {
            this.lowDiskWarning = warn;
            this.broadcastLive();
          },
          onVoiceSample: (sample) => {
            void this.handleVoiceSample(record.id, sample);
          },
          onError: (msg) => {
            if (this.activeMeetingId === record.id) {
              this.meetingStore.update(record.id, { error_message: msg });
              this.broadcastLive();
            }
          },
        },
      );

    let session = buildSession(source);
    this.activeSession = session;
    try {
      await session.start();
    } catch (err) {
      if (source !== 'microphone' && !input.source) {
        // Smooth fallback to microphone when system audio capture lacks permission or fails on launch.
        await session.cancel().catch(() => undefined);
        source = 'microphone';
        this.meetingStore.update(record.id, { source: 'microphone', error_message: null });
        session = buildSession('microphone');
        this.activeSession = session;
        try {
          await session.start();
        } catch (fallbackErr) {
          this.activeSession = null;
          this.activeMeetingId = null;
          this.activeRecording = false;
          this.resetLiveWaveform();
          this.meetingStore.update(record.id, {
            status: 'failed',
            error_message: fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr),
            ended_at: new Date().toISOString(),
          });
          this.broadcastListChanged();
          this.broadcastLive();
          throw fallbackErr;
        }
      } else {
        this.activeSession = null;
        this.activeMeetingId = null;
        this.activeRecording = false;
        this.resetLiveWaveform();
        this.meetingStore.update(record.id, {
          status: 'failed',
          error_message: err instanceof Error ? err.message : String(err),
          ended_at: new Date().toISOString(),
        });
        this.broadcastListChanged();
        this.broadcastLive();
        throw err;
      }
    }

    this.activeRecording = true;
    this.startDurationTicker();
    this.syncOverlayVisibility();
    this.broadcastListChanged();
    this.broadcastLive();
    return this.meetingStore.get(record.id)!;
  }

  private async handleTranscriptEvent(
    meetingId: string,
    evt: {
      text: string;
      isFinal: boolean;
      speakerIndex: number;
      trackHint: 'microphone' | 'system' | 'mixed';
      startMs: number;
      endMs: number;
    },
  ): Promise<void> {
    if (this.activeMeetingId !== meetingId) return;
    if (!evt.isFinal) {
      this.partialText = evt.text;
      this.partialSpeakerIndex = evt.speakerIndex;
      this.broadcastLive();
      return;
    }

    this.partialText = '';
    const record = this.meetingStore.getRecord(meetingId);
    if (!record) return;

    const existingMapping = this.meetingStore.getSpeakerMapping(meetingId, evt.speakerIndex);
    const currentUser = this.deps.getCurrentUser();
    let defaultName =
      this.deps.getLocale() === 'en-US' ? `Speaker ${evt.speakerIndex}` : `说话人 ${evt.speakerIndex}`;
    let defaultUserId: string | null = null;

    // Mixed-mode Gate 1 direct attribution for local microphone user.
    if (!existingMapping && evt.trackHint === 'microphone' && record.source === 'mixed' && currentUser) {
      defaultName = currentUser.displayName;
      defaultUserId = currentUser.id;
    }

    const segment = this.meetingStore.appendSegment({
      meeting_id: meetingId,
      speaker_index: evt.speakerIndex,
      speaker_name: existingMapping?.display_name ?? defaultName,
      speaker_user_id: existingMapping ? existingMapping.user_id : defaultUserId,
      start_ms: evt.startMs,
      end_ms: evt.endMs,
      text: evt.text,
      is_final: true,
    });

    this.broadcastLive();

    if (record.translation_language) {
      const translated = await translateMeetingSentence(
        segment.text,
        record.translation_language,
        this.deps.runAI,
      );
      if (translated) {
        this.meetingStore.updateSegmentTranslation(segment.id, translated);
        this.broadcastLive();
      }
    }
  }

  private async handleVoiceSample(
    meetingId: string,
    sample: { speakerIndex: number; track: 'microphone' | 'system'; samples: Float32Array; durationMs: number },
  ): Promise<void> {
    if (this.activeMeetingId !== meetingId) return;

    const existingMapping = this.meetingStore.getSpeakerMapping(meetingId, sample.speakerIndex);
    if (existingMapping?.user_id) return;

    const rms = computeFloat32Rms(sample.samples);
    const vector = await this.voiceprintExtractor.extractEmbedding(sample.samples);
    if (!vector) return;
    this.modelReady = true;

    const stats = this.speakerVoiceStats.get(sample.speakerIndex) ?? {
      vectors: [],
      speechMs: 0,
      rmsSumSq: 0,
      rmsCount: 0,
    };
    stats.vectors.push(vector);
    stats.speechMs += sample.durationMs;
    stats.rmsSumSq += rms * rms;
    stats.rmsCount += 1;
    this.speakerVoiceStats.set(sample.speakerIndex, stats);

    const centroid = averageVoiceprintCentroid(stats.vectors);
    if (!centroid) return;

    const avgRms = Math.sqrt(stats.rmsSumSq / Math.max(1, stats.rmsCount));
    const directory: OrgVoiceprintVector[] = [];
    const seenIds = new Set<string>();
    for (const v of this.orgDirectory?.voiceprints ?? []) {
      seenIds.add(v.user_id);
      directory.push({
        userId: v.user_id,
        displayName: v.display_name,
        avatarUrl: v.avatar_url,
        embedding: v.embedding,
      });
    }
    for (const local of this.meetingStore.listLocalVoiceprints()) {
      const id = local.userId || local.speakerKey;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      directory.push({
        userId: id,
        displayName: local.displayName,
        avatarUrl: null,
        embedding: local.embedding,
      });
    }
    const assigned = this.meetingStore.listAssignedUserIds(meetingId);

    const match = matchVoiceprintCandidate({
      centroid,
      speechDurationMs: stats.speechMs,
      rms: avgRms,
      directory,
      assignedUserIds: assigned,
    });
    if (!match) return;

    const created = this.meetingStore.upsertSuggestion({
      meeting_id: meetingId,
      speaker_index: sample.speakerIndex,
      candidate_user_id: match.userId,
      candidate_name: match.displayName,
      candidate_avatar: match.avatarUrl,
      similarity: match.similarity,
      margin: match.margin,
    });
    if (created) {
      this.broadcastLive();
    }
  }

  private async maybeEnrollSpeakerVoiceprint(
    _meetingId: string,
    speakerIndex: number,
    displayName: string,
    userId?: string | null,
  ): Promise<void> {
    if (!(await this.voiceprintExtractor.isReady())) return;
    const stats = this.speakerVoiceStats.get(speakerIndex);
    if (!stats || stats.vectors.length === 0 || stats.speechMs < 3_000) return;
    const centroid = averageVoiceprintCentroid(stats.vectors);
    if (!centroid) return;

    const cleanName = displayName.trim();
    const isRealCloudUser = Boolean(userId && !userId.startsWith('local:'));
    const speakerKey = isRealCloudUser ? `user:${userId}` : `local:${cleanName}`;
    this.meetingStore.upsertLocalVoiceprint({
      speakerKey,
      displayName: cleanName,
      userId: isRealCloudUser ? userId! : null,
      embedding: centroid,
    });
    this.broadcastLive();

    const me = this.deps.getCurrentUser();
    const orgId = this.deps.store.activeOrganizationId(me?.id);
    if (orgId && isRealCloudUser) {
      await this.cloudVoiceprints.upsertVoiceprint(orgId, userId!, centroid).catch(() => undefined);
      void this.refreshVoiceprintDirectory().catch(() => undefined);
    }
  }

  async importAudio(input: { filePath?: string; language?: MeetingLanguage }): Promise<MeetingDetail | null> {
    let filePath = input.filePath?.trim();
    if (!filePath) {
      const picked = await dialog.showOpenDialog({
        title: this.deps.getLocale() === 'en-US' ? 'Select Audio File' : '选择音频文件',
        properties: ['openFile'],
        filters: [
          { name: 'Audio', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'oga', 'opus', 'webm'] },
        ],
      });
      if (picked.canceled || !picked.filePaths[0]) return null;
      filePath = picked.filePaths[0];
    }

    const language: MeetingLanguage = input.language ?? 'auto';
    const baseName = filePath.split(/[/\\]/).pop() || 'Imported Audio';
    const title = baseName.replace(/\.[^.]+$/, '') || baseName;

    const record = this.meetingStore.create({
      title,
      source: 'microphone',
      status: 'recording',
      language,
      keep_audio: false,
      origin: 'import',
    });

    this.activeMeetingId = record.id;
    this.broadcastListChanged();
    this.broadcastLive();

    this.importAbortController?.abort();
    const ac = new AbortController();
    this.importAbortController = ac;

    try {
      await importAudioFileToMeeting({
        filePath,
        language,
        deps: {
          audioService: this.deps.audioService,
          creditBilling: this.deps.creditBilling,
          resolvePluginVersion: this.deps.resolveTranscriptionPluginVersion,
          recordingsRoot: join(this.deps.userDataPath, 'meetings', 'audio'),
          onCharge: this.deps.onCharge,
        },
        signal: ac.signal,
        onDurationResolved: (durationMs) => {
          this.meetingStore.update(record.id, { duration_ms: durationMs });
          this.broadcastLive();
        },
        onSegment: (seg) => {
          const isEn = this.deps.getLocale() === 'en-US';
          this.meetingStore.appendSegment({
            meeting_id: record.id,
            speaker_index: seg.speakerIndex,
            speaker_name: isEn ? `Speaker ${seg.speakerIndex}` : `说话人 ${seg.speakerIndex}`,
            start_ms: seg.startMs,
            end_ms: seg.endMs,
            text: seg.text,
            is_final: true,
          });
          this.broadcastLive();
        },
      });
      this.meetingStore.update(record.id, {
        status: 'completed',
        ended_at: new Date().toISOString(),
      });
      this.broadcastListChanged();
      this.broadcastLive();
      this.emitPluginLifecycleEvent('meeting.completed', this.meetingStore.get(record.id));
      await this.summarizeAfterComplete(record.id);
      return this.meetingStore.get(record.id);
    } catch (err) {
      this.meetingStore.update(record.id, {
        status: 'failed',
        error_message: err instanceof Error ? err.message : String(err),
        ended_at: new Date().toISOString(),
      });
      this.broadcastListChanged();
      this.broadcastLive();
      throw err;
    } finally {
      if (this.importAbortController === ac) this.importAbortController = null;
      if (this.activeMeetingId === record.id) {
        this.broadcastLive();
      }
    }
  }

  async pause(): Promise<MeetingLiveSnapshot> {
    if (this.activeSession && this.activeMeetingId) {
      this.activeRecording = false;
      this.livePeakBucketMax = 0;
      this.livePeakLastAt = 0;
      await this.activeSession.pause();
      this.meetingStore.update(this.activeMeetingId, {
        status: 'paused',
        duration_ms: this.activeSession.elapsedMs(),
      });
      this.syncOverlayVisibility();
      this.broadcastListChanged();
      this.broadcastLive();
    }
    return this.snapshot();
  }

  async resume(): Promise<MeetingLiveSnapshot> {
    if (this.activeSession && this.activeMeetingId) {
      await this.activeSession.resume();
      this.activeRecording = true;
      this.livePeakBucketMax = 0;
      this.livePeakLastAt = 0;
      this.meetingStore.update(this.activeMeetingId, { status: 'recording' });
      this.syncOverlayVisibility();
      this.broadcastListChanged();
      this.broadcastLive();
    }
    return this.snapshot();
  }

  async stop(): Promise<MeetingDetail | null> {
    const meetingId = this.activeMeetingId;
    const session = this.activeSession;
    if (!meetingId || !session) return null;

    this.activeRecording = false;
    this.stopDurationTicker();
    this.meetingStore.update(meetingId, { status: 'stopping' });
    this.syncOverlayVisibility();
    this.broadcastLive();

    const { audioFilePath, durationMs } = await session.stop();
    this.activeSession = null;
    this.partialText = '';
    this.audioLevel = 0;
    this.resetLiveWaveform();
    this.transcriptionState = 'idle';

    this.meetingStore.update(meetingId, {
      status: 'completed',
      audio_file_path: audioFilePath,
      duration_ms: durationMs,
      ended_at: new Date().toISOString(),
    });
    this.syncOverlayVisibility();
    this.broadcastListChanged();
    this.broadcastLive();
    this.emitPluginLifecycleEvent('meeting.completed', this.meetingStore.get(meetingId));

    void this.summarizeAfterComplete(meetingId);
    return this.meetingStore.get(meetingId);
  }

  private async summarizeAfterComplete(meetingId: string): Promise<void> {
    const detail = this.meetingStore.get(meetingId);
    if (!detail) return;
    const hasContent = detail.segments.length > 0;
    if (hasContent && !detail.meeting.summary) {
      await this.summarize(meetingId).catch(() => undefined);
    }
  }

  async cancel(): Promise<{ ok: true }> {
    const meetingId = this.activeMeetingId;
    this.stopDurationTicker();
    this.importAbortController?.abort();
    if (this.activeSession) {
      await this.activeSession.cancel().catch(() => undefined);
      this.activeSession = null;
    }
    this.activeMeetingId = null;
    this.activeRecording = false;
    this.partialText = '';
    this.audioLevel = 0;
    this.resetLiveWaveform();
    this.transcriptionState = 'idle';
    if (meetingId) {
      this.meetingStore.delete(meetingId);
      await rm(join(this.deps.userDataPath, 'meetings', 'audio', meetingId), { recursive: true, force: true }).catch(
        () => undefined,
      );
    }
    this.syncOverlayVisibility();
    this.broadcastListChanged();
    this.broadcastLive();
    return { ok: true };
  }

  async switchSource(source: MeetingSource): Promise<MeetingLiveSnapshot> {
    await this.deps.store.setMeetingSettings({ defaultSource: source });
    if (this.activeSession && this.activeMeetingId) {
      await this.activeSession.switchSource(source);
      this.meetingStore.update(this.activeMeetingId, { source });
      this.syncOverlayVisibility();
    }
    this.broadcastLive();
    return this.snapshot();
  }

  async update(input: {
    id: string;
    title?: string;
    language?: MeetingLanguage;
    translation_language?: MeetingTranslationLanguage;
    keep_audio?: boolean;
    summary?: MeetingSummary | null;
  }): Promise<MeetingDetail | null> {
    const existing = this.meetingStore.getRecord(input.id);
    if (!existing) return null;

    if (this.activeMeetingId === input.id && this.activeSession) {
      if (input.language !== undefined && input.language !== existing.language) {
        await this.activeSession.updateLanguage(input.language);
      }
      if (input.keep_audio !== undefined && input.keep_audio !== existing.keep_audio) {
        await this.activeSession.setKeepAudio(input.keep_audio);
      }
    }

    this.meetingStore.update(input.id, {
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.language !== undefined ? { language: input.language } : {}),
      ...(input.translation_language !== undefined ? { translation_language: input.translation_language } : {}),
      ...(input.keep_audio !== undefined ? { keep_audio: input.keep_audio } : {}),
      ...(input.summary !== undefined ? { summary: input.summary } : {}),
    });

    if (this.activeMeetingId === input.id) {
      this.syncOverlayVisibility();
      this.broadcastLive();
    }
    this.broadcastListChanged();
    return this.meetingStore.get(input.id);
  }

  async delete(id: string): Promise<{ ok: true }> {
    if (this.activeMeetingId === id && this.activeSession) {
      return await this.cancel();
    }
    this.meetingStore.delete(id);
    await rm(join(this.deps.userDataPath, 'meetings', 'audio', id), { recursive: true, force: true }).catch(
      () => undefined,
    );
    if (this.activeMeetingId === id) {
      this.activeMeetingId = null;
    }
    this.broadcastListChanged();
    this.broadcastLive();
    return { ok: true };
  }

  async renameSpeaker(input: {
    meetingId: string;
    speakerIndex: number;
    displayName: string;
    userId?: string | null;
  }): Promise<MeetingDetail | null> {
    this.meetingStore.renameSpeaker(input.meetingId, input.speakerIndex, input.displayName, input.userId);
    void this.maybeEnrollSpeakerVoiceprint(input.meetingId, input.speakerIndex, input.displayName, input.userId);
    if (this.activeMeetingId === input.meetingId) {
      this.broadcastLive();
    }
    return this.meetingStore.get(input.meetingId);
  }

  async respondSuggestion(input: {
    meetingId: string;
    speakerIndex: number;
    candidateUserId: string;
    action: 'accept' | 'dismiss';
  }): Promise<MeetingDetail | null> {
    const res = this.meetingStore.respondSuggestion(
      input.meetingId,
      input.speakerIndex,
      input.candidateUserId,
      input.action,
    );
    if (res?.accepted) {
      void this.maybeEnrollSpeakerVoiceprint(
        input.meetingId,
        input.speakerIndex,
        res.candidateName,
        input.candidateUserId,
      );
    }
    if (this.activeMeetingId === input.meetingId) {
      this.broadcastLive();
    }
    return this.meetingStore.get(input.meetingId);
  }

  async summarize(id: string): Promise<MeetingDetail | null> {
    const detail = this.meetingStore.get(id);
    if (!detail) return null;
    this.summarizingIds.add(id);
    const previousStatus = detail.meeting.status;
    this.meetingStore.update(id, {
      ...(previousStatus === 'completed' ? { status: 'summarizing' } : {}),
      error_message: null,
    });
    this.broadcastLive();
    try {
      const summary = await generateMeetingSummary(detail, this.deps.runAI, this.deps.getLocale());
      this.meetingStore.update(id, {
        summary,
        status: previousStatus === 'recording' || previousStatus === 'paused' ? previousStatus : 'completed',
        error_message: null,
      });
      this.broadcastListChanged();
      this.broadcastLive();
      const updated = this.meetingStore.get(id);
      this.emitPluginLifecycleEvent('meeting.summarized', updated);
      return updated;
    } catch (err) {
      this.meetingStore.update(id, {
        status: previousStatus === 'recording' || previousStatus === 'paused' ? previousStatus : 'completed',
        error_message: err instanceof Error ? err.message : String(err),
      });
      this.broadcastListChanged();
      this.broadcastLive();
      throw err;
    } finally {
      this.summarizingIds.delete(id);
      this.broadcastLive();
    }
  }

  async updateSettings(patch: Partial<MeetingSettings>): Promise<MeetingSettings> {
    const updated = await this.deps.store.setMeetingSettings(patch);
    this.broadcastLive();
    return updated;
  }

  async exportToPlugin(meetingId: string, targetKey: string): Promise<MeetingDetail | null> {
    const detail = this.meetingStore.get(meetingId);
    if (!detail) return null;
    const target = this.listExporters().find((candidate) => candidate.target_key === targetKey);
    if (!target || !this.deps.invokeExporter) {
      throw Object.assign(new Error('所选的转存插件当前不可用。'), {
        code: 'meeting_exporter_unavailable',
      });
    }
    const previousExport = detail.meeting.exports.find((item) => item.target_key === targetKey) ?? null;
    const payload = buildMeetingExportPayload(detail, previousExport);
    try {
      const result = (await this.deps.invokeExporter(target, payload)) ?? {};
      const label =
        typeof result.label === 'string' && result.label.trim() ? result.label.trim() : target.label;
      const externalId =
        typeof result.external_id === 'string' && result.external_id.trim() ? result.external_id.trim() : null;
      const externalUrl =
        typeof result.external_url === 'string' && result.external_url.trim() ? result.external_url.trim() : null;
      const localPath =
        typeof result.local_path === 'string' && result.local_path.trim() ? result.local_path.trim() : null;
      this.meetingStore.upsertExport({
        meeting_id: meetingId,
        target_key: target.target_key,
        provider_plugin_id: target.provider_plugin_id,
        capability: target.capability,
        method: target.method,
        target_label: label,
        status: 'succeeded',
        external_id: externalId,
        external_url: externalUrl,
        local_path: localPath,
        error_message: null,
      });
      await this.deps.store.setMeetingSettings({ preferredExportTarget: target.target_key });
      this.broadcastListChanged();
      this.broadcastLive();
      return this.meetingStore.get(meetingId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.meetingStore.upsertExport({
        meeting_id: meetingId,
        target_key: target.target_key,
        provider_plugin_id: target.provider_plugin_id,
        capability: target.capability,
        method: target.method,
        target_label: target.label,
        status: 'failed',
        external_id: previousExport?.external_id ?? null,
        external_url: previousExport?.external_url ?? null,
        local_path: previousExport?.local_path ?? null,
        error_message: message,
      });
      this.broadcastListChanged();
      this.broadcastLive();
      throw error;
    }
  }

  async exportMarkdownFile(meetingId: string): Promise<{ filePath: string } | null> {
    const detail = this.meetingStore.get(meetingId);
    if (!detail) return null;
    const isEn = this.deps.getLocale() === 'en-US';
    const picked = await dialog.showSaveDialog({
      title: isEn ? 'Export Meeting Markdown' : '导出面聊 Markdown',
      defaultPath: defaultMeetingExportFilename(detail),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (picked.canceled || !picked.filePath) return null;
    const targetPath = picked.filePath;
    const markdown = buildMeetingMarkdown(detail);
    const tmpPath = `${targetPath}.${randomUUID()}.tmp`;
    await writeFile(tmpPath, markdown, 'utf8');
    await rename(tmpPath, targetPath);
    this.meetingStore.upsertExport({
      meeting_id: meetingId,
      target_key: 'markdown',
      provider_plugin_id: 'builtin',
      capability: 'markdown',
      method: 'file',
      target_label: 'Markdown',
      status: 'succeeded',
      external_id: null,
      external_url: null,
      local_path: targetPath,
      error_message: null,
    });
    await this.deps.store.setMeetingSettings({ preferredExportTarget: 'markdown' });
    this.broadcastListChanged();
    this.broadcastLive();
    return { filePath: targetPath };
  }

  async openExternalUrl(rawUrl: string): Promise<{ ok: true }> {
    const value = rawUrl.trim();
    if (!value || value.length > 16384 || /[\u0000-\u0020\u007f]/.test(value)) {
      throw Object.assign(new Error('目标链接格式无效。'), { code: 'meeting_external_url_invalid' });
    }
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      throw Object.assign(new Error('目标链接格式无效。'), { code: 'meeting_external_url_invalid' });
    }
    if (!ALLOWED_EXTERNAL_PROTOCOLS.has(parsed.protocol) || parsed.username || parsed.password) {
      throw Object.assign(new Error('不支持打开该协议的目标链接。'), { code: 'meeting_external_url_denied' });
    }
    await shell.openExternal(parsed.href);
    return { ok: true };
  }

  async revealFile(filePath: string): Promise<{ ok: true }> {
    shell.showItemInFolder(filePath);
    return { ok: true };
  }

  async readAudio(id: string): Promise<{ dataUrl: string } | null> {
    const record = this.meetingStore.getRecord(id);
    if (!record?.audio_file_path) return null;
    const dataUrl = await readMeetingAudioDataUrl(record.audio_file_path);
    return dataUrl ? { dataUrl } : null;
  }

  async deleteOwnVoiceprint(): Promise<MeetingVoiceprintState> {
    this.meetingStore.clearLocalVoiceprints();
    const me = this.deps.getCurrentUser();
    const orgId = this.deps.store.activeOrganizationId(me?.id);
    if (orgId) {
      await this.cloudVoiceprints.deleteOwnVoiceprint(orgId).catch(() => undefined);
    }
    return await this.refreshVoiceprintDirectory();
  }

  setOverlayMode(mode: MeetingOverlayMode): MeetingOverlayState {
    const next = this.overlayWindow.setMode(mode);
    this.broadcastOverlay();
    this.broadcastLive();
    return next;
  }

  showOverlayReadyPrompt(): void {
    if (this.activeSession) {
      this.syncOverlayVisibility();
      return;
    }
    this.overlayWindow.updateState({
      visible: true,
      readyPrompt: true,
      ...this.resolveAppearance(),
      status: 'idle',
      transcriptionState: 'idle',
      title: this.deps.getLocale() === 'en-US' ? 'Ready for Meeting' : '准备面聊',
    });
    this.broadcastOverlay();
  }

  dismissOverlayReadyPrompt(): void {
    if (this.activeSession) return;
    this.overlayWindow.updateState({ visible: false, readyPrompt: false });
    this.broadcastOverlay();
  }

  showMainWindow(): void {
    this.deps.onRequestMainWindowFocus?.();
    this.deps.onNavigateToMeeting?.();
    this.syncOverlayVisibility();
  }

  /**
   * Handles authorized local HTTP gateway calls:
   * - POST /v1/meeting/start (direct start without stealing focus + show overlay)
   * - GET /v1/meeting/status
   * - Legacy /v1/plugins/com.motusai.seed.recording/* compatibility shim
   */
  async handleGatewayRequest(input: {
    scope: 'meeting' | 'legacy-recording';
    method: string;
    path: string;
    body?: Record<string, unknown>;
  }): Promise<{ status: number; body: Record<string, unknown> }> {
    const method = input.method.toUpperCase();
    const path = input.path;
    const payload = input.body ?? {};

    if (input.scope === 'meeting') {
      if (method === 'GET' && path === '/status') {
        const snap = this.snapshot();
        return {
          status: 200,
          body: {
            active: Boolean(snap.activeMeeting && ['recording', 'paused'].includes(snap.activeMeeting.meeting.status)),
            meeting: snap.activeMeeting?.meeting ?? null,
            transcription_state: snap.transcriptionState,
          },
        };
      }
      if (method === 'POST' && path === '/start') {
        const active = this.activeMeetingId ? this.meetingStore.get(this.activeMeetingId) : null;
        if (active && ['recording', 'paused'].includes(active.meeting.status)) {
          this.overlayWindow.updateState({
            visible: !this.isMainWindowForeground(),
            readyPrompt: false,
            ...this.resolveAppearance(),
            meetingId: active.meeting.id,
            title: active.meeting.title,
            status: active.meeting.status,
            transcriptionState: this.transcriptionState,
            source: active.meeting.source,
            durationMs: this.activeSession?.elapsedMs() ?? active.meeting.duration_ms,
            audioLevel: this.audioLevel,
          });
          this.broadcastOverlay();
          return { status: 200, body: { ok: true, already_active: true, meeting: active.meeting } };
        }
        const source =
          payload.source === 'microphone' || payload.source === 'system' || payload.source === 'mixed'
            ? payload.source
            : undefined;
        const title = typeof payload.title === 'string' ? payload.title : undefined;
        const language =
          payload.language === 'zh' || payload.language === 'en' ? payload.language : ('auto' as MeetingLanguage);
        const detail = await this.start({
          ...(source ? { source } : {}),
          title,
          language,
          origin: 'obsidian',
        });
        this.overlayWindow.updateState({
          visible: !this.isMainWindowForeground(),
          readyPrompt: false,
          ...this.resolveAppearance(),
          meetingId: detail.meeting.id,
          title: detail.meeting.title,
          status: detail.meeting.status,
          transcriptionState: this.transcriptionState,
          source: detail.meeting.source,
          durationMs: detail.meeting.duration_ms,
          audioLevel: 0,
        });
        this.broadcastOverlay();
        return { status: 200, body: { ok: true, meeting: detail.meeting } };
      }
      if (method === 'POST' && path === '/stop') {
        const detail = await this.stop();
        return { status: 200, body: { ok: true, meeting: detail?.meeting ?? null } };
      }
      return { status: 404, body: { code: 'not_found', message: 'Meeting route was not found.' } };
    }

    // Legacy com.motusai.seed.recording compatibility shim
    if (method === 'GET' && path === '/status') {
      const snap = this.snapshot();
      const active = snap.activeMeeting;
      return {
        status: 200,
        body: {
          state: active ? active.meeting.status : 'idle',
          session_id: active?.meeting.id ?? null,
          duration_ms: active?.meeting.duration_ms ?? 0,
          source: active?.meeting.source ?? 'microphone',
          transcript: active ? active.segments.map((s) => `${s.speaker_name}: ${s.text}`).join('\n') : '',
          partial_text: snap.partialText,
        },
      };
    }
    if (method === 'POST' && path === '/start') {
      const source =
        payload.source === 'system' || payload.source === 'mixed' ? payload.source : ('microphone' as MeetingSource);
      const detail = await this.start({ source, origin: 'obsidian' });
      return {
        status: 200,
        body: { session_id: detail.meeting.id, state: detail.meeting.status },
      };
    }
    if (method === 'POST' && path === '/pause') {
      await this.pause();
      return { status: 200, body: { state: 'paused' } };
    }
    if (method === 'POST' && path === '/resume') {
      await this.resume();
      return { status: 200, body: { state: 'recording' } };
    }
    if (method === 'POST' && path === '/stop') {
      const detail = await this.stop();
      return {
        status: 200,
        body: {
          session_id: detail?.meeting.id ?? null,
          state: 'completed',
          transcript: detail ? detail.segments.map((s) => `${s.speaker_name}: ${s.text}`).join('\n') : '',
          obsidian_note_path:
            detail?.meeting.exports.find(
              (item) => item.status === 'succeeded' && item.provider_plugin_id !== 'builtin' && item.local_path,
            )?.local_path ?? null,
        },
      };
    }
    if (method === 'POST' && path === '/cancel') {
      await this.cancel();
      return { status: 200, body: { ok: true } };
    }
    if (method === 'GET' && path === '/sessions') {
      return { status: 200, body: { sessions: this.list() } };
    }
    return { status: 404, body: { code: 'not_found', message: 'Legacy recording route was not found.' } };
  }
}
