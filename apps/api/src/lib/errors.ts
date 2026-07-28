import { ZodError } from 'zod';
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ErrorCode } from '@vora/shared-types';

export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: ErrorCode | string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function notFound(code: ErrorCode, resource: string): ApiError {
  return new ApiError(404, code, `${resource} not found`);
}

export function registerErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler(
    (error: FastifyError | ApiError | ZodError, request: FastifyRequest, reply: FastifyReply) => {
      if (error instanceof ZodError) {
        return reply.status(400).send({
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Request validation failed',
            details: { issues: error.issues },
            requestId: request.id,
          },
        });
      }

      if (error instanceof ApiError) {
        return reply.status(error.statusCode).send({
          error: {
            code: error.code,
            message: error.message,
            details: error.details,
            requestId: request.id,
          },
        });
      }

      const statusCode =
        error.statusCode === 413
          ? 413
          : error.statusCode && error.statusCode < 500
            ? error.statusCode
            : 500;
      const code =
        statusCode === 413
          ? 'PAYLOAD_TOO_LARGE'
          : statusCode === 415
            ? 'UNSUPPORTED_MEDIA_TYPE'
            : statusCode === 400
              ? 'VALIDATION_ERROR'
              : 'INTERNAL_ERROR';

      if (statusCode >= 500) request.log.error({ err: error }, 'Unhandled request error');
      return reply.status(statusCode).send({
        error: {
          code,
          message: statusCode >= 500 ? 'Internal server error' : error.message,
          requestId: request.id,
        },
      });
    },
  );

  app.setNotFoundHandler((request, reply) =>
    reply.status(404).send({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
        requestId: request.id,
      },
    }),
  );
}
