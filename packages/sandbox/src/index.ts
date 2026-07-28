import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { pipeline } from 'node:stream/promises';

export type SandboxStatus = 'creating' | 'running' | 'stopped' | 'destroyed';
export type SandboxIsolation = 'container' | 'local-process';

export interface ResourceLimits {
  cpus?: number;
  memoryMb?: number;
  pids?: number;
  timeoutMs?: number;
}

export interface NetworkPolicy {
  mode: 'none' | 'restricted' | 'unrestricted';
  allowedHosts?: string[];
}

export interface SandboxLabels {
  ownerId: string;
  runId?: string;
  projectId?: string;
  [key: string]: string | undefined;
}

export interface CreateSandboxOptions {
  image?: string;
  workingDirectory?: string;
  resources?: ResourceLimits;
  network?: NetworkPolicy;
  labels: SandboxLabels;
}

export interface Sandbox {
  id: string;
  status: SandboxStatus;
  workingDirectory: string;
  isolation: SandboxIsolation;
  lowerIsolation: boolean;
  resources?: ResourceLimits;
  network?: NetworkPolicy;
  labels: SandboxLabels;
}

export interface Command {
  executable: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  stdin?: string;
  timeoutMs?: number;
}

export interface OutputTruncation {
  truncated: boolean;
  originalBytes: number;
  returnedBytes: number;
  limitBytes: number;
}

export interface CommandResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  output: OutputTruncation;
}

export interface ProcessHandle {
  processId: string;
  sandboxId: string;
  pid?: number;
  running: boolean;
}

export interface ProcessOutput {
  processId: string;
  stdout: string;
  stderr: string;
  running: boolean;
  exitCode: number | null;
  output: OutputTruncation;
}

export interface FileTransfer {
  sandboxId: string;
  sourcePath: string;
  destinationPath: string;
}

export interface Artifact {
  name: string;
  path: string;
  sizeBytes: number;
  mediaType?: string;
}

export interface SandboxManager {
  createSandbox(options: CreateSandboxOptions): Promise<Sandbox>;
  startSandbox(id: string): Promise<Sandbox>;
  execCommand(id: string, command: Command): Promise<CommandResult>;
  startProcess(id: string, command: Command): Promise<ProcessHandle>;
  readProcessOutput(id: string, processId: string, maxBytes?: number): Promise<ProcessOutput>;
  stopProcess(id: string, processId: string): Promise<void>;
  copyFileIn(transfer: FileTransfer): Promise<void>;
  copyFileOut(transfer: FileTransfer): Promise<void>;
  inspectSandbox(id: string): Promise<Sandbox>;
  collectArtifact(id: string, path: string, name?: string): Promise<Artifact>;
  stopSandbox(id: string): Promise<Sandbox>;
  destroySandbox(id: string): Promise<void>;
}

export interface SandboxClientOptions {
  runnerUrl?: string;
  serviceSecret?: string;
  fetchImplementation?: typeof fetch;
}

export class SandboxError extends Error {
  constructor(
    message: string,
    readonly code = 'SANDBOX_ERROR',
  ) {
    super(message);
    this.name = 'SandboxError';
  }
}

export class SandboxClient implements SandboxManager {
  private readonly runnerUrl: string;
  private readonly serviceSecret: string;
  private readonly fetchImplementation: typeof fetch;

  constructor(options: SandboxClientOptions = {}) {
    const runnerUrl = options.runnerUrl ?? process.env.VORA_RUNNER_URL;
    const serviceSecret = options.serviceSecret ?? process.env.VORA_INTERNAL_SERVICE_SECRET;
    if (!runnerUrl) throw new SandboxError('VORA_RUNNER_URL is required', 'RUNNER_UNAVAILABLE');
    if (!serviceSecret) {
      throw new SandboxError('VORA_INTERNAL_SERVICE_SECRET is required', 'PERMISSION_DENIED');
    }
    this.runnerUrl = runnerUrl.replace(/\/+$/, '');
    this.serviceSecret = serviceSecret;
    this.fetchImplementation = options.fetchImplementation ?? fetch;
  }

  private async request<T>(path: string, method: string, body?: unknown): Promise<T> {
    const response = await this.fetchImplementation(`${this.runnerUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.serviceSecret}`,
        'Content-Type': 'application/json',
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      throw new SandboxError(
        `Runner request failed (${response.status}): ${await response.text()}`,
        'RUNNER_UNAVAILABLE',
      );
    }
    const responseBody = await response.text();
    return (responseBody ? JSON.parse(responseBody) : undefined) as T;
  }

