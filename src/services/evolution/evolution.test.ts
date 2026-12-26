import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCodebaseIndex,
  getArchitectureSummary,
  getFileDependencyNeighborhood,
  searchCodebase,
} from './selfAwareness.ts';
import {
  computeWorkspaceDiff,
  createVersionSnapshot,
  createWorkspace,
  evaluateEvolutionPermission,
  isForbiddenPath,
  readRepoFileSafe,
  readWorkspaceFile,
  rollbackWorkspaceToVersion,
  writeWorkspaceFile,
} from './workspaceAndVersion.ts';
import {
  runIsolatedRepairCycle,
  scanCodeForSecurityIssues,
} from './buildTestSecurity.ts';
import {
  createUiPreview,
  listConfigSettings,
  registerConfigSetting,
  rollbackConfigEntry,
  updateConfigSetting,
} from './uiAndConfigEvolution.ts';
import {
  createOrchestratedRun,
  generateEvolutionProposals,
  runAcceptanceSelfTest,
  SPECIALIZED_AGENTS,
} from './orchestratorAndAgents.ts';

test('Phase 1: self-awareness indexes repo, builds dependency graph, and searches modules', () => {
  const idx = buildCodebaseIndex(process.cwd(), false);
  assert.ok(idx.totalFiles > 20, 'should index real repository files');
  const summary = getArchitectureSummary(idx);
  assert.ok(summary.routesCount > 10, 'should detect Express routes');
  assert.ok(summary.dependencyEdges > 10, 'should build dependency edges');

  const hits = searchCodebase('workspaceAndVersion', 5, idx);
  assert.ok(hits.some((h) => h.relPath.endsWith('workspaceAndVersion.ts')));

  const deps = getFileDependencyNeighborhood('src/services/evolution/evolutionRoutes.ts', idx);
  assert.ok(deps.dependsOn.some((d) => d.includes('selfAwareness.ts')));
});

test('Phase 2: workspace confinement blocks protected paths and supports snapshot + SHA-256 rollback', () => {
  assert.equal(isForbiddenPath('.env'), true);
  assert.equal(isForbiddenPath('.data/credentials.enc.json'), true);
  assert.equal(isForbiddenPath('../secret.ts'), true);
  assert.throws(() => readRepoFileSafe('.env'));

  const ws = createWorkspace({ name: 'UnitTest WS', objective: 'Verify confinement and rollback' });
  assert.throws(() => writeWorkspaceFile(ws.id, '../escape.ts', 'nope'));
  assert.throws(() => writeWorkspaceFile(ws.id, '.env', 'nope'));

  const saved = writeWorkspaceFile(ws.id, 'sample.ts', 'export const v = 1;\n');
  const snap = createVersionSnapshot({
    workspaceId: ws.id,
    label: 'v1',
    summary: 'Initial version',
    targetArea: 'evolution',
  });
  writeWorkspaceFile(ws.id, 'sample.ts', 'export const v = 999;\n');
  const diff = computeWorkspaceDiff(ws.id);
  assert.equal(diff[0]?.status, 'added');

  const rb = rollbackWorkspaceToVersion(snap.versionId);
  assert.equal(rb.ok, true);
  const restored = readWorkspaceFile(ws.id, 'sample.ts');
  const hash = crypto.createHash('sha256').update(restored).digest('hex');
  assert.equal(hash, saved.sha256);

  const dangerous = evaluateEvolutionPermission({ operation: 'disable_security_controls' });
  assert.equal(dangerous.allowed, false);
  assert.equal(dangerous.blocked, true);
});

test('Phase 3: security scanner catches secrets/eval and repair cycle fixes deliberate bug', async () => {
  const synthToken = `${'ghp_'}${'Z9y8X7w6V5u4T3s2R1q0P9'}`;
  const sec = scanCodeForSecurityIssues(
    [{ relPath: 'bad.ts', content: `const t = "${synthToken}";\neval("2+2");\n` }],
    'unit-test',
  );
  assert.equal(sec.passed, false);
  assert.ok(sec.criticalCount >= 1);
  assert.ok(sec.highCount >= 1);

  const ws = createWorkspace({ name: 'Repair WS', objective: 'Verify real failing test then repair' });
  writeWorkspaceFile(ws.id, 'calc.ts', 'export const mul = (a: number, b: number) => a + b;\n');
  writeWorkspaceFile(
    ws.id,
    'calc.test.ts',
    `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { mul } from './calc.ts';\ntest('mul multiplies', () => { assert.equal(mul(3, 4), 12); });\n`,
  );

  const cycle = await runIsolatedRepairCycle({
    workspaceId: ws.id,
    targetFile: 'calc.ts',
    testFile: 'calc.test.ts',
    patchTransform: (src) =>
      src.includes('a + b')
        ? { nextSource: src.replace('a + b', 'a * b'), description: 'Fix operator + to *' }
        : null,
  });

  assert.equal(cycle.initialResult.ok, false);
  assert.equal(cycle.repaired, true);
  assert.equal(cycle.finalResult.ok, true);
});

test('Phases 4 & 5: UI preview creates real TSX file and config registry enforces safety + rollback', () => {
  const preview = createUiPreview({
    name: 'TestAccentCard',
    prompt: 'Compact card with crimson border',
    accentColor: '#DC2626',
  });
  const previewFile = path.resolve(process.cwd(), '.vision-evolution', 'ui-previews', `${preview.id}.tsx`);
  assert.equal(fs.existsSync(previewFile), true);

  const reg = registerConfigSetting({
    key: 'development_preferences.unit_test_toggle',
    domain: 'development_preferences',
    label: 'Unit Test Toggle',
    description: 'Created by evolution unit test',
    valueType: 'boolean',
    defaultValue: false,
  });
  assert.equal(reg.ok, true);

  const lockFail = updateConfigSetting('security.enforce_kill_switch', false);
  assert.equal(lockFail.ok, false);

  const upd = updateConfigSetting('development_preferences.unit_test_toggle', true, 'unit test');
  assert.equal(upd.ok, true);
  if (upd.ok) {
    const rb = rollbackConfigEntry(upd.historyId);
    assert.equal(rb.ok, true);
  }
  const current = listConfigSettings().find((s) => s.key === 'development_preferences.unit_test_toggle');
  assert.equal(current?.value, false);
});

test('Phases 6–8: 10 agents run real orchestration, proposals generate, and acceptance self-test passes', async () => {
  assert.equal(SPECIALIZED_AGENTS.length, 10);
  const run = createOrchestratedRun('Audit spotify integration security and modularity');
  assert.equal(run.tasks.length, 10);
  assert.ok(run.workspaceId && run.versionId);

  const proposals = generateEvolutionProposals();
  assert.ok(proposals.length >= 2);
  assert.ok(proposals.some((p) => p.title.toLowerCase().includes('weights')));

  const acceptance = await runAcceptanceSelfTest();
  assert.equal(acceptance.allPassed, true, JSON.stringify(acceptance.steps));
});
