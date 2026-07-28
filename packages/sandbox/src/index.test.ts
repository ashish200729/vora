import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LocalProcessSandboxManager } from './index.js';

const temporaryPaths: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryPaths.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('LocalProcessSandboxManager', () => {
  it('runs argument-array commands and reports output metadata', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vora-sandbox-test-'));
    temporaryPaths.push(root);
    const manager = new LocalProcessSandboxManager({ rootDirectory: root });
    const sandbox = await manager.createSandbox({ labels: { ownerId: 'test' } });
    await manager.startSandbox(sandbox.id);

    const result = await manager.execCommand(sandbox.id, {
      executable: process.execPath,
      args: ['-e', 'process.stdout.write("ready")'],
    });

    expect(result).toMatchObject({
      exitCode: 0,
      stdout: 'ready',
      timedOut: false,
      output: { truncated: false },
    });
    await manager.destroySandbox(sandbox.id);
  });

  it('copies files through the isolated workspace', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vora-sandbox-test-'));
    const host = await mkdtemp(join(tmpdir(), 'vora-sandbox-host-'));
    temporaryPaths.push(root, host);
    const source = join(host, 'source.txt');
    const output = join(host, 'output.txt');
    await writeFile(source, 'safe', 'utf8');
    const manager = new LocalProcessSandboxManager({ rootDirectory: root });
    const sandbox = await manager.createSandbox({ labels: { ownerId: 'test' } });

    await manager.copyFileIn({
      sandboxId: sandbox.id,
      sourcePath: source,
      destinationPath: 'nested/file.txt',
    });
    await manager.copyFileOut({
      sandboxId: sandbox.id,
      sourcePath: 'nested/file.txt',
      destinationPath: output,
    });

    await expect(readFile(output, 'utf8')).resolves.toBe('safe');
    await manager.destroySandbox(sandbox.id);
  });
});
