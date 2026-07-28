import { randomUUID } from 'node:crypto';
import {
  createDefaultToolset,
  type AgentTool,
  type AgentToolContext,
  type AgentToolRegistry,
} from '@vora/agent-tools';
import type { RunEvent } from '@vora/event-protocol';
import type { GitClient } from '@vora/git';
import type {
  FinishReason,
  ModelMessage,
  ModelProvider,
  ModelStreamEvent,
  ModelToolCall,
  ModelToolDefinition,
  ModelUsage,
} from '@vora/model-providers';
import type { SandboxManager } from '@vora/sandbox';
import {
  TASK_MODE_PERMISSIONS,
  type RiskLevel,
  type RunState,
  type TaskMode,
  type VerificationOutcome,
} from '@vora/shared-types';
import { z } from 'zod';
import { captureBaseline, type BaselineSnapshot } from './baseline.js';
import {
  createInitialCounters,
  type AgentCheckpoint,
  type AgentPhase,
  type CheckpointReason,
  type CheckpointToolCall,
  type LoopCounters,
} from './checkpoint.js';
import { evaluateCompletion, type CompletionDecision } from './completion.js';
import {
  buildBoundedContext,
  DEFAULT_CONTEXT_BUDGET,
  estimateTextTokens,
  type BoundedContext,
  type ContextBudget,
} from './context.js';
import {
  buildEvidenceManifest,
  hashEvidenceValue,
  type EvidenceManifest,
  type ToolEvidence,
} from './evidence.js';
import { assertAgentToolPermission, permittedTools, toolRequiresApproval } from './permissions.js';
import { assessRisk, summarizeUnifiedDiff, type RiskAssessment } from './risk.js';
import {
  evaluateVerification,
  verificationCheckFromToolResult,
  type VerificationCheck,
} from './verification.js';

const modelToolCallSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  arguments: z.record(z.unknown()),
});

const DEFAULT_LIMITS: AgentLoopLimits = {
  maxIterations: 24,
  maxWallClockMs: 15 * 60_000,
  maxModelCalls: 24,
  maxToolCalls: 100,
  maxTokens: 200_000,
  repeatedActionLimit: 3,
  noProgressLimit: 4,
  modelTimeoutMs: 120_000,
  toolTimeoutMs: 120_000,
  context: DEFAULT_CONTEXT_BUDGET,
};

export interface AgentTask {
  id: string;
  goal: string;
  mode: TaskMode;
  workspaceRoot: string;
  projectId?: string;
  projectContext?: string;
  model?: string;
  patchOnly?: boolean;
  allowNoChanges?: boolean;
  allowPartialVerification?: boolean;
  verificationOptional?: boolean;
  metadata?: Record<string, string>;
}

export interface SteeringMessage {
  id: string;
  content: string;
  createdAt?: string;
}

export interface AgentLoopLimits {
  maxIterations: number;
  maxWallClockMs: number;
  maxModelCalls: number;
  maxToolCalls: number;
  maxTokens: number;
  spendingLimit?: number;
  repeatedActionLimit: number;
  noProgressLimit: number;
  modelTimeoutMs: number;
  toolTimeoutMs: number;
  context: ContextBudget;
}

export interface PersistedAgentMessage {
  runId: string;
  taskId: string;
  role: ModelMessage['role'] | 'steering';
  content: string;
  toolCalls?: ModelToolCall[];
  createdAt: string;
}

export interface PersistedToolCall {
  runId: string;
  taskId: string;
  toolCallId: string;
  toolName: string;
  input: Record<string, unknown>;
  output?: unknown;
  error?: string;
  status: 'completed' | 'failed' | 'approval_required';
  durationMs: number;
  createdAt: string;
}

export interface ApprovalRequest {
  runId: string;
  taskId: string;
  action: string;
  reason: string;
  risk: RiskLevel;
  toolCall?: ModelToolCall;
  diffHash?: string;
}

export interface PublishResult {
  summary?: string;
  pullRequestUrl?: string;
  patchArtifactId?: string;
}

export interface AgentPersistenceCallbacks {
  loadTask?(taskId: string): Promise<AgentTask>;
  loadProjectContext?(task: AgentTask): Promise<string | undefined>;
  loadSteeringMessages?(runId: string, afterId?: string): Promise<SteeringMessage[]>;
  isCancellationRequested?(runId: string): Promise<boolean>;
  saveCheckpoint?(checkpoint: AgentCheckpoint): Promise<void>;
  saveMessage?(message: PersistedAgentMessage): Promise<void>;
  saveToolCall?(toolCall: PersistedToolCall): Promise<void>;
  transitionState?(runId: string, from: RunState, to: RunState, reason?: string): Promise<void>;
  resolveApproval?(request: ApprovalRequest): Promise<boolean | undefined>;
  saveEvidence?(manifest: EvidenceManifest): Promise<void>;
  publish?(manifest: EvidenceManifest): Promise<PublishResult>;
}

export interface PreparedSandbox {
  sandboxId: string;
  toolWorkspaceRoot?: string;
  workspaceSynchronized?: boolean;
}

export interface AgentLoopDependencies {
  modelProvider: ModelProvider;
  toolRegistry?: AgentToolRegistry;
  createToolset?(context: AgentToolContext): AgentToolRegistry;
  sandboxClient?: SandboxManager;
  gitClient?: GitClient;
  prepareSandbox?(task: AgentTask, runId: string, client: SandboxManager): Promise<PreparedSandbox>;
  syncWorkspaceToSandbox?(
    task: AgentTask,
    sandboxId: string,
    client: SandboxManager,
  ): Promise<void>;
  syncWorkspaceFromSandbox?(
    task: AgentTask,
    sandboxId: string,
    client: SandboxManager,
  ): Promise<void>;
  emitEvent?(event: RunEvent): Promise<void> | void;
  persistence?: AgentPersistenceCallbacks;
  estimateSpend?(usage: ModelUsage, model?: string): number;
  now?: () => Date;
  createId?: () => string;
}

export interface AgentLoopRunRequest {
  runId: string;
  taskId: string;
  task?: AgentTask;
  projectContext?: string;
  sandboxId?: string;
  signal?: AbortSignal;
}

