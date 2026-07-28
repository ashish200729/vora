import { createHash } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { AgentLoop } from '@vora/agent-core';
import { GitClient, GitHubPullRequestClient } from '@vora/git';
import {
  AnthropicProvider,
  FakeProvider,
  GoogleProvider,
  OllamaProvider,
  OpenAICompatibleProvider,
  OpenAIProvider,
  type ModelProvider,
} from '@vora/model-providers';
import type { RunState } from '@vora/shared-types';
import { SandboxClient } from '@vora/sandbox';
import { UnrecoverableError, type Job } from 'bullmq';
import type { Env } from './config/env.js';
import { DeterministicJobError, type RunExecutionJob } from './queues.js';
import type { RunRecord, WorkerStore } from './store.js';

const NEXT_STATE: Partial<Record<RunState, RunState>> = {
  created: 'queued',
  queued: 'provisioning',
  provisioning: 'cloning',
  cloning: 'preparing',
  preparing: 'analyzing',
  analyzing: 'planning',
  baseline: 'planning',
  planning: 'executing',
  executing: 'verifying',
  verifying: 'publishing',
  publishing: 'completed',
};

export interface RunFlowStore {
  getRun(runId: string): Promise<RunRecord | null>;
  transitionRun(
    runId: string,
    expectedState: RunState,
    nextState: RunState,
    reason: string,
    snapshot: Record<string, unknown>,
  ): Promise<RunRecord | null>;
  completeRun(runId: string, summary: string): Promise<void>;
  appendRunEvent(runId: string, eventType: string, payload: Record<string, unknown>): Promise<void>;
}

export interface RunFlowAgent {
  run(): Promise<'completed' | 'awaiting_approval' | 'cancelled'>;
  prepareWorkspace?(): Promise<void>;
  publish?(): Promise<void>;
  summary(): string;
}

export async function driveRunFlow(
  store: RunFlowStore,
  runId: string,
  agent: RunFlowAgent,
  onStep?: (state: RunState) => Promise<void>,
): Promise<RunState> {
  for (let steps = 0; steps < 32; steps += 1) {
    const run = await store.getRun(runId);
    if (!run) throw new DeterministicJobError(`Run not found: ${runId}`);
    await onStep?.(run.state);

    if (run.state === 'cancel_requested') {
      const cancelled = await store.transitionRun(
        runId,
        'cancel_requested',
        'cancelled',
        'Cancellation observed by worker',
        { cancelledAt: new Date().toISOString() },
      );
      if (cancelled) {
        await store.appendRunEvent(runId, 'run.cancelled', { runId });
        return 'cancelled';
      }
      continue;
    }
    if (run.state === 'completed' || run.state === 'failed' || run.state === 'cancelled') {
      return run.state;
    }
    if (run.state === 'awaiting_input' || run.state === 'awaiting_approval') return run.state;

    if (run.state === 'cloning') {
      await agent.prepareWorkspace?.();
    }
    if (run.state === 'executing') {
      const execution = await agent.run();
      if (execution === 'awaiting_approval') {
        const paused = await store.transitionRun(
          runId,
          'executing',
          'awaiting_approval',
          'Agent is awaiting human approval',
          { pausedAt: new Date().toISOString() },
        );
        if (paused) return 'awaiting_approval';
        continue;
      }
      if (execution === 'cancelled') continue;
      await store.appendRunEvent(runId, 'agent.completed', { summary: agent.summary() });
    }
    if (run.state === 'publishing') {
      await agent.publish?.();
    }

    const nextState = NEXT_STATE[run.state];
    if (!nextState) throw new DeterministicJobError(`Worker cannot advance state ${run.state}`);
    if (nextState === 'completed') await store.completeRun(runId, agent.summary());
    const transitioned = await store.transitionRun(
      runId,
      run.state,
      nextState,
      'Worker phase completed',
      {
        phase: run.state,
        nextState,
        checkpointedAt: new Date().toISOString(),
      },
    );
    if (!transitioned) continue;
  }
  throw new Error(`Run ${runId} exceeded the worker phase limit`);
}

