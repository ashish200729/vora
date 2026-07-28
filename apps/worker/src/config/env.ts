import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  DATABASE_URL: z.string().min(1),
  DATA_DIR: z.string().default('.vora-data'),
  VORA_INTERNAL_SERVICE_SECRET: z.string().min(16),
  VORA_RUNNER_URL: z.string().url().default('http://127.0.0.1:4310'),
  VORA_MASTER_KEY: z.string().min(1),
  VORA_USE_FAKE_MODEL: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  VORA_WORKER_ID: z.string().default(() => `worker-${process.pid}`),
  VORA_RUN_CONCURRENCY: z.coerce.number().int().positive().default(2),
  VORA_INDEX_CONCURRENCY: z.coerce.number().int().positive().default(2),
  VORA_BUILD_CONCURRENCY: z.coerce.number().int().positive().default(1),
  VORA_ARTIFACT_CONCURRENCY: z.coerce.number().int().positive().default(2),
  VORA_LEASE_SECONDS: z.coerce.number().int().min(15).default(60),
  VORA_OUTBOX_POLL_MS: z.coerce.number().int().min(250).default(1_000),
  VORA_RECONCILE_MS: z.coerce.number().int().min(5_000).default(30_000),
  VORA_RUN_MAX_WALL_CLOCK_MS: z.coerce
    .number()
    .int()
    .positive()
    .default(15 * 60_000),
  VORA_MODEL_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  VORA_TOOL_TIMEOUT_MS: z.coerce.number().int().positive().default(120_000),
  OPENAI_API_KEY: z.string().optional(),
  OPENAI_MODEL: z.string().default('gpt-4o-mini'),
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default('claude-3-5-sonnet-latest'),
  GOOGLE_API_KEY: z.string().optional(),
  GOOGLE_MODEL: z.string().default('gemini-2.0-flash'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(): Env {
  return envSchema.parse(process.env);
}
