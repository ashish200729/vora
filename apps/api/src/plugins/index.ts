import type { FastifyInstance } from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import sensible from '@fastify/sensible';
import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import underPressure from '@fastify/under-pressure';
import { ApiError } from '../lib/errors.js';

export async function registerPlugins(app: FastifyInstance) {
  await app.register(cors, {
    origin(origin, callback) {
      if (!origin || app.env.API_CORS_ORIGINS.includes(origin)) callback(null, true);
      else callback(new ApiError(403, 'PERMISSION_DENIED', 'Origin is not allowed'), false);
    },
    credentials: true,
  });
  await app.register(sensible);
  await app.register(multipart, {
    limits: {
      fileSize: app.env.API_BODY_LIMIT_BYTES,
      files: 10,
      fields: 20,
    },
  });
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Vora API',
        version: '1.0.0',
        description: 'Production API for Vora',
      },
      servers: [{ url: '/api/v1' }],
    },
  });
  await app.register(swaggerUi, { routePrefix: '/docs' });
  await app.register(underPressure, {
    exposeStatusRoute: false,
    maxEventLoopDelay: 1_000,
    maxHeapUsedBytes: 1_500_000_000,
  });
}
