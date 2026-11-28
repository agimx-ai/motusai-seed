import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { closeSync, openSync, writeSync } from 'node:fs';
import { mkdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import {
  SeedPluginError,
  type CapabilityDefinition,
  type CapabilityMethod,
  type SeedInvocation,
  type TranslationMessages,
} from '@motus-ai/seed-sdk';

const DEFAULT_TIMEOUT_SECONDS = 120;
const MAX_TIMEOUT_SECONDS = 600;
const MAX_VISIBLE_OUTPUT_BYTES = 64 * 1024;

const commandInput = {
  type: 'object',
  properties: {
    command: { type: 'string', minLength: 1, maxLength: 100_000 },
    timeout: { type: 'number', minimum: 1, maximum: 600 },
  },
  required: ['command'],
  additionalProperties: false,
} as const;

const commandOutput = {
  type: 'object',
  properties: {
    output: { type: 'string' },
    exit_code: { type: ['number', 'null'] },
    timed_out: { type: 'boolean' },
    truncated: { type: 'boolean' },
    duration_ms: { type: 'number' },
    full_output_path: { type: 'string' },
  },
  required: ['output', 'exit_code', 'timed_out', 'truncated', 'duration_ms'],
  additionalProperties: false,
} as const;

function commandMethod(
  name: string,
  platforms: CapabilityMethod['platforms'],
  annotations: Record<string, unknown> = {},
): CapabilityMethod {
  return {
    name,
    displayNameKey: `capabilities.terminal.methods.${name}.display_name`,
    descriptionKey: `capabilities.terminal.methods.${name}.description`,
    platforms,
    risk: 'control',
    inputSchema: commandInput,
    outputSchema: commandOutput,
    annotations: {
      'agent.tool': true,
      'agent.tool_name': name,
      'agent.cancel_method': 'cancel',
      'agent.command_argument': 'command',
      ...annotations,
    },
  };
}

export const builtinTerminalCapability: CapabilityDefinition = {
  id: 'terminal',
  version: 1,
  descriptionKey: 'capabilities.terminal.description',
  methods: [
    commandMethod('run_bash_command', ['darwin', 'linux'], {
      'agent.read_tool_alternatives': {
        pwd: 'list_filesystem_roots',
        ls: 'list_directory',
        find: 'find_files',
        grep: 'search_file_contents',
        rg: 'search_file_contents',
        cat: 'read_file',
        head: 'read_file',
        tail: 'read_file',
      },
    }),
    commandMethod('run_powershell_command', ['win32']),
    {
      name: 'cancel',
      displayNameKey: 'capabilities.terminal.methods.cancel.display_name',
      descriptionKey: 'capabilities.terminal.methods.cancel.description',
      risk: 'read',
      annotations: { 'agent.tool': true, 'agent.hidden': true },
      inputSchema: {
        type: 'object',
        properties: { request_id: { type: 'string', minLength: 1 } },
        required: ['request_id'],
        additionalProperties: false,
      },
      outputSchema: {
        type: 'object',
        properties: { cancelled: { type: 'boolean' } },
        required: ['cancelled'],
        additionalProperties: false,
      },
    },
  ],
};

export const builtinTerminalTranslations: Record<string, TranslationMessages> = {
  'zh-CN': {
    plugin: {
      name: '终端',
      description: '在本地工作区执行完成任务所需的命令。',
    },
    capabilities: {
      terminal: {
        description: '在当前 Agent 工作目录中执行本机终端命令。',
        methods: {
          run_bash_command: {
            display_name: '执行 Bash 命令',
            description: '执行 Bash 命令，可设置超时时间。',
          },
          run_powershell_command: {
            display_name: '执行 PowerShell 命令',
            description: '在 Agent 工作目录中执行 Windows PowerShell 5.1 命令，可设置超时；使用 PowerShell 语法，不要使用 Bash 或 CMD 语法。',
          },
          cancel: {
            display_name: '取消操作',
            description: '取消当前调用方正在执行的终端命令。',
          },
        },
        errors: {
          invalid_arguments: '命令不能为空。',
          method_not_supported: 'Terminal 不支持方法：{{method}}',
          plugin_invoke_error: '终端无法完成命令。',
          command_cancelled: '命令已取消。',
          workspace_invalid: 'Agent 工作目录不是有效目录。',
          workspace_required: '终端调用缺少 Agent 工作目录。',
        },
      },
    },
  },
  'en-US': {
    plugin: {
      name: 'Terminal',
      description: 'Run commands needed to complete tasks in the local workspace.',
    },
    capabilities: {
      terminal: {
        description: 'Execute native shell commands in the current Agent working directory.',
        methods: {
          run_bash_command: {
            display_name: 'Run Bash command',
            description: 'Execute a Bash command with an optional timeout.',
          },
          run_powershell_command: {
            display_name: 'Run PowerShell command',
            description:
              'Execute a Windows PowerShell 5.1 command in the Agent workspace with an optional timeout. Use PowerShell syntax, not Bash or CMD syntax.',
          },
          cancel: {
            display_name: 'Cancel operation',
            description: 'Cancel an active shell command.',
          },
        },
        errors: {
          invalid_arguments: 'The command cannot be empty.',
          method_not_supported: 'Terminal does not support method: {{method}}',
          plugin_invoke_error: 'Terminal could not complete the command.',
          command_cancelled: 'The command was cancelled.',
          workspace_invalid: 'The Agent workspace is not a valid directory.',
          workspace_required: 'The terminal invocation is missing the Agent workspace.',
        },
      },
    },
  },
};

type ActiveCommand = {
  requestId: string;
  child: ReturnType<typeof spawn>;
  cancelled: boolean;
  finished: Promise<void>;
};

function commandKey(sessionId: string | undefined, requestId: string): string {
  return `${sessionId || ''}\0${requestId}`;
}

function terminateProcessTree(child: ReturnType<typeof spawn>): void {
  if (child.exitCode !== null || !child.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill.exe', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill('SIGTERM');
  }
  const pid = child.pid;
  setTimeout(() => {
    try {
      process.kill(-pid, 'SIGKILL');
    } catch {
      /* Process group already exited. */
    }
  }, 1_000).unref();
}

function invocationCwd(invocation: SeedInvocation): string {
  const outer =
    invocation.context && typeof invocation.context === 'object'
      ? (invocation.context as Record<string, unknown>)
      : {};
  const value = outer.value && typeof outer.value === 'object' ? (outer.value as Record<string, unknown>) : {};
  return typeof value.cwd === 'string' ? value.cwd : '';
}

async function resolveWorkspace(invocation: SeedInvocation): Promise<string> {
  const requested = invocationCwd(invocation);
  if (!requested) {
    throw new SeedPluginError('workspace_required', '终端调用缺少 Agent 工作目录。');
  }
  const canonical = await realpath(requested);
  if (!(await stat(canonical)).isDirectory()) {
    throw new SeedPluginError('workspace_invalid', 'Agent 工作目录不是有效目录。');
  }
  return canonical;
}

function shellExecutable(): string {
  const configured = process.env.SHELL || '';
  return basename(configured).includes('bash') ? configured : '/bin/bash';
}

async function buildCommandProcess(
  method: 'run_bash_command' | 'run_powershell_command',
  command: string,
  scriptPath: string,
) {
  if (method === 'run_bash_command') {
    return { executable: shellExecutable(), args: ['-lc', command] };
  }
  const windowsDirectory = process.env.SystemRoot || process.env.windir;
  const executable = windowsDirectory
    ? join(windowsDirectory, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : 'powershell.exe';
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)',
    command,
    '$commandSucceeded = $?',
    'if (-not $commandSucceeded) { if ($LASTEXITCODE -ne $null) { exit $LASTEXITCODE }; exit 1 }',
  ].join('\n');
  await writeFile(scriptPath, `\uFEFF${script}`, { encoding: 'utf8', mode: 0o600 });
  return {
    executable,
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
  };
}