export function createRunProcessor(store: WorkerStore, env: Env) {
  return async (job: Job<RunExecutionJob>): Promise<{ state: RunState }> => {
    if (!job.data.runId) throw new UnrecoverableError('runId is required');
    const leaseToken = await store.acquireLease(
      'run',
      job.data.runId,
      env.VORA_WORKER_ID,
      env.VORA_LEASE_SECONDS,
    );
    if (!leaseToken) throw new Error(`Run ${job.data.runId} is leased by another worker`);

    const heartbeat = setInterval(
      () => {
        void Promise.all([
          store.heartbeatLease(leaseToken, env.VORA_LEASE_SECONDS),
          job.updateProgress({ heartbeatAt: new Date().toISOString() }),
        ]);
      },
      Math.max(5_000, Math.floor((env.VORA_LEASE_SECONDS * 1_000) / 3)),
    );
    heartbeat.unref();

    try {
      const run = await store.getRun(job.data.runId);
      if (!run) throw new DeterministicJobError(`Run not found: ${job.data.runId}`);
      const provider = await resolveModelProvider(store, env, run.providerModelId);
      const agent = new AgentCoreRunAgent(store, provider, run, env);
      const state = await driveRunFlow(store, job.data.runId, agent, async (phase) => {
        await job.updateProgress({ phase, heartbeatAt: new Date().toISOString() });
        const alive = await store.heartbeatLease(leaseToken, env.VORA_LEASE_SECONDS);
        if (!alive) throw new Error(`Lease lost for run ${job.data.runId}`);
      });
      return { state };
    } catch (error) {
      if (error instanceof DeterministicJobError) {
        await store.failRun(job.data.runId, 'VALIDATION_ERROR', error.message);
        throw new UnrecoverableError(error.message);
      }
      const configuredAttempts =
        typeof job.opts.attempts === 'number' && job.opts.attempts > 0 ? job.opts.attempts : 1;
      if (job.attemptsMade + 1 >= configuredAttempts) {
        await store.failRun(
          job.data.runId,
          'EXECUTION_ERROR',
          error instanceof Error ? error.message : 'Run execution failed',
        );
      }
      throw error;
    } finally {
      clearInterval(heartbeat);
      await store.releaseLease(leaseToken);
    }
  };
}

class AgentCoreRunAgent implements RunFlowAgent {
  private result = 'Run completed';
  private workspaceRoot: string;
  private repoPath: string;

  constructor(
    private readonly store: WorkerStore,
    private readonly provider: ModelProvider,
    private readonly runRecord: RunRecord,
    private readonly env: Env,
  ) {
    this.workspaceRoot = resolve(this.env.DATA_DIR, 'workspaces', this.runRecord.id);
    this.repoPath = join(this.workspaceRoot, 'repo');
  }

  async prepareWorkspace(): Promise<void> {
    await mkdir(this.workspaceRoot, { recursive: true });
    if (!this.runRecord.projectId) {
      await mkdir(this.repoPath, { recursive: true });
      await this.store.appendRunEvent(this.runRecord.id, 'run.status_changed', {
        phase: 'cloning',
        message: 'No-repository run — empty workspace prepared',
      });
      return;
    }

    const source = await this.store.getProjectSource(this.runRecord.projectId);
    if (!source?.remoteUrl) {
      await mkdir(this.repoPath, { recursive: true });
      await this.store.appendRunEvent(this.runRecord.id, 'run.status_changed', {
        phase: 'cloning',
        message: 'Project has no configured source; continuing with empty workspace',
      });
      return;
    }

    const git = new GitClient({ workspaceRoot: this.workspaceRoot });
    const credentials = source.credentialSecretId
      ? {
          password: await this.store.decryptSecretValue(
            source.credentialSecretId,
            this.env.VORA_MASTER_KEY,
          ),
        }
      : undefined;

    if (source.type === 'local') {
      await git.createLocalWorkspaceCopy(source.remoteUrl, this.repoPath);
    } else {
      await git.clone(source.remoteUrl, this.repoPath, {
        branch: source.defaultBranch ?? undefined,
        depth: 50,
        credentials: credentials?.password
          ? { username: 'x-access-token', password: credentials.password }
          : undefined,
      });
    }

    const inspected = await git.inspect(this.repoPath);
    const branch = await git.createVoraBranch(
      this.repoPath,
      this.runRecord.title,
      this.runRecord.id,
    );
    const head = await git.show(this.repoPath, 'HEAD', ['-s', '--format=%H']);
    const baseRevision = head.trim().split('\n')[0] ?? 'unknown';
    await this.store.updateRunBranch(this.runRecord.id, branch, baseRevision);
    await this.store.appendRunEvent(this.runRecord.id, 'run.status_changed', {
      phase: 'cloning',
      branch,
      baseRevision,
      remoteUrl: inspected.remoteUrl,
    });
  }

