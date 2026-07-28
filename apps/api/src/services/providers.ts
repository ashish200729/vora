import { isIP } from 'node:net';
import { desc, eq } from 'drizzle-orm';
import {
  decryptSecret,
  encryptSecret,
  providerConfigs,
  providerModels,
  secrets,
  type DatabaseConnection,
} from '@vora/database';
import {
  createModelProvider,
  type ModelProvider,
  type ModelProviderConfig,
} from '@vora/model-providers';
import type { ProviderType } from '@vora/shared-types';
import { productDatabase } from '../lib/database.js';
import { ApiError, notFound } from '../lib/errors.js';

export interface ProviderInput {
  name: string;
  providerType: ProviderType;
  baseUrl?: string | null;
  secretId?: string | null;
  /** Write-only. Creates or rotates the provider credential secret. Never returned. */
  apiKey?: string | null;
  enabled?: boolean;
  config?: Record<string, unknown>;
  /** After create/update, immediately fetch and upsert models from the provider. */
  discoverModels?: boolean;
}

export type ProviderPublic = typeof providerConfigs.$inferSelect & {
  hasApiKey: boolean;
  modelCount?: number;
};

function stringValue(config: Record<string, unknown>, key: string): string | undefined {
  const value = config[key];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Normalize OpenAI-compatible base URLs.
 * - Trims whitespace and trailing slashes
 * - Appends `/v1` when the URL has no path (common OpenAI-compatible gateways)
 * - Leaves explicit paths untouched (e.g. `/openai/v1`, `/v1beta`)
 */
export function normalizeProviderBaseUrl(raw: string, appendVersionPath = true): string {
  const trimmed = raw.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiError(400, 'VALIDATION_ERROR', 'baseUrl must be a valid URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ApiError(400, 'VALIDATION_ERROR', 'baseUrl must use http or https');
  }

  const path = parsed.pathname.replace(/\/+$/, '');
  if (appendVersionPath && (path === '' || path === '/')) {
    parsed.pathname = '/v1';
  } else {
    parsed.pathname = path || '/';
  }
  parsed.hash = '';
  return parsed.toString().replace(/\/+$/, '');
}

function isPrivateHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    host === 'localhost' ||
    host === 'metadata.google.internal' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    host === '0.0.0.0'
  ) {
    return true;
  }

  const ipVersion = isIP(host);
  if (!ipVersion) return false;

  if (ipVersion === 4) {
    const parts = host.split('.').map((part) => Number(part));
    const [a = 0, b = 0] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }

  // IPv6: loopback, link-local, unique-local
  return (
    host === '::1' ||
    host.startsWith('fc') ||
    host.startsWith('fd') ||
    host.startsWith('fe80:') ||
    host.startsWith('::ffff:127.') ||
    host.startsWith('::ffff:10.') ||
    host.startsWith('::ffff:192.168.')
  );
}

export function assertProviderBaseUrlAllowed(baseUrl: string, allowPrivate = false): void {
  const parsed = new URL(baseUrl);
  if (!allowPrivate && isPrivateHostname(parsed.hostname)) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      'Private or loopback provider URLs are blocked. Set VORA_ALLOW_PRIVATE_PROVIDER_URLS=true for local gateways.',
    );
  }
}

function publicProvider(
  row: typeof providerConfigs.$inferSelect,
  modelCount?: number,
): ProviderPublic {
  return {
    ...row,
    hasApiKey: Boolean(row.secretId),
    ...(modelCount === undefined ? {} : { modelCount }),
  };
}

export class ProvidersService {
  constructor(
    private readonly connection: DatabaseConnection,
    private readonly masterKey?: string,
    private readonly allowPrivateProviderUrls = false,
  ) {}

  async list(): Promise<ProviderPublic[]> {
    const db = productDatabase(this.connection);
    const rows = await db.select().from(providerConfigs).orderBy(desc(providerConfigs.updatedAt));
    const counts = await db
      .select({
        providerConfigId: providerModels.providerConfigId,
        id: providerModels.id,
      })
      .from(providerModels);
    const countByProvider = new Map<string, number>();
    for (const row of counts) {
      countByProvider.set(
        row.providerConfigId,
        (countByProvider.get(row.providerConfigId) ?? 0) + 1,
      );
    }
    return rows.map((row) => publicProvider(row, countByProvider.get(row.id) ?? 0));
  }

  async get(id: string): Promise<ProviderPublic> {
    const db = productDatabase(this.connection);
    const [provider] = await db
      .select()
      .from(providerConfigs)
      .where(eq(providerConfigs.id, id))
      .limit(1);
    if (!provider) throw notFound('PROVIDER_NOT_FOUND', 'Provider');
    const models = await db
      .select({ id: providerModels.id })
      .from(providerModels)
      .where(eq(providerModels.providerConfigId, id));
    return publicProvider(provider, models.length);
  }

