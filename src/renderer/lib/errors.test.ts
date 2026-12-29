import { describe, expect, it } from 'vitest'
import { userFacingErrorMessage } from './errors'

describe('userFacingErrorMessage', () => {
  it('removes Electron remote invocation details', () => {
    expect(userFacingErrorMessage(new Error("Error invoking remote method 'seed:plugins:update-configuration': Error: deepseek-v4-flash 的 API Key 无效或没有访问权限。")))
      .toBe('deepseek-v4-flash 的 API Key 无效或没有访问权限')
  })

  it.each([
    ['网络连接失败。', '网络连接失败'],
    ['原生插件调用已取消。', '原生插件调用已取消'],
    ['插件下载失败（503）。', '插件下载失败（503）'],
    ['Request failed.', 'Request failed'],
    ['网络连接失败', '网络连接失败'],
  ])('formats short feedback: %s', (input, expected) => {
    expect(userFacingErrorMessage(new Error(input))).toBe(expected)
  })

  it.each([
    '确定要清空活动记录吗？此操作无法撤销。',
    '是否重试？',
    'Retry?',
    '插件已停止。请重新启用后重试。',
    'The plugin stopped. Please try again.',
    '连接失败。\n请检查网络。',
    '请检查网络设置并确认当前服务可用，'.repeat(8) + '然后重试。',
  ])('preserves questions and explanations: %s', (message) => {
    expect(userFacingErrorMessage(message)).toBe(message)
  })

  it('uses a fallback without punctuation for empty errors', () => {
    expect(userFacingErrorMessage('')).toBe('操作失败')
  })

  it('does not mutate the original error used for diagnostics', () => {
    const error = new Error('网络连接失败。')
    userFacingErrorMessage(error)
    expect(error.message).toBe('网络连接失败。')
  })

  it('unwraps JSON error payloads with or without HTTP status prefix', () => {
    expect(
      userFacingErrorMessage('400: {"code":"credit_service_error","message":"积分服务请求失败（400）。"}'),
    ).toBe('积分服务请求失败（400）')
    expect(
      userFacingErrorMessage('Error: 400 {"error":{"message":"Invalid parameter: input."}}'),
    ).toBe('Invalid parameter: input')
    expect(
      userFacingErrorMessage('{"message":"上下文长度超出限制"}'),
    ).toBe('上下文长度超出限制')
  })

  it('formats ZodError issue JSON arrays into readable messages', () => {
    const zodIssues = JSON.stringify([
      {
        origin: 'string',
        code: 'invalid_format',
        format: 'regex',
        pattern: '/^[a-z][a-z0-9_.-]{1,95}$/',
        path: ['datasets', 0],
        message: 'Invalid string: must match pattern /^[a-z][a-z0-9_.-]{1,95}$/',
      },
      {
        code: 'invalid_key',
        origin: 'record',
        path: ['datasetProviders', 'AI_ERP_WH'],
        message: 'Invalid key in record',
      },
      {
        code: 'custom',
        path: ['name'],
        message: 'Required',
      },
    ])
    expect(
      userFacingErrorMessage(`Error invoking remote method 'seed:workbench:call': Error: ${zodIssues}`),
    ).toBe(
      '参数校验失败：datasets.0: Invalid string: must match pattern /^[a-z][a-z0-9_.-]{1,95}$/；datasetProviders.AI_ERP_WH: Invalid key in record 等',
    )
  })

  it('unwraps embedded upstream gateway JSON errors and translates common model gateway errors into product language', () => {
    expect(
      userFacingErrorMessage(
        'Connection error.: { "error": { "message": "Unknown parameter: \'reasoning\'.", "type": "invalid_request_error", "param": "reasoning", "code": "unknown_parameter" } } (validation_error)',
      ),
    ).toBe('模型网关不支持参数「reasoning」，请联系管理员在模型配置中调整')
    expect(
      userFacingErrorMessage('No configured AI model is available. Configure a model in Seed Settings.'),
    ).toBe('当前暂未配置可用模型，请前往「设置」或组织后台启用')
    expect(
      userFacingErrorMessage(
        'Seed Edge gateway is not connected or session expired. Sign in to the enterprise data gateway plugin.',
      ),
    ).toBe('企业数据网关未登录或会话已过期，请先前往「插件」登录企业数据网关')
    expect(
      userFacingErrorMessage(
        'Unable to fetch available AI models from Seed Edge. Check your network or VPN connection and try again.',
      ),
    ).toBe('暂时无法从企业内网获取可用模型，请确认内网或 VPN 正常后重试')
    expect(
      userFacingErrorMessage(
        'Enterprise data gateway is still initializing. Please try again in a moment.',
      ),
    ).toBe('企业数据网关正在初始化，请稍后重试')
    expect(
      userFacingErrorMessage(
        'Upstream failed: {"error":{"message":"Service temporarily overloaded"}} (503)',
      ),
    ).toBe('Service temporarily overloaded')
  })
})
