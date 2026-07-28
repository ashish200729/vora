import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadRootEnv } from './load-env-file.js';

const tempDirectories: string[] = [];
const originalDataDirectory = process.env.DATA_DIR;
const originalAllowedRoots = process.env.VORA_ALLOWED_LOCAL_ROOTS;

afterEach(() => {
  if (originalDataDirectory === undefined) delete process.env.DATA_DIR;
  else process.env.DATA_DIR = originalDataDirectory;
  if (originalAllowedRoots === undefined) delete process.env.VORA_ALLOWED_LOCAL_ROOTS;
  else process.env.VORA_ALLOWED_LOCAL_ROOTS = originalAllowedRoots;

  for (const directory of tempDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('loadRootEnv', () => {
  it('anchors shared relative paths to the repository env directory', () => {
    const root = mkdtempSync(join(tmpdir(), 'vora-env-'));
    const nested = join(root, 'apps', 'worker');
    tempDirectories.push(root);
    mkdirSync(nested, { recursive: true });
    writeFileSync(
      join(root, '.env'),
      ['DATA_DIR=./data', 'VORA_ALLOWED_LOCAL_ROOTS=./data/repositories,/opt/shared'].join('\n'),
    );
    delete process.env.DATA_DIR;
    delete process.env.VORA_ALLOWED_LOCAL_ROOTS;

    expect(loadRootEnv(nested)).toBe(join(root, '.env'));
    expect(process.env.DATA_DIR).toBe(resolve(root, 'data'));
    expect(process.env.VORA_ALLOWED_LOCAL_ROOTS).toBe(
      `${resolve(root, 'data/repositories')},/opt/shared`,
    );
  });
});
