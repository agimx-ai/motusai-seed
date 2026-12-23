const DEFAULT_MAX_SPOKEN_CHARS = 260;
const FIRST_CHUNK_STRONG_MIN_CHARS = 4;
const FIRST_CHUNK_SOFT_MIN_CHARS = 6;
const FIRST_CHUNK_HARD_WRAP_CHARS = 22;
const NEXT_CHUNK_MIN_CHARS = 10;
const SOFT_COMMA_FLUSH_CHARS = 40;
const HARD_WRAP_CHARS = 88;

const STRONG_BREAK_RE = /[。！？!?；;]/;
const SOFT_BREAK_RE = /[，,、：:]/;

function isSkippedMarkdownLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (/^[-*_]{3,}$/.test(trimmed)) return true;
  if (/^\|.*\|?$/.test(trimmed)) return true;
  if (/^:?-{2,}:?(?:\s*\|\s*:?-{2,}:?)+$/.test(trimmed)) return true;
  if ((trimmed.match(/\t/g) ?? []).length >= 2) return true;
  return false;
}

export function cleanSpokenFragment(raw: string): string {
  return raw
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|file:\/\/)[^)]+\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*•+]\s+|\d+[.)、]\s+)/gm, '')
    .replace(/[*_~`]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function findSplitIndex(
  text: string,
  options: { isFirstChunk: boolean },
): number {
  const strongMinChars = options.isFirstChunk ? FIRST_CHUNK_STRONG_MIN_CHARS : NEXT_CHUNK_MIN_CHARS;
  const softMinChars = options.isFirstChunk ? FIRST_CHUNK_SOFT_MIN_CHARS : SOFT_COMMA_FLUSH_CHARS;
  const hardWrapChars = options.isFirstChunk ? FIRST_CHUNK_HARD_WRAP_CHARS : HARD_WRAP_CHARS;
  const chars = Array.from(text);
  if (chars.length < strongMinChars) return -1;

  // Scan character-by-character using UTF-16 offsets accurately
  let charCount = 0;
  let utf16Offset = 0;
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i]!;
    const nextCh = chars[i + 1] ?? '';
    charCount += 1;
    utf16Offset += ch.length;

    if (charCount < strongMinChars) continue;

    // Strong sentence break (Chinese/English punctuation; avoid decimal numbers like 12.5 or v2.5)
    if (STRONG_BREAK_RE.test(ch)) {
      return utf16Offset;
    }
    if (ch === '.' && /\s/.test(nextCh)) {
      return utf16Offset;
    }

    // Grab fastest TTFA on first clause (>= 6 chars at comma/colon), or split long sentences gently
    if (charCount >= softMinChars && SOFT_BREAK_RE.test(ch)) {
      return utf16Offset;
    }

    if (charCount >= hardWrapChars) {
      // Avoid splitting mid-ASCII word when hard-wrapping
      if (/[A-Za-z0-9]/.test(ch) && /[A-Za-z0-9]/.test(nextCh)) {
        let backOffset = utf16Offset;
        for (let back = i; back >= Math.max(strongMinChars, i - 8); back -= 1) {
          const prev = chars[back]!;
          if (/\s/.test(prev)) {
            return backOffset;
          }
          backOffset -= prev.length;
        }
      }
      return utf16Offset;
    }
  }

  return -1;
}

/**
 * Incremental streaming Markdown cleaner + sentence chunker for real-time TTS:
 * - Skips fenced code blocks and Markdown/TSV tables on the fly
 * - Cuts the 1st clause aggressively (>= 10 chars at first comma/period) to minimize TTFA
 * - Cuts subsequent chunks at natural sentence boundaries while respecting a concise spoken budget
 */
export class StreamingSpeechChunker {
  private inCodeFence = false;
  private skippingTableLine = false;
  private linePrefixBuffer = '';
  private proseBuffer = '';
  private emittedCount = 0;
  private emittedChars = 0;
  private readonly maxSpokenChars: number;

  constructor(options: { maxSpokenChars?: number } = {}) {
    this.maxSpokenChars = options.maxSpokenChars ?? DEFAULT_MAX_SPOKEN_CHARS;
  }

  get spokenChars(): number {
    return this.emittedChars;
  }

  get chunkCount(): number {
    return this.emittedCount;
  }

  get exhausted(): boolean {
    return this.emittedChars >= this.maxSpokenChars;
  }

  /** Resets line/fence buffers between multi-turn assistant messages while keeping spoken budget & count. */
  resetTurnState(): void {
    this.inCodeFence = false;
    this.skippingTableLine = false;
    this.linePrefixBuffer = '';
    this.proseBuffer = '';
  }

  push(delta: string): string[] {
    if (!delta || this.exhausted) return [];
    const emitted: string[] = [];

    for (const ch of delta) {
      if (this.exhausted) break;

      if (ch === '\n') {
        this.finalizeCurrentLine(emitted);
        continue;
      }

      if (this.inCodeFence) {
        if (this.linePrefixBuffer.length < 12) {
          this.linePrefixBuffer += ch;
          if (/^\s*```/.test(this.linePrefixBuffer)) {
            this.inCodeFence = false;
            this.linePrefixBuffer = '';
            this.skippingTableLine = true;
          }
        }
        continue;
      }

      if (this.skippingTableLine) {
        continue;
      }

      this.linePrefixBuffer += ch;

      // Detect opening code fence as soon as 3 backticks arrive
      if (/^\s*```/.test(this.linePrefixBuffer)) {
        this.inCodeFence = true;
        this.linePrefixBuffer = '';
        this.skippingTableLine = true;
        continue;
      }

      // Detect Markdown table row starting with '|'
      if (/^\s*\|/.test(this.linePrefixBuffer)) {
        this.linePrefixBuffer = '';
        this.skippingTableLine = true;
        continue;
      }

      // Once we have a non-table, non-fence line, flush safely into proseBuffer
      // (wait only while prefix could still become ``` or | or --- or [url](...))
      if (!this.couldBePendingControlPrefix(this.linePrefixBuffer)) {
        this.proseBuffer += this.linePrefixBuffer;
        this.linePrefixBuffer = '';
        this.drainProseBuffer(emitted, false);
      }
    }

    return emitted;
  }

  flush(): string[] {
    if (this.exhausted) {
      this.resetTurnState();
      return [];
    }
    const emitted: string[] = [];
    this.finalizeCurrentLine(emitted);
    this.drainProseBuffer(emitted, true);
    this.resetTurnState();
    return emitted;
  }

  private couldBePendingControlPrefix(buf: string): boolean {
    const trimmed = buf.trimStart();
    if (!trimmed) return true;
    // Might still be ``` or --- or *** or ___
    if (/^(`{1,2}|-{1,3}|\*{1,3}|_{1,3})$/.test(trimmed)) return true;
    // Only hold for a Markdown link `[label](url)` — never stall a whole line on ordinary brackets like `[1]` or `[待办]`
    const openBracket = buf.indexOf('[');
    if (openBracket >= 0) {
      const closeBracket = buf.indexOf(']', openBracket + 1);
      if (closeBracket < 0) {
        if (buf.length - openBracket <= 40 && !STRONG_BREAK_RE.test(buf.slice(openBracket))) {
          return true;
        }
      } else {
        const afterClose = buf.slice(closeBracket + 1);
        if (afterClose.length === 0) {
          return true;
        }
        if (afterClose.startsWith('(') && !afterClose.includes(')') && buf.length < 180) {
          return true;
        }
      }
    }
    // Wait briefly if line contains a tab (might be a TSV table row)
    if (buf.includes('\t') && buf.length < 240) return true;
    return false;
  }

  private finalizeCurrentLine(emitted: string[]): void {
    const line = this.linePrefixBuffer;
    this.linePrefixBuffer = '';
    const wasSkipped = this.skippingTableLine;
    this.skippingTableLine = false;

    if (wasSkipped || this.inCodeFence) {
      return;
    }
    if (isSkippedMarkdownLine(line)) {
      return;
    }
    if (line.trim()) {
      this.proseBuffer += `${line} `;
    } else if (this.proseBuffer.trim() && !/[。！？!?，,；;]$/.test(this.proseBuffer.trim())) {
      this.proseBuffer = `${this.proseBuffer.trim()}。`;
    }
    this.drainProseBuffer(emitted, false);
  }

  private drainProseBuffer(emitted: string[], forceFlush: boolean): void {
    while (!this.exhausted && this.proseBuffer.trim()) {
      const cleaned = cleanSpokenFragment(this.proseBuffer);
      if (!cleaned) {
        this.proseBuffer = '';
        return;
      }

      if (forceFlush) {
        const chunk = this.fitRemainingBudget(cleaned);
        if (chunk) {
          emitted.push(chunk);
          this.emittedCount += 1;
          this.emittedChars += Array.from(chunk).length;
        }
        this.proseBuffer = '';
        return;
      }

      const splitAt = findSplitIndex(cleaned, { isFirstChunk: this.emittedCount === 0 });
      if (splitAt <= 0) return;

      const piece = cleaned.slice(0, splitAt).trim();
      const rest = cleaned.slice(splitAt).trimStart();
      this.proseBuffer = rest;

      const chunk = this.fitRemainingBudget(piece);
      if (chunk) {
        emitted.push(chunk);
        this.emittedCount += 1;
        this.emittedChars += Array.from(chunk).length;
      }
    }
  }

  private fitRemainingBudget(piece: string): string {
    const remaining = this.maxSpokenChars - this.emittedChars;
    if (remaining <= 0) return '';
    const chars = Array.from(piece);
    if (chars.length <= remaining) return piece;
    // If we already emitted at least one complete sentence, prefer stopping cleanly at the previous sentence boundary
    if (this.emittedCount > 0) {
      this.emittedChars = this.maxSpokenChars;
      return '';
    }
    return chars.slice(0, remaining).join('').trim();
  }
}

/** Convenience helper to split a complete Markdown reply into ordered low-latency spoken sentences. */
export function splitSpokenReplySentences(raw: string, maxSpokenChars = DEFAULT_MAX_SPOKEN_CHARS): string[] {
  const chunker = new StreamingSpeechChunker({ maxSpokenChars });
  return [...chunker.push(raw), ...chunker.flush()];
}
