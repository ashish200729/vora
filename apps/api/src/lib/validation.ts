import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';

export function parseBody<T extends z.ZodType>(request: FastifyRequest, schema: T): z.infer<T> {
  return schema.parse(request.body) as z.infer<T>;
}

export function parseParams<T extends z.ZodType>(request: FastifyRequest, schema: T): z.infer<T> {
  return schema.parse(request.params) as z.infer<T>;
}

export function parseQuery<T extends z.ZodType>(request: FastifyRequest, schema: T): z.infer<T> {
  return schema.parse(request.query) as z.infer<T>;
}
