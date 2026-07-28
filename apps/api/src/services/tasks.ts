import { desc, eq } from 'drizzle-orm';
import {
  idempotencyKeys,
  insertOutboxEvent,
  projects,
  taskAttachments,
  taskMessages,
  tasks,
  type DatabaseConnection,
} from '@vora/database';
import type { MessageRole, TaskMode } from '@vora/shared-types';
import { productDatabase } from '../lib/database.js';
import { getIdempotentResponse, hashRequest, idempotencyInsert } from '../lib/idempotency.js';
import { ApiError, notFound } from '../lib/errors.js';

export interface TaskInput {
  projectId?: string | null;
  title: string;
  prompt: string;
  mode: TaskMode;
  priority?: number;
  metadata?: Record<string, unknown>;
}

export interface TaskListOptions {
  projectId?: string | null;
  noRepository?: boolean;
  includeArchived?: boolean;
  search?: string;
  cursor?: string;
  limit?: number;
}

const REPO_REQUIRED_MODES: ReadonlySet<TaskMode> = new Set(['build', 'fix', 'review']);

export class TasksService {
  constructor(private readonly connection: DatabaseConnection) {}

  async list(options: TaskListOptions | string | undefined = {}, includeArchivedLegacy = false) {
    const optionsNormalized: TaskListOptions =
      typeof options === 'string' || options === undefined
        ? { projectId: options, includeArchived: includeArchivedLegacy }
        : options;
    const {
      projectId,
      noRepository = false,
      includeArchived = false,
      search,
      cursor,
      limit = 50,
    } = optionsNormalized;
    const db = productDatabase(this.connection);
    const rows = await db.select().from(tasks).orderBy(desc(tasks.updatedAt));
    const filtered = rows.filter((task) => {
      if (!includeArchived && task.archivedAt !== null) return false;
      if (noRepository && task.projectId !== null) return false;
      if (projectId && task.projectId !== projectId) return false;
      if (search) {
        const needle = search.toLowerCase();
        if (
          !task.title.toLowerCase().includes(needle) &&
          !task.prompt.toLowerCase().includes(needle)
        ) {
          return false;
        }
      }
      if (cursor && task.updatedAt.toISOString() >= cursor) return false;
      return true;
    });
    return filtered.slice(0, limit);
  }

  async get(id: string) {
    const db = productDatabase(this.connection);
    const [task] = await db.select().from(tasks).where(eq(tasks.id, id)).limit(1);
    if (!task) throw notFound('TASK_NOT_FOUND', 'Task');
    return task;
  }

  async create(input: TaskInput, idempotencyKey?: string) {
    const projectId = input.projectId ?? null;
    if (!projectId && REPO_REQUIRED_MODES.has(input.mode)) {
      throw new ApiError(
        400,
        'PROJECT_REQUIRED',
        'This task mode requires a project/repository. Select a repository or use explore/custom mode.',
      );
    }

    const db = productDatabase(this.connection);
    if (projectId) {
      const [project] = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.id, projectId))
        .limit(1);
      if (!project) throw notFound('PROJECT_NOT_FOUND', 'Project');
    }
    const requestHash = hashRequest(input);
    if (idempotencyKey) {
      const replay = await getIdempotentResponse(db, 'task.create', idempotencyKey, requestHash);
      if (replay) return { task: replay.body, status: replay.status, replayed: true };
    }

    const task = await db.transaction(async (tx) => {
      const [created] = await tx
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
      if (!created) throw new ApiError(500, 'INTERNAL_ERROR', 'Task insert returned no row');
      await insertOutboxEvent(tx, {
        aggregateType: 'task',
        aggregateId: created.id,
        eventType: 'task.created',
        payload: { taskId: created.id, projectId: created.projectId },
      });
      if (idempotencyKey) {
        await tx
          .insert(idempotencyKeys)
          .values(idempotencyInsert('task.create', idempotencyKey, requestHash, 201, created));
      }
      return created;
    });
    return { task, status: 201, replayed: false };
  }

  async update(
    id: string,
    input: Partial<Pick<TaskInput, 'title' | 'prompt' | 'mode' | 'priority' | 'metadata'>>,
  ) {
    const db = productDatabase(this.connection);
    const [task] = await db
      .update(tasks)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(tasks.id, id))
      .returning();
    if (!task) throw notFound('TASK_NOT_FOUND', 'Task');
    return task;
  }

  async archive(id: string) {
    const db = productDatabase(this.connection);
    const [task] = await db
      .update(tasks)
      .set({ archivedAt: new Date(), status: 'archived', updatedAt: new Date() })
      .where(eq(tasks.id, id))
      .returning();
    if (!task) throw notFound('TASK_NOT_FOUND', 'Task');
    return task;
  }

  async remove(id: string): Promise<void> {
    const db = productDatabase(this.connection);
    const [task] = await db.delete(tasks).where(eq(tasks.id, id)).returning();
    if (!task) throw notFound('TASK_NOT_FOUND', 'Task');
  }

  async messages(taskId: string) {
    await this.get(taskId);
    const db = productDatabase(this.connection);
    return db
      .select()
      .from(taskMessages)
      .where(eq(taskMessages.taskId, taskId))
      .orderBy(taskMessages.createdAt);
  }

  async addMessage(
    taskId: string,
    input: {
      role: MessageRole;
      content: string;
      runId?: string;
      metadata?: Record<string, unknown>;
    },
  ) {
    const db = productDatabase(this.connection);
    await this.get(taskId);
    return db.transaction(async (tx) => {
      const [message] = await tx
        .insert(taskMessages)
        .values({ taskId, ...input })
        .returning();
      if (!message) throw new Error('Task message insert returned no row');
      await insertOutboxEvent(tx, {
        aggregateType: 'task',
        aggregateId: taskId,
        eventType: input.role === 'user' ? 'task.message.created' : 'task.message.recorded',
        payload: { taskId, messageId: message.id, runId: input.runId },
      });
      return message;
    });
  }

  async attachments(taskId: string) {
    await this.get(taskId);
    const db = productDatabase(this.connection);
    return db
      .select()
      .from(taskAttachments)
      .where(eq(taskAttachments.taskId, taskId))
      .orderBy(desc(taskAttachments.createdAt));
  }

  async addAttachment(
    taskId: string,
    input: {
      name: string;
      mediaType: string;
      storageUri: string;
      sizeBytes: number;
      checksum?: string;
      messageId?: string;
      metadata?: Record<string, unknown>;
    },
  ) {
    await this.get(taskId);
    const db = productDatabase(this.connection);
    const [attachment] = await db
      .insert(taskAttachments)
      .values({ taskId, ...input })
      .returning();
    if (!attachment) throw new Error('Task attachment insert returned no row');
    return attachment;
  }
}
