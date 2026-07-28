import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { indexRepository } from './index.js';

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe('indexRepository', () => {
  it('indexes source files and ignores generated directories', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vora-index-'));
    roots.push(root);
    await mkdir(join(root, 'src'));
    await mkdir(join(root, 'node_modules'));
    await writeFile(join(root, 'src', 'index.ts'), 'export const value = 1;\n');
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({ scripts: { test: 'vitest run' } }),
    );
    await writeFile(join(root, 'node_modules', 'ignored.js'), 'ignored');

    const index = await indexRepository(root);

    expect(index.files.map((file) => file.path)).toEqual(['package.json', 'src/index.ts']);
    expect(index.manifests[0]?.scripts).toEqual({ test: 'vitest run' });
    expect(index.files[1]?.language).toBe('TypeScript');
  });

  it('reports incremental changes and deletions', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vora-index-'));
    roots.push(root);
    await writeFile(join(root, 'current.ts'), 'current');

    const index = await indexRepository(root, {
      previousHashes: new Map([
        ['current.ts', 'stale'],
        ['deleted.ts', 'gone'],
      ]),
    });

    expect(index.changed).toHaveLength(1);
    expect(index.deletedPaths).toEqual(['deleted.ts']);
  });
});
