import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createAttachmentTool } from './attachment-tool.mjs';
import { AgentAttachmentStore, formatPromptAttachmentContextBlock } from './attachments.mjs';
import type { DynamicAgentToolDescriptor } from './seed-tools.mjs';

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('agent attachments and attachment_read tool', () => {
  it('reads paginated temporary text/image attachments with auth check and formats non-vision read_with cleanly', async () => {
    const root = await mkdtemp(join(tmpdir(), 'seed-attachments-'));
    tempDirs.push(root);

    const store = new AgentAttachmentStore(root);
    await store.initialize();

    const attachmentId = '11111111-1111-4111-8111-111111111111';
    const body = 'line1\nline2\nline3\n';
    await writeFile(join(root, 'attachments', `${attachmentId}.bin`), body, 'utf8');
    await writeFile(
      join(root, 'attachments', `${attachmentId}.json`),
      JSON.stringify({
        id: attachmentId,
        auth_id: 'auth-1',
        name: 'notes.md',
        mime_type: 'text/markdown',
        size: Buffer.byteLength(body),
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        retained_at: new Date().toISOString(),
        conversation_id: 'conv-1',
      }),
      'utf8',
    );

    const tool = createAttachmentTool(store, () => 'auth-1');
    const page1 = await tool.execute(
      'tc-1',
      { attachment_id: attachmentId, offset: 2, limit: 1 },
      undefined,
      undefined,
      undefined as never,
    );
    expect(page1).toMatchObject({
      content: [{ type: 'text', text: 'line2' }],
      details: { attachment_id: attachmentId, name: 'notes.md', line_offset: 2, lines_read: 1, total_lines: 4 },
    });

    const deniedTool = createAttachmentTool(store, () => 'auth-2');
    await expect(
      deniedTool.execute('tc-2', { attachment_id: attachmentId }, undefined, undefined, undefined as never),
    ).rejects.toMatchObject({ code: 'attachment_forbidden' });

    const descriptors: DynamicAgentToolDescriptor[] = [
      {
        provider_plugin_id: 'builtin.files',
        capability_id: 'files',
        method: 'read_image',
        tool_name: 'read_image',
        description: 'Read image',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.attachment_mime_types': ['image/png'],
          'agent.required_model_input_modalities': ['image'],
        },
      },
      {
        provider_plugin_id: 'com.motusai.seed.office',
        capability_id: 'office',
        method: 'read_office_document',
        tool_name: 'read_office_document',
        description: 'Read office',
        risk: 'read',
        annotations: {
          'agent.tool': true,
          'agent.attachment_extensions': ['.pdf', '.docx'],
        },
      },
    ];
    const blockTextOnly = formatPromptAttachmentContextBlock(
      [
        { source: 'temporary', attachment_id: attachmentId, name: 'notes.md', mime_type: 'text/markdown', size: 18 },
        { source: 'workspace', path: 'docs/photo.png', name: 'photo.png', mime_type: 'image/png', size: 100 },
        { source: 'workspace', path: 'docs/spec.pdf', name: 'spec.pdf', mime_type: 'application/pdf', size: 200 },
      ],
      descriptors,
      ['text'],
      new Set(['attachment_read', 'read_image', 'read_office_document']),
    );
    expect(blockTextOnly).toContain('read_with="attachment_read"');
    expect(blockTextOnly).toContain('path="docs/photo.png" read_with="unavailable"');
    expect(blockTextOnly).toContain('path="docs/spec.pdf" read_with="read_office_document"');

    // Legacy fallback folder works when file was staged under builtin-agent/obsidian-attachments
    const legacyDir = join(root, 'legacy');
    await mkdir(legacyDir, { recursive: true });
    const legacyId = '22222222-2222-4222-8222-222222222222';
    await writeFile(join(legacyDir, `${legacyId}.bin`), 'legacy ok', 'utf8');
    await writeFile(
      join(legacyDir, `${legacyId}.json`),
      JSON.stringify({
        id: legacyId,
        auth_id: 'auth-1',
        name: 'old.txt',
        mime_type: 'text/plain',
        size: 9,
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      }),
      'utf8',
    );
    const storeWithFallback = new AgentAttachmentStore(root, [legacyDir]);
    const legacyRes = await storeWithFallback.read({ attachment_id: legacyId }, 'auth-1');
    expect(legacyRes.content).toEqual([{ type: 'text', text: 'legacy ok' }]);
  });
});
