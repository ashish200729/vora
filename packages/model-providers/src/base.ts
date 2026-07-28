import type { ProviderType } from '@vora/shared-types';
import { ModelProviderError, normalizeProviderError } from './errors.js';
import { createRequestSignal } from './http.js';
import { resolveRetryPolicy, retryDelayMs, shouldRetry, waitForRetry } from './retry.js';
import type {
  ModelCompletionRequest,
  ModelCompletionResponse,
  ModelProvider,
  ModelRequestOptions,
  ModelStreamEvent,
  ModelToolCall,
  ProviderRuntimeConfig,
} from './types.js';

const DEFAULT_TIMEOUT_MS = 60_000;

export abstract class BaseModelProvider implements ModelProvider {
  abstract readonly name: ProviderType;
  protected readonly runtime: ProviderRuntimeConfig;
  protected readonly secrets: readonly string[];

  protected constructor(runtime: ProviderRuntimeConfig, secrets: readonly string[] = []) {
    this.runtime = runtime;
    this.secrets = secrets;
  }

  protected abstract streamAttempt(
    request: ModelCompletionRequest,
    signal: AbortSignal,
  ): AsyncIterable<ModelStreamEvent>;

  async *stream(
    request: ModelCompletionRequest,
    options: ModelRequestOptions = {},
  ): AsyncIterable<ModelStreamEvent> {
    const primaryModel = request.model ?? this.runtime.defaultModel;
    const models = [primaryModel];
    if (this.runtime.fallback?.enabled === true && this.runtime.fallback.model !== primaryModel) {
      models.push(this.runtime.fallback.model);
    }

    const retryPolicy = resolveRetryPolicy(this.runtime.retry);
    let lastError: ModelProviderError | undefined;

    for (let modelIndex = 0; modelIndex < models.length; modelIndex += 1) {
      const model = models[modelIndex];
      if (model === undefined) continue;
      const retryStartedAt = Date.now();

      for (let attempt = 1; attempt <= retryPolicy.maxAttempts; attempt += 1) {
        let emitted = false;
        const timeoutMs = Math.max(
          1,
          options.timeoutMs ?? request.timeoutMs ?? this.runtime.timeoutMs ?? DEFAULT_TIMEOUT_MS,
        );
        const requestSignal = createRequestSignal([request.signal, options.signal], timeoutMs);
        try {
          const attemptRequest: ModelCompletionRequest = {
            ...request,
            model,
            signal: requestSignal.signal,
          };
          for await (const event of this.streamAttempt(attemptRequest, requestSignal.signal)) {
            emitted = true;
            if (event.type === 'finish') {
              yield { ...event, model: event.model ?? model };
            } else {
              yield event;
            }
          }
          return;
        } catch (error) {
          lastError = requestSignal.timedOut()
            ? new ModelProviderError('Model request timed out', {
                category: 'timeout',
                provider: this.name,
              })
            : normalizeProviderError(error, this.name, this.secrets);

          if (emitted) throw lastError;
          if (request.signal?.aborted === true || options.signal?.aborted === true) {
            throw new ModelProviderError('Model request was aborted', {
              category: 'unknown',
              provider: this.name,
              retryable: false,
              code: 'aborted',
            });
          }

          const elapsedMs = Date.now() - retryStartedAt;
          if (shouldRetry(lastError, attempt, elapsedMs, retryPolicy)) {
            const delay = retryDelayMs(attempt, retryPolicy, lastError.retryAfterMs);
            if (elapsedMs + delay <= retryPolicy.maxRetryDurationMs) {
              try {
                await waitForRetry(delay, requestSignal.signal);
              } catch {
                if (requestSignal.timedOut()) {
                  throw new ModelProviderError('Model request timed out', {
                    category: 'timeout',
                    provider: this.name,
                  });
                }
                throw new ModelProviderError('Model request was aborted', {
                  category: 'unknown',
                  provider: this.name,
                  retryable: false,
                  code: 'aborted',
                });
              }
              continue;
            }
          }
          break;
        } finally {
          requestSignal.cleanup();
        }
      }

      if (
        modelIndex === 0 &&
        models.length > 1 &&
        lastError !== undefined &&
        this.canUseFallback(lastError)
      ) {
        continue;
      }
      break;
    }

    throw (
      lastError ??
      new ModelProviderError('Model request failed', {
        category: 'unknown',
        provider: this.name,
      })
    );
  }

  async complete(request: ModelCompletionRequest): Promise<ModelCompletionResponse> {
    let content = '';
    let usage: ModelCompletionResponse['usage'];
    let finishReason: ModelCompletionResponse['finishReason'] = 'unknown';
    let model = request.model ?? this.runtime.defaultModel;
    const toolCalls: ModelToolCall[] = [];

    for await (const event of this.stream(request)) {
      if (event.type === 'text_delta') content += event.delta;
      if (event.type === 'tool_call') toolCalls.push(event.toolCall);
      if (event.type === 'usage') usage = event.usage;
      if (event.type === 'finish') {
        finishReason = event.finishReason;
        model = event.model ?? model;
      }
    }

    const message = {
      role: 'assistant' as const,
      content,
      ...(toolCalls.length > 0 ? { toolCalls } : {}),
    };
    return {
      content,
      message,
      model,
      toolCalls,
      ...(usage === undefined ? {} : { usage }),
      finishReason,
    };
  }

  private canUseFallback(error: ModelProviderError): boolean {
    return !(
      error.category === 'invalid_credentials' ||
      error.category === 'content_rejection' ||
      error.category === 'unsupported' ||
      error.code === 'aborted'
    );
  }
}
