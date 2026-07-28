import type { QueueName } from './queues.js';
import { DeterministicJobError, jobIdFor } from './queues.js';

export interface OutboxRecord {
  id: string;
  aggregateType: string;
  aggregateId: string;
  eventType: string;
  payload: unknown;
  attempts: number;
}

export interface DispatchJob {
  queue: QueueName;
  name: string;
  jobId: string;
  data: Record<string, unknown>;
}

export interface OutboxDispatcherDependencies {
  loadBatch(limit: number): Promise<OutboxRecord[]>;
  enqueue(job: DispatchJob): Promise<void>;
  markDelivered(eventId: string): Promise<void>;
  markFailed(eventId: string, error: string, deterministic: boolean): Promise<void>;
}

export async function dispatchOutboxBatch(
  dependencies: OutboxDispatcherDependencies,
  limit = 100,
): Promise<{ delivered: number; failed: number }> {
  const records = await dependencies.loadBatch(limit);
  let delivered = 0;
  let failed = 0;
  for (const record of records) {
    try {
      const job = outboxRecordToJob(record);
      await dependencies.enqueue(job);
      await dependencies.markDelivered(record.id);
      delivered += 1;
    } catch (error) {
      const deterministic = error instanceof DeterministicJobError;
      const message = error instanceof Error ? error.message : 'Unknown outbox dispatch failure';
      await dependencies.markFailed(record.id, message, deterministic);
      failed += 1;
    }
  }
  return { delivered, failed };
}

export function outboxRecordToJob(record: OutboxRecord): DispatchJob {
  const payload = asPayload(record.payload);
  switch (record.eventType) {
    case 'run.queued':
    case 'run.requeue':
    case 'run.execution.requested':
      return {
        queue: 'run-execution',
        name: 'execute-run',
        jobId: jobIdFor(
          'run-execution',
          stringValue(payload.runId) ?? record.aggregateId,
          record.id,
        ),
        data: {
          ...payload,
          runId: stringValue(payload.runId) ?? record.aggregateId,
          eventId: record.id,
        },
      };
    case 'repository.index.requested':
      return {
        queue: 'repository-indexing',
        name: 'index-repository',
        jobId: jobIdFor('repository-indexing', record.aggregateId, record.id),
        data: {
          ...payload,
          repositoryIndexId:
            stringValue(payload.repositoryIndexId) ??
            stringValue(payload.indexId) ??
            record.aggregateId,
          projectId: stringValue(payload.projectId),
          rootPath: stringValue(payload.rootPath),
          sourceId: stringValue(payload.sourceId),
          revision: stringValue(payload.revision),
          eventId: record.id,
        },
      };
    case 'environment.build.requested':
      return makeJob('environment-builds', 'build-environment', record, payload);
    case 'artifact.process.requested':
      return makeJob('artifact-processing', 'process-artifact', record, payload);
    case 'automation.fire':
      return makeJob('automation-scheduler', 'fire-automation', record, payload);
    case 'cleanup.requested':
      return makeJob('cleanup', 'cleanup', record, payload);
    case 'task.created':
    case 'task.message.created':
    case 'task.message.recorded':
      // Informational domain events — acknowledge without enqueueing work.
      return {
        queue: 'cleanup',
        name: 'noop',
        jobId: jobIdFor('cleanup', record.aggregateId, record.id),
        data: { ...payload, eventId: record.id, noop: true },
      };
    default:
      throw new DeterministicJobError(`Unsupported outbox event type: ${record.eventType}`);
  }
}

function makeJob(
  queue: QueueName,
  name: string,
  record: OutboxRecord,
  payload: Record<string, unknown>,
): DispatchJob {
  return {
    queue,
    name,
    jobId: jobIdFor(queue, record.aggregateId, record.id),
    data: { ...payload, eventId: record.id },
  };
}

function asPayload(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new DeterministicJobError('Outbox payload must be an object');
  }
  return value as Record<string, unknown>;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}
