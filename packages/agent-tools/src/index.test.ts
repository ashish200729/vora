import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { assertToolPermission, createDefaultToolset, validateAgentPath } from './index.js';

const temporaryPaths: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryPaths.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('agent tool path validation', () => {
  it('rejects traversal and symlink escapes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vora-tools-test-'));
    const outside = await mkdtemp(join(tmpdir(), 'vora-tools-outside-'));
    temporaryPaths.push(root, outside);
    await symlink(outside, join(root, 'escape'));

    await expect(validateAgentPath(root, '../secret')).rejects.toMatchObject({
      code: 'PATH_TRAVERSAL',
    });
    await expect(validateAgentPath(root, 'escape/secret')).rejects.toMatchObject({
      code: 'PATH_TRAVERSAL',
    });
  });
});

describe('task mode permissions', () => {
  it('allows reads but blocks writes and commands in explore mode', () => {
    expect(() => assertToolPermission('explore', 'read', false)).not.toThrow();
    expect(() => assertToolPermission('explore', 'write', true)).toThrow(/not permitted/);
    expect(() => assertToolPermission('explore', 'command', true)).toThrow(/not permitted/);
  });

  it('enforces permissions when a registered tool executes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vora-tools-test-'));
    temporaryPaths.push(root);
    const registry = createDefaultToolset({ workspaceRoot: root, taskMode: 'review' });

    await expect(
      registry.execute('create_file', { path: 'blocked.txt', content: 'no' }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
  });
});