export type AgentLoopStatus = 'completed' | 'awaiting_approval' | 'cancelled' | 'failed';

export interface AgentLoopResult {
  runId: string;
  taskId: string;
  status: AgentLoopStatus;
  state: RunState;
  reason: string;
  summary?: string;
  sandboxId?: string;
  counters: LoopCounters;
  verification: VerificationOutcome;
  risk: RiskAssessment;
  evidence?: EvidenceManifest;
  publish?: PublishResult;
}

interface StreamedTurn {
  content: string;
  toolCalls: ModelToolCall[];
  usage?: ModelUsage;
  finishReason: FinishReason;
  model?: string;
}

interface RuntimeState {
  task: AgentTask;
  runId: string;
  state: RunState;
  phase: AgentPhase;
  counters: LoopCounters;
  messages: ModelMessage[];
  bounded: BoundedContext;
  sandboxId?: string;
  toolWorkspaceRoot: string;
  baseline: BaselineSnapshot;
  verificationChecks: VerificationCheck[];
  verification: VerificationOutcome;
  risk: RiskAssessment;
  tools: ToolEvidence[];
  successfulToolCalls: number;
  successfulMutations: number;
  toolFailures: number;
  lastToolCall?: CheckpointToolCall;
  approvedActions: Set<string>;
  finalSummary: string;
  evidence?: EvidenceManifest;
}

class AgentLimitError extends Error {
  readonly code = 'LIMIT_REACHED';
}

class AgentCancelledError extends Error {
  readonly code = 'CANCELLED';
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbortError(error: unknown): boolean {
  return (
    error instanceof AgentCancelledError ||
    (error instanceof Error && (error.name === 'AbortError' || error.message === 'CANCELLED'))
  );
}

function schemaRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function zodSchemaToJsonSchema(schema: unknown): Record<string, unknown> {
  const schemaObject = schemaRecord(schema);
  const definition = schemaRecord(schemaObject?._def);
  const typeName = typeof definition?.typeName === 'string' ? definition.typeName : '';
  const description =
    typeof schemaObject?.description === 'string' ? schemaObject.description : undefined;
  let result: Record<string, unknown>;
  switch (typeName) {
    case 'ZodObject': {
      const shapeValue = definition?.shape;
      const shape =
        typeof shapeValue === 'function'
          ? schemaRecord(Reflect.apply(shapeValue, definition, []))
          : schemaRecord(shapeValue);
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      for (const [key, child] of Object.entries(shape ?? {})) {
        properties[key] = zodSchemaToJsonSchema(child);
        const childDefinition = schemaRecord(schemaRecord(child)?._def);
        if (
          childDefinition?.typeName !== 'ZodOptional' &&
          childDefinition?.typeName !== 'ZodDefault'
        ) {
          required.push(key);
        }
      }
      result = {
        type: 'object',
        properties,
        additionalProperties: false,
        ...(required.length > 0 ? { required } : {}),
      };
      break;
    }
    case 'ZodString':
      result = { type: 'string' };
      break;
    case 'ZodNumber':
      result = { type: 'number' };
      break;
    case 'ZodBoolean':
      result = { type: 'boolean' };
      break;
    case 'ZodArray':
      result = { type: 'array', items: zodSchemaToJsonSchema(definition?.type) };
      break;
    case 'ZodEnum': {
      const values = definition?.values;
      result = { type: 'string', ...(Array.isArray(values) ? { enum: values } : {}) };
      break;
    }
    case 'ZodLiteral':
      result = { const: definition?.value };
      break;
    case 'ZodRecord':
      result = {
        type: 'object',
        additionalProperties: zodSchemaToJsonSchema(definition?.valueType),
      };
      break;
    case 'ZodUnion': {
      const options = definition?.options;
      result = {
        anyOf: Array.isArray(options) ? options.map(zodSchemaToJsonSchema) : [{}],
      };
      break;
    }
    case 'ZodOptional':
    case 'ZodNullable':
    case 'ZodDefault':
    case 'ZodEffects':
      result = zodSchemaToJsonSchema(definition?.innerType ?? definition?.schema);
      break;
    default:
      result = {};
      break;
  }
  return description ? { ...result, description } : result;
}

function toolDefinition(tool: AgentTool): ModelToolDefinition {
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: zodSchemaToJsonSchema(tool.inputSchema),
  };
}

function safeSerialize(value: unknown, maxLength = 20_000): string {
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    serialized = String(value);
  }
  return serialized.length <= maxLength
    ? serialized
    : `${serialized.slice(0, maxLength)}…[truncated]`;
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, child]) => [key, stableValue(child)]),
  );
}

function actionSignature(call: ModelToolCall): string {
  return `${call.name}:${JSON.stringify(stableValue(call.arguments))}`;
}

function isVerificationTool(tool: AgentTool): boolean {
  return (
    tool.permission === 'verification' ||
    ['run_tests', 'run_typecheck', 'run_lint', 'run_build'].includes(tool.name)
  );
}

function isModelStopped(reason: FinishReason): boolean {
  return reason === 'stop';
}

function emptyBaseline(now: string): BaselineSnapshot {
  return { capturedAt: now, enabled: false, verificationChecks: [], errors: [] };
}

function verificationMatchesBaseline(
  check: VerificationCheck,
  baseline: BaselineSnapshot,
): boolean {
  if (check.passed) return false;
  const normalizedSummary = check.summary?.replace(/\s+/g, ' ').trim();
  return baseline.verificationChecks.some(
    (candidate) =>
      !candidate.passed &&
      candidate.name === check.name &&
      candidate.exitCode === check.exitCode &&
      candidate.summary?.replace(/\s+/g, ' ').trim() === normalizedSummary,
  );
}

function changedFileFromCall(
  tool: AgentTool,
  call: ModelToolCall,
): { path: string; changeType: 'created' | 'modified' | 'deleted' | 'renamed' } | undefined {
  if (!tool.mutatesState || tool.permission !== 'write') return undefined;
  const path = call.arguments.path;
  if (typeof path !== 'string') return undefined;
  if (tool.name === 'create_file') return { path, changeType: 'created' };
  if (tool.name === 'delete_file') return { path, changeType: 'deleted' };
  return { path, changeType: 'modified' };
}

