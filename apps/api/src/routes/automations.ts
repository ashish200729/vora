import type { FastifyInstance } from 'fastify';
import { AUTOMATION_CONCURRENCY, AUTOMATION_TRIGGERS } from '@vora/shared-types';
import { z } from 'zod';
import { parseBody, parseParams, parseQuery } from '../lib/validation.js';

const paramsSchema = z.object({ automationId: z.string().uuid() });
const inputSchema = z.object({
  projectId: z.string().uuid(),
  name: z.string().min(1).max(255),
  trigger: z.enum(AUTOMATION_TRIGGERS),
  triggerConfig: z.record(z.unknown()).optional(),
  concurrency: z.enum(AUTOMATION_CONCURRENCY).optional(),
  taskTemplate: z.record(z.unknown()),
  enabled: z.boolean().optional(),
  nextRunAt: z
    .string()
    .datetime()
    .transform((value) => new Date(value))
    .nullable()
    .optional(),
});

export async function automationRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/automations',
    { schema: { tags: ['automations'], summary: 'List automations' } },
    async (request) => {
      const { projectId } = parseQuery(
        request,
        z.object({ projectId: z.string().uuid().optional() }),
      );
      return { items: await app.services.automations.list(projectId) };
    },
  );
  app.post(
    '/api/v1/automations',
    { schema: { tags: ['automations'], summary: 'Create automation' } },
    async (request, reply) =>
      reply
        .status(201)
        .send(await app.services.automations.create(parseBody(request, inputSchema))),
  );
  app.get(
    '/api/v1/automations/:automationId',
    { schema: { tags: ['automations'], summary: 'Get automation' } },
    async (request) =>
      app.services.automations.get(parseParams(request, paramsSchema).automationId),
  );
  app.patch(
    '/api/v1/automations/:automationId',
    { schema: { tags: ['automations'], summary: 'Update automation' } },
    async (request) =>
      app.services.automations.update(
        parseParams(request, paramsSchema).automationId,
        parseBody(request, inputSchema.partial()),
      ),
  );
  app.delete(
    '/api/v1/automations/:automationId',
    { schema: { tags: ['automations'], summary: 'Delete automation' } },
    async (request, reply) => {
      await app.services.automations.remove(parseParams(request, paramsSchema).automationId);
      return reply.status(204).send();
    },
  );
  app.post(
    '/api/v1/automations/:automationId/run',
    { schema: { tags: ['automations'], summary: 'Run automation now' } },
    async (request, reply) => {
      const body = parseBody(
        request,
        z
          .object({ triggerPayload: z.record(z.unknown()).default({}) })
          .default({ triggerPayload: {} }),
      );
      return reply
        .status(202)
        .send(
          await app.services.automations.run(
            parseParams(request, paramsSchema).automationId,
            body.triggerPayload,
          ),
        );
    },
  );
  app.get(
    '/api/v1/automations/:automationId/executions',
    { schema: { tags: ['automations'], summary: 'List automation executions' } },
    async (request) => ({
      items: await app.services.automations.executions(
        parseParams(request, paramsSchema).automationId,
      ),
    }),
  );
}
