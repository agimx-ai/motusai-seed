function formatJsonIssueArray(parsed: unknown): string | null {
  if (!Array.isArray(parsed) || parsed.length === 0) return null;
  const items = parsed.filter(
    (item): item is { message: string; path?: unknown } =>
      Boolean(item) &&
      typeof item === 'object' &&
      typeof (item as { message?: unknown }).message === 'string' &&
      (item as { message: string }).message.trim().length > 0,
  );
  if (items.length !== parsed.length) return null;

  const formatted: string[] = [];
  const seen = new Set<string>();
  for (const item of items) {
    const msg = item.message.trim();
    const pathParts = Array.isArray(item.path)
      ? item.path.filter((seg): seg is string | number => typeof seg === 'string' || typeof seg === 'number')
      : [];
    const entry = pathParts.length > 0 ? `${pathParts.join('.')}: ${msg}` : msg;
    if (seen.has(entry)) continue;
    seen.add(entry);
    formatted.push(entry);
  }
  if (formatted.length === 0) return null;
  const head = formatted.slice(0, 2).join('；');
  const suffix = formatted.length > 2 ? ' 等' : '';
  return `参数校验失败：${head}${suffix}`;
}

function extractMessageFromJsonObject(rawJson: string): string | null {
  try {
    const parsed = JSON.parse(rawJson) as {
      message?: unknown;
      error?: unknown;
    };
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message.trim();
    }
    if (
      parsed.error &&
      typeof parsed.error === 'object' &&
      typeof (parsed.error as { message?: unknown }).message === 'string'
    ) {
      const nested = (parsed.error as { message: string }).message.trim();
      if (nested) return nested;
    }
    if (typeof parsed.error === 'string' && parsed.error.trim()) {
      return parsed.error.trim();
    }
  } catch {
    return null;
  }
  return null;
}

function unwrapJsonErrorMessage(text: string): string | null {
  const objMatch = text.match(/^(?:\d{3}(?:\s*:\s*|\s+))?(\{[\s\S]*\})$/);
  if (objMatch?.[1]) {
    return extractMessageFromJsonObject(objMatch[1]);
  }

  const arrMatch = text.match(/^(?:\d{3}(?:\s*:\s*|\s+))?(\[[\s\S]*\])$/);
  if (arrMatch?.[1]) {
    try {
      return formatJsonIssueArray(JSON.parse(arrMatch[1]));
    } catch {
      return null;
    }
  }

  // Handle wrapped transport errors such as:
  // `Connection error.: { "error": { "message": "Unknown parameter: 'reasoning'." } } (validation_error)`
  const firstBrace = text.indexOf('{');
  const lastBrace = text.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const embedded = extractMessageFromJsonObject(text.slice(firstBrace, lastBrace + 1));
    if (embedded) return embedded;
  }
  return null;
}

function translateKnownModelGatewayError(text: string): string | null {
  const unknownParam = text.match(/Unknown parameter:\s*['"`]?([a-zA-Z0-9_.-]+)['"`]?/i);
  if (unknownParam?.[1]) {
    return `模型网关不支持参数「${unknownParam[1]}」，请联系管理员在模型配置中调整`;
  }
  if (/Seed Edge gateway is not connected or session expired/i.test(text)) {
    return '企业数据网关未登录或会话已过期，请先前往「插件」登录企业数据网关';
  }
  if (/Unable to fetch available AI models from Seed Edge/i.test(text)) {
    return '暂时无法从企业内网获取可用模型，请确认内网或 VPN 正常后重试';
  }
  if (/Enterprise data gateway is still initializing/i.test(text)) {
    return '企业数据网关正在初始化，请稍后重试';
  }
  if (/No configured AI model is available/i.test(text)) {
    return '当前暂未配置可用模型，请前往「设置」或组织后台启用';
  }
  if (/incorrect api key|invalid_api_key|invalid api key/i.test(text)) {
    return '模型 API Key 无效或已过期，请前往「设置」或组织后台更新';
  }
  if (/insufficient_quota|exceeded your current quota/i.test(text)) {
    return '当前模型额度不足，请检查计费余额或切换模型';
  }
  return null;
}

export function userFacingErrorMessage(reason: unknown) {
  const message = reason instanceof Error ? reason.message : String(reason)
  const stripped = message
    .replace(/^Error invoking remote method ['"][^'"]+['"]:\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
  const unwrapped = unwrapJsonErrorMessage(stripped) ?? stripped
  const readable = translateKnownModelGatewayError(unwrapped) ?? unwrapped
  // Only compact, single-sentence feedback drops its final period.
  // Keep paragraphs, longer explanations and internal sentence punctuation intact.
  if (readable.length <= 80 && /[。.]$/.test(readable) && !/[。.!?！？\r\n]/.test(readable.slice(0, -1))) {
    return readable.slice(0, -1)
  }
  return readable || '操作失败'
}
