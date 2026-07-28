import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { basename, join, posix, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import type {
  Artifact,
  Command,
  CommandResult,
  CreateSandboxOptions,
  FileTransfer,
  ProcessHandle,
  ProcessOutput,
  Sandbox,
  SandboxManager,
} from '@vora/sandbox';
import { SandboxError } from '@vora/sandbox';

interface CommandOutput {
  stdout: Buffer;
  stderr: Buffer;
  exitCode: number | null;
}

interface DockerProcess {
  sandboxId: string;
  stdout: Buffer[];
  stderr: Buffer[];
  running: boolean;
  exitCode: number | null;
  stop(): void;
}

export interface DockerSandboxManagerOptions {
  dataDirectory: string;
  defaultImage?: string;
  maxOutputBytes?: number;
  maxArtifactBytes?: number;
  defaultTimeoutMs?: number;
}

export class DockerSandboxManager implements SandboxManager {
  private readonly sandboxes = new Map<string, Sandbox>();
  private readonly processes = new Map<string, DockerProcess>();
  private readonly dataDirectory: string;
  private readonly defaultImage: string;
  private readonly maxOutputBytes: number;
  private readonly maxArtifactBytes: number;
  private readonly defaultTimeoutMs: number;

  constructor(options: DockerSandboxManagerOptions) {
    this.dataDirectory = resolve(options.dataDirectory);
    this.defaultImage = options.defaultImage ?? 'node:22-alpine';
    this.maxOutputBytes = options.maxOutputBytes ?? 1024 * 1024;
    this.maxArtifactBytes = options.maxArtifactBytes ?? 100 * 1024 * 1024;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 60_000;
  }

  static async isAvailable(): Promise<boolean> {
    try {
      const result = await docker(['info', '--format', '{{.ServerVersion}}'], 10_000);
      return result.exitCode === 0;
    } catch {
      return false;
    }
  }

  async reconcileOrphans(): Promise<number> {
    const result = await docker(
      ['ps', '-aq', '--filter', 'label=vora.managed=true', '--filter', 'label=vora.runner=true'],
      15_000,
    );
    const ids = result.stdout.toString('utf8').split(/\s+/).filter(Boolean);
    if (ids.length > 0) await docker(['rm', '-f', ...ids], 30_000);
    return ids.length;
  }

  async createSandbox(options: CreateSandboxOptions): Promise<Sandbox> {
    const workingDirectory = safeContainerPath(options.workingDirectory ?? '/workspace');
    const args = [
      'create',
      '--label',
      'vora.managed=true',
      '--label',
      'vora.runner=true',
      '--workdir',
      workingDirectory,
    ];
    for (const [key, value] of Object.entries(options.labels)) {
      if (value !== undefined) args.push('--label', `vora.${safeLabel(key)}=${safeLabel(value)}`);
    }
    if (options.resources?.cpus !== undefined) {
      args.push('--cpus', String(options.resources.cpus));
    }
    if (options.resources?.memoryMb !== undefined) {
      args.push('--memory', `${options.resources.memoryMb}m`);
    }
    if (options.resources?.pids !== undefined) {
      args.push('--pids-limit', String(options.resources.pids));
    }
    if (options.network?.mode !== 'unrestricted') args.push('--network', 'none');
    args.push(options.image ?? this.defaultImage, 'sleep', 'infinity');

    const result = await docker(args, 30_000);
    ensureSuccess(result, 'create Docker sandbox');
    const id = result.stdout.toString('utf8').trim();
    assertContainerId(id);
    const sandbox: Sandbox = {
      id,
      status: 'creating',
      workingDirectory,
      isolation: 'container',
      lowerIsolation: false,
      resources: options.resources,
      network: options.network,
      labels: options.labels,
    };
    this.sandboxes.set(id, sandbox);
    return { ...sandbox };
  }

  async startSandbox(id: string): Promise<Sandbox> {
    const sandbox = this.requireSandbox(id);
    ensureSuccess(await docker(['start', id], 30_000), 'start Docker sandbox');
    sandbox.status = 'running';
    return { ...sandbox };
  }

  async execCommand(id: string, command: Command): Promise<CommandResult> {
    this.requireRunning(id);
    const args = this.execArgs(id, command);
    const timeoutMs =
      command.timeoutMs ?? this.requireSandbox(id).resources?.timeoutMs ?? this.defaultTimeoutMs;
    const result = await docker(args, timeoutMs);
    const output = truncate(result.stdout, result.stderr, this.maxOutputBytes);
    return {
      ...output,
      exitCode: result.exitCode,
      signal: null,
      timedOut: result.exitCode === null,
    };
  }

  async startProcess(id: string, command: Command): Promise<ProcessHandle> {
    this.requireRunning(id);
    const child = spawn('docker', this.execArgs(id, command), {
      env: process.env,
      stdio: 'pipe',
      shell: false,
    });
    const processId = randomUUID();
    const tracked: DockerProcess = {
      sandboxId: id,
      stdout: [],
      stderr: [],
      running: true,
      exitCode: null,
      stop: () => child.kill('SIGTERM'),
    };
    child.stdout.on('data', (chunk: Buffer) => tracked.stdout.push(Buffer.from(chunk)));
    child.stderr.on('data', (chunk: Buffer) => tracked.stderr.push(Buffer.from(chunk)));
    child.once('close', (code) => {
      tracked.running = false;
      tracked.exitCode = code;
    });
    child.once('error', (error) => {
      tracked.stderr.push(Buffer.from(error.message));
      tracked.running = false;
    });
    if (command.stdin !== undefined) child.stdin.end(command.stdin);
    else child.stdin.end();
    this.processes.set(processId, tracked);
    return { processId, sandboxId: id, pid: child.pid, running: true };
  }

  async readProcessOutput(
    id: string,
    processId: string,
    maxBytes = this.maxOutputBytes,
  ): Promise<ProcessOutput> {
    const process = this.requireProcess(id, processId);
    const output = truncate(Buffer.concat(process.stdout), Buffer.concat(process.stderr), maxBytes);
    return {
      processId,
      stdout: output.stdout,
      stderr: output.stderr,
      output: output.output,
      running: process.running,
      exitCode: process.exitCode,
    };
  }

  async stopProcess(id: string, processId: string): Promise<void> {
    const process = this.requireProcess(id, processId);
    process.stop();
  }

  async copyFileIn(transfer: FileTransfer): Promise<void> {
    this.requireSandbox(transfer.sandboxId);
    const destination = safeContainerPath(transfer.destinationPath);
    ensureSuccess(
      await docker(
        ['cp', resolve(transfer.sourcePath), `${transfer.sandboxId}:${destination}`],
        30_000,
      ),
      'copy file into Docker sandbox',
    );
  }

  async copyFileOut(transfer: FileTransfer): Promise<void> {
    this.requireSandbox(transfer.sandboxId);
    const source = safeContainerPath(transfer.sourcePath);
    ensureSuccess(
      await docker(
        ['cp', `${transfer.sandboxId}:${source}`, resolve(transfer.destinationPath)],
        30_000,
      ),
      'copy file out of Docker sandbox',
    );
  }

  async inspectSandbox(id: string): Promise<Sandbox> {
    const sandbox = this.requireSandbox(id);
    const result = await docker(['inspect', '--format', '{{.State.Status}}', id], 10_000);
    ensureSuccess(result, 'inspect Docker sandbox');
    const status = result.stdout.toString('utf8').trim();
    sandbox.status = status === 'running' ? 'running' : 'stopped';
    return { ...sandbox };
  }

  async collectArtifact(id: string, path: string, name?: string): Promise<Artifact> {
    this.requireSandbox(id);
    const source = safeContainerPath(path);
    const artifactName = safeArtifactName(name ?? basename(source));
    const directory = await mkdtemp(join(this.dataDirectory, 'artifact-'));
    const destination = join(directory, artifactName);
    ensureSuccess(
      await docker(['cp', `${id}:${source}`, destination], 30_000),
      'collect Docker artifact',
    );
    const metadata = await stat(destination);
    if (!metadata.isFile()) {
      await rm(directory, { recursive: true, force: true });
      throw new SandboxError('Artifact must be a file', 'VALIDATION_ERROR');
    }
    if (metadata.size > this.maxArtifactBytes) {
      await rm(directory, { recursive: true, force: true });
      throw new SandboxError(
        `Artifact exceeds ${this.maxArtifactBytes} byte limit`,
        'VALIDATION_ERROR',
      );
    }
    return { name: artifactName, path: destination, sizeBytes: metadata.size };
  }

  async stopSandbox(id: string): Promise<Sandbox> {
    const sandbox = this.requireSandbox(id);
    await docker(['stop', '--time', '10', id], 20_000);
    sandbox.status = 'stopped';
    return { ...sandbox };
  }

  async destroySandbox(id: string): Promise<void> {
    this.requireSandbox(id);
    await docker(['rm', '-f', id], 20_000);
    this.sandboxes.delete(id);
    for (const [processId, process] of this.processes) {
      if (process.sandboxId === id) this.processes.delete(processId);
    }
  }

  async prepare(): Promise<void> {
    await mkdir(this.dataDirectory, { recursive: true });
  }

  private execArgs(id: string, command: Command): string[] {
    if (!command.executable.trim()) {
      throw new SandboxError('Command executable is required', 'VALIDATION_ERROR');
    }
    const args = ['exec'];
    if (command.cwd !== undefined) args.push('--workdir', safeContainerPath(command.cwd));
    for (const [key, value] of Object.entries(command.env ?? {})) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
        throw new SandboxError(`Invalid environment variable: ${key}`, 'VALIDATION_ERROR');
      }
      args.push('--env', `${key}=${value}`);
    }
    args.push('-i', id, command.executable, ...(command.args ?? []));
    return args;
  }

  private requireSandbox(id: string): Sandbox {
    assertContainerId(id);
    const sandbox = this.sandboxes.get(id);
    if (!sandbox) throw new SandboxError(`Sandbox not found: ${id}`, 'NOT_FOUND');
    return sandbox;
  }

  private requireRunning(id: string): Sandbox {
    const sandbox = this.requireSandbox(id);
    if (sandbox.status !== 'running') {
      throw new SandboxError(`Sandbox is not running: ${id}`, 'INVALID_STATE');
    }
    return sandbox;
  }

  private requireProcess(id: string, processId: string): DockerProcess {
    this.requireSandbox(id);
    const process = this.processes.get(processId);
    if (!process || process.sandboxId !== id) {
      throw new SandboxError(`Process not found: ${processId}`, 'NOT_FOUND');
    }
    return process;
  }
}

