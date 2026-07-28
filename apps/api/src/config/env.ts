import { z } from 'zod';
import { databaseEnvFields } from '@vora/config';

const optionalTrimmedString = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().trim().min(1).optional(),
);
const optionalUrl = z.preprocess(
  (value) => (typeof value === 'string' && value.trim() === '' ? undefined : value),
  z.string().url().optional(),
);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  REDIS_URL: z.string().optional(),
  VORA_INTERNAL_SERVICE_SECRET: z.string().min(16).optional(),
  VORA_MASTER_KEY: z.string().optional(),
  VORA_RUNNER_URL: z.string().url().optional(),
  VORA_WEB_URL: z.string().url().default('http://localhost:3000'),
  VORA_GITHUB_API_URL: z.string().url().default('https://api.github.com'),
  VORA_GITHUB_WEB_URL: z.string().url().default('https://github.com'),
  VORA_GITHUB_CLIENT_ID: optionalTrimmedString,
  VORA_GITHUB_CLIENT_SECRET: optionalTrimmedString,
  VORA_GITHUB_OAUTH_CALLBACK_URL: optionalUrl,
  API_BODY_LIMIT_BYTES: z.coerce
    .number()
    .int()
    .positive()
    .default(10 * 1024 * 1024),
  VORA_RUN_CONCURRENCY: z.coerce.number().int().positive().default(4),
  VORA_PROJECT_RUN_CONCURRENCY: z.coerce.number().int().positive().default(2),
  API_CORS_ORIGINS: z
    .string()
    .default('http://localhost:3000,http://127.0.0.1:3000')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    ),
  VORA_ALLOWED_LOCAL_ROOTS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((root) => root.trim())
        .filter(Boolean),
    ),
  VORA_ALLOW_PRIVATE_PROVIDER_URLS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),
  ...databaseEnvFields,
});

export type Env = z.infer<typeof envSchema>;

export function loadEnv(): Env {
  return envSchema.parse(process.env);
}
