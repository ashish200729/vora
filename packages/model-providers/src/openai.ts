import type { ProviderType } from '@vora/shared-types';
import { z } from 'zod';
import { BaseModelProvider } from './base.js';
import { normalizeProviderError } from './errors.js';
import { defaultFetch, parseServerSentEvents, safeJsonParse, throwForResponse } from './http.js';
import type {
  ConnectionTestResult,
  FetchFunction,
  FinishReason,
  ModelCompletionRequest,
  ModelInfo,
  ModelMessage,
  ModelStreamEvent,
  ModelToolChoice,
  ProviderRuntimeConfig,
} from './types.js';

const openAIChunkSchema = z.object({
  model: z.string().optional(),
  choices: z
    .array(
      z.object({
        delta: z.object({
          content: z.string().nullable().optional(),
          tool_calls: z
            .array(
              z.object({
                index: z.number().int(),
                id: z.string().optional(),
                function: z
                  .object({
                    name: z.string().optional(),
                    arguments: z.string().optional(),
                  })
                  .optional(),
              }),
            )
            .optional(),
        }),
        finish_reason: z.string().nullable().optional(),
      }),
    )
    .default([]),
  usage: z
    .object({
      prompt_tokens: z.number().int().nonnegative(),
      completion_tokens: z.number().int().nonnegative(),
      total_tokens: z.number().int().nonnegative(),
      prompt_tokens_details: z
        .object({
          cached_tokens: z.number().int().nonnegative().optional(),
        })
        .optional(),
    })
    .nullable()
    .optional(),
});

const modelListSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      created: z.number().optional(),
    }),
  ),
});

export interface OpenAIProviderConfig extends ProviderRuntimeConfig {
  apiKey: string;
  baseUrl?: string;
  organization?: string;
  project?: string;
  fetch?: FetchFunction;
}

export interface OpenAICompatibleProviderConfig extends ProviderRuntimeConfig {
  baseUrl: string;
  apiKey?: string;
  headers?: Record<string, string>;
  fetch?: FetchFunction;
}

interface PendingToolCall {
  id: string;
  name: string;
  arguments: string;
}

class OpenAIChatProvider extends BaseModelProvider {
  readonly name: ProviderType;
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly headers: Record<string, string>;
  private readonly fetcher: FetchFunction;

  protected constructor(
    name: 'openai' | 'openai_compatible',
    config: ProviderRuntimeConfig & {
      baseUrl: string;
      apiKey?: string;
      headers?: Record<string, string>;
      fetch?: FetchFunction;
    },
  ) {
    super(config, config.apiKey === undefined ? [] : [config.apiKey]);
    this.name = name;
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.apiKey = config.apiKey;
    this.headers = config.headers ?? {};
    this.fetcher = config.fetch ?? defaultFetch;
  }

  protected async *streamAttempt(
    request: ModelCompletionRequest,
    signal: AbortSignal,
  ): AsyncIterable<ModelStreamEvent> {
    const response = await this.fetcher(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: this.requestHeaders(),
      body: JSON.stringify(this.requestBody(request)),
      signal,
    });
    await throwForResponse(response);

    const pending = new Map<number, PendingToolCall>();
    let finishReason: FinishReason = 'unknown';
    let usage: ModelStreamEvent | undefined;

    for await (const data of parseServerSentEvents(response)) {
      if (data === '[DONE]') break;
      const chunk = openAIChunkSchema.parse(JSON.parse(data) as unknown);
      if (chunk.usage !== null && chunk.usage !== undefined) {
        usage = {
          type: 'usage',
          usage: {
            inputTokens: chunk.usage.prompt_tokens,
            outputTokens: chunk.usage.completion_tokens,
            cachedTokens: chunk.usage.prompt_tokens_details?.cached_tokens ?? 0,
            totalTokens: chunk.usage.total_tokens,
          },
        };
      }
      for (const choice of chunk.choices) {
        if (choice.delta.content !== null && choice.delta.content !== undefined) {
          yield { type: 'text_delta', delta: choice.delta.content };
        }
        for (const call of choice.delta.tool_calls ?? []) {
          const current = pending.get(call.index) ?? {
            id: call.id ?? `call_${call.index}`,
            name: call.function?.name ?? '',
            arguments: '',
          };
          if (call.id !== undefined) current.id = call.id;
          if (call.function?.name !== undefined) current.name += call.function.name;
          const argumentsDelta = call.function?.arguments ?? '';
          current.arguments += argumentsDelta;
          pending.set(call.index, current);
          yield {
            type: 'tool_call_delta',
            index: call.index,
            ...(call.id === undefined ? {} : { id: call.id }),
            ...(call.function?.name === undefined ? {} : { name: call.function.name }),
            argumentsDelta,
          };
        }
        if (choice.finish_reason !== null && choice.finish_reason !== undefined) {
          finishReason = mapOpenAIFinishReason(choice.finish_reason);
        }
      }
    }

