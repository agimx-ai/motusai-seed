const SENTINEL_CANDIDATES = ['\uE000', '\uE001', '\uE002', '\uF8FE'] as const;

const CJK_CHAR_RE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const CJK_PUNCT_RE = /[\u3000-\u303F\uFF00-\uFFEF\u2014\u2018-\u201F\u2026]/u;
const COMMONMARK_PUNCT_RE = /[\p{P}\p{S}]/u;
const WHITESPACE_RE = /\s/u;

function isWhitespaceOrEmpty(ch: string | undefined): boolean {
  return !ch || WHITESPACE_RE.test(ch);
}

function isCommonMarkPunct(ch: string | undefined): boolean {
  return Boolean(ch && COMMONMARK_PUNCT_RE.test(ch));
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && !WHITESPACE_RE.test(ch) && !COMMONMARK_PUNCT_RE.test(ch));
}

function isCjkChar(ch: string | undefined): boolean {
  return Boolean(ch && CJK_CHAR_RE.test(ch));
}

function isCjkPunct(ch: string | undefined): boolean {
  return Boolean(ch && CJK_PUNCT_RE.test(ch));
}

function countPrecedingBackslashes(text: string, index: number): number {
  let count = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) {
    count += 1;
  }
  return count;
}

function readPrevChar(text: string, index: number): string | undefined {
  if (index <= 0) return undefined;
  const code = text.charCodeAt(index - 1);
  if (code >= 0xdc00 && code <= 0xdfff && index >= 2) {
    return text.slice(index - 2, index);
  }
  return text[index - 1];
}

function readNextChar(text: string, index: number): string | undefined {
  if (index >= text.length) return undefined;
  const cp = text.codePointAt(index);
  return cp === undefined ? undefined : String.fromCodePoint(cp);
}

type EmphasisMarker = '**' | '~~';

function normalizeInlineProseSegment(
  segment: string,
  sentinel: string,
  marker: EmphasisMarker,
  allowUnclosedStreaming: boolean,
): { text: string; changed: boolean } {
  if (!segment.includes(marker)) {
    return { text: segment, changed: false };
  }

  const markerChar = marker[0]!;
  type Insertion = { pos: number };
  const insertions: Insertion[] = [];

  // Track inline code spans inside this prose segment so backtick content stays verbatim.
  type Token = { index: number };
  const tokens: Token[] = [];
  let i = 0;
  while (i < segment.length) {
    if (segment[i] === '`') {
      if (countPrecedingBackslashes(segment, i) % 2 === 1) {
        i += 1;
        continue;
      }
      let tickLen = 1;
      while (i + tickLen < segment.length && segment[i + tickLen] === '`') {
        tickLen += 1;
      }
      const closeIdx = findClosingBackticks(segment, i + tickLen, tickLen);
      if (closeIdx >= 0) {
        i = closeIdx + tickLen;
        continue;
      }
      i += tickLen;
      continue;
    }

    if (segment[i] === markerChar) {
      if (countPrecedingBackslashes(segment, i) % 2 === 1) {
        i += 1;
        continue;
      }
      let runLen = 1;
      while (i + runLen < segment.length && segment[i + runLen] === markerChar) {
        runLen += 1;
      }
      // Handle exact `**` / `~~` (and `***` by targeting its inner/outer `**` boundary cleanly).
      if (runLen === 2) {
        tokens.push({ index: i });
      }
      i += runLen;
      continue;
    }

    i += 1;
  }

  if (tokens.length === 0) {
    return { text: segment, changed: false };
  }

  let openToken: Token | null = null;
  for (let t = 0; t < tokens.length; t += 1) {
    const tok = tokens[t]!;
    const before = readPrevChar(segment, tok.index);
    const after = readNextChar(segment, tok.index + 2);

    if (!openToken) {
      // Opening delimiter cannot be followed by whitespace.
      if (isWhitespaceOrEmpty(after)) continue;
      openToken = tok;
      continue;
    }

    // Cannot close immediately on whitespace before the closing marker.
    if (isWhitespaceOrEmpty(before)) {
      // If this token is itself a valid fresh opener (e.g. after stray `** `), keep tracking.
      if (!isWhitespaceOrEmpty(after)) {
        openToken = tok;
      }
      continue;
    }

    // Do not pair empty `****` (already excluded by runLen === 2) or empty content.
    if (tok.index <= openToken.index + 2) {
      openToken = null;
      continue;
    }

    // Inspect opening delimiter flanking conflict:
    // CommonMark fails left-flanking when preceded by a word char and followed by punctuation.
    const openBefore = readPrevChar(segment, openToken.index);
    const openAfter = readNextChar(segment, openToken.index + 2);
    if (
      isWordChar(openBefore) &&
      isCommonMarkPunct(openAfter) &&
      (isCjkChar(openBefore) || isCjkPunct(openAfter))
    ) {
      insertions.push({ pos: openToken.index + 2 });
    }

    // Inspect closing delimiter flanking conflict:
    // CommonMark fails right-flanking when preceded by punctuation and followed by a word char.
    if (
      isCommonMarkPunct(before) &&
      isWordChar(after) &&
      (isCjkChar(after) || isCjkPunct(before))
    ) {
      insertions.push({ pos: tok.index });
    }

    openToken = null;
  }

  // While streaming, an unclosed opener like `当前**「正在输出` will be auto-closed by Streamdown's remend.
  if (allowUnclosedStreaming && openToken) {
    const openBefore = readPrevChar(segment, openToken.index);
    const openAfter = readNextChar(segment, openToken.index + 2);
    if (
      isWordChar(openBefore) &&
      isCommonMarkPunct(openAfter) &&
      (isCjkChar(openBefore) || isCjkPunct(openAfter))
    ) {
      insertions.push({ pos: openToken.index + 2 });
    }
  }

  if (insertions.length === 0) {
    return { text: segment, changed: false };
  }

  insertions.sort((a, b) => a.pos - b.pos);
  let out = '';
  let cursor = 0;
  for (const ins of insertions) {
    if (ins.pos < cursor) continue;
    out += segment.slice(cursor, ins.pos) + sentinel;
    cursor = ins.pos;
  }
  out += segment.slice(cursor);
  return { text: out, changed: true };
}

