import type { Queue } from 'bullmq';
import { RETRY_OPTIONS } from './queues.js';
import type { WorkerStore } from './store.js';

export async function reconcileRunQueue(
  store: WorkerStore,
  queue: Queue,
): Promise<{ requeued: number; failed: number }> {
  const [databaseRuns, pendingJobs, failedJobs] = await Promise.all([
    store.listReconcileRuns(),
    queue.getJobs(['active', 'waiting', 'delayed', 'prioritized', 'paused'], 0, 10_000),
    queue.getJobs(['failed'], 0, 10_000),
  ]);
  const queuedRunIds = new Set(
    pendingJobs
      .map((job) => runIdFrom(job.data))
      .filter((value): value is string => value !== null),
  );
  const unrecoverableRunIds = new Set(
    failedJobs
      .filter((job) => job.attemptsMade >= (job.opts.attempts ?? RETRY_OPTIONS.attempts ?? 1))
      .map((job) => runIdFrom(job.data))
      .filter((value): value is string => value !== null),
  );
  let requeued = 0;
  let failed = 0;
  for (const run of databaseRuns) {
    if (queuedRunIds.has(run.id)) continue;
    if (unrecoverableRunIds.has(run.id)) {
      await store.failRun(
        run.id,
        'WORKER_RETRIES_EXHAUSTED',
        'Run queue retries were exhausted during reconciliation',
      );
      failed += 1;
      continue;
    }
    await queue.add(
      'execute-run',
      { runId: run.id },
      {
        ...RETRY_OPTIONS,
        jobId: `reconcile-run-${run.id}`,
      },
    );
    requeued += 1;
  }
  return { requeued, failed };
}

function runIdFrom(value: unknown): string | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const runId = (value as Record<string, unknown>).runId;
  return typeof runId === 'string' ? runId : null;
}
