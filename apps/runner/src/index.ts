import { mkdir, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadRootEnv } from '@vora/config';
import { createLogger } from '@vora/logger';
import { LocalProcessSandboxManager, type SandboxManager } from '@vora/sandbox';
import { assertDockerFallbackAllowed } from './config.js';
import { DockerSandboxManager } from './docker-manager.js';
import { createRunnerServer } from './server.js';

loadRootEnv();

const logger = createLogger({ name: 'runner' });

async function start(): Promise<void> {
  const serviceSecret = process.env.VORA_INTERNAL_SERVICE_SECRET;
  if (!serviceSecret) {
    throw new Error(
      'VORA_INTERNAL_SERVICE_SECRET is required. Copy .env.example to .env or run ./scripts/dev.sh',
    );
  }
  const host = process.env.VORA_RUNNER_HOST ?? '127.0.0.1';
  const port = parsePort(process.env.VORA_RUNNER_PORT ?? '4310');
  const dataDirectory = resolve(process.env.DATA_DIR ?? './data');
  const maxOutputBytes = parsePositiveInteger(
    'VORA_RUNNER_MAX_OUTPUT_BYTES',
    process.env.VORA_RUNNER_MAX_OUTPUT_BYTES ?? '1048576',
  );
  const maxArtifactBytes = parsePositiveInteger(
    'VORA_ARTIFACT_MAX_BYTES',
    process.env.VORA_ARTIFACT_MAX_BYTES ?? '104857600',
  );
  const defaultTimeoutMs = parsePositiveInteger(
    'VORA_RUNNER_DEFAULT_TIMEOUT_MS',
    process.env.VORA_RUNNER_DEFAULT_TIMEOUT_MS ?? '60000',
  );
  await mkdir(dataDirectory, { recursive: true });

  let manager: SandboxManager;
  let mode: 'docker' | 'local-process';
  if (await DockerSandboxManager.isAvailable()) {
    const dockerManager = new DockerSandboxManager({
      dataDirectory,
      defaultImage: process.env.VORA_SANDBOX_IMAGE,
      maxOutputBytes,
      maxArtifactBytes,
      defaultTimeoutMs,
    });
    await dockerManager.prepare();
    const removed = await dockerManager.reconcileOrphans();
    manager = dockerManager;
    mode = 'docker';
    logger.info({ removed }, 'Docker sandbox manager ready; startup orphans reconciled');
  } else {
    assertDockerFallbackAllowed(process.env.NODE_ENV);
    const sandboxRoot = resolve(dataDirectory, 'runner', 'sandboxes');
    await rm(sandboxRoot, { recursive: true, force: true });
    await mkdir(sandboxRoot, { recursive: true });
    manager = new LocalProcessSandboxManager({
      rootDirectory: sandboxRoot,
      maxOutputBytes,
      maxArtifactBytes,
      defaultTimeoutMs,
    });
    mode = 'local-process';
    logger.warn(
      'Docker is unavailable; removed startup orphans and using lower-isolation local process sandboxes for development',
    );
  }

  const server = createRunnerServer({ manager, serviceSecret, dataDirectory, mode });
  const shutdown = (signal: string): void => {
    logger.info({ signal }, 'Stopping runner');
    server.close((error) => {
      if (error) logger.error({ error }, 'Runner shutdown failed');
      process.exitCode = error ? 1 : 0;
    });
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
  server.listen(port, host, () => {
    logger.info({ host, port, mode }, 'Runner listening');
  });
}

function parsePort(value: string): number {
  const port = Number(value);
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error('VORA_RUNNER_PORT must be a valid TCP port');
  }
  return port;
}

function parsePositiveInteger(name: string, value: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive integer`);
  }
  return parsed;
}

void start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  logger.fatal({ err: error, message }, 'Runner failed to start');
  process.exitCode = 1;
});
