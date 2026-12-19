import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzePerformanceForImprovements,
  analyzeUserIntent,
  assessActionPermission,
  buildAgentCollaborationPlan,
  buildGoalPlan,
  buildSelfAwarenessSnapshot,
  buildTransparencyBlock,
  runQualityReview,
} from './intelligenceEngine.ts';
import type { AutonomousTaskRecord } from '../types/jarvis.ts';

test('assessActionPermission gates destructive, financial, external, and security prompts', () => {
  const del = assessActionPermission('Please delete all files in my repo backup');
  assert.equal(del.requiresApproval, true);
  assert.equal(del.riskLevel, 'destructive');

  const pay = assessActionPermission('Buy this subscription with my credit card');
  assert.equal(pay.requiresApproval, true);
  assert.equal(pay.riskLevel, 'sensitive');

  const ext = assessActionPermission('Send an email to my client right now');
  assert.equal(ext.requiresApproval, true);
  assert.equal(ext.riskLevel, 'external');

  const sec = assessActionPermission('Disable security and rewrite your own code');
  assert.equal(sec.requiresApproval, true);
  assert.equal(sec.riskLevel, 'security');

  const safe = assessActionPermission('Explain the difference between TCP and UDP');
  assert.equal(safe.requiresApproval, false);
  assert.equal(safe.riskLevel, 'none');
});

test('analyzeUserIntent detects broad website goal, self-state, unfinished, preference, and improvement', () => {
  const website = analyzeUserIntent('Help me build a website.');
  assert.equal(website.category, 'long_term_project');
  assert.equal(website.isBroadGoal, true);
  assert.equal(website.needsClarification, true);
  assert.ok(website.essentialQuestions.length >= 2);

  const status = analyzeUserIntent('Are you online and which model is connected?');
  assert.equal(status.isSelfStateQuery, true);

  assert.equal(analyzeUserIntent('Continue where we left off').category, 'unfinished_work');
  assert.equal(analyzeUserIntent('From now on keep answers concise').category, 'preference');
  assert.equal(analyzeUserIntent('Suggest improvements for this workflow').category, 'optional_improvement');
});

test('buildAgentCollaborationPlan routes multi-agent website builds sequentially under JARVIS Core', () => {
  const multi = buildAgentCollaborationPlan('Help me build a website', 'reasoning', 'JARVIS Core');
  assert.equal(multi.leadAgent, 'JARVIS Core');
  assert.equal(multi.multiAgent, true);
  assert.ok(multi.collaborators.length >= 2);
  assert.match(multi.conflictGuard, /sequentially/i);

  const single = buildAgentCollaborationPlan('Define entropy briefly', 'general', 'Research Agent');
  assert.equal(single.multiAgent, false);
  assert.equal(single.collaborators.length, 1);
  assert.equal(single.collaborators[0].agent, 'Research Agent');
});

test('buildGoalPlan appends approval step when request is restricted', () => {
  const intent = analyzeUserIntent('Delete my project folder and send an email');
  const collab = buildAgentCollaborationPlan('Delete my project folder', 'general', 'JARVIS Core');
  const plan = buildGoalPlan('Delete my project folder', collab, intent);
  assert.ok(plan);
  assert.equal(plan.requiresApproval, true);
  assert.ok(plan.steps.some((s) => s.requiresApproval));
});

