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
                { id: 'm1', role: 'user', text: 'Read todo', created_at: '2026-12-03T10:00:00.000Z' },
                {
                  id: 'm2',
                  role: 'assistant',
                  text: '',
                  created_at: '2026-12-03T10:00:01.000Z',
                  phase: 'final',
                  run_id: 'run-1',
                  tool_calls: [{ id: 'tc-1', name: 'files_read', input: { path: 'notes/todo.md' } }],
                },
                {
                  id: 'm3',
                  role: 'tool',
                  text: '- finish report',
                  created_at: '2026-12-03T10:00:02.000Z',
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
          provider_plugin: { id: 'builtin.files', name: { en_US: 'Files', zh_Hans: '文件' } },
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
    expect((snapshot.body as { transcript: unknown[] }).transcript[2]).toMatchObject({
      role: 'tool',
      tool: {
        id: 'tc-1',
        name: 'files_read',
        display_name: { en_US: 'Read File', zh_Hans: '读取文件' },
        arguments: { path: 'notes/todo.md' },
        result: '- finish report',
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
        annotations: [{ path: 'notes/todo.md', comment: 'Check line 1', target: { type: 'text', text: 'finish report' } }],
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
    });
    expect((submitCall as { append_system_prompt?: string }).append_system_prompt).toContain('Follow vault rules.');
    expect((submitCall as { append_system_prompt?: string }).append_system_prompt).toContain('Preview Annotations');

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
});
