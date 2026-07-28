import { mkdir, mkdtemp, readFile, realpath, rm, stat, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import {
  formatVoraBranch,
  createGitCredentialEnvironment,
  GitHubApiError,
  GitHubOAuthClient,
  GitHubOAuthError,
  GitHubRepositoryClient,
  validateWorkspacePath,
} from './index.js';

const temporaryPaths: string[] = [];
const execFileAsync = promisify(execFile);

afterEach(async () => {
  await Promise.all(
    temporaryPaths.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

describe('validateWorkspacePath', () => {
  it('accepts paths inside the workspace, including new files', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vora-git-test-'));
    temporaryPaths.push(root);
    await mkdir(join(root, 'src'));

    await expect(validateWorkspacePath(root, 'src/new.ts')).resolves.toBe(
      join(await realpath(root), 'src/new.ts'),
    );
  });

  it('rejects lexical traversal and symlink escapes', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vora-git-test-'));
    const outside = await mkdtemp(join(tmpdir(), 'vora-git-outside-'));
    temporaryPaths.push(root, outside);
    await symlink(outside, join(root, 'escape'));

    await expect(validateWorkspacePath(root, '../outside')).rejects.toThrow(
      /escapes workspace root/,
    );
    await expect(validateWorkspacePath(root, 'escape/secret')).rejects.toThrow(
      /outside workspace root/,
    );
  });
});

describe('formatVoraBranch', () => {
  it('formats normalized task and short run identifiers', () => {
    expect(formatVoraBranch('Fix Login Flow!', 'run_123456789')).toBe(
      'vora/fix-login-flow-run12345',
    );
  });
});

describe('GitHubRepositoryClient', () => {
  it('verifies an account without exposing the token in requests or results', async () => {
    const requests: Request[] = [];
    const fetchImplementation: typeof fetch = async (input, init) => {
      requests.push(new Request(input, init));
      return Response.json({
        id: 7,
        login: 'octocat',
        name: 'The Octocat',
        avatar_url: 'https://avatars.example/octocat',
        html_url: 'https://github.com/octocat',
      });
    };
    const client = new GitHubRepositoryClient('https://github.test', fetchImplementation);

    await expect(client.account('github-secret-token')).resolves.toEqual({
      id: 7,
      login: 'octocat',
      name: 'The Octocat',
      avatarUrl: 'https://avatars.example/octocat',
      htmlUrl: 'https://github.com/octocat',
    });
    expect(requests[0]?.headers.get('authorization')).toBe('Bearer github-secret-token');
    expect(JSON.stringify(await client.account('github-secret-token'))).not.toContain(
      'github-secret-token',
    );
  });

  it('maps and paginates accessible repositories', async () => {
    const fetchImplementation: typeof fetch = async (input) => {
      const page = new URL(String(input)).searchParams.get('page');
      return Response.json(
        page === '1'
          ? [
              {
                id: 10,
                name: 'web',
                full_name: 'acme/web',
                private: true,
                fork: false,
                description: 'Web application',
                default_branch: 'trunk',
                clone_url: 'https://github.com/acme/web.git',
                html_url: 'https://github.com/acme/web',
                updated_at: '2026-07-27T00:00:00Z',
                owner: { login: 'acme' },
                permissions: { pull: true, push: true, admin: false },
              },
            ]
          : [],
      );
    };
    const client = new GitHubRepositoryClient('https://github.test', fetchImplementation);

    await expect(client.repositories('token', { perPage: 1, maxPages: 2 })).resolves.toEqual({
      items: [
        {
          id: 10,
          name: 'web',
          fullName: 'acme/web',
          owner: 'acme',
          private: true,
          fork: false,
          description: 'Web application',
          defaultBranch: 'trunk',
          cloneUrl: 'https://github.com/acme/web.git',
          htmlUrl: 'https://github.com/acme/web',
          updatedAt: '2026-07-27T00:00:00Z',
          permissions: { pull: true, push: true, admin: false },
        },
      ],
      truncated: false,
    });
  });

  it('returns a typed error without echoing credentials', async () => {
    const client = new GitHubRepositoryClient('https://github.test', async () =>
      Response.json({ message: 'Bad credentials' }, { status: 401 }),
    );

    const error = await client.account('never-echo-this').catch((caught) => caught);
    expect(error).toBeInstanceOf(GitHubApiError);
    expect(error).toMatchObject({ statusCode: 401 });
    expect(String(error)).not.toContain('never-echo-this');
  });
});

describe('GitHubOAuthClient', () => {
  it('exchanges an authorization code without exposing the client secret in the URL', async () => {
    const requests: Request[] = [];
    const client = new GitHubOAuthClient('https://github.test/', async (input, init) => {
      requests.push(new Request(input, init));
      return Response.json({
        access_token: 'gho_access_token',
        token_type: 'bearer',
        scope: 'repo,read:user',
      });
    });

    await expect(
      client.exchangeCode({
        clientId: 'client-id',
        clientSecret: 'client-secret',
        code: 'temporary-code',
        redirectUri: 'https://vora.test/api/v1/integrations/github/oauth/callback',
      }),
    ).resolves.toEqual({
      accessToken: 'gho_access_token',
      tokenType: 'bearer',
      scopes: ['repo', 'read:user'],
    });

    const request = requests[0]!;
    expect(request.url).toBe('https://github.test/login/oauth/access_token');
    expect(request.url).not.toContain('client-secret');
    expect(await request.text()).toContain('client_secret=client-secret');
    expect(request.headers.get('accept')).toBe('application/json');
  });

  it('returns a sanitized typed error for a rejected exchange', async () => {
    const client = new GitHubOAuthClient('https://github.test', async () =>
      Response.json(
        {
          error: 'bad_verification_code',
          error_description: 'Secret diagnostic from GitHub',
        },
        { status: 200 },
      ),
    );

    const error = await client
      .exchangeCode({
        clientId: 'client-id',
        clientSecret: 'never-echo-this',
        code: 'bad-code',
        redirectUri: 'https://vora.test/callback',
      })
      .catch((caught) => caught);
    expect(error).toBeInstanceOf(GitHubOAuthError);
    expect(String(error)).not.toContain('never-echo-this');
    expect(String(error)).not.toContain('Secret diagnostic');
  });
});

describe('createGitCredentialEnvironment', () => {
  it('passes credentials through process environment and keeps them out of the helper file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'vora-git-credentials-'));
    temporaryPaths.push(root);
    const environment = await createGitCredentialEnvironment(root, {
      username: 'x-access-token',
      password: 'github_pat_secret',
    });

    expect(environment.VORA_GIT_USERNAME).toBe('x-access-token');
    expect(environment.VORA_GIT_PASSWORD).toBe('github_pat_secret');
    expect(environment.GIT_TERMINAL_PROMPT).toBe('0');
    expect(environment.GIT_ASKPASS_REQUIRE).toBe('force');
    const helper = environment.GIT_ASKPASS;
    expect(helper).toEqual(expect.any(String));
    const contents = await readFile(helper!, 'utf8');
    expect(contents).not.toContain('github_pat_secret');
    if (process.platform !== 'win32') {
      expect((await stat(helper!)).mode & 0o777).toBe(0o700);
      await expect(
        execFileAsync(helper!, ['Username for https://github.com'], {
          env: { ...process.env, ...environment },
        }),
      ).resolves.toMatchObject({ stdout: 'x-access-token\n' });
      await expect(
        execFileAsync(helper!, ['Password for https://github.com'], {
          env: { ...process.env, ...environment },
        }),
      ).resolves.toMatchObject({ stdout: 'github_pat_secret\n' });
    }
  });
});
