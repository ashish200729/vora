import { describe, expect, it, vi } from 'vitest';
import { dispatchOutboxBatch, outboxRecordToJob, type OutboxRecord } from './outbox.js';

const event: OutboxRecord = {
  id: 'event-1',
  aggregateType: 'run',
  aggregateId: 'run-1',
  eventType: 'run.queued',
  payload: { runId: 'run-1' },
  attempts: 0,
};

describe('outbox dispatch', () => {
  it('marks an event delivered only after enqueue confirms', async () => {
    const calls: string[] = [];
    const result = await dispatchOutboxBatch({
      loadBatch: async () => [event],
      enqueue: async () => {
        calls.push('enqueue');
      },
      markDelivered: async () => {
        calls.push('delivered');
      },
      markFailed: async () => {
        calls.push('failed');
      },
    });

    expect(calls).toEqual(['enqueue', 'delivered']);
    expect(result).toEqual({ delivered: 1, failed: 0 });
  });

  it('retains an event for retry when enqueue fails', async () => {
    const markFailed = vi.fn(async () => undefined);
    const result = await dispatchOutboxBatch({
      loadBatch: async () => [event],
      enqueue: async () => {
        throw new Error('redis unavailable');
      },
      markDelivered: async () => {
        throw new Error('must not be called');
      },
      markFailed,
    });

    expect(result).toEqual({ delivered: 0, failed: 1 });
    expect(markFailed).toHaveBeenCalledWith('event-1', 'redis unavailable', false);
  });

  it('derives a stable job id to prevent duplicate jobs', () => {
    const first = outboxRecordToJob(event);
    const replay = outboxRecordToJob({ ...event });

    expect(first.jobId).toBe(replay.jobId);
    expect(first.jobId).toContain('run-1');
    expect(first.jobId).toContain('event-1');
  });

  it('maps run.execution.requested to the run-execution queue', () => {
    const job = outboxRecordToJob({
      ...event,
      eventType: 'run.execution.requested',
    });
    expect(job.queue).toBe('run-execution');
    expect(job.data.runId).toBe('run-1');
  });
});
