import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import {
  OBSIDIAN_BRIDGE_OWNER_ID,
  OBSIDIAN_BRIDGE_PROTOCOL_VERSION,
  ObsidianAgentBridge,
} from './obsidian-agent-bridge';
import type { BuiltinAgentOperation } from '../../shared/agent-runtime';

describe('ObsidianAgentBridge', () => {
  const dirs: string[] = [];
  let bridge: ObsidianAgentBridge | undefined;

  afterEach(() => {
    bridge?.dispose();
    bridge = undefined;
    for (const dir of dirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  function setupHarness() {
    const userData = mkdtempSync(join(tmpdir(), 'seed-obsidian-user-'));
    const vault = mkdtempSync(join(tmpdir(), 'seed-obsidian-vault-'));
    dirs.push(userData, vault);
    writeFileSync(join(vault, 'AGENTS.md'), 'Follow vault rules.', 'utf8');
    mkdirSync(join(vault, 'notes'), { recursive: true });
    writeFileSync(join(vault, 'notes', 'todo.md'), '- finish report', 'utf8');

    const calls: BuiltinAgentOperation[] = [];
    const published: Array<{ workspaceId: string; event: Record<string, unknown>; transient?: boolean }> = [];

    const agentRuntime = {
      call: vi.fn(async (operation: BuiltinAgentOperation) => {
        calls.push(operation);
        switch (operation.type) {
          case 'models.list':
            return {
              models: [
                {
                  id: 'seed/gpt-5.4',
                  name: 'GPT-5.4',
                  provider: 'seed',
                  model: 'gpt-5.4',
                  is_default: true,
                  thinking_levels: ['off', 'low', 'medium', 'high'],
                  default_thinking_level: 'medium',
                  input_modalities: ['text', 'image'],
                  output_modalities: ['text'],
                },
                {
                  id: 'openai/o3',
                  name: 'o3',
                  provider: 'openai',
                  model: 'o3',
                  is_default: false,
                  thinking_levels: ['low', 'high'],
                },
              ],
            };
          case 'skills.list':
            return {
              skills: [
                { id: 'pdf', name: 'PDF Reader', description: 'Read PDF files' },
                { id: 'canvas', name: 'Canvas Designer', description: 'Create posters' },
              ],
            };
          case 'sessions.open':
            return {
              context_id: operation.context_id,
              session_id: operation.create_new ? 'conv-2' : 'conv-1',
              profile: 'general',
            };
          case 'sessions.list':
            return {
              context_id: operation.context_id,
              active_session_id: 'conv-1',
              sessions: [
                {
                  session_id: 'conv-1',
                  title: 'Weekly Notes',
                  message_count: 2,
                  updated_at: '2026-12-03T10:00:00.000Z',
                  is_active: true,
                },
              ],
            };
          case 'sessions.rename':
            return { session_id: operation.session_id, title: operation.title.trim() };
          case 'sessions.set_model_selection':
            return { ok: true };
          case 'sessions.search':
            return {
              results: [
                {
                  id: 'conv-1',
                  title: 'Weekly Notes',
                  modified_at: '2026-12-03T10:00:00.000Z',
                  message_count: 2,
                  snippet: 'finish report',
                },
              ],
            };
          case 'sessions.get':
            return {
              context_id: operation.context_id,
              session_id: operation.session_id || 'conv-1',
              messages: [
                {
                  id: 'm1',
                  role: 'user',
                  text: 'Read todo',
                  created_at: '2026-12-03T10:00:00.000Z',
                  turn_id: 'turn-1',
                  run_id: 'run-1',
                },
                {
                  id: 'm2',
                  role: 'assistant',
                  text: '',
                  created_at: '2026-12-03T10:00:01.000Z',
                  completed_at: '2026-12-03T10:00:01.500Z',
                  phase: 'progress',
                  turn_id: 'turn-1',
                  run_id: 'run-1',
                  tool_calls: [{ id: 'tc-1', name: 'files_read', input: { path: 'notes/todo.md' } }],
                },
                {
                  id: 'm3',
                  role: 'tool',
                  text: '- finish report',
                  created_at: '2026-12-03T10:00:02.000Z',
                  turn_id: 'turn-1',
                  run_id: 'run-1',
                  phase: 'progress',
                  tool_name: 'files_read',
                  tool_call_id: 'tc-1',
                },
              ],
              pending_question: {
                question_id: 'q-1',
                run_id: 'run-9',
                questions: [{ id: 'item-1', question: 'Proceed?', options: [{ label: 'Yes' }], allow_other: true }],
                created_at: '2026-12-03T10:01:00.000Z',
              },
            };
          case 'sessions.delete':
            return { deleted: true, active_session_id: 'conv-1' };
          case 'messages.submit':
            return { run_id: 'run-42', session_id: operation.session_id, status: 'running' };
          case 'runs.steer':
            return { ok: true, queued: true };
          case 'runs.cancel':
            return { run_id: operation.run_id, status: 'cancelled' };
          case 'sessions.cancel_goal':
            return {
              goal: {
                id: 'goal-1',
                objective: 'Complete report',
                boundaries: [],
                criteria: [{ description: 'Step 1', status: 'pending', evidence: '' }],
                status: 'cancelled',
                reason: 'user_cancelled',
                detail: '',
                turns: 1,
                continuations: 0,
                updated_at: '2026-12-03T10:02:00.000Z',
              },
            };
          case 'runs.respond_work_mode':
            return { ok: true };
          case 'runs.answer_question':
            return { ok: true, resumed_run_id: 'run-43' };
          default:
            throw new Error(`Unexpected op: ${operation.type}`);
        }
      }),
    };

    bridge = new ObsidianAgentBridge({
      agentRuntime,
      userDataPath: userData,
      listToolMeta: () => ({
        files_read: {
          display_name: { en_US: 'Read File', zh_Hans: '读取文件' },
          provider_plugin: {
            plugin_id: 'builtin.files',
            name: '文件',
            icon_data_url: 'data:image/svg+xml;base64,PHN2Zy8+',
          },
        },
      }),
      publishEvent: (workspaceId, event, transient) => {
        published.push({ workspaceId, event, transient });
      },
    });

    return { bridge, vault, calls, published };
  }

  it('registers workspaces, manages conversations/models/skills, and submits chat/agent messages', async () => {
    const { bridge, vault, calls, published } = setupHarness();

    const status = await bridge.handleRequest({ kind: 'http', method: 'GET', path: '/status' });
    expect(status).toEqual({
      status: 200,
      body: {
        running: true,
        protocol_version: OBSIDIAN_BRIDGE_PROTOCOL_VERSION,
        configured: true,
        workspace_count: 0,
      },
    });

    const unauth = await bridge.handleRequest({ kind: 'http', method: 'GET', path: '/workspaces' });
    expect(unauth.status).toBe(401);

    const registered = await bridge.handleRequest({
      kind: 'http',
      method: 'POST',
      path: '/workspaces',
      auth_id: 'auth-1',
      body: { id: 'vault-1', path: vault, context_files_enabled: true },
    });
    expect(registered.status).toBe(201);
    expect(registered.body).toMatchObject({
      id: 'vault-1',
      context_files_enabled: true,
      conversation_id: 'conv-1',
    });

    const skills = await bridge.handleRequest({
      kind: 'http',
      method: 'GET',
      path: '/skills',
      query: { query: 'pdf' },
      auth_id: 'auth-1',
    });
    expect(skills).toEqual({
      status: 200,
      body: { skills: [{ id: 'pdf', name: 'PDF Reader', description: 'Read PDF files' }] },
    });

    const listConvs = await bridge.handleRequest({
      kind: 'http',
      method: 'GET',
      path: '/workspaces/vault-1/conversations',
      auth_id: 'auth-1',
    });
    expect(listConvs.status).toBe(200);
    expect(listConvs.body).toEqual([
      {
        id: 'conv-1',
        title: 'Weekly Notes',
        modified_at: '2026-12-03T10:00:00.000Z',
        message_count: 2,
        current: true,
      },
    ]);

    const snapshot = await bridge.handleRequest({
      kind: 'http',
      method: 'GET',
      path: '/workspaces/vault-1/conversations/conv-1/state',
      auth_id: 'auth-1',
    });
    expect(snapshot.status).toBe(200);
    expect(snapshot.body).toMatchObject({
      conversation_id: 'conv-1',
      execution_modes: ['chat', 'agent', 'goal'],
      preview_annotations_version: 3,
      run: { running: false, run_id: null },
      question: { id: 'q-1', question: 'Proceed?', options: [{ label: 'Yes' }], allow_custom: true },
    });
    const transcript = (snapshot.body as { transcript: Array<Record<string, unknown>> }).transcript;
    expect(transcript).toHaveLength(2);
    expect(transcript[0]).toMatchObject({
      role: 'user',
      turn_id: 'turn-1',
      run_id: 'run-1',
    });
    expect(transcript[1]).toMatchObject({
      role: 'tool',
      turn_id: 'turn-1',
      run_id: 'run-1',
      phase: 'progress',
      tool: {
        id: 'tc-1',
        name: 'files_read',
        display_name: { en_US: 'Read File', zh_Hans: '读取文件' },
        arguments: { path: 'notes/todo.md' },
        result: '- finish report',
        provider_plugin: {
          plugin_id: 'builtin.files',
          name: '文件',
          icon_data_url: 'data:image/svg+xml;base64,PHN2Zy8+',
        },
      },
    });

    const switchedModel = await bridge.handleRequest({
      kind: 'http',
      method: 'POST',
      path: '/workspaces/vault-1/conversations/conv-1/model',
      auth_id: 'auth-1',
      body: { profile_id: 'openai/o3' },
    });
    expect(switchedModel).toEqual({
      status: 200,
      body: { profile_id: 'openai/o3', thinking_level: 'low', thinking_levels: ['low', 'high'] },
    });

    const staged = await bridge.handleRequest({
      kind: 'http',
      method: 'POST',
      path: '/attachments',
      auth_id: 'auth-1',
      headers: {
        'content-type': 'text/plain',
        'x-seed-attachment-name': encodeURIComponent('note.txt'),
      },
      raw_body_base64: Buffer.from('hello obsidian').toString('base64'),
    });
    expect(staged.status).toBe(201);
    const attachmentId = (staged.body as { attachment_id: string }).attachment_id;

    const chatMsg = await bridge.handleRequest({
      kind: 'http',
      method: 'POST',
      path: '/workspaces/vault-1/conversations/conv-1/messages',
      auth_id: 'auth-1',
      body: {
        text: 'Summarize',
        execution_mode: 'chat',
        attachments: [{ source: 'temporary', attachment_id: attachmentId, name: 'note.txt', mime_type: 'text/plain', size: 14 }],
        annotations: [
          {
            id: 'ann-1',
            path: 'notes/todo.md',
            file_name: 'todo.md',
            file_mtime: 1700000000,
            view_type: 'markdown',
            comment: 'Check line 1',
            target: {
              type: 'text',
              text: 'finish report',
              source_range: { from: { line: 0, ch: 2 }, to: { line: 0, ch: 15 } },
            },
          },
        ],
      },
    });
    expect(chatMsg).toEqual({ status: 202, body: { run_id: 'run-42', conversation_id: 'conv-1' } });

    const submitCall = calls.find((item) => item.type === 'messages.submit');
    expect(submitCall).toMatchObject({
      type: 'messages.submit',
      owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
      profile: 'general',
      model: 'openai/o3',
      thinking: 'low',
      tool_policy: 'chat',
      prompt_attachments: [
        { source: 'temporary', attachment_id: attachmentId, name: 'note.txt', mime_type: 'text/plain', size: 14 },
      ],
      annotations: [
        expect.objectContaining({
          id: 'ann-1',
          path: 'notes/todo.md',
          target: expect.objectContaining({
            type: 'text',
            source_range: { from: { line: 0, ch: 2 }, to: { line: 0, ch: 15 } },
          }),
        }),
      ],
    });
    expect((submitCall as { append_system_prompt?: string }).append_system_prompt).toContain('Follow vault rules.');
    expect((submitCall as { append_system_prompt?: string }).append_system_prompt).not.toContain('Preview Annotations');

    const goalStarted = await bridge.handleRequest({
      kind: 'http',
      method: 'POST',
      path: '/workspaces/vault-1/conversations/conv-1/messages',
      auth_id: 'auth-1',
      body: { text: 'Run goal', execution_mode: 'goal', goal: true },
    });
    expect(goalStarted.status).toBe(202);
    expect(calls.at(-1)).toMatchObject({
      type: 'messages.submit',
      execution_mode: 'goal',
      goal: { kind: 'start' },
      tool_policy: 'default',
    });

    for (const badBody of [
      { text: 'Missing flag', execution_mode: 'goal' },
      { text: 'Mismatch', execution_mode: 'chat', goal: true },
      { text: '', execution_mode: 'goal', goal: true },
    ]) {
      const rejected = await bridge.handleRequest({
        kind: 'http',
        method: 'POST',
        path: '/workspaces/vault-1/conversations/conv-1/messages',
        auth_id: 'auth-1',
        body: badBody,
      });
      expect(rejected.status).toBe(400);
    }

    const cancelledGoal = await bridge.handleRequest({
      kind: 'http',
      method: 'POST',
      path: '/workspaces/vault-1/conversations/conv-1/goal/cancel',
      auth_id: 'auth-1',
      body: {},
    });
    expect(cancelledGoal.status).toBe(200);
    expect(cancelledGoal.body).toMatchObject({ goal: { status: 'cancelled', reason: 'user_cancelled' } });
    expect(published.some((item) => item.event.type === 'goal.changed')).toBe(true);

    const answered = await bridge.handleRequest({
      kind: 'http',
      method: 'POST',
      path: '/workspaces/vault-1/conversations/conv-1/questions/q-1/answer',
      auth_id: 'auth-1',
      body: { answer: 'Yes' },
    });
    expect(answered).toEqual({ status: 200, body: { answered: true } });

    expect(published.some((item) => item.event.type === 'model.changed')).toBe(true);
  });

  it('translates agent-runtime run events into Obsidian BrainEvent SSE envelopes', async () => {
    const { bridge, vault, published } = setupHarness();
    await bridge.handleRequest({
      kind: 'http',
      method: 'POST',
      path: '/workspaces',
      auth_id: 'auth-1',
      body: { id: 'vault-1', path: vault },
    });

    const ts = '2026-12-03T10:00:00.000Z';
    bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-1', 'conv-1', 'run-1', {
      cursor: 1,
      run_id: 'run-1',
      session_id: 'conv-1',
      type: 'run.started',
      created_at: ts,
      payload: {},
    });
    bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-1', 'conv-1', 'run-1', {
      cursor: 2,
      run_id: 'run-1',
      session_id: 'conv-1',
      type: 'tool.started',
      created_at: ts,
      payload: { tool_call_id: 'tc-1', tool_name: 'files_read', input: { path: 'a.md' } },
    });
    bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-1', 'conv-1', 'run-1', {
      cursor: 3,
      run_id: 'run-1',
      session_id: 'conv-1',
      type: 'tool.completed',
      created_at: ts,
      payload: { tool_call_id: 'tc-1', tool_name: 'files_read', result_text: 'ok', is_error: false },
    });
    bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-1', 'conv-1', 'run-1', {
      cursor: 4,
      run_id: 'run-1',
      session_id: 'conv-1',
      type: 'assistant.started',
      created_at: ts,
      payload: {},
    });
    bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-1', 'conv-1', 'run-1', {
      cursor: 5,
      run_id: 'run-1',
      session_id: 'conv-1',
      type: 'assistant.delta',
      created_at: ts,
      payload: { delta: 'Done' },
    });
    bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-1', 'conv-1', 'run-1', {
      cursor: 6,
      run_id: 'run-1',
      session_id: 'conv-1',
      type: 'assistant.message',
      created_at: ts,
      payload: { text: 'Done', created_at: ts, completed_at: ts },
    });
    bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-1', 'conv-1', 'run-1', {
      cursor: 7,
      run_id: 'run-1',
      session_id: 'conv-1',
      type: 'run.completed',
      created_at: ts,
      payload: {},
    });

    expect(published.map((item) => item.event.type)).toEqual([
      'run.started',
      'tool.started',
      'tool.completed',
      'assistant.started',
      'assistant.delta',
      'assistant.completed',
      'run.completed',
    ]);
    expect(published[1]!.event).toMatchObject({
      type: 'tool.started',
      tool: { id: 'tc-1', name: 'files_read', display_name: { zh_Hans: '读取文件' }, arguments: { path: 'a.md' } },
    });
    expect(published[4]!.transient).toBe(true);
    expect(published[5]!.event).toMatchObject({ type: 'assistant.completed', text: 'Done', execution_mode: 'agent' });
  });

  it('handles work_mode.requested, execution-mode-requests respond, and suppresses interactive tool cards', async () => {
    const { bridge, vault, calls, published } = setupHarness();
    await bridge.handleRequest({
      kind: 'http',
      method: 'POST',
      path: '/workspaces',
      auth_id: 'auth-1',
      body: { id: 'vault-1', path: vault },
    });

    await bridge.handleRequest({
      kind: 'http',
      method: 'POST',
      path: '/workspaces/vault-1/conversations/conv-1/messages',
      auth_id: 'auth-1',
      body: { text: 'Check project index', execution_mode: 'chat' },
    });

    const ts = '2026-12-03T10:05:00.000Z';
    bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-1', 'conv-1', 'run-42', {
      cursor: 1,
      run_id: 'run-42',
      session_id: 'conv-1',
      type: 'tool.started',
      created_at: ts,
      payload: { tool_call_id: 'wm-1', tool_name: 'request_work_mode', input: { reason: '读取目录' } },
    });
    bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-1', 'conv-1', 'run-42', {
      cursor: 2,
      run_id: 'run-42',
      session_id: 'conv-1',
      type: 'work_mode.requested',
      created_at: ts,
      payload: { request: { id: 'wm-1', reason: '读取目录' } },
    });

    expect(published.some((p) => p.event.type === 'tool.started')).toBe(false);
    expect(published.at(-1)?.event).toEqual({
      type: 'execution-mode-request.changed',
      conversation_id: 'conv-1',
      run_id: 'run-42',
      request: { id: 'wm-1', reason: '读取目录' },
    });

    const wrongClient = await bridge.handleRequest({
      kind: 'http',
      method: 'POST',
      path: '/workspaces/vault-1/conversations/conv-1/execution-mode-requests/wm-1/respond',
      auth_id: 'auth-other',
      body: { allowed: true },
    });
    expect(wrongClient.status).toBe(400);

    const approved = await bridge.handleRequest({
      kind: 'http',
      method: 'POST',
      path: '/workspaces/vault-1/conversations/conv-1/execution-mode-requests/wm-1/respond',
      auth_id: 'auth-1',
      body: { allowed: true },
    });
    expect(approved).toEqual({ status: 200, body: { responded: true } });
    expect(calls.at(-1)).toEqual({
      type: 'runs.respond_work_mode',
      owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
      run_id: 'run-42',
      request_id: 'wm-1',
      allowed: true,
      auth_id: 'auth-1',
    });

    bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-1', 'conv-1', 'run-42', {
      cursor: 3,
      run_id: 'run-42',
      session_id: 'conv-1',
      type: 'execution_mode.changed',
      created_at: ts,
      payload: { transition_id: 'tr-1', execution_mode: 'agent' },
    });
    bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-1', 'conv-1', 'run-42', {
      cursor: 4,
      run_id: 'run-42',
      session_id: 'conv-1',
      type: 'work_mode.responded',
      created_at: ts,
      payload: { request_id: 'wm-1', allowed: true },
    });
    bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-1', 'conv-1', 'run-42', {
      cursor: 5,
      run_id: 'run-42',
      session_id: 'conv-1',
      type: 'tool.completed',
      created_at: ts,
      payload: { tool_call_id: 'wm-1', tool_name: 'request_work_mode', result_text: 'ok', is_error: false },
    });

    expect(published.some((p) => p.event.type === 'tool.completed')).toBe(false);
    expect(published.some((p) => p.event.type === 'execution-mode.changed')).toBe(true);
  });

  it('groups transcript turns with progress/final phases, omits empty tool-call assistant rows, and forwards tool errors', async () => {
    const { vault } = setupHarness();
    const calls: BuiltinAgentOperation[] = [];
    const published: Array<{ workspaceId: string; event: Record<string, unknown>; transient?: boolean }> = [];
    const customBridge = new ObsidianAgentBridge({
      agentRuntime: {
        call: vi.fn(async (op: BuiltinAgentOperation) => {
          calls.push(op);
          if (op.type === 'sessions.open') {
            return { context_id: op.context_id, session_id: 'conv-exec', profile: 'general' };
          }
          if (op.type === 'sessions.get') {
            return {
              context_id: op.context_id,
              session_id: op.session_id || 'conv-exec',
              messages: [
                {
                  id: 'u1',
                  role: 'user',
                  text: '看看我的 AGENTS.md',
                  created_at: '2026-12-08T09:51:00.000Z',
                  turn_id: 'turn-1',
                  run_id: 'run-exec-1',
                  execution_mode: 'agent',
                },
                {
                  id: 'a-empty',
                  role: 'assistant',
                  text: '',
                  created_at: '2026-12-08T09:51:01.000Z',
                  completed_at: '2026-12-08T09:51:02.000Z',
                  turn_id: 'turn-1',
                  run_id: 'run-exec-1',
                  phase: 'progress',
                  tool_calls: [{ id: 'tc-find', name: 'find_files', input: { pattern: '**/AGENTS.md' } }],
                },
                {
                  id: 't-find',
                  role: 'tool',
                  text: '[]',
                  created_at: '2026-12-08T09:51:03.000Z',
                  turn_id: 'turn-1',
                  run_id: 'run-exec-1',
                  phase: 'progress',
                  tool_name: 'find_files',
                  tool_call_id: 'tc-find',
                  tool_is_error: false,
                },
                {
                  id: 'a-prog',
                  role: 'assistant',
                  text: '我先列出根目录确认位置。',
                  created_at: '2026-12-08T09:51:04.000Z',
                  completed_at: '2026-12-08T09:51:05.000Z',
                  turn_id: 'turn-1',
                  run_id: 'run-exec-1',
                  phase: 'progress',
                  tool_calls: [{ id: 'tc-ls', name: 'list_directory', input: { path: '' } }],
                },
                {
                  id: 't-ls',
                  role: 'tool',
                  text: 'Permission denied',
                  created_at: '2026-12-08T09:51:06.000Z',
                  turn_id: 'turn-1',
                  run_id: 'run-exec-1',
                  phase: 'progress',
                  tool_name: 'list_directory',
                  tool_call_id: 'tc-ls',
                  tool_is_error: true,
                },
                {
                  id: 'a-ask',
                  role: 'assistant',
                  text: '',
                  created_at: '2026-12-08T09:51:07.000Z',
                  turn_id: 'turn-1',
                  run_id: 'run-exec-1',
                  phase: 'progress',
                  tool_calls: [{ id: 'tc-ask', name: 'ask_user', input: { question: '确认目录？' } }],
                },
                {
                  id: 't-ask',
                  role: 'tool',
                  text: 'User answered: 根目录',
                  created_at: '2026-12-08T09:51:08.000Z',
                  turn_id: 'turn-1',
                  run_id: 'run-exec-1',
                  phase: 'progress',
                  tool_name: 'ask_user',
                  tool_call_id: 'tc-ask',
                },
                {
                  id: 'a-wm',
                  role: 'assistant',
                  text: '',
                  created_at: '2026-12-08T09:51:08.500Z',
                  turn_id: 'turn-1',
                  run_id: 'run-exec-1',
                  phase: 'progress',
                  tool_calls: [{ id: 'tc-wm', name: 'request_work_mode', input: { reason: '读文件' } }],
                },
                {
                  id: 't-wm',
                  role: 'tool',
                  text: 'approved',
                  created_at: '2026-12-08T09:51:09.000Z',
                  turn_id: 'turn-1',
                  run_id: 'run-exec-1',
                  phase: 'progress',
                  tool_name: 'request_work_mode',
                  tool_call_id: 'tc-wm',
                },
                {
                  id: 'a-final',
                  role: 'assistant',
                  text: '已检查 AGENTS.md。',
                  created_at: '2026-12-08T09:51:10.000Z',
                  completed_at: '2026-12-08T09:51:12.000Z',
                  turn_id: 'turn-1',
                  run_id: 'run-exec-1',
                  phase: 'final',
                },
              ],
            };
          }
          throw new Error(`Unexpected op: ${op.type}`);
        }),
      },
      userDataPath: vault,
      listToolMeta: () => ({}),
      publishEvent: (workspaceId, event, transient) => {
        published.push({ workspaceId, event, transient });
      },
    });

    try {
      await customBridge.handleRequest({
        kind: 'http',
        method: 'POST',
        path: '/workspaces',
        auth_id: 'auth-1',
        body: { id: 'vault-exec', path: vault },
      });

      const snap = await customBridge.handleRequest({
        kind: 'http',
        method: 'GET',
        path: '/workspaces/vault-exec/conversations/conv-exec/state',
        auth_id: 'auth-1',
      });
      expect(snap.status).toBe(200);
      const transcript = (snap.body as { transcript: Array<Record<string, unknown>> }).transcript;

      // Empty tool-call assistant bubbles & request_work_mode are dropped; ask_user is retained.
      expect(transcript.map((item) => item.role)).toEqual(['user', 'tool', 'assistant', 'tool', 'tool', 'assistant']);
      expect(transcript.every((item) => item.turn_id === 'turn-1' && item.run_id === 'run-exec-1')).toBe(true);
      expect(transcript[2]).toMatchObject({
        role: 'assistant',
        phase: 'progress',
        text: '我先列出根目录确认位置。',
      });
      expect(transcript[3]).toMatchObject({
        role: 'tool',
        phase: 'progress',
        error: true,
        tool: { id: 'tc-ls', name: 'list_directory' },
      });
      expect(transcript[4]).toMatchObject({
        role: 'tool',
        phase: 'progress',
        tool: { id: 'tc-ask', name: 'ask_user' },
      });
      expect(transcript[5]).toMatchObject({
        role: 'assistant',
        phase: 'final',
        text: '已检查 AGENTS.md。',
        completed_at: '2026-12-08T09:51:12.000Z',
      });

      // Live SSE: empty assistant.message must NOT emit assistant.completed; failed tool sets tool.error=true
      customBridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-exec', 'conv-exec', 'run-live', {
        cursor: 1,
        run_id: 'run-live',
        session_id: 'conv-exec',
        type: 'run.started',
        created_at: '2026-12-08T09:52:00.000Z',
        payload: {},
      });
      customBridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-exec', 'conv-exec', 'run-live', {
        cursor: 2,
        run_id: 'run-live',
        session_id: 'conv-exec',
        type: 'assistant.message',
        created_at: '2026-12-08T09:52:01.000Z',
        payload: { text: '', stop_reason: 'toolUse' },
      });
      customBridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-exec', 'conv-exec', 'run-live', {
        cursor: 3,
        run_id: 'run-live',
        session_id: 'conv-exec',
        type: 'tool.completed',
        created_at: '2026-12-08T09:52:02.000Z',
        payload: { tool_call_id: 'tc-err', tool_name: 'read_file', result_text: 'not found', is_error: true },
      });

      expect(published.some((p) => p.event.type === 'assistant.completed')).toBe(false);
      expect(published.at(-1)?.event).toMatchObject({
        type: 'tool.completed',
        tool: { id: 'tc-err', name: 'read_file', error: true, result: 'not found' },
      });
    } finally {
      customBridge.dispose();
    }
  });

  it('injects workspace Markdown link rules, relays auto-title events, and hides non-active empty sessions', async () => {
    const vault = mkdtempSync(join(tmpdir(), 'seed-obsidian-links-'));
    dirs.push(vault);
    const calls: BuiltinAgentOperation[] = [];
    const published: Array<{ workspaceId: string; event: Record<string, unknown> }> = [];
    const bridge = new ObsidianAgentBridge({
      agentRuntime: {
        call: vi.fn(async (op: BuiltinAgentOperation) => {
          calls.push(op);
          if (op.type === 'sessions.open') {
            return { context_id: op.context_id, session_id: 'conv-active', profile: 'general' };
          }
          if (op.type === 'models.list') {
            return {
              models: [
                {
                  id: 'openai/gpt-4o',
                  provider: 'openai',
                  model: 'gpt-4o',
                  name: 'GPT-4o',
                  is_default: true,
                  thinking_levels: ['off'],
                },
              ],
            };
          }
          if (op.type === 'messages.submit') {
            return { run_id: 'run-links', session_id: op.session_id, status: 'running' };
          }
          if (op.type === 'sessions.list') {
            return {
              context_id: op.context_id,
              active_session_id: 'conv-active',
              sessions: [
                {
                  session_id: 'conv-active',
                  title: '',
                  message_count: 0,
                  updated_at: '2026-12-10T08:43:00.000Z',
                  is_active: true,
                },
                {
                  session_id: 'conv-stale-empty',
                  title: '',
                  message_count: 0,
                  updated_at: '2026-12-10T08:43:00.000Z',
                  is_active: false,
                },
                {
                  session_id: 'conv-real',
                  title: '项目任务清单整理',
                  message_count: 4,
                  updated_at: '2026-12-10T08:40:00.000Z',
                  is_active: false,
                },
              ],
            };
          }
          throw new Error(`Unexpected op: ${op.type}`);
        }),
      },
      userDataPath: vault,
      listToolMeta: () => ({}),
      publishEvent: (workspaceId, event) => {
        published.push({ workspaceId, event });
      },
    });

    try {
      await bridge.handleRequest({
        kind: 'http',
        method: 'POST',
        path: '/workspaces',
        auth_id: 'auth-1',
        body: { id: 'vault-links', path: vault },
      });

      const submitted = await bridge.handleRequest({
        kind: 'http',
        method: 'POST',
        path: '/workspaces/vault-links/conversations/conv-active/messages',
        auth_id: 'auth-1',
        body: { text: '打开项目任务清单', execution_mode: 'agent' },
      });
      expect(submitted.status).toBe(202);
      const submitOp = calls.find((op) => op.type === 'messages.submit') as
        | Extract<BuiltinAgentOperation, { type: 'messages.submit' }>
        | undefined;
      expect(submitOp?.append_system_prompt).toContain('[说明](<工作区相对路径>)');
      expect(submitOp?.append_system_prompt).toContain('file://');

      const listRes = await bridge.handleRequest({
        kind: 'http',
        method: 'GET',
        path: '/workspaces/vault-links/conversations',
        auth_id: 'auth-1',
      });
      expect(listRes.status).toBe(200);
      expect(listRes.body).toEqual([
        {
          id: 'conv-active',
          title: 'New conversation',
          modified_at: '2026-12-10T08:43:00.000Z',
          message_count: 0,
          current: true,
        },
        {
          id: 'conv-real',
          title: '项目任务清单整理',
          modified_at: '2026-12-10T08:40:00.000Z',
          message_count: 4,
          current: false,
        },
      ]);

      bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-links', 'conv-active', 'run-finished', {
        cursor: 5,
        run_id: 'run-finished',
        session_id: 'conv-active',
        type: 'session.title_changed',
        created_at: '2026-12-10T08:44:00.000Z',
        payload: { title: '项目任务清单整理' },
      });
      expect(published.at(-1)).toEqual({
        workspaceId: 'vault-links',
        event: {
          type: 'conversation.title-changed',
          conversation_id: 'conv-active',
          run_id: 'run-finished',
        },
      });
    } finally {
      bridge.dispose();
    }
  });

  it('forwards approval_mode, relays capability-approval.changed, and dispatches POST /approvals/:id/respond', async () => {
    const vault = mkdtempSync(join(tmpdir(), 'seed-obsidian-approval-'));
    dirs.push(vault);
    const calls: BuiltinAgentOperation[] = [];
    const published: Array<{ workspaceId: string; event: Record<string, unknown> }> = [];
    const bridge = new ObsidianAgentBridge({
      agentRuntime: {
        call: vi.fn(async (op: BuiltinAgentOperation) => {
          calls.push(op);
          if (op.type === 'sessions.open') {
            return { context_id: op.context_id, session_id: 'conv-1', profile: 'general' };
          }
          if (op.type === 'models.list') {
            return {
              models: [
                {
                  id: 'openai/gpt-4o',
                  provider: 'openai',
                  model: 'gpt-4o',
                  name: 'GPT-4o',
                  is_default: true,
                  thinking_levels: ['off'],
                },
              ],
            };
          }
          if (op.type === 'messages.submit') {
            return { run_id: 'run-apr', session_id: op.session_id, status: 'running' };
          }
          if (op.type === 'runs.respond_approval') {
            return { ok: true };
          }
          if (op.type === 'sessions.get') {
            return {
              context_id: op.context_id,
              session_id: op.session_id || 'conv-1',
              title: 'Approval Test',
              messages: [],
              run: {
                run_id: 'run-apr',
                context_id: op.context_id,
                session_id: 'conv-1',
                owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
                profile: 'general',
                status: 'running',
                started_at: '2026-12-10T09:00:00.000Z',
                pending_capability_approval: {
                  id: 'apr-1',
                  provider_plugin_id: 'builtin.files',
                  capability: 'files',
                  capability_version: 1,
                  capability_label: 'Files',
                  method: 'write_file',
                  method_label: 'write_file',
                  risk: 'write',
                  arguments: { path: 'a.md' },
                },
              },
            };
          }
          throw new Error(`Unexpected op: ${op.type}`);
        }),
      },
      userDataPath: vault,
      listToolMeta: () => ({}),
      publishEvent: (workspaceId, event) => {
        published.push({ workspaceId, event });
      },
    });

    try {
      await bridge.handleRequest({
        kind: 'http',
        method: 'POST',
        path: '/workspaces',
        auth_id: 'auth-owner',
        body: { id: 'vault-apr', path: vault },
      });

      const subRes = await bridge.handleRequest({
        kind: 'http',
        method: 'POST',
        path: '/workspaces/vault-apr/conversations/conv-1/messages',
        auth_id: 'auth-owner',
        body: { text: 'Edit a.md', execution_mode: 'agent', approval_mode: 'request_approval' },
      });
      expect(subRes.status).toBe(202);
      const submitOp = calls.find((op) => op.type === 'messages.submit') as Extract<
        BuiltinAgentOperation,
        { type: 'messages.submit' }
      >;
      expect(submitOp.approval_mode).toBe('request_approval');
      expect(submitOp.auth_id).toBe('auth-owner');

      bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-apr', 'conv-1', 'run-apr', {
        cursor: 2,
        run_id: 'run-apr',
        session_id: 'conv-1',
        type: 'approval.changed',
        created_at: '2026-12-10T09:00:01.000Z',
        payload: {
          approval: {
            id: 'apr-1',
            provider_plugin_id: 'builtin.files',
            capability: 'files',
            capability_version: 1,
            capability_label: 'Files',
            method: 'write_file',
            method_label: 'write_file',
            risk: 'write',
            arguments: { path: 'a.md' },
          },
        },
      });
      expect(published.at(-1)?.event).toMatchObject({
        type: 'capability-approval.changed',
        conversation_id: 'conv-1',
        approval: { id: 'apr-1', method: 'write_file' },
      });

      const stateRes = await bridge.handleRequest({
        kind: 'http',
        method: 'GET',
        path: '/workspaces/vault-apr/conversations/conv-1/state',
        auth_id: 'auth-owner',
      });
      expect(stateRes.status).toBe(200);
      expect((stateRes.body as { capability_approval: unknown }).capability_approval).toMatchObject({
        id: 'apr-1',
        method: 'write_file',
      });

      const steerBlocked = await bridge.handleRequest({
        kind: 'http',
        method: 'POST',
        path: '/workspaces/vault-apr/conversations/conv-1/steer',
        auth_id: 'auth-owner',
        body: { run_id: 'run-apr', text: 'stop' },
      });
      expect(steerBlocked.status).toBe(409);

      const wrongClient = await bridge.handleRequest({
        kind: 'http',
        method: 'POST',
        path: '/workspaces/vault-apr/conversations/conv-1/approvals/apr-1/respond',
        auth_id: 'auth-other',
        body: { allowed: true },
      });
      expect(wrongClient.status).toBe(400);

      const approved = await bridge.handleRequest({
        kind: 'http',
        method: 'POST',
        path: '/workspaces/vault-apr/conversations/conv-1/approvals/apr-1/respond',
        auth_id: 'auth-owner',
        body: { allowed: true },
      });
      expect(approved.status).toBe(200);
      expect(calls.at(-1)).toEqual({
        type: 'runs.respond_approval',
        owner_id: OBSIDIAN_BRIDGE_OWNER_ID,
        run_id: 'run-apr',
        approval_id: 'apr-1',
        auth_id: 'auth-owner',
        allowed: true,
      });

      bridge.handleRunEvent(OBSIDIAN_BRIDGE_OWNER_ID, 'vault-apr', 'conv-1', 'run-apr', {
        cursor: 3,
        run_id: 'run-apr',
        session_id: 'conv-1',
        type: 'run.retrying',
        created_at: '2026-12-10T09:00:02.000Z',
        payload: { attempt: 1, max_attempts: 5, delay_ms: 500, error: 'rate limit' },
      });
      expect(published.at(-1)?.event).toMatchObject({
        type: 'run.retrying',
        conversation_id: 'conv-1',
        attempt: 1,
        max_attempts: 5,
        delay_ms: 500,
        error: 'rate limit',
      });
    } finally {
      bridge.dispose();
    }
  });

  it('uses cached models.list (force: false) on status, model selection, and message submit hot paths', async () => {
    const { bridge, vault, calls } = setupHarness();
    try {
      await bridge.handleRequest({ kind: 'http', method: 'GET', path: '/status' });
      await bridge.handleRequest({
        kind: 'http',
        method: 'POST',
        path: '/workspaces',
        auth_id: 'auth-cache',
        body: { id: 'vault-cache', path: vault },
      });
      await bridge.handleRequest({
        kind: 'http',
        method: 'GET',
        path: '/workspaces/vault-cache/conversations/conv-1/model',
        auth_id: 'auth-cache',
      });
      await bridge.handleRequest({
        kind: 'http',
        method: 'POST',
        path: '/workspaces/vault-cache/conversations/conv-1/messages',
        auth_id: 'auth-cache',
        body: { text: 'Hello' },
      });

      const modelListCalls = calls.filter(
        (op): op is Extract<BuiltinAgentOperation, { type: 'models.list' }> => op.type === 'models.list',
      );
      expect(modelListCalls.length).toBeGreaterThanOrEqual(3);
      expect(modelListCalls.every((op) => op.force === false)).toBe(true);
    } finally {
      bridge.dispose();
    }
  });
});
