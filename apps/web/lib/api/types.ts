export interface ApiErrorPayload {
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export interface ListResponse<T> {
  items: T[];
}

export type TaskMode = 'explore' | 'build' | 'review' | 'fix' | 'custom';
export type MessageRole =
  'user' | 'agent_progress' | 'agent_final' | 'tool_activity' | 'system' | 'error';
export type RunState =
  | 'created'
  | 'queued'
  | 'provisioning'
  | 'cloning'
  | 'preparing'
  | 'analyzing'
  | 'baseline'
  | 'planning'
  | 'executing'
  | 'verifying'
  | 'awaiting_input'
  | 'awaiting_approval'
  | 'publishing'
  | 'completed'
  | 'failed'
  | 'cancel_requested'
  | 'cancelled';

export interface Project {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  defaultBranch: string;
  settings: Record<string, unknown>;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectSource {
  id: string;
  projectId: string;
  type: 'github' | 'gitlab' | 'git_https' | 'git_ssh' | 'local';
  remoteUrl: string;
  defaultBranch: string | null;
  credentialSecretId: string | null;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export type ProjectSourceType = ProjectSource['type'];

export interface CreateProjectInput {
  name: string;
  slug: string;
  description?: string | null;
  defaultBranch?: string;
  source: {
    type: ProjectSourceType;
    remoteUrl: string;
    defaultBranch?: string;
  };
}

export interface ProjectSourceValidation {
  valid?: boolean;
  remoteUrl?: string;
  root?: string;
  currentBranch?: string | null;
}

export interface ProjectDetail extends Project {
  sources: ProjectSource[];
}

export interface GitHubAccount {
  id: number;
  login: string;
  name: string | null;
  avatarUrl: string;
  htmlUrl: string;
}

export interface GitHubConnection {
  connected: boolean;
  oauthConfigured: boolean;
  account: GitHubAccount | null;
  connectedAt: string | null;
}

export interface GitHubRepository {
  id: number;
  name: string;
  fullName: string;
  owner: string;
  private: boolean;
  fork: boolean;
  description: string | null;
  defaultBranch: string;
  cloneUrl: string;
  htmlUrl: string;
  updatedAt: string;
  permissions: {
    pull: boolean;
    push: boolean;
    admin: boolean;
  };
}

export interface GitHubRepositoryList {
  items: GitHubRepository[];
  truncated: boolean;
}

export interface GitHubImportResult {
  project: ProjectDetail;
  imported: boolean;
  index: RepositoryIndex | null;
}

export interface Task {
  id: string;
  projectId: string | null;
  title: string;
  prompt: string;
  mode: TaskMode;
  status: string;
  priority: number;
  metadata: Record<string, unknown>;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TaskMessage {
  id: string;
  taskId: string;
  runId: string | null;
  role: MessageRole;
  content: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface Run {
  id: string;
  taskId: string;
  projectId: string | null;
  providerModelId: string | null;
  state: RunState;
  stateVersion: number;
  attempt: number;
  branchName: string | null;
  baseRevision: string | null;
  resultSummary: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  metadata: Record<string, unknown>;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RunEvent {
  type: string;
  runId: string;
  taskId: string;
  projectId: string;
  timestamp: string;
  payload: Record<string, unknown>;
}

export interface RunApproval {
  id: string;
  runId: string;
  status: 'pending' | 'approved' | 'rejected';
  riskLevel: 'low' | 'medium' | 'high' | 'critical';
  summary: string;
  details: {
    action?: string;
    diffHash?: string;
    toolCall?: {
      name?: string;
      arguments?: Record<string, unknown>;
    };
  };
  requestedAt: string;
}

export interface Provider {
  id: string;
  name: string;
  providerType: 'openai' | 'anthropic' | 'google' | 'openai_compatible' | 'ollama' | 'fake';
  baseUrl: string | null;
  secretId: string | null;
  hasApiKey?: boolean;
  modelCount?: number;
  enabled: boolean;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CreateProviderInput {
  name: string;
  providerType: Provider['providerType'];
  baseUrl?: string | null;
  apiKey?: string | null;
  secretId?: string | null;
  enabled?: boolean;
  config?: Record<string, unknown>;
  discoverModels?: boolean;
}

export interface ProviderModel {
  id: string;
  providerConfigId: string;
  modelId: string;
  displayName: string;
  contextWindow: number | null;
  maxOutputTokens: number | null;
  inputCostPerMillion: string | null;
  outputCostPerMillion: string | null;
  capabilities: Record<string, unknown>;
  isDefault: boolean;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Plugin {
  id: string;
  projectId: string | null;
  name: string;
  type: 'mcp_stdio' | 'mcp_http';
  endpoint: string | null;
  command: string | null;
  args: unknown[];
  config: Record<string, unknown>;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SecretMetadata {
  id: string;
  name: string;
  scope: 'global' | 'project' | 'plugin' | 'provider';
  scopeId: string | null;
  keyVersion: number;
  description: string | null;
  configured: true;
  createdAt: string;
  updatedAt: string;
}

export interface ProjectEnvironment {
  id: string;
  projectId: string;
  name: string;
  dockerfilePath: string | null;
  buildContext: string;
  config: Record<string, unknown>;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RepositoryIndex {
  id: string;
  projectId: string;
  sourceId: string | null;
  revision: string;
  status: string;
  fileCount: number;
  symbolCount: number;
  error: string | null;
  metadata: Record<string, unknown>;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface RepositoryFile {
  id: string;
  repositoryIndexId: string;
  projectId: string;
  path: string;
  language: string | null;
  contentHash: string;
  sizeBytes: number;
  lineCount: number | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface RepositorySymbol {
  id: string;
  repositoryFileId: string;
  repositoryIndexId: string;
  projectId: string;
  name: string;
  qualifiedName: string | null;
  kind: string;
  startLine: number;
  endLine: number;
  signature: string | null;
  documentation: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface RepositoryKnowledge {
  id: string;
  projectId: string;
  repositoryIndexId: string | null;
  category: string;
  key: string;
  content: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface CodebaseSearchResult {
  files: RepositoryFile[];
  symbols: RepositorySymbol[];
}

export interface CodebaseTreeFile {
  type: 'file';
  path: string;
  sizeBytes: number;
  language: string | null;
}

export interface CodebaseTree {
  [name: string]: CodebaseTree | CodebaseTreeFile;
}

export interface Artifact {
  id: string;
  projectId: string;
  taskId: string | null;
  runId: string | null;
  type:
    | 'screenshot'
    | 'recording'
    | 'terminal_log'
    | 'test_report'
    | 'build_output'
    | 'patch'
    | 'diff'
    | 'evidence'
    | 'upload'
    | 'other';
  name: string;
  mediaType: string | null;
  storageUri: string;
  sizeBytes: number | null;
  checksum: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface Automation {
  id: string;
  projectId: string;
  name: string;
  trigger: 'manual' | 'cron' | 'webhook' | 'github_event';
  triggerConfig: Record<string, unknown>;
  concurrency: 'allow' | 'skip_if_running' | 'replace_existing' | 'queue';
  taskTemplate: Record<string, unknown>;
  enabled: boolean;
  nextRunAt: string | null;
  lastRunAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationExecution {
  id: string;
  automationId: string;
  taskId: string | null;
  runId: string | null;
  status: string;
  triggerPayload: Record<string, unknown>;
  error: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CreateTaskInput {
  projectId?: string | null;
  title: string;
  prompt: string;
  mode: TaskMode;
  priority?: number;
  metadata?: Record<string, unknown>;
}

export interface CreateRunInput {
  providerModelId?: string;
  branchName?: string;
  baseRevision?: string;
  metadata?: Record<string, unknown>;
}

export interface StartTaskInput extends CreateTaskInput {
  providerModelId?: string;
  runMetadata?: Record<string, unknown>;
}

export interface StartTaskResponse {
  task: Task;
  message: TaskMessage;
  run: Run;
}

export interface CreateAutomationInput {
  projectId: string;
  name: string;
  trigger: Automation['trigger'];
  triggerConfig?: Record<string, unknown>;
  concurrency?: Automation['concurrency'];
  taskTemplate: Record<string, unknown>;
  enabled?: boolean;
  nextRunAt?: string | null;
}
