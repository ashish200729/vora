import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { sql } from 'drizzle-orm';
import { drizzle as drizzleSqlite } from 'drizzle-orm/better-sqlite3';
import { drizzle as drizzlePostgres } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import {
  type DatabaseConfigInput,
  type DatabaseDriver,
  type ResolvedDatabaseConfig,
  resolveDatabaseConfig,
} from './config.js';
import { schema } from './schema.js';

const { Pool } = pg;

type SqliteDatabase = ReturnType<typeof drizzleSqlite>;
type PostgresDatabase = ReturnType<typeof drizzlePostgres<typeof schema>>;

export type Database = SqliteDatabase | PostgresDatabase;

export interface DatabaseConnection {
  driver: DatabaseDriver;
  config: ResolvedDatabaseConfig;
  db: Database;
  close(): Promise<void>;
}

export function createDatabaseConnection(input: DatabaseConfigInput = {}): DatabaseConnection {
  const config = resolveDatabaseConfig({
    databaseUrl: input.databaseUrl ?? process.env.DATABASE_URL,
    dataDir: input.dataDir ?? process.env.DATA_DIR,
  });

  if (config.driver === 'postgres') {
    const pool = new Pool({ connectionString: config.url });

    return {
      driver: 'postgres',
      config,
      db: drizzlePostgres(pool, { schema }),
      async close() {
        await pool.end();
      },
    };
  }

  mkdirSync(dirname(config.path!), { recursive: true });
  const sqlite = new Database(config.path!);

  return {
    driver: 'sqlite',
    config,
    // The product schema is PostgreSQL-first. SQLite remains a lightweight
    // connection target for local health checks and smoke tests only.
    db: drizzleSqlite(sqlite),
    async close() {
      sqlite.close();
    },
  };
}

export async function verifyDatabaseConnection(connection: DatabaseConnection): Promise<void> {
  if (connection.driver === 'postgres') {
    await (connection.db as PostgresDatabase).execute(sql`SELECT 1`);
    return;
  }

  (connection.db as SqliteDatabase).run(sql`SELECT 1`);
}
