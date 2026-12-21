/**
 * Copies plain text (and optional HTML) to the clipboard via Electron's native
 * `window.motusWindow.copyText` bridge first, falling back to Web Clipboard APIs.
 */
export async function copyTextToClipboard(text: string, html?: string): Promise<void> {
  const htmlToCopy = html && html.trim().length > 0 ? html : undefined;
  if (typeof window !== 'undefined' && typeof window.motusWindow?.copyText === 'function') {
    if (htmlToCopy) {
      await window.motusWindow.copyText(text, htmlToCopy);
    } else {
      await window.motusWindow.copyText(text);
    }
    return;
  }

  if (
    htmlToCopy &&
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  ) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/plain': new Blob([text], { type: 'text/plain' }),
          'text/html': new Blob([htmlToCopy], { type: 'text/html' }),
        }),
      ]);
      return;
    } catch {
      // Fall through to plain-text write when rich clipboard items are unsupported.
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    await navigator.clipboard.writeText(text);
    return;
  }

  throw new Error('Clipboard API is unavailable.');
}
