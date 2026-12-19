import type { CapabilityDefinition, SeedInvocation, TranslationMessages } from '@motus-ai/seed-sdk';
import { BUILTIN_RECORDING_PLUGIN_ID } from '../../shared/builtin-capabilities';

export type BuiltinRecordingBridge = {
  handleCapabilityInvoke(method: string, args: Record<string, unknown>): Promise<unknown>;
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
      displayNameKey: 'capabilities.recording.methods.status.display_name',
      descriptionKey: 'capabilities.recording.methods.status.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'read',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: { type: 'object', additionalProperties: true },
    },
    {
      name: 'start',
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
      name: 'stop',
      displayNameKey: 'capabilities.recording.methods.stop.display_name',
      descriptionKey: 'capabilities.recording.methods.stop.description',
      platforms: ['darwin', 'win32', 'linux'],
      risk: 'control',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      outputSchema: { type: 'object', additionalProperties: true },
    },
    {
      name: 'list',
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
          stop: { display_name: 'Stop Meeting', description: 'Stop the active meeting and generate summary.' },
          list: { display_name: 'List Meetings', description: 'List recent meeting history records.' },
          get: { display_name: 'Get Meeting Payload', description: 'Read the full transcript, summary, and Markdown payload of a meeting.' },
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
          stop: { display_name: '结束面聊', description: '停止当前面聊并生成纪要总结。' },
          list: { display_name: '面聊记录列表', description: '查看历史面聊记录。' },
          get: { display_name: '读取面聊详情', description: '获取指定面聊的完整转写、总结与 Markdown 内容。' },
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
    return await this.bridge.handleCapabilityInvoke(method, (invocation.arguments ?? {}) as Record<string, unknown>);
  }
}
