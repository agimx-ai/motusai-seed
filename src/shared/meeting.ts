export type MeetingSource = 'microphone' | 'system' | 'mixed';
export type MeetingStatus = 'idle' | 'recording' | 'paused' | 'stopping' | 'summarizing' | 'completed' | 'failed';
export type MeetingLanguage = 'auto' | 'zh' | 'en';
export type MeetingTranslationLanguage = '' | 'en' | 'zh' | 'ja' | 'ko' | 'fr' | 'de' | 'es';
export type MeetingOrigin = 'desktop' | 'obsidian' | 'import' | 'agent';

export type MeetingSummaryTopicItem = {
  label: string;
  detail: string;
  segment_ids?: string[];
};

export type MeetingSummaryTopic = {
  heading: string;
  items: MeetingSummaryTopicItem[];
};

export type MeetingActionItem = {
  text: string;
  owner?: string;
  done?: boolean;
};

export type MeetingSummary = {
  title: string;
  overview: string;
  topics: MeetingSummaryTopic[];
  action_items: MeetingActionItem[];
  generated_at: string;
};

export type MeetingSegment = {
  id: string;
  meeting_id: string;
  seq: number;
  speaker_index: number;
  speaker_user_id: string | null;
  speaker_name: string;
  start_ms: number;
  end_ms: number;
  text: string;
  translated_text: string | null;
  is_final: boolean;
};

export type MeetingSpeakerSuggestion = {
  meeting_id: string;
  speaker_index: number;
  candidate_user_id: string;
  candidate_name: string;
  candidate_avatar: string | null;
  similarity: number;
  margin: number;
  status: 'pending' | 'accepted' | 'dismissed';
};

export type MeetingExporterTarget = {
  target_key: string;
  provider_plugin_id: string;
  provider_name: string;
  provider_icon_data_url?: string;
  provider_icon_dark_data_url?: string;
  capability: string;
  method: string;
  label: string;
  description?: string;
  supports_auto: boolean;
};

export type MeetingExportRecord = {
  meeting_id: string;
  target_key: string;
  provider_plugin_id: string;
  capability: string;
  method: string;
  target_label: string;
  status: 'succeeded' | 'failed';
  external_id: string | null;
  external_url: string | null;
  local_path: string | null;
  error_message: string | null;
  exported_at: string;
};

export type MeetingExportPayload = {
  meeting_id: string;
  title: string;
  source: MeetingSource;
  language: MeetingLanguage;
  translation_language: MeetingTranslationLanguage;
  duration_ms: number;
  created_at: string;
  updated_at: string;
  ended_at: string | null;
  audio_file_path: string | null;
  summary: MeetingSummary | null;
  segments: MeetingSegment[];
  markdown: string;
  previous_export?: MeetingExportRecord;
};

export type MeetingExportResult = {
  label?: string;
  external_id?: string | null;
  external_url?: string | null;
  local_path?: string | null;
  message?: string;
};

export type MeetingRecord = {
  id: string;
  title: string;
  source: MeetingSource;
  status: MeetingStatus;
  language: MeetingLanguage;
  translation_language: MeetingTranslationLanguage;
  keep_audio: boolean;
  origin: MeetingOrigin;
  audio_file_path: string | null;
  duration_ms: number;
  summary: MeetingSummary | null;
  exports: MeetingExportRecord[];
  error_message: string | null;
  created_at: string;
  updated_at: string;
  ended_at: string | null;
};

export type MeetingDetail = {
  meeting: MeetingRecord;
  segments: MeetingSegment[];
  suggestions: MeetingSpeakerSuggestion[];
};

export type MeetingOverlayPosition = {
  x: number;
  y: number;
  dockSide: 'left' | 'right';
};

export type MeetingSettings = {
  preferredExportTarget: string;
  defaultSource: MeetingSource;
  overlayPosition?: MeetingOverlayPosition | null;
};

export type OrgVoiceprintMember = {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
  has_voiceprint: boolean;
};

export type MeetingVoiceprintState = {
  ready: boolean;
  localCount: number;
  members: OrgVoiceprintMember[];
  hasOwnVoiceprint: boolean;
};

export type MeetingOverlayMode = 'pill' | 'ball';
export type MeetingTranscriptionState = 'idle' | 'connecting' | 'active' | 'reconnecting' | 'unavailable';
export type MeetingOverlayVisualState = 'recording' | 'paused' | 'reconnecting' | 'disconnected';

export function resolveMeetingOverlayVisualState(
  status: MeetingStatus,
  transcriptionState: MeetingTranscriptionState,
): MeetingOverlayVisualState {
  if (status === 'paused') return 'paused';
  if (status === 'recording') {
    if (transcriptionState === 'unavailable') return 'disconnected';
    if (transcriptionState === 'reconnecting') return 'reconnecting';
  }
  return 'recording';
}

export type MeetingOverlayState = {
  visible: boolean;
  mode: MeetingOverlayMode;
  dockSide: 'left' | 'right';
  theme: 'light' | 'dark';
  locale: 'zh-CN' | 'en-US';
  meetingId: string | null;
  title: string;
  status: MeetingStatus;
  transcriptionState: MeetingTranscriptionState;
  source: MeetingSource;
  durationMs: number;
  audioLevel: number;
  readyPrompt: boolean;
};

export type MeetingLiveSnapshot = {
  activeMeeting: MeetingDetail | null;
  partialText: string;
  partialSpeakerIndex: number;
  audioLevel: number;
  waveformPeaks: number[];
  transcriptionState: MeetingTranscriptionState;
  lowDiskWarning: boolean;
  summarizing: boolean;
  overlay: MeetingOverlayState;
  settings: MeetingSettings;
  exporters: MeetingExporterTarget[];
  voiceprint: MeetingVoiceprintState;
};

export type MeetingEvent =
  | { type: 'meeting.live'; snapshot: MeetingLiveSnapshot }
  | { type: 'meeting.audio_level'; meetingId: string; level: number }
  | { type: 'meeting.list.changed' }
  | { type: 'meeting.overlay'; overlay: MeetingOverlayState };