/**
 * Built-in Seed terminal capability handler.
 * Preserves the exact `terminal` contract (`run_bash_command`, `run_powershell_command`, `cancel`).
 */
export class BuiltinTerminalService {
  private readonly activeCommands = new Map<string, ActiveCommand>();
  private readonly pendingCancellations = new Set<string>();
  private ready = false;

  constructor(private readonly dataPath: string) {}

  async start(): Promise<void> {
    if (this.ready) return;
    await mkdir(this.dataPath, { recursive: true });
    this.ready = true;
  }

  stop(): void {
    for (const active of this.activeCommands.values()) {
      active.cancelled = true;
      terminateProcessTree(active.child);
    }
    this.activeCommands.clear();
    this.pendingCancellations.clear();
    this.ready = false;
  }

  cancelByRequestId(requestId: string): void {
    if (!requestId) return;
    let matched = false;
    for (const active of this.activeCommands.values()) {
      if (active.requestId === requestId) {
        active.cancelled = true;
        terminateProcessTree(active.child);
        matched = true;
      }
    }
    if (!matched) {
      this.pendingCancellations.add(requestId);
      setTimeout(() => this.pendingCancellations.delete(requestId), 30_000).unref();
    }
  }

  async invoke(method: string, invocation: SeedInvocation): Promise<unknown> {
    await this.start();

    if (method === 'cancel') {
      const requestId = typeof invocation.arguments.request_id === 'string' ? invocation.arguments.request_id : '';
      if (!requestId) throw new SeedPluginError('invalid_arguments', 'The request ID cannot be empty.');
      const key = commandKey(invocation.session_id, requestId);
      const active = this.activeCommands.get(key);
      if (!active) {
        this.pendingCancellations.add(key);
        setTimeout(() => this.pendingCancellations.delete(key), 30_000).unref();
        return { cancelled: true };
      }
      active.cancelled = true;
      terminateProcessTree(active.child);
      await active.finished;
      return { cancelled: true };
    }

    if (method !== 'run_bash_command' && method !== 'run_powershell_command') {
      throw new SeedPluginError('method_not_supported', `Terminal does not support method: ${method}`, { method });
    }
    if ((method === 'run_powershell_command') !== (process.platform === 'win32')) {
      throw new SeedPluginError(
        'method_not_supported',
        `Terminal does not support method on this platform: ${method}`,
        { method },
      );
    }

    const command = typeof invocation.arguments.command === 'string' ? invocation.arguments.command.trim() : '';
    if (!command) throw new SeedPluginError('invalid_arguments', '命令不能为空。');
    const requestedTimeout = Number(invocation.arguments.timeout || DEFAULT_TIMEOUT_SECONDS);
    const timeoutSeconds = Math.min(
      MAX_TIMEOUT_SECONDS,
      Math.max(1, Number.isFinite(requestedTimeout) ? requestedTimeout : DEFAULT_TIMEOUT_SECONDS),
    );
    const cwd = await resolveWorkspace(invocation);
    return await this.executeCommand(
      method,
      command,
      cwd,
      timeoutSeconds,
      invocation.request_id,
      invocation.session_id,
    );
  }

