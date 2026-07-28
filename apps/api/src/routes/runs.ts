import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parseBody, parseParams, parseQuery } from '../lib/validation.js';
import { lastEventSequence, openSse, writeSseEvent } from '../lib/sse.js';
import { ApiError } from '../lib/errors.js';

const paramsSchema = z.object({ runId: z.string().uuid() });
const createSchema = z.object({
  taskId: z.string().uuid(),
  providerModelId: z.string().uuid().optional(),
  branchName: z.string().max(255).optional(),
  baseRevision: z.string().max(255).optional(),
  metadata: z.record(z.unknown()).optional(),
});

function idempotencyKey(request: FastifyRequest): string | undefined {
  const value = request.headers['idempotency-key'];
  const key = Array.isArray(value) ? value[0] : value;
  if (key && key.length > 255) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Idempotency-Key must be at most 255 characters');
  }
  return key;
}

export async function runRoutes(app: FastifyInstance) {
  app.get('/api/v1/runs', { schema: { tags: ['runs'], summary: 'List runs' } }, async (request) => {
    const { taskId } = parseQuery(request, z.object({ taskId: z.string().uuid().optional() }));
    return { items: await app.services.runs.list(taskId) };
  });

  app.post(
    '/api/v1/runs',
    { schema: { tags: ['runs'], summary: 'Create run' } },
    async (request, reply) => {
      const result = await app.services.runs.create(
        parseBody(request, createSchema),
        idempotencyKey(request),
      );
      if (result.replayed) reply.header('Idempotency-Replayed', 'true');
      return reply.status(result.status).send(result.run);
    },
  );

  app.get(
    '/api/v1/runs/:runId',
    { schema: { tags: ['runs'], summary: 'Get run' } },
    async (request) => app.services.runs.get(parseParams(request, paramsSchema).runId),
  );

  app.get(
    '/api/v1/runs/:runId/approval',
    { schema: { tags: ['runs'], summary: 'Get the pending run approval' } },
    async (request) => app.services.runs.pendingApproval(parseParams(request, paramsSchema).runId),
  );

  app.get(
    '/api/v1/runs/:runId/events',
    { schema: { tags: ['runs'], summary: 'Stream persisted run events using SSE' } },
    async (request, reply) => {
      const { runId } = parseParams(request, paramsSchema);
      await app.services.runs.get(runId);
      let sequence = lastEventSequence(request);
      const closeHeartbeat = openSse(request, reply);
      try {
        while (!request.raw.destroyed && !reply.raw.writableEnded) {
          const events = await app.services.runs.events(runId, sequence);
          for (const event of events) {
            writeSseEvent(reply, {
              id: event.sequence,
              event: event.eventType,
              data: event.payload,
            });
            sequence = event.sequence;
          }
          await new Promise<void>((resolve) => setTimeout(resolve, 1_000));
        }
      } finally {
        closeHeartbeat();
        if (!reply.raw.writableEnded) reply.raw.end();
      }
      return reply;
    },
  );

  app.post(
    '/api/v1/runs/:runId/cancel',
    { schema: { tags: ['runs'], summary: 'Cancel run' } },
    async (request) => {
      const body = parseBody(
        request,
        z.object({ reason: z.string().max(2_000).optional() }).default({}),
      );
      return app.services.runs.cancel(parseParams(request, paramsSchema).runId, body.reason);
    },
  );

  app.post(
    '/api/v1/runs/:runId/retry',
    { schema: { tags: ['runs'], summary: 'Retry run' } },
    async (request, reply) =>
      reply
        .status(201)
        .send(await app.services.runs.retry(parseParams(request, paramsSchema).runId)),
  );

  app.post(
    '/api/v1/runs/:runId/approve',
    { schema: { tags: ['runs'], summary: 'Approve pending run action' } },
    async (request) => {
      const body = parseBody(
        request,
        z.object({ reason: z.string().max(2_000).optional() }).default({}),
      );
      return app.services.runs.resolveApproval(
        parseParams(request, paramsSchema).runId,
        true,
        body.reason,
      );
    },
  );

  app.post(
    '/api/v1/runs/:runId/reject',
    { schema: { tags: ['runs'], summary: 'Reject pending run action' } },
    async (request) => {
      const body = parseBody(
        request,
        z.object({ reason: z.string().max(2_000).optional() }).default({}),
      );
      return app.services.runs.resolveApproval(
        parseParams(request, paramsSchema).runId,
        false,
        body.reason,
      );
    },
  );

  app.post(
    '/api/v1/runs/:runId/publish',
    { schema: { tags: ['runs'], summary: 'Publish run result' } },
    async (request) => app.services.runs.publish(parseParams(request, paramsSchema).runId),
  );
}
