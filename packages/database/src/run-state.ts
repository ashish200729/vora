import type { RunState } from '@vora/shared-types';
import { and, eq, sql, type SQL } from 'drizzle-orm';
import { runs } from './schema.js';

export const RUN_STATE_TRANSITIONS = {
  created: ['queued', 'cancelled'],
  queued: ['provisioning', 'cancel_requested', 'failed'],
  provisioning: ['cloning', 'failed', 'cancel_requested'],
  cloning: ['preparing', 'failed', 'cancel_requested'],
  preparing: ['analyzing', 'failed', 'cancel_requested'],
  analyzing: ['baseline', 'planning', 'failed', 'cancel_requested'],
  baseline: ['planning', 'failed', 'cancel_requested'],
  planning: ['executing', 'awaiting_input', 'failed', 'cancel_requested'],
  executing: ['verifying', 'awaiting_input', 'awaiting_approval', 'failed', 'cancel_requested'],
  verifying: ['awaiting_approval', 'publishing', 'completed', 'failed', 'cancel_requested'],
  awaiting_input: ['executing', 'cancelled', 'failed'],
  awaiting_approval: ['executing', 'publishing', 'cancelled', 'failed'],
  publishing: ['completed', 'failed', 'cancel_requested'],
  cancel_requested: ['cancelled', 'failed'],
  completed: [],
  failed: [],
  cancelled: [],
} as const satisfies Record<RunState, readonly RunState[]>;

export interface RunStateCasInput {
  runId: string;
  expectedState: RunState;
  expectedVersion: number;
  nextState: RunState;
}

export interface RunStateCasUpdate {
  state: RunState;
  stateVersion: SQL;
  updatedAt: Date;
}

export type RunStateCasResult<T> =
  { updated: true; value: T } | { updated: false; reason: 'state_or_version_conflict' };

export class InvalidRunStateTransitionError extends Error {
  readonly from: RunState;
  readonly to: RunState;

  constructor(from: RunState, to: RunState) {
    super(`Invalid run state transition: ${from} -> ${to}`);
    this.name = 'InvalidRunStateTransitionError';
    this.from = from;
    this.to = to;
  }
}

export function canTransition(from: RunState, to: RunState): boolean {
  return (RUN_STATE_TRANSITIONS[from] as readonly RunState[]).includes(to);
}

export function assertTransition(from: RunState, to: RunState): void {
  if (!canTransition(from, to)) {
    throw new InvalidRunStateTransitionError(from, to);
  }
}

export function createRunStateCas(
  input: RunStateCasInput,
  now = new Date(),
): { where: SQL; set: RunStateCasUpdate } {
  if (!Number.isSafeInteger(input.expectedVersion) || input.expectedVersion < 0) {
    throw new Error('Expected run state version must be a non-negative integer');
  }

  assertTransition(input.expectedState, input.nextState);

  return {
    where: and(
      eq(runs.id, input.runId),
      eq(runs.state, input.expectedState),
      eq(runs.stateVersion, input.expectedVersion),
    )!,
    set: {
      state: input.nextState,
      stateVersion: sql`${runs.stateVersion} + 1`,
      updatedAt: now,
    },
  };
}
