import type { JobsOptions, Queue } from 'bullmq';

export const QUEUE_NAMES = [
  'run-execution',
  'repository-indexing',
  'environment-builds',
  'artifact-processing',
  'automation-scheduler',
  'outbox-dispatch',
  'cleanup',
] as const;

export type QueueName = (typeof QUEUE_NAMES)[number];

export interface RunExecutionJob {
  runId: string;
  eventId?: string;
}

export interface RepositoryIndexingJob {
  repositoryIndexId: string;
  projectId: string;
  rootPath?: string;
  sourceId?: string;
  revision?: string;
}

export interface EnvironmentBuildJob {
  environmentBuildId: string;
}

export interface ArtifactProcessingJob {
  artifactId: string;
}

export interface AutomationSchedulerJob {
  automationId?: string;
  fireTime?: string;
}

export interface CleanupJob {
  requestedAt?: string;
  noop?: boolean;
}

export type QueueRegistry = Record<QueueName, Queue>;

export const RETRY_OPTIONS: JobsOptions = {
  attempts: 6,
  backoff: { type: 'exponential', delay: 1_000, jitter: 0.5 },
  removeOnComplete: { age: 24 * 60 * 60, count: 10_000 },
  removeOnFail: { age: 7 * 24 * 60 * 60, count: 20_000 },
};

export class DeterministicJobError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DeterministicJobError';
  }
}

export function jobIdFor(queue: QueueName, aggregateId: string, eventId?: string): string {
  return `${queue}:${aggregateId}:${eventId ?? 'direct'}`.replaceAll(':', '-');
}