  private async executeCommand(
    method: 'run_bash_command' | 'run_powershell_command',
    command: string,
    cwd: string,
    timeoutSeconds: number,
    requestId: string,
    sessionId?: string,
  ) {
    const startedAt = Date.now();
    const key = commandKey(sessionId, requestId);
    if (this.pendingCancellations.delete(key) || this.pendingCancellations.delete(requestId)) {
      throw new SeedPluginError('command_cancelled', '命令已取消。');
    }

    const outputDirectory = join(this.dataPath, 'outputs');
    await mkdir(outputDirectory, { recursive: true });
    const outputId = randomUUID();
    const fullOutputPath = join(outputDirectory, `${outputId}.log`);
    const scriptPath = join(outputDirectory, `${outputId}.ps1`);
    const { executable, args } = await buildCommandProcess(method, command, scriptPath);
    const outputFd = openSync(fullOutputPath, 'w', 0o600);

    let visible = Buffer.alloc(0);
    let totalBytes = 0;
    let timedOut = false;
    let outputError: unknown;

    const child = spawn(executable, args, {
      cwd,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
    });

    const completion = new Promise<number | null>((resolve, reject) => {
      child.once('error', reject);
      child.once('close', resolve);
    });

    const active: ActiveCommand = {
      requestId,
      child,
      cancelled: false,
      finished: completion.then(
        () => undefined,
        () => undefined,
      ),
    };
    this.activeCommands.set(key, active);

    const append = (chunk: Buffer) => {
      if (outputError) return;
      try {
        writeSync(outputFd, chunk);
        totalBytes += chunk.length;
        visible =
          visible.length + chunk.length <= MAX_VISIBLE_OUTPUT_BYTES
            ? Buffer.concat([visible, chunk])
            : Buffer.concat([visible, chunk]).subarray(
                Math.max(0, visible.length + chunk.length - MAX_VISIBLE_OUTPUT_BYTES),
              );
      } catch (error) {
        outputError = error;
        terminateProcessTree(child);
      }
    };

    child.stdout?.on('data', append);
    child.stderr?.on('data', append);

    const timer = setTimeout(() => {
      timedOut = true;
      terminateProcessTree(child);
    }, timeoutSeconds * 1_000);
    timer.unref();

    let exitCode: number | null = null;
    let completionError: unknown;
    try {
      exitCode = await completion;
    } catch (error) {
      completionError = error;
    } finally {
      clearTimeout(timer);
      if (this.activeCommands.get(key) === active) this.activeCommands.delete(key);
      closeSync(outputFd);
      if (method === 'run_powershell_command') await rm(scriptPath, { force: true });
    }

    if (completionError) {
      await rm(fullOutputPath, { force: true });
      throw completionError;
    }
    if (outputError) {
      await rm(fullOutputPath, { force: true });
      throw outputError;
    }
    if (active.cancelled) {
      await rm(fullOutputPath, { force: true });
      throw new SeedPluginError('command_cancelled', '命令已取消。');
    }

    const truncated = totalBytes > MAX_VISIBLE_OUTPUT_BYTES;
    if (!truncated) await rm(fullOutputPath, { force: true });
    return {
      output: visible.toString('utf8'),
      exit_code: exitCode,
      timed_out: timedOut,
      truncated,
      duration_ms: Math.max(0, Date.now() - startedAt),
      ...(truncated ? { full_output_path: fullOutputPath } : {}),
    };
  }
}
