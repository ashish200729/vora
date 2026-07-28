import { fileURLToPath, pathToFileURL } from 'node:url';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import pg from 'pg';

const { Pool } = pg;
const DEFAULT_LOCK_NAME = 'vora:database:migrations';

export interface MigrationOptions {
  databaseUrl?: string;
  migrationsFolder?: string;
  advisoryLockName?: string;
}

export async function runMigrations(options: MigrationOptions = {}): Promise<void> {
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required to run PostgreSQL migrations');
  }

  const migrationsFolder =
    options.migrationsFolder ?? fileURLToPath(new URL('../migrations', import.meta.url));
  const advisoryLockName = options.advisoryLockName ?? DEFAULT_LOCK_NAME;
  const pool = new Pool({ connectionString: databaseUrl });
  const client = await pool.connect();

  try {
    await client.query('SELECT pg_advisory_lock(hashtext($1)::bigint)', [advisoryLockName]);
    await migrate(drizzle(client), { migrationsFolder });
  } finally {
    try {
      await client.query('SELECT pg_advisory_unlock(hashtext($1)::bigint)', [advisoryLockName]);
    } finally {
      client.release();
      await pool.end();
    }
  }
}

const entrypoint = process.argv[1];
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  runMigrations().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