  createSandbox(options: CreateSandboxOptions): Promise<Sandbox> {
    return this.request('/sandboxes', 'POST', options);
  }
  startSandbox(id: string): Promise<Sandbox> {
    return this.request(`/sandboxes/${encodeURIComponent(id)}/start`, 'POST');
  }
  execCommand(id: string, command: Command): Promise<CommandResult> {
    return this.request(`/sandboxes/${encodeURIComponent(id)}/exec`, 'POST', command);
  }
  startProcess(id: string, command: Command): Promise<ProcessHandle> {
    return this.request(`/sandboxes/${encodeURIComponent(id)}/processes`, 'POST', command);
  }
  readProcessOutput(id: string, processId: string, maxBytes?: number): Promise<ProcessOutput> {
    const query = maxBytes === undefined ? '' : `?maxBytes=${encodeURIComponent(maxBytes)}`;
    return this.request(
      `/sandboxes/${encodeURIComponent(id)}/processes/${encodeURIComponent(processId)}${query}`,
      'GET',
    );
  }
  async stopProcess(id: string, processId: string): Promise<void> {
    await this.request(
      `/sandboxes/${encodeURIComponent(id)}/processes/${encodeURIComponent(processId)}/stop`,
      'POST',
    );
  }
  async copyFileIn(transfer: FileTransfer): Promise<void> {
    await this.request('/files/in', 'POST', transfer);
  }
  async copyFileOut(transfer: FileTransfer): Promise<void> {
    await this.request('/files/out', 'POST', transfer);
  }
  inspectSandbox(id: string): Promise<Sandbox> {
    return this.request(`/sandboxes/${encodeURIComponent(id)}`, 'GET');
  }
  collectArtifact(id: string, path: string, name?: string): Promise<Artifact> {
    return this.request(`/sandboxes/${encodeURIComponent(id)}/artifacts`, 'POST', {
      path,
      name,
    });
  }
  stopSandbox(id: string): Promise<Sandbox> {
    return this.request(`/sandboxes/${encodeURIComponent(id)}/stop`, 'POST');
  }
  async destroySandbox(id: string): Promise<void> {
    await this.request(`/sandboxes/${encodeURIComponent(id)}`, 'DELETE');
  }
}

interface LocalProcess {
  child: ChildProcessWithoutNullStreams;
  stdout: Buffer[];
  stderr: Buffer[];
  exitCode: number | null;
  completion: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
}

interface LocalSandbox {
  sandbox: Sandbox;
  root: string;
  processes: Map<string, LocalProcess>;
}

export interface LocalProcessSandboxManagerOptions {
  rootDirectory?: string;
  maxOutputBytes?: number;
  maxArtifactBytes?: number;
  defaultTimeoutMs?: number;
}

function isInside(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith(`..${sep}`) && !isAbsolute(value));
}

async function safePath(root: string, path: string): Promise<string> {
  const canonicalRoot = await realpath(root);
  const requested = resolve(canonicalRoot, path);
  if (!isInside(canonicalRoot, requested)) {
    throw new SandboxError(`Path escapes sandbox: ${path}`, 'PATH_TRAVERSAL');
  }
  let existing = requested;
  const suffix: string[] = [];
  for (;;) {
    try {
      const canonical = join(await realpath(existing), ...suffix);
      if (!isInside(canonicalRoot, canonical)) {
        throw new SandboxError(`Path resolves outside sandbox: ${path}`, 'PATH_TRAVERSAL');
      }
      return canonical;
    } catch (error) {
      if (error instanceof SandboxError) throw error;
      const parent = dirname(existing);
      if (parent === existing) throw error;
      suffix.unshift(existing.slice(parent.length + 1));
      existing = parent;
    }
  }
}

