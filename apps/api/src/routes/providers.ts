import type { FastifyInstance } from 'fastify';
import { PROVIDER_TYPES } from '@vora/shared-types';
import { z } from 'zod';
import { parseBody, parseParams } from '../lib/validation.js';

const paramsSchema = z.object({ providerId: z.string().uuid() });

const inputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    providerType: z.enum(PROVIDER_TYPES),
    baseUrl: z.string().trim().url().nullable().optional(),
    secretId: z.string().uuid().nullable().optional(),
    /** Write-only API key. Never returned in responses. */
    apiKey: z.string().min(1).max(8_192).nullable().optional(),
    enabled: z.boolean().optional(),
    config: z.record(z.unknown()).optional(),
    discoverModels: z.boolean().optional(),
  })
  .strict();

export async function providerRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/providers',
    { schema: { tags: ['providers'], summary: 'List providers' } },
    async () => ({ items: await app.services.providers.list() }),
  );

  app.post(
    '/api/v1/providers',
    {
      schema: {
        tags: ['providers'],
        summary: 'Create provider (supports write-only apiKey for BYOK)',
      },
    },
    async (request, reply) =>
      reply.status(201).send(await app.services.providers.create(parseBody(request, inputSchema))),
  );

  app.get(
    '/api/v1/providers/:providerId',
    { schema: { tags: ['providers'], summary: 'Get provider' } },
    async (request) => app.services.providers.get(parseParams(request, paramsSchema).providerId),
  );

  app.patch(
    '/api/v1/providers/:providerId',
    {
      schema: {
        tags: ['providers'],
        summary: 'Update provider (apiKey rotates the stored credential)',
      },
    },
    async (request) =>
      app.services.providers.update(
        parseParams(request, paramsSchema).providerId,
        parseBody(request, inputSchema.partial()),
      ),
  );

  app.delete(
    '/api/v1/providers/:providerId',
    { schema: { tags: ['providers'], summary: 'Delete provider' } },
    async (request, reply) => {
      await app.services.providers.remove(parseParams(request, paramsSchema).providerId);
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/v1/providers/:providerId/test',
    { schema: { tags: ['providers'], summary: 'Test provider connection' } },
    async (request) => app.services.providers.test(parseParams(request, paramsSchema).providerId),
  );

  app.get(
    '/api/v1/providers/:providerId/models',
    {
      schema: {
        tags: ['providers'],
        summary: 'List cached provider models',
      },
    },
    async (request) => ({
      items: await app.services.providers.cachedModels(
        parseParams(request, paramsSchema).providerId,
      ),
    }),
  );

  app.post(
    '/api/v1/providers/:providerId/models/refresh',
    {
      schema: {
        tags: ['providers'],
        summary: 'Force-refresh provider models from the upstream catalog',
      },
    },
    async (request) => ({
      items: await app.services.providers.models(parseParams(request, paramsSchema).providerId),
    }),
  );
}
