import { z } from 'zod';

export const databaseEnvFields = {
  DATABASE_URL: z.string().optional(),
  DATA_DIR: z.string().default('./data'),
} as const;

export const databaseEnvSchema = z.object(databaseEnvFields);

export type DatabaseEnv = z.infer<typeof databaseEnvSchema>;
