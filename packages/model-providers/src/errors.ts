import type { ProviderType } from '@vora/shared-types';
import type { ProviderErrorCategory } from './types.js';

const RETRYABLE_CATEGORIES: ReadonlySet<ProviderErrorCategory> = new Set([
  'rate_limit',
  'timeout',
  'transient',
]);

const SECRET_PATTERNS: RegExp[] = [
  /\bBearer\s+[^\s,;]+/gi,
  /\b(sk|key|token|api[_-]?key)[-_][A-Za-z0-9._-]{8,}\b/gi,
  /([?&](?:key|api_key|access_token)=)[^&\s]+/gi,
  /("(?:api[_-]?key|authorization|token)"\s*:\s*")[^"]+(")/gi,
];

export interface ModelProviderErrorOptions {
  category: ProviderErrorCategory;
  provider?: ProviderType;
  status?: number;
  retryAfterMs?: number;
  retryable?: boolean;
  code?: string;
}

export class ModelProviderError extends Error {
  readonly category: ProviderErrorCategory;
  readonly provider?: ProviderType;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly retryable: boolean;
  readonly code?: string;

  constructor(message: string, options: ModelProviderErrorOptions) {
    super(message);
    this.name = 'ModelProviderError';
    this.category = options.category;
    this.provider = options.provider;
    this.status = options.status;
    this.retryAfterMs = options.retryAfterMs;
    this.retryable = options.retryable ?? RETRYABLE_CATEGORIES.has(options.category);
    this.code = options.code;
  }
}

export class ProviderHttpError extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly retryAfterMs?: number;

  constructor(status: number, body: unknown, retryAfterMs?: number) {
    super(`Provider request failed with status ${status}`);
    this.name = 'ProviderHttpError';
    this.status = status;
    this.body = body;
    this.retryAfterMs = retryAfterMs;
  }
}

export function redactSecrets(message: string, secrets: readonly string[] = []): string {
  let redacted = message;
  for (const secret of secrets) {
    if (secret.length > 0) {
      redacted = redacted.split(secret).join('[REDACTED]');
    }
  }
  for (const pattern of SECRET_PATTERNS) {
    redacted = redacted.replace(
      pattern,
      (match, prefix: string | undefined, suffix: string | undefined) => {
        if (prefix !== undefined && suffix !== undefined) {
          return `${prefix}[REDACTED]${suffix}`;
        }
        if (prefix !== undefined && match.startsWith(prefix)) {
          return `${prefix}[REDACTED]`;
        }
        return '[REDACTED]';
      },
    );
  }
  return redacted;
}

function bodyMessage(body: unknown): string | undefined {
  if (typeof body === 'string') {
    return body;
  }
  if (typeof body !== 'object' || body === null) {
    return undefined;
  }
  const record = body as Record<string, unknown>;
  if (typeof record.message === 'string') {
    return record.message;
  }
  if (typeof record.error === 'string') {
    return record.error;
  }
  if (typeof record.error === 'object' && record.error !== null) {
    return bodyMessage(record.error);
  }
  try {
    return JSON.stringify(body);
  } catch {
    return undefined;
  }
}

function classifyStatus(status: number, message: string): ProviderErrorCategory {
  const lower = message.toLowerCase();
  if (status === 401 || status === 403) return 'invalid_credentials';
  if (status === 408 || status === 504) return 'timeout';
  if (status === 429) return 'rate_limit';
  if (status === 404) return 'model_not_found';
  if (status >= 500) return 'transient';
  if (/context|token limit|too many tokens|maximum.*tokens/.test(lower)) return 'context_limit';
  if (/content.*(filter|policy)|safety|blocked|moderation|rejected/.test(lower)) {
    return 'content_rejection';
  }
  if (/model.*(not found|does not exist|unknown)|unknown model/.test(lower)) {
    return 'model_not_found';
  }
  if (/unsupported|not supported|unimplemented/.test(lower)) return 'unsupported';
  return 'unknown';
}

export function normalizeProviderError(
  error: unknown,
  provider?: ProviderType,
  secrets: readonly string[] = [],
): ModelProviderError {
  if (error instanceof ModelProviderError) {
    return new ModelProviderError(redactSecrets(error.message, secrets), {
      category: error.category,
      provider: error.provider ?? provider,
      status: error.status,
      retryAfterMs: error.retryAfterMs,
      retryable: error.retryable,
      code: error.code,
    });
  }

  if (error instanceof ProviderHttpError) {
    const detail = bodyMessage(error.body);
    const message = detail ?? error.message;
    const category = classifyStatus(error.status, message);
    return new ModelProviderError(redactSecrets(message, secrets), {
      category,
      provider,
      status: error.status,
      retryAfterMs: error.retryAfterMs,
    });
  }

  if (error instanceof DOMException && error.name === 'AbortError') {
    return new ModelProviderError('Model request was aborted', {
      category: 'unknown',
      provider,
      retryable: false,
      code: 'aborted',
    });
  }

  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();
  const category: ProviderErrorCategory = /timed?\s*out|timeout/.test(lower)
    ? 'timeout'
    : /network|fetch failed|econnreset|econnrefused|socket|temporar/.test(lower)
      ? 'transient'
      : 'unknown';
  return new ModelProviderError(redactSecrets(message, secrets), {
    category,
    provider,
  });
}

export function isRetryableProviderError(error: unknown): boolean {
  return error instanceof ModelProviderError
    ? error.retryable
    : normalizeProviderError(error).retryable;
}
