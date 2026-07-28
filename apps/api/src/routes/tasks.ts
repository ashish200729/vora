import { createHash, randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { MESSAGE_ROLES, TASK_MODES } from '@vora/shared-types';
import { z } from 'zod';
import { parseBody, parseParams, parseQuery } from '../lib/validation.js';
import { ApiError } from '../lib/errors.js';

const taskParams = z.object({ taskId: z.string().uuid() });
const taskInput = z.object({
  projectId: z.string().uuid().nullable().optional(),
  title: z.string().trim().min(1).max(500),
  prompt: z.string().min(1).max(250_000),
  mode: z.enum(TASK_MODES),
  priority: z.number().int().min(-100).max(100).optional(),
  metadata: z.record(z.unknown()).optional(),
});
const runInput = z.object({
  providerModelId: z.string().uuid().optional(),
  branchName: z.string().max(255).optional(),
  baseRevision: z.string().max(255).optional(),
  metadata: z.record(z.unknown()).optional(),
});
const startTaskInput = taskInput.extend({
  providerModelId: z.string().uuid().optional(),
  runMetadata: z.record(z.unknown()).optional(),
});

function idempotencyKey(request: FastifyRequest): string | undefined {
  const value = request.headers['idempotency-key'];
  const key = Array.isArray(value) ? value[0] : value;
  if (key && key.length > 255) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Idempotency-Key must be at most 255 characters');
  }
  return key;
}

export async function taskRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/tasks',
    { schema: { tags: ['tasks'], summary: 'List tasks' } },
    async (request) => {
      const query = parseQuery(
        request,
        z.object({
          projectId: z.string().uuid().nullable().optional(),
          noRepository: z.coerce.boolean().optional(),
          includeArchived: z.coerce.boolean().default(false),
          search: z.string().max(200).optional(),
          cursor: z.string().optional(),
          limit: z.coerce.number().int().min(1).max(100).default(50),
        }),
      );
      return {
        items: await app.services.tasks.list({
          projectId: query.projectId,
          noRepository: query.noRepository,
          includeArchived: query.includeArchived,
          search: query.search,
          cursor: query.cursor,
          limit: query.limit,
        }),
      };
    },
  );

  app.post(
    '/api/v1/tasks',
    { schema: { tags: ['tasks'], summary: 'Create task' } },
    async (request, reply) => {
      const result = await app.services.tasks.create(
        parseBody(request, taskInput),
        idempotencyKey(request),
      );
      if (result.replayed) reply.header('Idempotency-Replayed', 'true');
      return reply.status(result.status).send(result.task);
    },
  );

  app.post(
    '/api/v1/tasks/start',
    { schema: { tags: ['tasks', 'runs'], summary: 'Atomically create a task, message, and run' } },
    async (request, reply) => {
      const result = await app.services.runs.startTask(
        parseBody(request, startTaskInput),
        idempotencyKey(request),
      );
      if (result.replayed) reply.header('Idempotency-Replayed', 'true');
      return reply.status(result.status).send(result.result);
    },
  );

  app.get(
    '/api/v1/tasks/:taskId',
    { schema: { tags: ['tasks'], summary: 'Get task' } },
    async (request) => app.services.tasks.get(parseParams(request, taskParams).taskId),
  );

  app.patch(
    '/api/v1/tasks/:taskId',
    { schema: { tags: ['tasks'], summary: 'Update task' } },
    async (request) =>
      app.services.tasks.update(
        parseParams(request, taskParams).taskId,
        parseBody(request, taskInput.omit({ projectId: true }).partial()),
      ),
  );

  app.delete(
    '/api/v1/tasks/:taskId',
    { schema: { tags: ['tasks'], summary: 'Delete task' } },
    async (request, reply) => {
      await app.services.tasks.remove(parseParams(request, taskParams).taskId);
      return reply.status(204).send();
    },
  );

  app.post(
    '/api/v1/tasks/:taskId/archive',
    { schema: { tags: ['tasks'], summary: 'Archive task' } },
    async (request) => app.services.tasks.archive(parseParams(request, taskParams).taskId),
  );

  app.get(
    '/api/v1/tasks/:taskId/messages',
    { schema: { tags: ['tasks'], summary: 'List task messages' } },
    async (request) => ({
      items: await app.services.tasks.messages(parseParams(request, taskParams).taskId),
    }),
  );

  app.post(
    '/api/v1/tasks/:taskId/messages',
    { schema: { tags: ['tasks'], summary: 'Add task message' } },
    async (request, reply) => {
      const taskId = parseParams(request, taskParams).taskId;
      const body = parseBody(
        request,
        z.object({
          role: z.enum(MESSAGE_ROLES).default('user'),
          content: z.string().min(1).max(250_000),
          runId: z.string().uuid().optional(),
          metadata: z.record(z.unknown()).optional(),
        }),
      );
      return reply.status(201).send(await app.services.tasks.addMessage(taskId, body));
    },
  );

  app.get(
    '/api/v1/tasks/:taskId/attachments',
    { schema: { tags: ['tasks'], summary: 'List task attachments' } },
    async (request) => ({
      items: await app.services.tasks.attachments(parseParams(request, taskParams).taskId),
    }),
  );

  app.post(
    '/api/v1/tasks/:taskId/attachments',
    { schema: { tags: ['tasks'], summary: 'Upload task attachment' } },
    async (request, reply) => {
      const taskId = parseParams(request, taskParams).taskId;
      const query = parseQuery(request, z.object({ messageId: z.string().uuid().optional() }));
      const file = await request.file();
      if (!file) throw new ApiError(400, 'VALIDATION_ERROR', 'A multipart file is required');
      const content = await file.toBuffer();
      const id = randomUUID();
      const safeName = basename(file.filename).replace(/[^\w.-]/g, '_');
      const directory = join(app.env.DATA_DIR, 'attachments', taskId);
      await mkdir(directory, { recursive: true });
      const storagePath = join(directory, `${id}-${safeName}`);
      await writeFile(storagePath, content, { flag: 'wx' });
      const attachment = await app.services.tasks.addAttachment(taskId, {
        name: safeName,
        mediaType: file.mimetype,
        storageUri: `file://${storagePath}`,
        sizeBytes: content.byteLength,
        checksum: createHash('sha256').update(content).digest('hex'),
        messageId: query.messageId,
      });
      return reply.status(201).send(attachment);
    },
  );

  app.get(
    '/api/v1/tasks/:taskId/runs',
    { schema: { tags: ['runs'], summary: 'List task runs' } },
    async (request) => ({
      items: await app.services.runs.list(parseParams(request, taskParams).taskId),
    }),
  );

  app.post(
    '/api/v1/tasks/:taskId/runs',
    { schema: { tags: ['runs'], summary: 'Create task run' } },
    async (request, reply) => {
      const taskId = parseParams(request, taskParams).taskId;
      const result = await app.services.runs.create(
        { taskId, ...parseBody(request, runInput) },
        idempotencyKey(request),
      );
      if (result.replayed) reply.header('Idempotency-Replayed', 'true');
      return reply.status(result.status).send(result.run);
    },
  );
}
