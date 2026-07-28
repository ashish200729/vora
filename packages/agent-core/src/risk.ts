import type { RiskLevel, VerificationOutcome } from '@vora/shared-types';

export interface ChangeSummary {
  files: string[];
  filesChanged: number;
  linesAdded: number;
  linesRemoved: number;
}

export interface RiskSignal {
  code: string;
  description: string;
  score: number;
  paths?: string[];
}

export interface RiskAssessment {
  level: RiskLevel;
  score: number;
  signals: RiskSignal[];
  summary: ChangeSummary;
}

export interface RiskInput {
  diff?: string;
  summary?: ChangeSummary;
  verification: VerificationOutcome;
  toolFailures?: number;
}

const MIGRATION_PATTERN = /(^|\/)(migrations?|schema)(\/|\.|$)/i;
const AUTH_PATTERN = /(^|\/)(auth|authorization|session|oauth|permissions?)(\/|\.|-|$)/i;
const INFRA_PATTERN =
  /(^|\/)(docker|k8s|kubernetes|terraform|infra|deploy|\.github\/workflows)(\/|\.|-|$)/i;
const LOCKFILE_PATTERN = /(^|\/)(pnpm-lock\.yaml|package-lock\.json|yarn\.lock|bun\.lockb?)$/i;
const PROTECTED_PATTERN =
  /(^|\/)(\.env|secrets?|credentials?|private[-_.]?key|production)(\/|\.|-|$)/i;

export function summarizeUnifiedDiff(diff: string): ChangeSummary {
  const files = new Set<string>();
  let linesAdded = 0;
  let linesRemoved = 0;
  for (const line of diff.split('\n')) {
    if (line.startsWith('+++ b/')) files.add(line.slice(6));
    else if (line.startsWith('--- a/')) files.add(line.slice(6));
    else if (line.startsWith('+') && !line.startsWith('+++')) linesAdded += 1;
    else if (line.startsWith('-') && !line.startsWith('---')) linesRemoved += 1;
  }
  return {
    files: [...files].sort(),
    filesChanged: files.size,
    linesAdded,
    linesRemoved,
  };
}

function addPathSignal(
  signals: RiskSignal[],
  summary: ChangeSummary,
  pattern: RegExp,
  signal: Omit<RiskSignal, 'paths'>,
): void {
  const paths = summary.files.filter((path) => pattern.test(path));
  if (paths.length > 0) signals.push({ ...signal, paths });
}

function levelForScore(score: number): RiskLevel {
  if (score >= 10) return 'critical';
  if (score >= 6) return 'high';
  if (score >= 3) return 'medium';
  return 'low';
}

export function assessRisk(input: RiskInput): RiskAssessment {
  const summary = input.summary ?? summarizeUnifiedDiff(input.diff ?? '');
  const signals: RiskSignal[] = [];
  if (summary.filesChanged >= 20) {
    signals.push({
      code: 'broad_change',
      description: `${summary.filesChanged} files changed`,
      score: 3,
    });
  } else if (summary.filesChanged >= 8) {
    signals.push({
      code: 'multi_file_change',
      description: `${summary.filesChanged} files changed`,
      score: 2,
    });
  }
  const changedLines = summary.linesAdded + summary.linesRemoved;
  if (changedLines >= 1_000) {
    signals.push({ code: 'large_diff', description: `${changedLines} changed lines`, score: 3 });
  } else if (changedLines >= 300) {
    signals.push({ code: 'sizeable_diff', description: `${changedLines} changed lines`, score: 2 });
  }

  addPathSignal(signals, summary, MIGRATION_PATTERN, {
    code: 'migration',
    description: 'Database migration or schema changes',
    score: 3,
  });
  addPathSignal(signals, summary, AUTH_PATTERN, {
    code: 'auth',
    description: 'Authentication or authorization changes',
    score: 4,
  });
  addPathSignal(signals, summary, INFRA_PATTERN, {
    code: 'infrastructure',
    description: 'Infrastructure or deployment changes',
    score: 3,
  });
  addPathSignal(signals, summary, LOCKFILE_PATTERN, {
    code: 'lockfile',
    description: 'Dependency lockfile changed',
    score: 1,
  });
  addPathSignal(signals, summary, PROTECTED_PATTERN, {
    code: 'protected_path',
    description: 'Protected or secret-bearing path changed',
    score: 6,
  });

  if (input.verification === 'unverified') {
    signals.push({ code: 'unverified', description: 'No verification evidence', score: 3 });
  } else if (input.verification === 'partially_verified') {
    signals.push({
      code: 'partial_verification',
      description: 'Verification was incomplete',
      score: 2,
    });
  } else if (input.verification === 'failed') {
    signals.push({ code: 'failed_verification', description: 'Verification failed', score: 6 });
  }
  if ((input.toolFailures ?? 0) >= 2) {
    signals.push({
      code: 'tool_failures',
      description: `${input.toolFailures} tool calls failed`,
      score: 2,
    });
  }

  const score = signals.reduce((total, signal) => total + signal.score, 0);
  return { level: levelForScore(score), score, signals, summary };
}