  async create(input: ProviderInput): Promise<ProviderPublic> {
    this.validateInput(input, true);
    const db = productDatabase(this.connection);
    const baseUrl = input.baseUrl
      ? normalizeProviderBaseUrl(input.baseUrl, input.providerType === 'openai_compatible')
      : null;
    if (baseUrl) assertProviderBaseUrlAllowed(baseUrl, this.allowPrivateProviderUrls);

    const provider = await db.transaction(async (tx) => {
      let secretId = input.secretId ?? null;
      if (input.apiKey) {
        const encrypted = encryptSecret(input.apiKey, { masterKey: this.masterKey });
        const [secret] = await tx
          .insert(secrets)
          .values({
            name: `provider:${input.name}:api-key`,
            scope: 'provider',
            description: `API key for provider ${input.name}`,
            encryptedValue: encrypted.ciphertext,
            nonce: encrypted.nonce,
            authTag: encrypted.authTag,
            keyVersion: encrypted.keyVersion,
          })
          .returning();
        if (!secret) throw new ApiError(500, 'INTERNAL_ERROR', 'Failed to store provider API key');
        secretId = secret.id;
      }

      const [created] = await tx
        .insert(providerConfigs)
        .values({
          name: input.name,
          providerType: input.providerType,
          baseUrl,
          secretId,
          enabled: input.enabled ?? true,
          config: input.config ?? {},
        })
        .returning();
      if (!created) throw new ApiError(500, 'INTERNAL_ERROR', 'Provider insert returned no row');

      if (secretId) {
        await tx
          .update(secrets)
          .set({ scopeId: created.id, updatedAt: new Date() })
          .where(eq(secrets.id, secretId));
      }

      return created;
    });

    if (input.discoverModels !== false) {
      try {
        await this.models(provider.id);
      } catch {
        // Keep the provider even if discovery fails; the UI can retry.
      }
    }

    return this.get(provider.id);
  }

  async update(id: string, input: Partial<ProviderInput>): Promise<ProviderPublic> {
    const existing = await this.get(id);
    this.validateInput(
      {
        name: input.name ?? existing.name,
        providerType: input.providerType ?? existing.providerType,
        baseUrl: input.baseUrl === undefined ? existing.baseUrl : input.baseUrl,
        apiKey: input.apiKey,
        secretId: input.secretId,
      },
      false,
    );

    const db = productDatabase(this.connection);
    const baseUrl =
      input.baseUrl === undefined
        ? undefined
        : input.baseUrl === null
          ? null
          : normalizeProviderBaseUrl(
              input.baseUrl,
              (input.providerType ?? existing.providerType) === 'openai_compatible',
            );
    if (baseUrl) assertProviderBaseUrlAllowed(baseUrl, this.allowPrivateProviderUrls);

    await db.transaction(async (tx) => {
      let secretId = input.secretId;
      if (input.apiKey) {
        const encrypted = encryptSecret(input.apiKey, { masterKey: this.masterKey });
        if (existing.secretId) {
          await tx
            .update(secrets)
            .set({
              encryptedValue: encrypted.ciphertext,
              nonce: encrypted.nonce,
              authTag: encrypted.authTag,
              keyVersion: encrypted.keyVersion,
              updatedAt: new Date(),
            })
            .where(eq(secrets.id, existing.secretId));
          secretId = existing.secretId;
        } else {
          const [secret] = await tx
            .insert(secrets)
            .values({
              name: `provider:${input.name ?? existing.name}:api-key`,
              scope: 'provider',
              scopeId: id,
              description: `API key for provider ${input.name ?? existing.name}`,
              encryptedValue: encrypted.ciphertext,
              nonce: encrypted.nonce,
              authTag: encrypted.authTag,
              keyVersion: encrypted.keyVersion,
            })
            .returning();
          if (!secret)
            throw new ApiError(500, 'INTERNAL_ERROR', 'Failed to store provider API key');
          secretId = secret.id;
        }
      }

      const [updated] = await tx
        .update(providerConfigs)
        .set({
          name: input.name,
          providerType: input.providerType,
          baseUrl,
          secretId,
          enabled: input.enabled,
          config: input.config,
          updatedAt: new Date(),
        })
        .where(eq(providerConfigs.id, id))
        .returning();
      if (!updated) throw notFound('PROVIDER_NOT_FOUND', 'Provider');
    });

    if (input.discoverModels) {
      try {
        await this.models(id);
      } catch {
        // Discovery is best-effort on update.
      }
    }

    return this.get(id);
  }

  async remove(id: string): Promise<void> {
    const db = productDatabase(this.connection);
    const existing = await this.get(id);
    await db.transaction(async (tx) => {
      await tx.delete(providerConfigs).where(eq(providerConfigs.id, id));
      if (existing.secretId) {
        await tx.delete(secrets).where(eq(secrets.id, existing.secretId));
      }
    });
  }

