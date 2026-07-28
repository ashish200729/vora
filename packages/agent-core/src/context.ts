import type { ModelMessage } from '@vora/model-providers';

export interface ContextBudget {
  maxTokens: number;
  reserveOutputTokens: number;
  maxMessageTokens: number;
  preserveRecentMessages: number;
}

export interface BoundedContext {
  messages: ModelMessage[];
  estimatedTokens: number;
  compactedMessages: number;
  wasCompacted: boolean;
}

export const DEFAULT_CONTEXT_BUDGET: ContextBudget = {
  maxTokens: 32_000,
  reserveOutputTokens: 4_000,
  maxMessageTokens: 8_000,
  preserveRecentMessages: 12,
};

export function estimateTextTokens(value: string): number {
  if (value.length === 0) return 0;
  return Math.ceil(value.length / 4);
}

export function estimateMessageTokens(message: ModelMessage): number {
  const toolTokens =
    message.role === 'assistant'
      ? (message.toolCalls ?? []).reduce(
          (total, call) =>
            total +
            estimateTextTokens(call.name) +
            estimateTextTokens(JSON.stringify(call.arguments)),
          0,
        )
      : 0;
  return 4 + estimateTextTokens(message.content) + toolTokens;
}

export function estimateContextTokens(messages: readonly ModelMessage[]): number {
  return messages.reduce((total, message) => total + estimateMessageTokens(message), 0);
}

function truncateContent(content: string, maxTokens: number): string {
  if (estimateTextTokens(content) <= maxTokens) return content;
  const maxCharacters = Math.max(0, maxTokens * 4 - 32);
  return `${content.slice(0, maxCharacters)}\n[truncated]`;
}

function truncateMessage(message: ModelMessage, maxTokens: number): ModelMessage {
  const content = truncateContent(message.content, maxTokens);
  switch (message.role) {
    case 'system':
      return { role: 'system', content };
    case 'user':
      return { role: 'user', content };
    case 'assistant':
      return { role: 'assistant', content, toolCalls: message.toolCalls };
    case 'tool':
      return {
        role: 'tool',
        content,
        toolCallId: message.toolCallId,
        name: message.name,
      };
  }
}

function summarizeDropped(messages: readonly ModelMessage[]): ModelMessage {
  const lines = messages.map((message) => {
    const label =
      message.role === 'tool' ? `tool:${message.name ?? message.toolCallId}` : message.role;
    const content = message.content.replace(/\s+/g, ' ').trim();
    return `- ${label}: ${content.slice(0, 240)}${content.length > 240 ? '…' : ''}`;
  });
  return {
    role: 'system',
    content: `Deterministic context compaction of earlier messages:\n${lines.join('\n')}`,
  };
}

/**
 * Bounds model context without a second model call. System instructions and the
 * latest interaction are retained; older entries become a deterministic summary.
 */
export function buildBoundedContext(
  input: readonly ModelMessage[],
  budget: Partial<ContextBudget> = {},
): BoundedContext {
  const config = { ...DEFAULT_CONTEXT_BUDGET, ...budget };
  const available = Math.max(256, config.maxTokens - config.reserveOutputTokens);
  const normalized = input.map((message) => truncateMessage(message, config.maxMessageTokens));
  const initialTokens = estimateContextTokens(normalized);
  if (initialTokens <= available) {
    return {
      messages: normalized,
      estimatedTokens: initialTokens,
      compactedMessages: 0,
      wasCompacted: false,
    };
  }

  const leadingSystem = normalized.filter((message) => message.role === 'system').slice(0, 2);
  const recentCount = Math.max(1, config.preserveRecentMessages);
  const recent = normalized.slice(-recentCount);
  const retained = new Set([...leadingSystem, ...recent]);
  const dropped = normalized.filter((message) => !retained.has(message));
  const summary = truncateMessage(
    summarizeDropped(dropped),
    Math.max(256, Math.floor(available / 4)),
  );
  const leadingSet = new Set<ModelMessage>(leadingSystem);
  let messages = [
    ...leadingSystem,
    summary,
    ...recent.filter((message) => !leadingSet.has(message)),
  ];

  while (estimateContextTokens(messages) > available && messages.length > 2) {
    const removableIndex = messages.findIndex(
      (message, index) => index > leadingSystem.length && message !== messages.at(-1),
    );
    if (removableIndex < 0) break;
    messages.splice(removableIndex, 1);
  }

  if (estimateContextTokens(messages) > available) {
    messages = messages.map((message) =>
      truncateMessage(message, Math.max(64, Math.floor(available / messages.length))),
    );
  }

  return {
    messages,
    estimatedTokens: estimateContextTokens(messages),
    compactedMessages: dropped.length,
    wasCompacted: true,
  };
}
