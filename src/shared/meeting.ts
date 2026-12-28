export type MeetingSource = 'microphone' | 'system' | 'mixed';
export type MeetingStatus = 'idle' | 'recording' | 'paused' | 'stopping' | 'summarizing' | 'completed' | 'failed';
export type MeetingLanguage = 'auto' | 'zh' | 'en';
export type MeetingTranslationLanguage = '' | 'en' | 'zh' | 'ja' | 'ko' | 'fr' | 'de' | 'es';
export type MeetingOrigin = 'desktop' | 'obsidian' | 'import' | 'agent';

const DEFAULT_MEETING_TITLE_PATTERNS = [
  /^面聊记录(?:\s+(?:(?:今天|昨天|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}-\d{1,2})(?:\s+周[日一二三四五六])?\s+)?\d{1,2}:\d{2})?$/,
  /^Meeting(?:\s+(?:(?:Today|Yesterday|\d{4}-\d{1,2}-\d{1,2}|\d{1,2}-\d{1,2})(?:\s+(?:Sun|Mon|Tue|Wed|Thu|Fri|Sat))?\s+)?\d{1,2}:\d{2})?$/i,
  /^未命名面聊$/,
  /^Untitled(?:\s+Meeting)?$/i,
];

export function isDefaultMeetingTitle(title: string | null | undefined): boolean {
  const trimmed = typeof title === 'string' ? title.trim() : '';
  if (!trimmed) return true;
  return DEFAULT_MEETING_TITLE_PATTERNS.some((pattern) => pattern.test(trimmed));
}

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

export type MeetingCloudProvider = 'edge' | 'cloud';
export type MeetingContentScope = 'summary_only' | 'summary_and_transcript';
export type MeetingShareTargetType = 'user' | 'department' | 'org';
export type MeetingSnapshotAccessMode = 'public' | 'passcode';

export type MeetingCloudBinding = {
  provider: MeetingCloudProvider;
  provider_plugin_id?: string | null;
  remote_id: string;
  content_scope: MeetingContentScope;
  content_version: number;
  content_hash: string;
  web_url?: string | null;
  published_at: string;
  is_actively_shared?: boolean;
};

export type MeetingCloudStatus = {
  available: boolean;
  provider: MeetingCloudProvider | null;
  providerPluginId?: string | null;
  providerName?: string | null;
  connected: boolean;
  edgeUnsupported?: boolean;
  probeError?: string | null;
  hasOrg: boolean;
  organizationName?: string | null;
  webOrigin?: string | null;
  remoteMissing?: boolean;
  hasLocalChanges?: boolean;
  remoteVersion?: number | null;
  shareCount?: number;
  activeSnapshotCount?: number;
  webUrl?: string | null;
};

export type SharedMeetingSummary = {
  id: string;
  provider: MeetingCloudProvider;
  provider_plugin_id?: string | null;
  local_meeting_id: string;
  title: string;
  source: string;
  duration_ms: number;
  content_scope: MeetingContentScope;
  content_version: number;
  content_hash: string;
  owner_user_id: string;
  owner_display_name: string;
  owner_username: string;
  role: 'owner' | 'shared';
  share_count: number;
  web_snapshots_enabled: boolean;
  web_url?: string | null;
  meeting_created_at: string | null;
  created_at: string;
  updated_at: string;
};

export type SharedMeetingDetail = SharedMeetingSummary & {
  summary: MeetingSummary | null;
  segments: MeetingSegment[];
  markdown: string;
};

export type MeetingShareRule = {
  id: string;
  target_type: MeetingShareTargetType;
  target_value: string;
  target_display_name?: string;
  target_username?: string;
  target_department?: string;
  created_at?: string;
};

export type MeetingWebSnapshot = {
  id: string;
  meeting_id: string;
  title: string;
  content_scope: MeetingContentScope;
  size_bytes: number;
  access_mode: MeetingSnapshotAccessMode;
  passcode: string | null;
  expires_at: string | null;
  expired: boolean;
  view_count: number;
  created_at: string;
  share_path: string;
  share_url?: string | null;
};

export type CloudMeetingNotification = {
  id: string;
  meeting_id: string;
  kind: 'meeting_shared';
  title: string;
  body: string;
  actor_display_name: string;
  read_at: string | null;
  created_at: string;
};

export type MeetingOrgDirectoryMember = {
  id: string;
  username: string;
  display_name: string;
  department: string;
  role: string;
  is_self?: boolean;
};

export type MeetingOrgDirectory = {
  organization_name: string;
  current_user_id: string;
  departments: Array<{
    id?: string;
    name: string;
    full_path?: string;
    parent_id?: string | null;
    member_count?: number;
    members: MeetingOrgDirectoryMember[];
  }>;
  unassigned_members: MeetingOrgDirectoryMember[];
};

export type MeetingCloudOperation =
  | { type: 'status'; localMeetingId?: string }
  | {
      type: 'publish';
      localMeetingId: string;
      contentScope: MeetingContentScope;
      recreate?: boolean;
    }
  | { type: 'unpublish'; localMeetingId: string }
  | { type: 'unbind'; localMeetingId: string }
  | {
      type: 'directory';
      provider?: MeetingCloudProvider;
      providerPluginId?: string | null;
    }
  | { type: 'shares.list'; localMeetingId: string }
  | {
      type: 'shares.sync';
      localMeetingId: string;
      targets: Array<{ target_type: MeetingShareTargetType; target_value: string }>;
    }
  | { type: 'shares.delete'; localMeetingId: string; shareId: string }
  | { type: 'snapshots.list'; localMeetingId: string }
  | { type: 'snapshots.set_enabled'; localMeetingId: string; enabled: boolean }
  | {
      type: 'snapshots.create';
      localMeetingId: string;
      accessMode: MeetingSnapshotAccessMode;
      passcode?: string;
      expiresInDays?: number | null;
      contentScope?: MeetingContentScope;
    }
  | { type: 'snapshots.revoke'; localMeetingId: string; snapshotId: string }
  | { type: 'shared.list' }
  | {
      type: 'shared.get';
      provider: MeetingCloudProvider;
      remoteId: string;
      providerPluginId?: string | null;
    }
  | {
      type: 'shared.save_local';
      provider: MeetingCloudProvider;
      remoteId: string;
      providerPluginId?: string | null;
    }
  | { type: 'notifications.list'; limit?: number }
  | { type: 'notifications.mark_read'; id?: string };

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
  cloud?: MeetingCloudBinding | null;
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
  | { type: 'meeting.shared.changed' }
  | { type: 'meeting.overlay'; overlay: MeetingOverlayState };
