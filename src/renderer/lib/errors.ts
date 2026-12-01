function unwrapJsonErrorMessage(text: string): string | null {
  const match = text.match(/^(?:\d{3}(?:\s*:\s*|\s+))?(\{[\s\S]*\})$/);
  if (!match?.[1]) return null;
  try {
    const parsed = JSON.parse(match[1]) as {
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
