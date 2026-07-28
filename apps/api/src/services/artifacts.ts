import { desc, eq } from 'drizzle-orm';
import { artifacts, type DatabaseConnection } from '@vora/database';
import type { ArtifactType } from '@vora/shared-types';
import { productDatabase } from '../lib/database.js';
import { notFound } from '../lib/errors.js';

export class ArtifactsService {
  constructor(private readonly connection: DatabaseConnection) {}

  async list(runId?: string, taskId?: string) {
    const rows = await productDatabase(this.connection)
      .select()
      .from(artifacts)
      .orderBy(desc(artifacts.createdAt));
    return rows.filter(
      (artifact) => (!runId || artifact.runId === runId) && (!taskId || artifact.taskId === taskId),
    );
  }

  async get(id: string) {
    const [artifact] = await productDatabase(this.connection)
      .select()
      .from(artifacts)
      .where(eq(artifacts.id, id))
      .limit(1);
    if (!artifact) throw notFound('NOT_FOUND', 'Artifact');
    return artifact;
  }

  async create(input: {
    projectId: string;
    taskId?: string;
    runId?: string;
    type: ArtifactType;
    name: string;
    mediaType?: string;
    storageUri: string;
    sizeBytes?: number;
    checksum?: string;
    metadata?: Record<string, unknown>;
  }) {
    const [artifact] = await productDatabase(this.connection)
      .insert(artifacts)
      .values(input)
      .returning();
    if (!artifact) throw new Error('Artifact insert returned no row');
    return artifact;
  }
}
