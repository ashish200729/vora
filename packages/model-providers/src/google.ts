import { z } from 'zod';
import { BaseModelProvider } from './base.js';
import { normalizeProviderError } from './errors.js';
import { defaultFetch, parseServerSentEvents, throwForResponse } from './http.js';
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

const googleChunkSchema = z.object({
  candidates: z
    .array(
      z.object({
        content: z
          .object({
            parts: z.array(
              z.object({
                text: z.string().optional(),
                functionCall: z
                  .object({
                    name: z.string(),
                    args: z.record(z.unknown()).default({}),
                  })
                  .optional(),
              }),
            ),
          })
          .optional(),
        finishReason: z.string().optional(),
      }),
    )
    .optional(),
  usageMetadata: z
    .object({
      promptTokenCount: z.number().int().nonnegative().optional(),
      candidatesTokenCount: z.number().int().nonnegative().optional(),
      totalTokenCount: z.number().int().nonnegative().optional(),
      cachedContentTokenCount: z.number().int().nonnegative().optional(),
    })
    .optional(),
});

const googleModelsSchema = z.object({
  models: z
    .array(
      z.object({
        name: z.string(),
        displayName: z.string().optional(),
        inputTokenLimit: z.number().int().positive().optional(),
        supportedGenerationMethods: z.array(z.string()).optional(),
      }),
    )
    .default([]),
});

export interface GoogleProviderConfig extends ProviderRuntimeConfig {
  apiKey: string;
  baseUrl?: string;
  fetch?: FetchFunction;
}

export class GoogleProvider extends BaseModelProvider {
  readonly name = 'google' as const;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly fetcher: FetchFunction;

  constructor(config: GoogleProviderConfig) {
    super(config, [config.apiKey]);
    this.apiKey = config.apiKey;
    this.baseUrl = (config.baseUrl ?? 'https://generativelanguage.googleapis.com/v1beta').replace(
      /\/+$/,
      '',
    );
    this.fetcher = config.fetch ?? defaultFetch;
  }

  protected async *streamAttempt(
    request: ModelCompletionRequest,
    signal: AbortSignal,
  ): AsyncIterable<ModelStreamEvent> {
    const model = (request.model ?? this.runtime.defaultModel).replace(/^models\//, '');
    const response = await this.fetcher(
      `${this.baseUrl}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
      {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify(this.requestBody(request)),
        signal,
      },
    );
    await throwForResponse(response);

    let finishReason: FinishReason = 'unknown';
    let usage: ModelStreamEvent | undefined;
    let toolIndex = 0;

    for await (const data of parseServerSentEvents(response)) {
      const chunk = googleChunkSchema.parse(JSON.parse(data) as unknown);
      for (const candidate of chunk.candidates ?? []) {
        for (const part of candidate.content?.parts ?? []) {
          if (part.text !== undefined) {
            yield { type: 'text_delta', delta: part.text };
          }
          if (part.functionCall !== undefined) {
            const id = `google_call_${toolIndex}`;
            yield {
              type: 'tool_call_delta',
              index: toolIndex,
              id,
              name: part.functionCall.name,
              argumentsDelta: JSON.stringify(part.functionCall.args),
            };
            yield {
              type: 'tool_call',
              toolCall: {
                id,
                name: part.functionCall.name,
                arguments: part.functionCall.args,
              },
            };
            toolIndex += 1;
          }
        }
        if (candidate.finishReason !== undefined) {
          finishReason = mapGoogleFinishReason(candidate.finishReason);
        }
      }
      if (chunk.usageMetadata !== undefined) {
        const inputTokens = chunk.usageMetadata.promptTokenCount ?? 0;
        const outputTokens = chunk.usageMetadata.candidatesTokenCount ?? 0;
        usage = {
          type: 'usage',
          usage: {
            inputTokens,
            outputTokens,
            cachedTokens: chunk.usageMetadata.cachedContentTokenCount ?? 0,
            totalTokens: chunk.usageMetadata.totalTokenCount ?? inputTokens + outputTokens,
          },
        };
      }
    }

    if (usage !== undefined) yield usage;
    yield { type: 'finish', finishReason };
  }

  async listModels(): Promise<ModelInfo[]> {
    try {
      const response = await this.fetcher(`${this.baseUrl}/models`, {
        headers: this.headers(),
      });
      await throwForResponse(response);
      const parsed = googleModelsSchema.parse(await response.json());
      return parsed.models.map((model) => ({
        id: model.name.replace(/^models\//, ''),
        ...(model.displayName === undefined ? {} : { name: model.displayName }),
        ...(model.inputTokenLimit === undefined ? {} : { contextWindow: model.inputTokenLimit }),
        supportsTools: model.supportedGenerationMethods?.includes('generateContent') ?? false,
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
      'x-goog-api-key': this.apiKey,
    };
  }

  private requestBody(request: ModelCompletionRequest): Record<string, unknown> {
    const system = request.messages
      .filter((message) => message.role === 'system')
      .map((message) => message.content)
      .join('\n\n');
    return {
      contents: request.messages
        .filter((message) => message.role !== 'system')
        .map(toGoogleContent),
      ...(system.length === 0 ? {} : { systemInstruction: { parts: [{ text: system }] } }),
      generationConfig: {
        ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
        ...(request.maxTokens === undefined ? {} : { maxOutputTokens: request.maxTokens }),
        ...(request.topP === undefined ? {} : { topP: request.topP }),
        ...(request.stop === undefined ? {} : { stopSequences: request.stop }),
      },
      ...(request.tools === undefined
        ? {}
        : {
            tools: [
              {
                functionDeclarations: request.tools.map((tool) => ({
                  name: tool.name,
                  ...(tool.description === undefined ? {} : { description: tool.description }),
                  parameters: tool.inputSchema,
                })),
              },
            ],
          }),
      ...(request.toolChoice === undefined
        ? {}
        : {
            toolConfig: {
              functionCallingConfig:
                typeof request.toolChoice === 'string'
                  ? {
                      mode:
                        request.toolChoice === 'none'
                          ? 'NONE'
                          : request.toolChoice === 'auto'
                            ? 'AUTO'
                            : 'ANY',
                    }
                  : { mode: 'ANY', allowedFunctionNames: [request.toolChoice.name] },
            },
          }),
    };
  }
}

function toGoogleContent(message: Exclude<ModelMessage, { role: 'system' }>): {
  role: 'user' | 'model';
  parts: unknown[];
} {
  if (message.role === 'assistant') {
    return {
      role: 'model',
      parts: [
        ...(message.content.length === 0 ? [] : [{ text: message.content }]),
        ...(message.toolCalls ?? []).map((call) => ({
          functionCall: { name: call.name, args: call.arguments },
        })),
      ],
    };
  }
  if (message.role === 'tool') {
    return {
      role: 'user',
      parts: [
        {
          functionResponse: {
            name: message.name ?? message.toolCallId,
            response: { content: message.content },
          },
        },
      ],
    };
  }
  return { role: 'user', parts: [{ text: message.content }] };
}

function mapGoogleFinishReason(reason: string): FinishReason {
  if (reason === 'STOP') return 'stop';
  if (reason === 'MAX_TOKENS') return 'length';
  if (
    reason === 'SAFETY' ||
    reason === 'RECITATION' ||
    reason === 'BLOCKLIST' ||
    reason === 'PROHIBITED_CONTENT' ||
    reason === 'SPII'
  ) {
    return 'content_filter';
  }
  return 'unknown';
}
