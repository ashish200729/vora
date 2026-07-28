import { mkdtemp, rm } from 'node:fs/promises';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalProcessSandboxManager } from '@vora/sandbox';
import { afterEach, describe, expect, it } from 'vitest';
import { assertDockerFallbackAllowed } from './config.js';
import { createRunnerServer } from './server.js';

const roots: string[] = [];
const secret = 'runner-test-secret-value';

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('runner server', () => {
  it('fails closed when Docker is unavailable in production', () => {
    expect(() => assertDockerFallbackAllowed('production')).toThrow(/refuses.*local-process/i);
    expect(() => assertDockerFallbackAllowed('development')).not.toThrow();
  });

  it('rejects sandbox path traversal', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vora-runner-'));
    roots.push(root);
    const manager = new LocalProcessSandboxManager({ rootDirectory: root });
    const server = createRunnerServer({
      manager,
      serviceSecret: secret,
      dataDirectory: root,
      mode: 'local-process',
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const response = await fetch(`${baseUrl(server)}/sandboxes`, {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ labels: { ownerId: 'test' }, workingDirectory: '../escape' }),
      });
      expect(response.status).toBe(400);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: 'PATH_TRAVERSAL' },
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('reports the explicit lower-isolation fallback when Docker is unavailable', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vora-runner-'));
    roots.push(root);
    const server = createRunnerServer({
      manager: new LocalProcessSandboxManager({ rootDirectory: root }),
      serviceSecret: secret,
      dataDirectory: root,
      mode: 'local-process',
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const response = await fetch(`${baseUrl(server)}/health`);
      expect(response.status).toBe(200);
      await expect(response.json()).resolves.toEqual({
        ok: true,
        mode: 'local-process',
        lowerIsolation: true,
      });
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

function baseUrl(server: ReturnType<typeof createRunnerServer>): string {
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

function authHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${secret}`,
    'Content-Type': 'application/json',
  };
}
