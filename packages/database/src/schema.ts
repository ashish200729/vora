import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

// Kept local so drizzle-kit can evaluate this schema without loading another
// workspace package. These tuples are checked against shared domain types where
// they are consumed by runtime helpers.
const PROVIDER_TYPES = [
  'openai',
  'anthropic',
  'google',
  'openai_compatible',
  'ollama',
  'fake',
] as const;
const PROJECT_SOURCE_TYPES = ['github', 'gitlab', 'git_https', 'git_ssh', 'local'] as const;
const SECRET_SCOPES = ['global', 'project', 'plugin', 'provider'] as const;
const TASK_MODES = ['explore', 'build', 'review', 'fix', 'custom'] as const;
const MESSAGE_ROLES = [
  'user',
  'agent_progress',
  'agent_final',
  'tool_activity',
  'system',
  'error',
] as const;
const RUN_STATES = [
  'created',
  'queued',
  'provisioning',
  'cloning',
  'preparing',
  'analyzing',
  'baseline',
  'planning',
  'executing',
  'verifying',
  'awaiting_input',
  'awaiting_approval',
  'publishing',
  'completed',
  'failed',
  'cancel_requested',
  'cancelled',
] as const;
const VERIFICATION_OUTCOMES = [
  'verified',
  'verified_with_preexisting_failures',
  'partially_verified',
  'unverified',
  'failed',
] as const;
const ARTIFACT_TYPES = [
  'screenshot',
  'recording',
  'terminal_log',
  'test_report',
  'build_output',
  'patch',
  'diff',
  'evidence',
  'upload',
  'other',
] as const;
const PLUGIN_TYPES = ['mcp_stdio', 'mcp_http'] as const;
const AUTOMATION_TRIGGERS = ['manual', 'cron', 'webhook', 'github_event'] as const;
const AUTOMATION_CONCURRENCY = ['allow', 'skip_if_running', 'replace_existing', 'queue'] as const;
const AUDIT_ACTORS = ['local_operator', 'automation', 'api_client', 'system', 'worker'] as const;
const TOOL_PERMISSION_CATEGORIES = [
  'read',
  'write',
  'command',
  'git',
  'verification',
  'browser',
  'plugin',
] as const;
const RISK_LEVELS = ['low', 'medium', 'high', 'critical'] as const;

export const providerTypeEnum = pgEnum('provider_type', PROVIDER_TYPES);
export const projectSourceTypeEnum = pgEnum('project_source_type', PROJECT_SOURCE_TYPES);
export const secretScopeEnum = pgEnum('secret_scope', SECRET_SCOPES);
export const taskModeEnum = pgEnum('task_mode', TASK_MODES);
export const messageRoleEnum = pgEnum('message_role', MESSAGE_ROLES);
export const runStateEnum = pgEnum('run_state', RUN_STATES);
export const verificationOutcomeEnum = pgEnum('verification_outcome', VERIFICATION_OUTCOMES);
export const artifactTypeEnum = pgEnum('artifact_type', ARTIFACT_TYPES);
export const pluginTypeEnum = pgEnum('plugin_type', PLUGIN_TYPES);
export const automationTriggerEnum = pgEnum('automation_trigger', AUTOMATION_TRIGGERS);
export const automationConcurrencyEnum = pgEnum('automation_concurrency', AUTOMATION_CONCURRENCY);
export const auditActorEnum = pgEnum('audit_actor', AUDIT_ACTORS);
export const toolPermissionCategoryEnum = pgEnum(
  'tool_permission_category',
  TOOL_PERMISSION_CATEGORIES,
);
export const riskLevelEnum = pgEnum('risk_level', RISK_LEVELS);

export const systemSettings = pgTable(
  'system_settings',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('system_settings_key_uidx').on(table.key)],
);

export const secrets = pgTable(
  'secrets',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    scope: secretScopeEnum('scope').notNull(),
    scopeId: uuid('scope_id'),
    encryptedValue: text('encrypted_value').notNull(),
    nonce: text('nonce').notNull(),
    authTag: text('auth_tag').notNull(),
    keyVersion: integer('key_version').default(1).notNull(),
    description: text('description'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('secrets_scope_name_uidx').on(table.scope, table.scopeId, table.name),
    index('secrets_scope_idx').on(table.scope, table.scopeId),
  ],
);

