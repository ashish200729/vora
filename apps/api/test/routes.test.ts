import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';

const tempDirs: string[] = [];

async function testApp() {
  const dataDir = mkdtempSync(join(tmpdir(), 'vora-api-routes-'));
  tempDirs.push(dataDir);
  process.env.DATA_DIR = dataDir;
  delete process.env.DATABASE_URL;
  delete process.env.REDIS_URL;
  return buildApp();
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const directory of tempDirs.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('project and task routes', () => {
  it('routes project listing through the project service', async () => {
    const app = await testApp();
    app.services.projects.list = async () => [];

    const response = await app.inject({ method: 'GET', url: '/api/v1/projects' });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ items: [] });
    await app.close();
  });

  it('validates task creation before calling the PostgreSQL service', async () => {
    const app = await testApp();
    const response = await app.inject({
      method: 'POST',
      url: '/api/v1/tasks',
      payload: {
        projectId: 'not-a-uuid',
        title: '',
        prompt: '',
        mode: 'invalid',
      },
    });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Request validation failed',
      },
    });
    expect(response.json().error.requestId).toEqual(expect.any(String));
    await app.close();
  });

  it('returns the consistent error shape for unknown routes', async () => {
    const app = await testApp();
    const response = await app.inject({ method: 'GET', url: '/api/v1/does-not-exist' });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({
      error: { code: 'NOT_FOUND', message: 'Route not found' },
    });
    await app.close();
  });

  it('routes GitHub OAuth through a state cookie and does not expose a token endpoint', async () => {
    const app = await testApp();
    const completions: Array<{ code: string; state: string }> = [];
    app.services.github.authorizationRequest = () => ({
      url: 'https://github.test/login/oauth/authorize?client_id=client-id&state=signed-state',
      state: 'signed-state',
    });
    app.services.github.validateAuthorizationState = () => undefined;
    app.services.github.resultUrl = (result) => `http://localhost:3000/tasks/new?github=${result}`;
    app.services.github.completeAuthorization = async (code, state) => {
      completions.push({ code, state });
      return {
        connected: true,
        oauthConfigured: true,
        account: {
          id: 7,
          login: 'octocat',
          name: 'The Octocat',
          avatarUrl: 'https://avatars.example/octocat',
          htmlUrl: 'https://github.com/octocat',
        },
        connectedAt: '2026-07-27T00:00:00.000Z',
      };
    };

    const start = await app.inject({
      method: 'GET',
      url: '/api/v1/integrations/github/oauth/start',
    });
    expect(start.statusCode).toBe(302);
    expect(start.headers.location).toContain('https://github.test/login/oauth/authorize');
    expect(start.headers['set-cookie']).toContain('vora_github_oauth_state=signed-state');
    expect(start.headers['set-cookie']).toContain('HttpOnly');
    expect(start.headers['set-cookie']).toContain('SameSite=Lax');

    const callback = await app.inject({
      method: 'GET',
      url: '/api/v1/integrations/github/oauth/callback?code=temporary-code&state=signed-state',
      headers: { cookie: 'vora_github_oauth_state=signed-state' },
    });
    expect(callback.statusCode).toBe(302);
    expect(callback.headers.location).toBe('http://localhost:3000/tasks/new?github=connected');
    expect(callback.headers['set-cookie']).toContain('Max-Age=0');
    expect(completions).toEqual([{ code: 'temporary-code', state: 'signed-state' }]);

    const csrf = await app.inject({
      method: 'GET',
      url: '/api/v1/integrations/github/oauth/callback?code=attacker-code&state=other-state',
    });
    expect(csrf.statusCode).toBe(302);
    expect(csrf.headers.location).toBe('http://localhost:3000/tasks/new?github=error');
    expect(completions).toHaveLength(1);

    const removedTokenEndpoint = await app.inject({
      method: 'POST',
      url: '/api/v1/integrations/github/connect',
      payload: { token: 'github-token-long-enough' },
    });
    expect(removedTokenEndpoint.statusCode).toBe(404);
    await app.close();
  });

  it('generates expiring signed OAuth state and rejects tampering', async () => {
    vi.stubEnv('VORA_MASTER_KEY', '0'.repeat(64));
    vi.stubEnv('VORA_GITHUB_CLIENT_ID', 'client-id');
    vi.stubEnv('VORA_GITHUB_CLIENT_SECRET', 'client-secret');
    const app = await testApp();

    const authorization = app.services.github.authorizationRequest();
    const url = new URL(authorization.url);
    expect(url.origin).toBe('https://github.com');
    expect(url.pathname).toBe('/login/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('client-id');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'http://localhost:3000/api/v1/integrations/github/oauth/callback',
    );
    expect(url.searchParams.get('scope')).toBe('repo read:user');
    expect(url.searchParams.get('state')).toBe(authorization.state);
    expect(() => app.services.github.validateAuthorizationState(authorization.state)).not.toThrow();
    expect(() =>
      app.services.github.validateAuthorizationState(`${authorization.state}tampered`),
    ).toThrow(/expired/);
    await app.close();
  });
});
