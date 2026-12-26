/**
 * VISION — Autonomous Evolution Engine Express API Routes (`/api/evolution/*`).
 *
 * Security invariants:
 * - Respects global kill switch on mutating endpoints.
 * - Uses optionalAuth consistently with existing VISION local/authenticated endpoints.
 * - Never exposes secrets, protected files (.env, .data/, .vault.key), or raw stack traces.
 */

import type express from 'express';
import { optionalAuth, type AuthRequest } from '../../middleware/auth.ts';
import { resolveScopeKey } from '../credentialStore.ts';
import { getKillSwitchState } from '../pcControl/killSwitch.ts';
import {
  getArchitectureSummary,
  getCodebaseIndex,
  getFileDependencyNeighborhood,
  searchCodebase,
} from './selfAwareness.ts';
import {
  computeWorkspaceDiff,
  createVersionSnapshot,
  createWorkspace,
  evaluateEvolutionPermission,
  listEvolutionVersions,
  listWorkspaces,
  readRepoFileSafe,
  readWorkspaceFile,
  rollbackWorkspaceToVersion,
  writeWorkspaceFile,
} from './workspaceAndVersion.ts';
import {
  listRecentTestRuns,
  reviewRepositorySecurity,
  reviewWorkspaceSecurity,
  runNodeTests,
  runPythonSyntaxCheck,
  runTypeCheck,
} from './buildTestSecurity.ts';
import {
  createUiPreview,
  listConfigHistory,
  listConfigSettings,
  listUiPreviews,
  registerConfigSetting,
  rollbackConfigEntry,
  updateConfigSetting,
  type ConfigDomain,
  type ConfigValueType,
} from './uiAndConfigEvolution.ts';
import {
  createOrchestratedRun,
  generateEvolutionProposals,
  listEvolutionProposals,
  listOrchestratedRuns,
  researchTechnology,
  runAcceptanceSelfTest,
  SPECIALIZED_AGENTS,
} from './orchestratorAndAgents.ts';
import {
  DEV_TOOL_NAMES,
  executeDevTool,
  getDevToolReadinessReport,
  listLiveDeployments,
  rollbackLiveDeployment,
  runAutonomousDevelopmentWorkflow,
  type DevToolName,
} from './devTools.ts';

function ensureNotKilled(res: express.Response): boolean {
  const ks = getKillSwitchState();
  if (ks.engaged) {
    res.status(423).json({
      ok: false,
      error: `Kill switch is engaged (${ks.reason || 'emergency stop'}). Release the kill switch before running evolution mutations.`,
    });
    return false;
  }
  return true;
}

