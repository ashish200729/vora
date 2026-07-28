import pino from 'pino';

export interface LoggerOptions {
  level?: string;
  name?: string;
}

export function createLogger(options: LoggerOptions = {}) {
  const { level = process.env.LOG_LEVEL ?? 'info', name = 'vora' } = options;

  return pino({
    name,
    level,
  });
}

export type Logger = ReturnType<typeof createLogger>;

export const logger = createLogger();
