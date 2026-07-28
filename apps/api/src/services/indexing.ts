import { randomUUID } from 'node:crypto';
import { desc, eq } from 'drizzle-orm';
import {
  environmentBuilds,
  insertOutboxEvent,
  projectEnvironments,
  repositoryIndexes,
  type DatabaseConnection,
} from '@vora/database';
import { productDatabase } from '../lib/database.js';
import { notFound } from '../lib/errors.js';

export class IndexingService {
  constructor(private readonly connection: DatabaseConnection) {}

  async enqueue(projectId: string, sourceId?: string, revision?: string) {
    const db = productDatabase(this.connection);
    return db.transaction(async (tx) => {
      const [index] = await tx
        .insert(repositoryIndexes)
        .values({
          projectId,
          sourceId,
          revision: revision ?? `pending-${randomUUID()}`,
          status: 'queued',
        })
        .returning();
      if (!index) throw new Error('Repository index insert returned no row');
      await insertOutboxEvent(tx, {
        aggregateType: 'repository_index',
        aggregateId: index.id,
        eventType: 'repository.index.requested',
        payload: { indexId: index.id, projectId, sourceId, revision: index.revision },
      });
      return index;
    });
  }

  async listIndexes(projectId: string) {
    const db = productDatabase(this.connection);
    return db
      .select()
      .from(repositoryIndexes)
      .where(eq(repositoryIndexes.projectId, projectId))
      .orderBy(desc(repositoryIndexes.createdAt));
  }

  async getLatestIndexStatus(projectId: string) {
    const indexes = await this.listIndexes(projectId);
    const latest = indexes[0] ?? null;
    return {
      projectId,
      latest,
      indexedCommit: latest?.status === 'completed' ? latest.revision : null,
      status: latest?.status ?? 'none',
      indexes,
    };
  }

  async getEnvironment(projectId: string) {
    const db = productDatabase(this.connection);
    const [environment] = await db
      .select()
      .from(projectEnvironments)
      .where(eq(projectEnvironments.projectId, projectId))
      .orderBy(desc(projectEnvironments.updatedAt))
      .limit(1);
    return environment ?? null;
  }

  async putEnvironment(
    projectId: string,
    input: {
      name: string;
      dockerfilePath?: string | null;
      buildContext?: string;
      config?: Record<string, unknown>;
      enabled?: boolean;
    },
  ) {
    const db = productDatabase(this.connection);
    const current = await this.getEnvironment(projectId);
    if (current) {
      const [updated] = await db
        .update(projectEnvironments)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(projectEnvironments.id, current.id))
        .returning();
      return updated;
    }
    const [created] = await db
      .insert(projectEnvironments)
      .values({ projectId, ...input })
      .returning();
    return created;
  }

  validateEnvironment(input: {
    dockerfilePath?: string | null;
    buildContext?: string;
    config?: Record<string, unknown>;
  }) {
    const errors: string[] = [];
    if (input.dockerfilePath?.includes('..')) errors.push('dockerfilePath may not contain ".."');
    if (input.buildContext?.includes('..')) errors.push('buildContext may not contain ".."');
    return { valid: errors.length === 0, errors };
  }

  async buildEnvironment(projectId: string, sourceRevision?: string) {
    const db = productDatabase(this.connection);
    const environment = await this.getEnvironment(projectId);
    if (!environment) throw notFound('NOT_FOUND', 'Project environment');
    return db.transaction(async (tx) => {
      const [build] = await tx
        .insert(environmentBuilds)
        .values({ environmentId: environment.id, sourceRevision, status: 'queued' })
        .returning();
      if (!build) throw new Error('Environment build insert returned no row');
      await insertOutboxEvent(tx, {
        aggregateType: 'environment_build',
        aggregateId: build.id,
        eventType: 'environment.build.requested',
        payload: { buildId: build.id, environmentId: environment.id, projectId },
      });
      return build;
    });
  }
}
