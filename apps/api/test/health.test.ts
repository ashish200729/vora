import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, type RedisClient } from '../src/app.js';

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function testDataDir(): string {
  const dataDir = mkdtempSync(join(tmpdir(), 'vora-api-'));
  tempDirs.push(dataDir);
  process.env.DATA_DIR = dataDir;
  delete process.env.DATABASE_URL;
  delete process.env.REDIS_URL;
  delete process.env.VORA_RUNNER_URL;
  return dataDir;
}

describe('health routes', () => {
  it('returns liveness with sqlite database info and request ID', async () => {
    testDataDir();
    const app = await buildApp();
    const response = await app.inject({
      method: 'GET',
      url: '/health/live',
      headers: { 'x-request-id': 'health-test-request' },
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'ok',
      database: {
        driver: 'sqlite',
        connected: true,
      },
    });
    expect(response.headers['x-request-id']).toBe('health-test-request');
    await app.close();
  });

  it('returns a shaped readiness error when Redis is not configured', async () => {
    testDataDir();
    const app = await buildApp();
    const response = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(response.statusCode).toBe(503);
    expect(response.json()).toMatchObject({
      error: {
        code: 'NOT_READY',
        message: 'Service dependencies are not ready',
        details: {
          checks: { database: 'ok', redis: 'not_configured', runner: 'not_configured' },
        },
      },
    });
    expect(response.json().error.requestId).toEqual(expect.any(String));
    await app.close();
  });

  it('returns ready when database and Redis respond', async () => {
    testDataDir();
    const redis: RedisClient = {
      async ping() {
        return 'PONG';
      },
      on() {
        return undefined;
      },
      disconnect() {},
    };
    const app = await buildApp({ redis });
    const response = await app.inject({ method: 'GET', url: '/health/ready' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      status: 'ready',
      checks: { database: 'ok', redis: 'ok', runner: 'not_configured' },
    });
    await app.close();
  });

  it('keeps the legacy health endpoint', async () => {
    const dataDir = mkdtempSync(join(tmpdir(), 'vora-api-'));
    tempDirs.push(dataDir);
    process.env.DATA_DIR = dataDir;
    delete process.env.DATABASE_URL;
    delete process.env.REDIS_URL;

    const app = await buildApp();

    const response = await app.inject({
      method: 'GET',
      url: '/health',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      status: 'ok',
      database: {
        driver: 'sqlite',
        connected: true,
      },
    });

    await app.close();
  });
});