    for (const [, call] of [...pending.entries()].sort(([a], [b]) => a - b)) {
      yield {
        type: 'tool_call',
        toolCall: {
          id: call.id,
          name: call.name,
          arguments: safeJsonParse(call.arguments),
        },
      };
    }
    if (usage !== undefined) yield usage;
    yield { type: 'finish', finishReason };
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const response = await this.fetcher(`${this.baseUrl}/models`, {
        headers: this.requestHeaders(),
      });
      await throwForResponse(response);
      const parsed = modelListSchema.parse(await response.json());
      return parsed.data.map((model) => ({
        id: model.id,
        ...(model.created === undefined
          ? {}
          : { createdAt: new Date(model.created * 1_000).toISOString() }),
      }));
    } catch (error) {
      throw normalizeProviderError(
        error,
        this.name,
        this.apiKey === undefined ? [] : [this.apiKey],
      );
    }
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      await this.listModels();
      return { ok: true };
    } catch (error) {
      const normalized = normalizeProviderError(
        error,
        this.name,
        this.apiKey === undefined ? [] : [this.apiKey],
      );
      return { ok: false, message: normalized.message };
    }
  }

  private requestHeaders(): Record<string, string> {
    return {
      'content-type': 'application/json',
      ...(this.apiKey === undefined ? {} : { authorization: `Bearer ${this.apiKey}` }),
      ...this.headers,
    };
  }

  private requestBody(request: ModelCompletionRequest): Record<string, unknown> {
    return {
      model: request.model ?? this.runtime.defaultModel,
      messages: request.messages.map(toOpenAIMessage),
      stream: true,
      stream_options: { include_usage: true },
      ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
      ...(request.maxTokens === undefined ? {} : { max_tokens: request.maxTokens }),
      ...(request.topP === undefined ? {} : { top_p: request.topP }),
      ...(request.stop === undefined ? {} : { stop: request.stop }),
      ...(request.tools === undefined
        ? {}
        : {
            tools: request.tools.map((tool) => ({
              type: 'function',
              function: {
                name: tool.name,
                ...(tool.description === undefined ? {} : { description: tool.description }),
                parameters: tool.inputSchema,
              },
            })),
          }),
      ...(request.toolChoice === undefined
        ? {}
        : { tool_choice: toOpenAIToolChoice(request.toolChoice) }),
    };
  }
}

export class OpenAIProvider extends OpenAIChatProvider {
  constructor(config: OpenAIProviderConfig) {
    super('openai', {
      ...config,
      baseUrl: config.baseUrl ?? 'https://api.openai.com/v1',
      headers: {
        ...(config.organization === undefined
          ? {}
          : { 'openai-organization': config.organization }),
        ...(config.project === undefined ? {} : { 'openai-project': config.project }),
      },
    });
  }
}

export class OpenAICompatibleProvider extends OpenAIChatProvider {
  constructor(config: OpenAICompatibleProviderConfig) {
    super('openai_compatible', config);
  }
}

function toOpenAIMessage(message: ModelMessage): Record<string, unknown> {
  if (message.role === 'assistant') {
    return {
      role: 'assistant',
      content: message.content,
      ...(message.toolCalls === undefined
        ? {}
        : {
            tool_calls: message.toolCalls.map((call) => ({
              id: call.id,
              type: 'function',
              function: { name: call.name, arguments: JSON.stringify(call.arguments) },
            })),
          }),
    };
  }
  if (message.role === 'tool') {
    return {
      role: 'tool',
      content: message.content,
      tool_call_id: message.toolCallId,
    };
  }
  return { role: message.role, content: message.content };
}

function toOpenAIToolChoice(choice: ModelToolChoice): unknown {
  if (typeof choice === 'string') return choice;
  return { type: 'function', function: { name: choice.name } };
}

function mapOpenAIFinishReason(reason: string): FinishReason {
  if (reason === 'stop') return 'stop';
  if (reason === 'length') return 'length';
  if (reason === 'tool_calls' || reason === 'function_call') return 'tool_calls';
  if (reason === 'content_filter') return 'content_filter';
  return 'unknown';
}
