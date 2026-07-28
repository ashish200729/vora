import { describe, expect, it } from 'vitest';
import {
  FakeProvider,
  ModelProviderError,
  ProviderHttpError,
  normalizeProviderError,
  parseRetryAfter,
  resolveRetryPolicy,
  shouldRetry,
} from './index.js';

describe('FakeProvider', () => {
  it('streams deterministic text and scripted tool calls', async () => {
    const provider = new FakeProvider({
      responses: [
        {
          chunks: ['hello', ' world'],
          toolCalls: [
            {
              id: 'call-1',
              name: 'weather',
              arguments: { city: 'London' },
            },
          ],
        },
      ],
    });

    const response = await provider.complete({
      messages: [{ role: 'user', content: 'Check the weather' }],
      tools: [
        {
          name: 'weather',
          description: 'Get weather',
          inputSchema: {
            type: 'object',
            properties: { city: { type: 'string' } },
          },
        },
      ],
    });

    expect(response.content).toBe('hello world');
    expect(response.toolCalls).toEqual([
      {
        id: 'call-1',
        name: 'weather',
        arguments: { city: 'London' },
      },
    ]);
    expect(response.finishReason).toBe('tool_calls');
    expect(response.model).toBe('fake-model');
  });

  it('retries transient failures and does not retry credentials failures', async () => {
    const retrying = new FakeProvider({
      retry: {
        maxAttempts: 3,
        initialDelayMs: 0,
        jitter: 0,
      },
      responses: [
        { error: { message: 'temporary outage', category: 'transient' } },
        { text: 'recovered' },
      ],
    });

    await expect(
      retrying.complete({ messages: [{ role: 'user', content: 'hello' }] }),
    ).resolves.toMatchObject({ content: 'recovered' });
    expect(retrying.callCount).toBe(2);

    const invalid = new FakeProvider({
      retry: { maxAttempts: 10, initialDelayMs: 0 },
      responses: [
        {
          error: {
            message: 'bad key',
            category: 'invalid_credentials',
          },
        },
      ],
    });
    await expect(
      invalid.complete({ messages: [{ role: 'user', content: 'hello' }] }),
    ).rejects.toMatchObject({ category: 'invalid_credentials' });
    expect(invalid.callCount).toBe(1);
  });

  it('uses a fallback model only when explicitly enabled', async () => {
    const provider = new FakeProvider({
      fallback: { enabled: true, model: 'backup-model' },
      retry: { maxAttempts: 1 },
      responses: [
        { error: { message: 'primary unavailable', category: 'transient' } },
        { text: 'from fallback' },
      ],
    });

    const response = await provider.complete({
      model: 'primary-model',
      messages: [{ role: 'user', content: 'hello' }],
    });
    expect(response.model).toBe('backup-model');
    expect(response.content).toBe('from fallback');
  });
});

describe('error normalization', () => {
  it.each([
    [401, 'bad credentials', 'invalid_credentials'],
    [429, 'slow down', 'rate_limit'],
    [504, 'gateway timeout', 'timeout'],
    [400, 'maximum context token limit exceeded', 'context_limit'],
    [400, 'content blocked by safety policy', 'content_rejection'],
    [404, 'model not found', 'model_not_found'],
    [400, 'feature unsupported', 'unsupported'],
    [503, 'unavailable', 'transient'],
  ] as const)('maps HTTP %s to %s', (status, message, category) => {
    const normalized = normalizeProviderError(
      new ProviderHttpError(status, { error: { message } }),
      'openai',
    );
    expect(normalized.category).toBe(category);
  });

  it('redacts configured and recognizable secrets', () => {
    const secret = 'secret-value-123';
    const normalized = normalizeProviderError(
      new Error(`Request failed with ${secret} and Bearer sk-test-123456789`),
      'openai',
      [secret],
    );
    expect(normalized.message).not.toContain(secret);
    expect(normalized.message).not.toContain('sk-test');
    expect(normalized.message).toContain('[REDACTED]');
  });
});

describe('retry classification', () => {
  const policy = resolveRetryPolicy({
    maxAttempts: 3,
    maxRetryDurationMs: 1_000,
  });

  it('retries only retryable errors within attempt and duration limits', () => {
    expect(
      shouldRetry(new ModelProviderError('limited', { category: 'rate_limit' }), 1, 10, policy),
    ).toBe(true);
    expect(
      shouldRetry(
        new ModelProviderError('bad key', { category: 'invalid_credentials' }),
        1,
        10,
        policy,
      ),
    ).toBe(false);
    expect(
      shouldRetry(new ModelProviderError('limited', { category: 'rate_limit' }), 3, 10, policy),
    ).toBe(false);
    expect(
      shouldRetry(new ModelProviderError('limited', { category: 'rate_limit' }), 1, 1_000, policy),
    ).toBe(false);
  });

  it('parses Retry-After seconds and HTTP dates', () => {
    expect(parseRetryAfter('2')).toBe(2_000);
    expect(parseRetryAfter('Thu, 01 Jan 1970 00:00:02 GMT', 1_000)).toBe(1_000);
  });
});
