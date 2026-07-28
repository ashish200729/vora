import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { outboxEvents, schema } from './schema.js';

export interface OutboxEventInput {
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: unknown;
  availableAt?: Date;
}

export type OutboxDatabase = Pick<NodePgDatabase<typeof schema>, 'insert'>;
export type InsertedOutboxEvent = typeof outboxEvents.$inferSelect;

function toInsertValue(input: OutboxEventInput): typeof outboxEvents.$inferInsert {
  return {
    aggregateType: input.aggregateType,
    aggregateId: input.aggregateId,
    eventType: input.eventType,
    payload: input.payload,
    availableAt: input.availableAt,
  };
}

export async function insertOutboxEvent(
  db: OutboxDatabase,
  input: OutboxEventInput,
): Promise<InsertedOutboxEvent> {
  const [event] = await db.insert(outboxEvents).values(toInsertValue(input)).returning();

  if (!event) {
    throw new Error('Outbox event insert returned no row');
  }

  return event;
}

export async function insertOutboxEvents(
  db: OutboxDatabase,
  inputs: readonly OutboxEventInput[],
): Promise<InsertedOutboxEvent[]> {
  if (inputs.length === 0) {
    return [];
  }

  return db.insert(outboxEvents).values(inputs.map(toInsertValue)).returning();
}