function findClosingBackticks(text: string, startIndex: number, tickLen: number): number {
  let i = startIndex;
  while (i < text.length) {
    if (text[i] === '`') {
      let run = 1;
      while (i + run < text.length && text[i + run] === '`') {
        run += 1;
      }
      if (run === tickLen) {
        return i;
      }
      i += run;
      continue;
    }
    i += 1;
  }
  return -1;
}

/**
 * Normalizes CJK punctuation boundaries around `**...**` and `~~...~~` so strict CommonMark
 * parsers (remark/micromark) recognize emphasis when CJK text directly borders punctuation
 * (e.g. `**……直接运行。**但` or `当前**「重点」**说明`).
 *
 * Inserts a temporary Private Use Area sentinel ONLY inside affected delimiter boundaries outside
 * fenced/inline code, which `createStripCjkSentinelRemarkPlugin` removes from the parsed AST so
 * zero invisible characters ever appear in the DOM or copied clipboard text.
 */
export function prepareCjkFriendlyMarkdown(
  markdown: string,
  options?: { streaming?: boolean },
): { text: string; sentinel: string | null } {
  if (!markdown || (!markdown.includes('**') && !markdown.includes('~~'))) {
    return { text: markdown, sentinel: null };
  }

  const sentinel = SENTINEL_CANDIDATES.find((candidate) => !markdown.includes(candidate));
  if (!sentinel) {
    return { text: markdown, sentinel: null };
  }

  const lines = markdown.split('\n');
  const outLines: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let changed = false;

  // Flush contiguous non-fence paragraph chunks separated by blank lines so multi-line bold spans
  // within the same paragraph are paired accurately while fenced code blocks stay completely untouched.
  let proseBuffer: string[] = [];

  const flushProse = (isLastChunk: boolean) => {
    if (proseBuffer.length === 0) return;
    const chunk = proseBuffer.join('\n');
    proseBuffer = [];
    const allowStreaming = Boolean(options?.streaming && isLastChunk);
    const pass1 = normalizeInlineProseSegment(chunk, sentinel, '**', allowStreaming);
    const pass2 = normalizeInlineProseSegment(pass1.text, sentinel, '~~', allowStreaming);
    if (pass1.changed || pass2.changed) {
      changed = true;
    }
    outLines.push(...pass2.text.split('\n'));
  };

  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx]!;
    const fenceMatch = line.match(/^\s{0,3}(`{3,}|~{3,})/);

    if (!inFence) {
      if (fenceMatch) {
        flushProse(false);
        inFence = true;
        fenceChar = fenceMatch[1]![0]!;
        fenceLen = fenceMatch[1]!.length;
        outLines.push(line);
        continue;
      }
      if (line.trim() === '') {
        flushProse(false);
        outLines.push(line);
        continue;
      }
      proseBuffer.push(line);
    } else {
      outLines.push(line);
      const closeMatch = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1]![0] === fenceChar && closeMatch[1]!.length >= fenceLen) {
        inFence = false;
        fenceChar = '';
        fenceLen = 0;
      }
    }
  }

  flushProse(true);

  if (!changed) {
    return { text: markdown, sentinel: null };
  }

  return { text: outLines.join('\n'), sentinel };
}

type MdastLikeNode = {
  type?: string;
  value?: unknown;
  children?: MdastLikeNode[];
};

function stripSentinelFromTree(node: MdastLikeNode, sentinel: string): void {
  if (node.type === 'text' && typeof node.value === 'string' && node.value.includes(sentinel)) {
    node.value = node.value.split(sentinel).join('');
  }
  if (Array.isArray(node.children)) {
    for (const child of node.children) {
      stripSentinelFromTree(child, sentinel);
    }
  }
}

export function createStripCjkSentinelRemarkPlugin(sentinel: string) {
  return function stripCjkSentinelRemarkPlugin() {
    return (tree: MdastLikeNode) => {
      stripSentinelFromTree(tree, sentinel);
    };
  };
}
