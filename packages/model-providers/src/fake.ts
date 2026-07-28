import { BaseModelProvider } from './base.js';
import { ModelProviderError } from './errors.js';
import type {
  FinishReason,
  ModelCompletionRequest,
  ModelInfo,
  ModelStreamEvent,
  ModelToolCall,
  ModelUsage,
  ProviderErrorCategory,
  ProviderRuntimeConfig,
} from './types.js';

export interface FakeScriptedError {
  message: string;
  category: ProviderErrorCategory;
  status?: number;
  retryAfterMs?: number;
  retryable?: boolean;
}

export interface FakeScriptedResponse {
  text?: string;
  chunks?: string[];
  toolCalls?: ModelToolCall[];
  usage?: ModelUsage;
  finishReason?: FinishReason;
  model?: string;
  delayMs?: number;
  error?: FakeScriptedError;
}

export interface FakeProviderConfig extends Omit<ProviderRuntimeConfig, 'defaultModel'> {
  defaultModel?: string;
  responses?: FakeScriptedResponse[];
  repeatLast?: boolean;
}

export class FakeProvider extends BaseModelProvider {
  readonly name = 'fake' as const;
  private readonly responses: readonly FakeScriptedResponse[];
  private readonly repeatLast: boolean;
  private responseIndex = 0;
  private attempts = 0;

  constructor(config: FakeProviderConfig = {}) {
    super({
      ...config,
      defaultModel: config.defaultModel ?? 'fake-model',
    });
    this.responses = config.responses ?? [];
    this.repeatLast = config.repeatLast ?? true;
  }

  get callCount(): number {
    return this.attempts;
  }

  protected async *streamAttempt(
    request: ModelCompletionRequest,
    signal: AbortSignal,
  ): AsyncIterable<ModelStreamEvent> {
    this.attempts += 1;
    const scripted = this.nextResponse(request);
    if (scripted.delayMs !== undefined && scripted.delayMs > 0) {
      await abortableDelay(scripted.delayMs, signal);
    }
    if (scripted.error !== undefined) {
      throw new ModelProviderError(scripted.error.message, {
        category: scripted.error.category,
        provider: this.name,
        status: scripted.error.status,
        retryAfterMs: scripted.error.retryAfterMs,
        retryable: scripted.error.retryable,
      });
    }

    const chunks = scripted.chunks ?? (scripted.text === undefined ? [] : [scripted.text]);
    for (const chunk of chunks) {
      if (signal.aborted) throw signal.reason;
      yield { type: 'text_delta', delta: chunk };
    }
    for (const [index, toolCall] of (scripted.toolCalls ?? []).entries()) {
      yield {
        type: 'tool_call_delta',
        index,
        id: toolCall.id,
        name: toolCall.name,
        argumentsDelta: JSON.stringify(toolCall.arguments),
      };
      yield { type: 'tool_call', toolCall };
    }

    const text = chunks.join('');
    const usage =
      scripted.usage ??
      makeUsage(request.messages.map((message) => message.content).join(' '), text);
    yield { type: 'usage', usage };
    yield {
      type: 'finish',
      finishReason:
        scripted.finishReason ?? ((scripted.toolCalls?.length ?? 0) > 0 ? 'tool_calls' : 'stop'),
      model: scripted.model,
    };
  }

  async listModels(): Promise<ModelInfo[]> {
    return [
      { id: this.runtime.defaultModel, name: 'Deterministic fake model', supportsTools: true },
    ];
  }

  async testConnection(): Promise<{ ok: boolean; message?: string }> {
    return { ok: true };
  }

  private nextResponse(request: ModelCompletionRequest): FakeScriptedResponse {
    if (this.responses.length === 0) {
      const lastUser = [...request.messages].reverse().find((message) => message.role === 'user');
      return { text: lastUser?.content ?? '' };
    }
    const index = this.responseIndex;
    if (this.responseIndex < this.responses.length - 1 || !this.repeatLast) {
      this.responseIndex += 1;
    }
    return (
      this.responses[Math.min(index, this.responses.length - 1)] ?? {
        text: '',
      }
    );
  }
}

function makeUsage(input: string, output: string): ModelUsage {
  const inputTokens = approximateTokens(input);
  const outputTokens = approximateTokens(output);
  return {
    inputTokens,
    outputTokens,
    cachedTokens: 0,
    totalTokens: inputTokens + outputTokens,
  };
}

function approximateTokens(value: string): number {
  const trimmed = value.trim();
  return trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;
}

async function abortableDelay(delayMs: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw signal.reason;
  await new Promise<void>((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
