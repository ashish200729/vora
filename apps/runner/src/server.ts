import { timingSafeEqual } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { Command, CreateSandboxOptions, FileTransfer, SandboxManager } from '@vora/sandbox';
import { SandboxError } from '@vora/sandbox';

const MAX_BODY_BYTES = 1024 * 1024;
const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/;

export interface RunnerServerOptions {
  manager: SandboxManager;
  serviceSecret: string;
  dataDirectory: string;
  mode: 'docker' | 'local-process';
}

export function createRunnerServer(options: RunnerServerOptions): Server {
  if (options.serviceSecret.length < 16) {
    throw new Error('VORA_INTERNAL_SERVICE_SECRET must contain at least 16 characters');
  }
  return createServer((request, response) => {
    void route(request, response, options).catch((error: unknown) => {
      sendError(response, error);
    });
  });
}

async function route(
  request: IncomingMessage,
  response: ServerResponse,
  options: RunnerServerOptions,
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://runner.local');
  if (request.method === 'GET' && url.pathname === '/health') {
    sendJson(response, 200, {
      ok: true,
      mode: options.mode,
      lowerIsolation: options.mode === 'local-process',
    });
    return;
  }
  authenticate(request, options.serviceSecret);

  if (request.method === 'POST' && url.pathname === '/sandboxes') {
    sendJson(
      response,
      201,
      await options.manager.createSandbox(asCreateOptions(await readJson(request))),
    );
    return;
  }

  const sandboxMatch = /^\/sandboxes\/([^/]+)$/.exec(url.pathname);
  if (sandboxMatch) {
    const sandboxId = asIdentifier(decodeURIComponent(sandboxMatch[1] ?? ''));
    if (request.method === 'GET') {
      sendJson(response, 200, await options.manager.inspectSandbox(sandboxId));
      return;
    }
    if (request.method === 'DELETE') {
      await options.manager.destroySandbox(sandboxId);
      sendEmpty(response, 204);
      return;
    }
  }

  const actionMatch = /^\/sandboxes\/([^/]+)\/(start|exec|stop|artifacts)$/.exec(url.pathname);
  if (actionMatch) {
    const sandboxId = asIdentifier(decodeURIComponent(actionMatch[1] ?? ''));
    const action = actionMatch[2];
    requireMethod(request, 'POST');
    if (action === 'start') {
      sendJson(response, 200, await options.manager.startSandbox(sandboxId));
    } else if (action === 'stop') {
      sendJson(response, 200, await options.manager.stopSandbox(sandboxId));
    } else if (action === 'exec') {
      sendJson(
        response,
        200,
        await options.manager.execCommand(sandboxId, asCommand(await readJson(request))),
      );
    } else {
      const body = asRecord(await readJson(request));
      const path = asSandboxPath(body.path);
      const name = body.name === undefined ? undefined : asIdentifier(body.name);
      sendJson(response, 200, await options.manager.collectArtifact(sandboxId, path, name));
    }
    return;
  }

  const processCollection = /^\/sandboxes\/([^/]+)\/processes$/.exec(url.pathname);
  if (processCollection) {
    requireMethod(request, 'POST');
    const sandboxId = asIdentifier(decodeURIComponent(processCollection[1] ?? ''));
    sendJson(
      response,
      201,
      await options.manager.startProcess(sandboxId, asCommand(await readJson(request))),
    );
    return;
  }

  const processMatch = /^\/sandboxes\/([^/]+)\/processes\/([^/]+)(?:\/(stop))?$/.exec(url.pathname);
  if (processMatch) {
    const sandboxId = asIdentifier(decodeURIComponent(processMatch[1] ?? ''));
    const processId = asIdentifier(decodeURIComponent(processMatch[2] ?? ''));
    if (processMatch[3] === 'stop') {
      requireMethod(request, 'POST');
      await options.manager.stopProcess(sandboxId, processId);
      sendEmpty(response, 204);
      return;
    }
    requireMethod(request, 'GET');
    const rawMaxBytes = url.searchParams.get('maxBytes');
    const maxBytes = rawMaxBytes === null ? undefined : Number(rawMaxBytes);
    if (
      maxBytes !== undefined &&
      (!Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 10_000_000)
    ) {
      throw new SandboxError('Invalid maxBytes', 'VALIDATION_ERROR');
    }
    sendJson(
      response,
      200,
      await options.manager.readProcessOutput(sandboxId, processId, maxBytes),
    );
    return;
  }

  if (
    request.method === 'POST' &&
    (url.pathname === '/files/in' || url.pathname === '/files/out')
  ) {
    const transfer = asFileTransfer(await readJson(request));
    if (url.pathname === '/files/in') {
      const sourcePath = await resolveManagedHostPath(options.dataDirectory, transfer.sourcePath);
      await options.manager.copyFileIn({ ...transfer, sourcePath });
    } else {
      const destinationPath = await resolveManagedHostPath(
        options.dataDirectory,
        transfer.destinationPath,
      );
      await options.manager.copyFileOut({ ...transfer, destinationPath });
    }
    sendEmpty(response, 204);
    return;
  }

  sendJson(response, 404, { error: { code: 'NOT_FOUND', message: 'Route not found' } });
}

