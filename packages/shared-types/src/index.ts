import { z } from 'zod';

export type Result<T, E = Error> = { success: true; data: T } | { success: false; error: E };

export type Nullable<T> = T | null;

export type Optional<T> = T | undefined;

export interface OffsetPaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** @deprecated Prefer CursorPage for large timelines; kept for compatibility. */
export type PaginatedResponse<T> = OffsetPaginatedResponse<T>;

export interface CursorPage<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export const cursorPaginationQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type CursorPaginationQuery = z.infer<typeof cursorPaginationQuerySchema>;

/** Run lifecycle states */
export const RUN_STATES = [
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

export type RunState = (typeof RUN_STATES)[number];

export const TERMINAL_RUN_STATES = ['completed', 'failed', 'cancelled'] as const;
export type TerminalRunState = (typeof TERMINAL_RUN_STATES)[number];

export const TASK_MODES = ['explore', 'build', 'review', 'fix', 'custom'] as const;
export type TaskMode = (typeof TASK_MODES)[number];

export const PROJECT_SOURCE_TYPES = ['github', 'gitlab', 'git_https', 'git_ssh', 'local'] as const;
export type ProjectSourceType = (typeof PROJECT_SOURCE_TYPES)[number];

export const MESSAGE_ROLES = [
  'user',
  'agent_progress',
  'agent_final',
  'tool_activity',
  'system',
  'error',
] as const;
export type MessageRole = (typeof MESSAGE_ROLES)[number];

export const SECRET_SCOPES = ['global', 'project', 'plugin', 'provider'] as const;
export type SecretScope = (typeof SECRET_SCOPES)[number];

export const RISK_LEVELS = ['low', 'medium', 'high', 'critical'] as const;
export type RiskLevel = (typeof RISK_LEVELS)[number];

export const VERIFICATION_OUTCOMES = [
  'verified',
  'verified_with_preexisting_failures',
  'partially_verified',
  'unverified',
  'failed',
] as const;
export type VerificationOutcome = (typeof VERIFICATION_OUTCOMES)[number];

export const PLUGIN_TYPES = ['mcp_stdio', 'mcp_http'] as const;
export type PluginType = (typeof PLUGIN_TYPES)[number];

export const AUTOMATION_TRIGGERS = ['manual', 'cron', 'webhook', 'github_event'] as const;
export type AutomationTrigger = (typeof AUTOMATION_TRIGGERS)[number];

export const AUTOMATION_CONCURRENCY = [
  'allow',
  'skip_if_running',
  'replace_existing',
  'queue',
] as const;
export type AutomationConcurrency = (typeof AUTOMATION_CONCURRENCY)[number];

export const PROVIDER_TYPES = [
  'openai',
  'anthropic',
  'google',
  'openai_compatible',
  'ollama',
  'fake',
] as const;
export type ProviderType = (typeof PROVIDER_TYPES)[number];

export const ARTIFACT_TYPES = [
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
export type ArtifactType = (typeof ARTIFACT_TYPES)[number];

export const AUDIT_ACTORS = [
  'local_operator',
  'automation',
  'api_client',
  'system',
  'worker',
] as const;
export type AuditActor = (typeof AUDIT_ACTORS)[number];

export const TOOL_PERMISSION_CATEGORIES = [
  'read',
  'write',
  'command',
  'git',
  'verification',
  'browser',
  'plugin',
] as const;
export type ToolPermissionCategory = (typeof TOOL_PERMISSION_CATEGORIES)[number];

export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'NOT_FOUND',
  'PROJECT_NOT_FOUND',
  'TASK_NOT_FOUND',
  'RUN_NOT_FOUND',
  'PROVIDER_NOT_FOUND',
  'SECRET_NOT_FOUND',
  'PLUGIN_NOT_FOUND',
  'AUTOMATION_NOT_FOUND',
  'PROJECT_REQUIRED',
  'INVALID_STATE_TRANSITION',
  'IDEMPOTENCY_CONFLICT',
  'PERMISSION_DENIED',
  'PATH_TRAVERSAL',
  'SECRET_REDACTED',
  'RUNNER_UNAVAILABLE',
  'PROVIDER_ERROR',
  'RATE_LIMITED',
  'TIMEOUT',
  'CANCELLED',
  'INTERNAL_ERROR',
  'CONFLICT',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_MEDIA_TYPE',
  'APPROVAL_REQUIRED',
  'VERIFICATION_FAILED',
  'DOCKER_UNAVAILABLE',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: {
    code: ErrorCode | string;
    message: string;
    details?: Record<string, unknown>;
    requestId?: string;
  };
}

export const taskModeSchema = z.enum(TASK_MODES);
export const runStateSchema = z.enum(RUN_STATES);
export const projectSourceTypeSchema = z.enum(PROJECT_SOURCE_TYPES);
export const messageRoleSchema = z.enum(MESSAGE_ROLES);
export const riskLevelSchema = z.enum(RISK_LEVELS);
export const verificationOutcomeSchema = z.enum(VERIFICATION_OUTCOMES);
export const providerTypeSchema = z.enum(PROVIDER_TYPES);
export const pluginTypeSchema = z.enum(PLUGIN_TYPES);
export const automationTriggerSchema = z.enum(AUTOMATION_TRIGGERS);
export const secretScopeSchema = z.enum(SECRET_SCOPES);
export const artifactTypeSchema = z.enum(ARTIFACT_TYPES);

/** Permissions enforced by task mode (backend, not prompt-only). */
export const TASK_MODE_PERMISSIONS: Record<
  TaskMode,
  {
    allowWrite: boolean;
    allowCommands: boolean;
    allowGitMutations: boolean;
    allowBaseline: boolean;
    allowPublish: boolean;
    allowBrowser: boolean;
  }
> = {
  explore: {
    allowWrite: false,
    allowCommands: false,
    allowGitMutations: false,
    allowBaseline: false,
    allowPublish: false,
    allowBrowser: false,
  },
  review: {
    allowWrite: false,
    allowCommands: false,
    allowGitMutations: false,
    allowBaseline: false,
    allowPublish: false,
    allowBrowser: false,
  },
  build: {
    allowWrite: true,
    allowCommands: true,
    allowGitMutations: true,
    allowBaseline: true,
    allowPublish: true,
    allowBrowser: true,
  },
  fix: {
    allowWrite: true,
    allowCommands: true,
    allowGitMutations: true,
    allowBaseline: true,
    allowPublish: true,
    allowBrowser: true,
  },
  custom: {
    allowWrite: true,
    allowCommands: true,
    allowGitMutations: true,
    allowBaseline: true,
    allowPublish: true,
    allowBrowser: true,
  },
};

export function isTerminalRunState(state: RunState): state is TerminalRunState {
  return (TERMINAL_RUN_STATES as readonly string[]).includes(state);
}

export function slugifyBranchSegment(input: string, maxLength = 40): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, maxLength) || 'task'
  );
}

export function formatVoraBranch(taskSlug: string, shortRunId: string): string {
  return `vora/${slugifyBranchSegment(taskSlug)}-${shortRunId.slice(0, 8)}`;
}