export const providerConfigs = pgTable(
  'provider_configs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    providerType: providerTypeEnum('provider_type').notNull(),
    baseUrl: text('base_url'),
    secretId: uuid('secret_id').references(() => secrets.id, { onDelete: 'set null' }),
    enabled: boolean('enabled').default(true).notNull(),
    config: jsonb('config').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('provider_configs_name_uidx').on(table.name)],
);

export const providerModels = pgTable(
  'provider_models',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    providerConfigId: uuid('provider_config_id')
      .notNull()
      .references(() => providerConfigs.id, { onDelete: 'cascade' }),
    modelId: text('model_id').notNull(),
    displayName: text('display_name').notNull(),
    contextWindow: integer('context_window'),
    maxOutputTokens: integer('max_output_tokens'),
    inputCostPerMillion: numeric('input_cost_per_million', { precision: 14, scale: 6 }),
    outputCostPerMillion: numeric('output_cost_per_million', { precision: 14, scale: 6 }),
    capabilities: jsonb('capabilities').default({}).notNull(),
    isDefault: boolean('is_default').default(false).notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('provider_models_provider_model_uidx').on(table.providerConfigId, table.modelId),
  ],
);

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    description: text('description'),
    defaultBranch: text('default_branch').default('main').notNull(),
    settings: jsonb('settings').default({}).notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('projects_slug_uidx').on(table.slug)],
);

export const projectSources = pgTable(
  'project_sources',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    type: projectSourceTypeEnum('type').notNull(),
    remoteUrl: text('remote_url').notNull(),
    defaultBranch: text('default_branch'),
    credentialSecretId: uuid('credential_secret_id').references(() => secrets.id, {
      onDelete: 'set null',
    }),
    config: jsonb('config').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('project_sources_project_url_uidx').on(table.projectId, table.remoteUrl),
    index('project_sources_project_idx').on(table.projectId),
  ],
);

export const projectEnvironments = pgTable(
  'project_environments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    dockerfilePath: text('dockerfile_path'),
    buildContext: text('build_context').default('.').notNull(),
    config: jsonb('config').default({}).notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('project_environments_project_name_uidx').on(table.projectId, table.name),
  ],
);

export const environmentBuilds = pgTable(
  'environment_builds',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    environmentId: uuid('environment_id')
      .notNull()
      .references(() => projectEnvironments.id, { onDelete: 'cascade' }),
    sourceRevision: text('source_revision'),
    status: text('status').default('queued').notNull(),
    imageRef: text('image_ref'),
    error: text('error'),
    metadata: jsonb('metadata').default({}).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('environment_builds_environment_created_idx').on(table.environmentId, table.createdAt),
  ],
);

export const repositoryIndexes = pgTable(
  'repository_indexes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    sourceId: uuid('source_id').references(() => projectSources.id, {
      onDelete: 'set null',
    }),
    revision: text('revision').notNull(),
    status: text('status').default('queued').notNull(),
    fileCount: integer('file_count').default(0).notNull(),
    symbolCount: integer('symbol_count').default(0).notNull(),
    error: text('error'),
    metadata: jsonb('metadata').default({}).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('repository_indexes_project_revision_uidx').on(table.projectId, table.revision),
    index('repository_indexes_project_created_idx').on(table.projectId, table.createdAt),
  ],
);

export const repositoryFiles = pgTable(
  'repository_files',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    repositoryIndexId: uuid('repository_index_id')
      .notNull()
      .references(() => repositoryIndexes.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    language: text('language'),
    contentHash: text('content_hash').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    lineCount: integer('line_count'),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('repository_files_index_path_uidx').on(table.repositoryIndexId, table.path),
    index('repository_files_project_path_idx').on(table.projectId, table.path),
  ],
);

export const repositorySymbols = pgTable(
  'repository_symbols',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    repositoryFileId: uuid('repository_file_id')
      .notNull()
      .references(() => repositoryFiles.id, { onDelete: 'cascade' }),
    repositoryIndexId: uuid('repository_index_id')
      .notNull()
      .references(() => repositoryIndexes.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    qualifiedName: text('qualified_name'),
    kind: text('kind').notNull(),
    startLine: integer('start_line').notNull(),
    endLine: integer('end_line').notNull(),
    signature: text('signature'),
    documentation: text('documentation'),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('repository_symbols_project_name_idx').on(table.projectId, table.name),
    index('repository_symbols_file_idx').on(table.repositoryFileId),
  ],
);

