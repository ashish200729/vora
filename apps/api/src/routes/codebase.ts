import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { parseParams, parseQuery } from '../lib/validation.js';

const paramsSchema = z.object({ projectId: z.string().uuid() });

export async function codebaseRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/projects/:projectId/codebase/tree',
    { schema: { tags: ['codebase'], summary: 'Repository file tree' } },
    async (request) => {
      const { projectId } = parseParams(request, paramsSchema);
      const { path } = parseQuery(request, z.object({ path: z.string().optional() }));
      return app.services.codebase.tree(projectId, path);
    },
  );

  app.get(
    '/api/v1/projects/:projectId/codebase/files',
    { schema: { tags: ['codebase'], summary: 'Repository files' } },
    async (request) => {
      const { projectId } = parseParams(request, paramsSchema);
      const { path } = parseQuery(request, z.object({ path: z.string().optional() }));
      return { items: await app.services.codebase.files(projectId, path) };
    },
  );

  app.get(
    '/api/v1/projects/:projectId/codebase/content',
    { schema: { tags: ['codebase'], summary: 'Read repository file content' } },
    async (request) => {
      const { projectId } = parseParams(request, paramsSchema);
      const { path } = parseQuery(request, z.object({ path: z.string().min(1).max(4_096) }));
      return app.services.codebase.content(projectId, path);
    },
  );

  app.get(
    '/api/v1/projects/:projectId/codebase/search',
    { schema: { tags: ['codebase'], summary: 'Search indexed repository' } },
    async (request) => {
      const { projectId } = parseParams(request, paramsSchema);
      const { query } = parseQuery(request, z.object({ query: z.string().min(1).max(500) }));
      return app.services.codebase.search(projectId, query);
    },
  );

  app.get(
    '/api/v1/projects/:projectId/codebase/symbols',
    { schema: { tags: ['codebase'], summary: 'List repository symbols' } },
    async (request) => {
      const { projectId } = parseParams(request, paramsSchema);
      const { query } = parseQuery(request, z.object({ query: z.string().max(500).optional() }));
      return { items: await app.services.codebase.symbols(projectId, query) };
    },
  );

  app.get(
    '/api/v1/projects/:projectId/codebase/knowledge',
    { schema: { tags: ['codebase'], summary: 'List repository knowledge' } },
    async (request) => {
      const { projectId } = parseParams(request, paramsSchema);
      const { category } = parseQuery(
        request,
        z.object({ category: z.string().max(120).optional() }),
      );
      return { items: await app.services.codebase.knowledge(projectId, category) };
    },
  );
}
