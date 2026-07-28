import { randomUUID } from 'node:crypto';
import Fastify, { LogController } from 'fastify';
import { Redis } from 'ioredis';
import {
  createDatabaseConnection,
  verifyDatabaseConnection,
  type DatabaseConnection,
} from '@vora/database';
import { loadEnv, type Env } from './config/env.js';
import { registerErrorHandler } from './lib/errors.js';
import { registerPlugins } from './plugins/index.js';
import { artifactRoutes } from './routes/artifacts.js';
import { automationRoutes } from './routes/automations.js';
import { codebaseRoutes } from './routes/codebase.js';
import { healthRoutes } from './routes/health.js';
import { integrationRoutes } from './routes/integrations.js';
import { pluginRoutes } from './routes/plugins.js';
import { projectRoutes } from './routes/projects.js';
import { providerRoutes } from './routes/providers.js';
import { runRoutes } from './routes/runs.js';
import { secretRoutes } from './routes/secrets.js';
import { systemRoutes } from './routes/system.js';
import { taskRoutes } from './routes/tasks.js';
import { createServices, type Services } from './services/index.js';

export interface RedisClient {
  ping(): Promise<string>;
  on(event: 'error', listener: (error: Error) => void): unknown;
  disconnect(): void;
}

export interface BuildAppOptions {
  env?: Env;
  database?: DatabaseConnection;
  redis?: RedisClient | null;
}

export async function buildApp(options: BuildAppOptions = {}) {
  const env = options.env ?? loadEnv();
  const ownsDatabase = !options.database;
  const database =
    options.database ??
    createDatabaseConnection({
      databaseUrl: env.DATABASE_URL,
      dataDir: env.DATA_DIR,
    });
  await verifyDatabaseConnection(database);

  const app = Fastify({
    bodyLimit: env.API_BODY_LIMIT_BYTES,
    genReqId(request) {
      const supplied = request.headers['x-request-id'];
      return (Array.isArray(supplied) ? supplied[0] : supplied) || randomUUID();
    },
    logger: {
      level: env.LOG_LEVEL,
    },
    // OAuth callbacks carry a short-lived authorization code in the query.
    // Suppress Fastify's automatic URL logging for that one route.
    logController: new LogController({
      disableRequestLogging: (request) =>
        request.url.startsWith('/api/v1/integrations/github/oauth/callback'),
    }),
  });

  const ownsRedis = options.redis === undefined && Boolean(env.REDIS_URL);
  const redis =
    options.redis === undefined
      ? env.REDIS_URL
        ? new Redis(env.REDIS_URL, {
            lazyConnect: true,
            maxRetriesPerRequest: 1,
            enableReadyCheck: true,
          })
        : null
      : options.redis;
  redis?.on('error', (error: Error) => app.log.warn({ err: error }, 'Redis connection error'));

  app.decorate('env', env);
  app.decorate('database', database);
  app.decorate('redis', redis);
  app.decorate('services', createServices(database, env));

  app.addHook('onRequest', async (request, reply) => {
    reply.header('X-Request-Id', request.id);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  });

  app.addHook('onClose', async () => {
    if (ownsRedis && redis) redis.disconnect();
    if (ownsDatabase) await database.close();
  });

  registerErrorHandler(app);
  await registerPlugins(app);
  await app.register(healthRoutes);
  await app.register(systemRoutes);
  await app.register(integrationRoutes);
  await app.register(projectRoutes);
  await app.register(codebaseRoutes);
  await app.register(taskRoutes);
  await app.register(runRoutes);
  await app.register(providerRoutes);
  await app.register(secretRoutes);
  await app.register(pluginRoutes);
  await app.register(automationRoutes);
  await app.register(artifactRoutes);

  app.log.info(
    {
      driver: database.driver,
      path: database.config.path,
      url: database.config.url ? '[redacted]' : undefined,
    },
    'Database connected',
  );

  return app;
}

declare module 'fastify' {
  interface FastifyInstance {
    env: Env;
    database: DatabaseConnection;
    redis: RedisClient | null;
    services: Services;
  }
}
