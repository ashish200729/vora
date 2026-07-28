import { z } from 'zod';
import { BaseModelProvider } from './base.js';
import { normalizeProviderError } from './errors.js';
import { defaultFetch, parseJsonLines, throwForResponse } from './http.js';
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

const ollamaChunkSchema = z.object({
  model: z.string().optional(),
  message: z
    .object({
      content: z.string().optional(),
      tool_calls: z
        .array(
          z.object({
            function: z.object({
              name: z.string(),
              arguments: z.record(z.unknown()).default({}),
            }),
          }),
        )
        .optional(),
    })
    .optional(),
  done: z.boolean().optional(),
  done_reason: z.string().optional(),
  prompt_eval_count: z.number().int().nonnegative().optional(),
  eval_count: z.number().int().nonnegative().optional(),
});

const ollamaModelsSchema = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      modified_at: z.string().optional(),
      details: z.record(z.unknown()).optional(),
    }),
  ),
});

export interface OllamaProviderConfig extends ProviderRuntimeConfig {
  baseUrl?: string;
  headers?: Record<string, string>;
  fetch?: FetchFunction;
}

export class OllamaProvider extends BaseModelProvider {
  readonly name = 'ollama' as const;
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;
  private readonly fetcher: FetchFunction;

  constructor(config: OllamaProviderConfig) {
    super(config);
    this.baseUrl = (config.baseUrl ?? 'http://localhost:11434').replace(/\/+$/, '');
    this.headers = config.headers ?? {};
    this.fetcher = config.fetch ?? defaultFetch;
  }

  protected async *streamAttempt(
    request: ModelCompletionRequest,
    signal: AbortSignal,
  ): AsyncIterable<ModelStreamEvent> {
    const response = await this.fetcher(`${this.baseUrl}/api/chat`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...this.headers },
      body: JSON.stringify(this.requestBody(request)),
      signal,
    });
    await throwForResponse(response);

    let finishReason: FinishReason = 'unknown';
    let inputTokens = 0;
    let outputTokens = 0;
    let hasUsage = false;
    let toolIndex = 0;

    for await (const raw of parseJsonLines(response)) {
      const chunk = ollamaChunkSchema.parse(raw);
      if (chunk.message?.content !== undefined && chunk.message.content.length > 0) {
        yield { type: 'text_delta', delta: chunk.message.content };
      }
      for (const call of chunk.message?.tool_calls ?? []) {
        const id = `ollama_call_${toolIndex}`;
        yield {
          type: 'tool_call_delta',
          index: toolIndex,
          id,
          name: call.function.name,
          argumentsDelta: JSON.stringify(call.function.arguments),
        };
        yield {
          type: 'tool_call',
          toolCall: {
            id,
            name: call.function.name,
            arguments: call.function.arguments,
          },
        };
        toolIndex += 1;
      }
      if (chunk.prompt_eval_count !== undefined || chunk.eval_count !== undefined) {
        inputTokens = chunk.prompt_eval_count ?? inputTokens;
        outputTokens = chunk.eval_count ?? outputTokens;
        hasUsage = true;
      }
      if (chunk.done === true) {
        finishReason =
          chunk.done_reason === 'length' ? 'length' : toolIndex > 0 ? 'tool_calls' : 'stop';
      }
    }

    if (hasUsage) {
      yield {
        type: 'usage',
        usage: {
          inputTokens,
          outputTokens,
          cachedTokens: 0,
          totalTokens: inputTokens + outputTokens,
        },
      };
    }
    yield { type: 'finish', finishReason };
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const response = await this.fetcher(`${this.baseUrl}/api/tags`, {
        headers: this.headers,
      });
      await throwForResponse(response);
      const parsed = ollamaModelsSchema.parse(await response.json());
      return parsed.models.map((model) => ({
        id: model.name,
        ...(model.modified_at === undefined ? {} : { createdAt: model.modified_at }),
        ...(model.details === undefined ? {} : { metadata: model.details }),
      }));
    } catch (error) {
      throw normalizeProviderError(error, this.name);
    }
  }

  async testConnection(): Promise<ConnectionTestResult> {
    try {
      await this.listModels();
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        message: normalizeProviderError(error, this.name).message,
      };
    }
  }

  private requestBody(request: ModelCompletionRequest): Record<string, unknown> {
    return {
      model: request.model ?? this.runtime.defaultModel,
      messages: request.messages.map(toOllamaMessage),
      stream: true,
      options: {
        ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
        ...(request.maxTokens === undefined ? {} : { num_predict: request.maxTokens }),
        ...(request.topP === undefined ? {} : { top_p: request.topP }),
        ...(request.stop === undefined ? {} : { stop: request.stop }),
      },
      ...(request.tools === undefined || request.toolChoice === 'none'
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
    };
  }
}

function toOllamaMessage(message: ModelMessage): Record<string, unknown> {
  if (message.role === 'assistant') {
    return {
      role: 'assistant',
      content: message.content,
      ...(message.toolCalls === undefined
        ? {}
        : {
            tool_calls: message.toolCalls.map((call) => ({
              function: { name: call.name, arguments: call.arguments },
            })),
          }),
    };
  }
  if (message.role === 'tool') {
    return {
      role: 'tool',
      content: message.content,
      ...(message.name === undefined ? {} : { tool_name: message.name }),
    };
  }
  return { role: message.role, content: message.content };
}
