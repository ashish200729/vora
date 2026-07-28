import type { FastifyInstance } from 'fastify';
import { PROJECT_SOURCE_TYPES, projectSourceTypeSchema } from '@vora/shared-types';
import { z } from 'zod';
import { parseBody, parseParams, parseQuery } from '../lib/validation.js';
import { ApiError } from '../lib/errors.js';

const idParams = z.object({ projectId: z.string().uuid() });
const projectInput = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(120),
  description: z.string().max(2_000).nullable().optional(),
  defaultBranch: z.string().min(1).max(255).optional(),
  settings: z.record(z.unknown()).optional(),
  source: z
    .object({
      type: projectSourceTypeSchema,
      remoteUrl: z.string().min(1).max(4_096),
      defaultBranch: z.string().max(255).optional(),
      credentialSecretId: z.string().uuid().optional(),
      config: z.record(z.unknown()).optional(),
    })
    .optional(),
});
const environmentInput = z.object({
  name: z.string().min(1).max(120).default('default'),
  dockerfilePath: z.string().max(1_024).nullable().optional(),
  buildContext: z.string().max(1_024).default('.'),
  config: z.record(z.unknown()).optional(),
  enabled: z.boolean().optional(),
});

export async function projectRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/projects',
    { schema: { tags: ['projects'], summary: 'List projects' } },
    async (request) => {
      const query = parseQuery(
        request,
        z.object({ includeArchived: z.coerce.boolean().default(false) }),
      );
      return { items: await app.services.projects.list(query.includeArchived) };
    },
  );

  app.post(
    '/api/v1/projects',
    { schema: { tags: ['projects'], summary: 'Create project' } },
    async (request, reply) =>
      reply.status(201).send(await app.services.projects.create(parseBody(request, projectInput))),
  );

  app.post(
    '/api/v1/projects/discover',
    { schema: { tags: ['projects'], summary: 'Discover local Git repositories' } },
    async (request) => {
      const body = parseBody(request, z.object({ root: z.string().optional() }));
      return { items: await app.services.projects.discover(body.root) };
    },
  );

  app.post(
    '/api/v1/projects/validate',
    { schema: { tags: ['projects'], summary: 'Validate a project source' } },
    async (request) =>
      app.services.projects.validateSource(
        parseBody(
          request,
          z.object({ type: z.enum(PROJECT_SOURCE_TYPES), remoteUrl: z.string().min(1) }),
        ),
      ),
  );

  app.get(
    '/api/v1/projects/:projectId',
    { schema: { tags: ['projects'], summary: 'Get project' } },
    async (request) => app.services.projects.get(parseParams(request, idParams).projectId),
  );

  app.patch(
    '/api/v1/projects/:projectId',
    { schema: { tags: ['projects'], summary: 'Update project' } },
    async (request) => {
      const { projectId } = parseParams(request, idParams);
      return app.services.projects.update(
        projectId,
        parseBody(request, projectInput.omit({ source: true }).partial()),
      );
    },
  );

  app.delete(
    '/api/v1/projects/:projectId',
    { schema: { tags: ['projects'], summary: 'Delete project' } },
    async (request, reply) => {
      await app.services.projects.remove(parseParams(request, idParams).projectId);
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/v1/projects/:projectId/index',
    { schema: { tags: ['codebase'], summary: 'Enqueue repository indexing' } },
    async (request, reply) => {
      const { projectId } = parseParams(request, idParams);
      await app.services.projects.get(projectId);
      const body = parseBody(
        request,
        z.object({
          sourceId: z.string().uuid().optional(),
          revision: z.string().max(255).optional(),
        }),
      );
      return reply
        .status(202)
        .send(await app.services.indexing.enqueue(projectId, body.sourceId, body.revision));
    },
  );

  app.get(
    '/api/v1/projects/:projectId/index',
    { schema: { tags: ['codebase'], summary: 'List repository indexes' } },
    async (request) => {
      const { projectId } = parseParams(request, idParams);
      await app.services.projects.get(projectId);
      return { items: await app.services.indexing.listIndexes(projectId) };
    },
  );

  app.get(
    '/api/v1/projects/:projectId/index/status',
    { schema: { tags: ['codebase'], summary: 'Get latest repository index status' } },
    async (request) => {
      const { projectId } = parseParams(request, idParams);
      await app.services.projects.get(projectId);
      return app.services.indexing.getLatestIndexStatus(projectId);
    },
  );

  app.get(
    '/api/v1/projects/:projectId/environment',
    { schema: { tags: ['environments'], summary: 'Get project environment' } },
    async (request) =>
      app.services.indexing.getEnvironment(parseParams(request, idParams).projectId),
  );

  app.put(
    '/api/v1/projects/:projectId/environment',
    { schema: { tags: ['environments'], summary: 'Create or update project environment' } },
    async (request) => {
      const { projectId } = parseParams(request, idParams);
      await app.services.projects.get(projectId);
      return app.services.indexing.putEnvironment(projectId, parseBody(request, environmentInput));
    },
  );

  app.post(
    '/api/v1/projects/:projectId/environment/validate',
    { schema: { tags: ['environments'], summary: 'Validate project environment' } },
    async (request) => {
      const { projectId } = parseParams(request, idParams);
      await app.services.projects.get(projectId);
      const result = app.services.indexing.validateEnvironment(
        parseBody(request, environmentInput.partial()),
      );
      if (!result.valid) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Environment is invalid', {
          errors: result.errors,
        });
      }
      return result;
    },
  );

  app.post(
    '/api/v1/projects/:projectId/environment/build',
    { schema: { tags: ['environments'], summary: 'Enqueue environment build' } },
    async (request, reply) => {
      const { projectId } = parseParams(request, idParams);
      const body = parseBody(request, z.object({ sourceRevision: z.string().optional() }));
      return reply
        .status(202)
        .send(await app.services.indexing.buildEnvironment(projectId, body.sourceRevision));
    },
  );
}
