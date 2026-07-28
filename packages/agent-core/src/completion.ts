import type { RiskLevel, TaskMode, VerificationOutcome } from '@vora/shared-types';
import type { ChangeSummary } from './risk.js';
import { isVerificationAcceptable } from './verification.js';

export type CompletionAction = 'continue' | 'complete' | 'request_approval' | 'fail';

export interface CompletionFacts {
  mode: TaskMode;
  iteration: number;
  modelStopped: boolean;
  toolCallsThisIteration: number;
  successfulToolCalls: number;
  successfulMutations: number;
  verification: VerificationOutcome;
  risk: RiskLevel;
  changeSummary: ChangeSummary;
  patchOnly: boolean;
  allowNoChanges: boolean;
  allowPartialVerification: boolean;
  verificationOptional: boolean;
  approvalGranted: boolean;
}

export interface CompletionDecision {
  action: CompletionAction;
  reason: string;
}

/**
 * Completion is derived from observed actions and verification. Model prose,
 * including claims that work is "done", is deliberately not inspected.
 */
export function evaluateCompletion(facts: CompletionFacts): CompletionDecision {
  if (facts.toolCallsThisIteration > 0 || !facts.modelStopped) {
    return { action: 'continue', reason: 'The current model turn still has actions' };
  }

  if (facts.mode === 'explore' || facts.mode === 'review') {
    return {
      action: 'complete',
      reason: 'Read-only mode completed after a bounded model turn',
    };
  }

  const hasChange =
    facts.successfulMutations > 0 || facts.changeSummary.filesChanged > 0 || facts.allowNoChanges;
  if (!hasChange) {
    return {
      action: 'continue',
      reason: 'No successful mutation or observable change has occurred',
    };
  }

  if (
    !facts.verificationOptional &&
    !isVerificationAcceptable(facts.verification, facts.allowPartialVerification)
  ) {
    if (facts.verification === 'failed') {
      return { action: 'fail', reason: 'Verification failed' };
    }
    return { action: 'continue', reason: 'Verification evidence is still required' };
  }

  if (!facts.approvalGranted && (facts.risk === 'high' || facts.risk === 'critical')) {
    return {
      action: 'request_approval',
      reason: `${facts.risk} risk changes require human approval`,
    };
  }

  return {
    action: 'complete',
    reason: facts.patchOnly
      ? 'Patch evidence satisfies deterministic completion gates'
      : 'Observed changes and verification satisfy completion gates',
  };
}
