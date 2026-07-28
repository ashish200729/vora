import { pathToFileURL } from 'node:url';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { providerConfigs, providerModels, schema, systemSettings } from './schema.js';

const { Pool } = pg;
const FAKE_PROVIDER_ID = '00000000-0000-4000-8000-000000000001';
const FAKE_MODEL_ID = '00000000-0000-4000-8000-000000000002';

export interface SeedOptions {
  databaseUrl?: string;
  allowProduction?: boolean;
}

export async function seedDevelopmentDefaults(options: SeedOptions = {}): Promise<void> {
  const databaseUrl = options.databaseUrl ?? process.env.DATABASE_URL;

  if (!databaseUrl) {
    throw new Error('DATABASE_URL is required to seed the PostgreSQL database');
  }

  if (process.env.NODE_ENV === 'production' && !options.allowProduction) {
    throw new Error('Refusing to insert development seed data in production');
  }

  const pool = new Pool({ connectionString: databaseUrl });
  const db = drizzle(pool, { schema });

  try {
    await db.transaction(async (tx) => {
      await tx
        .insert(systemSettings)
        .values([
          {
            key: 'retention',
            value: {
              runEventsDays: 30,
              artifactsDays: 30,
            },
            description: 'Default retention periods for development',
          },
          {
            key: 'runner_limits',
            value: {
              maxConcurrentRuns: 2,
              runTimeoutSeconds: 3600,
            },
            description: 'Default local runner limits',
          },
        ])
        .onConflictDoUpdate({
          target: systemSettings.key,
          set: {
            updatedAt: sql`now()`,
          },
        });

      const [providerConfig] = await tx
        .insert(providerConfigs)
        .values({
          id: FAKE_PROVIDER_ID,
          name: 'Development Fake Provider',
          providerType: 'fake',
          enabled: true,
          config: {
            deterministic: true,
          },
        })
        .onConflictDoUpdate({
          target: providerConfigs.name,
          set: {
            enabled: true,
            config: {
              deterministic: true,
            },
            updatedAt: sql`now()`,
          },
        })
        .returning({ id: providerConfigs.id });

      if (!providerConfig) {
        throw new Error('Development provider seed returned no row');
      }

      await tx
        .insert(providerModels)
        .values({
          id: FAKE_MODEL_ID,
          providerConfigId: providerConfig.id,
          modelId: 'fake-v1',
          displayName: 'Fake Model',
          contextWindow: 128_000,
          maxOutputTokens: 16_384,
          capabilities: {
            text: true,
            tools: true,
          },
          isDefault: true,
          enabled: true,
        })
        .onConflictDoUpdate({
          target: [providerModels.providerConfigId, providerModels.modelId],
          set: {
            enabled: true,
            isDefault: true,
            updatedAt: sql`now()`,
          },
        });
    });
  } finally {
    await pool.end();
  }
}

const entrypoint = process.argv[1];
if (entrypoint && import.meta.url === pathToFileURL(entrypoint).href) {
  seedDevelopmentDefaults().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
