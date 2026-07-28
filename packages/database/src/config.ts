import { join } from 'node:path';

export type DatabaseDriver = 'sqlite' | 'postgres';

export interface ResolvedDatabaseConfig {
  driver: DatabaseDriver;
  /** PostgreSQL connection string — set when driver is postgres */
  url?: string;
  /** SQLite file path — set when driver is sqlite */
  path?: string;
}

export interface DatabaseConfigInput {
  databaseUrl?: string;
  dataDir?: string;
}

const DEFAULT_DATA_DIR = './data';
const SQLITE_FILENAME = 'vora.db';

export function isPostgresDatabaseUrl(url: string): boolean {
  return url.startsWith('postgresql://') || url.startsWith('postgres://');
}

export function resolveDatabaseConfig(input: DatabaseConfigInput = {}): ResolvedDatabaseConfig {
  const databaseUrl = input.databaseUrl?.trim();

  if (databaseUrl && isPostgresDatabaseUrl(databaseUrl)) {
    return {
      driver: 'postgres',
      url: databaseUrl,
    };
  }

  const dataDir = input.dataDir?.trim() || DEFAULT_DATA_DIR;

  return {
    driver: 'sqlite',
    path: join(dataDir, SQLITE_FILENAME),
  };
}
