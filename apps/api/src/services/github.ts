import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import {
  decryptSecret,
  encryptSecret,
  insertOutboxEvent,
  projects,
  projectSources,
  secrets,
  systemSettings,
  type DatabaseConnection,
} from '@vora/database';
import {
  GitHubApiError,
  GitHubOAuthClient,
  GitHubOAuthError,
  GitHubRepositoryClient,
  type GitHubAccount,
  type GitHubRepositorySummary,
} from '@vora/git';
import { productDatabase } from '../lib/database.js';
import { ApiError } from '../lib/errors.js';
import type { ProjectsService } from './projects.js';

const GITHUB_SETTING_KEY = 'integration.github';
const GITHUB_SECRET_NAME = 'github-oauth-access-token';

interface StoredGitHubConnection {
  secretId: string;
  account: GitHubAccount;
  connectedAt: string;
  authType?: 'oauth';
  scopes?: string[];
}

export interface GitHubConnectionStatus {
  connected: boolean;
  oauthConfigured: boolean;
  account: GitHubAccount | null;
  connectedAt: string | null;
}

interface GitHubServiceOptions {
  masterKey: string | undefined;
  apiBaseUrl: string;
  webBaseUrl: string;
  webUrl: string;
  clientId: string | undefined;
  clientSecret: string | undefined;
  callbackUrl: string | undefined;
}

const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;

function isStoredConnection(value: unknown): value is StoredGitHubConnection {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<StoredGitHubConnection>;
  return (
    typeof candidate.secretId === 'string' &&
    typeof candidate.connectedAt === 'string' &&
    !!candidate.account &&
    typeof candidate.account.id === 'number' &&
    typeof candidate.account.login === 'string'
  );
}

function isOAuthConnection(
  value: StoredGitHubConnection | null,
): value is StoredGitHubConnection & { authType: 'oauth' } {
  return value?.authType === 'oauth';
}

function githubError(error: unknown): ApiError {
  if (error instanceof GitHubApiError) {
    if (error.statusCode === 401) {
      return new ApiError(
        401,
        'GITHUB_AUTH_FAILED',
        'GitHub rejected the saved authorization. Reconnect GitHub and try again.',
      );
    }
    if (error.statusCode === 403) {
      return new ApiError(
        403,
        'GITHUB_ACCESS_DENIED',
        'GitHub denied access. Check the OAuth app permissions and organization policy.',
      );
    }
    if (error.statusCode === 404) {
      return new ApiError(404, 'GITHUB_REPOSITORY_NOT_FOUND', 'GitHub repository not found');
    }
    return new ApiError(
      502,
      'GITHUB_UNAVAILABLE',
      'GitHub could not complete the request. Try again shortly.',
    );
  }
  return error instanceof ApiError
    ? error
    : new ApiError(502, 'GITHUB_UNAVAILABLE', 'GitHub could not complete the request.');
}

export class GitHubService {
  private readonly client: GitHubRepositoryClient;
  private readonly oauthClient: GitHubOAuthClient;

  constructor(
    private readonly connection: DatabaseConnection,
    private readonly projectsService: ProjectsService,
    private readonly options: GitHubServiceOptions,
  ) {
    this.client = new GitHubRepositoryClient(options.apiBaseUrl);
    this.oauthClient = new GitHubOAuthClient(options.webBaseUrl);
  }

  async status(): Promise<GitHubConnectionStatus> {
    const stored = await this.storedConnection();
    const oauthConnection = isOAuthConnection(stored) ? stored : null;
    const connected = Boolean(oauthConnection && this.options.masterKey);
    return {
      connected,
      oauthConfigured: this.oauthConfigured,
      account: connected ? oauthConnection!.account : null,
      connectedAt: connected ? oauthConnection!.connectedAt : null,
    };
  }