export function mountEvolutionRoutes(app: express.Express): void {
  // Phase 1 — Self-Awareness & Architecture Explorer
  app.get('/api/evolution/architecture', optionalAuth, (req: AuthRequest, res) => {
    try {
      const refresh = req.query.refresh === '1' || req.query.refresh === 'true';
      const idx = getCodebaseIndex(refresh);
      const summary = getArchitectureSummary(idx);
      res.json({
        ok: true,
        summary,
        externalChanges: idx.externalChanges,
        issues: idx.issues,
      });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Failed to index architecture.' });
    }
  });

  app.get('/api/evolution/files/search', optionalAuth, (req: AuthRequest, res) => {
    const q = String(req.query.q ?? '').trim();
    const limit = Number(req.query.limit ?? 20);
    res.json({ ok: true, results: searchCodebase(q, Number.isFinite(limit) ? limit : 20) });
  });

  app.get('/api/evolution/files/deps', optionalAuth, (req: AuthRequest, res) => {
    const relPath = String(req.query.path ?? '').trim();
    if (!relPath) {
      res.status(400).json({ ok: false, error: 'Query parameter "path" is required.' });
      return;
    }
    res.json({ ok: true, ...getFileDependencyNeighborhood(relPath) });
  });

  app.get('/api/evolution/files/read', optionalAuth, (req: AuthRequest, res) => {
    const relPath = String(req.query.path ?? '').trim();
    if (!relPath) {
      res.status(400).json({ ok: false, error: 'Query parameter "path" is required.' });
      return;
    }
    try {
      res.json({ ok: true, ...readRepoFileSafe(relPath) });
    } catch (err) {
      res.status(403).json({ ok: false, error: err instanceof Error ? err.message : 'File read denied.' });
    }
  });

  // Phase 2 — Isolated Workspaces, Versioning & Rollback
  app.get('/api/evolution/workspaces', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, workspaces: listWorkspaces() });
  });

  app.post('/api/evolution/workspaces', optionalAuth, (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const name = String(body.name ?? '').trim();
      const objective = String(body.objective ?? '').trim();
      const seedFiles = Array.isArray(body.seedFiles)
        ? body.seedFiles.filter((x): x is string => typeof x === 'string').slice(0, 12)
        : [];
      if (!name) {
        res.status(400).json({ ok: false, error: 'Workspace name is required.' });
        return;
      }
      const workspace = createWorkspace({ name, objective: objective || 'Isolated evolution session', seedFiles });
      res.status(201).json({ ok: true, workspace });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Could not create workspace.' });
    }
  });

  app.get('/api/evolution/workspaces/:id/diff', optionalAuth, (req: AuthRequest, res) => {
    try {
      const diff = computeWorkspaceDiff(String(req.params.id ?? ''));
      res.json({ ok: true, diff });
    } catch (err) {
      res.status(404).json({ ok: false, error: err instanceof Error ? err.message : 'Workspace not found.' });
    }
  });

  app.get('/api/evolution/workspaces/:id/files', optionalAuth, (req: AuthRequest, res) => {
    try {
      const relPath = String(req.query.path ?? '').trim();
      if (!relPath) {
        res.status(400).json({ ok: false, error: 'Query parameter "path" is required.' });
        return;
      }
      const content = readWorkspaceFile(String(req.params.id ?? ''), relPath);
      res.json({ ok: true, relPath, content });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Could not read workspace file.' });
    }
  });

  app.post('/api/evolution/workspaces/:id/files', optionalAuth, (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const relPath = String(body.path ?? '').trim();
      const content = typeof body.content === 'string' ? body.content : '';
      if (!relPath) {
        res.status(400).json({ ok: false, error: 'File path is required.' });
        return;
      }
      const saved = writeWorkspaceFile(String(req.params.id ?? ''), relPath, content);
      res.json({ ok: true, ...saved });
    } catch (err) {
      res.status(403).json({ ok: false, error: err instanceof Error ? err.message : 'Write denied.' });
    }
  });

  app.get('/api/evolution/versions', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, versions: listEvolutionVersions() });
  });

  app.post('/api/evolution/versions', optionalAuth, (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const workspaceId = String(body.workspaceId ?? '').trim();
      const label = String(body.label ?? 'Manual Snapshot').trim();
      const summary = String(body.summary ?? '').trim();
      const targetArea = String(body.targetArea ?? 'general').trim();
      const version = createVersionSnapshot({ workspaceId, label, summary, targetArea, autonomyLevel: 1 });
      res.status(201).json({ ok: true, version });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Snapshot failed.' });
    }
  });

  app.post('/api/evolution/versions/:versionId/rollback', optionalAuth, (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    const out = rollbackWorkspaceToVersion(String(req.params.versionId ?? ''));
    res.status(out.ok ? 200 : 400).json(out);
  });

  // Phase 3 — Build, Test & Security Review
  app.get('/api/evolution/tests/history', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, runs: listRecentTestRuns(40) });
  });

  app.post('/api/evolution/tests/tsc', optionalAuth, async (_req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    const result = await runTypeCheck();
    res.json({ ok: true, result });
  });

  app.post('/api/evolution/tests/node', optionalAuth, async (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const testPath = String(body.path ?? '').trim();
      const workspaceId = typeof body.workspaceId === 'string' && body.workspaceId.trim() ? body.workspaceId.trim() : undefined;
      const result = await runNodeTests(testPath, workspaceId ? { workspaceId } : undefined);
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Test run rejected.' });
    }
  });

  app.post('/api/evolution/tests/python', optionalAuth, async (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await runPythonSyntaxCheck(String(body.path ?? 'pc_agent/daemon.py'));
      res.json({ ok: true, result });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Python syntax check failed.' });
    }
  });

  app.get('/api/evolution/security/repo', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, report: reviewRepositorySecurity() });
  });

  app.get('/api/evolution/security/workspace/:id', optionalAuth, (req: AuthRequest, res) => {
    try {
      res.json({ ok: true, report: reviewWorkspaceSecurity(String(req.params.id ?? '')) });
    } catch (err) {
      res.status(404).json({ ok: false, error: err instanceof Error ? err.message : 'Workspace not found.' });
    }
  });

  app.post('/api/evolution/permissions/check', optionalAuth, (req: AuthRequest, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const decision = evaluateEvolutionPermission({
      operation: String(body.operation ?? ''),
      targetPath: typeof body.targetPath === 'string' ? body.targetPath : undefined,
      userApproved: Boolean(body.userApproved),
    });
    res.json({ ok: true, decision });
  });

  // Phase 4 — UI Evolution Previews
  app.get('/api/evolution/ui/previews', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, previews: listUiPreviews() });
  });

  app.post('/api/evolution/ui/previews', optionalAuth, (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const name = String(body.name ?? 'CustomVisionComponent').trim();
      const prompt = String(body.prompt ?? '').trim();
      if (!prompt) {
        res.status(400).json({ ok: false, error: 'Prompt description is required.' });
        return;
      }
      const preview = createUiPreview({
        name,
        targetComponent: typeof body.targetComponent === 'string' ? body.targetComponent : null,
        prompt,
        accentColor: typeof body.accentColor === 'string' ? body.accentColor : undefined,
        tsxCode: typeof body.tsxCode === 'string' ? body.tsxCode : undefined,
      });
      res.status(201).json({ ok: true, preview });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Could not generate preview.' });
    }
  });

  // Phase 5 — Self-Configuration Schema Registry
  app.get('/api/evolution/config', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, settings: listConfigSettings() });
  });

  app.post('/api/evolution/config', optionalAuth, (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const out = registerConfigSetting({
      key: String(body.key ?? ''),
      domain: String(body.domain ?? 'development_preferences') as ConfigDomain,
      label: String(body.label ?? ''),
      description: String(body.description ?? ''),
      valueType: String(body.valueType ?? 'boolean') as ConfigValueType,
      defaultValue: (body.defaultValue ?? false) as boolean | number | string,
      min: typeof body.min === 'number' ? body.min : undefined,
      max: typeof body.max === 'number' ? body.max : undefined,
      enumOptions: Array.isArray(body.enumOptions)
        ? body.enumOptions.filter((x): x is string => typeof x === 'string')
        : undefined,
    });
    res.status(out.ok ? 201 : 400).json(out);
  });

  app.put('/api/evolution/config/:key', optionalAuth, (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const out = updateConfigSetting(
      String(req.params.key ?? ''),
      body.value,
      typeof body.reason === 'string' ? body.reason : 'Updated via VISION Studio',
    );
    res.status(out.ok ? 200 : 400).json(out);
  });

  app.get('/api/evolution/config/history', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, history: listConfigHistory(50) });
  });

  app.post('/api/evolution/config/history/:id/rollback', optionalAuth, (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    const out = rollbackConfigEntry(String(req.params.id ?? ''));
    res.status(out.ok ? 200 : 400).json(out);
  });

  // Phase 6 — Specialized Agents & Orchestrated Runs
  app.get('/api/evolution/agents', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, agents: SPECIALIZED_AGENTS });
  });

  app.get('/api/evolution/runs', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, runs: listOrchestratedRuns(20) });
  });

  app.post('/api/evolution/runs', optionalAuth, (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const run = createOrchestratedRun(String(body.objective ?? ''));
      res.status(201).json({ ok: true, run });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Orchestrated run failed.' });
    }
  });

  // Phase 7 — Autonomous Research Lab
  app.post('/api/evolution/research', optionalAuth, async (req: AuthRequest, res) => {
    try {
      const scopeKey = resolveScopeKey(req.user?.uid ?? null);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const data = await researchTechnology(String(body.query ?? ''), scopeKey);
      res.json({ ok: true, ...data });
    } catch (err) {
      res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Research query failed.' });
    }
  });

  // Phase 8 — Evolution Proposals & Acceptance Self-Test
  app.get('/api/evolution/proposals', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, proposals: listEvolutionProposals() });
  });

  app.post('/api/evolution/proposals/analyze', optionalAuth, (_req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    res.json({ ok: true, proposals: generateEvolutionProposals() });
  });

  app.post('/api/evolution/acceptance-test', optionalAuth, async (_req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    try {
      const report = await runAcceptanceSelfTest();
      res.json({ ok: true, report });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Acceptance self-test failed.' });
    }
  });

  // Real 15-Tool Self-Development Registry & 12-Step Autonomous Workflow
  app.get('/api/evolution/dev-tools', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, readiness: getDevToolReadinessReport() });
  });

  app.post('/api/evolution/dev-tools/execute', optionalAuth, async (req: AuthRequest, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const tool = String(body.tool ?? '').trim();
    if (!(DEV_TOOL_NAMES as readonly string[]).includes(tool)) {
      res.status(400).json({ ok: false, error: `Unknown development tool: ${tool}` });
      return;
    }
    const args = body.args && typeof body.args === 'object' && !Array.isArray(body.args)
      ? (body.args as Record<string, unknown>)
      : {};
    const out = await executeDevTool(tool as DevToolName, args, {
      userConfirmed: body.userConfirmed === true || body.userApproved === true,
    });
    res.status(out.ok ? 200 : out.status === 'requires_confirmation' ? 409 : 400).json(out);
  });

  app.post('/api/evolution/dev-workflow', optionalAuth, async (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const result = await runAutonomousDevelopmentWorkflow({
        objective: String(body.objective ?? ''),
        featureName: typeof body.featureName === 'string' ? body.featureName : undefined,
      });
      res.status(201).json({ ok: result.ok, workflow: result });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Development workflow failed.' });
    }
  });

  app.get('/api/evolution/deployments', optionalAuth, (_req: AuthRequest, res) => {
    res.json({ ok: true, deployments: listLiveDeployments(30) });
  });

  app.post('/api/evolution/deployments/:deployId/rollback', optionalAuth, (req: AuthRequest, res) => {
    if (!ensureNotKilled(res)) return;
    const out = rollbackLiveDeployment(String(req.params.deployId ?? ''));
    res.status(out.ok ? 200 : 400).json(out);
  });
}
