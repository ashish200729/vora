import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { schema, type DatabaseConnection } from '@vora/database';
import { ApiError } from './errors.js';

export type ProductDatabase = NodePgDatabase<typeof schema>;

export function productDatabase(connection: DatabaseConnection): ProductDatabase {
  if (connection.driver !== 'postgres') {
    throw new ApiError(
      503,
      'DATABASE_UNAVAILABLE',
      'This endpoint requires the PostgreSQL product database',
    );
  }
  return connection.db as ProductDatabase;
}
