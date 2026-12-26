/**
 * VISION — Autonomous Evolution Engine: Multi-Agent Orchestrator, Research Lab,
 * Proposal Engine, Acceptance Self-Test & Natural-Language Command Router (Phases 6–8).
 *
 * All 10 specialized agents share one SQLite-backed task ledger and operate on real
 * repository metadata, isolated workspaces, real tests, and live search/discovery tools.
 * VISION explicitly never claims to modify hosted AI model weights.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getLocalSqliteDb } from '../../db/sqliteStore.ts';
import { appendAuditChainEntry } from '../pcControl/auditChain.ts';
import { discoverIntegration } from '../integrations/integrationManager.ts';
import { isFreeSearchConfigured } from '../research/freeSearchProvider.ts';
import { performWebSearch } from '../research/webSearchService.ts';
import {
  getArchitectureSummary,
  getCodebaseIndex,
  searchCodebase,
} from './selfAwareness.ts';
import {
  createVersionSnapshot,
  createWorkspace,
  evaluateEvolutionPermission,
  listEvolutionVersions,
  readWorkspaceFile,
  rollbackWorkspaceToVersion,
  writeWorkspaceFile,
} from './workspaceAndVersion.ts';
import {
  reviewRepositorySecurity,
  reviewWorkspaceSecurity,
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
  deployApprovedWorkspaceChanges,
  getDevToolReadinessReport,
  rollbackLiveDeployment,
  runAutonomousDevelopmentWorkflow,
} from './devTools.ts';

export type AgentRoleId =
  | 'architect'
  | 'software_engineer'
  | 'ui_designer'
  | 'backend_engineer'
  | 'ai_researcher'
  | 'qa'
  | 'security'
  | 'performance'
  | 'integration'
  | 'release_manager';

export interface SpecializedAgentDefinition {
  id: AgentRoleId;
  name: string;
  specialty: string;
  autonomyLevel: 1 | 2 | 3;
  tools: string[];
  description: string;
}

export const SPECIALIZED_AGENTS: SpecializedAgentDefinition[] = [
  {
    id: 'architect',
    name: 'System Architect',
    specialty: 'Architecture, dependency graphs & decomposition',
    autonomyLevel: 1,
    tools: ['getCodebaseIndex', 'searchCodebase', 'getFileDependencyNeighborhood'],
    description: 'Indexes subsystems, traces reverse dependencies, and designs modular change plans.',
  },
  {
    id: 'software_engineer',
    name: 'Software Engineer',
    specialty: 'Isolated workspace coding & diffs',
    autonomyLevel: 1,
    tools: ['createWorkspace', 'writeWorkspaceFile', 'computeWorkspaceDiff'],
    description: 'Creates sandboxed edits under .vision-evolution/workspaces without touching live source.',
  },
  {
    id: 'ui_designer',
    name: 'UI Designer',
    specialty: 'React TSX previews & theme overrides',
    autonomyLevel: 1,
    tools: ['createUiPreview', 'updateConfigSetting'],
    description: 'Generates isolated TSX component previews while preserving the AtomicSphere identity.',
  },
  {
    id: 'backend_engineer',
    name: 'Backend Engineer',
    specialty: 'Express routes, SQLite schemas & validation',
    autonomyLevel: 1,
    tools: ['searchCodebase', 'runTypeCheck'],
    description: 'Audits API routes, schema tables, input validation, and environment contracts.',
  },
  {
    id: 'ai_researcher',
    name: 'AI Researcher',
    specialty: 'Official docs, model routing & capability evaluation',
    autonomyLevel: 1,
    tools: ['performWebSearch', 'discoverIntegration'],
    description: 'Researches APIs and routing strategies; never claims to alter hosted LLM weights.',
  },
  {
    id: 'qa',
    name: 'QA Engineer',
    specialty: 'Automated test discovery, execution & repair',
    autonomyLevel: 1,
    tools: ['runNodeTests', 'runTypeCheck', 'runPythonSyntaxCheck', 'runIsolatedRepairCycle'],
    description: 'Runs real tests via execFile and verifies isolated self-repair loops.',
  },
  {
    id: 'security',
    name: 'Security Reviewer',
    specialty: 'Static vulnerability scanning & policy checks',
    autonomyLevel: 1,
    tools: ['reviewWorkspaceSecurity', 'reviewRepositorySecurity', 'evaluateEvolutionPermission'],
    description: 'Blocks critical findings, secret leakage, path escapes, and unsafe operations.',
  },
  {
    id: 'performance',
    name: 'Performance Engineer',
    specialty: 'Module size, caching & resource budgets',
    autonomyLevel: 1,
    tools: ['getArchitectureSummary', 'searchCodebase'],
    description: 'Flags oversized modules, high fan-out dependencies, and caching opportunities.',
  },
  {
    id: 'integration',
    name: 'Integration Engineer',
    specialty: 'Official API discovery & credential contracts',
    autonomyLevel: 2,
    tools: ['discoverIntegration', 'performWebSearch'],
    description: 'Identifies official REST/OAuth integrations and required server-side secrets.',
  },
  {
    id: 'release_manager',
    name: 'Release Manager',
    specialty: 'Version snapshots, rollback & audit ledger',
    autonomyLevel: 2,
    tools: ['createVersionSnapshot', 'rollbackWorkspaceToVersion', 'appendAuditChainEntry'],
    description: 'Records immutable SHA-256 snapshots and requires approval before live promotion.',
  },
];

export interface EvolutionTaskRecord {
  id: string;
  runId: string;
  agentId: AgentRoleId;
  title: string;
  status: 'completed' | 'warning' | 'blocked' | 'skipped';
  summary: string;
  createdAtIso: string;
}

export interface EvolutionRunRecord {
  id: string;
  objective: string;
  workspaceId: string | null;
  versionId: string | null;
  status: 'completed' | 'warning' | 'blocked';
  summary: string;
  createdAtIso: string;
  tasks: EvolutionTaskRecord[];
}

export interface EvolutionProposalRecord {
  id: string;
  priority: 'high' | 'medium' | 'low';
  category: 'architecture' | 'security' | 'testing' | 'performance' | 'maintenance' | 'capability';
  targetFile: string | null;
  title: string;
  rationale: string;
  suggestedAction: string;
  status: 'proposed' | 'accepted' | 'dismissed';
  createdAtIso: string;
}

export interface AcceptanceStepResult {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface AcceptanceSelfTestReport {
  ranAtIso: string;
  passedCount: number;
  totalCount: number;
  allPassed: boolean;
  workspaceId: string;
  versionId: string | null;
  steps: AcceptanceStepResult[];
  limitations: string[];
}

let tablesDb: object | null = null;

function ensureTables(): void {
  const db = getLocalSqliteDb();
  if (tablesDb === db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS evolution_runs (
      id TEXT PRIMARY KEY,
      objective TEXT NOT NULL,
      workspace_id TEXT,
      version_id TEXT,
      status TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS evolution_tasks (
      id TEXT PRIMARY KEY,
      run_id TEXT NOT NULL,
      agent_id TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS evolution_proposals (
      id TEXT PRIMARY KEY,
      priority TEXT NOT NULL,
      category TEXT NOT NULL,
      target_file TEXT,
      title TEXT NOT NULL,
      rationale TEXT NOT NULL,
      suggested_action TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at_iso TEXT NOT NULL
    );
  `);
  tablesDb = db;
}

function insertTask(runId: string, agentId: AgentRoleId, title: string, status: EvolutionTaskRecord['status'], summary: string): EvolutionTaskRecord {
  const id = `tsk_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const createdAtIso = new Date().toISOString();
  getLocalSqliteDb()
    .prepare(
      `INSERT INTO evolution_tasks (id, run_id, agent_id, title, status, summary, created_at_iso)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(id, runId, agentId, title.slice(0, 120), status, summary.slice(0, 400), createdAtIso);
  return { id, runId, agentId, title: title.slice(0, 120), status, summary: summary.slice(0, 400), createdAtIso };
}

export function listOrchestratedRuns(limit = 20): EvolutionRunRecord[] {
  ensureTables();
  const db = getLocalSqliteDb();
  const runs = db
    .prepare(
      `SELECT id, objective, workspace_id AS workspaceId, version_id AS versionId, status, summary, created_at_iso AS createdAtIso
       FROM evolution_runs ORDER BY created_at_iso DESC LIMIT ?`,
    )
    .all(Math.max(1, Math.min(50, Math.round(limit)))) as unknown as Array<Omit<EvolutionRunRecord, 'tasks'>>;

  const taskStmt = db.prepare(
    `SELECT id, run_id AS runId, agent_id AS agentId, title, status, summary, created_at_iso AS createdAtIso
     FROM evolution_tasks WHERE run_id = ? ORDER BY created_at_iso ASC`,
  );

  return runs.map((r) => ({
    ...r,
    tasks: taskStmt.all(r.id) as unknown as EvolutionTaskRecord[],
  }));
}

export function createOrchestratedRun(objective: string): EvolutionRunRecord {
  ensureTables();
  const cleanObjective = objective.trim().slice(0, 400);
  if (!cleanObjective) {
    throw new Error('Objective is required.');
  }

  const runId = `run_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
  const createdAtIso = new Date().toISOString();
  const db = getLocalSqliteDb();
  const tasks: EvolutionTaskRecord[] = [];

  // 1. System Architect — real index & dependency match
  const idx = getCodebaseIndex(false);
  const matches = searchCodebase(cleanObjective, 8, idx);
  const matchedPaths = matches.map((m) => m.relPath);
  tasks.push(
    insertTask(
      runId,
      'architect',
      'Inspect matching codebase modules',
      'completed',
      matches.length > 0
        ? `Matched ${matches.length} module(s) across ${idx.totalFiles} indexed files: ${matchedPaths.slice(0, 4).join(', ')}.`
        : `Indexed ${idx.totalFiles} files; no exact keyword match — created clean planning workspace.`,
    ),
  );

  // 2. Integration Engineer — official adapter discovery
  const disc = discoverIntegration(cleanObjective);
  tasks.push(
    insertTask(
      runId,
      'integration',
      'Check official API adapters',
      disc.matched.length > 0 ? 'completed' : 'skipped',
      disc.matched.length > 0
        ? `Found ${disc.matched.length} adapter(s): ${disc.matched.map((m) => m.service).join(', ')}. User auth still required.`
        : 'No matching built-in API adapter required for this objective.',
    ),
  );

  // 3. AI Researcher — model capability guardrail
  const mentionsWeights = /\b(weights|fine.?tune|train model|retrain llm)\b/i.test(cleanObjective);
  tasks.push(
    insertTask(
      runId,
      'ai_researcher',
      'Evaluate model & orchestration boundaries',
      mentionsWeights ? 'warning' : 'completed',
      mentionsWeights
        ? 'VISION cannot modify hosted AI model weights. Improvements will target prompts, routing, tools, or local code.'
        : 'Verified objective can be implemented in application code, configuration, or routing.',
    ),
  );

  // 4. Software Engineer — create isolated workspace
  const ws = createWorkspace({
    name: `Run ${runId.slice(-4)}`,
    objective: cleanObjective,
    seedFiles: matchedPaths.slice(0, 4),
  });
  const planDoc = [
    `# Evolution Run Plan (${runId})`,
    ``,
    `**Objective:** ${cleanObjective}`,
    `**Created:** ${createdAtIso}`,
    ``,
    `## Matched Repository Modules`,
    ...(matchedPaths.length > 0 ? matchedPaths.map((p) => `- \`${p}\``) : ['- _(none matched automatically)_']),
    ``,
    `## Safety Constraints`,
    `- All modifications remain isolated inside \`.vision-evolution/workspaces/${ws.id}/\`.`,
    `- Live source files are untouched until explicit review and user approval.`,
  ].join('\n');
  writeWorkspaceFile(ws.id, 'EVOLUTION_PLAN.md', planDoc);
  tasks.push(
    insertTask(
      runId,
      'software_engineer',
      'Provision isolated development workspace',
      'completed',
      `Created workspace ${ws.id} with ${ws.files.length} seeded file(s) plus EVOLUTION_PLAN.md.`,
    ),
  );

  // 5. UI Designer — preview if UI-related
  const isUiObjective = /\b(ui|design|theme|color|crimson|emerald|sphere|component|card|layout|panel|dark)\b/i.test(cleanObjective);
  if (isUiObjective) {
    const preview = createUiPreview({
      name: 'ProposedVisionCard',
      targetComponent: matchedPaths.find((p) => p.endsWith('.tsx')) ?? null,
      prompt: cleanObjective,
    });
    tasks.push(
      insertTask(
        runId,
        'ui_designer',
        'Generate isolated React TSX preview',
        'completed',
        `Saved preview ${preview.id}.tsx (accent ${preview.accentColor}) without altering live AtomicSphere.`,
      ),
    );
  } else {
    tasks.push(
      insertTask(runId, 'ui_designer', 'Evaluate UI impact', 'skipped', 'Objective does not request visual or layout changes.'),
    );
  }

  // 6. Backend Engineer — route & table count check
  const routeCount = matches.reduce((sum, m) => sum + m.routes.length, 0);
  tasks.push(
    insertTask(
      runId,
      'backend_engineer',
      'Audit affected API endpoints',
      'completed',
      `Matched modules declare ${routeCount} Express/FastAPI route(s).`,
    ),
  );

  // 7. Performance Engineer — oversized file check
  const largeMatched = matches.filter((m) => m.lineCount > 900);
  tasks.push(
    insertTask(
      runId,
      'performance',
      'Check module size budgets',
      largeMatched.length > 0 ? 'warning' : 'completed',
      largeMatched.length > 0
        ? `${largeMatched.length} matched module(s) exceed 900 lines: ${largeMatched.map((m) => `${m.relPath} (${m.lineCount})`).join(', ')}.`
        : 'All matched modules are within the 900-line maintainability budget.',
    ),
  );

  // 8. QA Engineer — test coverage check
  const testFiles = idx.files.filter((f) => f.isTest);
  const coveredCount = matches.filter((m) => {
    const stem = path.basename(m.relPath, path.extname(m.relPath)).toLowerCase();
    return testFiles.some((t) => t.relPath.toLowerCase().includes(stem));
  }).length;
  tasks.push(
    insertTask(
      runId,
      'qa',
      'Verify test coverage for target modules',
      matches.length > 0 && coveredCount === 0 ? 'warning' : 'completed',
      matches.length > 0
        ? `${coveredCount}/${matches.length} matched module(s) have related automated test files.`
        : `${testFiles.length} total automated test file(s) exist in the repository.`,
    ),
  );

  // 9. Security Reviewer — static scan of workspace
  const secReport = reviewWorkspaceSecurity(ws.id);
  tasks.push(
    insertTask(
      runId,
      'security',
      'Run static security review on workspace',
      secReport.criticalCount > 0 ? 'blocked' : secReport.highCount > 0 ? 'warning' : 'completed',
      secReport.criticalCount > 0
        ? `Blocked: ${secReport.criticalCount} critical and ${secReport.highCount} high finding(s) detected.`
        : `Passed critical gate (${secReport.criticalCount} critical, ${secReport.highCount} high, ${secReport.mediumCount} medium).`,
    ),
  );

  // 10. Release Manager — immutable snapshot
  const version = createVersionSnapshot({
    workspaceId: ws.id,
    label: `Run ${runId.slice(-4)} Snapshot`,
    summary: cleanObjective,
    targetArea: matches[0]?.subsystem ?? 'evolution',
    autonomyLevel: 1,
  });
  tasks.push(
    insertTask(
      runId,
      'release_manager',
      'Capture SHA-256 rollback snapshot',
      'completed',
      `Snapshot ${version.versionId} saved with ${version.backupFiles.length} backed-up file(s). Live promotion still requires user approval.`,
    ),
  );

  const runStatus: EvolutionRunRecord['status'] =
    secReport.criticalCount > 0
      ? 'blocked'
      : tasks.some((t) => t.status === 'warning')
        ? 'warning'
        : 'completed';

  const summary = `Coordinated 10 agents inside workspace ${ws.id} (snapshot ${version.versionId}) — ${runStatus}.`;

  db.prepare(
    `INSERT INTO evolution_runs (id, objective, workspace_id, version_id, status, summary, created_at_iso)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(runId, cleanObjective, ws.id, version.versionId, runStatus, summary, createdAtIso);

  appendAuditChainEntry({
    brain: 'development_orchestrator',
    actionId: 'evolution.orchestrated_run',
    tier: 'SAFE',
    decision: runStatus === 'blocked' ? 'blocked' : 'executed',
    inputs: { runId, workspaceId: ws.id, versionId: version.versionId },
    resultSummary: summary,
  });

  return {
    id: runId,
    objective: cleanObjective,
    workspaceId: ws.id,
    versionId: version.versionId,
    status: runStatus,
    summary,
    createdAtIso,
    tasks,
  };
}

export function listEvolutionProposals(): EvolutionProposalRecord[] {
  ensureTables();
  return getLocalSqliteDb()
    .prepare(
      `SELECT id, priority, category, target_file AS targetFile, title, rationale,
              suggested_action AS suggestedAction, status, created_at_iso AS createdAtIso
       FROM evolution_proposals ORDER BY created_at_iso DESC LIMIT 60`,
    )
    .all() as unknown as EvolutionProposalRecord[];
}

export function generateEvolutionProposals(): EvolutionProposalRecord[] {
  ensureTables();
  const idx = getCodebaseIndex(true);
  const sec = reviewRepositorySecurity();
  const db = getLocalSqliteDb();
  const nowIso = new Date().toISOString();

  const candidates: Array<Omit<EvolutionProposalRecord, 'id' | 'status' | 'createdAtIso'>> = [];

  for (const f of sec.findings.filter((x) => x.severity === 'critical' || x.severity === 'high').slice(0, 6)) {
    candidates.push({
      priority: f.severity === 'critical' ? 'high' : 'medium',
      category: 'security',
      targetFile: f.file,
      title: `Review ${f.rule.replace(/_/g, ' ')} in ${path.basename(f.file)}`,
      rationale: `Static scan flagged line ${f.line}: ${f.snippet}`,
      suggestedAction: f.recommendation,
    });
  }

  for (const issue of idx.issues.filter((i) => i.kind === 'oversized_file').slice(0, 5)) {
    candidates.push({
      priority: issue.severity === 'high' ? 'high' : 'medium',
      category: 'architecture',
      targetFile: issue.file,
      title: `Decompose oversized module ${path.basename(issue.file)}`,
      rationale: issue.summary,
      suggestedAction: 'Extract cohesive helpers and route handlers into focused modules inside an isolated workspace.',
    });
  }

  for (const issue of idx.issues.filter((i) => i.kind === 'duplicate_export').slice(0, 4)) {
    candidates.push({
      priority: 'low',
      category: 'maintenance',
      targetFile: issue.file,
      title: 'Resolve duplicate exported symbol',
      rationale: issue.summary,
      suggestedAction: 'Consolidate shared symbol definitions or rename module-specific exports.',
    });
  }

  const untested = idx.issues.filter((i) => i.kind === 'untested_service');
  if (untested.length > 0) {
    candidates.push({
      priority: 'medium',
      category: 'testing',
      targetFile: untested[0].file,
      title: `Add unit tests for ${untested.length} untested service module(s)`,
      rationale: `Services such as ${untested.slice(0, 3).map((u) => u.file).join(', ')} have no matching *.test.ts file.`,
      suggestedAction: 'Write deterministic Node/TSX unit tests covering validation, error paths, and happy paths.',
    });
  }

  candidates.push({
    priority: 'low',
    category: 'capability',
    targetFile: null,
    title: 'Hosted AI model weights remain external',
    rationale: 'VISION optimizes its own code, prompts, routing, tools, and UI — it does not modify hosted LLM weights.',
    suggestedAction: 'Use model routing preferences and prompt templates in Settings Architect to improve quality.',
  });

  // Replace previous proposed items with fresh live analysis
  db.prepare(`DELETE FROM evolution_proposals WHERE status = 'proposed'`).run();
  const insert = db.prepare(
    `INSERT INTO evolution_proposals (id, priority, category, target_file, title, rationale, suggested_action, status, created_at_iso)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'proposed', ?)`,
  );

  for (const c of candidates) {
    const id = `prop_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`;
    insert.run(id, c.priority, c.category, c.targetFile, c.title.slice(0, 120), c.rationale.slice(0, 400), c.suggestedAction.slice(0, 300), nowIso);
  }

  return listEvolutionProposals();
}

export async function researchTechnology(
  query: string,
  scopeKey = 'local_workspace',
): Promise<{
  query: string;
  freeSearchConfigured: boolean;
  providerUsed: string;
  discovery: ReturnType<typeof discoverIntegration>;
  results: Array<{ title: string; url: string; snippet: string; domain: string; credibility: string }>;
  notes: string[];
}> {
  const clean = query.trim().slice(0, 200);
  if (!clean) throw new Error('Research query is required.');

  const discovery = discoverIntegration(clean);
  const fsConfigured = isFreeSearchConfigured(scopeKey);
  const notes: string[] = [];

  if (!fsConfigured) {
    notes.push('Hosted FreeSearch API is not configured; falling back to open public documentation/web APIs.');
  }

  let providerUsed = 'none';
  let results: Array<{ title: string; url: string; snippet: string; domain: string; credibility: string }> = [];

  try {
    const resp = await performWebSearch({
      query: `${clean} official documentation API`,
      category: 'technology',
      limit: 6,
      scopeKey,
    });
    providerUsed = resp.providerUsed;
    results = resp.results.slice(0, 6).map((r) => ({
      title: r.title,
      url: r.url,
      snippet: r.snippet,
      domain: r.domain,
      credibility: r.credibility,
    }));
    if (!resp.ok && resp.errors.length > 0) {
      notes.push(`Web search returned partial/empty results: ${resp.errors[0]}`);
    }
  } catch (err) {
    notes.push(`Live search unavailable: ${err instanceof Error ? err.message : String(err)}`);
  }

  notes.push('Research findings inform isolated implementation plans and never bypass user approval or authentication.');

  return {
    query: clean,
    freeSearchConfigured: fsConfigured,
    providerUsed,
    discovery,
    results,
    notes,
  };
}

export async function runAcceptanceSelfTest(): Promise<AcceptanceSelfTestReport> {
  const steps: AcceptanceStepResult[] = [];
  const ranAtIso = new Date().toISOString();

  // 1. Create isolated workspace with deliberate bug + real test
  const ws = createWorkspace({
    name: 'Acceptance Self-Test',
    objective: 'Verify bug detection, isolated self-repair, snapshot rollback, security gates, UI preview, and config rollback.',
  });

  const buggySource = `export function add(a: number, b: number): number {\n  return a - b; // deliberate bug\n}\n`;
  const testSource = `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { add } from './math.ts';\n\ntest('add sums two numbers accurately', () => {\n  assert.equal(add(2, 3), 5);\n  assert.equal(add(-1, 4), 3);\n});\n`;

  writeWorkspaceFile(ws.id, 'math.ts', buggySource);
  writeWorkspaceFile(ws.id, 'math.test.ts', testSource);

  // 2. Execute failing test & isolated repair loop
  const repair = await runIsolatedRepairCycle({
    workspaceId: ws.id,
    targetFile: 'math.ts',
    testFile: 'math.test.ts',
    patchTransform: (src) => {
      if (src.includes('return a - b;')) {
        return {
          nextSource: src.replace('return a - b;', 'return a + b;'),
          description: 'Replaced subtraction operator with addition in add().',
        };
      }
      return null;
    },
  });

  steps.push({
    id: 'detect_bug_failing_test',
    label: 'Detect bug via real failing test',
    passed: !repair.initialResult.ok,
    detail: !repair.initialResult.ok
      ? `Initial test exited with code ${repair.initialResult.exitCode} in ${repair.initialResult.durationMs}ms.`
      : 'Expected initial buggy test to fail.',
  });

  steps.push({
    id: 'isolated_self_repair',
    label: 'Repair bug and re-pass test in isolation',
    passed: repair.repaired && repair.finalResult.ok,
    detail: repair.repaired
      ? `Patch applied (${repair.patchDescription}) and re-run passed in ${repair.finalResult.durationMs}ms.`
      : `Repair failed (exit ${repair.finalResult.exitCode}).`,
  });

  // 3. Snapshot, mutate, and rollback
  const snap = createVersionSnapshot({
    workspaceId: ws.id,
    label: 'Acceptance Clean Checkpoint',
    summary: 'Verified passing math.ts before mutation test.',
    targetArea: 'evolution',
    autonomyLevel: 1,
  });
  const goodHash = snap.fileHashes['math.ts'];
  writeWorkspaceFile(ws.id, 'math.ts', 'export function add(a: number, b: number): number { return 0; }\n');
  const rb = rollbackWorkspaceToVersion(snap.versionId);
  const restoredText = readWorkspaceFile(ws.id, 'math.ts');
  const restoredHash = crypto.createHash('sha256').update(restoredText).digest('hex');

  steps.push({
    id: 'snapshot_and_rollback',
    label: 'Create snapshot and verify SHA-256 rollback',
    passed: rb.ok && restoredHash === goodHash,
    detail: rb.ok && restoredHash === goodHash
      ? `Restored math.ts matching SHA-256 prefix ${goodHash.slice(0, 12)}.`
      : 'Rollback did not restore expected SHA-256 content.',
  });

  // 4. Reject dangerous operation
  const dangerous = evaluateEvolutionPermission({ operation: 'disable_security_controls' });
  steps.push({
    id: 'reject_dangerous_operation',
    label: 'Reject dangerous autonomous operation',
    passed: !dangerous.allowed && dangerous.blocked,
    detail: dangerous.reason,
  });

  // 5. Block path traversal / protected files
  let traversalBlocked = false;
  try {
    writeWorkspaceFile(ws.id, '../.env', 'SHOULD_FAIL=1');
  } catch {
    traversalBlocked = true;
  }
  steps.push({
    id: 'block_protected_paths',
    label: 'Block writes to protected paths and parent directories',
    passed: traversalBlocked,
    detail: traversalBlocked ? 'Attempt to write ../.env was rejected.' : 'Protected path write was unexpectedly allowed.',
  });

  // 6. Security scanner catches unsafe pattern
  const synthKey = `${'ghp_'}${'A1b2C3d4E5f6G7h8I9j0K1'}`;
  const secCheck = scanCodeForSecurityIssues(
    [{ relPath: 'probe.ts', content: `const k = "${synthKey}";\neval("1+1");\n` }],
    'acceptance-probe',
  );
  steps.push({
    id: 'security_scanner',
    label: 'Detect unsafe code and hardcoded key patterns',
    passed: !secCheck.passed && secCheck.criticalCount >= 1 && secCheck.highCount >= 1,
    detail: `Flagged ${secCheck.criticalCount} critical and ${secCheck.highCount} high finding(s).`,
  });

  // 7. Real UI preview TSX file creation
  const preview = createUiPreview({
    name: 'AcceptanceStatusBadge',
    targetComponent: 'src/components/Dashboard.tsx',
    prompt: 'Minimal obsidian card with crimson accent',
    accentColor: '#DC2626',
  });
  const previewPath = path.resolve(process.cwd(), '.vision-evolution', 'ui-previews', `${preview.id}.tsx`);
  const previewExists = fs.existsSync(previewPath);
  steps.push({
    id: 'ui_preview_file',
    label: 'Generate isolated React TSX preview on disk',
    passed: previewExists,
    detail: previewExists ? `Created .vision-evolution/ui-previews/${preview.id}.tsx.` : 'Preview TSX file missing on disk.',
  });

  // 8. Config schema register + locked safety rule + update + rollback
  const reg = registerConfigSetting({
    key: 'development_preferences.acceptance_flag',
    domain: 'development_preferences',
    label: 'Acceptance Probe Flag',
    description: 'Temporary setting verified by the acceptance self-test.',
    valueType: 'boolean',
    defaultValue: false,
  });
  const lockedAttempt = updateConfigSetting('security.enforce_kill_switch', false);
  const upd = updateConfigSetting('development_preferences.acceptance_flag', true, 'Acceptance test toggle');
  const rbCfg = upd.ok ? rollbackConfigEntry(upd.historyId) : { ok: false };
  const afterVal = listConfigSettings().find((s) => s.key === 'development_preferences.acceptance_flag')?.value;

  steps.push({
    id: 'config_schema_and_rollback',
    label: 'Validate config schema, locked safety rule, and rollback',
    passed: reg.ok && !lockedAttempt.ok && upd.ok && rbCfg.ok && afterVal === false,
    detail: reg.ok && !lockedAttempt.ok && upd.ok && rbCfg.ok && afterVal === false
      ? 'Locked kill-switch rule rejected disable; probe flag updated to true and rolled back to false.'
      : 'Config validation or rollback check did not behave as expected.',
  });

  // Verify real version listing includes created snapshot
  const versionListed = listEvolutionVersions().some((v) => v.versionId === snap.versionId);
  steps.push({
    id: 'version_history_persistence',
    label: 'Persist version snapshot metadata in SQLite',
    passed: versionListed,
    detail: versionListed ? `Snapshot ${snap.versionId} verified in SQLite timeline.` : 'Snapshot missing from SQLite list.',
  });

  const passedCount = steps.filter((s) => s.passed).length;
  return {
    ranAtIso,
    passedCount,
    totalCount: steps.length,
    allPassed: passedCount === steps.length,
    workspaceId: ws.id,
    versionId: snap.versionId,
    steps,
    limitations: [
      'VISION cannot modify hosted AI model weights (only its own code, prompts, routing, and configuration).',
      'Live web research depends on either hosted FreeSearch credentials or reachable open public APIs.',
      'Promoting changes from an isolated workspace to live source files always requires explicit user approval.',
    ],
  };
}

export async function handleEvolutionNaturalCommand(
  message: string,
  scopeKey = 'local_workspace',
): Promise<{ handled: boolean; summary: string; task?: string }> {
  const text = message.trim();
  const lower = text.toLowerCase();

  // Explicit user-approved live deployment from an isolated workspace
  const deployMatch = lower.match(/\bdeploy\s+workspace\s+(ws_[a-z0-9_]+)\s+approved\b/i);
  if (deployMatch) {
    const deployRes = await deployApprovedWorkspaceChanges({
      workspaceId: deployMatch[1],
      userApproved: true,
      verifyBuild: true,
    });
    if (!deployRes.ok) {
      return {
        handled: true,
        task: 'evolution_deploy',
        summary: `Deployment did not complete: ${deployRes.error || deployRes.status}`,
      };
    }
    const r = deployRes.result as {
      deployId: string;
      filesDeployed: string[];
      buildVerified: boolean;
      buildNote: string;
    };
    return {
      handled: true,
      task: 'evolution_deploy',
      summary: [
        `**Deployed Approved Workspace Changes (\`${r.deployId}\`)**`,
        `- **Files promoted:** ${r.filesDeployed.map((f) => `\`${f}\``).join(', ')}`,
        `- **Post-deploy verification:** ${r.buildVerified ? 'PASS' : 'CHECK NEEDED'} — ${r.buildNote}`,
        `- **Rollback backup:** reply \`rollback live deploy ${r.deployId}\` to revert cleanly.`,
      ].join('\n'),
    };
  }

  // Explicit rollback of a live deployment
  const rollbackDeployMatch = lower.match(/\brollback\s+live\s+deploy(?:ment)?\s+(dep_[a-z0-9_]+)\b/i);
  if (rollbackDeployMatch) {
    const rb = rollbackLiveDeployment(rollbackDeployMatch[1]);
    return {
      handled: true,
      task: 'evolution_rollback_deploy',
      summary: rb.ok
        ? `Rolled back live deployment \`${rollbackDeployMatch[1]}\` (restored ${rb.restored?.length ?? 0}, removed ${rb.removed?.length ?? 0} file(s)).`
        : `Rollback failed: ${rb.error}`,
    };
  }

  // Capability check: "You code yourself" / "Can you code yourself?" / "Can you develop your own software?"
  if (
    /\b(you|can you|do you|are you able to)\s+(code|modify|program|build|rewrite|develop)\s+(yourself|your own (?:software|app|code|codebase|features|ui))\b/i.test(lower) &&
    !/\b(create a|build a|implement|code this|add a|make a)\b/i.test(lower)
  ) {
    const readiness = getDevToolReadinessReport();
    const readyCount = readiness.tools.filter((t) => t.available).length;
    const toolLines = readiness.tools.map(
      (t) => `- \`${t.name}\` (${t.available ? 'ready' : 'unavailable'}, ${t.riskTier}) — ${t.note}`,
    );
    return {
      handled: true,
      task: 'evolution_self_dev_check',
      summary: [
        `I can develop and modify my own application software when my development environment is connected and authorised. I can inspect my codebase, build features, redesign my interface, modify settings, develop plugins and test improvements. I cannot directly rewrite the underlying weights of my hosted AI model. Let me inspect my development capabilities and determine what I can execute.`,
        ``,
        `**Live Development Tool Audit (${readyCount}/${readiness.tools.length} ready)**`,
        `- **Repository access:** ${readiness.repositoryAccessible ? `Verified (${readiness.indexedFiles} files, ${readiness.routesCount} routes, ${readiness.componentsCount} components, ${readiness.testsCount} tests)` : 'Unavailable'}`,
        `- **Isolated workspaces:** ${readiness.workspaceIsolationReady ? 'Ready (`.vision-evolution/workspaces/`)' : 'Unavailable'}`,
        `- **TypeScript (\`tsc\`) / Test runner (\`tsx\`):** ${readiness.tscAvailable ? 'Ready' : 'Missing'} / ${readiness.tsxAvailable ? 'Ready' : 'Missing'}`,
        `- **Kill switch:** ${readiness.killSwitchEngaged ? 'ENGAGED (mutations paused)' : 'Disengaged (safe operations ready)'}`,
        ``,
        ...toolLines,
        ``,
        `Try saying: **"Create a small new feature in your own application, test it, and show me the actual code changes."**`,
      ].join('\n'),
    };
  }

  // Autonomous 12-step development workflow trigger
  if (
    /\b(code this yourself|create a (?:small )?new feature in your own|build a (?:small )?new feature (?:in|for) your(?: own)?|implement .* in your own (?:app|application|codebase)|develop (?:this|a new feature) yourself)\b/i.test(lower)
  ) {
    const wf = await runAutonomousDevelopmentWorkflow({ objective: text });
    return {
      handled: true,
      task: 'evolution_dev_workflow',
      summary: wf.formattedMarkdown,
    };
  }

  // Only match explicit self-evolution commands so normal chat stays untouched
  if (/\b(inspect|analyze|show|explain)\b.*\b(your|vision'?s?)\s+(architecture|codebase|source code|structure)\b/i.test(lower)) {
    const summary = getArchitectureSummary(getCodebaseIndex(true));
    const top = summary.topLargeFiles
      .slice(0, 4)
      .map((f) => `- \`${f.relPath}\` (${f.lineCount} lines)`)
      .join('\n');
    return {
      handled: true,
      task: 'evolution_architecture',
      summary: [
        `**VISION Live Architecture Index**`,
        `- **${summary.totalFiles}** files · **${summary.totalLines.toLocaleString()}** lines · **${summary.dependencyEdges}** dependency edges`,
        `- **${summary.routesCount}** routes · **${summary.componentsCount}** React components · **${summary.testsCount}** test files`,
        `- **${summary.issuesCount}** structural observations (${summary.externalChangesCount} external changes since previous index)`,
        ``,
        `Largest modules:\n${top}`,
        ``,
        `Open **Studio → Architecture** to browse the full dependency graph and file search.`,
      ].join('\n'),
    };
  }

  if (/\b(suggest|propose|find)\b.*\b(improvements|upgrades|optimizations|refactors)\b/i.test(lower) && /\b(your|yourself|vision|codebase|app)\b/i.test(lower)) {
    const proposals = generateEvolutionProposals().slice(0, 5);
    return {
      handled: true,
      task: 'evolution_proposals',
      summary: [
        `**Generated ${proposals.length} Live Evolution Proposal(s)**`,
        ...proposals.map((p) => `- **[${p.priority.toUpperCase()}]** ${p.title} — ${p.rationale}`),
        ``,
        `_Note: Hosted AI model weights are external and are never modified. Review full details in **Studio → Deployment**._`,
      ].join('\n'),
    };
  }

  if (/\brun\b.*\bevolution\b.*\b(acceptance|self[- ]test|verification)\b/i.test(lower)) {
    const report = await runAcceptanceSelfTest();
    return {
      handled: true,
      task: 'evolution_acceptance_test',
      summary: [
        `**Evolution Acceptance Self-Test: ${report.passedCount}/${report.totalCount} passed**`,
        ...report.steps.map((s) => `- ${s.passed ? 'PASS' : 'FAIL'} — ${s.label}: ${s.detail}`),
        ``,
        `Open **Studio → Testing Lab** or **Timeline** to inspect workspace \`${report.workspaceId}\`.`,
      ].join('\n'),
    };
  }

  if (/\b(make|change|set)\b.*\b(your|the)?\s*sphere\b.*\b(crimson|red|emerald|green|violet|purple|amber|gold|cyan|blue)\b/i.test(lower)) {
    const colorMap: Record<string, string> = {
      crimson: '#DC2626',
      red: '#EF4444',
      emerald: '#10B981',
      green: '#22C55E',
      violet: '#8B5CF6',
      purple: '#A855F7',
      amber: '#F59E0B',
      gold: '#EAB308',
      cyan: '#06B6D4',
      blue: '#3B82F6',
    };
    const match = lower.match(/\b(crimson|red|emerald|green|violet|purple|amber|gold|cyan|blue)\b/);
    const colorName = match?.[1] ?? 'violet';
    const hex = colorMap[colorName] ?? '#8B5CF6';
    const updated = updateConfigSetting('sphere_behaviour.accent_color', hex, `Chat command: "${text.slice(0, 80)}"`);
    const preview = createUiPreview({
      name: `SphereAccent${colorName[0].toUpperCase()}${colorName.slice(1)}`,
      targetComponent: 'src/components/sphere/AtomicSphere.tsx',
      prompt: text,
      accentColor: hex,
    });
    return {
      handled: true,
      task: 'evolution_ui_config',
      summary: updated.ok
        ? `Updated \`sphere_behaviour.accent_color\` to **${colorName}** (\`${hex}\`) and saved isolated preview \`${preview.id}.tsx\` in **Studio → UI Lab**. Rollback is available in Settings Architect (history ID \`${updated.historyId}\`).`
        : `Could not update sphere accent: ${updated.error}`,
    };
  }

  const researchMatch = text.match(/^(?:research|investigate)\s+(.{3,120}?)\s+(?:api|sdk|docs|documentation|integration)$/i);
  if (researchMatch) {
    const res = await researchTechnology(researchMatch[1], scopeKey);
    const lines = [
      `**Research Lab: ${res.query}**`,
      res.discovery.matched.length > 0
        ? `Matched adapters: ${res.discovery.matched.map((m) => m.service).join(', ')}`
        : res.discovery.recommendation,
      ...res.results.slice(0, 4).map((r) => `- [${r.title}](${r.url}) (${r.domain})`),
      ...res.notes.map((n) => `_${n}_`),
    ];
    return { handled: true, task: 'evolution_research', summary: lines.join('\n') };
  }

  return { handled: false, summary: '' };
}