  async run(): Promise<'completed' | 'awaiting_approval' | 'cancelled'> {
    await mkdir(this.repoPath, { recursive: true });
    const sandboxClient = new SandboxClient({
      runnerUrl: this.env.VORA_RUNNER_URL,
      serviceSecret: this.env.VORA_INTERNAL_SERVICE_SECRET,
    });
    const loop = new AgentLoop(
      {
        modelProvider: this.provider,
        sandboxClient,
        emitEvent: async (event) => {
          const { type, ...payload } = event;
          await this.store.appendRunEvent(this.runRecord.id, type, payload);
        },
        persistence: {
          isCancellationRequested: async () => {
            const current = await this.store.getRun(this.runRecord.id);
            return current?.state === 'cancel_requested' || current?.state === 'cancelled';
          },
          saveCheckpoint: async (checkpoint) => {
            await this.store.saveAgentCheckpoint(
              this.runRecord.id,
              checkpoint.state,
              checkpoint as unknown as Record<string, unknown>,
            );
          },
          resolveApproval: (request) => this.store.resolveApproval(request),
        },
      },
      {
        maxWallClockMs: this.env.VORA_RUN_MAX_WALL_CLOCK_MS,
        modelTimeoutMs: this.env.VORA_MODEL_TIMEOUT_MS,
        toolTimeoutMs: this.env.VORA_TOOL_TIMEOUT_MS,
      },
    );
    const result = await loop.run({
      runId: this.runRecord.id,
      taskId: this.runRecord.taskId,
      task: {
        id: this.runRecord.taskId,
        goal: this.runRecord.prompt,
        mode: this.runRecord.mode,
        workspaceRoot: this.repoPath,
        projectId: this.runRecord.projectId ?? undefined,
        allowNoChanges:
          this.env.VORA_USE_FAKE_MODEL ||
          this.runRecord.mode === 'explore' ||
          this.runRecord.mode === 'review',
        verificationOptional:
          this.env.VORA_USE_FAKE_MODEL ||
          this.runRecord.mode === 'explore' ||
          this.runRecord.mode === 'review',
      },
    });
    this.result = result.summary ?? result.reason;
    if (result.status === 'failed') throw new Error(result.reason);
    return result.status;
  }

  async publish(): Promise<void> {
    if (!this.runRecord.projectId) {
      await this.store.appendRunEvent(this.runRecord.id, 'run.status_changed', {
        phase: 'publishing',
        message: 'No-repository run — skip publish',
      });
      return;
    }

    const git = new GitClient({ workspaceRoot: this.workspaceRoot });
    let patch = '';
    try {
      patch = await git.diff(this.repoPath, ['HEAD']);
      if (!patch.trim()) {
        patch = await git.diff(this.repoPath, ['--cached']);
      }
    } catch {
      patch = '';
    }

    if (patch.trim()) {
      const artifactsDir = resolve(this.env.DATA_DIR, 'artifacts', this.runRecord.id);
      await mkdir(artifactsDir, { recursive: true });
      const patchPath = join(artifactsDir, 'changes.patch');
      const content = Buffer.from(patch, 'utf8');
      await writeFile(patchPath, content);
      const artifactId = await this.store.saveArtifact({
        runId: this.runRecord.id,
        taskId: this.runRecord.taskId,
        projectId: this.runRecord.projectId,
        type: 'patch',
        name: 'changes.patch',
        storageUri: `file://${patchPath}`,
        mediaType: 'text/x-diff',
        sizeBytes: content.byteLength,
        checksum: createHash('sha256').update(content).digest('hex'),
      });
      await this.store.appendRunEvent(this.runRecord.id, 'artifact.created', {
        artifactId,
        artifactType: 'patch',
        name: 'changes.patch',
      });
    }

    const source = await this.store.getProjectSource(this.runRecord.projectId);
    if (source?.type === 'github' && source.credentialSecretId && source.remoteUrl) {
      const token = await this.store.decryptSecretValue(
        source.credentialSecretId,
        this.env.VORA_MASTER_KEY,
      );
      const parsed = parseGitHubRemote(source.remoteUrl);
      if (token && parsed) {
        try {
          await git.push(this.repoPath, {
            setUpstream: true,
            credentials: { username: 'x-access-token', password: token },
          });
          const current = await this.store.getRun(this.runRecord.id);
          const head = current
            ? (
                await git.show(this.repoPath, 'HEAD', ['-s', '--format=%D']).catch(() => '')
              ).includes('vora/')
              ? undefined
              : undefined
            : undefined;
          void head;
          const branch =
            (await git.inspect(this.repoPath)).currentBranch ??
            `vora/${this.runRecord.id.slice(0, 8)}`;
          const prClient = new GitHubPullRequestClient();
          const pr = await prClient.createOrUpdateDraft({
            owner: parsed.owner,
            repo: parsed.repo,
            token,
            head: branch,
            base: source.defaultBranch ?? 'main',
            title: this.runRecord.title,
            body: [
              `## Summary`,
              this.result,
              '',
              `## Vora run`,
              `- Run ID: \`${this.runRecord.id}\``,
              `- Task ID: \`${this.runRecord.taskId}\``,
              '',
              'Draft PR created by Vora. Human review required before merge.',
            ].join('\n'),
          });
          await this.store.appendRunEvent(this.runRecord.id, 'run.completed', {
            pullRequestUrl: pr.url,
            draft: pr.draft,
          });
          this.result = `${this.result}\nPull request: ${pr.url}`;
        } catch (error) {
          await this.store.appendRunEvent(this.runRecord.id, 'run.status_changed', {
            phase: 'publishing',
            message:
              error instanceof Error
                ? `Patch saved; GitHub publish skipped: ${error.message}`
                : 'Patch saved; GitHub publish skipped',
          });
        }
      }
    }
  }