export const repositoryKnowledge = pgTable(
  'repository_knowledge',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    repositoryIndexId: uuid('repository_index_id').references(() => repositoryIndexes.id, {
      onDelete: 'cascade',
    }),
    category: text('category').notNull(),
    key: text('key').notNull(),
    content: text('content').notNull(),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('repository_knowledge_project_category_key_uidx').on(
      table.projectId,
      table.category,
      table.key,
    ),
  ],
);

export const tasks = pgTable(
  'tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    prompt: text('prompt').notNull(),
    mode: taskModeEnum('mode').notNull(),
    status: text('status').default('open').notNull(),
    priority: integer('priority').default(0).notNull(),
    metadata: jsonb('metadata').default({}).notNull(),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('tasks_project_updated_idx').on(table.projectId, table.updatedAt)],
);

export const runs = pgTable(
  'runs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    providerModelId: uuid('provider_model_id').references(() => providerModels.id, {
      onDelete: 'set null',
    }),
    state: runStateEnum('state').default('created').notNull(),
    stateVersion: integer('state_version').default(0).notNull(),
    attempt: integer('attempt').default(1).notNull(),
    branchName: text('branch_name'),
    baseRevision: text('base_revision'),
    resultSummary: text('result_summary'),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    metadata: jsonb('metadata').default({}).notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('runs_task_created_idx').on(table.taskId, table.createdAt),
    index('runs_project_state_idx').on(table.projectId, table.state),
  ],
);

export const taskMessages = pgTable(
  'task_messages',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    runId: uuid('run_id').references(() => runs.id, { onDelete: 'set null' }),
    role: messageRoleEnum('role').notNull(),
    content: text('content').notNull(),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('task_messages_task_created_idx').on(table.taskId, table.createdAt)],
);

export const taskAttachments = pgTable(
  'task_attachments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    taskId: uuid('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    messageId: uuid('message_id').references(() => taskMessages.id, {
      onDelete: 'cascade',
    }),
    name: text('name').notNull(),
    mediaType: text('media_type').notNull(),
    storageUri: text('storage_uri').notNull(),
    sizeBytes: integer('size_bytes').notNull(),
    checksum: text('checksum'),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('task_attachments_task_idx').on(table.taskId)],
);

export const runStateHistory = pgTable(
  'run_state_history',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    fromState: runStateEnum('from_state'),
    toState: runStateEnum('to_state').notNull(),
    version: integer('version').notNull(),
    reason: text('reason'),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('run_state_history_run_version_uidx').on(table.runId, table.version),
    index('run_state_history_run_created_idx').on(table.runId, table.createdAt),
  ],
);

export const runSteps = pgTable(
  'run_steps',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    sequence: integer('sequence').notNull(),
    name: text('name').notNull(),
    kind: text('kind').notNull(),
    status: text('status').default('pending').notNull(),
    input: jsonb('input'),
    output: jsonb('output'),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('run_steps_run_sequence_uidx').on(table.runId, table.sequence)],
);

export const runEvents = pgTable(
  'run_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    sequence: integer('sequence').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('run_events_run_sequence_uidx').on(table.runId, table.sequence),
    index('run_events_run_sequence_id_idx').on(table.runId, table.sequence, table.id),
  ],
);

export const runCheckpoints = pgTable(
  'run_checkpoints',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    sequence: integer('sequence').notNull(),
    state: runStateEnum('state').notNull(),
    snapshot: jsonb('snapshot').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('run_checkpoints_run_sequence_uidx').on(table.runId, table.sequence)],
);

export const toolCalls = pgTable(
  'tool_calls',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    runStepId: uuid('run_step_id').references(() => runSteps.id, {
      onDelete: 'set null',
    }),
    externalCallId: text('external_call_id'),
    toolName: text('tool_name').notNull(),
    permissionCategory: toolPermissionCategoryEnum('permission_category').notNull(),
    status: text('status').default('pending').notNull(),
    input: jsonb('input').notNull(),
    output: jsonb('output'),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('tool_calls_run_created_idx').on(table.runId, table.createdAt),
    uniqueIndex('tool_calls_run_external_uidx')
      .on(table.runId, table.externalCallId)
      .where(sql`${table.externalCallId} is not null`),
  ],
);

