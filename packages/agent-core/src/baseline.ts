import { createHash } from 'node:crypto';
import type { AgentToolRegistry } from '@vora/agent-tools';
import { TASK_MODE_PERMISSIONS, type TaskMode } from '@vora/shared-types';
import { verificationCheckFromToolResult, type VerificationCheck } from './verification.js';

export interface BaselineSnapshot {
  capturedAt: string;
  enabled: boolean;
  gitStatus?: string;
  gitDiff?: string;
  diffHash?: string;
  fileCount?: number;
  verificationChecks: VerificationCheck[];
  errors: string[];
}

export interface BaselineCaptureOptions {
  verificationToolNames?: readonly string[];
  toolTimeoutMs?: number;
}

function contentFromResult(result: unknown): string | undefined {
  if (typeof result !== 'object' || result === null) return undefined;
  const content = Reflect.get(result, 'content');
  return typeof content === 'string' ? content : undefined;
}

async function captureText(
  registry: AgentToolRegistry,
  toolName: string,
  input: unknown,
  errors: string[],
): Promise<string | undefined> {
  if (!registry.get(toolName)) return undefined;
  try {
    return contentFromResult(await registry.execute(toolName, input));
  } catch (error) {
    errors.push(`${toolName}: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
}

export async function captureBaseline(
  registry: AgentToolRegistry,
  mode: TaskMode,
  now: () => Date = () => new Date(),
  options: BaselineCaptureOptions = {},
): Promise<BaselineSnapshot> {
  const enabled = TASK_MODE_PERMISSIONS[mode].allowBaseline;
  const errors: string[] = [];
  if (!enabled) {
    return {
      capturedAt: now().toISOString(),
      enabled,
      verificationChecks: [],
      errors,
    };
  }

  const [gitStatus, gitDiff, fileResult] = await Promise.all([
    captureText(registry, 'git_status', {}, errors),
    captureText(registry, 'git_diff', { args: [] }, errors),
    registry.get('list_files')
      ? registry.execute('list_files', { path: '.' }).catch((error: unknown) => {
          errors.push(`list_files: ${error instanceof Error ? error.message : String(error)}`);
          return undefined;
        })
      : Promise.resolve(undefined),
  ]);
  const files =
    typeof fileResult === 'object' && fileResult !== null
      ? Reflect.get(fileResult, 'files')
      : undefined;
  const verificationChecks: VerificationCheck[] = [];
  for (const toolName of options.verificationToolNames ?? ['run_tests']) {
    const tool = registry.get(toolName);
    if (!tool) continue;
    const startedAt = now().getTime();
    let timer: NodeJS.Timeout | undefined;
    try {
      const timeoutMs = Math.min(
        tool.defaultTimeoutMs,
        options.toolTimeoutMs ?? tool.defaultTimeoutMs,
      );
      const timeout = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${toolName} baseline timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      });
      const result = await Promise.race([registry.execute(toolName, {}), timeout]);
      verificationChecks.push(
        verificationCheckFromToolResult({
          name: toolName,
          result,
          durationMs: Math.max(0, now().getTime() - startedAt),
          preexisting: true,
        }),
      );
    } catch (error) {
      verificationChecks.push(
        verificationCheckFromToolResult({
          name: toolName,
          error,
          durationMs: Math.max(0, now().getTime() - startedAt),
          preexisting: true,
        }),
      );
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  }
  return {
    capturedAt: now().toISOString(),
    enabled,
    gitStatus,
    gitDiff,
    diffHash:
      gitDiff === undefined ? undefined : createHash('sha256').update(gitDiff).digest('hex'),
    fileCount: Array.isArray(files) ? files.length : undefined,
    verificationChecks,
    errors,
  };
}
