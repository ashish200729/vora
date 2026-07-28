import { randomUUID } from 'node:crypto';
import type { ApprovalRequest } from '@vora/agent-core';
import { canTransition } from '@vora/database';
import type { RepositoryIndexDto } from '@vora/repository-analysis';
import type { RunState } from '@vora/shared-types';
import pg, { type PoolClient, type QueryResultRow } from 'pg';
import type { OutboxDispatcherDependencies, OutboxRecord } from './outbox.js';

const { Pool } = pg;

export interface RunRecord extends QueryResultRow {
  id: string;
  state: RunState;
  stateVersion: number;
  taskId: string;
  projectId: string | null;
  providerModelId: string | null;
  mode: 'explore' | 'build' | 'review' | 'fix' | 'custom';
  prompt: string;
  title: string;
  resultSummary: string | null;
}

export interface ProjectSourceRecord {
  id: string;
  projectId: string;
  type: string;
  remoteUrl: string | null;
  defaultBranch: string | null;
  credentialSecretId: string | null;
}

export interface ResolvedProvider {
  providerType: string;
  modelId: string;
  baseUrl: string | null;
  apiKey: string | null;
}

export interface AutomationRecord extends QueryResultRow {
  id: string;
  projectId: string;
  concurrency: 'allow' | 'skip_if_running' | 'replace_existing' | 'queue';
  triggerConfig: unknown;
  taskTemplate: unknown;
  nextRunAt: Date;
}

export interface ReconcileRunRecord extends QueryResultRow {
  id: string;
  state: RunState;
  updatedAt: Date;
}

export class WorkerStore {
  private readonly pool: InstanceType<typeof Pool>;

