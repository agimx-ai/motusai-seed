// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  readWorkbenchAttachmentsFromFiles,
  type WorkbenchAttachmentDraft,
} from './workbench-attachments';
import { WorkbenchAttachmentTray } from './WorkbenchAttachmentTray';

describe('WorkbenchAttachmentTray', () => {
  afterEach(() => {
    cleanup();
  });

  const sampleAttachments: WorkbenchAttachmentDraft[] = [
    {
      id: 'att-img',
      attachment: {
        kind: 'image',
        name: 'mascot.jpg',
        mimeType: 'image/jpeg',
        data: 'ZmFrZQ==',
        size: 4096,
      },
      previewUrl: 'data:image/jpeg;base64,ZmFrZQ==',
    },
    {
      id: 'att-svg',
      attachment: {
        kind: 'text',
        name: 'iphone-frame.svg',
        mimeType: 'image/svg+xml',
        content: '<svg viewBox="0 0 100 100"><rect width="80" height="80" /></svg>',
        size: 128,
      },
      previewUrl: 'data:image/svg+xml;charset=utf-8,%3Csvg%20viewBox%3D%220%200%20100%20100%22%3E%3C/svg%3E',
      previewText: '<svg viewBox="0 0 100 100"><rect width="80" height="80" /></svg>',
    },
    {
      id: 'att-txt',
      attachment: {
        kind: 'text',
        name: 'test.txt',
        mimeType: 'text/plain',
        content: 'hello world\nsecond line',
        size: 24,
      },
      previewText: 'hello world\nsecond line',
    },
    {
      id: 'att-pdf',
      attachment: {
        kind: 'staged_file',
        attachmentId: 'att_pdf123',
        name: 'invoice.pdf',
        mimeType: 'application/pdf',
        size: 81920,
        format: 'pdf',
        summary: 'PDF document (~3 pages, 42 lines extracted)',
      },
    },
    {
      id: 'att-xlsx',
      attachment: {
        kind: 'staged_file',
        attachmentId: 'att_xlsx123',
        name: 'sales.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: 20480,
        format: 'xlsx',
        summary: 'Excel workbook with 1 sheet(s): Revenue (120 rows, cols: Month, Region, Amount)',
      },
    },
    {
      id: 'att-zip',
      attachment: {
        kind: 'staged_file',
        attachmentId: 'att_zip123',
        name: 'bundle.zip',
        mimeType: 'application/zip',
        size: 512000,
        format: 'zip',
        summary: 'ZIP archive with 4 readable files (index.ts, styles.css)',
      },
    },
  ];

  it('renders full-bleed raster image card, svg preview card, mini text card, and staged file cards', () => {
    const { container } = render(
      <WorkbenchAttachmentTray
        attachments={sampleAttachments}
        onRemoveAttachment={vi.fn()}
      />,
    );

    const cards = container.querySelectorAll('[data-slot="workbench-attachment-card"]');
    expect(cards).toHaveLength(6);
    expect(cards[0]?.getAttribute('data-category')).toBe('image');
    expect(cards[1]?.getAttribute('data-category')).toBe('svg');
    expect(cards[2]?.getAttribute('data-category')).toBe('text');
    expect(cards[3]?.getAttribute('data-category')).toBe('pdf');
    expect(cards[4]?.getAttribute('data-category')).toBe('spreadsheet');
    expect(cards[5]?.getAttribute('data-category')).toBe('archive');

    // Raster image uses full-bleed <img> without filename footer text
    expect(screen.getByAltText('mascot.jpg')).toBeTruthy();
    expect(cards[0]?.textContent?.trim()).toBe('');

    // SVG renders visual thumbnail + footer name
    expect(screen.getByAltText('iphone-frame.svg')).toBeTruthy();
    expect(screen.getByText('iphone-frame.svg')).toBeTruthy();

    // Text shows snippet + footer name
    expect(screen.getByText(/hello world/)).toBeTruthy();
    expect(screen.getByText('test.txt')).toBeTruthy();

    // Staged PDF, spreadsheet, and archive render format-specific visual previews + footer names
    expect(screen.getByText('3P')).toBeTruthy();
    expect(screen.getByText('invoice.pdf')).toBeTruthy();
    expect(screen.getByText('Revenue')).toBeTruthy();
    expect(screen.getByText('sales.xlsx')).toBeTruthy();
    expect(screen.getByText('bundle.zip')).toBeTruthy();
  });

  it('removes an attachment without opening the preview dialog when clicking the top-right × button', () => {
    const onRemoveAttachment = vi.fn();
    render(
      <WorkbenchAttachmentTray
        attachments={sampleAttachments.slice(0, 2)}
        onRemoveAttachment={onRemoveAttachment}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '移除 mascot.jpg' }));
    expect(onRemoveAttachment).toHaveBeenCalledWith('att-img');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens a preview dialog on card click and closes on Escape or close button', () => {
    render(
      <WorkbenchAttachmentTray
        attachments={[sampleAttachments[2]!, sampleAttachments[3]!]}
        onRemoveAttachment={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '预览 test.txt' }));
    const dialog = screen.getByRole('dialog', { name: '附件预览: test.txt' });
    expect(dialog).toBeTruthy();
    expect(dialog.textContent).toContain('second line');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '预览 invoice.pdf' }));
    expect(screen.getByRole('dialog', { name: '附件预览: invoice.pdf' }).textContent).toContain(
      'PDF document (~3 pages',
    );
    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('renders dataset pills and imageBlockedWarning with working remove callbacks', () => {
    const onRemoveDataset = vi.fn();
    const onRemoveImages = vi.fn();

    render(
      <WorkbenchAttachmentTray
        attachments={[sampleAttachments[0]!]}
        onRemoveAttachment={vi.fn()}
        datasets={[
          {
            datasetId: 'ds-sales',
            displayName: '华东销售明细',
            description: '季度订单汇总',
            cachePolicy: { kind: 'no_store' },
            operations: ['read'],
            fields: [{ name: 'amount', label: '金额', type: 'number' }],
            providerPluginId: 'com.example.dataset',
          },
        ]}
        onRemoveDataset={onRemoveDataset}
        imageBlockedWarning={{
          message: '当前模型不支持图片输入',
          actionLabel: '移除图片',
          onRemoveImages,
        }}
      />,
    );

    expect(screen.getByText('华东销售明细')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '移除 华东销售明细' }));
    expect(onRemoveDataset).toHaveBeenCalledWith('ds-sales');

    expect(screen.getByText('当前模型不支持图片输入')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '移除图片' }));
    expect(onRemoveImages).toHaveBeenCalledTimes(1);
  });

  it('attaches SVG previewUrl and text previewText in readWorkbenchAttachmentsFromFiles', async () => {
    const svgFile = new File(['<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>'], 'phone.svg', {
      type: 'image/svg+xml',
    });
    const txtFile = new File(['alpha\nbeta\ngamma'], 'notes.txt', {
      type: 'text/plain',
    });

    const { items, warnings } = await readWorkbenchAttachmentsFromFiles([svgFile, txtFile], 0);
    expect(warnings).toEqual([]);
    expect(items).toHaveLength(2);
    expect(items[0]?.previewUrl).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    expect(items[0]?.previewText).toContain('<svg');
    expect(items[1]?.previewUrl).toBeUndefined();
    expect(items[1]?.previewText).toBe('alpha\nbeta\ngamma');
  });

  it('derives an SVG image preview on the fly for restored SVG drafts without previewUrl', () => {
    const { container } = render(
      <WorkbenchAttachmentTray
        attachments={[
          {
            id: 'att-svg-legacy',
            attachment: {
              kind: 'text',
              name: 'iphone-18-pro.svg',
              mimeType: 'image/svg+xml',
              content: '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="200"><rect width="100" height="200"/></svg>',
              size: 112,
            },
          },
        ]}
        onRemoveAttachment={vi.fn()}
      />,
    );

    const card = container.querySelector('[data-slot="workbench-attachment-card"]');
    expect(card?.getAttribute('data-category')).toBe('svg');
    const img = screen.getByAltText('iphone-18-pro.svg') as HTMLImageElement;
    expect(img.getAttribute('src')).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    expect(screen.getByText('iphone-18-pro.svg')).toBeTruthy();
  });
});
