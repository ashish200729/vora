import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAgentToolRegistry, type AgentToolRegistry } from '@vora/agent-tools';
import type { RunEvent } from '@vora/event-protocol';
import { FakeProvider, type FakeScriptedResponse } from '@vora/model-providers';
import type { SandboxManager } from '@vora/sandbox';
import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentLoop, type AgentPersistenceCallbacks, type AgentTask } from './loop.js';

const temporaryPaths: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryPaths.splice(0).map((path) => rm(path, { recursive: true, force: true })),
  );
});

async function workspace(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), 'vora-agent-core-'));
  temporaryPaths.push(path);
  return path;
}

function task(workspaceRoot: string, overrides: Partial<AgentTask> = {}): AgentTask {
  return {
    id: randomUUID(),
    goal: 'Complete the scripted task',
    mode: 'build',
    workspaceRoot,
    ...overrides,
  };
}

function call(
  id: string,
  name: string,
  argumentsValue: Record<string, unknown> = {},
): NonNullable<FakeScriptedResponse['toolCalls']>[number] {
  return { id, name, arguments: argumentsValue };
}

interface RegistryState {
  reads: number;
  writes: number;
  verifications: number;
}

function registry(state: RegistryState): AgentToolRegistry {
  const tools = createAgentToolRegistry();
  tools.register({
    name: 'read_context',
    description: 'Read deterministic context',
    permission: 'read',
    inputSchema: z.object({}),
    outputSchema: z.object({ content: z.string() }),
    defaultTimeoutMs: 1_000,
    mutatesState: false,
    mayRequireApproval: false,
    async execute() {
      state.reads += 1;
      return { content: 'context' };
    },
  });
  tools.register({
    name: 'write_change',
    description: 'Apply a deterministic change',
    permission: 'write',
    inputSchema: z.object({ path: z.string() }),
    outputSchema: z.object({ success: z.boolean() }),
    defaultTimeoutMs: 1_000,
    mutatesState: true,
    mayRequireApproval: false,
    async execute() {
      state.writes += 1;
      return { success: true };
    },
  });
  tools.register({
    name: 'run_tests',
    description: 'Run deterministic tests',
    permission: 'verification',
    inputSchema: z.object({}),
    outputSchema: z.object({ exitCode: z.number(), stdout: z.string() }),
    defaultTimeoutMs: 1_000,
    mutatesState: false,
    mayRequireApproval: false,
    async execute() {
      state.verifications += 1;
      return { exitCode: 0, stdout: 'all tests passed' };
    },
  });
  tools.register({
    name: 'failing_tool',
    description: 'Always fail',
    permission: 'write',
    inputSchema: z.object({}),
    outputSchema: z.unknown(),
    defaultTimeoutMs: 1_000,
    mutatesState: true,
    mayRequireApproval: false,
    async execute(): Promise<unknown> {
      throw new Error('scripted tool failure');
    },
  });
  tools.register({
    name: 'dangerous_command',
    description: 'Require explicit approval',
    permission: 'command',
    inputSchema: z.object({ command: z.string() }),
    outputSchema: z.object({ success: z.boolean() }),
    defaultTimeoutMs: 1_000,
    mutatesState: true,
    mayRequireApproval: true,
    async execute() {
      return { success: true };
    },
  });
  return tools;
}

function createLoop(input: {
  responses: FakeScriptedResponse[];
  tools: AgentToolRegistry;
  events?: RunEvent[];
  persistence?: AgentPersistenceCallbacks;
  sandboxClient?: SandboxManager;
  limits?: ConstructorParameters<typeof AgentLoop>[1];
}): { loop: AgentLoop; provider: FakeProvider } {
  const provider = new FakeProvider({
    responses: input.responses,
    repeatLast: true,
  });
  return {
    provider,
    loop: new AgentLoop(
      {
        modelProvider: provider,
        toolRegistry: input.tools,
        sandboxClient: input.sandboxClient,
        persistence: input.persistence,
        emitEvent: (event) => {
          input.events?.push(event);
        },
      },
      input.limits,
    ),
  };
}

