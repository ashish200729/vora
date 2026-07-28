import { constants } from 'node:fs';
import {
  access,
  chmod,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  realpath,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { spawn } from 'node:child_process';

export interface GitRepository {
  path: string;
  remoteUrl?: string;
  defaultBranch?: string;
  currentBranch: string | null;
  isEmpty: boolean;
  isDetached: boolean;
  isDirty: boolean;
}

export interface GitCredentials {
  askPassPath?: string;
  username?: string;
  password?: string;
  environment?: Readonly<Record<string, string>>;
}

export interface CloneOptions {
  branch?: string;
  depth?: number;
  credentials?: GitCredentials;
}

export interface PushOptions {
  remote?: string;
  branch?: string;
  setUpstream?: boolean;
  forceWithLease?: boolean;
  credentials?: GitCredentials;
}

export interface PullRequestResult {
  id: number;
  number: number;
  url: string;
  state: string;
  draft: boolean;
  created: boolean;
}

export interface PullRequestInput {
  owner: string;
  repo: string;
  token: string;
  head: string;
  base: string;
  title: string;
  body?: string;
}

export interface GitHubAccount {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
}

export interface GitHubRepositorySummary {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  private: boolean;
  fork: boolean;
  description: string | null;
  defaultBranch: string;
  cloneUrl: string;
  htmlUrl: string;
  updatedAt: string;
  permissions: {
    pull: boolean;
    push: boolean;
    admin: boolean;
  };
}

export interface GitHubOAuthToken {
  accessToken: string;
  tokenType: string;
  scopes: string[];
}

export interface GitCommandResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface GitClientOptions {
  workspaceRoot: string;
  gitBinary?: string;
  environment?: Readonly<Record<string, string>>;
}

export class GitError extends Error {
  constructor(
    message: string,
    readonly result?: GitCommandResult,
  ) {
    super(message);
    this.name = 'GitError';
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await access(path, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function isInside(root: string, candidate: string): boolean {
  const pathFromRoot = relative(root, candidate);
  return (
    pathFromRoot === '' ||
    (!pathFromRoot.startsWith(`..${sep}`) && pathFromRoot !== '..' && !isAbsolute(pathFromRoot))
  );
}

/**
 * Resolves symlinks for the path (or its nearest existing ancestor) and rejects
 * paths that leave workspaceRoot.
 */
export async function validateWorkspacePath(
  workspaceRoot: string,
  candidatePath: string,
): Promise<string> {
  const root = await realpath(resolve(workspaceRoot));
  const requested = resolve(root, candidatePath);
  if (!isInside(root, requested)) {
    throw new GitError(`Path escapes workspace root: ${candidatePath}`);
  }

  let ancestor = requested;
  const suffix: string[] = [];
  while (!(await exists(ancestor))) {
    const parent = dirname(ancestor);
    if (parent === ancestor) {
      throw new GitError(`Unable to resolve path: ${candidatePath}`);
    }
    suffix.unshift(basename(ancestor));
    ancestor = parent;
  }

  const canonical = join(await realpath(ancestor), ...suffix);
  if (!isInside(root, canonical)) {
    throw new GitError(`Path resolves outside workspace root: ${candidatePath}`);
  }
  return canonical;
}

function assertSafeRemoteUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    // SCP-like SSH remotes do not contain URL userinfo secrets.
    if (/^[\w.-]+@[\w.-]+:[^\s]+$/.test(url)) return;
    throw new GitError('Remote URL must be a valid URL or SSH remote');
  }
  if (parsed.password || (parsed.username && parsed.protocol !== 'ssh:')) {
    throw new GitError('Remote URLs must not contain credentials');
  }
}

function safeRemoteForDisplay(url: string): string | undefined {
  try {
    assertSafeRemoteUrl(url);
    return url;
  } catch {
    return undefined;
  }
}

export async function createGitCredentialEnvironment(
  workspaceRoot: string,
  credentials?: GitCredentials,
): Promise<NodeJS.ProcessEnv> {
  if (!credentials) return {};
  const environment: NodeJS.ProcessEnv = { ...credentials.environment };
  let askPassPath = credentials.askPassPath;
  if (!askPassPath && (credentials.username || credentials.password)) {
    await mkdir(workspaceRoot, { recursive: true });
    const windows = process.platform === 'win32';
    askPassPath = join(workspaceRoot, windows ? '.vora-git-askpass.cmd' : '.vora-git-askpass.sh');
    const script = windows
      ? [
          '@echo off',
          'echo %~1 | findstr /I "Username" >nul',
          'if %errorlevel% equ 0 (echo %VORA_GIT_USERNAME%) else (echo %VORA_GIT_PASSWORD%)',
          '',
        ].join('\r\n')
      : [
          '#!/bin/sh',
          'case "$1" in',
          '  *Username*|*username*) printf "%s\\n" "$VORA_GIT_USERNAME" ;;',
          '  *) printf "%s\\n" "$VORA_GIT_PASSWORD" ;;',
          'esac',
          '',
        ].join('\n');
    await writeFile(askPassPath, script, { encoding: 'utf8', mode: 0o700 });
    if (!windows) await chmod(askPassPath, 0o700);
  }
  if (askPassPath) {
    environment.GIT_ASKPASS = askPassPath;
    environment.GIT_ASKPASS_REQUIRE = 'force';
  }
  environment.GIT_TERMINAL_PROMPT = '0';
  if (credentials.username) environment.VORA_GIT_USERNAME = credentials.username;
  if (credentials.password) environment.VORA_GIT_PASSWORD = credentials.password;
  return environment;
}

function spawnCommand(
  executable: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<GitCommandResult> {
  return new Promise((resolveResult, reject) => {
    const child = spawn(executable, args, {
      cwd: options.cwd,
      env: options.env,
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => (stdout += chunk));
    child.stderr.on('data', (chunk: string) => (stderr += chunk));
    child.once('error', reject);
    child.once('close', (code) => resolveResult({ stdout, stderr, exitCode: code ?? 1 }));
  });
}

export function formatVoraBranch(taskSlug: string, shortRunId: string): string {
  const slug =
    taskSlug
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'task';
  const runId = shortRunId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8);
  if (!runId) throw new GitError('A non-empty run id is required');
  return `vora/${slug}-${runId}`;
}

export class GitClient {
  private readonly workspaceRoot: string;
  private readonly gitBinary: string;
  private readonly environment: NodeJS.ProcessEnv;

  constructor(options: GitClientOptions) {
    this.workspaceRoot = resolve(options.workspaceRoot);
    this.gitBinary = options.gitBinary ?? 'git';
    this.environment = { ...process.env, ...options.environment };
  }

  private async run(
    repoPath: string,
    args: readonly string[],
    credentials?: GitCredentials,
    allowFailure = false,
  ): Promise<GitCommandResult> {
    const cwd = await validateWorkspacePath(this.workspaceRoot, repoPath);
    const result = await spawnCommand(this.gitBinary, args, {
      cwd,
      env: {
        ...this.environment,
        ...(await createGitCredentialEnvironment(this.workspaceRoot, credentials)),
      },
    });
    if (!allowFailure && result.exitCode !== 0) {
      throw new GitError(result.stderr.trim() || `git ${args[0] ?? ''} failed`, result);
    }
    return result;
  }

  async clone(
    url: string,
    destination: string,
    options: CloneOptions = {},
  ): Promise<GitRepository> {
    assertSafeRemoteUrl(url);
    const target = await validateWorkspacePath(this.workspaceRoot, destination);
    if (await exists(target)) {
      const entries = await lstat(target);
      if (!entries.isDirectory()) throw new GitError('Clone destination is not a directory');
    } else {
      await mkdir(dirname(target), { recursive: true });
    }
    const args = ['clone'];
    if (options.branch) args.push('--branch', options.branch);
    if (options.depth !== undefined) {
      if (!Number.isInteger(options.depth) || options.depth < 1) {
        throw new GitError('Clone depth must be a positive integer');
      }
      args.push('--depth', String(options.depth));
    }
    args.push('--', url, target);
    const result = await spawnCommand(this.gitBinary, args, {
      cwd: await realpath(this.workspaceRoot),
      env: {
        ...this.environment,
        ...(await createGitCredentialEnvironment(this.workspaceRoot, options.credentials)),
      },
    });
    if (result.exitCode !== 0)
      throw new GitError(result.stderr.trim() || 'git clone failed', result);
    return this.inspect(target);
  }

  async fetch(repoPath: string, remote = 'origin', credentials?: GitCredentials): Promise<string> {
    return (await this.run(repoPath, ['fetch', '--', remote], credentials)).stdout;
  }

  async checkout(repoPath: string, ref: string, create = false): Promise<string> {
    const args = create ? ['checkout', '-b', ref] : ['checkout', '--', ref];
    return (await this.run(repoPath, args)).stdout;
  }

  async createVoraBranch(repoPath: string, taskSlug: string, shortRunId: string): Promise<string> {
    const branch = formatVoraBranch(taskSlug, shortRunId);
    await this.checkout(repoPath, branch, true);
    return branch;
  }

  async status(repoPath: string): Promise<string> {
    return (await this.run(repoPath, ['status', '--porcelain=v1', '--branch'])).stdout;
  }

  async diff(repoPath: string, args: readonly string[] = []): Promise<string> {
    return (await this.run(repoPath, ['diff', ...args])).stdout;
  }

  async log(repoPath: string, args: readonly string[] = []): Promise<string> {
    return (await this.run(repoPath, ['log', ...args])).stdout;
  }

  async show(repoPath: string, object: string, args: readonly string[] = []): Promise<string> {
    if (object.startsWith('-')) throw new GitError('Git object must not begin with a dash');
    return (await this.run(repoPath, ['show', ...args, object])).stdout;
  }

  async branch(repoPath: string, args: readonly string[] = []): Promise<string> {
    return (await this.run(repoPath, ['branch', ...args])).stdout;
  }

  async commit(repoPath: string, message: string, paths: readonly string[] = []): Promise<string> {
    if (!message.trim()) throw new GitError('Commit message must not be empty');
    const args = ['commit', '-m', message];
    if (paths.length > 0) args.push('--', ...paths);
    return (await this.run(repoPath, args)).stdout;
  }

  async push(repoPath: string, options: PushOptions = {}): Promise<string> {
    const args = ['push'];
    if (options.setUpstream) args.push('--set-upstream');
    if (options.forceWithLease) args.push('--force-with-lease');
    args.push('--', options.remote ?? 'origin');
    if (options.branch) args.push(options.branch);
    return (await this.run(repoPath, args, options.credentials)).stdout;
  }

  async inspect(repoPath: string): Promise<GitRepository> {
    const path = await validateWorkspacePath(this.workspaceRoot, repoPath);
    const inside = await this.run(path, ['rev-parse', '--is-inside-work-tree'], undefined, true);
    if (inside.exitCode !== 0) throw new GitError('Path is not a Git repository', inside);
    const head = await this.run(path, ['rev-parse', '--verify', 'HEAD'], undefined, true);
    const branch = await this.run(
      path,
      ['symbolic-ref', '--quiet', '--short', 'HEAD'],
      undefined,
      true,
    );
    const status = await this.status(path);
    const remote = await this.run(path, ['remote', 'get-url', 'origin'], undefined, true);
    return {
      path,
      remoteUrl: remote.exitCode === 0 ? safeRemoteForDisplay(remote.stdout.trim()) : undefined,
      currentBranch: branch.exitCode === 0 ? branch.stdout.trim() : null,
      defaultBranch: branch.exitCode === 0 ? branch.stdout.trim() : undefined,
      isEmpty: head.exitCode !== 0,
      isDetached: head.exitCode === 0 && branch.exitCode !== 0,
      isDirty: status.split('\n').some((line) => line.length > 0 && !line.startsWith('##')),
    };
  }

  async createLocalWorkspaceCopy(sourcePath: string, destination: string): Promise<GitRepository> {
    const source = await realpath(sourcePath);
    const target = await validateWorkspacePath(this.workspaceRoot, destination);
    if (await exists(target)) throw new GitError('Workspace copy destination already exists');
    await mkdir(dirname(target), { recursive: true });

    const gitCheck = await spawnCommand(this.gitBinary, ['-C', source, 'rev-parse', '--git-dir'], {
      cwd: source,
      env: this.environment,
    });
    if (gitCheck.exitCode === 0) {
      const cloneResult = await spawnCommand(
        this.gitBinary,
        ['clone', '--local', '--no-hardlinks', '--', source, target],
        { cwd: await realpath(this.workspaceRoot), env: this.environment },
      );
      if (cloneResult.exitCode !== 0) {
        throw new GitError(cloneResult.stderr.trim() || 'Local clone failed', cloneResult);
      }
    } else {
      await cp(source, target, { recursive: true, dereference: false, errorOnExist: true });
      const init = await spawnCommand(this.gitBinary, ['init'], {
        cwd: target,
        env: this.environment,
      });
      if (init.exitCode !== 0) throw new GitError('Failed to initialize workspace copy', init);
    }
    return this.inspect(target);
  }
}

interface GitHubPullResponse {
  id: number;
  number: number;
  html_url: string;
  state: string;
  draft?: boolean;
}

interface GitHubUserResponse {
  id: number;
  login: string;
  name: string | null;
  avatar_url: string;
  html_url: string;
}

interface GitHubRepositoryResponse {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  fork: boolean;
  description: string | null;
  default_branch: string;
  clone_url: string;
  html_url: string;
  updated_at: string;
  owner: { login: string };
  permissions?: {
    pull?: boolean;
    push?: boolean;
    admin?: boolean;
  };
}

export class GitHubApiError extends GitError {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'GitHubApiError';
  }
}

export class GitHubOAuthError extends GitError {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'GitHubOAuthError';
  }
}

type FetchImplementation = typeof fetch;

async function githubRequest<T>(
  url: string,
  token: string,
  init: RequestInit = {},
  fetchImplementation: FetchImplementation = fetch,
): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/vnd.github+json');
  headers.set('Authorization', `Bearer ${token}`);
  headers.set('Content-Type', 'application/json');
  headers.set('X-GitHub-Api-Version', '2022-11-28');
  const response = await fetchImplementation(url, {
    ...init,
    headers,
    signal: init.signal ?? AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    let reason = response.statusText || 'Request failed';
    try {
      const body = (await response.json()) as { message?: unknown };
      if (typeof body.message === 'string' && body.message.trim()) reason = body.message.trim();
    } catch {
      // GitHub can return an empty or non-JSON response during upstream failures.
    }
    throw new GitHubApiError(response.status, `GitHub API request failed: ${reason}`);
  }
  return (await response.json()) as T;
}

function mapGitHubRepository(repository: GitHubRepositoryResponse): GitHubRepositorySummary {
  return {
    id: repository.id,
    name: repository.name,
    fullName: repository.full_name,
    owner: repository.owner.login,
    private: repository.private,
    fork: repository.fork,
    description: repository.description,
    defaultBranch: repository.default_branch,
    cloneUrl: repository.clone_url,
    htmlUrl: repository.html_url,
    updatedAt: repository.updated_at,
    permissions: {
      pull: repository.permissions?.pull ?? true,
      push: repository.permissions?.push ?? false,
      admin: repository.permissions?.admin ?? false,
    },
  };
}

interface GitHubOAuthTokenResponse {
  access_token?: unknown;
  token_type?: unknown;
  scope?: unknown;
  error?: unknown;
}

export class GitHubOAuthClient {
  constructor(
    private readonly webBaseUrl = 'https://github.com',
    private readonly fetchImplementation: FetchImplementation = fetch,
  ) {}

  async exchangeCode(input: {
    clientId: string;
    clientSecret: string;
    code: string;
    redirectUri: string;
  }): Promise<GitHubOAuthToken> {
    const body = new URLSearchParams({
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code: input.code,
      redirect_uri: input.redirectUri,
    });
    const response = await this.fetchImplementation(
      `${this.webBaseUrl.replace(/\/+$/, '')}/login/oauth/access_token`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
        signal: AbortSignal.timeout(15_000),
      },
    );

    let result: GitHubOAuthTokenResponse;
    try {
      result = (await response.json()) as GitHubOAuthTokenResponse;
    } catch {
      throw new GitHubOAuthError(
        response.status || 502,
        'GitHub returned an invalid OAuth response.',
      );
    }
    if (
      !response.ok ||
      typeof result.error === 'string' ||
      typeof result.access_token !== 'string' ||
      !result.access_token
    ) {
      throw new GitHubOAuthError(
        response.ok ? 401 : response.status,
        'GitHub could not complete the OAuth token exchange.',
      );
    }

    return {
      accessToken: result.access_token,
      tokenType: typeof result.token_type === 'string' ? result.token_type : 'bearer',
      scopes:
        typeof result.scope === 'string'
          ? result.scope
              .split(',')
              .map((scope) => scope.trim())
              .filter(Boolean)
          : [],
    };
  }
}