  authorizationRequest(): { url: string; state: string } {
    const { clientId } = this.oauthConfiguration();
    const state = this.createAuthorizationState();
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: this.callbackUrl,
      scope: 'repo read:user',
      state,
    });
    return {
      url: `${this.options.webBaseUrl.replace(/\/+$/, '')}/login/oauth/authorize?${query}`,
      state,
    };
  }

  async completeAuthorization(code: string, state: string): Promise<GitHubConnectionStatus> {
    this.assertAuthorizationState(state);
    const { clientId, clientSecret } = this.oauthConfiguration();
    let token: string;
    let scopes: string[];
    let account: GitHubAccount;
    try {
      const exchange = await this.oauthClient.exchangeCode({
        clientId,
        clientSecret,
        code,
        redirectUri: this.callbackUrl,
      });
      token = exchange.accessToken;
      scopes = exchange.scopes;
      if (!scopes.includes('repo')) {
        throw new ApiError(
          403,
          'GITHUB_SCOPE_INSUFFICIENT',
          'GitHub repository access was not granted. Authorize the requested repository scope.',
        );
      }
      account = await this.client.account(token);
    } catch (error) {
      if (error instanceof GitHubOAuthError) {
        throw new ApiError(
          401,
          'GITHUB_OAUTH_FAILED',
          'GitHub could not complete the authorization. Start the connection again.',
        );
      }
      throw githubError(error);
    }

    const encrypted = encryptSecret(token, { masterKey: this.options.masterKey! });
    const db = productDatabase(this.connection);
    const previous = await this.storedConnection();
    const connectedAt = new Date().toISOString();

    await db.transaction(async (tx) => {
      const [secret] = await tx
        .insert(secrets)
        .values({
          name: GITHUB_SECRET_NAME,
          scope: 'global',
          description: `GitHub OAuth connection for @${account.login}`,
          encryptedValue: encrypted.ciphertext,
          nonce: encrypted.nonce,
          authTag: encrypted.authTag,
          keyVersion: encrypted.keyVersion,
        })
        .returning({ id: secrets.id });
      if (!secret) throw new ApiError(500, 'INTERNAL_ERROR', 'GitHub secret insert failed');

      const value: StoredGitHubConnection = {
        secretId: secret.id,
        account,
        connectedAt,
        authType: 'oauth',
        scopes,
      };
      await tx
        .insert(systemSettings)
        .values({
          key: GITHUB_SETTING_KEY,
          value,
          description: 'Verified GitHub OAuth account used for repository access',
        })
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: {
            value,
            description: 'Verified GitHub OAuth account used for repository access',
            updatedAt: new Date(),
          },
        });

      // A reconnected account must restore clone/publish access for repositories
      // that were imported through the previous connection.
      await tx
        .update(projectSources)
        .set({ credentialSecretId: secret.id, updatedAt: new Date() })
        .where(eq(projectSources.type, 'github'));

      if (previous?.secretId && previous.secretId !== secret.id) {
        await tx.delete(secrets).where(eq(secrets.id, previous.secretId));
      }

      await insertOutboxEvent(tx, {
        aggregateType: 'integration',
        aggregateId: secret.id,
        eventType: 'github.connected',
        payload: { login: account.login },
      });
    });

    return {
      connected: true,
      oauthConfigured: true,
      account,
      connectedAt,
    };
  }

  validateAuthorizationState(state: string): void {
    this.assertAuthorizationState(state);
  }

  resultUrl(result: 'connected' | 'cancelled' | 'permissions' | 'error'): string {
    const url = new URL('/tasks/new', this.options.webUrl);
    url.searchParams.set('github', result);
    return url.toString();
  }

  async disconnect(): Promise<void> {
    const db = productDatabase(this.connection);
    const stored = await this.storedConnection();
    if (!stored) return;

    await db.transaction(async (tx) => {
      await tx.delete(systemSettings).where(eq(systemSettings.key, GITHUB_SETTING_KEY));
      await tx.delete(secrets).where(eq(secrets.id, stored.secretId));
      await insertOutboxEvent(tx, {
        aggregateType: 'integration',
        aggregateId: stored.secretId,
        eventType: 'github.disconnected',
        payload: { login: stored.account.login },
      });
    });
  }

  async repositories(query?: string) {
    const { token } = await this.credentials();
    try {
      const result = await this.client.repositories(token);
      const normalizedQuery = query?.trim().toLowerCase();
      const items = normalizedQuery
        ? result.items.filter(
            (repository) =>
              repository.fullName.toLowerCase().includes(normalizedQuery) ||
              repository.description?.toLowerCase().includes(normalizedQuery),
          )
        : result.items;
      return { items, truncated: result.truncated };
    } catch (error) {
      throw githubError(error);
    }
  }

  async importRepository(fullName: string) {
    const [owner, repo, ...extra] = fullName.split('/');
    if (!owner || !repo || extra.length > 0) {
      throw new ApiError(
        400,
        'VALIDATION_ERROR',
        'GitHub repository must use the owner/repository format.',
      );
    }

    const { token, stored } = await this.credentials();
    let repository: GitHubRepositorySummary;
    try {
      repository = await this.client.repository(token, owner, repo);
    } catch (error) {
      throw githubError(error);
    }

    const existing = await this.projectForRemote(repository.cloneUrl);
    if (existing) {
      const db = productDatabase(this.connection);
      await db
        .update(projectSources)
        .set({ credentialSecretId: stored.secretId, updatedAt: new Date() })
        .where(
          and(
            eq(projectSources.projectId, existing.id),
            eq(projectSources.remoteUrl, repository.cloneUrl),
          ),
        );
      return { project: existing, imported: false };
    }

    const slug = await this.availableSlug(repository);
    try {
      const project = await this.projectsService.create({
        name: repository.fullName,
        slug,
        description: repository.description,
        defaultBranch: repository.defaultBranch,
        settings: {
          github: {
            id: repository.id,
            fullName: repository.fullName,
            htmlUrl: repository.htmlUrl,
            private: repository.private,
          },
        },
        source: {
          type: 'github',
          remoteUrl: repository.cloneUrl,
          defaultBranch: repository.defaultBranch,
          credentialSecretId: stored.secretId,
          config: {
            githubId: repository.id,
            fullName: repository.fullName,
            htmlUrl: repository.htmlUrl,
            private: repository.private,
          },
        },
      });
      return { project, imported: true };
    } catch (error) {
      // If two import requests race, return the repository that won.
      const racedProject = await this.projectForRemote(repository.cloneUrl);
      if (racedProject) return { project: racedProject, imported: false };
      throw error;
    }
  }

  private async storedConnection(): Promise<StoredGitHubConnection | null> {
    const db = productDatabase(this.connection);
    const [setting] = await db
      .select({ value: systemSettings.value })
      .from(systemSettings)
      .where(eq(systemSettings.key, GITHUB_SETTING_KEY))
      .limit(1);
    return isStoredConnection(setting?.value) ? setting.value : null;
  }

  private async credentials(): Promise<{ token: string; stored: StoredGitHubConnection }> {
    if (!this.options.masterKey) {
      throw new ApiError(
        503,
        'SECRETS_UNAVAILABLE',
        'Configure VORA_MASTER_KEY before using GitHub.',
      );
    }
    const stored = await this.storedConnection();
    if (!isOAuthConnection(stored)) {
      throw new ApiError(
        409,
        'GITHUB_NOT_CONNECTED',
        'Connect GitHub with OAuth before choosing a repository.',
      );
    }
    const db = productDatabase(this.connection);
    const [secret] = await db
      .select()
      .from(secrets)
      .where(eq(secrets.id, stored.secretId))
      .limit(1);
    if (!secret) {
      throw new ApiError(
        409,
        'GITHUB_CONNECTION_INVALID',
        'The GitHub connection is incomplete. Reconnect GitHub.',
      );
    }
    return {
      stored,
      token: decryptSecret(
        {
          algorithm: 'aes-256-gcm',
          ciphertext: secret.encryptedValue,
          nonce: secret.nonce,
          authTag: secret.authTag,
          keyVersion: secret.keyVersion,
        },
        { masterKey: this.options.masterKey },
      ),
    };
  }

  private get oauthConfigured(): boolean {
    return Boolean(this.options.masterKey && this.options.clientId && this.options.clientSecret);
  }

  private get callbackUrl(): string {
    return (
      this.options.callbackUrl ??
      new URL('/api/v1/integrations/github/oauth/callback', this.options.webUrl).toString()
    );
  }

  private oauthConfiguration(): { clientId: string; clientSecret: string } {
    if (!this.options.masterKey) {
      throw new ApiError(
        503,
        'SECRETS_UNAVAILABLE',
        'Configure VORA_MASTER_KEY before connecting GitHub.',
      );
    }
    if (!this.options.clientId || !this.options.clientSecret) {
      throw new ApiError(
        503,
        'GITHUB_OAUTH_NOT_CONFIGURED',
        'Configure the GitHub OAuth client ID and client secret before connecting GitHub.',
      );
    }
    return {
      clientId: this.options.clientId,
      clientSecret: this.options.clientSecret,
    };
  }

  private createAuthorizationState(): string {
    const { clientSecret } = this.oauthConfiguration();
    const payload = Buffer.from(
      JSON.stringify({
        issuedAt: Date.now(),
        nonce: randomBytes(24).toString('base64url'),
      }),
    ).toString('base64url');
    const signature = createHmac('sha256', clientSecret).update(payload).digest('base64url');
    return `${payload}.${signature}`;
  }

  private assertAuthorizationState(state: string): void {
    const { clientSecret } = this.oauthConfiguration();
    const [payload, signature, extra] = state.split('.');
    if (!payload || !signature || extra) {
      throw new ApiError(400, 'GITHUB_OAUTH_STATE_INVALID', 'GitHub authorization expired.');
    }
    const expected = createHmac('sha256', clientSecret).update(payload).digest();
    let supplied: Buffer;
    try {
      supplied = Buffer.from(signature, 'base64url');
    } catch {
      throw new ApiError(400, 'GITHUB_OAUTH_STATE_INVALID', 'GitHub authorization expired.');
    }
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      throw new ApiError(400, 'GITHUB_OAUTH_STATE_INVALID', 'GitHub authorization expired.');
    }

    let issuedAt: unknown;
    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
        issuedAt?: unknown;
      };
      issuedAt = parsed.issuedAt;
    } catch {
      throw new ApiError(400, 'GITHUB_OAUTH_STATE_INVALID', 'GitHub authorization expired.');
    }
    const age = typeof issuedAt === 'number' ? Date.now() - issuedAt : Number.POSITIVE_INFINITY;
    if (age < -60_000 || age > OAUTH_STATE_TTL_MS) {
      throw new ApiError(400, 'GITHUB_OAUTH_STATE_INVALID', 'GitHub authorization expired.');
    }
  }

  private async projectForRemote(remoteUrl: string) {
    const db = productDatabase(this.connection);
    const [source] = await db
      .select({ projectId: projectSources.projectId })
      .from(projectSources)
      .where(eq(projectSources.remoteUrl, remoteUrl))
      .limit(1);
    return source ? this.projectsService.get(source.projectId) : null;
  }

  private async availableSlug(repository: GitHubRepositorySummary): Promise<string> {
    const db = productDatabase(this.connection);
    const base =
      repository.fullName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 110) || `github-${repository.id}`;
    for (const candidate of [base, `${base}-${repository.id}`]) {
      const [existing] = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.slug, candidate))
        .limit(1);
      if (!existing) return candidate;
    }
    return `${base.slice(0, 100)}-${repository.id}-${Date.now().toString(36)}`;
  }
}
