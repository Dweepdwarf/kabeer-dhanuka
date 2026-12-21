/**
 * VISION — Self-Reflection & Bounded Self-Improvement Engine.
 *
 * Evaluates real operational performance records, detects errors/inefficiencies,
 * applies ONLY safe non-sensitive behavioral/routing improvements automatically
 * (when permitted), and strictly blocks autonomous code, security, credential,
 * permission, safeguard, or architectural modifications.
 *
 * Includes a recursion guard and cooldown so VISION never loops on self-reflection.
 */

import crypto from 'node:crypto';
import {
  AUTONOMOUS_IMPROVEMENT_CATEGORIES,
  type CognitiveStateSnapshot,
  type ImprovementProposal,
  type PerformanceRecord,
  type ReflectionCycleRecord,
  type SelfImprovementCategory,
} from '../../types/cognitive.ts';

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomBytes(4).toString('hex')}`;
}

export function isCategoryAllowedAutonomously(category: SelfImprovementCategory): boolean {
  return AUTONOMOUS_IMPROVEMENT_CATEGORIES.has(category);
}

export function recordTaskPerformance(
  state: CognitiveStateSnapshot,
  input: Omit<PerformanceRecord, 'id' | 'timestamp'>,
): PerformanceRecord {
  const rec: PerformanceRecord = {
    id: makeId('perf'),
    timestamp: new Date().toISOString(),
    ...input,
  };
  state.performanceHistory.unshift(rec);

  // Update lightweight brain success weight (EMA) for future coordination visibility
  const prevW = state.behavioralPolicies.brainSuccessWeights[input.brainId] ?? 0.8;
  const target = input.ok && !input.userCorrected ? 1.0 : input.ok ? 0.65 : 0.25;
  state.behavioralPolicies.brainSuccessWeights[input.brainId] = Number(
    (prevW * 0.8 + target * 0.2).toFixed(3),
  );
  return rec;
}

export function proposeImprovement(
  state: CognitiveStateSnapshot,
  input: {
    category: SelfImprovementCategory;
    title: string;
    rationale: string;
    cause: string;
    suggestedAction: string;
  },
): ImprovementProposal {
  const allowedAuto = isCategoryAllowedAutonomously(input.category);
  const willAutoApply = allowedAuto && state.settings.autonomousSafeImprovements;

  const proposal: ImprovementProposal = {
    id: makeId('imp'),
    createdAt: new Date().toISOString(),
    category: input.category,
    title: input.title.slice(0, 120),
    rationale: input.rationale.slice(0, 300),
    cause: input.cause.slice(0, 240),
    suggestedAction: input.suggestedAction.slice(0, 260),
    safeAutonomous: allowedAuto,
    requiresUserApproval: !willAutoApply,
    status: !allowedAuto ? 'blocked' : willAutoApply ? 'applied_auto' : 'pending',
    evaluationNote: !allowedAuto
      ? `Blocked from autonomous execution: category "${input.category}" requires explicit user authorization and testing.`
      : willAutoApply
        ? 'Applied safely within autonomous operational boundaries.'
        : 'Queued for user approval.',
    appliedAt: willAutoApply ? new Date().toISOString() : null,
  };

  // Deduplicate identical pending/applied proposals
  const dup = state.improvementProposals.find(
    (p) => p.title.toLowerCase() === proposal.title.toLowerCase() && (p.status === 'pending' || p.status === 'applied_auto'),
  );
  if (dup) return dup;

  state.improvementProposals.unshift(proposal);
  return proposal;
}

const activeReflectionScopes = new Set<string>();
const REFLECTION_COOLDOWN_MS = 10_000;

export function runReflectionCycle(
  state: CognitiveStateSnapshot,
  options: { scope?: string; bypassCooldown?: boolean; nowMs?: number } = {},
): { ok: true; cycle: ReflectionCycleRecord; proposals: ImprovementProposal[] } | { ok: false; reason: string } {
  if (!state.settings.selfReflectionEnabled) {
    return { ok: false, reason: 'Self-reflection is disabled in Settings.' };
  }

  const scope = options.scope || 'default';
  if (activeReflectionScopes.has(scope)) {
    return { ok: false, reason: 'Reflection cycle already running (recursion guard active).' };
  }

  const nowMs = options.nowMs ?? Date.now();
  const lastCycle = state.reflectionHistory[0];
  if (!options.bypassCooldown && lastCycle) {
    const elapsed = nowMs - (Date.parse(lastCycle.timestamp) || 0);
    if (elapsed < REFLECTION_COOLDOWN_MS) {
      return { ok: false, reason: 'Reflection cooldown active to prevent recursive loops.' };
    }
  }

  activeReflectionScopes.add(scope);
  try {
    const windowRecs = state.performanceHistory.slice(0, 30);
    const total = windowRecs.length;
    const errors = windowRecs.filter((r) => !r.ok).length;
    const corrections = windowRecs.filter((r) => r.userCorrected).length;
    const fallbacks = windowRecs.filter((r) => r.fallbackUsed).length;
    const noMemoryHits = windowRecs.filter((r) => r.memoryRetrievedCount === 0).length;
    const avgLatencyMs = total > 0 ? Math.round(windowRecs.reduce((s, r) => s + r.latencyMs, 0) / total) : 0;

    const errorRate = total > 0 ? Number((errors / total).toFixed(3)) : 0;
    const correctionRate = total > 0 ? Number((corrections / total).toFixed(3)) : 0;

    const findings: string[] = [];
    const created: ImprovementProposal[] = [];

    if (total === 0) {
      findings.push('No completed task records yet — reflection requires real operational outcomes.');
    } else {
      findings.push(`Reviewed ${total} recent task(s): error rate ${Math.round(errorRate * 100)}%, correction rate ${Math.round(correctionRate * 100)}%, avg latency ${avgLatencyMs}ms.`);
    }

    // 1. Repeated errors -> tool/planning improvement
    if (errorRate >= 0.2 && total >= 3) {
      findings.push('Elevated task error rate detected; prioritizing verification before completion.');
      const prop = proposeImprovement(state, {
        category: 'task_planning',
        title: 'Increase pre-response verification on error-prone workflows',
        rationale: `Error rate reached ${Math.round(errorRate * 100)}% across the last ${total} tasks.`,
        cause: 'Upstream timeouts, missing context, or unverified tool selection.',
        suggestedAction: 'Flag tasks with moderate/low reliability for clarification or extra verification checks.',
      });
      created.push(prop);
      if (prop.status === 'applied_auto') {
        state.behavioralPolicies.clarifyOnAmbiguity = true;
      }
    }

    // 2. Frequent user corrections -> behavioral preference review
    if (correctionRate >= 0.15 && total >= 3) {
      findings.push('Multiple user corrections observed; elevating correction-derived learning records.');
      const prop = proposeImprovement(state, {
        category: 'behavioral_preference',
        title: 'Prioritize recent user corrections during retrieval',
        rationale: `${corrections} of ${total} recent turns received a user correction.`,
        cause: 'Ambiguous instructions or outdated preference weights.',
        suggestedAction: 'Boost tags from verified correction records during context construction.',
      });
      created.push(prop);
      if (prop.status === 'applied_auto' && !state.behavioralPolicies.memoryBoostTags.includes('correction')) {
        state.behavioralPolicies.memoryBoostTags.push('correction');
      }
    }

    // 3. Frequent fallback usage -> settings recommendation (never auto-changes credentials/providers!)
    if (fallbacks >= 2 && total >= 4) {
      findings.push('Repeated provider fallbacks detected; recommending manual provider health review.');
      created.push(
        proposeImprovement(state, {
          category: 'settings_recommendation',
          title: 'Review primary AI provider stability and timeouts',
          rationale: `${fallbacks} of ${total} recent turns fell back to a secondary provider.`,
          cause: 'Temporary latency spikes or rate limits on the primary model endpoint.',
          suggestedAction: 'Check Settings → Security & Privacy → AI Providers to verify endpoint health.',
        }),
      );
    }

    // 4. Low memory retrieval utilization -> memory organization proposal
    if (total >= 6 && noMemoryHits / total >= 0.85 && state.learningRecords.length > 0) {
      findings.push('Stored learning records were rarely retrieved on recent tasks.');
      created.push(
        proposeImprovement(state, {
          category: 'memory_organization',
          title: 'Tighten tags on learning records for better recall',
          rationale: `${noMemoryHits} of ${total} tasks returned zero memory hits despite active learning records.`,
          cause: 'Generic or sparse tags reducing keyword overlap during retrieval.',
          suggestedAction: 'Review Learning & Memory tags and prune low-value entries.',
        }),
      );
    }

    // 5. High latency -> planning hint
    if (avgLatencyMs > 25_000 && total >= 3) {
      findings.push(`Average latency is high (${Math.round(avgLatencyMs / 1000)}s); recommending concise prompts where appropriate.`);
      created.push(
        proposeImprovement(state, {
          category: 'redundant_process',
          title: 'Streamline prompts on routine conversational turns',
          rationale: `Average end-to-end latency reached ${Math.round(avgLatencyMs / 1000)}s.`,
          cause: 'Heavy reasoning or verbose outputs on straightforward queries.',
          suggestedAction: 'Use Fast Chat brain for brief queries and reserve Deep Reasoner for complex work.',
        }),
      );
    }

    const cycle: ReflectionCycleRecord = {
      id: makeId('refl'),
      timestamp: new Date(nowMs).toISOString(),
      reviewedTasks: total,
      errorRate,
      avgLatencyMs,
      correctionRate,
      findings,
      proposalsCreated: created.length,
      autoApplied: created.filter((p) => p.status === 'applied_auto').length,
      blockedUnsafe: created.filter((p) => p.status === 'blocked').length,
    };

    state.reflectionHistory.unshift(cycle);
    return { ok: true, cycle, proposals: created };
  } finally {
    activeReflectionScopes.delete(scope);
  }
}