export class GitHubRepositoryClient {
  constructor(
    private readonly apiBaseUrl = 'https://api.github.com',
    private readonly fetchImplementation: FetchImplementation = fetch,
  ) {}

  async account(token: string): Promise<GitHubAccount> {
    const account = await githubRequest<GitHubUserResponse>(
      `${this.apiBaseUrl}/user`,
      token,
      {},
      this.fetchImplementation,
    );
    return {
      id: account.id,
      login: account.login,
      name: account.name,
      avatarUrl: account.avatar_url,
      htmlUrl: account.html_url,
    };
  }

  async repository(token: string, owner: string, repo: string): Promise<GitHubRepositorySummary> {
    const repository = await githubRequest<GitHubRepositoryResponse>(
      `${this.apiBaseUrl}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
      token,
      {},
      this.fetchImplementation,
    );
    return mapGitHubRepository(repository);
  }

  async repositories(
    token: string,
    options: { maxPages?: number; perPage?: number } = {},
  ): Promise<{ items: GitHubRepositorySummary[]; truncated: boolean }> {
    const maxPages = Math.min(Math.max(options.maxPages ?? 5, 1), 10);
    const perPage = Math.min(Math.max(options.perPage ?? 100, 1), 100);
    const items: GitHubRepositorySummary[] = [];
    let truncated = false;

    for (let page = 1; page <= maxPages; page += 1) {
      const query = new URLSearchParams({
        affiliation: 'owner,collaborator,organization_member',
        sort: 'updated',
        direction: 'desc',
        per_page: String(perPage),
        page: String(page),
      });
      const repositories = await githubRequest<GitHubRepositoryResponse[]>(
        `${this.apiBaseUrl}/user/repos?${query}`,
        token,
        {},
        this.fetchImplementation,
      );
      items.push(...repositories.map(mapGitHubRepository));
      if (repositories.length < perPage) return { items, truncated: false };
      truncated = page === maxPages;
    }

    return { items, truncated };
  }
}

export class GitHubPullRequestClient {
  constructor(private readonly apiBaseUrl = 'https://api.github.com') {}

  async createOrUpdateDraft(input: PullRequestInput): Promise<PullRequestResult> {
    const repositoryUrl = `${this.apiBaseUrl}/repos/${encodeURIComponent(input.owner)}/${encodeURIComponent(input.repo)}`;
    const query = new URLSearchParams({
      state: 'open',
      head: `${input.owner}:${input.head}`,
    });
    const existing = await githubRequest<GitHubPullResponse[]>(
      `${repositoryUrl}/pulls?${query}`,
      input.token,
    );
    const body = JSON.stringify({
      title: input.title,
      body: input.body ?? '',
      base: input.base,
      head: input.head,
      draft: true,
    });
    const pull = existing[0]
      ? await githubRequest<GitHubPullResponse>(
          `${repositoryUrl}/pulls/${existing[0].number}`,
          input.token,
          { method: 'PATCH', body },
        )
      : await githubRequest<GitHubPullResponse>(`${repositoryUrl}/pulls`, input.token, {
          method: 'POST',
          body,
        });
    return {
      id: pull.id,
      number: pull.number,
      url: pull.html_url,
      state: pull.state,
      draft: pull.draft ?? true,
      created: existing.length === 0,
    };
  }
}

/** Creates a disposable workspace root useful for tests and one-off copies. */
export async function createTemporaryGitWorkspace(prefix = 'vora-git-'): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), prefix));
  return realpath(path);
}

export async function removeTemporaryGitWorkspace(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

export type GitService = GitClient;