export async function resolveManagedHostPath(root: string, candidate: string): Promise<string> {
  const canonicalRoot = await realpath(resolve(root));
  const requested = resolve(canonicalRoot, candidate);
  assertInside(canonicalRoot, requested, candidate);
  let existing = requested;
  const suffix: string[] = [];
  for (;;) {
    try {
      const canonical = join(await realpath(existing), ...suffix);
      assertInside(canonicalRoot, canonical, candidate);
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

function assertInside(root: string, candidate: string, original: string): void {
  const path = relative(root, candidate);
  if (path !== '' && (path === '..' || path.startsWith(`..${sep}`) || isAbsolute(path))) {
    throw new SandboxError(`Path escapes runner data directory: ${original}`, 'PATH_TRAVERSAL');
  }
}

function authenticate(request: IncomingMessage, expectedSecret: string): void {
  const authorization = request.headers.authorization;
  const headerSecret = request.headers['x-vora-internal-service-secret'];
  const supplied =
    typeof authorization === 'string' && authorization.startsWith('Bearer ')
      ? authorization.slice(7)
      : typeof headerSecret === 'string'
        ? headerSecret
        : '';
  const expected = Buffer.from(expectedSecret);
  const actual = Buffer.from(supplied);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new HttpError(401, 'PERMISSION_DENIED', 'Invalid internal service credentials');
  }
}

function asCreateOptions(value: unknown): CreateSandboxOptions {
  const body = asRecord(value);
  const labels = asRecord(body.labels);
  const parsedLabels: Record<string, string> = {};
  for (const [key, label] of Object.entries(labels)) {
    if (typeof label !== 'string') throw validationError(`Label ${key} must be a string`);
    parsedLabels[key] = label;
  }
  if (typeof parsedLabels.ownerId !== 'string') throw validationError('labels.ownerId is required');
  const resources = body.resources === undefined ? undefined : asRecord(body.resources);
  const network = body.network === undefined ? undefined : asRecord(body.network);
  const mode = network?.mode;
  if (mode !== undefined && mode !== 'none' && mode !== 'restricted' && mode !== 'unrestricted') {
    throw validationError('Invalid network mode');
  }
  return {
    labels: { ...parsedLabels, ownerId: parsedLabels.ownerId },
    image: optionalString(body.image),
    workingDirectory:
      body.workingDirectory === undefined ? undefined : asSandboxPath(body.workingDirectory),
    resources:
      resources === undefined
        ? undefined
        : {
            cpus: optionalPositiveNumber(resources.cpus),
            memoryMb: optionalPositiveNumber(resources.memoryMb),
            pids: optionalPositiveInteger(resources.pids),
            timeoutMs: optionalPositiveInteger(resources.timeoutMs),
          },
    network:
      network === undefined || mode === undefined
        ? undefined
        : {
            mode,
            allowedHosts: optionalStringArray(network.allowedHosts),
          },
  };
}

function asCommand(value: unknown): Command {
  const body = asRecord(value);
  if (typeof body.executable !== 'string' || body.executable.trim() === '') {
    throw validationError('executable is required');
  }
  const env = body.env === undefined ? undefined : asRecord(body.env);
  const parsedEnv: Record<string, string> = {};
  for (const [key, item] of Object.entries(env ?? {})) {
    if (typeof item !== 'string')
      throw validationError(`Environment value ${key} must be a string`);
    parsedEnv[key] = item;
  }
  return {
    executable: body.executable,
    args: optionalStringArray(body.args),
    cwd: body.cwd === undefined ? undefined : asSandboxPath(body.cwd),
    env: parsedEnv,
    stdin: optionalString(body.stdin),
    timeoutMs: optionalPositiveInteger(body.timeoutMs),
  };
}

function asFileTransfer(value: unknown): FileTransfer {
  const body = asRecord(value);
  if (typeof body.sandboxId !== 'string') throw validationError('sandboxId is required');
  if (typeof body.sourcePath !== 'string') throw validationError('sourcePath is required');
  if (typeof body.destinationPath !== 'string')
    throw validationError('destinationPath is required');
  return {
    sandboxId: asIdentifier(body.sandboxId),
    sourcePath: body.sourcePath,
    destinationPath: body.destinationPath,
  };
}

function asSandboxPath(value: unknown): string {
  if (typeof value !== 'string' || value.includes('\0')) throw validationError('Invalid path');
  const segments = value.replaceAll('\\', '/').split('/');
  if (segments.includes('..')) throw new SandboxError('Path traversal rejected', 'PATH_TRAVERSAL');
  return value;
}

function asIdentifier(value: unknown): string {
  if (typeof value !== 'string' || !IDENTIFIER.test(value)) {
    throw validationError('Invalid identifier');
  }
  return value;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw validationError('Expected JSON object');
  }
  return value as Record<string, unknown>;
}

function optionalString(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw validationError('Expected string');
  return value;
}

function optionalStringArray(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw validationError('Expected string array');
  }
  return value;
}

