import type { FastifyInstance } from 'fastify';
import { probeRunner } from '../lib/runner-health.js';

export async function systemRoutes(app: FastifyInstance) {
  app.get(
    '/api/v1/version',
    { schema: { tags: ['system'], summary: 'API version' } },
    async () => ({
      name: '@vora/api',
      version: '0.0.0',
      apiVersion: 'v1',
    }),
  );

  app.get(
    '/api/v1/system/status',
    { schema: { tags: ['system'], summary: 'System dependency status' } },
    async () => {
      let redis = 'not_configured';
      if (app.redis) {
        try {
          await app.redis.ping();
          redis = 'connected';
        } catch {
          redis = 'unavailable';
        }
      }
      const runner = await probeRunner(app.env.VORA_RUNNER_URL, app.env.NODE_ENV);
      const runnerDegraded =
        runner.status === 'unavailable' ||
        runner.status === 'unsafe_mode' ||
        (app.env.NODE_ENV === 'production' && runner.status === 'not_configured');
      return {
        status: redis === 'unavailable' || runnerDegraded ? 'degraded' : 'ok',
        database: { driver: app.database.driver, connected: true },
        redis,
        runner,
      };
    },
  );

  app.get(
    '/api/v1/system/capabilities',
    { schema: { tags: ['system'], summary: 'Configured platform capabilities' } },
    async () => ({
      postgres: app.database.driver === 'postgres',
      redis: Boolean(app.redis),
      runner: Boolean(app.env.VORA_RUNNER_URL),
      secrets: Boolean(app.env.VORA_MASTER_KEY),
      multipart: true,
      sse: true,
      openapi: true,
      limits: {
        bodyBytes: app.env.API_BODY_LIMIT_BYTES,
        concurrentRuns: app.env.VORA_RUN_CONCURRENCY,
        concurrentRunsPerProject: app.env.VORA_PROJECT_RUN_CONCURRENCY,
      },
    }),
  );
}
