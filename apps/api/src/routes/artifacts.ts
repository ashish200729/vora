import type { FastifyInstance } from 'fastify';
import { ARTIFACT_TYPES } from '@vora/shared-types';
import { z } from 'zod';
import { assertInternalService } from '../lib/auth-internal.js';
import { parseBody, parseParams, parseQuery } from '../lib/validation.js';

export async function artifactRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/artifacts',
    { schema: { tags: ['artifacts'], summary: 'List artifacts' } },
    async (request) => {
      const query = parseQuery(
        request,
        z.object({ runId: z.string().uuid().optional(), taskId: z.string().uuid().optional() }),
      );
      return { items: await app.services.artifacts.list(query.runId, query.taskId) };
    },
  );
  app.get(
    '/api/v1/artifacts/:artifactId',
    { schema: { tags: ['artifacts'], summary: 'Get artifact metadata' } },
    async (request) =>
      app.services.artifacts.get(
        parseParams(request, z.object({ artifactId: z.string().uuid() })).artifactId,
      ),
  );
  app.post(
    '/api/v1/internal/artifacts',
    { schema: { tags: ['internal'], summary: 'Register runner artifact' } },
    async (request, reply) => {
      assertInternalService(request, app.env.VORA_INTERNAL_SERVICE_SECRET);
      const input = parseBody(
        request,
        z.object({
          projectId: z.string().uuid(),
          taskId: z.string().uuid().optional(),
          runId: z.string().uuid().optional(),
          type: z.enum(ARTIFACT_TYPES),
          name: z.string().min(1).max(1_024),
          mediaType: z.string().max(255).optional(),
          storageUri: z.string().min(1).max(8_192),
          sizeBytes: z.number().int().nonnegative().optional(),
          checksum: z.string().max(255).optional(),
          metadata: z.record(z.unknown()).optional(),
        }),
      );
      return reply.status(201).send(await app.services.artifacts.create(input));
    },
  );
}
