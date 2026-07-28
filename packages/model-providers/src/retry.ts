import { ModelProviderError, normalizeProviderError } from './errors.js';
import type { RetryPolicy } from './types.js';

export const DEFAULT_RETRY_POLICY: Required<RetryPolicy> = {
  maxAttempts: 3,
  initialDelayMs: 250,
  maxDelayMs: 5_000,
  maxRetryDurationMs: 30_000,
  jitter: 0.2,
};

export function resolveRetryPolicy(policy?: RetryPolicy): Required<RetryPolicy> {
  return {
    maxAttempts: Math.max(1, policy?.maxAttempts ?? DEFAULT_RETRY_POLICY.maxAttempts),
    initialDelayMs: Math.max(0, policy?.initialDelayMs ?? DEFAULT_RETRY_POLICY.initialDelayMs),
    maxDelayMs: Math.max(0, policy?.maxDelayMs ?? DEFAULT_RETRY_POLICY.maxDelayMs),
    maxRetryDurationMs: Math.max(
      0,
      policy?.maxRetryDurationMs ?? DEFAULT_RETRY_POLICY.maxRetryDurationMs,
    ),
    jitter: Math.min(1, Math.max(0, policy?.jitter ?? DEFAULT_RETRY_POLICY.jitter)),
  };
}

export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
  if (value === null) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1_000);
  }
  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) return undefined;
  return Math.max(0, timestamp - now);
}

export function retryDelayMs(
  attempt: number,
  policy: Required<RetryPolicy>,
  retryAfterMs?: number,
  random: () => number = Math.random,
): number {
  if (retryAfterMs !== undefined) {
    return Math.max(0, retryAfterMs);
  }
  const exponential = Math.min(
    policy.maxDelayMs,
    policy.initialDelayMs * 2 ** Math.max(0, attempt - 1),
  );
  const jitterRange = exponential * policy.jitter;
  return Math.max(0, Math.round(exponential - jitterRange + 2 * jitterRange * random()));
}

export function shouldRetry(
  error: unknown,
  attempt: number,
  elapsedMs: number,
  policy: Required<RetryPolicy>,
): boolean {
  const normalized = error instanceof ModelProviderError ? error : normalizeProviderError(error);
  return (
    normalized.retryable && attempt < policy.maxAttempts && elapsedMs < policy.maxRetryDurationMs
  );
}

export async function waitForRetry(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    throw signal.reason ?? new DOMException('Aborted', 'AbortError');
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
