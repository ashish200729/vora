import { Queue, Worker, type Job, type Processor } from 'bullmq';
import { Redis } from 'ioredis';
import { loadRootEnv } from '@vora/config';
import { createLogger } from '@vora/logger';
import { loadEnv } from './config/env.js';
import { dispatchOutboxBatch } from './outbox.js';
import {
  createArtifactProcessor,
  createCleanupProcessor,
  createEnvironmentBuildProcessor,
  createRepositoryProcessor,
} from './processors.js';
import {
  QUEUE_NAMES,
  RETRY_OPTIONS,
  type ArtifactProcessingJob,
  type CleanupJob,
  type EnvironmentBuildJob,
  type QueueName,
  type QueueRegistry,
  type RepositoryIndexingJob,
  type RunExecutionJob,
} from './queues.js';
import { reconcileRunQueue } from './reconciliation.js';
import { createRunProcessor } from './run-processor.js';
import { createAutomationScheduler } from './scheduler.js';
import { WorkerStore } from './store.js';

loadRootEnv();

const env = loadEnv();
const logger = createLogger({ name: 'worker', level: env.LOG_LEVEL });
const connection = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
const store = new WorkerStore(env.DATABASE_URL);
const queues = Object.fromEntries(
  QUEUE_NAMES.map((name) => [name, new Queue(name, { connection })]),
) as QueueRegistry;
const workers: Worker[] = [];
let shuttingDown = false;
let reconcileTimer: NodeJS.Timeout | undefined;

async function start(): Promise<void> {
  workers.push(
    makeWorker<RunExecutionJob>(
      'run-execution',
      createRunProcessor(store, env),
      env.VORA_RUN_CONCURRENCY,
    ),
    makeWorker<RepositoryIndexingJob>(
      'repository-indexing',
      withHeartbeat(createRepositoryProcessor(store, env.DATA_DIR)),
      env.VORA_INDEX_CONCURRENCY,
    ),
    makeWorker<EnvironmentBuildJob>(
      'environment-builds',
      withHeartbeat(createEnvironmentBuildProcessor(store)),
      env.VORA_BUILD_CONCURRENCY,
    ),
    makeWorker<ArtifactProcessingJob>(
      'artifact-processing',
      withHeartbeat(createArtifactProcessor(store)),
      env.VORA_ARTIFACT_CONCURRENCY,
    ),
    makeWorker('automation-scheduler', withHeartbeat(createAutomationScheduler(store)), 1),
    makeWorker(
      'outbox-dispatch',
      withHeartbeat(async () => {
        return dispatchOutboxBatch(
          store.outboxDependencies(async (dispatchJob) => {
            await queues[dispatchJob.queue].add(dispatchJob.name, dispatchJob.data, {
              ...RETRY_OPTIONS,
              jobId: dispatchJob.jobId,
            });
          }),
        );
      }),
      1,
    ),
    makeWorker<CleanupJob>(
      'cleanup',
      withHeartbeat(createCleanupProcessor(store, env.DATA_DIR)),
      1,
    ),
  );

  await Promise.all([
    queues['outbox-dispatch'].upsertJobScheduler(
      'outbox-poll',
      { every: env.VORA_OUTBOX_POLL_MS },
      { name: 'dispatch-outbox', data: {} },
    ),
    queues['automation-scheduler'].upsertJobScheduler(
      'automation-cron-scan',
      { pattern: '* * * * *' },
      { name: 'scan-automations', data: {} },
    ),
    queues.cleanup.upsertJobScheduler(
      'hourly-cleanup',
      { pattern: '17 * * * *' },
      { name: 'cleanup', data: { requestedAt: new Date().toISOString() } },
    ),
  ]);

  await reconcile();
  reconcileTimer = setInterval(() => void reconcile(), env.VORA_RECONCILE_MS);
  reconcileTimer.unref();
  logger.info(
    {
      queues: QUEUE_NAMES,
      workerId: env.VORA_WORKER_ID,
      fakeModel: env.VORA_USE_FAKE_MODEL,
      environmentModelConfigured: Boolean(
        env.OPENAI_API_KEY || env.ANTHROPIC_API_KEY || env.GOOGLE_API_KEY,
      ),
    },
    'Production worker started',
  );
}

function makeWorker<T>(
  queueName: QueueName,
  processor: Processor<T>,
  concurrency: number,
): Worker<T> {
  const worker = new Worker<T>(queueName, processor, {
    connection,
    concurrency,
    lockDuration: Math.max(30_000, env.VORA_LEASE_SECONDS * 1_000),
    stalledInterval: 30_000,
    maxStalledCount: 2,
  });
  worker.on('completed', (job) => {
    logger.info({ queueName, jobId: job.id }, 'Job completed');
  });
  worker.on('failed', (job, error) => {
    logger.error(
      { queueName, jobId: job?.id, attemptsMade: job?.attemptsMade, error },
      'Job failed',
    );
  });
  worker.on('error', (error) => logger.error({ queueName, error }, 'Queue worker error'));
  return worker;
}

function withHeartbeat<T, R>(processor: (job: Job<T>) => Promise<R>): Processor<T, R> {
  return async (job) => {
    const timer = setInterval(() => {
      void job.updateProgress({ heartbeatAt: new Date().toISOString() });
    }, 10_000);
    timer.unref();
    try {
      await job.updateProgress({ heartbeatAt: new Date().toISOString() });
      return await processor(job);
    } finally {
      clearInterval(timer);
    }
  };
}

async function reconcile(): Promise<void> {
  if (shuttingDown) return;
  try {
    const result = await reconcileRunQueue(store, queues['run-execution']);
    if (result.requeued > 0 || result.failed > 0) {
      logger.warn(result, 'Run queue reconciliation repaired drift');
    }
  } catch (error) {
    logger.error({ error }, 'Run queue reconciliation failed');
  }
}

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  if (reconcileTimer) clearInterval(reconcileTimer);
  logger.info({ signal }, 'Stopping new work and checkpointing active jobs');
  try {
    await Promise.all(workers.map((worker) => worker.pause(true)));
    await Promise.all(workers.map((worker) => worker.close()));
    await Promise.all(Object.values(queues).map((queue) => queue.close()));
    await store.close();
    await connection.quit();
    logger.info('Worker shutdown complete');
  } catch (error) {
    logger.error({ error }, 'Worker shutdown failed');
    process.exitCode = 1;
  }
}

process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));

void start().catch(async (error: unknown) => {
  logger.fatal({ error }, 'Worker failed to start');
  process.exitCode = 1;
  await shutdown('startup-error');
});
