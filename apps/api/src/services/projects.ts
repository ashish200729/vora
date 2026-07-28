import { access, readdir, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { basename, isAbsolute, relative, resolve, sep } from 'node:path';
import { desc, eq, isNull } from 'drizzle-orm';
import {
  insertOutboxEvent,
  projects,
  projectSources,
  repositoryIndexes,
  type DatabaseConnection,
} from '@vora/database';
import { GitClient } from '@vora/git';
import type { ProjectSourceType } from '@vora/shared-types';
import { productDatabase } from '../lib/database.js';
import { ApiError, notFound } from '../lib/errors.js';

export interface ProjectInput {
  name: string;
  slug: string;
  description?: string | null;
  defaultBranch?: string;
  settings?: Record<string, unknown>;
  source?: {
    type: ProjectSourceType;
    remoteUrl: string;
    defaultBranch?: string;
    credentialSecretId?: string;
    config?: Record<string, unknown>;
  };
}

export class ProjectsService {
  private readonly allowedLocalRoots: string[];

  constructor(
    private readonly connection: DatabaseConnection,
    private readonly dataDir: string,
    allowedLocalRoots: readonly string[] = [],
  ) {
    this.allowedLocalRoots = [
      ...new Set([dataDir, ...allowedLocalRoots].map((root) => resolve(root))),
    ];
  }

  async list(includeArchived = false) {
    const db = productDatabase(this.connection);
    return db
      .select()
      .from(projects)
      .where(includeArchived ? undefined : isNull(projects.archivedAt))
      .orderBy(desc(projects.updatedAt));
  }

  async get(id: string) {
    const db = productDatabase(this.connection);
    const [project] = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
    if (!project) throw notFound('PROJECT_NOT_FOUND', 'Project');
    const sources = await db.select().from(projectSources).where(eq(projectSources.projectId, id));
    return { ...project, sources };
  }

  async create(input: ProjectInput) {
    const db = productDatabase(this.connection);
    const [existing] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.slug, input.slug))
      .limit(1);
    if (existing) {
      throw new ApiError(409, 'CONFLICT', `A project with slug "${input.slug}" already exists`);
    }

    if (input.source) {
      await this.validateSource(input.source);
    }
    if (input.source?.type === 'local') {
      const localPath = await realpath(resolve(input.source.remoteUrl));
      await this.assertAllowedLocalPath(localPath);
      input = { ...input, source: { ...input.source, remoteUrl: localPath } };
    }
    return db.transaction(async (tx) => {
      const [project] = await tx
        .insert(projects)
        .values({
          name: input.name,
          slug: input.slug,
          description: input.description,
          defaultBranch: input.defaultBranch,
          settings: input.settings,
        })
        .returning();
      if (!project) throw new ApiError(500, 'INTERNAL_ERROR', 'Project insert returned no row');
      if (input.source) {
        await tx.insert(projectSources).values({
          projectId: project.id,
          type: input.source.type,
          remoteUrl: input.source.remoteUrl,
          defaultBranch: input.source.defaultBranch,
          credentialSecretId: input.source.credentialSecretId,
          config: input.source.config,
        });
      }
      await insertOutboxEvent(tx, {
        aggregateType: 'project',
        aggregateId: project.id,
        eventType: 'project.created',
        payload: { projectId: project.id },
      });
      return project;
    });
  }

  async update(id: string, input: Partial<Omit<ProjectInput, 'source'>>) {
    const db = productDatabase(this.connection);
    return db.transaction(async (tx) => {
      const [project] = await tx
        .update(projects)
        .set({ ...input, updatedAt: new Date() })
        .where(eq(projects.id, id))
        .returning();
      if (!project) throw notFound('PROJECT_NOT_FOUND', 'Project');
      await insertOutboxEvent(tx, {
        aggregateType: 'project',
        aggregateId: id,
        eventType: 'project.updated',
        payload: { projectId: id },
      });
      return project;
    });
  }

  async remove(id: string): Promise<void> {
    const db = productDatabase(this.connection);
    await db.transaction(async (tx) => {
      const [project] = await tx.delete(projects).where(eq(projects.id, id)).returning();
      if (!project) throw notFound('PROJECT_NOT_FOUND', 'Project');
      await insertOutboxEvent(tx, {
        aggregateType: 'project',
        aggregateId: id,
        eventType: 'project.deleted',
        payload: { projectId: id },
      });
    });
  }

  async discover(root?: string) {
    const searchRoot = await realpath(resolve(root ?? this.dataDir));
    await this.assertAllowedLocalPath(searchRoot);
    await access(searchRoot, constants.R_OK);
    const entries = await readdir(searchRoot, { withFileTypes: true });
    const discovered: Array<{ name: string; path: string }> = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const path = resolve(searchRoot, entry.name);
      try {
        await access(resolve(path, '.git'), constants.R_OK);
        discovered.push({ name: basename(path), path });
      } catch {
        // Non-repository directories are intentionally ignored.
      }
    }
    return discovered;
  }

  async validateSource(input: { type: ProjectSourceType; remoteUrl: string }) {
    if (input.type === 'local') {
      const localPath = await realpath(resolve(input.remoteUrl));
      await this.assertAllowedLocalPath(localPath);
      const client = new GitClient({ workspaceRoot: resolve(localPath, '..') });
      return client.inspect(localPath);
    }
    try {
      const parsed = new URL(input.remoteUrl);
      if (!['https:', 'ssh:', 'git:'].includes(parsed.protocol)) throw new Error();
    } catch {
      if (!/^[\w.-]+@[\w.-]+:[^\s]+$/.test(input.remoteUrl)) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid Git remote URL');
      }
    }
    return { valid: true, remoteUrl: input.remoteUrl };
  }

  async latestIndex(projectId: string) {
    const db = productDatabase(this.connection);
    await this.get(projectId);
    const [index] = await db
      .select()
      .from(repositoryIndexes)
      .where(eq(repositoryIndexes.projectId, projectId))
      .orderBy(desc(repositoryIndexes.createdAt))
      .limit(1);
    return index ?? null;
  }

  async source(projectId: string) {
    const db = productDatabase(this.connection);
    const [source] = await db
      .select()
      .from(projectSources)
      .where(eq(projectSources.projectId, projectId))
      .limit(1);
    return source ?? null;
  }

  private async assertAllowedLocalPath(candidate: string): Promise<void> {
    const allowedRoots = await Promise.all(
      this.allowedLocalRoots.map(async (root) => realpath(root).catch(() => root)),
    );
    if (allowedRoots.some((root) => isInside(root, candidate))) return;
    throw new ApiError(
      403,
      'PERMISSION_DENIED',
      'Local repository path is outside VORA_ALLOWED_LOCAL_ROOTS',
    );
  }
}

function isInside(root: string, candidate: string): boolean {
  const value = relative(root, candidate);
  return value === '' || (value !== '..' && !value.startsWith(`..${sep}`) && !isAbsolute(value));
}
