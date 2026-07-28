import type { RunState } from '@vora/shared-types';
import { describe, expect, it, vi } from 'vitest';
import { driveRunFlow, type RunFlowAgent, type RunFlowStore } from './run-processor.js';
import type { RunRecord } from './store.js';

describe('run execution cancellation', () => {
  it('checks cancellation before running the next agent step', async () => {
    let state: RunState = 'cancel_requested';
    const run = (): RunRecord => ({
      id: 'run-1',
      state,
      stateVersion: 2,
      taskId: 'task-1',
      projectId: 'project-1',
      providerModelId: null,
      mode: 'build',
      prompt: 'do work',
      title: 'do work',
      resultSummary: null,
    });
    const appendRunEvent = vi.fn(async () => undefined);
    const store: RunFlowStore = {
      getRun: async () => run(),
      transitionRun: async (_runId, expected, next) => {
        if (state !== expected) return null;
        state = next;
        return run();
      },
      completeRun: async () => undefined,
      appendRunEvent,
    };
    const agent: RunFlowAgent = {
      run: vi.fn(async (): Promise<'completed'> => 'completed'),
      summary: () => 'not run',
    };

    await expect(driveRunFlow(store, 'run-1', agent)).resolves.toBe('cancelled');
    expect(agent.run).not.toHaveBeenCalled();
    expect(appendRunEvent).toHaveBeenCalledWith('run-1', 'run.cancelled', { runId: 'run-1' });
  });

  it('persists the outer run pause when the agent requests approval', async () => {
    let state: RunState = 'executing';
    const run = (): RunRecord => ({
      id: 'run-2',
      state,
      stateVersion: 3,
      taskId: 'task-2',
      projectId: 'project-1',
      providerModelId: null,
      mode: 'build',
      prompt: 'ship risky work',
      title: 'ship risky work',
      resultSummary: null,
    });
    const store: RunFlowStore = {
      getRun: async () => run(),
      transitionRun: async (_runId, expected, next) => {
        if (state !== expected) return null;
        state = next;
        return run();
      },
      completeRun: async () => undefined,
      appendRunEvent: async () => undefined,
    };
    const agent: RunFlowAgent = {
      run: vi.fn(async (): Promise<'awaiting_approval'> => 'awaiting_approval'),
      summary: () => 'approval required',
    };

    await expect(driveRunFlow(store, 'run-2', agent)).resolves.toBe('awaiting_approval');
    expect(state).toBe('awaiting_approval');
  });
});