export const processes = pgTable(
  'processes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    toolCallId: uuid('tool_call_id').references(() => toolCalls.id, {
      onDelete: 'set null',
    }),
    command: text('command').notNull(),
    cwd: text('cwd'),
    pid: integer('pid'),
    status: text('status').default('created').notNull(),
    exitCode: integer('exit_code'),
    signal: text('signal'),
    stdout: text('stdout'),
    stderr: text('stderr'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('processes_run_created_idx').on(table.runId, table.createdAt)],
);

export const fileChanges = pgTable(
  'file_changes',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    changeType: text('change_type').notNull(),
    beforeHash: text('before_hash'),
    afterHash: text('after_hash'),
    patch: text('patch'),
    additions: integer('additions').default(0).notNull(),
    deletions: integer('deletions').default(0).notNull(),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('file_changes_run_path_uidx').on(table.runId, table.path),
    index('file_changes_run_idx').on(table.runId),
  ],
);

export const testResults = pgTable(
  'test_results',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    runStepId: uuid('run_step_id').references(() => runSteps.id, {
      onDelete: 'set null',
    }),
    suite: text('suite'),
    name: text('name').notNull(),
    status: text('status').notNull(),
    durationMs: integer('duration_ms'),
    output: text('output'),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('test_results_run_created_idx').on(table.runId, table.createdAt)],
);

export const verificationResults = pgTable(
  'verification_results',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    outcome: verificationOutcomeEnum('outcome').notNull(),
    summary: text('summary').notNull(),
    checks: jsonb('checks').default([]).notNull(),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('verification_results_run_created_idx').on(table.runId, table.createdAt)],
);

export const artifacts = pgTable(
  'artifacts',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'cascade' }),
    runId: uuid('run_id').references(() => runs.id, { onDelete: 'cascade' }),
    type: artifactTypeEnum('type').notNull(),
    name: text('name').notNull(),
    mediaType: text('media_type'),
    storageUri: text('storage_uri').notNull(),
    sizeBytes: integer('size_bytes'),
    checksum: text('checksum'),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('artifacts_run_type_idx').on(table.runId, table.type),
    index('artifacts_task_created_idx').on(table.taskId, table.createdAt),
  ],
);

export const modelUsage = pgTable(
  'model_usage',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    providerConfigId: uuid('provider_config_id').references(() => providerConfigs.id, {
      onDelete: 'set null',
    }),
    providerModelId: uuid('provider_model_id').references(() => providerModels.id, {
      onDelete: 'set null',
    }),
    operation: text('operation'),
    inputTokens: integer('input_tokens').default(0).notNull(),
    outputTokens: integer('output_tokens').default(0).notNull(),
    cachedInputTokens: integer('cached_input_tokens').default(0).notNull(),
    totalTokens: integer('total_tokens').default(0).notNull(),
    costUsd: numeric('cost_usd', { precision: 14, scale: 8 }),
    latencyMs: integer('latency_ms'),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('model_usage_run_created_idx').on(table.runId, table.createdAt)],
);

export const plugins = pgTable(
  'plugins',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id').references(() => projects.id, {
      onDelete: 'cascade',
    }),
    name: text('name').notNull(),
    type: pluginTypeEnum('type').notNull(),
    endpoint: text('endpoint'),
    command: text('command'),
    args: jsonb('args').default([]).notNull(),
    config: jsonb('config').default({}).notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('plugins_project_name_uidx').on(table.projectId, table.name)],
);

export const pluginTools = pgTable(
  'plugin_tools',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    pluginId: uuid('plugin_id')
      .notNull()
      .references(() => plugins.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description'),
    inputSchema: jsonb('input_schema').notNull(),
    permissionCategory: toolPermissionCategoryEnum('permission_category').notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex('plugin_tools_plugin_name_uidx').on(table.pluginId, table.name)],
);

export const automations = pgTable(
  'automations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    trigger: automationTriggerEnum('trigger').notNull(),
    triggerConfig: jsonb('trigger_config').default({}).notNull(),
    concurrency: automationConcurrencyEnum('concurrency').default('skip_if_running').notNull(),
    taskTemplate: jsonb('task_template').notNull(),
    enabled: boolean('enabled').default(true).notNull(),
    nextRunAt: timestamp('next_run_at', { withTimezone: true }),
    lastRunAt: timestamp('last_run_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('automations_project_name_uidx').on(table.projectId, table.name),
    index('automations_enabled_next_run_idx').on(table.enabled, table.nextRunAt),
  ],
);

