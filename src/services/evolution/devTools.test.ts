import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { listVisionTools, executeVisionTool } from '../visionToolExecutor.ts';
import {
  DEV_TOOL_NAMES,
  deployApprovedWorkspaceChanges,
  executeDevTool,
  getDevToolReadinessReport,
  rollbackLiveDeployment,
  runAutonomousDevelopmentWorkflow,
} from './devTools.ts';
import { handleEvolutionNaturalCommand } from './orchestratorAndAgents.ts';

test('all 15 real development tools are registered in native LLM tool registry', () => {
  const registered = new Set(listVisionTools().map((t) => t.name));
  for (const name of DEV_TOOL_NAMES) {
    assert.equal(registered.has(name), true, `Missing registered LLM tool: ${name}`);
  }
  const readiness = getDevToolReadinessReport();
  assert.equal(readiness.repositoryAccessible, true);
  assert.ok(readiness.indexedFiles > 50);
  assert.equal(readiness.tools.length, 15);
});

test('"You code yourself" returns required distinction plus live tool audit', async () => {
  const res = await handleEvolutionNaturalCommand('You code yourself');
  assert.equal(res.handled, true);
  assert.equal(res.task, 'evolution_self_dev_check');
  assert.ok(
    res.summary.includes('I can develop and modify my own application software when my development environment is connected and authorised.'),
  );
  assert.ok(res.summary.includes('inspect_repository'));
  assert.ok(res.summary.includes('deploy_approved_changes'));
  assert.ok(res.summary.includes('Live Development Tool Audit'));
});

test('acceptance prompt runs real 12-step workflow, executes real tests, and shows actual code changes', async () => {
  const chatRes = await handleEvolutionNaturalCommand(
    'Create a small new feature in your own application, test it, and show me the actual code changes.',
  );
  assert.equal(chatRes.handled, true);
  assert.equal(chatRes.task, 'evolution_dev_workflow');
  assert.ok(chatRes.summary.includes('Actual Code Created:'));
  assert.ok(chatRes.summary.includes('export function buildFeaturePulse'));
  assert.ok(chatRes.summary.includes('exit 0'));

  const wf = await runAutonomousDevelopmentWorkflow({
    objective: 'Create a small uptime pulse helper feature',
    featureName: 'uptimePulseTest',
  });
  assert.equal(wf.ok, true);
  assert.equal(wf.testPassed, true);
  assert.equal(wf.testExitCode, 0);
  assert.equal(wf.deployed, false);
  assert.equal(wf.requiresApprovalForDeploy, true);
  assert.equal(wf.steps.length, 12);

  // Confirm live repo file was NOT touched before approval
  const absLive = path.resolve(process.cwd(), wf.featureFilePath);
  assert.equal(fs.existsSync(absLive), false);
});

test('deploy_approved_changes requires explicit approval, backs up, deploys, and rolls back cleanly', async () => {
  const branch = await executeDevTool('create_feature_branch', {
    name: 'deploy-gate-test',
    objective: 'Verify deploy approval gate and live rollback',
  });
  assert.equal(branch.ok, true);
  const wsId = (branch.result as { workspaceId: string }).workspaceId;

  const relPath = 'src/services/evolution/generated/deployGateProbe.ts';
  const created = await executeDevTool('create_source_file', {
    workspaceId: wsId,
    path: relPath,
    content: 'export const DEPLOY_GATE_PROBE = true;\n',
  });
  assert.equal(created.ok, true);

  // Must refuse without explicit approval via native LLM tool executor too
  const unapproved = await executeVisionTool({
    name: 'deploy_approved_changes',
    argsRaw: { workspaceId: wsId },
    userId: 'local_workspace',
    brainId: 'coder',
    userConfirmed: false,
  });
  assert.equal(unapproved.ok, false);
  assert.equal(unapproved.status, 'requires_confirmation');

  // With explicit approval, deploys to repo (skip tsc here to keep unit test snappy)
  const approved = await deployApprovedWorkspaceChanges({
    workspaceId: wsId,
    userApproved: true,
    verifyBuild: false,
  });
  assert.equal(approved.ok, true);
  const deployId = (approved.result as { deployId: string }).deployId;
  const absDeployed = path.resolve(process.cwd(), relPath);
  assert.equal(fs.existsSync(absDeployed), true);

  // Roll back cleanly so repo stays clean
  const rb = rollbackLiveDeployment(deployId);
  assert.equal(rb.ok, true);
  assert.equal(fs.existsSync(absDeployed), false);
});
