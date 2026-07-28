import { createHash } from 'node:crypto';
import { and, eq, gt } from 'drizzle-orm';
import { idempotencyKeys } from '@vora/database';
import type { ProductDatabase } from './database.js';
import { ApiError } from './errors.js';

export interface StoredIdempotencyResponse {
  status: number;
  body: unknown;
}

export function hashRequest(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export async function getIdempotentResponse(
  db: ProductDatabase,
  scope: string,
  key: string,
  requestHash: string,
): Promise<StoredIdempotencyResponse | null> {
  const [stored] = await db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.scope, scope),
        eq(idempotencyKeys.key, key),
        gt(idempotencyKeys.expiresAt, new Date()),
      ),
    )
    .limit(1);
  if (!stored) return null;
  if (stored.requestHash !== requestHash) {
    throw new ApiError(
      409,
      'IDEMPOTENCY_CONFLICT',
      'Idempotency key was already used with a different request',
    );
  }
  if (stored.responseStatus === null) {
    throw new ApiError(409, 'CONFLICT', 'A request with this idempotency key is in progress');
  }
  return { status: stored.responseStatus, body: stored.responseBody };
}

export function idempotencyInsert(
  scope: string,
  key: string,
  requestHash: string,
  responseStatus: number,
  responseBody: unknown,
): typeof idempotencyKeys.$inferInsert {
  return {
    scope,
    key,
    requestHash,
    responseStatus,
    responseBody,
    expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
  };
}
