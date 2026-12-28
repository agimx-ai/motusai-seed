import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { MarkdownContent } from '@motus-ai/seed-sdk/react';

describe('MarkdownContent', () => {
  it('renders completed and partial Markdown through the shared renderer', () => {
    expect(renderToStaticMarkup(<MarkdownContent>{'**done**'}</MarkdownContent>)).toContain(
      'data-streamdown="strong">done</span>',
    );
    expect(renderToStaticMarkup(<MarkdownContent streaming>{'**in progress'}</MarkdownContent>)).toContain(
      'in progress',
    );
  });

  it('preserves existing comfortable typography by default', () => {
    const html = renderToStaticMarkup(
      <MarkdownContent>{'Summary\n\n## Heading\n\nParagraph\n\n- First\n- Second'}</MarkdownContent>,
    );
    expect(html).toContain('leading-6');
    expect(html).toContain('space-y-4');
    expect(html).toContain('class="my-3"');
    expect(html).toContain('mb-2 mt-6');
  });

  it('keeps table semantics and offers copying as the only table action', () => {
    const html = renderToStaticMarkup(<MarkdownContent>{'| Name | Count |\n| --- | ---: |\n| Items | 3 |'}</MarkdownContent>);
    expect(html).toContain('data-streamdown="table-wrapper"');
    expect(html).toContain('data-streamdown="table-header" class="seed-markdown-table-head"');
    expect(html).toContain('style="text-align:right"');
    expect(html).toContain('title="Copy table"');
    expect(html).not.toContain('title="Download table"');
    expect(html).not.toContain('title="View fullscreen"');
  });

  it('renders CJK bold and strikethrough cleanly when punctuation directly borders CJK or Latin characters', () => {
    const qaSample =
      '**首页可以直接发起新建独立工作台；随包剧本也能从首页直接运行。**但 AFU 数量口径不同，当前**「工厂成品库存」**有 **AFU（阿芙）**共 3 条，确认**100%正常！**没有问题，~~旧口径（已废弃）。~~新口径生效。';
    const html = renderToStaticMarkup(<MarkdownContent>{qaSample}</MarkdownContent>);

    expect(html).toContain(
      'data-streamdown="strong">首页可以直接发起新建独立工作台；随包剧本也能从首页直接运行。</span>但 AFU 数量口径不同，当前',
    );
    expect(html).toContain('data-streamdown="strong">「工厂成品库存」</span>有 ');
    expect(html).toContain('data-streamdown="strong">AFU（阿芙）</span>共 3 条');
    expect(html).toContain('data-streamdown="strong">100%正常！</span>没有问题');
    expect(html).toContain('<del>旧口径（已废弃）。</del>新口径生效');
    expect(html).not.toContain('**');
    expect(html).not.toContain('\uE000');
  });

  it('leaves bold markers inside inline code and fenced code blocks untouched and supports streaming CJK punctuation openers', () => {
    const codeSample = [
      '保留行内代码 `**原样。**测试` 与围栏代码：',
      '',
      '```md',
      '**围栏原样。**测试',
      '```',
    ].join('\n');
    const html = renderToStaticMarkup(<MarkdownContent>{codeSample}</MarkdownContent>);
    expect(html).toContain('**原样。**测试');
    expect(html).toContain('**围栏原样。**测试');
    expect(html).not.toContain('\uE000');

    const streamingHtml = renderToStaticMarkup(
      <MarkdownContent streaming>{'正在核查**「工厂成品库存'}</MarkdownContent>,
    );
    expect(streamingHtml).toContain('data-streamdown="strong">「工厂成品库存</span>');
    expect(streamingHtml).not.toContain('\uE000');
  });
});