function optionalPositiveInteger(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    throw validationError('Expected positive integer');
  }
  return value;
}

function optionalPositiveNumber(value: unknown): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw validationError('Expected positive number');
  }
  return value;
}

async function readJson(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buffer.length;
    if (total > MAX_BODY_BYTES) {
      throw new HttpError(413, 'PAYLOAD_TOO_LARGE', 'Request body is too large');
    }
    chunks.push(buffer);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as unknown;
  } catch {
    throw validationError('Malformed JSON body');
  }
}

function requireMethod(request: IncomingMessage, method: string): void {
  if (request.method !== method)
    throw new HttpError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed');
}

function validationError(message: string): SandboxError {
  return new SandboxError(message, 'VALIDATION_ERROR');
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

function sendError(response: ServerResponse, error: unknown): void {
  if (response.headersSent) {
    response.end();
    return;
  }
  if (error instanceof HttpError) {
    sendJson(response, error.status, { error: { code: error.code, message: error.message } });
    return;
  }
  if (error instanceof SandboxError) {
    const status =
      error.code === 'NOT_FOUND'
        ? 404
        : error.code === 'PATH_TRAVERSAL' || error.code === 'VALIDATION_ERROR'
          ? 400
          : error.code === 'INVALID_STATE'
            ? 409
            : 500;
    sendJson(response, status, { error: { code: error.code, message: error.message } });
    return;
  }
  const message = error instanceof Error ? error.message : 'Unknown runner error';
  sendJson(response, 500, { error: { code: 'INTERNAL_ERROR', message } });
}

function sendJson(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

function sendEmpty(response: ServerResponse, status: number): void {
  response.writeHead(status);
  response.end();
}
