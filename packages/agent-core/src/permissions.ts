import type { AgentTool } from '@vora/agent-tools';
import { TASK_MODE_PERMISSIONS, type RiskLevel, type TaskMode } from '@vora/shared-types';

export interface ToolPermissionDecision {
  allowed: boolean;
  reason?: string;
}

export class AgentPermissionError extends Error {
  readonly code = 'PERMISSION_DENIED';

  constructor(message: string) {
    super(message);
    this.name = 'AgentPermissionError';
  }
}

export function checkToolPermission(
  mode: TaskMode,
  tool: Pick<AgentTool, 'permission' | 'mutatesState'>,
): ToolPermissionDecision {
  const policy = TASK_MODE_PERMISSIONS[mode];
  let allowed = true;
  switch (tool.permission) {
    case 'read':
      break;
    case 'write':
      allowed = policy.allowWrite;
      break;
    case 'command':
    case 'verification':
      allowed = policy.allowCommands;
      break;
    case 'git':
      allowed = !tool.mutatesState || policy.allowGitMutations;
      break;
    case 'browser':
      allowed = policy.allowBrowser;
      break;
    case 'plugin':
      allowed = mode === 'custom';
      break;
  }
  return allowed
    ? { allowed: true }
    : {
        allowed: false,
        reason: `${tool.permission} tool is not permitted in ${mode} mode`,
      };
}

export function assertAgentToolPermission(
  mode: TaskMode,
  tool: Pick<AgentTool, 'permission' | 'mutatesState'>,
): void {
  const decision = checkToolPermission(mode, tool);
  if (!decision.allowed) throw new AgentPermissionError(decision.reason ?? 'Tool is not permitted');
}

export function permittedTools<T extends AgentTool>(mode: TaskMode, tools: readonly T[]): T[] {
  return tools.filter((tool) => checkToolPermission(mode, tool).allowed);
}

function referencesProtectedPath(input: unknown): boolean {
  const serialized = JSON.stringify(input);
  return /(^|["/])(\.env|secrets?|credentials?|production|\.github\/workflows)(["/.-]|$)/i.test(
    serialized,
  );
}

export function toolRequiresApproval(
  tool: Pick<AgentTool, 'name' | 'permission' | 'mutatesState' | 'mayRequireApproval'>,
  input: unknown,
  risk: RiskLevel,
): boolean {
  if (!tool.mayRequireApproval) return false;
  if (risk === 'critical' || risk === 'high') return true;
  if (referencesProtectedPath(input)) return true;
  if (tool.name === 'delete_file' || tool.name === 'git_push' || tool.name === 'git_commit') {
    return true;
  }
  return tool.mutatesState && (tool.permission === 'command' || tool.permission === 'git');
}