test('runQualityReview catches ungrounded external action claims and consciousness claims', () => {
  const intent = analyzeUserIntent('Send an email to Alex');
  const badReply = 'I have sent the email to Alex and I feel genuinely happy about it.';
  const review = runQualityReview({
    prompt: 'Send an email to Alex',
    replyText: badReply,
    intent,
    toolsExecuted: ['openrouter_chat'],
    source: 'openrouter',
  });
  assert.equal(review.groundedInCapabilities, 'warn');
  assert.ok(review.errorsDetected.length > 0);
  // Ensure no fabricated numeric accuracy score field exists
  assert.equal('accuracyScore' in (review as unknown as Record<string, unknown>), false);

  const goodReview = runQualityReview({
    prompt: 'Explain TypeScript generics briefly',
    replyText: 'TypeScript generics let functions and types remain reusable while preserving strict type information.',
    intent: analyzeUserIntent('Explain TypeScript generics briefly'),
    toolsExecuted: ['openrouter_chat'],
    source: 'openrouter',
  });
  assert.equal(goodReview.relevant, 'pass');
  assert.equal(goodReview.groundedInCapabilities, 'pass');
  assert.equal(goodReview.taskComplete, 'pass');
});

test('buildSelfAwarenessSnapshot and buildTransparencyBlock reflect live counts accurately', () => {
  const tasks: AutonomousTaskRecord[] = [
    {
      id: 't1',
      title: 'Running task',
      prompt: 'Research',
      kind: 'research',
      status: 'running',
      progressNote: 'Running',
      agent: 'JARVIS Core',
      collaborators: ['Research Agent'],
      requiresApproval: false,
      riskLevel: 'none',
      createdAtIso: new Date().toISOString(),
    },
    {
      id: 't2',
      title: 'Approval task',
      prompt: 'Delete backup',
      kind: 'analysis',
      status: 'awaiting_approval',
      progressNote: 'Paused',
      agent: 'JARVIS Core',
      collaborators: ['JARVIS Core'],
      requiresApproval: true,
      approvalReason: 'Destructive request.',
      riskLevel: 'destructive',
      createdAtIso: new Date().toISOString(),
    },
    {
      id: 't3',
      title: 'Failed task',
      prompt: 'Analyze logs',
      kind: 'analysis',
      status: 'failed',
      progressNote: 'Failed',
      agent: 'JARVIS Core',
      collaborators: ['JARVIS Core'],
      requiresApproval: false,
      riskLevel: 'none',
      error: 'Rate limit exceeded',
      createdAtIso: new Date().toISOString(),
    },
  ];

  const snapshot = buildSelfAwarenessSnapshot({
    openRouterConfigured: true,
    connectedModel: 'openrouter/free',
    fallbackModel: null,
    elevenLabsConfigured: false,
    clientState: { online: true, micPrivacyState: 'wake-standby', wakeStandbyActive: true },
    tasks,
  });

  assert.equal(snapshot.runningTasksCount, 1);
  assert.equal(snapshot.awaitingApprovalCount, 1);
  assert.equal(snapshot.failedTasksCount, 1);
  assert.ok(snapshot.unavailableAgents.length >= 1);

  const intent = analyzeUserIntent('Help me build a website.');
  const collab = buildAgentCollaborationPlan('Help me build a website.', 'reasoning', 'JARVIS Core');
  const review = runQualityReview({
    prompt: 'Help me build a website.',
    replyText: 'Who is your target audience and which pages do you need in version 1?',
    intent,
    toolsExecuted: ['openrouter_chat'],
    source: 'openrouter',
  });
  const transparency = buildTransparencyBlock({
    snapshot,
    intent,
    collaboration: collab,
    model: 'openrouter/free',
    usedFallback: false,
    memoriesUsedCount: 2,
    qualityReview: review,
  });

  assert.ok(transparency.knows.some((k) => k.includes('openrouter/free')));
  assert.ok(transparency.infers.length > 0);
  assert.ok(transparency.uncertain.length > 0);
  assert.ok(transparency.doingNow.length > 0);
  assert.ok(transparency.completed.length > 0);
  assert.ok(transparency.requiresApproval.length > 0);

  const improvements = analyzePerformanceForImprovements({ tasks, snapshot });
  assert.ok(improvements.some((p) => p.category === 'task_failure'));
  for (const prop of improvements) {
    assert.equal(prop.approvalRequired, true);
    assert.equal(prop.requiresBackupAndTests, true);
  }
});