function initialRisk(): RiskAssessment {
  return assessRisk({
    summary: { files: [], filesChanged: 0, linesAdded: 0, linesRemoved: 0 },
    verification: 'unverified',
  });
}

function systemPrompt(task: AgentTask, projectContext?: string): string {
  return [
    'You are operating inside the Vora custom agent loop.',
    `Task mode: ${task.mode}.`,
    'Use only the supplied tools. Tool inputs are schema validated and permissions are enforced by the runtime.',
    'Do not claim completion as a substitute for evidence. For mutating tasks, make the requested change and run an appropriate verification tool.',
    'If a tool fails, inspect its error and choose a different justified action. Do not repeat identical actions.',
    task.patchOnly
      ? 'This is patch-only: produce verified workspace changes, but do not publish them.'
      : 'Publishing is handled by the runtime after deterministic completion gates pass.',
    projectContext ? `Project context:\n${projectContext}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

function timeoutPromise<T>(operation: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<T>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${label} timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
  });
  return Promise.race([operation, timeout]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

function createModelAbortSignal(
  external: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const onAbort = (): void =>
    controller.abort(external?.reason ?? new AgentCancelledError('Run cancelled'));
  if (external?.aborted) onAbort();
  else external?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(
    () => controller.abort(new Error(`Model call timed out after ${timeoutMs}ms`)),
    timeoutMs,
  );
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      external?.removeEventListener('abort', onAbort);
    },
  };
}

export class AgentLoop {
  private readonly limits: AgentLoopLimits;
  private readonly now: () => Date;
  private readonly createId: () => string;

  constructor(
    private readonly dependencies: AgentLoopDependencies,
    limits: Partial<Omit<AgentLoopLimits, 'context'>> & {
      context?: Partial<ContextBudget>;
    } = {},
  ) {
    this.limits = {
      ...DEFAULT_LIMITS,
      ...limits,
      context: { ...DEFAULT_LIMITS.context, ...limits.context },
    };
    for (const [name, value] of Object.entries(this.limits)) {
      if (
        name !== 'spendingLimit' &&
        name !== 'context' &&
        (typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
      ) {
        throw new Error(`${name} must be a positive finite number`);
      }
    }
    if (
      this.limits.spendingLimit !== undefined &&
      (!Number.isFinite(this.limits.spendingLimit) || this.limits.spendingLimit < 0)
    ) {
      throw new Error('spendingLimit must be a non-negative finite number');
    }
    for (const [name, value] of Object.entries(this.limits.context)) {
      if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`context.${name} must be a positive finite number`);
      }
    }
    if (
      this.limits.context.maxTokens <= this.limits.context.reserveOutputTokens ||
      this.limits.context.preserveRecentMessages < 1
    ) {
      throw new Error('Context limits must reserve input space and recent messages');
    }
    this.now = dependencies.now ?? (() => new Date());
    this.createId = dependencies.createId ?? randomUUID;
  }

  async run(request: AgentLoopRunRequest): Promise<AgentLoopResult> {
    const startedAt = this.now().getTime();
    const task = await this.loadTask(request);
    const runtime: RuntimeState = {
      task,
      runId: request.runId,
      state: 'created',
      phase: 'loading',
      counters: createInitialCounters(),
      messages: [],
      bounded: { messages: [], estimatedTokens: 0, compactedMessages: 0, wasCompacted: false },
      sandboxId: request.sandboxId,
      toolWorkspaceRoot: task.workspaceRoot,
      baseline: emptyBaseline(this.now().toISOString()),
      verificationChecks: [],
      verification: 'unverified',
      risk: initialRisk(),
      tools: [],
      successfulToolCalls: 0,
      successfulMutations: 0,
      toolFailures: 0,
      approvedActions: new Set(),
      finalSummary: '',
    };
    const signatures = new Map<string, number>();
    let lastSteeringId: string | undefined;
    let registry: AgentToolRegistry | undefined;

    try {
      await this.emit({
        type: 'run.created',
        ...this.eventBase(runtime),
        payload: { mode: task.mode, model: task.model },
      });
      await this.transition(runtime, 'preparing', 'Loading task and project context');
      const projectContext =
        request.projectContext ??
        task.projectContext ??
        (await this.dependencies.persistence?.loadProjectContext?.(task));
      runtime.phase = 'context';
      runtime.messages = [
        { role: 'system', content: systemPrompt(task, projectContext) },
        { role: 'user', content: task.goal },
      ];
      runtime.bounded = buildBoundedContext(runtime.messages, this.limits.context);
      await this.checkpoint(runtime, 'phase_changed');

      runtime.phase = 'sandbox';
      const prepared = await this.prepareSandbox(runtime, request.sandboxId);
      runtime.sandboxId = prepared?.sandboxId;
      runtime.toolWorkspaceRoot = prepared?.toolWorkspaceRoot ?? task.workspaceRoot;
      registry = this.resolveToolRegistry(runtime);
      await this.checkpoint(runtime, 'phase_changed');

      await this.transition(runtime, 'baseline', 'Capturing workspace baseline');
      runtime.phase = 'baseline';
      if (!prepared?.workspaceSynchronized) {
        await this.syncWorkspaceToSandbox(runtime);
      }
      runtime.baseline = await captureBaseline(registry, task.mode, this.now, {
        toolTimeoutMs: this.limits.toolTimeoutMs,
      });
      if (runtime.baseline.gitDiff) {
        runtime.messages.push({
          role: 'system',
          content: `Baseline diff hash: ${runtime.baseline.diffHash ?? 'unavailable'}`,
        });
      }
      await this.checkpoint(runtime, 'phase_changed');
      await this.transition(runtime, 'planning', 'Planning task execution');
      runtime.phase = 'planning';

      while (runtime.counters.iterations < this.limits.maxIterations) {
        await this.assertRunnable(runtime, request.signal, startedAt);
        if (runtime.counters.modelCalls >= this.limits.maxModelCalls) {
          throw new AgentLimitError('Maximum model calls reached');
        }
        const steering = await this.loadSteering(runtime, lastSteeringId);
        if (steering.length > 0) {
          for (const message of steering) {
            runtime.messages.push({
              role: 'user',
              content: `Steering update: ${message.content}`,
            });
            await this.dependencies.persistence?.saveMessage?.({
              runId: runtime.runId,
              taskId: task.id,
              role: 'steering',
              content: message.content,
              createdAt: message.createdAt ?? this.now().toISOString(),
            });
            await this.emit({
              type: 'steering.received',
              ...this.eventBase(runtime),
              payload: { messageId: message.id },
            });
          }
          lastSteeringId = steering.at(-1)?.id;
          await this.checkpoint(runtime, 'steering_received');
        }

        runtime.counters.iterations += 1;
        runtime.bounded = buildBoundedContext(runtime.messages, this.limits.context);
        const tools = permittedTools(task.mode, registry.list());
        const turn = await this.callModel(runtime, tools, request.signal);
        if (turn.finishReason === 'cancelled') {
          throw new AgentCancelledError('Model call was cancelled');
        }
        if (turn.finishReason === 'error' || turn.finishReason === 'content_filter') {
          throw new Error(`Model call ended with ${turn.finishReason}`);
        }
        runtime.finalSummary = turn.content.trim() || runtime.finalSummary;
        runtime.messages.push({
          role: 'assistant',
          content: turn.content,
          toolCalls: turn.toolCalls,
        });
        await this.dependencies.persistence?.saveMessage?.({
          runId: runtime.runId,
          taskId: task.id,
          role: 'assistant',
          content: turn.content,
          toolCalls: turn.toolCalls,
          createdAt: this.now().toISOString(),
        });
        await this.checkpoint(runtime, 'model_completed');
        await this.enforceUsageLimits(runtime);

        if (runtime.state === 'planning') {
          await this.transition(runtime, 'executing', 'Executing planned actions');
          runtime.phase = 'executing';
        }

        let iterationProgress = false;
        for (const rawCall of turn.toolCalls) {
          await this.assertRunnable(runtime, request.signal, startedAt);
          if (runtime.counters.toolCalls >= this.limits.maxToolCalls) {
            throw new AgentLimitError('Maximum tool calls reached');
          }
          runtime.counters.toolCalls += 1;
          const parsedCall = modelToolCallSchema.safeParse(rawCall);
          if (!parsedCall.success) {
            await this.recordRejectedToolCall(
              runtime,
              rawCall,
              `Invalid tool call: ${parsedCall.error.message}`,
            );
            continue;
          }
          const call = parsedCall.data;
          const signature = actionSignature(call);
          const repetitions = (signatures.get(signature) ?? 0) + 1;
          signatures.set(signature, repetitions);
          if (repetitions >= this.limits.repeatedActionLimit) {
            throw new AgentLimitError(
              `Repeated action detected: ${call.name} was requested ${repetitions} times`,
            );
          }

          const tool = registry.get(call.name);
          if (!tool) {
            await this.recordRejectedToolCall(runtime, call, `Unknown tool: ${call.name}`);
            continue;
          }
          assertAgentToolPermission(task.mode, tool);
          const validated = tool.inputSchema.safeParse(call.arguments);
          if (!validated.success) {
            await this.recordRejectedToolCall(
              runtime,
              call,
              `Tool input validation failed: ${validated.error.message}`,
            );
            continue;
          }

          // Provider call IDs are not stable across a resumed worker execution.
          // Key approvals by the normalized action so an operator decision can
          // safely be applied when the run is resumed.
          const approvalAction = `tool:${signature}`;
          if (
            toolRequiresApproval(tool, call.arguments, runtime.risk.level) &&
            !runtime.approvedActions.has(approvalAction)
          ) {
            const approval = await this.requestApproval(
              runtime,
              approvalAction,
              `Tool ${tool.name} requires human approval`,
              call,
            );
            if (approval === undefined) {
              return this.result(runtime, 'awaiting_approval', 'Human approval is required');
            }
            if (!approval) {
              throw new Error(`Approval denied for tool ${tool.name}`);
            }
            runtime.approvedActions.add(approvalAction);
          }

          const succeeded = await this.executeTool(runtime, registry, tool, call);
          iterationProgress ||= succeeded;
        }

        runtime.verification = evaluateVerification(runtime.verificationChecks);
        runtime.risk = await this.assessCurrentRisk(runtime, registry);
        runtime.counters.noProgressIterations = iterationProgress
          ? 0
          : runtime.counters.noProgressIterations + 1;

        const decision = evaluateCompletion({
          mode: task.mode,
          iteration: runtime.counters.iterations,
          modelStopped: isModelStopped(turn.finishReason),
          toolCallsThisIteration: turn.toolCalls.length,
          successfulToolCalls: runtime.successfulToolCalls,
          successfulMutations: runtime.successfulMutations,
          verification: runtime.verification,
          risk: runtime.risk.level,
          changeSummary: runtime.risk.summary,
          patchOnly: task.patchOnly ?? false,
          allowNoChanges: task.allowNoChanges ?? false,
          allowPartialVerification: task.allowPartialVerification ?? false,
          verificationOptional: task.verificationOptional ?? false,
          approvalGranted: runtime.approvedActions.has('publish'),
        });
        const terminal = await this.handleCompletionDecision(runtime, decision);
        if (terminal) return terminal;

        if (runtime.counters.noProgressIterations >= this.limits.noProgressLimit) {
          throw new AgentLimitError(
            `No progress detected for ${runtime.counters.noProgressIterations} iterations`,
          );
        }
      }
      throw new AgentLimitError('Maximum iterations reached');
    } catch (error) {
      if (isAbortError(error) || request.signal?.aborted) {
        return this.cancel(runtime, errorMessage(error));
      }
      return this.fail(runtime, errorMessage(error), error instanceof AgentLimitError);
    } finally {
      if (!request.sandboxId && runtime.sandboxId && this.dependencies.sandboxClient) {
        await this.dependencies.sandboxClient.destroySandbox(runtime.sandboxId);
      }
    }
  }

  private async loadTask(request: AgentLoopRunRequest): Promise<AgentTask> {
    if (request.task) {
      if (request.task.id !== request.taskId) {
        throw new Error('Request taskId does not match the supplied task');
      }
      return request.task;
    }
    const loader = this.dependencies.persistence?.loadTask;
    if (!loader) throw new Error('A task or persistence.loadTask callback is required');
    return loader(request.taskId);
  }

  private async prepareSandbox(
    runtime: RuntimeState,
    existingId?: string,
  ): Promise<PreparedSandbox | undefined> {
    if (existingId) {
      return { sandboxId: existingId, toolWorkspaceRoot: runtime.task.workspaceRoot };
    }
    const client = this.dependencies.sandboxClient;
    if (!client) return undefined;
    if (this.dependencies.prepareSandbox) {
      return this.dependencies.prepareSandbox(runtime.task, runtime.runId, client);
    }
    const sandbox = await client.createSandbox({
      workingDirectory: '.',
      labels: {
        ownerId: 'agent-core',
        runId: runtime.runId,
        projectId: runtime.task.projectId,
      },
      network: { mode: 'restricted' },
    });
    try {
      await client.copyFileIn({
        sandboxId: sandbox.id,
        sourcePath: runtime.task.workspaceRoot,
        destinationPath: '.',
      });
      await client.startSandbox(sandbox.id);
      return {
        sandboxId: sandbox.id,
        toolWorkspaceRoot: runtime.task.workspaceRoot,
        workspaceSynchronized: true,
      };
    } catch (error) {
      await client.destroySandbox(sandbox.id).catch(() => undefined);
      throw error;
    }
  }

  private resolveToolRegistry(runtime: RuntimeState): AgentToolRegistry {
    if (this.dependencies.toolRegistry) return this.dependencies.toolRegistry;
    const factory = this.dependencies.createToolset ?? createDefaultToolset;
    return factory({
      workspaceRoot: runtime.toolWorkspaceRoot,
      taskMode: runtime.task.mode,
      sandbox: this.dependencies.sandboxClient,
      sandboxId: runtime.sandboxId,
      git: this.dependencies.gitClient,
    });
  }

  private async assertRunnable(
    runtime: RuntimeState,
    signal: AbortSignal | undefined,
    startedAt: number,
  ): Promise<void> {
    if (signal?.aborted) throw new AgentCancelledError('Run cancelled by signal');
    if (await this.dependencies.persistence?.isCancellationRequested?.(runtime.runId)) {
      throw new AgentCancelledError('Run cancellation was requested');
    }
    if (this.now().getTime() - startedAt >= this.limits.maxWallClockMs) {
      throw new AgentLimitError('Maximum wall-clock duration reached');
    }
  }

  private async loadSteering(runtime: RuntimeState, afterId?: string): Promise<SteeringMessage[]> {
    return (
      (await this.dependencies.persistence?.loadSteeringMessages?.(runtime.runId, afterId)) ?? []
    );
  }

  private async callModel(
    runtime: RuntimeState,
    tools: readonly AgentTool[],
    externalSignal?: AbortSignal,
  ): Promise<StreamedTurn> {
    runtime.counters.modelCalls += 1;
    const messageId = this.createId();
    await this.emit({
      type: 'agent.message_started',
      ...this.eventBase(runtime),
      payload: { messageId, role: 'assistant' },
    });
    const abort = createModelAbortSignal(externalSignal, this.limits.modelTimeoutMs);
    const availableOutputTokens =
      this.limits.maxTokens - runtime.counters.totalTokens - runtime.bounded.estimatedTokens;
    if (availableOutputTokens <= 0) {
      abort.cleanup();
      throw new AgentLimitError('Maximum token budget reached before model call');
    }
    const request = {
      messages: runtime.bounded.messages,
      model: runtime.task.model,
      maxTokens: Math.min(this.limits.context.reserveOutputTokens, availableOutputTokens),
      tools: tools.map(toolDefinition),
      toolChoice: 'auto' as const,
      metadata: {
        runId: runtime.runId,
        taskId: runtime.task.id,
        ...runtime.task.metadata,
      },
      signal: abort.signal,
      timeoutMs: this.limits.modelTimeoutMs,
    };
    let content = '';
    let usage: ModelUsage | undefined;
    let finishReason: FinishReason = 'unknown';
    let model: string | undefined;
    const calls: ModelToolCall[] = [];
    const partialCalls = new Map<number, { id?: string; name?: string; argumentsJson: string }>();
    try {
      for await (const event of this.dependencies.modelProvider.stream(request, {
        signal: abort.signal,
        timeoutMs: this.limits.modelTimeoutMs,
      })) {
        switch (event.type) {
          case 'text_delta':
            content += event.delta;
            await this.emit({
              type: 'agent.message_updated',
              ...this.eventBase(runtime),
              payload: { messageId, contentDelta: event.delta },
            });
            break;
          case 'tool_call_delta': {
            const partial = partialCalls.get(event.index) ?? { argumentsJson: '' };
            partial.id = event.id ?? partial.id;
            partial.name = event.name ?? partial.name;
            partial.argumentsJson += event.argumentsDelta;
            partialCalls.set(event.index, partial);
            break;
          }
          case 'tool_call':
            if (!calls.some((call) => call.id === event.toolCall.id)) {
              calls.push(event.toolCall);
            }
            break;
          case 'usage':
            usage = event.usage;
            break;
          case 'finish':
            finishReason = event.finishReason;
            model = event.model;
            break;
        }
      }
    } finally {
      abort.cleanup();
    }
    for (const partial of partialCalls.values()) {
      if (partial.id && partial.name && !calls.some((call) => call.id === partial.id)) {
        let argumentsValue: unknown;
        try {
          argumentsValue = JSON.parse(partial.argumentsJson);
        } catch {
          throw new Error(`Invalid streamed tool arguments for ${partial.name}`);
        }
        if (
          typeof argumentsValue === 'object' &&
          argumentsValue !== null &&
          !Array.isArray(argumentsValue)
        ) {
          calls.push({
            id: partial.id,
            name: partial.name,
            arguments: argumentsValue as Record<string, unknown>,
          });
        } else {
          throw new Error(`Tool arguments for ${partial.name} must be an object`);
        }
      }
    }
    const measuredUsage =
      usage ??
      (() => {
        const inputTokens = runtime.bounded.estimatedTokens;
        const outputTokens = estimateTextTokens(
          `${content}${calls.map((call) => safeSerialize(call)).join('')}`,
        );
        return {
          inputTokens,
          outputTokens,
          cachedTokens: 0,
          totalTokens: inputTokens + outputTokens,
        };
      })();
    runtime.counters.inputTokens += measuredUsage.inputTokens;
    runtime.counters.outputTokens += measuredUsage.outputTokens;
    runtime.counters.totalTokens += measuredUsage.totalTokens;
    runtime.counters.estimatedSpend += Math.max(
      0,
      this.dependencies.estimateSpend?.(measuredUsage, model ?? runtime.task.model) ?? 0,
    );
    await this.emit({
      type: 'agent.message_completed',
      ...this.eventBase(runtime),
      payload: { messageId, content, role: 'assistant' },
    });
    return {
      content,
      toolCalls: calls,
      usage: measuredUsage,
      finishReason,
      model,
    };
  }

  private async executeTool(
    runtime: RuntimeState,
    registry: AgentToolRegistry,
    tool: AgentTool,
    call: ModelToolCall,
  ): Promise<boolean> {
    const started = this.now();
    runtime.lastToolCall = {
      id: call.id,
      name: call.name,
      status: 'started',
      startedAt: started.toISOString(),
    };
    if (isVerificationTool(tool)) {
      await this.emit({
        type: 'test.started',
        ...this.eventBase(runtime),
        payload: { command: tool.name, phase: 'verification' },
      });
    }
    await this.emit({
      type: 'tool.started',
      ...this.eventBase(runtime),
      payload: {
        toolCallId: call.id,
        toolName: call.name,
        inputSummary: call.arguments,
      },
    });
    await this.checkpoint(runtime, 'tool_started');
    try {
      if (tool.permission === 'command' || tool.permission === 'verification') {
        await this.syncWorkspaceToSandbox(runtime);
      }
      const result = await timeoutPromise(
        registry.execute(call.name, call.arguments),
        Math.min(tool.defaultTimeoutMs, this.limits.toolTimeoutMs),
        `Tool ${call.name}`,
      );
      if (tool.permission === 'command' && tool.mutatesState) {
        await this.syncWorkspaceFromSandbox(runtime);
      }
      const durationMs = Math.max(0, this.now().getTime() - started.getTime());
      runtime.successfulToolCalls += 1;
      if (tool.mutatesState) runtime.successfulMutations += 1;
      runtime.lastToolCall = {
        ...runtime.lastToolCall,
        status: 'completed',
        completedAt: this.now().toISOString(),
      };
      runtime.tools.push({
        toolCallId: call.id,
        toolName: call.name,
        status: 'completed',
        durationMs,
        mutatesState: tool.mutatesState,
        permission: tool.permission,
        outputHash: hashEvidenceValue(result),
      });
      if (isVerificationTool(tool)) {
        const check = verificationCheckFromToolResult({
          name: tool.name,
          result,
          durationMs,
          toolCallId: call.id,
        });
        check.preexisting = verificationMatchesBaseline(check, runtime.baseline);
        runtime.verificationChecks.push(check);
        await this.emit({
          type: 'test.completed',
          ...this.eventBase(runtime),
          payload: {
            command: tool.name,
            passed: check.passed,
            exitCode: check.exitCode,
            summary: check.summary,
          },
        });
      }
      runtime.messages.push({
        role: 'tool',
        toolCallId: call.id,
        name: call.name,
        content: safeSerialize({ ok: true, result }),
      });
      await this.dependencies.persistence?.saveToolCall?.({
        runId: runtime.runId,
        taskId: runtime.task.id,
        toolCallId: call.id,
        toolName: call.name,
        input: call.arguments,
        output: result,
        status: 'completed',
        durationMs,
        createdAt: started.toISOString(),
      });
      await this.emit({
        type: 'tool.completed',
        ...this.eventBase(runtime),
        payload: {
          toolCallId: call.id,
          toolName: call.name,
          durationMs,
          outputSummary: safeSerialize(result, 1_000),
        },
      });
      const changedFile = changedFileFromCall(tool, call);
      if (changedFile) {
        await this.emit({
          type: 'file.changed',
          ...this.eventBase(runtime),
          payload: changedFile,
        });
      }
      await this.checkpoint(runtime, 'tool_completed');
      return true;
    } catch (error) {
      const durationMs = Math.max(0, this.now().getTime() - started.getTime());
      const message = errorMessage(error);
      runtime.toolFailures += 1;
      runtime.lastToolCall = {
        ...runtime.lastToolCall,
        status: 'failed',
        completedAt: this.now().toISOString(),
        error: message,
      };
      runtime.tools.push({
        toolCallId: call.id,
        toolName: call.name,
        status: 'failed',
        durationMs,
        mutatesState: tool.mutatesState,
        permission: tool.permission,
        error: message,
      });
      if (isVerificationTool(tool)) {
        const check = verificationCheckFromToolResult({
          name: tool.name,
          error,
          durationMs,
          toolCallId: call.id,
        });
        check.preexisting = verificationMatchesBaseline(check, runtime.baseline);
        runtime.verificationChecks.push(check);
        await this.emit({
          type: 'test.completed',
          ...this.eventBase(runtime),
          payload: {
            command: tool.name,
            passed: false,
            exitCode: check.exitCode,
            summary: check.summary,
          },
        });
      }
      runtime.messages.push({
        role: 'tool',
        toolCallId: call.id,
        name: call.name,
        content: safeSerialize({ ok: false, error: message }),
      });
      await this.dependencies.persistence?.saveToolCall?.({
        runId: runtime.runId,
        taskId: runtime.task.id,
        toolCallId: call.id,
        toolName: call.name,
        input: call.arguments,
        error: message,
        status: 'failed',
        durationMs,
        createdAt: started.toISOString(),
      });
      await this.emit({
        type: 'tool.failed',
        ...this.eventBase(runtime),
        payload: {
          toolCallId: call.id,
          toolName: call.name,
          errorCode:
            typeof error === 'object' &&
            error !== null &&
            typeof Reflect.get(error, 'code') === 'string'
              ? String(Reflect.get(error, 'code'))
              : 'TOOL_ERROR',
          message,
        },
      });
      await this.checkpoint(runtime, 'tool_failed');
      return false;
    }
  }

  private async recordRejectedToolCall(
    runtime: RuntimeState,
    call: ModelToolCall,
    message: string,
  ): Promise<void> {
    const now = this.now().toISOString();
    runtime.toolFailures += 1;
    runtime.messages.push({
      role: 'tool',
      toolCallId: call.id,
      name: call.name,
      content: safeSerialize({ ok: false, error: message }),
    });
    runtime.tools.push({
      toolCallId: call.id,
      toolName: call.name,
      status: 'failed',
      durationMs: 0,
      mutatesState: false,
      permission: 'unknown',
      error: message,
    });
    await this.dependencies.persistence?.saveToolCall?.({
      runId: runtime.runId,
      taskId: runtime.task.id,
      toolCallId: call.id,
      toolName: call.name,
      input: call.arguments,
      error: message,
      status: 'failed',
      durationMs: 0,
      createdAt: now,
    });
    await this.emit({
      type: 'tool.failed',
      ...this.eventBase(runtime),
      payload: {
        toolCallId: call.id,
        toolName: call.name,
        errorCode: 'VALIDATION_ERROR',
        message,
      },
    });
    await this.checkpoint(runtime, 'tool_failed');
  }

  private async assessCurrentRisk(
    runtime: RuntimeState,
    registry: AgentToolRegistry,
  ): Promise<RiskAssessment> {
    let diff = '';
    if (registry.get('git_diff')) {
      try {
        const result = await registry.execute('git_diff', { args: [] });
        if (typeof result === 'object' && result !== null) {
          const content = Reflect.get(result, 'content');
          if (typeof content === 'string') diff = content;
        }
      } catch {
        // Diff absence is represented by the unverified/empty risk signals.
      }
    }
    if (diff === runtime.baseline.gitDiff) diff = '';
    return assessRisk({
      summary: summarizeUnifiedDiff(diff),
      verification: runtime.verification,
      toolFailures: runtime.toolFailures,
    });
  }

  private async syncWorkspaceToSandbox(runtime: RuntimeState): Promise<void> {
    const client = this.dependencies.sandboxClient;
    const sandboxId = runtime.sandboxId;
    if (!client || !sandboxId) return;
    const operation = this.dependencies.syncWorkspaceToSandbox
      ? this.dependencies.syncWorkspaceToSandbox(runtime.task, sandboxId, client)
      : client.copyFileIn({
          sandboxId,
          sourcePath: runtime.task.workspaceRoot,
          destinationPath: '.',
        });
    await timeoutPromise(operation, this.limits.toolTimeoutMs, 'Workspace sync to sandbox');
  }

  private async syncWorkspaceFromSandbox(runtime: RuntimeState): Promise<void> {
    const client = this.dependencies.sandboxClient;
    const sandboxId = runtime.sandboxId;
    if (!client || !sandboxId) return;
    const operation = this.dependencies.syncWorkspaceFromSandbox
      ? this.dependencies.syncWorkspaceFromSandbox(runtime.task, sandboxId, client)
      : client.copyFileOut({
          sandboxId,
          sourcePath: '.',
          destinationPath: runtime.task.workspaceRoot,
        });
    await timeoutPromise(operation, this.limits.toolTimeoutMs, 'Workspace sync from sandbox');
  }

  private async handleCompletionDecision(
    runtime: RuntimeState,
    decision: CompletionDecision,
  ): Promise<AgentLoopResult | undefined> {
    if (decision.action === 'continue') return undefined;
    if (decision.action === 'fail') {
      await this.ensureEvidence(runtime, decision.reason);
      return this.fail(runtime, decision.reason, false);
    }
    if (decision.action === 'request_approval') {
      await this.ensureEvidence(runtime, decision.reason);
      const approval = await this.requestApproval(runtime, 'publish', decision.reason);
      if (approval === undefined) {
        return this.result(runtime, 'awaiting_approval', decision.reason);
      }
      if (!approval) return this.fail(runtime, 'Human approval was denied', false);
      runtime.approvedActions.add('publish');
      return this.complete(runtime, decision.reason);
    }
    return this.complete(runtime, decision.reason);
  }

  private async requestApproval(
    runtime: RuntimeState,
    action: string,
    reason: string,
    toolCall?: ModelToolCall,
  ): Promise<boolean | undefined> {
    const request: ApprovalRequest = {
      runId: runtime.runId,
      taskId: runtime.task.id,
      action,
      reason,
      risk: runtime.risk.level,
      toolCall,
      diffHash: runtime.evidence?.manifestHash ?? runtime.baseline.diffHash,
    };
    const decision = await this.dependencies.persistence?.resolveApproval?.(request);
    if (decision !== undefined) {
      await this.emit({
        type: 'approval.resolved',
        ...this.eventBase(runtime),
        payload: { action, approved: decision },
      });
      return decision;
    }
    runtime.phase = 'paused';
    await this.transition(runtime, 'awaiting_approval', reason);
    if (toolCall) {
      runtime.lastToolCall = {
        id: toolCall.id,
        name: toolCall.name,
        status: 'approval_required',
        startedAt: this.now().toISOString(),
      };
      await this.dependencies.persistence?.saveToolCall?.({
        runId: runtime.runId,
        taskId: runtime.task.id,
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        input: toolCall.arguments,
        status: 'approval_required',
        durationMs: 0,
        createdAt: this.now().toISOString(),
      });
    }
    await this.emit({
      type: 'approval.requested',
      ...this.eventBase(runtime),
      payload: {
        action,
        risk: runtime.risk.level,
        reason,
        diffHash: runtime.evidence?.manifestHash ?? runtime.baseline.diffHash,
      },
    });
    await this.checkpoint(runtime, 'approval_requested');
    return undefined;
  }

  private async ensureEvidence(runtime: RuntimeState, reason: string): Promise<EvidenceManifest> {
    if (runtime.evidence) return runtime.evidence;
    await this.transition(runtime, 'verifying', 'Finalizing verification evidence');
    runtime.phase = 'verifying';
    await this.emit({
      type: 'verification.completed',
      ...this.eventBase(runtime),
      payload: {
        outcome: runtime.verification,
        risk: runtime.risk.level,
        explanation: reason,
      },
    });
    runtime.phase = 'evidence';
    runtime.evidence = buildEvidenceManifest({
      runId: runtime.runId,
      taskId: runtime.task.id,
      mode: runtime.task.mode,
      generatedAt: this.now().toISOString(),
      patchOnly: runtime.task.patchOnly ?? false,
      summary: runtime.finalSummary || reason,
      baseline: runtime.baseline,
      verification: runtime.verification,
      checks: runtime.verificationChecks,
      risk: runtime.risk,
      counters: runtime.counters,
      tools: runtime.tools,
    });
    await this.dependencies.persistence?.saveEvidence?.(runtime.evidence);
    await this.checkpoint(runtime, 'phase_changed');
    return runtime.evidence;
  }

  private async complete(runtime: RuntimeState, reason: string): Promise<AgentLoopResult> {
    const evidence = await this.ensureEvidence(runtime, reason);
    let publish: PublishResult | undefined;
    if (
      !runtime.task.patchOnly &&
      TASK_MODE_PERMISSIONS[runtime.task.mode].allowPublish &&
      this.dependencies.persistence?.publish
    ) {
      runtime.phase = 'publishing';
      await this.transition(runtime, 'publishing', 'Publishing completed work');
      publish = await this.dependencies.persistence.publish(evidence);
    }
    runtime.phase = 'terminal';
    await this.transition(runtime, 'completed', reason);
    await this.emit({
      type: 'run.completed',
      ...this.eventBase(runtime),
      payload: {
        summary: publish?.summary ?? (runtime.finalSummary || reason),
        pullRequestUrl: publish?.pullRequestUrl,
        patchArtifactId: publish?.patchArtifactId,
      },
    });
    await this.checkpoint(runtime, 'completed');
    return {
      ...this.result(runtime, 'completed', reason),
      evidence,
      publish,
    };
  }

  private async cancel(runtime: RuntimeState, reason: string): Promise<AgentLoopResult> {
    runtime.phase = 'terminal';
    await this.transition(runtime, 'cancelled', reason);
    await this.emit({
      type: 'run.cancelled',
      ...this.eventBase(runtime),
      payload: { reason },
    });
    await this.checkpoint(runtime, 'cancelled');
    return this.result(runtime, 'cancelled', reason);
  }

  private async fail(
    runtime: RuntimeState,
    reason: string,
    limitReached: boolean,
  ): Promise<AgentLoopResult> {
    runtime.phase = 'terminal';
    await this.transition(runtime, 'failed', reason);
    await this.emit({
      type: 'run.failed',
      ...this.eventBase(runtime),
      payload: {
        errorCode: limitReached ? 'LIMIT_REACHED' : 'INTERNAL_ERROR',
        message: reason,
        recoverability: limitReached ? 'needs_input' : 'fatal',
      },
    });
    await this.checkpoint(runtime, limitReached ? 'limit_reached' : 'failed');
    return this.result(runtime, 'failed', reason);
  }

  private result(runtime: RuntimeState, status: AgentLoopStatus, reason: string): AgentLoopResult {
    return {
      runId: runtime.runId,
      taskId: runtime.task.id,
      status,
      state: runtime.state,
      reason,
      summary: runtime.finalSummary || undefined,
      sandboxId: runtime.sandboxId,
      counters: { ...runtime.counters },
      verification: runtime.verification,
      risk: runtime.risk,
      evidence: runtime.evidence,
    };
  }

  private async enforceUsageLimits(runtime: RuntimeState): Promise<void> {
    if (runtime.counters.totalTokens > this.limits.maxTokens) {
      throw new AgentLimitError('Maximum token budget reached');
    }
    if (
      this.limits.spendingLimit !== undefined &&
      runtime.counters.estimatedSpend > this.limits.spendingLimit
    ) {
      throw new AgentLimitError('Spending limit reached');
    }
  }

  private async transition(runtime: RuntimeState, to: RunState, reason?: string): Promise<void> {
    if (runtime.state === to) return;
    const from = runtime.state;
    await this.dependencies.persistence?.transitionState?.(runtime.runId, from, to, reason);
    runtime.state = to;
    await this.emit({
      type: 'run.status_changed',
      ...this.eventBase(runtime),
      payload: { from, to, reason },
    });
  }

  private async checkpoint(runtime: RuntimeState, reason: CheckpointReason): Promise<void> {
    await this.dependencies.persistence?.saveCheckpoint?.({
      version: 1,
      runId: runtime.runId,
      taskId: runtime.task.id,
      state: runtime.state,
      phase: runtime.phase,
      reason,
      counters: { ...runtime.counters },
      context: {
        messageCount: runtime.bounded.messages.length,
        estimatedTokens: runtime.bounded.estimatedTokens,
        compactedMessages: runtime.bounded.compactedMessages,
      },
      sandboxId: runtime.sandboxId,
      lastToolCall: runtime.lastToolCall,
      verification: runtime.verification,
      risk: runtime.risk.level,
      updatedAt: this.now().toISOString(),
    });
  }

  private eventBase(runtime: RuntimeState): {
    runId: string;
    taskId: string;
    projectId?: string;
    timestamp: string;
  } {
    return {
      runId: runtime.runId,
      taskId: runtime.task.id,
      projectId: runtime.task.projectId,
      timestamp: this.now().toISOString(),
    };
  }

  private async emit(event: RunEvent): Promise<void> {
    await this.dependencies.emitEvent?.(event);
  }
}

export type { ModelStreamEvent };
