import type { FastifyInstance } from 'fastify';
import { SECRET_SCOPES } from '@vora/shared-types';
import { z } from 'zod';
import { parseBody, parseParams } from '../lib/validation.js';

const paramsSchema = z.object({ secretId: z.string().uuid() });
const inputSchema = z.object({
  name: z.string().min(1).max(255),
  scope: z.enum(SECRET_SCOPES),
  scopeId: z.string().uuid().nullable().optional(),
  value: z.string().min(1).max(100_000),
  description: z.string().max(2_000).nullable().optional(),
});

export async function secretRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/secrets',
    { schema: { tags: ['secrets'], summary: 'List secret metadata' } },
    async () => ({ items: await app.services.secrets.list() }),
  );
  app.post(
    '/api/v1/secrets',
    { schema: { tags: ['secrets'], summary: 'Create encrypted secret' } },
    async (request, reply) =>
      reply.status(201).send(await app.services.secrets.create(parseBody(request, inputSchema))),
  );
  app.get(
    '/api/v1/secrets/:secretId',
    { schema: { tags: ['secrets'], summary: 'Get secret metadata' } },
    async (request) => app.services.secrets.get(parseParams(request, paramsSchema).secretId),
  );
  app.patch(
    '/api/v1/secrets/:secretId',
    { schema: { tags: ['secrets'], summary: 'Update encrypted secret' } },
    async (request) =>
      app.services.secrets.update(
        parseParams(request, paramsSchema).secretId,
        parseBody(request, inputSchema.partial()),
      ),
  );
  app.delete(
    '/api/v1/secrets/:secretId',
    { schema: { tags: ['secrets'], summary: 'Delete secret' } },
    async (request, reply) => {
      await app.services.secrets.remove(parseParams(request, paramsSchema).secretId);
      return reply.status(204).send();
    },
  );
}
