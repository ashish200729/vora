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
  ProviderRuntimeConfig,
} from './types.js';

const anthropicEventSchema = z
  .object({
    type: z.string(),
    index: z.number().int().optional(),
    message: z
      .object({
        usage: z
          .object({
            input_tokens: z.number().int().nonnegative(),
            output_tokens: z.number().int().nonnegative().default(0),
            cache_read_input_tokens: z.number().int().nonnegative().optional(),
          })
          .optional(),
      })
      .optional(),
    content_block: z
      .object({
        type: z.string(),
        id: z.string().optional(),
        name: z.string().optional(),
      })
      .passthrough()
      .optional(),
    delta: z
      .object({
        type: z.string().optional(),
        text: z.string().optional(),
        partial_json: z.string().optional(),
        stop_reason: z.string().nullable().optional(),
      })
      .optional(),
    usage: z
      .object({
        input_tokens: z.number().int().nonnegative().optional(),
        output_tokens: z.number().int().nonnegative().optional(),
        cache_read_input_tokens: z.number().int().nonnegative().optional(),
      })
      .optional(),
  })
  .passthrough();

const anthropicModelsSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      display_name: z.string().optional(),
      created_at: z.string().optional(),
    }),
  ),
});

export interface AnthropicProviderConfig extends ProviderRuntimeConfig {
  apiKey: string;
  baseUrl?: string;
  anthropicVersion?: string;
  fetch?: FetchFunction;
}

interface AnthropicToolBuffer {
  id: string;
  name: string;
  arguments: string;
}

export class AnthropicProvider extends BaseModelProvider {
  readonly name = 'anthropic' as const;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly anthropicVersion: string;
  private readonly fetcher: FetchFunction;

