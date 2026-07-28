import { and, desc, eq, gt } from 'drizzle-orm';
import {
  approvals,
  canTransition,
  idempotencyKeys,
  insertOutboxEvent,
  projects,
  runEvents,
  runs,
  runStateHistory,
  taskMessages,
  tasks,
  type DatabaseConnection,
} from '@vora/database';
import type { RunState, TaskMode } from '@vora/shared-types';
import { productDatabase } from '../lib/database.js';
import { ApiError, notFound } from '../lib/errors.js';
import { getIdempotentResponse, hashRequest, idempotencyInsert } from '../lib/idempotency.js';

export interface CreateRunInput {
  taskId: string;
  providerModelId?: string;
  branchName?: string;
  baseRevision?: string;
  metadata?: Record<string, unknown>;
}

export interface StartTaskInput {
  projectId?: string | null;
  title: string;
  prompt: string;
  mode: TaskMode;
  priority?: number;
  metadata?: Record<string, unknown>;
  providerModelId?: string;
  runMetadata?: Record<string, unknown>;
}

const REPOSITORY_REQUIRED_MODES: ReadonlySet<TaskMode> = new Set(['build', 'fix', 'review']);

export class RunsService {
  constructor(
    private readonly connection: DatabaseConnection,
    private readonly maxConcurrentRuns = 4,
    private readonly maxProjectConcurrentRuns = 2,
  ) {}

  async list(taskId?: string) {
    const db = productDatabase(this.connection);
    const rows = await db.select().from(runs).orderBy(desc(runs.createdAt));
    return taskId ? rows.filter((run) => run.taskId === taskId) : rows;
  }

  async get(id: string) {
    const db = productDatabase(this.connection);
    const [run] = await db.select().from(runs).where(eq(runs.id, id)).limit(1);
    if (!run) throw notFound('RUN_NOT_FOUND', 'Run');
    return run;
  }

