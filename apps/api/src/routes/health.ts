import type { FastifyInstance } from 'fastify';
import { verifyDatabaseConnection } from '@vora/database';
import { ApiError } from '../lib/errors.js';
import { probeRunner, runnerReadinessValue } from '../lib/runner-health.js';

export async function healthRoutes(app: FastifyInstance) {
  const live = async () => {
    const connection = app.database;
    return {
      status: 'ok',
      database: {
        driver: connection.driver,
        connected: true,
      },
    };
  };

  app.get('/health', { schema: { tags: ['health'], summary: 'Legacy liveness check' } }, live);
  app.get('/health/live', { schema: { tags: ['health'], summary: 'Process liveness' } }, live);
  app.get(
    '/health/ready',
    { schema: { tags: ['health'], summary: 'Database, Redis, and runner readiness' } },
    async () => {
      const checks: Record<string, string> = {};
      try {
        await verifyDatabaseConnection(app.database);
        checks.database = 'ok';
      } catch {
        checks.database = 'unavailable';
      }

      if (!app.redis) {
        checks.redis = 'not_configured';
      } else {
        try {
          await app.redis.ping();
          checks.redis = 'ok';
        } catch {
          checks.redis = 'unavailable';
        }
      }

      const runner = await probeRunner(app.env.VORA_RUNNER_URL, app.env.NODE_ENV);
      checks.runner = runnerReadinessValue(runner);
      const runnerRequired = app.env.NODE_ENV === 'production' || Boolean(app.env.VORA_RUNNER_URL);
      const runnerReady = !runnerRequired || runner.status === 'connected';

      if (checks.database !== 'ok' || checks.redis !== 'ok' || !runnerReady) {
        throw new ApiError(503, 'NOT_READY', 'Service dependencies are not ready', { checks });
      }
      return { status: 'ready', checks };
    },
  );
}
