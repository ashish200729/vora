import type { RiskLevel, RunState, VerificationOutcome } from '@vora/shared-types';

export type AgentPhase =
  | 'loading'
  | 'context'
  | 'sandbox'
  | 'baseline'
  | 'planning'
  | 'executing'
  | 'verifying'
  | 'evidence'
  | 'publishing'
  | 'paused'
  | 'terminal';

export type CheckpointReason =
  | 'phase_changed'
  | 'model_completed'
  | 'tool_started'
  | 'tool_completed'
  | 'tool_failed'
  | 'steering_received'
  | 'approval_requested'
  | 'limit_reached'
  | 'cancelled'
  | 'completed'
  | 'failed';

export interface LoopCounters {
  iterations: number;
  modelCalls: number;
  toolCalls: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  estimatedSpend: number;
  noProgressIterations: number;
}

export interface CheckpointToolCall {
  id: string;
  name: string;
  status: 'started' | 'completed' | 'failed' | 'approval_required';
  startedAt: string;
  completedAt?: string;
  error?: string;
}

export interface AgentCheckpoint {
  version: 1;
  runId: string;
  taskId: string;
  state: RunState;
  phase: AgentPhase;
  reason: CheckpointReason;
  counters: LoopCounters;
  context: {
    messageCount: number;
    estimatedTokens: number;
    compactedMessages: number;
  };
  sandboxId?: string;
  lastToolCall?: CheckpointToolCall;
  verification: VerificationOutcome;
  risk: RiskLevel;
  updatedAt: string;
}

export function createInitialCounters(): LoopCounters {
  return {
    iterations: 0,
    modelCalls: 0,
    toolCalls: 0,
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
    estimatedSpend: 0,
    noProgressIterations: 0,
  };
}
