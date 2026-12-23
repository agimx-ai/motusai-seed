import type { CapabilityDefinition, SeedInvocation, TranslationMessages } from '@motus-ai/seed-sdk';
import { BUILTIN_RECORDING_PLUGIN_ID } from '../../shared/builtin-capabilities';

export type BuiltinRecordingBridge = {
  handleCapabilityInvoke(
    method: string,
    args: Record<string, unknown>,
    callerPluginId?: string,
  ): Promise<unknown>;
};

const meetingLifecycleEventSchema: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  required: [
    'meeting_id',
    'title',
    'status',
    'source',
    'duration_ms',
    'has_summary',
    'segment_count',
    'created_at',
    'ended_at',
  ],
  properties: {
    meeting_id: { type: 'string' },
    title: { type: 'string' },
    status: { type: 'string' },
    source: { type: 'string', enum: ['microphone', 'system', 'mixed'] },
    duration_ms: { type: 'integer', minimum: 0 },
    has_summary: { type: 'boolean' },
    segment_count: { type: 'integer', minimum: 0 },
    created_at: { type: 'string' },
    ended_at: { type: ['string', 'null'] },
  },
};

export const builtinRecordingCapability: CapabilityDefinition = {
  id: 'recording',
  version: 1,
  exposure: 'plugin',
  descriptionKey: 'capabilities.recording.description',
  events: [
    {
      name: 'meeting.completed',
      version: 1,
      dataSchema: meetingLifecycleEventSchema,
    },
    {
      name: 'meeting.summarized',
      version: 1,
      dataSchema: meetingLifecycleEventSchema,
    },
  ],
  methods: [
    {
      name: 'status',
      annotations: { 'agent.tool': true },
      displayNameKey: 'capabilities.recording.methods.status.display_name',
      descriptionKey: 'capabilities.recording.methods.status.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: { type: 'object', additionalProperties: true },
    },
    {
      name: 'start',
      annotations: { 'agent.tool': true },
      displayNameKey: 'capabilities.recording.methods.start.display_name',
      descriptionKey: 'capabilities.recording.methods.start.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'control',
      inputSchema: {
        type: 'object',
        properties: {
          source: { type: 'string', enum: ['microphone', 'system', 'mixed'] },
          title: { type: 'string' },
          language: { type: 'string', enum: ['auto', 'zh', 'en'] },
        },
        additionalProperties: false,
      },
      outputSchema: { type: 'object', additionalProperties: true },
    },
    {
      name: 'pause',
      annotations: { 'agent.tool': true },
      displayNameKey: 'capabilities.recording.methods.pause.display_name',
      descriptionKey: 'capabilities.recording.methods.pause.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'control',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: { type: 'object', additionalProperties: true },
    },
    {
      name: 'resume',
      annotations: { 'agent.tool': true },
      displayNameKey: 'capabilities.recording.methods.resume.display_name',
      descriptionKey: 'capabilities.recording.methods.resume.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'control',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: { type: 'object', additionalProperties: true },
    },
    {
      name: 'stop',
      annotations: { 'agent.tool': true },
      displayNameKey: 'capabilities.recording.methods.stop.display_name',
      descriptionKey: 'capabilities.recording.methods.stop.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'control',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: { type: 'object', additionalProperties: true },
    },
    {
      name: 'cancel',
      annotations: { 'agent.tool': true },
      displayNameKey: 'capabilities.recording.methods.cancel.display_name',
      descriptionKey: 'capabilities.recording.methods.cancel.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'control',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: { type: 'object', additionalProperties: true },
    },
    {
      name: 'switch_source',
      annotations: { 'agent.tool': true },
      displayNameKey: 'capabilities.recording.methods.switch_source.display_name',
      descriptionKey: 'capabilities.recording.methods.switch_source.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'control',
      inputSchema: {
        type: 'object',
        properties: {
          source: { type: 'string', enum: ['microphone', 'system', 'mixed'] },
        },
        required: ['source'],
        additionalProperties: false,
      },
      outputSchema: { type: 'object', additionalProperties: true },
    },
    {
      name: 'list',
      annotations: { 'agent.tool': true },
      displayNameKey: 'capabilities.recording.methods.list.display_name',
      descriptionKey: 'capabilities.recording.methods.list.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string' } },
        additionalProperties: false,
      },
      outputSchema: { type: 'object', additionalProperties: true },
    },
    {
      name: 'get',
      annotations: { 'agent.tool': true },
      displayNameKey: 'capabilities.recording.methods.get.display_name',
      descriptionKey: 'capabilities.recording.methods.get.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: { meeting_id: { type: 'string', minLength: 1 } },
        required: ['meeting_id'],
        additionalProperties: false,
      },
      outputSchema: { type: 'object', additionalProperties: true },
    },
    {
      name: 'record_export',
      displayNameKey: 'capabilities.recording.methods.record_export.display_name',
      descriptionKey: 'capabilities.recording.methods.record_export.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'write',
      inputSchema: {
        type: 'object',
        properties: {
          meeting_id: { type: 'string', minLength: 1 },
          capability: { type: 'string', minLength: 1 },
          method: { type: 'string', minLength: 1 },
          label: { type: 'string' },
          status: { type: 'string', enum: ['succeeded', 'failed'] },
          external_id: { type: ['string', 'null'] },
          external_url: { type: ['string', 'null'] },
          local_path: { type: ['string', 'null'] },
          error_message: { type: ['string', 'null'] },
        },
        required: ['meeting_id', 'capability', 'method'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          target_key: { type: 'string' },
        },
        additionalProperties: false,
      },
    },
    {
      name: 'transcribe_audio',
      annotations: { 'agent.tool': true },
      displayNameKey: 'capabilities.recording.methods.transcribe_audio.display_name',
      descriptionKey: 'capabilities.recording.methods.transcribe_audio.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: {
        type: 'object',
        properties: {
          file_path: { type: 'string', minLength: 1 },
          audio_base64: { type: 'string', minLength: 1 },
          filename: { type: 'string', minLength: 1 },
          mime_type: { type: 'string', minLength: 1 },
          language: { type: 'string', enum: ['auto', 'zh', 'en'] },
          save_to_meeting: { type: 'boolean' },
          title: { type: 'string' },
        },
        additionalProperties: false,
      },
      outputSchema: { type: 'object', additionalProperties: true },
    },
  ],
};

