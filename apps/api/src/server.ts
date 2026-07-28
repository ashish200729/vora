import { loadRootEnv } from '@vora/config';
import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';

loadRootEnv();

async function start() {
  const env = loadEnv();
  const app = await buildApp();

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down gracefully');
    await app.close();
    process.exit(0);
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  try {
    await app.listen({ port: env.API_PORT, host: env.API_HOST });
    app.log.info(
      {
        host: env.API_HOST,
        port: env.API_PORT,
        database: env.DATABASE_URL ? 'postgres' : 'sqlite-fallback',
      },
      'API server listening',
    );
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

start();