  async create(input: CreateRunInput, idempotencyKey?: string) {
    const db = productDatabase(this.connection);
    const requestHash = hashRequest(input);
    if (idempotencyKey) {
      const replay = await getIdempotentResponse(db, 'run.create', idempotencyKey, requestHash);
      if (replay) return { run: replay.body, status: replay.status, replayed: true };
    }
    const [task] = await db.select().from(tasks).where(eq(tasks.id, input.taskId)).limit(1);
    if (!task) throw notFound('TASK_NOT_FOUND', 'Task');
    const activeRuns = (await db.select().from(runs)).filter(
      (run) => !['completed', 'failed', 'cancelled'].includes(run.state),
    );
    if (activeRuns.length >= this.maxConcurrentRuns) {
      throw new ApiError(429, 'RATE_LIMITED', 'Global concurrent run limit reached');
    }
    if (
      task.projectId &&
      activeRuns.filter((run) => run.projectId === task.projectId).length >=
        this.maxProjectConcurrentRuns
    ) {
      throw new ApiError(429, 'RATE_LIMITED', 'Project concurrent run limit reached');
    }

    const run = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(runs)
        .values({
          taskId: task.id,
          projectId: task.projectId,
          providerModelId: input.providerModelId,
          branchName: input.branchName,
          baseRevision: input.baseRevision,
          metadata: input.metadata,
          state: 'queued',
        })
        .returning();
      if (!created) throw new Error('Run insert returned no row');
      await tx.insert(runStateHistory).values({
        runId: created.id,
        toState: 'queued',
        version: 0,
        reason: 'Run created',
      });
      await tx.insert(runEvents).values({
        runId: created.id,
        sequence: 1,
        eventType: 'run.created',
        payload: {
          type: 'run.created',
          runId: created.id,
          taskId: task.id,
          projectId: task.projectId,
          timestamp: created.createdAt.toISOString(),
          payload: { mode: task.mode, model: input.providerModelId },
        },
      });
      await insertOutboxEvent(tx, {
        aggregateType: 'run',
        aggregateId: created.id,
        eventType: 'run.execution.requested',
        payload: { runId: created.id, taskId: task.id, projectId: task.projectId },
      });
      if (idempotencyKey) {
        await tx
          .insert(idempotencyKeys)
          .values(idempotencyInsert('run.create', idempotencyKey, requestHash, 201, created));
      }
      return created;
    });
    return { run, status: 201, replayed: false };
  }

  async startTask(input: StartTaskInput, idempotencyKey?: string) {
    const projectId = input.projectId ?? null;
    if (!projectId && REPOSITORY_REQUIRED_MODES.has(input.mode)) {
      throw new ApiError(
        400,
        'PROJECT_REQUIRED',
        'This task mode requires a project/repository. Select a repository or use explore/custom mode.',
      );
    }

    const db = productDatabase(this.connection);
    const requestHash = hashRequest(input);
    if (idempotencyKey) {
      const replay = await getIdempotentResponse(db, 'task.start', idempotencyKey, requestHash);
      if (replay) return { result: replay.body, status: replay.status, replayed: true };
    }

    if (projectId) {
      const [project] = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);
      if (!project) throw notFound('PROJECT_NOT_FOUND', 'Project');
    }

    const activeRuns = (await db.select().from(runs)).filter(
      (run) => !['completed', 'failed', 'cancelled'].includes(run.state),
    );
    if (activeRuns.length >= this.maxConcurrentRuns) {
      throw new ApiError(429, 'RATE_LIMITED', 'Global concurrent run limit reached');
    }
    if (
      projectId &&
      activeRuns.filter((run) => run.projectId === projectId).length >=
        this.maxProjectConcurrentRuns
    ) {
      throw new ApiError(429, 'RATE_LIMITED', 'Project concurrent run limit reached');
    }

    const result = await db.transaction(async (tx) => {
      const [task] = await tx
        .insert(tasks)
        .values({
          projectId,
          title: input.title,
          prompt: input.prompt,
          mode: input.mode,
          priority: input.priority,
          metadata: input.metadata,
        })
        .returning();
      if (!task) throw new ApiError(500, 'INTERNAL_ERROR', 'Task insert returned no row');

      const [message] = await tx
        .insert(taskMessages)
        .values({
          taskId: task.id,
          role: 'user',
          content: input.prompt,
        })
        .returning();
      if (!message)
        throw new ApiError(500, 'INTERNAL_ERROR', 'Task message insert returned no row');

      const [run] = await tx
        .insert(runs)
        .values({
          taskId: task.id,
          projectId,
          providerModelId: input.providerModelId,
          metadata: input.runMetadata,
          state: 'queued',
        })
        .returning();
      if (!run) throw new ApiError(500, 'INTERNAL_ERROR', 'Run insert returned no row');

      await tx.insert(runStateHistory).values({
        runId: run.id,
        toState: 'queued',
        version: 0,
        reason: 'Task and run created atomically',
      });
      await tx.insert(runEvents).values({
        runId: run.id,
        sequence: 1,
        eventType: 'run.created',
        payload: {
          type: 'run.created',
          runId: run.id,
          taskId: task.id,
          projectId,
          timestamp: run.createdAt.toISOString(),
          payload: { mode: task.mode, model: input.providerModelId },
        },
      });
      await insertOutboxEvent(tx, {
        aggregateType: 'task',
        aggregateId: task.id,
        eventType: 'task.created',
        payload: { taskId: task.id, projectId },
      });
      await insertOutboxEvent(tx, {
        aggregateType: 'run',
        aggregateId: run.id,
        eventType: 'run.execution.requested',
        payload: { runId: run.id, taskId: task.id, projectId },
      });

      const response = { task, message, run };
      if (idempotencyKey) {
        await tx
          .insert(idempotencyKeys)
          .values(idempotencyInsert('task.start', idempotencyKey, requestHash, 201, response));
      }
      return response;
    });

    return { result, status: 201, replayed: false };
  }

  async events(runId: string, afterSequence = 0) {
    await this.get(runId);
    const db = productDatabase(this.connection);
    return db
      .select()
      .from(runEvents)
      .where(and(eq(runEvents.runId, runId), gt(runEvents.sequence, afterSequence)))
      .orderBy(runEvents.sequence)
      .limit(500);
  }

  async pendingApproval(runId: string) {
    await this.get(runId);
    const db = productDatabase(this.connection);
    const [approval] = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.runId, runId), eq(approvals.status, 'pending')))
      .orderBy(desc(approvals.requestedAt))
      .limit(1);
    if (!approval) throw notFound('NOT_FOUND', 'Pending approval');
    return approval;
  }

  private async transition(
    runId: string,
    nextState: RunState,
    reason: string,
    eventType: string,
    requestExecution = false,
  ) {
    const db = productDatabase(this.connection);
    return db.transaction(async (tx) => {
      const [current] = await tx.select().from(runs).where(eq(runs.id, runId)).limit(1);
      if (!current) throw notFound('RUN_NOT_FOUND', 'Run');
      if (!canTransition(current.state, nextState)) {
        throw new ApiError(
          409,
          'INVALID_STATE_TRANSITION',
          `${current.state} cannot transition to ${nextState}`,
        );
      }
      const version = current.stateVersion + 1;
      const [updated] = await tx
        .update(runs)
        .set({ state: nextState, stateVersion: version, updatedAt: new Date() })
        .where(and(eq(runs.id, runId), eq(runs.stateVersion, current.stateVersion)))
        .returning();
      if (!updated) throw new ApiError(409, 'CONFLICT', 'Run was modified concurrently');
      await tx.insert(runStateHistory).values({
        runId,
        fromState: current.state,
        toState: nextState,
        version,
        reason,
      });
      const [latest] = await tx
        .select({ sequence: runEvents.sequence })
        .from(runEvents)
        .where(eq(runEvents.runId, runId))
        .orderBy(desc(runEvents.sequence))
        .limit(1);
      await tx.insert(runEvents).values({
        runId,
        sequence: (latest?.sequence ?? 0) + 1,
        eventType,
        payload: {
          type: eventType,
          runId,
          taskId: current.taskId,
          projectId: current.projectId,
          timestamp: new Date().toISOString(),
          payload: { from: current.state, to: nextState, reason },
        },
      });
      await insertOutboxEvent(tx, {
        aggregateType: 'run',
        aggregateId: runId,
        eventType,
        payload: { runId, from: current.state, to: nextState, reason },
      });
      if (requestExecution) {
        await insertOutboxEvent(tx, {
          aggregateType: 'run',
          aggregateId: runId,
          eventType: 'run.execution.requested',
          payload: { runId, resumedAfterApproval: true },
        });
      }
      return updated;
    });
  }

  async cancel(runId: string, reason = 'Cancelled by operator') {
    const run = await this.get(runId);
    const immediateCancellation = ['created', 'awaiting_input', 'awaiting_approval'].includes(
      run.state,
    );
    return this.transition(
      runId,
      immediateCancellation ? 'cancelled' : 'cancel_requested',
      reason,
      'run.cancel.requested',
    );
  }

  async retry(runId: string) {
    const db = productDatabase(this.connection);
    const previous = await this.get(runId);
    if (!['failed', 'cancelled'].includes(previous.state)) {
      throw new ApiError(
        409,
        'INVALID_STATE_TRANSITION',
        'Only failed or cancelled runs can be retried',
      );
    }
    return db.transaction(async (tx) => {
      const [run] = await tx
        .insert(runs)
        .values({
          taskId: previous.taskId,
          projectId: previous.projectId,
          providerModelId: previous.providerModelId,
          state: 'queued',
          attempt: previous.attempt + 1,
          branchName: previous.branchName,
          baseRevision: previous.baseRevision,
          metadata: { previousRunId: previous.id },
        })
        .returning();
      if (!run) throw new Error('Retry run insert returned no row');
      await tx.insert(runStateHistory).values({
        runId: run.id,
        toState: 'queued',
        version: 0,
        reason: `Retry of run ${previous.id}`,
      });
      await tx.insert(runEvents).values({
        runId: run.id,
        sequence: 1,
        eventType: 'run.created',
        payload: {
          type: 'run.created',
          runId: run.id,
          taskId: run.taskId,
          projectId: run.projectId,
          timestamp: run.createdAt.toISOString(),
          payload: { retryOf: previous.id },
        },
      });
      await insertOutboxEvent(tx, {
        aggregateType: 'run',
        aggregateId: run.id,
        eventType: 'run.execution.requested',
        payload: { runId: run.id, previousRunId: previous.id },
      });
      return run;
    });
  }

  async resolveApproval(runId: string, approved: boolean, reason?: string) {
    const db = productDatabase(this.connection);
    await this.get(runId);
    const [approval] = await db
      .select()
      .from(approvals)
      .where(and(eq(approvals.runId, runId), eq(approvals.status, 'pending')))
      .orderBy(desc(approvals.requestedAt))
      .limit(1);
    if (!approval) throw notFound('NOT_FOUND', 'Pending approval');
    await db
      .update(approvals)
      .set({
        status: approved ? 'approved' : 'rejected',
        decisionReason: reason,
        resolvedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(approvals.id, approval.id));
    return this.transition(
      runId,
      approved ? 'executing' : 'cancelled',
      reason ?? (approved ? 'Approved' : 'Rejected'),
      'approval.resolved',
      approved,
    );
  }

  async publish(runId: string) {
    const run = await this.get(runId);
    if (run.state === 'awaiting_approval') {
      throw new ApiError(
        409,
        'INVALID_STATE_TRANSITION',
        'Resolve the pending approval before publishing',
      );
    }
    if (run.state !== 'publishing') {
      throw new ApiError(409, 'INVALID_STATE_TRANSITION', 'Run is not ready to publish');
    }
    return run;
  }
}
