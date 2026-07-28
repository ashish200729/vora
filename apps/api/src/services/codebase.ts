import { readFile } from 'node:fs/promises';
import { and, desc, eq, ilike, or } from 'drizzle-orm';
import {
  projectSources,
  repositoryFiles,
  repositoryIndexes,
  repositoryKnowledge,
  repositorySymbols,
  type DatabaseConnection,
} from '@vora/database';
import { validateWorkspacePath } from '@vora/git';
import { productDatabase } from '../lib/database.js';
import { ApiError, notFound } from '../lib/errors.js';

export class CodebaseService {
  constructor(private readonly connection: DatabaseConnection) {}

  private async latestIndex(projectId: string) {
    const db = productDatabase(this.connection);
    const [index] = await db
      .select()
      .from(repositoryIndexes)
      .where(eq(repositoryIndexes.projectId, projectId))
      .orderBy(desc(repositoryIndexes.createdAt))
      .limit(1);
    if (!index) throw notFound('NOT_FOUND', 'Repository index');
    return index;
  }

  async files(projectId: string, pathPrefix?: string) {
    const db = productDatabase(this.connection);
    const index = await this.latestIndex(projectId);
    return db
      .select()
      .from(repositoryFiles)
      .where(
        and(
          eq(repositoryFiles.repositoryIndexId, index.id),
          pathPrefix ? ilike(repositoryFiles.path, `${pathPrefix}%`) : undefined,
        ),
      )
      .orderBy(repositoryFiles.path);
  }

  async tree(projectId: string, pathPrefix?: string) {
    const files = await this.files(projectId, pathPrefix);
    const root: Record<string, unknown> = {};
    for (const file of files) {
      const segments = file.path.split('/').filter(Boolean);
      let node = root;
      for (const [index, segment] of segments.entries()) {
        if (index === segments.length - 1) {
          node[segment] = {
            type: 'file',
            path: file.path,
            sizeBytes: file.sizeBytes,
            language: file.language,
          };
        } else {
          const existing = node[segment];
          if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
            node[segment] = {};
          }
          node = node[segment] as Record<string, unknown>;
        }
      }
    }
    return root;
  }

  async content(projectId: string, requestedPath: string) {
    if (!requestedPath || requestedPath.includes('\0')) {
      throw new ApiError(400, 'PATH_TRAVERSAL', 'Invalid file path');
    }
    const db = productDatabase(this.connection);
    const [source] = await db
      .select()
      .from(projectSources)
      .where(and(eq(projectSources.projectId, projectId), eq(projectSources.type, 'local')))
      .limit(1);
    if (!source) {
      throw new ApiError(
        404,
        'NOT_FOUND',
        'File content is available only for a local project source',
      );
    }
    try {
      const safePath = await validateWorkspacePath(source.remoteUrl, requestedPath);
      const content = await readFile(safePath, 'utf8');
      return { path: requestedPath, content };
    } catch (error) {
      throw new ApiError(400, 'PATH_TRAVERSAL', 'Path is outside the project repository', {
        cause: error instanceof Error ? error.message : 'Invalid path',
      });
    }
  }

  async search(projectId: string, query: string) {
    const db = productDatabase(this.connection);
    const index = await this.latestIndex(projectId);
    const pattern = `%${query.replaceAll('%', '\\%').replaceAll('_', '\\_')}%`;
    const files = await db
      .select()
      .from(repositoryFiles)
      .where(
        and(
          eq(repositoryFiles.repositoryIndexId, index.id),
          or(ilike(repositoryFiles.path, pattern), ilike(repositoryFiles.language, pattern)),
        ),
      )
      .limit(100);
    const symbols = await db
      .select()
      .from(repositorySymbols)
      .where(
        and(
          eq(repositorySymbols.repositoryIndexId, index.id),
          or(
            ilike(repositorySymbols.name, pattern),
            ilike(repositorySymbols.qualifiedName, pattern),
          ),
        ),
      )
      .limit(100);
    return { files, symbols };
  }

  async symbols(projectId: string, query?: string) {
    const db = productDatabase(this.connection);
    const index = await this.latestIndex(projectId);
    return db
      .select()
      .from(repositorySymbols)
      .where(
        and(
          eq(repositorySymbols.repositoryIndexId, index.id),
          query ? ilike(repositorySymbols.name, `%${query}%`) : undefined,
        ),
      )
      .orderBy(repositorySymbols.name)
      .limit(200);
  }

  async knowledge(projectId: string, category?: string) {
    const db = productDatabase(this.connection);
    return db
      .select()
      .from(repositoryKnowledge)
      .where(
        and(
          eq(repositoryKnowledge.projectId, projectId),
          category ? eq(repositoryKnowledge.category, category) : undefined,
        ),
      )
      .orderBy(repositoryKnowledge.category, repositoryKnowledge.key);
  }
}
