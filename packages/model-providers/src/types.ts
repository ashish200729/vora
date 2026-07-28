import type { ProviderType } from '@vora/shared-types';
import { z } from 'zod';

export const finishReasonSchema = z.enum([
  'stop',
  'length',
  'tool_calls',
  'content_filter',
  'cancelled',
  'error',
  'unknown',
]);
export type FinishReason = z.infer<typeof finishReasonSchema>;

export const providerErrorCategorySchema = z.enum([
  'invalid_credentials',
  'rate_limit',
  'timeout',
  'context_limit',
  'content_rejection',
  'model_not_found',
  'unsupported',
  'transient',
  'unknown',
]);
export type ProviderErrorCategory = z.infer<typeof providerErrorCategorySchema>;

export const modelUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative(),
  outputTokens: z.number().int().nonnegative(),
  cachedTokens: z.number().int().nonnegative().default(0),
  totalTokens: z.number().int().nonnegative(),
});
export type ModelUsage = z.infer<typeof modelUsageSchema>;

export interface ModelToolDefinition {
  name: string;
  description?: string;
  inputSchema: Record<string, unknown>;
}

export interface ModelToolCall {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export type ModelToolChoice =
  | 'auto'
  | 'none'
  | 'required'
  | {
      name: string;
    };

export interface ModelSystemMessage {
  role: 'system';
  content: string;
}

export interface ModelUserMessage {
  role: 'user';
  content: string;
}

export interface ModelAssistantMessage {
  role: 'assistant';
  content: string;
  toolCalls?: ModelToolCall[];
}

export interface ModelToolMessage {
  role: 'tool';
  content: string;
  toolCallId: string;
  name?: string;
}

export type ModelMessage =
  ModelSystemMessage | ModelUserMessage | ModelAssistantMessage | ModelToolMessage;

export interface ModelCompletionRequest {
  messages: ModelMessage[];
  model?: string;
  temperature?: number;
  maxTokens?: number;
  topP?: number;
  stop?: string[];
  tools?: ModelToolDefinition[];
  toolChoice?: ModelToolChoice;
  metadata?: Record<string, string>;
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ModelRequestOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export type ModelStreamEvent =
  | {
      type: 'text_delta';
      delta: string;
    }
  | {
      type: 'tool_call_delta';
      index: number;
      id?: string;
      name?: string;
      argumentsDelta: string;
    }
  | {
      type: 'tool_call';
      toolCall: ModelToolCall;
    }
  | {
      type: 'usage';
      usage: ModelUsage;
    }
  | {
      type: 'finish';
      finishReason: FinishReason;
      model?: string;
    };

export interface ModelCompletionResponse {
  content: string;
  message: ModelAssistantMessage;
  model: string;
  toolCalls: ModelToolCall[];
  usage?: ModelUsage;
  finishReason: FinishReason;
}

export interface ModelInfo {
  id: string;
  name?: string;
  createdAt?: string;
  contextWindow?: number;
  supportsTools?: boolean;
  metadata?: Record<string, unknown>;
}

export interface ConnectionTestResult {
  ok: boolean;
  message?: string;
}

export interface ModelProvider {
  readonly name: ProviderType;
  stream(
    request: ModelCompletionRequest,
    options?: ModelRequestOptions,
  ): AsyncIterable<ModelStreamEvent>;
  complete(request: ModelCompletionRequest): Promise<ModelCompletionResponse>;
  listModels?(): Promise<ModelInfo[]>;
  testConnection?(): Promise<ConnectionTestResult>;
}

export interface RetryPolicy {
  maxAttempts?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  maxRetryDurationMs?: number;
  jitter?: number;
}

export interface FallbackModelConfig {
  enabled: boolean;
  model: string;
}

export interface ProviderRuntimeConfig {
  defaultModel: string;
  timeoutMs?: number;
  retry?: RetryPolicy;
  fallback?: FallbackModelConfig;
}

export type FetchFunction = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