export function assertContainerId(id: string): void {
  if (!/^[a-f0-9]{12,64}$/.test(id)) {
    throw new SandboxError('Invalid container identifier', 'VALIDATION_ERROR');
  }
}

export function safeContainerPath(path: string): string {
  if (path.includes('\0')) throw new SandboxError('Invalid path', 'PATH_TRAVERSAL');
  const normalized = posix.normalize(path.startsWith('/') ? path : `/workspace/${path}`);
  if (
    normalized === '/workspace' ||
    normalized.startsWith('/workspace/') ||
    normalized === '/tmp' ||
    normalized.startsWith('/tmp/')
  ) {
    return normalized;
  }
  throw new SandboxError(`Path escapes allowed container roots: ${path}`, 'PATH_TRAVERSAL');
}

function safeLabel(value: string): string {
  return value.replace(/[^A-Za-z0-9_.:/@+-]/g, '_').slice(0, 128);
}

function safeArtifactName(value: string): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(value)) {
    throw new SandboxError('Invalid artifact name', 'VALIDATION_ERROR');
  }
  return value;
}

function ensureSuccess(result: CommandOutput, operation: string): void {
  if (result.exitCode !== 0) {
    throw new SandboxError(
      `Failed to ${operation}: ${result.stderr.toString('utf8').trim()}`,
      'DOCKER_ERROR',
    );
  }
}

async function docker(args: string[], timeoutMs: number): Promise<CommandOutput> {
  return new Promise((resolveCommand, rejectCommand) => {
    const child = spawn('docker', args, { env: process.env, shell: false, stdio: 'pipe' });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => stdout.push(Buffer.from(chunk)));
    child.stderr.on('data', (chunk: Buffer) => stderr.push(Buffer.from(chunk)));
    child.once('error', rejectCommand);
    child.once('close', (code) => {
      clearTimeout(timer);
      resolveCommand({
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr),
        exitCode: timedOut ? null : code,
      });
    });
  });
}

function truncate(stdout: Buffer, stderr: Buffer, limitBytes: number) {
  const originalBytes = stdout.length + stderr.length;
  const returnedStdout = stdout.subarray(0, Math.min(stdout.length, limitBytes));
  const returnedStderr = stderr.subarray(0, Math.max(0, limitBytes - returnedStdout.length));
  return {
    stdout: returnedStdout.toString('utf8'),
    stderr: returnedStderr.toString('utf8'),
    output: {
      truncated: originalBytes > limitBytes,
      originalBytes,
      returnedBytes: returnedStdout.length + returnedStderr.length,
      limitBytes,
    },
  };
}
