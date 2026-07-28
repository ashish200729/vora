import type { FastifyInstance } from 'fastify';
import { PLUGIN_TYPES, TOOL_PERMISSION_CATEGORIES } from '@vora/shared-types';
import { z } from 'zod';
import { parseBody, parseParams } from '../lib/validation.js';

const paramsSchema = z.object({ pluginId: z.string().uuid() });
const inputSchema = z.object({
  projectId: z.string().uuid().nullable().optional(),
  name: z.string().min(1).max(255),
  type: z.enum(PLUGIN_TYPES),
  endpoint: z.string().url().nullable().optional(),
  command: z.string().max(4_096).nullable().optional(),
  args: z.array(z.unknown()).optional(),
  config: z.record(z.unknown()).optional(),
  enabled: z.boolean().optional(),
});
const toolSchema = z.object({
  name: z.string().min(1).max(255),
  description: z.string().max(2_000).optional(),
  inputSchema: z.record(z.unknown()),
  permissionCategory: z.enum(TOOL_PERMISSION_CATEGORIES),
  enabled: z.boolean().optional(),
});

export async function pluginRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/plugins',
    { schema: { tags: ['plugins'], summary: 'List plugins' } },
    async () => ({ items: await app.services.plugins.list() }),
  );
  app.post(
    '/api/v1/plugins',
    { schema: { tags: ['plugins'], summary: 'Create plugin' } },
    async (request, reply) =>
      reply.status(201).send(await app.services.plugins.create(parseBody(request, inputSchema))),
  );
  app.get(
    '/api/v1/plugins/:pluginId',
    { schema: { tags: ['plugins'], summary: 'Get plugin' } },
    async (request) => app.services.plugins.get(parseParams(request, paramsSchema).pluginId),
  );
  app.patch(
    '/api/v1/plugins/:pluginId',
    { schema: { tags: ['plugins'], summary: 'Update plugin' } },
    async (request) =>
      app.services.plugins.update(
        parseParams(request, paramsSchema).pluginId,
        parseBody(request, inputSchema.partial()),
      ),
  );
  app.delete(
    '/api/v1/plugins/:pluginId',
    { schema: { tags: ['plugins'], summary: 'Delete plugin' } },
    async (request, reply) => {
      await app.services.plugins.remove(parseParams(request, paramsSchema).pluginId);
      return reply.status(204).send();
    },
  );
  app.post(
    '/api/v1/plugins/:pluginId/test',
    { schema: { tags: ['plugins'], summary: 'Test plugin connection' } },
    async (request) => app.services.plugins.test(parseParams(request, paramsSchema).pluginId),
  );
  app.get(
    '/api/v1/plugins/:pluginId/tools',
    { schema: { tags: ['plugins'], summary: 'List plugin tools' } },
    async (request) => ({
      items: await app.services.plugins.tools(parseParams(request, paramsSchema).pluginId),
    }),
  );
  app.post(
    '/api/v1/plugins/:pluginId/tools',
    { schema: { tags: ['plugins'], summary: 'Register plugin tool' } },
    async (request, reply) =>
      reply
        .status(201)
        .send(
          await app.services.plugins.addTool(
            parseParams(request, paramsSchema).pluginId,
            parseBody(request, toolSchema),
          ),
        ),
  );
}
