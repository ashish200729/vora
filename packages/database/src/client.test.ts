import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDatabaseConnection, verifyDatabaseConnection } from './client.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function createTempDataDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'vora-db-'));
  tempDirs.push(dir);
  return dir;
}

describe('createDatabaseConnection', () => {
  it('creates a sqlite database by default', async () => {
    const dataDir = createTempDataDir();
    const connection = createDatabaseConnection({ dataDir });

    expect(connection.driver).toBe('sqlite');
    await verifyDatabaseConnection(connection);
    await connection.close();
  });
});
