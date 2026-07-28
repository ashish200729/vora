import { z } from 'zod';

export function createEnvSchema<T extends z.ZodRawShape>(shape: T) {
  return z.object(shape);
}

export function parseEnv<T extends z.ZodRawShape>(
  shape: T,
  env: Record<string, string | undefined> = process.env,
): z.infer<z.ZodObject<T>> {
  return createEnvSchema(shape).parse(env);
}

export const baseEnvSchema = createEnvSchema({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
});

export { databaseEnvFields, databaseEnvSchema, type DatabaseEnv } from './database.js';
export { loadEnvFile, loadRootEnv } from './load-env-file.js';