  constructor(databaseUrl: string) {
    this.pool = new Pool({ connectionString: databaseUrl });
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  outboxDependencies(
    enqueue: OutboxDispatcherDependencies['enqueue'],
  ): OutboxDispatcherDependencies {
    return {
      loadBatch: (limit) => this.loadOutboxBatch(limit),
      enqueue,
      markDelivered: (eventId) => this.markOutboxDelivered(eventId),
      markFailed: (eventId, error, deterministic) =>
        this.markOutboxFailed(eventId, error, deterministic),
    };
  }

  async acquireLease(
    resourceType: string,
    resourceId: string,
    workerId: string,
    leaseSeconds: number,
  ): Promise<string | null> {
    const token = randomUUID();
    const result = await this.pool.query<{ lease_token: string }>(
      `INSERT INTO worker_leases
         (resource_type, resource_id, worker_id, lease_token, expires_at, heartbeat_at)
       VALUES ($1, $2, $3, $4, now() + ($5 * interval '1 second'), now())
       ON CONFLICT (resource_type, resource_id) DO UPDATE SET
         worker_id = EXCLUDED.worker_id,
         lease_token = EXCLUDED.lease_token,
         expires_at = EXCLUDED.expires_at,
         heartbeat_at = now(),
         updated_at = now()
       WHERE worker_leases.expires_at < now() OR worker_leases.worker_id = EXCLUDED.worker_id
       RETURNING lease_token`,
      [resourceType, resourceId, workerId, token, leaseSeconds],
    );
    return result.rows[0]?.lease_token ?? null;
  }

  async heartbeatLease(token: string, leaseSeconds: number): Promise<boolean> {
    const result = await this.pool.query(
      `UPDATE worker_leases
       SET heartbeat_at = now(), expires_at = now() + ($2 * interval '1 second'), updated_at = now()
       WHERE lease_token = $1`,
      [token, leaseSeconds],
    );
    return (result.rowCount ?? 0) === 1;
  }

  async releaseLease(token: string): Promise<void> {
    await this.pool.query('DELETE FROM worker_leases WHERE lease_token = $1', [token]);
  }

  async getRun(runId: string): Promise<RunRecord | null> {
    const result = await this.pool.query<RunRecord>(
      `SELECT r.id, r.state, r.state_version AS "stateVersion", r.task_id AS "taskId",
              r.project_id AS "projectId", r.provider_model_id AS "providerModelId",
              t.mode, t.prompt, t.title, r.result_summary AS "resultSummary"
       FROM runs r JOIN tasks t ON t.id = r.task_id WHERE r.id = $1`,
      [runId],
    );
    return result.rows[0] ?? null;
  }

  async getProjectSource(projectId: string): Promise<ProjectSourceRecord | null> {
    const result = await this.pool.query<ProjectSourceRecord>(
      `SELECT id, project_id AS "projectId", type, remote_url AS "remoteUrl",
              default_branch AS "defaultBranch",
              credential_secret_id AS "credentialSecretId"
       FROM project_sources
       WHERE project_id = $1
       ORDER BY created_at ASC
       LIMIT 1`,
      [projectId],
    );
    return result.rows[0] ?? null;
  }

  async decryptSecretValue(secretId: string, masterKey: string): Promise<string | null> {
    const { decryptSecret } = await import('@vora/database');
    const result = await this.pool.query<{
      encryptedValue: string;
      nonce: string;
      authTag: string;
      keyVersion: number;
    }>(
      `SELECT encrypted_value AS "encryptedValue", nonce, auth_tag AS "authTag",
              key_version AS "keyVersion"
       FROM secrets WHERE id = $1`,
      [secretId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return decryptSecret(
      {
        algorithm: 'aes-256-gcm',
        ciphertext: row.encryptedValue,
        nonce: row.nonce,
        authTag: row.authTag,
        keyVersion: row.keyVersion,
      },
      { masterKey },
    );
  }

  async resolveProvider(
    providerModelId: string | null | undefined,
    masterKey: string,
  ): Promise<ResolvedProvider | null> {
    if (!providerModelId) return null;
    const result = await this.pool.query<{
      providerType: string;
      modelId: string;
      baseUrl: string | null;
      secretId: string | null;
    }>(
      `SELECT pc.provider_type AS "providerType", pm.model_id AS "modelId",
              pc.base_url AS "baseUrl", pc.secret_id AS "secretId"
       FROM provider_models pm
       JOIN provider_configs pc ON pc.id = pm.provider_config_id
       WHERE pm.id = $1 AND pm.enabled = true AND pc.enabled = true`,
      [providerModelId],
    );
    const row = result.rows[0];
    if (!row) return null;
    const apiKey = row.secretId ? await this.decryptSecretValue(row.secretId, masterKey) : null;
    return {
      providerType: row.providerType,
      modelId: row.modelId,
      baseUrl: row.baseUrl,
      apiKey,
    };
  }

  async saveArtifact(input: {
    runId: string;
    taskId: string;
    projectId: string | null;
    type: string;
    name: string;
    storageUri: string;
    mediaType?: string;
    sizeBytes?: number;
    checksum?: string;
    metadata?: Record<string, unknown>;
  }): Promise<string> {
    const result = await this.pool.query<{ id: string }>(
      `INSERT INTO artifacts
         (run_id, task_id, project_id, type, name, media_type, storage_uri, size_bytes, checksum, metadata)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id`,
      [
        input.runId,
        input.taskId,
        input.projectId,
        input.type,
        input.name,
        input.mediaType ?? null,
        input.storageUri,
        input.sizeBytes ?? null,
        input.checksum ?? null,
        input.metadata ?? {},
      ],
    );
    const id = result.rows[0]?.id;
    if (!id) throw new Error('Artifact insert returned no row');
    return id;
  }

  async updateRunBranch(runId: string, branchName: string, baseRevision: string): Promise<void> {
    await this.pool.query(
      `UPDATE runs SET branch_name = $2, base_revision = $3, updated_at = now() WHERE id = $1`,
      [runId, branchName, baseRevision],
    );
  }

  async transitionRun(
    runId: string,
    expectedState: RunState,
    nextState: RunState,
    reason: string,
    snapshot: Record<string, unknown>,
  ): Promise<RunRecord | null> {
    if (!canTransition(expectedState, nextState)) {
      throw new Error(`Invalid run state transition: ${expectedState} -> ${nextState}`);
    }
    return this.transaction(async (client) => {
      const currentResult = await client.query<RunRecord>(
        `SELECT r.id, r.state, r.state_version AS "stateVersion", r.task_id AS "taskId",
                r.project_id AS "projectId", r.provider_model_id AS "providerModelId",
                t.mode, t.prompt, t.title, r.result_summary AS "resultSummary"
         FROM runs r JOIN tasks t ON t.id = r.task_id
         WHERE r.id = $1 FOR UPDATE OF r`,
        [runId],
      );
      const current = currentResult.rows[0];
      if (!current || current.state !== expectedState) return null;
      const nextVersion = current.stateVersion + 1;
      const terminal = ['completed', 'failed', 'cancelled'].includes(nextState);
      await client.query(
        `UPDATE runs SET state = $2::run_state, state_version = $3, updated_at = now(),
           started_at = CASE
             WHEN started_at IS NULL AND $2::run_state <> 'queued'::run_state
             THEN now()
             ELSE started_at
           END,
           completed_at = CASE WHEN $4 THEN now() ELSE completed_at END
         WHERE id = $1`,
        [runId, nextState, nextVersion, terminal],
      );
      await client.query(
        `INSERT INTO run_state_history (run_id, from_state, to_state, version, reason, metadata)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [runId, expectedState, nextState, nextVersion, reason, snapshot],
      );
      await this.insertRunEvent(client, runId, 'run.state_changed', {
        from: expectedState,
        to: nextState,
        version: nextVersion,
        reason,
      });
      await client.query(
        `INSERT INTO run_checkpoints (run_id, sequence, state, snapshot)
         VALUES ($1, COALESCE((SELECT max(sequence) + 1 FROM run_checkpoints WHERE run_id = $1), 1),
                 $2, $3)`,
        [runId, nextState, snapshot],
      );
      return { ...current, state: nextState, stateVersion: nextVersion };
    });
  }

  async completeRun(runId: string, summary: string): Promise<void> {
    await this.transaction(async (client) => {
      await client.query('UPDATE runs SET result_summary = $2, updated_at = now() WHERE id = $1', [
        runId,
        summary,
      ]);
      const updated = await client.query(
        `UPDATE task_messages
         SET content = $2, updated_at = now()
         WHERE run_id = $1 AND role = 'agent_final'`,
        [runId, summary],
      );
      if ((updated.rowCount ?? 0) === 0) {
        await client.query(
          `INSERT INTO task_messages (task_id, run_id, role, content)
           SELECT task_id, id, 'agent_final', $2
           FROM runs
           WHERE id = $1`,
          [runId, summary],
        );
      }
    });
  }

  async failRun(runId: string, code: string, message: string): Promise<void> {
    await this.transaction(async (client) => {
      const result = await client.query<{ state: RunState; stateVersion: number }>(
        `SELECT state, state_version AS "stateVersion"
         FROM runs
         WHERE id = $1
         FOR UPDATE`,
        [runId],
      );
      const current = result.rows[0];
      if (!current || ['completed', 'failed', 'cancelled'].includes(current.state)) return;
      const nextVersion = current.stateVersion + 1;
      await client.query(
        `UPDATE runs SET state = 'failed', state_version = $4,
           error_code = $2, error_message = $3, completed_at = now(), updated_at = now()
         WHERE id = $1`,
        [runId, code, message, nextVersion],
      );
      await client.query(
        `INSERT INTO run_state_history (run_id, from_state, to_state, version, reason, metadata)
         VALUES ($1, $2::run_state, 'failed', $3, $4, $5)`,
        [runId, current.state, nextVersion, 'Worker execution failed', { code, message }],
      );
      await this.insertRunEvent(client, runId, 'run.failed', { code, message });
    });
  }

  async appendRunEvent(
    runId: string,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await this.transaction(async (client) => {
      await this.insertRunEvent(client, runId, eventType, payload);
    });
  }

  async saveAgentCheckpoint(
    runId: string,
    state: RunState,
    snapshot: Record<string, unknown>,
  ): Promise<void> {
    await this.pool.query(
      `INSERT INTO run_checkpoints (run_id, sequence, state, snapshot)
       VALUES ($1, COALESCE((SELECT max(sequence) + 1 FROM run_checkpoints WHERE run_id = $1), 1),
               $2, $3)`,
      [runId, state, snapshot],
    );
  }

  async resolveApproval(request: ApprovalRequest): Promise<boolean | undefined> {
    return this.transaction(async (client) => {
      const existing = await client.query<{ status: string }>(
        `SELECT status
         FROM approvals
         WHERE run_id = $1 AND details->>'action' = $2
         ORDER BY requested_at DESC
         LIMIT 1
         FOR UPDATE`,
        [request.runId, request.action],
      );
      const status = existing.rows[0]?.status;
      if (status === 'approved') return true;
      if (status === 'rejected') return false;
      if (status === 'pending') return undefined;

      await client.query(
        `INSERT INTO approvals (run_id, status, risk_level, summary, details)
         VALUES ($1, 'pending', $2, $3, $4)`,
        [
          request.runId,
          request.risk,
          request.reason,
          {
            action: request.action,
            diffHash: request.diffHash,
            toolCall: request.toolCall,
          },
        ],
      );
      return undefined;
    });
  }

  async markRepositoryIndexStarted(indexId: string): Promise<void> {
    await this.pool.query(
      `UPDATE repository_indexes SET status = 'running', started_at = now(),
       error = NULL, updated_at = now() WHERE id = $1`,
      [indexId],
    );
  }

  async completeRepositoryIndex(
    indexId: string,
    projectId: string,
    index: RepositoryIndexDto,
  ): Promise<void> {
    await this.transaction(async (client) => {
      await client.query('DELETE FROM repository_files WHERE repository_index_id = $1', [indexId]);
      for (const file of index.files) {
        await client.query(
          `INSERT INTO repository_files
             (repository_index_id, project_id, path, language, content_hash, size_bytes,
              line_count, metadata)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            indexId,
            projectId,
            file.path,
            file.language,
            file.contentHash,
            file.sizeBytes,
            file.lineCount,
            file.metadata,
          ],
        );
      }
      await client.query(
        `UPDATE repository_indexes SET status = 'completed', file_count = $2,
           metadata = metadata || $3::jsonb, completed_at = now(), updated_at = now()
         WHERE id = $1`,
        [
          indexId,
          index.fileCount,
          JSON.stringify({
            contentHash: index.contentHash,
            totalBytes: index.totalBytes,
            manifests: index.manifests,
          }),
        ],
      );
    });
  }

  async failRepositoryIndex(indexId: string, error: string): Promise<void> {
    await this.pool.query(
      `UPDATE repository_indexes SET status = 'failed', error = $2,
       completed_at = now(), updated_at = now() WHERE id = $1`,
      [indexId, error],
    );
  }

  async setEnvironmentBuildStatus(
    buildId: string,
    status: 'running' | 'completed' | 'failed',
    error?: string,
  ): Promise<void> {
    await this.pool.query(
      `UPDATE environment_builds SET status = $2, error = $3,
       started_at = CASE WHEN $2 = 'running' THEN COALESCE(started_at, now()) ELSE started_at END,
       completed_at = CASE WHEN $2 IN ('completed', 'failed') THEN now() ELSE completed_at END,
       updated_at = now() WHERE id = $1`,
      [buildId, status, error ?? null],
    );
  }

  async processArtifact(artifactId: string): Promise<void> {
    await this.pool.query(
      `UPDATE artifacts SET metadata = metadata || '{"processed":true}'::jsonb WHERE id = $1`,
      [artifactId],
    );
  }

  async loadDueAutomations(limit = 100): Promise<AutomationRecord[]> {
    const result = await this.pool.query<AutomationRecord>(
      `SELECT id, project_id AS "projectId", concurrency, trigger_config AS "triggerConfig",
              task_template AS "taskTemplate", next_run_at AS "nextRunAt"
       FROM automations
       WHERE enabled = true AND trigger = 'cron' AND next_run_at <= now()
       ORDER BY next_run_at ASC LIMIT $1`,
      [limit],
    );
    return result.rows;
  }

  async automationHasActiveRun(automationId: string): Promise<boolean> {
    const result = await this.pool.query(
      `SELECT 1 FROM automation_executions
       WHERE automation_id = $1 AND status IN ('queued', 'running') LIMIT 1`,
      [automationId],
    );
    return (result.rowCount ?? 0) > 0;
  }

  async cancelActiveAutomationRuns(automationId: string): Promise<void> {
    await this.pool.query(
      `UPDATE runs SET state = 'cancel_requested', state_version = state_version + 1,
       updated_at = now()
       WHERE id IN (
         SELECT run_id FROM automation_executions
         WHERE automation_id = $1 AND status IN ('queued', 'running') AND run_id IS NOT NULL
       ) AND state NOT IN ('completed', 'failed', 'cancelled', 'cancel_requested')`,
      [automationId],
    );
  }

  async recordAutomationFire(
    automation: AutomationRecord,
    fireTime: Date,
    nextRunAt: Date,
    status: 'queued' | 'skipped',
  ): Promise<void> {
    await this.transaction(async (client) => {
      const uniqueKey = `${automation.id}:${fireTime.toISOString()}`;
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [uniqueKey]);
      const existing = await client.query(
        `SELECT 1 FROM automation_executions
         WHERE automation_id = $1 AND trigger_payload->>'fireTime' = $2`,
        [automation.id, fireTime.toISOString()],
      );
      if ((existing.rowCount ?? 0) === 0) {
        let taskId: string | null = null;
        let runId: string | null = null;
        if (status === 'queued') {
          const template = asRecord(automation.taskTemplate);
          const task = await client.query<{ id: string }>(
            `INSERT INTO tasks (project_id, title, prompt, mode, metadata)
             VALUES ($1, $2, $3, $4, $5) RETURNING id`,
            [
              automation.projectId,
              stringOr(template.title, 'Scheduled automation'),
              stringOr(template.prompt, 'Run scheduled automation'),
              taskMode(template.mode),
              { automationId: automation.id, fireTime: fireTime.toISOString() },
            ],
          );
          taskId = task.rows[0]?.id ?? null;
          if (!taskId) throw new Error('Failed to create automation task');
          const run = await client.query<{ id: string }>(
            `INSERT INTO runs (task_id, project_id, state, metadata)
             VALUES ($1, $2, 'queued', $3) RETURNING id`,
            [taskId, automation.projectId, { automationId: automation.id }],
          );
          runId = run.rows[0]?.id ?? null;
          if (!runId) throw new Error('Failed to create automation run');
          await client.query(
            `INSERT INTO outbox_events
               (aggregate_type, aggregate_id, event_type, payload)
             VALUES ('run', $1, 'run.queued', $2)`,
            [runId, { runId, automationId: automation.id }],
          );
        }
        await client.query(
          `INSERT INTO automation_executions
             (automation_id, task_id, run_id, status, trigger_payload, completed_at)
           VALUES ($1, $2, $3, $4, $5, CASE WHEN $4 = 'skipped' THEN now() ELSE NULL END)`,
          [automation.id, taskId, runId, status, { fireTime: fireTime.toISOString(), uniqueKey }],
        );
      }
      await client.query(
        `UPDATE automations SET last_run_at = $2, next_run_at = $3, updated_at = now()
         WHERE id = $1 AND next_run_at = $2`,
        [automation.id, fireTime, nextRunAt],
      );
    });
  }