export const automationExecutions = pgTable(
  'automation_executions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    automationId: uuid('automation_id')
      .notNull()
      .references(() => automations.id, { onDelete: 'cascade' }),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    runId: uuid('run_id').references(() => runs.id, { onDelete: 'set null' }),
    status: text('status').default('queued').notNull(),
    triggerPayload: jsonb('trigger_payload').default({}).notNull(),
    error: text('error'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('automation_executions_automation_created_idx').on(table.automationId, table.createdAt),
  ],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    scope: text('scope').notNull(),
    key: text('key').notNull(),
    requestHash: text('request_hash').notNull(),
    responseStatus: integer('response_status'),
    responseBody: jsonb('response_body'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('idempotency_keys_scope_key_uidx').on(table.scope, table.key),
    index('idempotency_keys_expires_idx').on(table.expiresAt),
  ],
);

export const outboxEvents = pgTable(
  'outbox_events',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    aggregateType: text('aggregate_type').notNull(),
    aggregateId: uuid('aggregate_id').notNull(),
    eventType: text('event_type').notNull(),
    payload: jsonb('payload').notNull(),
    status: text('status').default('pending').notNull(),
    attempts: integer('attempts').default(0).notNull(),
    availableAt: timestamp('available_at', { withTimezone: true }).defaultNow().notNull(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
    lastError: text('last_error'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('outbox_events_dispatch_idx').on(table.status, table.availableAt, table.createdAt),
    index('outbox_events_aggregate_idx').on(table.aggregateType, table.aggregateId),
  ],
);

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorType: auditActorEnum('actor_type').notNull(),
    actorId: text('actor_id'),
    action: text('action').notNull(),
    resourceType: text('resource_type').notNull(),
    resourceId: uuid('resource_id'),
    requestId: text('request_id'),
    ipAddress: text('ip_address'),
    metadata: jsonb('metadata').default({}).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('audit_logs_resource_created_idx').on(
      table.resourceType,
      table.resourceId,
      table.createdAt,
    ),
  ],
);

export const workerLeases = pgTable(
  'worker_leases',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    resourceType: text('resource_type').notNull(),
    resourceId: uuid('resource_id').notNull(),
    workerId: text('worker_id').notNull(),
    leaseToken: uuid('lease_token').defaultRandom().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    heartbeatAt: timestamp('heartbeat_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('worker_leases_resource_uidx').on(table.resourceType, table.resourceId),
    uniqueIndex('worker_leases_token_uidx').on(table.leaseToken),
    index('worker_leases_expires_idx').on(table.expiresAt),
  ],
);

export const approvals = pgTable(
  'approvals',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    runId: uuid('run_id')
      .notNull()
      .references(() => runs.id, { onDelete: 'cascade' }),
    toolCallId: uuid('tool_call_id').references(() => toolCalls.id, {
      onDelete: 'set null',
    }),
    status: text('status').default('pending').notNull(),
    riskLevel: riskLevelEnum('risk_level').notNull(),
    summary: text('summary').notNull(),
    details: jsonb('details').default({}).notNull(),
    decisionReason: text('decision_reason'),
    requestedAt: timestamp('requested_at', { withTimezone: true }).defaultNow().notNull(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index('approvals_run_status_idx').on(table.runId, table.status)],
);

export const schema = {
  systemSettings,
  providerConfigs,
  providerModels,
  secrets,
  projects,
  projectSources,
  projectEnvironments,
  environmentBuilds,
  repositoryIndexes,
  repositoryFiles,
  repositorySymbols,
  repositoryKnowledge,
  tasks,
  taskMessages,
  taskAttachments,
  runs,
  runStateHistory,
  runSteps,
  runEvents,
  runCheckpoints,
  toolCalls,
  processes,
  fileChanges,
  testResults,
  verificationResults,
  artifacts,
  modelUsage,
  plugins,
  pluginTools,
  automations,
  automationExecutions,
  idempotencyKeys,
  outboxEvents,
  auditLogs,
  workerLeases,
  approvals,
};
