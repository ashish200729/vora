import { RUN_STATES, type RunState } from '@vora/shared-types';
import { describe, expect, it } from 'vitest';
import {
  assertTransition,
  canTransition,
  InvalidRunStateTransitionError,
  RUN_STATE_TRANSITIONS,
} from './run-state.js';

const expectedTransitions = {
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

describe('run state transitions', () => {
  it('contains exactly the specified transition graph', () => {
    expect(RUN_STATE_TRANSITIONS).toEqual(expectedTransitions);
  });

  it('accepts every configured transition', () => {
    for (const from of RUN_STATES) {
      for (const to of expectedTransitions[from]) {
        expect(canTransition(from, to)).toBe(true);
        expect(() => assertTransition(from, to)).not.toThrow();
      }
    }
  });

  it('rejects all transitions not in the graph', () => {
    for (const from of RUN_STATES) {
      for (const to of RUN_STATES) {
        if (!(expectedTransitions[from] as readonly RunState[]).includes(to)) {
          expect(canTransition(from, to)).toBe(false);
        }
      }
    }

    expect(() => assertTransition('created', 'completed')).toThrow(InvalidRunStateTransitionError);
  });

  it.each(['completed', 'failed', 'cancelled'] as const)(
    'does not allow transitions out of terminal state %s',
    (state) => {
      for (const nextState of RUN_STATES) {
        expect(canTransition(state, nextState)).toBe(false);
      }
    },
  );
});
