/** Seed-owned correlation data. Plugins may see request IDs, but cannot author these spans. */
export type DiagnosticTraceContext = {
  trace_id: string
  span_id: string
  parent_span_id?: string
  activity_visibility?: 'activity' | 'technical'
  /** Host-authenticated amount returned by Cloud after a successful settlement. */
  credit_charged_amount?: number
}

export type HostDiagnosticEvent = DiagnosticTraceContext & {
  phase: 'started' | 'completed' | 'failed'
  event: string
  plugin_id: string
  plugin_version?: string
  request_id: string
  operation: string
  duration_ms?: number
  error_code?: string
  error_name?: string
  error_stack?: string
  message: string
  details?: Record<string, string | number | boolean | null>
}

export function hostAudioOperation(service: string, args: Record<string, unknown>): string | undefined {
  if (service === 'seed.audio' && typeof args.operation === 'string') return args.operation
}

/** 高频轮询、流式分片拉取或配置读取类宿主服务：成功调用不再逐次落盘技术审计日志，失败调用仍完整记录。 */
export const quietSuccessHostServices = new Set([
  'seed.native.local-api.read',
  'seed.cloud.relay.stream.next',
  'seed.managed-config',
  'seed.plugin-settings',
  'seed.native.invoke',
])

