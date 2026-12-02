import {
  htmlEscape,
  parseMarkdownBlocks,
  sheetsToMarkdown,
  type ExportSheet,
  type InlineRun,
  type MarkdownBlock,
} from './markdown-ast';

function renderHtmlRuns(runs: readonly InlineRun[]): string {
  return runs
    .map((run) => {
      let out = htmlEscape(run.text);
      if (run.code) out = `<code>${out}</code>`;
      if (run.bold) out = `<strong>${out}</strong>`;
      if (run.italic) out = `<em>${out}</em>`;
      if (run.link && /^https?:\/\//i.test(run.link)) {
        out = `<a href="${htmlEscape(run.link)}">${out}</a>`;
      }
      return out;
    })
    .join('');
}

function renderHtmlBlock(block: MarkdownBlock): string {
  switch (block.type) {
    case 'heading': {
      const tag = `h${Math.min(6, Math.max(1, block.level))}`;
      return `<${tag}>${renderHtmlRuns(block.runs)}</${tag}>`;
    }
    case 'paragraph':
      return `<p>${renderHtmlRuns(block.runs)}</p>`;
    case 'list': {
      const tag = block.ordered ? 'ol' : 'ul';
      const items = block.items.map((item) => `<li>${renderHtmlRuns(item.runs)}</li>`).join('');
      return `<${tag}>${items}</${tag}>`;
    }
    case 'blockquote': {
      const inner = block.lines.map((line) => `<p>${renderHtmlRuns(line.runs)}</p>`).join('');
      return `<blockquote>${inner}</blockquote>`;
    }
    case 'code':
      return `<pre><code data-lang="${htmlEscape(block.language)}">${htmlEscape(block.code)}</code></pre>`;
    case 'hr':
      return '<hr />';
    case 'table': {
      const ths = block.headers.map((h) => `<th>${htmlEscape(h)}</th>`).join('');
      const trs = block.rows
        .map((row) => `<tr>${block.headers.map((_, idx) => `<td>${htmlEscape(row[idx] ?? '')}</td>`).join('')}</tr>`)
        .join('');
      return `<div class="table-wrap"><table><thead><tr>${ths}</tr></thead><tbody>${trs}</tbody></table></div>`;
    }
  }
}

/**
 * Generates a self-contained, CSP-hardened HTML5 document with clean CJK typography and table layout,
 * suitable for `.html` export as well as offscreen Electron `printToPDF` / `capturePage` rendering.
 */
export function buildStyledHtml(input: {
  markdown?: string;
  sheets?: readonly ExportSheet[];
  title?: string;
}): string {
  const sourceMd =
    input.markdown?.trim() || (input.sheets?.length ? sheetsToMarkdown(input.sheets, input.title) : '');
  const blocks = parseMarkdownBlocks(sourceMd);
  const titleText = input.title?.trim() || 'Workbench Export';
  const hasH1 = blocks.some((b) => b.type === 'heading' && b.level === 1);
  const bodyHtml = [
    ...(input.title?.trim() && !hasH1 ? [`<h1>${htmlEscape(input.title.trim())}</h1>`] : []),
    ...blocks.map(renderHtmlBlock),
  ].join('\n');

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:;" />
  <title>${htmlEscape(titleText)}</title>
  <style>
    @page { size: A4; margin: 16mm; }
    * { box-sizing: border-box; }
    html, body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #111827;
      font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Segoe UI", sans-serif;
      font-size: 14px;
      line-height: 1.65;
      -webkit-font-smoothing: antialiased;
    }
    main {
      max-width: 900px;
      margin: 0 auto;
      padding: 36px 44px;
    }
    h1, h2, h3, h4, h5, h6 {
      margin: 1.4em 0 0.55em;
      font-weight: 650;
      line-height: 1.3;
      color: #0f172a;
      break-after: avoid;
    }
    h1:first-child, h2:first-child { margin-top: 0; }
    h1 { font-size: 24px; border-bottom: 1px solid #e5e7eb; padding-bottom: 10px; }
    h2 { font-size: 19px; }
    h3 { font-size: 16px; }
    p { margin: 0 0 12px; color: #1f2937; }
    ul, ol { margin: 0 0 14px; padding-left: 22px; }
    li { margin: 4px 0; color: #1f2937; }
    blockquote {
      margin: 14px 0;
      padding: 8px 14px;
      border-left: 3px solid #2563eb;
      background: #f8fafc;
      border-radius: 0 8px 8px 0;
      color: #475569;
    }
    blockquote p:last-child { margin-bottom: 0; }
    code {
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.88em;
      background: #f3f4f6;
      padding: 1px 5px;
      border-radius: 4px;
    }
    pre {
      margin: 14px 0;
      padding: 14px 16px;
      background: #f8fafc;
      border: 1px solid #e5e7eb;
      border-radius: 8px;
      overflow-x: auto;
      break-inside: avoid;
    }
    pre code { background: transparent; padding: 0; font-size: 12.5px; line-height: 1.5; }
    hr { border: 0; border-top: 1px solid #e5e7eb; margin: 22px 0; }
    .table-wrap { margin: 14px 0; overflow-x: auto; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
      font-variant-numeric: tabular-nums;
    }
    th, td {
      border: 1px solid #e5e7eb;
      padding: 8px 11px;
      text-align: left;
      vertical-align: top;
      word-break: break-word;
    }
    th {
      background: #f3f4f6;
      font-weight: 600;
      color: #111827;
    }
    tr:nth-child(even) td { background: #fafafa; }
    @media print {
      main { max-width: none; padding: 0; }
    }
  </style>
</head>
<body>
  <main>${bodyHtml || '<p></p>'}</main>
</body>
</html>
`;
}
