import type { VerificationOutcome } from '@vora/shared-types';

export interface VerificationCheck {
  name: string;
  passed: boolean;
  exitCode: number | null;
  summary?: string;
  preexisting: boolean;
  durationMs: number;
  toolCallId?: string;
}

interface CommandLikeResult {
  exitCode?: unknown;
  timedOut?: unknown;
  passed?: unknown;
  success?: unknown;
  stdout?: unknown;
  stderr?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function summarizeResult(result: CommandLikeResult): string | undefined {
  const stdout = typeof result.stdout === 'string' ? result.stdout.trim() : '';
  const stderr = typeof result.stderr === 'string' ? result.stderr.trim() : '';
  const summary = [stdout, stderr].filter(Boolean).join('\n');
  return summary.length === 0 ? undefined : summary.slice(0, 4_000);
}

export function verificationCheckFromToolResult(input: {
  name: string;
  result?: unknown;
  error?: unknown;
  durationMs: number;
  toolCallId?: string;
  preexisting?: boolean;
}): VerificationCheck {
  if (input.error !== undefined) {
    return {
      name: input.name,
      passed: false,
      exitCode: null,
      summary: input.error instanceof Error ? input.error.message : String(input.error),
      preexisting: input.preexisting ?? false,
      durationMs: input.durationMs,
      toolCallId: input.toolCallId,
    };
  }

  const result: CommandLikeResult = isRecord(input.result) ? input.result : {};
  const exitCode = typeof result.exitCode === 'number' ? result.exitCode : null;
  const passed =
    result.timedOut === true
      ? false
      : typeof result.passed === 'boolean'
        ? result.passed
        : typeof result.success === 'boolean'
          ? result.success
          : exitCode === null
            ? true
            : exitCode === 0;
  return {
    name: input.name,
    passed,
    exitCode,
    summary: summarizeResult(result),
    preexisting: input.preexisting ?? false,
    durationMs: input.durationMs,
    toolCallId: input.toolCallId,
  };
}

export function evaluateVerification(checks: readonly VerificationCheck[]): VerificationOutcome {
  if (checks.length === 0) return 'unverified';
  const passed = checks.filter((check) => check.passed);
  const failed = checks.filter((check) => !check.passed);
  if (failed.length === 0) return 'verified';
  if (failed.every((check) => check.preexisting)) return 'verified_with_preexisting_failures';
  if (passed.length > 0) return 'partially_verified';
  return 'failed';
}

export function isVerificationAcceptable(
  outcome: VerificationOutcome,
  allowPartial = false,
): boolean {
  return (
    outcome === 'verified' ||
    outcome === 'verified_with_preexisting_failures' ||
    (allowPartial && outcome === 'partially_verified')
  );
}