  constructor(config: AnthropicProviderConfig) {
    super(config, [config.apiKey]);
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl ?? 'https://api.anthropic.com/v1').replace(/\/+$/, '');
    this.anthropicVersion = config.anthropicVersion ?? '2023-06-01';
    this.fetcher = config.fetch ?? defaultFetch;
  }

  protected async *streamAttempt(
    request: ModelCompletionRequest,
    signal: AbortSignal,
  ): AsyncIterable<ModelStreamEvent> {
    const response = await this.fetcher(`${this.baseUrl}/messages`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(this.requestBody(request)),
      signal,
    });
    await throwForResponse(response);

    const tools = new Map<number, AnthropicToolBuffer>();
    let inputTokens = 0;
    let outputTokens = 0;
    let cachedTokens = 0;
    let hasUsage = false;
    let finishReason: FinishReason = 'unknown';

    for await (const data of parseServerSentEvents(response)) {
      const event = anthropicEventSchema.parse(JSON.parse(data) as unknown);
      if (event.message?.usage !== undefined) {
        inputTokens = event.message.usage.input_tokens;
        outputTokens = event.message.usage.output_tokens;
        cachedTokens = event.message.usage.cache_read_input_tokens ?? 0;
        hasUsage = true;
      }
      if (
        event.type === 'content_block_start' &&
        event.index !== undefined &&
        event.content_block?.type === 'tool_use'
      ) {
        const tool = {
          id: event.content_block.id ?? `tool_${event.index}`,
          name: event.content_block.name ?? '',
          arguments: '',
        };
        tools.set(event.index, tool);
        yield {
          type: 'tool_call_delta',
          index: event.index,
          id: tool.id,
          name: tool.name,
          argumentsDelta: '',
        };
      }
      if (event.type === 'content_block_delta' && event.delta?.text !== undefined) {
        yield { type: 'text_delta', delta: event.delta.text };
      }
      if (
        event.type === 'content_block_delta' &&
        event.index !== undefined &&
        event.delta?.partial_json !== undefined
      ) {
        const tool = tools.get(event.index);
        if (tool !== undefined) tool.arguments += event.delta.partial_json;
        yield {
          type: 'tool_call_delta',
          index: event.index,
          argumentsDelta: event.delta.partial_json,
        };
      }
      if (event.usage !== undefined) {
        inputTokens = event.usage.input_tokens ?? inputTokens;
        outputTokens = event.usage.output_tokens ?? outputTokens;
        cachedTokens = event.usage.cache_read_input_tokens ?? cachedTokens;
        hasUsage = true;
      }
      if (event.delta?.stop_reason !== null && event.delta?.stop_reason !== undefined) {
        finishReason = mapAnthropicFinishReason(event.delta.stop_reason);
      }
    }

    for (const [, tool] of [...tools.entries()].sort(([a], [b]) => a - b)) {
      yield {
        type: 'tool_call',
        toolCall: {
          id: tool.id,
          name: tool.name,
          arguments: safeJsonParse(tool.arguments),
        },
      };
    }
    if (hasUsage) {
      yield {
        type: 'usage',
        usage: {
          inputTokens,
          outputTokens,
          cachedTokens,
          totalTokens: inputTokens + outputTokens,
        },
      };
    }
    yield { type: 'finish', finishReason };
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const response = await this.fetcher(`${this.baseUrl}/models`, {
        headers: this.headers(),
      });
      await throwForResponse(response);
      const parsed = anthropicModelsSchema.parse(await response.json());
      return parsed.data.map((model) => ({
        id: model.id,
        ...(model.display_name === undefined ? {} : { name: model.display_name }),
        ...(model.created_at === undefined ? {} : { createdAt: model.created_at }),
      }));
    } catch (error) {
      throw normalizeProviderError(error, this.name, [this.apiKey]);
    }
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      await this.listModels();
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        message: normalizeProviderError(error, this.name, [this.apiKey]).message,
      };
    }
  }

  private headers(): Record<string, string> {
    return {
      'content-type': 'application/json',
      'x-api-key': this.apiKey,
      'anthropic-version': this.anthropicVersion,
    };
  }

  private requestBody(request: ModelCompletionRequest): Record<string, unknown> {
    const system = request.messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n');
    return {
      model: request.model ?? this.runtime.defaultModel,
      messages: request.messages
        .filter((message) => message.role !== 'system')
        .map(toAnthropicMessage),
      max_tokens: request.maxTokens ?? 4_096,
      stream: true,
      ...(system.length === 0 ? {} : { system }),
      ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
      ...(request.topP === undefined ? {} : { top_p: request.topP }),
      ...(request.stop === undefined ? {} : { stop_sequences: request.stop }),
      ...(request.tools === undefined
        ? {}
        : {
            tools: request.tools.map((tool) => ({
              name: tool.name,
              ...(tool.description === undefined ? {} : { description: tool.description }),
              input_schema: tool.inputSchema,
            })),
          }),
      ...(request.toolChoice === undefined
        ? {}
        : {
            tool_choice:
              typeof request.toolChoice === 'string'
                ? { type: request.toolChoice === 'required' ? 'any' : request.toolChoice }
                : { type: 'tool', name: request.toolChoice.name },
          }),
    };
  }
}

function toAnthropicMessage(message: Exclude<ModelMessage, { role: 'system' }>): {
  role: 'user' | 'assistant';
  content: unknown;
} {
  if (message.role === 'tool') {
    return {
      role: 'user',
      content: [
        {
          type: 'tool_result',
          tool_use_id: message.toolCallId,
          content: message.content,
        },
      ],
    };
  }
  if (message.role === 'assistant' && message.toolCalls !== undefined) {
    return {
      role: 'assistant',
      content: [
        ...(message.content.length === 0 ? [] : [{ type: 'text', text: message.content }]),
        ...message.toolCalls.map((call) => ({
          type: 'tool_use',
          id: call.id,
          name: call.name,
          input: call.arguments,
        })),
      ],
    };
  }
  return { role: message.role, content: message.content };
}

function mapAnthropicFinishReason(reason: string): FinishReason {
  if (reason === 'end_turn' || reason === 'stop_sequence') return 'stop';
  if (reason === 'max_tokens') return 'length';
  if (reason === 'tool_use') return 'tool_calls';
  if (reason === 'refusal') return 'content_filter';
  return 'unknown';
}