export const builtinRecordingTranslations: Record<string, TranslationMessages> = {
  'en-US': {
    capabilities: {
      recording: {
        display_name: 'Meeting & Recording',
        description: 'Built-in live meeting transcription, voiceprint speaker hints, and pluggable export lifecycle.',
        methods: {
          status: { display_name: 'Get Meeting Status', description: 'Read active meeting status and transcript.' },
          start: { display_name: 'Start Meeting', description: 'Start built-in meeting recording and transcription.' },
          pause: { display_name: 'Pause Meeting', description: 'Pause the active meeting recording.' },
          resume: { display_name: 'Resume Meeting', description: 'Resume a paused meeting recording.' },
          stop: { display_name: 'Stop Meeting', description: 'Stop the active meeting and generate summary.' },
          cancel: { display_name: 'Cancel Meeting', description: 'Cancel and discard the active meeting recording.' },
          switch_source: { display_name: 'Switch Audio Source', description: 'Switch the audio capture source (microphone, system, or mixed).' },
          list: { display_name: 'List Meetings', description: 'List recent meeting history records.' },
          get: { display_name: 'Get Meeting Payload', description: 'Read the full transcript, summary, and Markdown payload of a meeting.' },
          record_export: { display_name: 'Record Meeting Export', description: 'Record the sync status and target link after an exporter plugin archives a meeting.' },
          transcribe_audio: { display_name: 'Transcribe Audio', description: 'Transcribe an audio file path or base64 audio payload into structured speaker segments and text.' },
        },
      },
    },
  },
  'zh-CN': {
    capabilities: {
      recording: {
        display_name: '面聊录音',
        description: 'Seed 内置实时会议转写、组织声纹识别与可扩展转存事件能力。',
        methods: {
          status: { display_name: '查看面聊状态', description: '读取当前面聊录音状态与转写记录。' },
          start: { display_name: '开始面聊', description: '启动内置面聊录音与实时转写。' },
          pause: { display_name: '暂停面聊', description: '暂停当前进行中的面聊录音。' },
          resume: { display_name: '继续面聊', description: '恢复已暂停的面聊录音。' },
          stop: { display_name: '结束面聊', description: '停止当前面聊并生成纪要总结。' },
          cancel: { display_name: '取消面聊', description: '取消并丢弃当前面聊录音。' },
          switch_source: { display_name: '切换音频来源', description: '切换录音音频来源（麦克风、系统音频或混合）。' },
          list: { display_name: '面聊记录列表', description: '查看历史面聊记录。' },
          get: { display_name: '读取面聊详情', description: '获取指定面聊的完整转写、总结与 Markdown 内容。' },
          record_export: { display_name: '登记面聊转存结果', description: '由转存插件在自动同步完成后回写同步状态与目标位置。' },
          transcribe_audio: { display_name: '音频转写', description: '将音频文件路径或 Base64 音频数据转写为带说话人与时间戳的结构化文本。' },
        },
      },
    },
  },
};

export class BuiltinRecordingService {
  private bridge: BuiltinRecordingBridge | null = null;

  setBridge(bridge: BuiltinRecordingBridge | null): void {
    this.bridge = bridge;
  }

  async invoke(method: string, invocation: SeedInvocation): Promise<unknown> {
    if (!this.bridge) {
      throw Object.assign(new Error(`内置能力 ${BUILTIN_RECORDING_PLUGIN_ID} 尚未就绪。`), {
        code: 'meeting_service_unavailable',
      });
    }
    const callerPluginId =
      invocation.principal?.kind === 'plugin' ? invocation.principal.plugin_id : undefined;
    return await this.bridge.handleCapabilityInvoke(
      method,
      (invocation.arguments ?? {}) as Record<string, unknown>,
      callerPluginId,
    );
  }
}
