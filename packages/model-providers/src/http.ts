import { ProviderHttpError } from './errors.js';
import { parseRetryAfter } from './retry.js';
import type { FetchFunction } from './types.js';

export const defaultFetch: FetchFunction = (input, init) => fetch(input, init);

export async function throwForResponse(response: Response): Promise<void> {
  if (response.ok) return;
  const text = await response.text();
  let body: unknown = text;
  if (text.length > 0) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = text;
    }
  }
  throw new ProviderHttpError(
    response.status,
    body,
    parseRetryAfter(response.headers.get('retry-after')),
  );
}

export async function* parseServerSentEvents(response: Response): AsyncIterable<string> {
  if (response.body === null) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      buffer += decoder.decode(result.value, { stream: true }).replace(/\r\n/g, '\n');
      let boundary = buffer.indexOf('\n\n');
      while (boundary >= 0) {
        const event = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = event
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        if (data.length > 0) yield data;
        boundary = buffer.indexOf('\n\n');
      }
    }
    buffer += decoder.decode();
    const data = buffer
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (data.length > 0) yield data;
  } finally {
    reader.releaseLock();
  }
}

export async function* parseJsonLines(response: Response): AsyncIterable<unknown> {
  if (response.body === null) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const result = await reader.read();
      if (result.done) break;
      buffer += decoder.decode(result.value, { stream: true });
      let boundary = buffer.indexOf('\n');
      while (boundary >= 0) {
        const line = buffer.slice(0, boundary).trim();
        buffer = buffer.slice(boundary + 1);
        if (line.length > 0) yield JSON.parse(line) as unknown;
        boundary = buffer.indexOf('\n');
      }
    }
    const line = `${buffer}${decoder.decode()}`.trim();
    if (line.length > 0) yield JSON.parse(line) as unknown;
  } finally {
    reader.releaseLock();
  }
}

export interface RequestSignal {
  signal: AbortSignal;
  cleanup(): void;
  timedOut(): boolean;
}

export function createRequestSignal(
  signals: readonly (AbortSignal | undefined)[],
  timeoutMs: number,
): RequestSignal {
  const controller = new AbortController();
  let didTimeOut = false;
  const listeners: Array<{ signal: AbortSignal; listener: () => void }> = [];
  const abortFrom = (signal: AbortSignal): void => {
    controller.abort(signal.reason);
  };

  for (const signal of signals) {
    if (signal === undefined) continue;
    if (signal.aborted) {
      abortFrom(signal);
      break;
    }
    const listener = (): void => abortFrom(signal);
    signal.addEventListener('abort', listener, { once: true });
    listeners.push({ signal, listener });
  }

  const timer = setTimeout(() => {
    didTimeOut = true;
    controller.abort(new DOMException('Model request timed out', 'TimeoutError'));
  }, timeoutMs);

  return {
    signal: controller.signal,
    cleanup(): void {
      clearTimeout(timer);
      for (const item of listeners) {
        item.signal.removeEventListener('abort', item.listener);
      }
    },
    timedOut: () => didTimeOut,
  };
}

export function safeJsonParse(value: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Preserve malformed provider arguments for callers without throwing away the call.
  }
  return { _raw: value };
}