function truncateOutput(
  stdout: Buffer,
  stderr: Buffer,
  limitBytes: number,
): Pick<CommandResult, 'stdout' | 'stderr' | 'output'> {
  const originalBytes = stdout.length + stderr.length;
  const stdoutLimit = Math.min(stdout.length, limitBytes);
  const remaining = Math.max(0, limitBytes - stdoutLimit);
  const returnedStdout = stdout.subarray(0, stdoutLimit);
  const returnedStderr = stderr.subarray(0, remaining);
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

/**
 * Development/test implementation. Processes are cwd-isolated, but not
 * containerized; resource and network limits are descriptive only.
 */
export class LocalProcessSandboxManager implements SandboxManager {
  private readonly sandboxes = new Map<string, LocalSandbox>();
  private readonly rootDirectory?: string;
  private readonly maxOutputBytes: number;
  private readonly maxArtifactBytes: number;
  private readonly defaultTimeoutMs: number;

  constructor(options: LocalProcessSandboxManagerOptions = {}) {
    this.rootDirectory = options.rootDirectory;
    this.maxOutputBytes = options.maxOutputBytes ?? 1024 * 1024;
    this.maxArtifactBytes = options.maxArtifactBytes ?? 100 * 1024 * 1024;
    this.defaultTimeoutMs = options.defaultTimeoutMs ?? 60_000;
  }

  async createSandbox(options: CreateSandboxOptions): Promise<Sandbox> {
    const parent = this.rootDirectory ?? tmpdir();
    await mkdir(parent, { recursive: true });
    const root = await mkdtemp(join(parent, 'vora-sandbox-'));
    const id = randomUUID();
    const workingDirectory = await safePath(root, options.workingDirectory ?? '.');
    await mkdir(workingDirectory, { recursive: true });
    const sandbox: Sandbox = {
      id,
      status: 'creating',
      workingDirectory,
      isolation: 'local-process',
      lowerIsolation: true,
      resources: options.resources,
      network: options.network,
      labels: options.labels,
    };
    this.sandboxes.set(id, { sandbox, root, processes: new Map() });
    return sandbox;
  }

  async startSandbox(id: string): Promise<Sandbox> {
    const local = this.requireSandbox(id);
    local.sandbox.status = 'running';
    return { ...local.sandbox };
  }

  async execCommand(id: string, command: Command): Promise<CommandResult> {
    const handle = await this.startProcess(id, command);
    const local = this.requireSandbox(id);
    const process = local.processes.get(handle.processId);
    if (!process) throw new SandboxError('Process not found', 'NOT_FOUND');
    const timeoutMs =
      command.timeoutMs ?? local.sandbox.resources?.timeoutMs ?? this.defaultTimeoutMs;
    let timedOut = false;
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<{ code: null; signal: NodeJS.Signals }>((resolveTimeout) => {
      timer = setTimeout(() => {
        timedOut = true;
        process.child.kill('SIGTERM');
        resolveTimeout({ code: null, signal: 'SIGTERM' });
      }, timeoutMs);
    });
    const result = await Promise.race([process.completion, timeout]);
    if (timer) clearTimeout(timer);
    const truncated = truncateOutput(
      Buffer.concat(process.stdout),
      Buffer.concat(process.stderr),
      this.maxOutputBytes,
    );
    return {
      ...truncated,
      exitCode: result.code,
      signal: result.signal,
      timedOut,
    };
  }

  async startProcess(id: string, command: Command): Promise<ProcessHandle> {
    const local = this.requireRunningSandbox(id);
    if (!command.executable.trim()) {
      throw new SandboxError('Command executable is required', 'VALIDATION_ERROR');
    }
    const cwd = await safePath(local.root, command.cwd ?? local.sandbox.workingDirectory);
    const child = spawn(command.executable, command.args ?? [], {
      cwd,
      env: { ...process.env, ...command.env },
      shell: false,
      stdio: 'pipe',
      detached: false,
    });
    const processId = randomUUID();
    let resolveCompletion:
      ((value: { code: number | null; signal: NodeJS.Signals | null }) => void) | undefined;
    const completion = new Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
    }>((resolveProcess) => {
      resolveCompletion = resolveProcess;
    });
    const tracked: LocalProcess = {
      child,
      stdout: [],
      stderr: [],
      exitCode: null,
      completion,
    };
    child.stdout.on('data', (chunk: Buffer) => tracked.stdout.push(Buffer.from(chunk)));
    child.stderr.on('data', (chunk: Buffer) => tracked.stderr.push(Buffer.from(chunk)));
    child.once('error', (error) => {
      tracked.stderr.push(Buffer.from(error.message));
      resolveCompletion?.({ code: null, signal: null });
    });
    child.once('close', (code, signal) => {
      tracked.exitCode = code;
      resolveCompletion?.({ code, signal });
    });
    if (command.stdin !== undefined) child.stdin.end(command.stdin);
    else child.stdin.end();
    local.processes.set(processId, tracked);
    return { processId, sandboxId: id, pid: child.pid, running: child.exitCode === null };
  }

  async readProcessOutput(
    id: string,
    processId: string,
    maxBytes = this.maxOutputBytes,
  ): Promise<ProcessOutput> {
    const process = this.requireProcess(id, processId);
    const output = truncateOutput(
      Buffer.concat(process.stdout),
      Buffer.concat(process.stderr),
      maxBytes,
    );
    return {
      processId,
      stdout: output.stdout,
      stderr: output.stderr,
      output: output.output,
      running: process.child.exitCode === null && !process.child.killed,
      exitCode: process.exitCode,
    };
  }

  async stopProcess(id: string, processId: string): Promise<void> {
    const process = this.requireProcess(id, processId);
    if (process.child.exitCode === null) process.child.kill('SIGTERM');
  }

  async copyFileIn(transfer: FileTransfer): Promise<void> {
    const local = this.requireSandbox(transfer.sandboxId);
    const destination = await safePath(local.root, transfer.destinationPath);
    await mkdir(dirname(destination), { recursive: true });
    await cp(await realpath(transfer.sourcePath), destination, {
      recursive: true,
      dereference: false,
    });
  }

  async copyFileOut(transfer: FileTransfer): Promise<void> {
    const local = this.requireSandbox(transfer.sandboxId);
    const source = await safePath(local.root, transfer.sourcePath);
    await mkdir(dirname(resolve(transfer.destinationPath)), { recursive: true });
    await cp(source, resolve(transfer.destinationPath), {
      recursive: true,
      dereference: false,
    });
  }

  async inspectSandbox(id: string): Promise<Sandbox> {
    return { ...this.requireSandbox(id).sandbox };
  }

  async collectArtifact(id: string, path: string, name?: string): Promise<Artifact> {
    const local = this.requireSandbox(id);
    const artifactPath = await safePath(local.root, path);
    const metadata = await stat(artifactPath);
    if (!metadata.isFile()) throw new SandboxError('Artifact must be a file', 'VALIDATION_ERROR');
    if (metadata.size > this.maxArtifactBytes) {
      throw new SandboxError(
        `Artifact exceeds ${this.maxArtifactBytes} byte limit`,
        'VALIDATION_ERROR',
      );
    }
    return {
      name: name ?? artifactPath.slice(artifactPath.lastIndexOf(sep) + 1),
      path: artifactPath,
      sizeBytes: metadata.size,
    };
  }

  async stopSandbox(id: string): Promise<Sandbox> {
    const local = this.requireSandbox(id);
    await Promise.all(
      [...local.processes.values()].map(async ({ child }) => {
        if (child.exitCode === null) child.kill('SIGTERM');
      }),
    );
    local.sandbox.status = 'stopped';
    return { ...local.sandbox };
  }

  async destroySandbox(id: string): Promise<void> {
    const local = this.requireSandbox(id);
    await this.stopSandbox(id);
    await rm(local.root, { recursive: true, force: true });
    local.sandbox.status = 'destroyed';
    this.sandboxes.delete(id);
  }

  private requireSandbox(id: string): LocalSandbox {
    const sandbox = this.sandboxes.get(id);
    if (!sandbox) throw new SandboxError(`Sandbox not found: ${id}`, 'NOT_FOUND');
    return sandbox;
  }

  private requireRunningSandbox(id: string): LocalSandbox {
    const local = this.requireSandbox(id);
    if (local.sandbox.status !== 'running') {
      throw new SandboxError(`Sandbox is not running: ${id}`, 'INVALID_STATE');
    }
    return local;
  }

  private requireProcess(id: string, processId: string): LocalProcess {
    const process = this.requireSandbox(id).processes.get(processId);
    if (!process) throw new SandboxError(`Process not found: ${processId}`, 'NOT_FOUND');
    return process;
  }
}

export async function copyResponseBodyToFile(
  response: Response,
  destination: string,
): Promise<void> {
  if (!response.body) throw new SandboxError('Response has no body');
  await mkdir(dirname(destination), { recursive: true });
  await pipeline(response.body, createWriteStream(destination));
}

export async function readArtifactText(artifact: Artifact): Promise<string> {
  return readFile(artifact.path, 'utf8');
}
