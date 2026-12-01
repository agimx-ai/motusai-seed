// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  readWorkbenchAttachmentsFromFiles,
  type WorkbenchAttachmentDraft,
} from './workbench-attachments';
import { WorkbenchAttachmentTray } from './WorkbenchAttachmentTray';

describe('WorkbenchAttachmentTray', () => {
  afterEach(() => {
    cleanup();
    delete (window as { motusWindow?: unknown }).motusWindow;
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
        path: '/Users/test/mascot.jpg',
      },
      previewUrl: 'data:image/jpeg;base64,ZmFrZQ==',
    },
    {
      id: 'att-svg',
      attachment: {
        kind: 'local_file',
        path: '/Users/test/iphone-frame.svg',
        name: 'iphone-frame.svg',
        mimeType: 'image/svg+xml',
        size: 128,
      },
      previewUrl: 'data:image/svg+xml;charset=utf-8,%3Csvg%20viewBox%3D%220%200%20100%20100%22%3E%3C/svg%3E',
      previewText: '<svg viewBox="0 0 100 100"><rect width="80" height="80" /></svg>',
    },
    {
      id: 'att-txt',
      attachment: {
        kind: 'local_file',
        path: '/Users/test/test.txt',
        name: 'test.txt',
        mimeType: 'text/plain',
        size: 24,
      },
      previewText: 'hello world\nsecond line',
    },
    {
      id: 'att-mp4',
      attachment: {
        kind: 'local_file',
        path: '/Users/test/office-intro.mp4',
        name: 'office-intro.mp4',
        mimeType: 'video/mp4',
        size: 10_485_760,
      },
    },
    {
      id: 'att-mp3',
      attachment: {
        kind: 'local_file',
        path: '/Users/test/voiceover.mp3',
        name: 'voiceover.mp3',
        mimeType: 'audio/mpeg',
        size: 524_288,
      },
    },
    {
      id: 'att-pdf',
      attachment: {
        kind: 'local_file',
        path: '/Users/test/invoice.pdf',
        name: 'invoice.pdf',
        mimeType: 'application/pdf',
        size: 81920,
      },
    },
    {
      id: 'att-xlsx',
      attachment: {
        kind: 'local_file',
        path: '/Users/test/sales.xlsx',
        name: 'sales.xlsx',
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: 20480,
      },
    },
    {
      id: 'att-zip',
      attachment: {
        kind: 'local_file',
        path: '/Users/test/bundle.zip',
        name: 'bundle.zip',
        mimeType: 'application/zip',
        size: 512000,
      },
    },
  ];

  it('renders full-bleed raster image, svg, text, video (.mp4), audio (.mp3), pdf, spreadsheet, and archive cards', () => {
    const { container } = render(
      <WorkbenchAttachmentTray
        attachments={sampleAttachments}
        onRemoveAttachment={vi.fn()}
      />,
    );

    const cards = container.querySelectorAll('[data-slot="workbench-attachment-card"]');
    expect(cards).toHaveLength(8);
    expect(cards[0]?.getAttribute('data-category')).toBe('image');
    expect(cards[1]?.getAttribute('data-category')).toBe('svg');
    expect(cards[2]?.getAttribute('data-category')).toBe('text');
    expect(cards[3]?.getAttribute('data-category')).toBe('video');
    expect(cards[4]?.getAttribute('data-category')).toBe('audio');
    expect(cards[5]?.getAttribute('data-category')).toBe('pdf');
    expect(cards[6]?.getAttribute('data-category')).toBe('spreadsheet');
    expect(cards[7]?.getAttribute('data-category')).toBe('archive');

    expect(screen.getByAltText('mascot.jpg')).toBeTruthy();
    expect(cards[0]?.textContent?.trim()).toBe('');

    expect(screen.getByAltText('iphone-frame.svg')).toBeTruthy();
    expect(screen.getByText('iphone-frame.svg')).toBeTruthy();
    expect(screen.getByText(/hello world/)).toBeTruthy();
    expect(screen.getByText('test.txt')).toBeTruthy();
    expect(screen.getByText('MP4')).toBeTruthy();
    expect(screen.getByText('office-intro.mp4')).toBeTruthy();
    expect(screen.getByText('voiceover.mp3')).toBeTruthy();
    expect(screen.getByText('invoice.pdf')).toBeTruthy();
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

  it('opens SDK PreviewDialog showing local path on card click and closes on Escape or close button', () => {
    render(
      <WorkbenchAttachmentTray
        attachments={[sampleAttachments[2]!, sampleAttachments[3]!]}
        onRemoveAttachment={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '预览 test.txt' }));
    const dialog = screen.getByRole('dialog', { name: 'test.txt' });
    expect(dialog.className).toContain('seed-preview-dialog');
    expect(dialog.textContent).toContain('/Users/test/test.txt');
    expect(dialog.textContent).toContain('second line');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '预览 office-intro.mp4' }));
    expect(screen.getByRole('dialog', { name: 'office-intro.mp4' }).textContent).toContain(
      '/Users/test/office-intro.mp4',
    );
    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens SDK ImagePreview lightbox for image/svg attachments and closes on close button', async () => {
    render(
      <WorkbenchAttachmentTray
        attachments={[sampleAttachments[0]!, sampleAttachments[1]!]}
        onRemoveAttachment={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '预览 mascot.jpg' }));
    const portal = document.querySelector('.seed-image-preview');
    expect(portal).not.toBeNull();
    expect(portal?.querySelector('img[src="data:image/jpeg;base64,ZmFrZQ=="]')).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }));
    await waitFor(() => {
      expect(document.querySelector('.seed-image-preview')).toBeNull();
    });

    fireEvent.click(screen.getByRole('button', { name: '预览 iphone-frame.svg' }));
    expect(document.querySelector('.seed-image-preview')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '关闭预览' }));
    await waitFor(() => {
      expect(document.querySelector('.seed-image-preview')).toBeNull();
    });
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

  it('passes any local file (including .mp4 and >4 files) directly by disk path without copying or rejection', async () => {
    Object.defineProperty(window, 'motusWindow', {
      configurable: true,
      value: {
        getPathForFile: (file: File) => `/Users/test/${file.name}`,
      },
    });

    const files = [
      new File(['video-bytes'], 'office-intro.mp4', { type: 'video/mp4' }),
      new File(['<svg xmlns="http://www.w3.org/2000/svg"><circle r="10"/></svg>'], 'phone.svg', {
        type: 'image/svg+xml',
      }),
      new File(['alpha\nbeta'], 'notes.txt', { type: 'text/plain' }),
      new File(['zip-bytes'], 'assets.zip', { type: 'application/zip' }),
      new File(['sqlite-bytes'], 'local.sqlite', { type: 'application/octet-stream' }),
    ];

    const { items, warnings } = await readWorkbenchAttachmentsFromFiles(files);
    expect(warnings).toEqual([]);
    expect(items).toHaveLength(5);
    expect(items[0]?.attachment).toEqual({
      kind: 'local_file',
      path: '/Users/test/office-intro.mp4',
      name: 'office-intro.mp4',
      mimeType: 'video/mp4',
      size: 11,
    });
    expect(items[1]?.attachment.kind).toBe('local_file');
    expect(items[1]?.previewUrl).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
    expect(items[2]?.attachment.kind).toBe('local_file');
    expect(items[2]?.previewText).toBe('alpha\nbeta');
    expect(items[4]?.attachment).toMatchObject({
      kind: 'local_file',
      path: '/Users/test/local.sqlite',
    });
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
