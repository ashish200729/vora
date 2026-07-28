import { createHash } from 'node:crypto';
import type { RiskLevel, TaskMode, VerificationOutcome } from '@vora/shared-types';
import type { BaselineSnapshot } from './baseline.js';
import type { LoopCounters } from './checkpoint.js';
import type { RiskAssessment } from './risk.js';
import type { VerificationCheck } from './verification.js';

export interface ToolEvidence {
  toolCallId: string;
  toolName: string;
  status: 'completed' | 'failed';
  durationMs: number;
  mutatesState: boolean;
  permission: string;
  outputHash?: string;
  error?: string;
}

export interface EvidenceManifest {
  version: 1;
  runId: string;
  taskId: string;
  mode: TaskMode;
  generatedAt: string;
  patchOnly: boolean;
  summary: string;
  baseline: BaselineSnapshot;
  verification: {
    outcome: VerificationOutcome;
    checks: VerificationCheck[];
  };
  risk: {
    level: RiskLevel;
    score: number;
    signals: RiskAssessment['signals'];
  };
  changes: RiskAssessment['summary'];
  counters: LoopCounters;
  tools: ToolEvidence[];
  manifestHash: string;
}

export interface EvidenceManifestInput {
  runId: string;
  taskId: string;
  mode: TaskMode;
  generatedAt: string;
  patchOnly: boolean;
  summary: string;
  baseline: BaselineSnapshot;
  verification: VerificationOutcome;
  checks: readonly VerificationCheck[];
  risk: RiskAssessment;
  counters: LoopCounters;
  tools: readonly ToolEvidence[];
}

export function hashEvidenceValue(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

export function buildEvidenceManifest(input: EvidenceManifestInput): EvidenceManifest {
  const withoutHash = {
    version: 1 as const,
    runId: input.runId,
    taskId: input.taskId,
    mode: input.mode,
    generatedAt: input.generatedAt,
    patchOnly: input.patchOnly,
    summary: input.summary,
    baseline: input.baseline,
    verification: {
      outcome: input.verification,
      checks: [...input.checks],
    },
    risk: {
      level: input.risk.level,
      score: input.risk.score,
      signals: input.risk.signals,
    },
    changes: input.risk.summary,
    counters: { ...input.counters },
    tools: [...input.tools],
  };
  return {
    ...withoutHash,
    manifestHash: hashEvidenceValue(withoutHash),
  };
}