  private validateInput(
    input: Pick<ProviderInput, 'name' | 'providerType' | 'baseUrl' | 'apiKey' | 'secretId'>,
    creating: boolean,
  ): void {
    if (input.providerType === 'openai_compatible') {
      if (!input.baseUrl) {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          'OpenAI-compatible providers require a base URL',
        );
      }
      if (creating && !input.apiKey && !input.secretId) {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          'Provide an apiKey (or secretId) for the OpenAI-compatible provider',
        );
      }
    }

    if (
      (input.providerType === 'openai' ||
        input.providerType === 'anthropic' ||
        input.providerType === 'google') &&
      creating &&
      !input.apiKey &&
      !input.secretId
    ) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'An API key is required for this provider type');
    }

    if (input.apiKey !== undefined && input.apiKey !== null && input.apiKey.trim() === '') {
      throw new ApiError(400, 'VALIDATION_ERROR', 'apiKey must not be empty');
    }
  }

  private async runtime(id: string): Promise<ModelProvider> {
    const db = productDatabase(this.connection);
    const provider = await this.get(id);
    const config =
      provider.config && typeof provider.config === 'object' && !Array.isArray(provider.config)
        ? (provider.config as Record<string, unknown>)
        : {};
    let apiKey: string | undefined;
    if (provider.secretId) {
      const [secret] = await db
        .select()
        .from(secrets)
        .where(eq(secrets.id, provider.secretId))
        .limit(1);
      if (!secret) throw notFound('SECRET_NOT_FOUND', 'Provider secret');
      apiKey = decryptSecret(
        {
          algorithm: 'aes-256-gcm',
          ciphertext: secret.encryptedValue,
          nonce: secret.nonce,
          authTag: secret.authTag,
          keyVersion: secret.keyVersion,
        },
        { masterKey: this.masterKey },
      );
    }
    const defaultModel = stringValue(config, 'defaultModel') ?? 'default';
    let runtimeConfig: ModelProviderConfig | undefined;
    switch (provider.providerType) {
      case 'openai':
      case 'anthropic':
      case 'google':
        if (!apiKey) {
          throw new ApiError(400, 'PROVIDER_ERROR', 'Provider API key is not configured');
        }
        runtimeConfig = {
          provider: provider.providerType,
          apiKey,
          baseUrl: provider.baseUrl ?? undefined,
          defaultModel,
        };
        break;
      case 'openai_compatible':
        if (!provider.baseUrl) {
          throw new ApiError(400, 'PROVIDER_ERROR', 'A base URL is required');
        }
        runtimeConfig = {
          provider: 'openai_compatible',
          apiKey,
          baseUrl: provider.baseUrl,
          defaultModel,
        };
        break;
      case 'ollama':
        runtimeConfig = {
          provider: 'ollama',
          baseUrl: provider.baseUrl ?? undefined,
          defaultModel,
        };
        break;
      case 'fake':
        runtimeConfig = { provider: 'fake', defaultModel };
        break;
    }
    if (!runtimeConfig) throw new ApiError(400, 'PROVIDER_ERROR', 'Unsupported provider type');
    return createModelProvider(runtimeConfig);
  }

  async test(id: string) {
    const provider = await this.runtime(id);
    return provider.testConnection
      ? provider.testConnection()
      : { ok: true, message: 'Provider does not expose a connection test' };
  }

  async cachedModels(id: string) {
    await this.get(id);
    const db = productDatabase(this.connection);
    return db
      .select()
      .from(providerModels)
      .where(eq(providerModels.providerConfigId, id))
      .orderBy(providerModels.displayName);
  }

  async models(id: string) {
    const db = productDatabase(this.connection);
    const runtime = await this.runtime(id);
    if (!runtime.listModels) {
      return this.cachedModels(id);
    }

    let external;
    try {
      external = await runtime.listModels();
    } catch (error) {
      throw new ApiError(
        502,
        'PROVIDER_ERROR',
        error instanceof Error
          ? `Failed to list models: ${error.message}`
          : 'Failed to list models from the provider',
      );
    }

    const seen = new Set<string>();
    for (const model of external) {
      seen.add(model.id);
      await db
        .insert(providerModels)
        .values({
          providerConfigId: id,
          modelId: model.id,
          displayName: model.name ?? model.id,
          contextWindow: model.contextWindow,
          capabilities: { supportsTools: model.supportsTools, ...model.metadata },
          enabled: true,
        })
        .onConflictDoUpdate({
          target: [providerModels.providerConfigId, providerModels.modelId],
          set: {
            displayName: model.name ?? model.id,
            contextWindow: model.contextWindow,
            capabilities: { supportsTools: model.supportsTools, ...model.metadata },
            enabled: true,
            updatedAt: new Date(),
          },
        });
    }

    // Disable models that disappeared from the upstream catalog, but keep history.
    const existing = await db
      .select()
      .from(providerModels)
      .where(eq(providerModels.providerConfigId, id));
    for (const model of existing) {
      if (!seen.has(model.modelId) && model.enabled) {
        await db
          .update(providerModels)
          .set({ enabled: false, updatedAt: new Date() })
          .where(eq(providerModels.id, model.id));
      }
    }

    return db
      .select()
      .from(providerModels)
      .where(eq(providerModels.providerConfigId, id))
      .orderBy(providerModels.displayName);
  }
}