function sandboxManager() {
  const destroySandbox = vi.fn(async () => undefined);
  const manager = {
    createSandbox: vi.fn(async () => ({
      id: 'sandbox-test',
      status: 'creating',
      workingDirectory: '.',
      isolation: 'container',
      lowerIsolation: false,
      labels: {},
    })),
    startSandbox: vi.fn(async () => ({
      id: 'sandbox-test',
      status: 'running',
      workingDirectory: '.',
      isolation: 'container',
      lowerIsolation: false,
      labels: {},
    })),
    copyFileIn: vi.fn(async () => undefined),
    destroySandbox,
  } as unknown as SandboxManager;
  return { manager, destroySandbox };
}

describe('AgentLoop', () => {
  it('completes an explore task without mutation or verification', async () => {
    const root = await workspace();
    const state = { reads: 0, writes: 0, verifications: 0 };
    const scriptedTask = task(root, { mode: 'explore' });
    const { loop, provider } = createLoop({
      tools: registry(state),
      responses: [
        { toolCalls: [call('read-1', 'read_context')] },
        { text: 'Repository exploration complete.', finishReason: 'stop' },
      ],
    });

    const result = await loop.run({
      runId: randomUUID(),
      taskId: scriptedTask.id,
      task: scriptedTask,
    });

    expect(result.status).toBe('completed');
    expect(result.verification).toBe('unverified');
    expect(state).toEqual({ reads: 1, writes: 0, verifications: 0 });
    expect(provider.callCount).toBe(2);
  });

  it('builds, verifies, checkpoints, and completes', async () => {
    const root = await workspace();
    const state = { reads: 0, writes: 0, verifications: 0 };
    const checkpoints: string[] = [];
    const transitions: string[] = [];
    const scriptedTask = task(root);
    const { loop } = createLoop({
      tools: registry(state),
      persistence: {
        saveCheckpoint: async (checkpoint) => {
          checkpoints.push(checkpoint.reason);
        },
        transitionState: async (_runId, from, to) => {
          transitions.push(`${from}->${to}`);
        },
      },
      responses: [
        {
          toolCalls: [
            call('write-1', 'write_change', { path: 'src/change.ts' }),
            call('verify-1', 'run_tests'),
          ],
        },
        { text: 'Implemented and verified.', finishReason: 'stop' },
      ],
    });

    const result = await loop.run({
      runId: randomUUID(),
      taskId: scriptedTask.id,
      task: scriptedTask,
    });

    expect(result.status).toBe('completed');
    expect(result.verification).toBe('verified');
    expect(result.evidence?.verification.checks).toHaveLength(1);
    expect(state.writes).toBe(1);
    expect(state.verifications).toBe(2);
    expect(checkpoints).toContain('tool_completed');
    expect(transitions).toContain('verifying->completed');
  });

  it('honors cancellation before making a model call', async () => {
    const root = await workspace();
    const state = { reads: 0, writes: 0, verifications: 0 };
    const scriptedTask = task(root);
    const { loop, provider } = createLoop({
      tools: registry(state),
      responses: [{ text: 'must not run' }],
      persistence: {
        isCancellationRequested: async () => true,
      },
    });

    const result = await loop.run({
      runId: randomUUID(),
      taskId: scriptedTask.id,
      task: scriptedTask,
    });

    expect(result.status).toBe('cancelled');
    expect(result.state).toBe('cancelled');
    expect(provider.callCount).toBe(0);
  });

  it('records a tool failure and terminates on no progress', async () => {
    const root = await workspace();
    const state = { reads: 0, writes: 0, verifications: 0 };
    const events: RunEvent[] = [];
    const saveToolCall = vi.fn<NonNullable<AgentPersistenceCallbacks['saveToolCall']>>();
    const scriptedTask = task(root);
    const { loop } = createLoop({
      tools: registry(state),
      events,
      persistence: { saveToolCall },
      limits: { noProgressLimit: 1 },
      responses: [{ toolCalls: [call('fail-1', 'failing_tool')] }],
    });

    const result = await loop.run({
      runId: randomUUID(),
      taskId: scriptedTask.id,
      task: scriptedTask,
    });

    expect(result.status).toBe('failed');
    expect(result.reason).toMatch(/No progress/);
    expect(events.some((event) => event.type === 'tool.failed')).toBe(true);
    expect(saveToolCall).toHaveBeenCalledWith(
      expect.objectContaining({
        toolName: 'failing_tool',
        status: 'failed',
        error: 'scripted tool failure',
      }),
    );
  });

  it('pauses before an approval-gated tool', async () => {
    const root = await workspace();
    const state = { reads: 0, writes: 0, verifications: 0 };
    const events: RunEvent[] = [];
    const scriptedTask = task(root);
    const { loop } = createLoop({
      tools: registry(state),
      events,
      responses: [
        {
          toolCalls: [call('danger-1', 'dangerous_command', { command: 'release' })],
        },
      ],
    });

    const result = await loop.run({
      runId: randomUUID(),
      taskId: scriptedTask.id,
      task: scriptedTask,
    });

    expect(result.status).toBe('awaiting_approval');
    expect(result.state).toBe('awaiting_approval');
    expect(events.some((event) => event.type === 'approval.requested')).toBe(true);
    expect(state.writes).toBe(0);
  });

  it('completes patch-only work without publishing', async () => {
    const root = await workspace();
    const state = { reads: 0, writes: 0, verifications: 0 };
    const publish = vi.fn<NonNullable<AgentPersistenceCallbacks['publish']>>();
    const scriptedTask = task(root, { patchOnly: true });
    const { loop } = createLoop({
      tools: registry(state),
      persistence: { publish },
      responses: [
        {
          toolCalls: [
            call('write-patch', 'write_change', { path: 'src/patch.ts' }),
            call('verify-patch', 'run_tests'),
          ],
        },
        { text: 'Patch is ready.', finishReason: 'stop' },
      ],
    });

    const result = await loop.run({
      runId: randomUUID(),
      taskId: scriptedTask.id,
      task: scriptedTask,
    });

    expect(result.status).toBe('completed');
    expect(result.evidence?.patchOnly).toBe(true);
    expect(result.publish).toBeUndefined();
    expect(publish).not.toHaveBeenCalled();
  });

  it('destroys an internally created sandbox after completion', async () => {
    const root = await workspace();
    const state = { reads: 0, writes: 0, verifications: 0 };
    const scriptedTask = task(root, { mode: 'explore' });
    const sandbox = sandboxManager();
    const { loop } = createLoop({
      tools: registry(state),
      sandboxClient: sandbox.manager,
      responses: [{ text: 'Complete.', finishReason: 'stop' }],
    });

    const result = await loop.run({
      runId: randomUUID(),
      taskId: scriptedTask.id,
      task: scriptedTask,
    });

    expect(result.status).toBe('completed');
    expect(sandbox.destroySandbox).toHaveBeenCalledWith('sandbox-test');
  });

  it('destroys an internally created sandbox when pausing for approval', async () => {
    const root = await workspace();
    const state = { reads: 0, writes: 0, verifications: 0 };
    const scriptedTask = task(root);
    const sandbox = sandboxManager();
    const { loop } = createLoop({
      tools: registry(state),
      sandboxClient: sandbox.manager,
      responses: [
        {
          toolCalls: [call('danger-cleanup', 'dangerous_command', { command: 'release' })],
        },
      ],
    });

    const result = await loop.run({
      runId: randomUUID(),
      taskId: scriptedTask.id,
      task: scriptedTask,
    });

    expect(result.status).toBe('awaiting_approval');
    expect(sandbox.destroySandbox).toHaveBeenCalledWith('sandbox-test');
  });
});