  async cleanup(): Promise<{ idempotencyKeys: number; leases: number }> {
    const keys = await this.pool.query('DELETE FROM idempotency_keys WHERE expires_at < now()');
    const leases = await this.pool.query('DELETE FROM worker_leases WHERE expires_at < now()');
    return { idempotencyKeys: keys.rowCount ?? 0, leases: leases.rowCount ?? 0 };
  }

  async listReconcileRuns(): Promise<ReconcileRunRecord[]> {
    const result = await this.pool.query<ReconcileRunRecord>(
      `SELECT id, state, updated_at AS "updatedAt" FROM runs
       WHERE state IN ('queued', 'provisioning', 'cloning', 'preparing', 'analyzing',
                       'baseline', 'planning', 'executing', 'verifying', 'publishing',
                       'cancel_requested')`,
    );
    return result.rows;
  }

  private async loadOutboxBatch(limit: number): Promise<OutboxRecord[]> {
    const result = await this.pool.query<
      QueryResultRow & {
        id: string;
        aggregate_type: string;
        aggregate_id: string;
        event_type: string;
        payload: unknown;
        attempts: number;
      }
    >(
      `SELECT id, aggregate_type, aggregate_id, event_type, payload, attempts
       FROM outbox_events
       WHERE status = 'pending' AND available_at <= now()
       ORDER BY created_at ASC LIMIT $1`,
      [limit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      aggregateType: row.aggregate_type,
      aggregateId: row.aggregate_id,
      eventType: row.event_type,
      payload: row.payload,
      attempts: row.attempts,
    }));
  }

  private async markOutboxDelivered(eventId: string): Promise<void> {
    await this.pool.query(
      `UPDATE outbox_events SET status = 'processed', processed_at = now(),
       last_error = NULL, updated_at = now() WHERE id = $1 AND status = 'pending'`,
      [eventId],
    );
  }

  private async markOutboxFailed(
    eventId: string,
    error: string,
    deterministic: boolean,
  ): Promise<void> {
    const jitterMs = Math.floor(Math.random() * 1_000);
    await this.pool.query(
      `UPDATE outbox_events SET attempts = attempts + 1,
       status = CASE WHEN $3 OR attempts >= 9 THEN 'failed' ELSE 'pending' END,
       available_at = CASE WHEN $3 THEN available_at
         ELSE now() + (LEAST(300000, (1000 * power(2, attempts)) + $4) * interval '1 millisecond')
       END,
       last_error = $2, updated_at = now()
       WHERE id = $1 AND status = 'pending'`,
      [eventId, error.slice(0, 4_000), deterministic, jitterMs],
    );
  }

  private async insertRunEvent(
    client: PoolClient,
    runId: string,
    eventType: string,
    payload: Record<string, unknown>,
  ): Promise<void> {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('run-event:' || $1))`, [runId]);
    await client.query(
      `INSERT INTO run_events (run_id, sequence, event_type, payload)
       VALUES ($1, COALESCE((SELECT max(sequence) + 1 FROM run_events WHERE run_id = $1), 1),
               $2, $3)`,
      [runId, eventType, payload],
    );
  }

  private async transaction<T>(operation: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await operation(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() !== '' ? value : fallback;
}

function taskMode(value: unknown): 'explore' | 'build' | 'review' | 'fix' | 'custom' {
  return value === 'explore' ||
    value === 'build' ||
    value === 'review' ||
    value === 'fix' ||
    value === 'custom'
    ? value
    : 'custom';
}
