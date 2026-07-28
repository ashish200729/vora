import { desc, eq } from 'drizzle-orm';
import {
  automationExecutions,
  automations,
  insertOutboxEvent,
  runs,
  tasks,
  type DatabaseConnection,
} from '@vora/database';
import type { AutomationConcurrency, AutomationTrigger, TaskMode } from '@vora/shared-types';
import { productDatabase } from '../lib/database.js';
import { ApiError, notFound } from '../lib/errors.js';

export interface AutomationInput {
  projectId: string;
  name: string;
  trigger: AutomationTrigger;
  triggerConfig?: Record<string, unknown>;
  concurrency?: AutomationConcurrency;
  taskTemplate: Record<string, unknown>;
  enabled?: boolean;
  nextRunAt?: Date | null;
}

function templateValue(template: Record<string, unknown>, key: string): string | undefined {
  const value = template[key];
  return typeof value === 'string' ? value : undefined;
}

export class AutomationsService {
  constructor(private readonly connection: DatabaseConnection) {}

  async list(projectId?: string) {
    const rows = await productDatabase(this.connection)
      .select()
      .from(automations)
      .orderBy(desc(automations.updatedAt));
    return projectId ? rows.filter((automation) => automation.projectId === projectId) : rows;
  }

  async get(id: string) {
    const db = productDatabase(this.connection);
    const [automation] = await db.select().from(automations).where(eq(automations.id, id)).limit(1);
    if (!automation) throw notFound('AUTOMATION_NOT_FOUND', 'Automation');
    return automation;
  }

  async create(input: AutomationInput) {
    const [automation] = await productDatabase(this.connection)
      .insert(automations)
      .values(input)
      .returning();
    if (!automation) throw new Error('Automation insert returned no row');
    return automation;
  }

  async update(id: string, input: Partial<AutomationInput>) {
    const [automation] = await productDatabase(this.connection)
      .update(automations)
      .set({ ...input, updatedAt: new Date() })
      .where(eq(automations.id, id))
      .returning();
    if (!automation) throw notFound('AUTOMATION_NOT_FOUND', 'Automation');
    return automation;
  }

  async remove(id: string): Promise<void> {
    const [automation] = await productDatabase(this.connection)
      .delete(automations)
      .where(eq(automations.id, id))
      .returning();
    if (!automation) throw notFound('AUTOMATION_NOT_FOUND', 'Automation');
  }

  async run(id: string, triggerPayload: Record<string, unknown> = {}) {
    const db = productDatabase(this.connection);
    const automation = await this.get(id);
    if (!automation.enabled) throw new ApiError(409, 'CONFLICT', 'Automation is disabled');
    const template =
      automation.taskTemplate &&
      typeof automation.taskTemplate === 'object' &&
      !Array.isArray(automation.taskTemplate)
        ? (automation.taskTemplate as Record<string, unknown>)
        : {};
    const mode = (templateValue(template, 'mode') ?? 'build') as TaskMode;
    const title = templateValue(template, 'title') ?? automation.name;
    const prompt = templateValue(template, 'prompt');
    if (!prompt)
      throw new ApiError(400, 'VALIDATION_ERROR', 'Automation taskTemplate.prompt is required');

    return db.transaction(async (tx) => {
      const [task] = await tx
        .insert(tasks)
        .values({ projectId: automation.projectId, title, prompt, mode })
        .returning();
      if (!task) throw new Error('Automation task insert returned no row');
      const [run] = await tx
        .insert(runs)
        .values({ taskId: task.id, projectId: task.projectId, state: 'queued' })
        .returning();
      if (!run) throw new Error('Automation run insert returned no row');
      const [execution] = await tx
        .insert(automationExecutions)
        .values({
          automationId: id,
          taskId: task.id,
          runId: run.id,
          status: 'queued',
          triggerPayload,
        })
        .returning();
      if (!execution) throw new Error('Automation execution insert returned no row');
      await tx
        .update(automations)
        .set({ lastRunAt: new Date(), updatedAt: new Date() })
        .where(eq(automations.id, id));
      await insertOutboxEvent(tx, {
        aggregateType: 'run',
        aggregateId: run.id,
        eventType: 'run.execution.requested',
        payload: { runId: run.id, taskId: task.id, automationExecutionId: execution.id },
      });
      return execution;
    });
  }

  async executions(id: string) {
    await this.get(id);
    return productDatabase(this.connection)
      .select()
      .from(automationExecutions)
      .where(eq(automationExecutions.automationId, id))
      .orderBy(desc(automationExecutions.createdAt));
  }
}