  summary(): string {
    return this.result;
  }
}

async function resolveModelProvider(
  store: WorkerStore,
  env: Env,
  providerModelId: string | null,
): Promise<ModelProvider> {
  // Explicit fake mode always wins.
  if (env.VORA_USE_FAKE_MODEL) return fakeProvider();

  // Prefer the BYOK / configured provider selected for this run.
  const resolved = await store.resolveProvider(providerModelId, env.VORA_MASTER_KEY);
  if (providerModelId && !resolved) {
    throw new DeterministicJobError(
      'The selected model is unavailable or its provider has been disabled. Choose an enabled model and retry.',
    );
  }
  if (resolved) {
    switch (resolved.providerType) {
      case 'openai':
        if (!resolved.apiKey) {
          throw new DeterministicJobError('The selected OpenAI provider has no API key');
        }
        return new OpenAIProvider({
          apiKey: resolved.apiKey,
          defaultModel: resolved.modelId,
          baseUrl: resolved.baseUrl ?? undefined,
        });
      case 'openai_compatible':
        if (!resolved.baseUrl) {
          throw new DeterministicJobError('The selected provider has no base URL');
        }
        return new OpenAICompatibleProvider({
          apiKey: resolved.apiKey ?? undefined,
          defaultModel: resolved.modelId,
          baseUrl: resolved.baseUrl,
        });
      case 'anthropic':
        if (!resolved.apiKey) {
          throw new DeterministicJobError('The selected Anthropic provider has no API key');
        }
        return new AnthropicProvider({
          apiKey: resolved.apiKey,
          defaultModel: resolved.modelId,
        });
      case 'google':
        if (!resolved.apiKey) {
          throw new DeterministicJobError('The selected Google provider has no API key');
        }
        return new GoogleProvider({
          apiKey: resolved.apiKey,
          defaultModel: resolved.modelId,
        });
      case 'ollama':
        return new OllamaProvider({
          defaultModel: resolved.modelId,
          baseUrl: resolved.baseUrl ?? 'http://127.0.0.1:11434',
        });
      case 'fake':
        return fakeProvider();
      default:
        throw new DeterministicJobError(
          `The selected provider type is unsupported: ${resolved.providerType}`,
        );
    }
  }

  // Hosted env keys only when no usable DB provider was selected.
  if (env.OPENAI_API_KEY) {
    return new OpenAIProvider({
      apiKey: env.OPENAI_API_KEY,
      defaultModel: env.OPENAI_MODEL,
    });
  }
  if (env.ANTHROPIC_API_KEY) {
    return new AnthropicProvider({
      apiKey: env.ANTHROPIC_API_KEY,
      defaultModel: env.ANTHROPIC_MODEL,
    });
  }
  if (env.GOOGLE_API_KEY) {
    return new GoogleProvider({
      apiKey: env.GOOGLE_API_KEY,
      defaultModel: env.GOOGLE_MODEL,
    });
  }

  throw new DeterministicJobError(
    'No model is configured. Add a provider in Customize, configure a worker provider key, or explicitly enable VORA_USE_FAKE_MODEL for smoke tests.',
  );
}

function fakeProvider(): FakeProvider {
  return new FakeProvider({
    defaultModel: 'vora-fake',
    responses: [{ text: 'Deterministic development run completed.' }],
  });
}

function parseGitHubRemote(remoteUrl: string): { owner: string; repo: string } | null {
  const https = remoteUrl.match(/github\.com[/:]([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i);
  if (!https) return null;
  return { owner: https[1]!, repo: https[2]! };
}
