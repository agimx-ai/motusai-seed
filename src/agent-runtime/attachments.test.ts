import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { builtinFilesCapability } from '../main/builtin-capabilities/files-capability.js';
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

  it('treats Obsidian .base/.canvas/.excalidraw and text files as readable with octet-stream mime and supports chat work-mode hint', async () => {
    const readFileMethod = builtinFilesCapability.methods.find((method) => method.name === 'read_file')!;
    const readImageMethod = builtinFilesCapability.methods.find((method) => method.name === 'read_image')!;
    const descriptors: DynamicAgentToolDescriptor[] = [
      {
        provider_plugin_id: 'builtin.files',
        capability_id: 'files',
        method: readFileMethod.name,
        tool_name: 'read_file',
        description: 'Read file',
        risk: 'read',
        annotations: readFileMethod.annotations,
      },
      {
        provider_plugin_id: 'builtin.files',
        capability_id: 'files',
        method: readImageMethod.name,
        tool_name: 'read_image',
        description: 'Read image',
        risk: 'read',
        annotations: readImageMethod.annotations,
      },
    ];

    const workBlock = formatPromptAttachmentContextBlock(
      [
        {
          source: 'workspace',
          path: '50 待产准备/待产包清单.base',
          name: '待产包清单.base',
          mime_type: 'application/octet-stream',
          size: 512,
        },
        {
          source: 'workspace',
          path: 'boards/board.canvas',
          name: 'board.canvas',
          mime_type: 'application/octet-stream',
          size: 256,
        },
        {
          source: 'filesystem',
          path: '/tmp/sketch.excalidraw',
          name: 'sketch.excalidraw',
          mime_type: 'application/octet-stream',
          size: 1024,
        },
      ],
      descriptors,
      ['text'],
      new Set(['read_file', 'read_image']),
    );
    expect(workBlock).toContain('path="50 待产准备/待产包清单.base" read_with="read_file" />');
    expect(workBlock).toContain('path="boards/board.canvas" read_with="read_file" />');
    expect(workBlock).toContain('path="/tmp/sketch.excalidraw" read_with="read_file" />');
    expect(workBlock).not.toContain('requires_work_mode="true" />');

    const chatBlock = formatPromptAttachmentContextBlock(
      [
        {
          source: 'workspace',
          path: '50 待产准备/待产包清单.base',
          name: '待产包清单.base',
          mime_type: 'application/octet-stream',
          size: 512,
        },
        {
          source: 'workspace',
          path: 'docs/photo.png',
          name: 'photo.png',
          mime_type: 'image/png',
          size: 100,
        },
      ],
      descriptors,
      ['text'],
      new Set(['attachment_read']),
      new Set(['attachment_read', 'read_file', 'read_image']),
    );
    expect(chatBlock).toContain('path="50 待产准备/待产包清单.base" read_with="read_file" requires_work_mode="true"');
    expect(chatBlock).toContain('path="docs/photo.png" read_with="unavailable"');
    expect(chatBlock).toContain('If requires_work_mode="true", call request_work_mode first');

    const root = await mkdtemp(join(tmpdir(), 'seed-base-att-'));
    tempDirs.push(root);
    const store = new AgentAttachmentStore(root);
    await store.initialize();
    const baseAttachmentId = '33333333-3333-4333-8333-333333333333';
    const baseBody = 'filters:\n  and:\n    - file.inFolder("50 待产准备")\n';
    await writeFile(join(root, 'attachments', `${baseAttachmentId}.bin`), baseBody, 'utf8');
    await writeFile(
      join(root, 'attachments', `${baseAttachmentId}.json`),
      JSON.stringify({
        id: baseAttachmentId,
        auth_id: 'auth-1',
        name: '待产包清单.base',
        mime_type: 'application/octet-stream',
        size: Buffer.byteLength(baseBody),
        created_at: new Date().toISOString(),
        expires_at: new Date(Date.now() + 60_000).toISOString(),
      }),
      'utf8',
    );
    const tempBlock = formatPromptAttachmentContextBlock(
      [
        {
          source: 'temporary',
          attachment_id: baseAttachmentId,
          name: '待产包清单.base',
          mime_type: 'application/octet-stream',
          size: Buffer.byteLength(baseBody),
        },
      ],
      descriptors,
      ['text'],
      new Set(['attachment_read']),
    );
    expect(tempBlock).toContain(`attachment_id="${baseAttachmentId}" read_with="attachment_read"`);
    const tempRead = await createAttachmentTool(store, () => 'auth-1').execute(
      'tc-base',
      { attachment_id: baseAttachmentId },
      undefined,
      undefined,
      undefined as never,
    );
    expect(tempRead.content).toEqual([{ type: 'text', text: baseBody }]);
  });
});
