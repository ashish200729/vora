import { timingSafeEqual } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { ApiError } from './errors.js';

export function assertInternalService(request: FastifyRequest, expectedSecret?: string): void {
  if (!expectedSecret) {
    throw new ApiError(
      503,
      'PERMISSION_DENIED',
      'Internal service authentication is not configured',
    );
  }
  const authorization = request.headers.authorization;
  const supplied = authorization?.startsWith('Bearer ') ? authorization.slice(7) : '';
  const suppliedBuffer = Buffer.from(supplied);
  const expectedBuffer = Buffer.from(expectedSecret);
  if (
    suppliedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(suppliedBuffer, expectedBuffer)
  ) {
    throw new ApiError(401, 'PERMISSION_DENIED', 'Invalid internal service credentials');
  }
}
