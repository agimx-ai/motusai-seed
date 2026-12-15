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

function unwrapJsonErrorMessage(text: string): string | null {
  const objMatch = text.match(/^(?:\d{3}(?:\s*:\s*|\s+))?(\{[\s\S]*\})$/);
  if (objMatch?.[1]) {
    try {
      const parsed = JSON.parse(objMatch[1]) as {
        message?: unknown;
        error?: unknown;
      };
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

  const arrMatch = text.match(/^(?:\d{3}(?:\s*:\s*|\s+))?(\[[\s\S]*\])$/);
  if (arrMatch?.[1]) {
    try {
      return formatJsonIssueArray(JSON.parse(arrMatch[1]));
    } catch {
      return null;
    }
  }
  return null;
}

export function userFacingErrorMessage(reason: unknown) {
  const message = reason instanceof Error ? reason.message : String(reason)
  const stripped = message
    .replace(/^Error invoking remote method ['"][^'"]+['"]:\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
  const readable = unwrapJsonErrorMessage(stripped) ?? stripped
  // Only compact, single-sentence feedback drops its final period.
  // Keep paragraphs, longer explanations and internal sentence punctuation intact.
  if (readable.length <= 80 && /[。.]$/.test(readable) && !/[。.!?！？\r\n]/.test(readable.slice(0, -1))) {
    return readable.slice(0, -1)
  }
  return readable || '操作失败'
}
