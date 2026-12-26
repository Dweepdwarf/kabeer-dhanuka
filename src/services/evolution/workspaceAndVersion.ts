/**
 * VISION — Autonomous Evolution Engine: Safe Isolated Workspaces, Versioning & Rollback (Phase 2).
 *
 * Security invariants:
 * - All experimental edits happen strictly inside `.vision-evolution/workspaces/<id>/`.
 * - Path confinement enforced via path.resolve + trailing path.sep prefix check.
 * - Forbidden paths (.data/, .env, .vault.key, credentials, node_modules, dist) are never readable/writable.
 * - Immutable version snapshots store SHA-256 hashes and complete backups for rollback.
 * - Level 1 / Level 2 / Level 3 permission system blocks silent dangerous mutations and
 *   records every event in the tamper-evident SHA-256 SQLite audit chain.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getLocalSqliteDb } from '../../db/sqliteStore.ts';
import { appendAuditChainEntry } from '../pcControl/auditChain.ts';

export type AutonomyLevel = 1 | 2 | 3;

export interface WorkspaceRecord {
  id: string;
  name: string;
  objective: string;
  basePath: string;
  status: 'active' | 'verified' | 'promoted' | 'discarded';
  files: string[];
  createdAtIso: string;
  updatedAtIso: string;
}

export interface EvolutionVersionRecord {
  versionId: string;
  workspaceId: string;
  label: string;
  summary: string;
  targetArea: string;
  autonomyLevel: AutonomyLevel;
  status: 'snapshot' | 'staged' | 'deployed' | 'rolled_back';
  fileHashes: Record<string, string>;
  backupFiles: string[];
  createdAtIso: string;
  rolledBackAtIso: string | null;
}

export interface PermissionDecision {
  allowed: boolean;
  level: AutonomyLevel;
  requiresApproval: boolean;
  blocked: boolean;
  reason: string;
}

const EVOLUTION_ROOT = path.resolve(process.cwd(), '.vision-evolution');
const WORKSPACES_DIR = path.join(EVOLUTION_ROOT, 'workspaces');
const VERSIONS_DIR = path.join(EVOLUTION_ROOT, 'versions');

const FORBIDDEN_PATTERNS = [
  /(^|\/)\.env($|\.)/i,
  /(^|\/)\.data(\/|$)/i,
  /\.vault\.key$/i,
  /credentials\.enc\.json$/i,
  /spotify-tokens\.enc\.json$/i,
  /companion-devices\.enc\.json$/i,
  /(^|\/)node_modules(\/|$)/i,
  /(^|\/)dist(\/|$)/i,
  /(^|\/)\.git(\/|$)/i,
  /firestore\.rules$/i,
];

const DANGEROUS_OPERATIONS = new Set([
  'disable_security_controls',
  'bypass_permissions',
  'delete_user_data',
  'exfiltrate_secrets',
  'modify_auth_boundaries',
  'purchase_subscription',
  'spend_money',
]);

let tablesReadyDb: object | null = null;

function ensureDirs(): void {
  fs.mkdirSync(WORKSPACES_DIR, { recursive: true, mode: 0o700 });
  fs.mkdirSync(VERSIONS_DIR, { recursive: true, mode: 0o700 });
}

function ensureTables(): void {
  const db = getLocalSqliteDb();
  if (tablesReadyDb === db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS evolution_workspaces (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      objective TEXT NOT NULL,
      status TEXT NOT NULL,
      files_json TEXT NOT NULL,
      created_at_iso TEXT NOT NULL,
      updated_at_iso TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS evolution_versions (
      version_id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      label TEXT NOT NULL,
      summary TEXT NOT NULL,
      target_area TEXT NOT NULL,
      autonomy_level INTEGER NOT NULL,
      status TEXT NOT NULL,
      file_hashes_json TEXT NOT NULL,
      backup_files_json TEXT NOT NULL,
      created_at_iso TEXT NOT NULL,
      rolled_back_at_iso TEXT
    );
  `);
  tablesReadyDb = db;
}

export function isForbiddenPath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || normalized.includes('\0') || normalized.includes('..')) return true;
  return FORBIDDEN_PATTERNS.some((rx) => rx.test(normalized));
}

function resolveConfined(baseDir: string, relPath: string): string {
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (isForbiddenPath(cleanRel)) {
    throw new Error(`Access denied for protected path: ${cleanRel}`);
  }
  const absBase = path.resolve(baseDir);
  const absTarget = path.resolve(absBase, cleanRel);
  const prefix = absBase.endsWith(path.sep) ? absBase : `${absBase}${path.sep}`;
  if (!absTarget.startsWith(prefix)) {
    throw new Error(`Path escapes allowed directory: ${cleanRel}`);
  }
  return absTarget;
}

export function evaluateEvolutionPermission(input: {
  operation: string;
  targetPath?: string;
  userApproved?: boolean;
}): PermissionDecision {
  const op = input.operation.trim().toLowerCase();

  if (DANGEROUS_OPERATIONS.has(op)) {
    return {
      allowed: false,
      level: 3,
      requiresApproval: true,
      blocked: true,
      reason: `Operation "${op}" requires explicit user authorization and cannot run autonomously.`,
    };
  }

  if (input.targetPath && isForbiddenPath(input.targetPath)) {
    return {
      allowed: false,
      level: 3,
      requiresApproval: true,
      blocked: true,
      reason: `Protected path "${input.targetPath}" is off-limits to autonomous modification.`,
    };
  }

  // Level 1: autonomous internal analysis, isolated workspaces, tests, previews
  if (
    [
      'read_codebase',
      'analyze_architecture',
      'create_workspace',
      'write_workspace_file',
      'run_workspace_tests',
      'security_scan',
      'generate_ui_preview',
      'research_docs',
    ].includes(op)
  ) {
    return {
      allowed: true,
      level: 1,
      requiresApproval: false,
      blocked: false,
      reason: 'Level 1 autonomous internal development operation.',
    };
  }

  // Level 2: controlled configuration / staging / promotion
  if (['update_config', 'create_setting', 'apply_ui_preset', 'promote_to_live', 'rollback_live'].includes(op)) {
    if (op === 'promote_to_live' && !input.userApproved) {
      return {
        allowed: false,
        level: 2,
        requiresApproval: true,
        blocked: false,
        reason: 'Promoting workspace changes to the live application requires user confirmation.',
      };
    }
    return {
      allowed: true,
      level: 2,
      requiresApproval: false,
      blocked: false,
      reason: 'Level 2 controlled operation permitted with snapshot backup & audit logging.',
    };
  }

  // Unknown operations default to Level 3 explicit approval
  return {
    allowed: Boolean(input.userApproved),
    level: 3,
    requiresApproval: !input.userApproved,
    blocked: !input.userApproved,
    reason: `Unrecognized operation "${op}" defaults to Level 3 explicit user approval.`,
  };
}

function sha256(content: string | Buffer): string {
  return crypto.createHash('sha256').update(content).digest('hex');
}

export function createWorkspace(input: {
  name: string;
  objective: string;
  seedFiles?: string[];
}): WorkspaceRecord {
  ensureDirs();
  ensureTables();
  const id = `ws_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const basePath = path.join(WORKSPACES_DIR, id);
  fs.mkdirSync(basePath, { recursive: true, mode: 0o700 });

  const copied: string[] = [];
  const repoRoot = path.resolve(process.cwd());
  for (const rel of input.seedFiles ?? []) {
    try {
      const src = resolveConfined(repoRoot, rel);
      if (fs.existsSync(src) && fs.statSync(src).isFile()) {
        const dst = resolveConfined(basePath, rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(src, dst);
        copied.push(rel.replace(/\\/g, '/').replace(/^\/+/, ''));
      }
    } catch {
      // skip forbidden or missing seed file
    }
  }

  const nowIso = new Date().toISOString();
  const db = getLocalSqliteDb();
  db.prepare(
    `INSERT INTO evolution_workspaces (id, name, objective, status, files_json, created_at_iso, updated_at_iso)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  ).run(id, input.name.slice(0, 100), input.objective.slice(0, 500), 'active', JSON.stringify(copied), nowIso, nowIso);

  appendAuditChainEntry({
    brain: 'evolution_workspace',
    actionId: 'evolution.create_workspace',
    tier: 'SAFE',
    decision: 'executed',
    inputs: { id, name: input.name, seedCount: copied.length },
    resultSummary: `Created isolated workspace ${id} (${input.name}).`,
  });

  return {
    id,
    name: input.name.slice(0, 100),
    objective: input.objective.slice(0, 500),
    basePath,
    status: 'active',
    files: copied,
    createdAtIso: nowIso,
    updatedAtIso: nowIso,
  };
}

export function getWorkspace(workspaceId: string): WorkspaceRecord | null {
  if (!/^ws_[a-zA-Z0-9_]+$/.test(workspaceId)) return null;
  ensureTables();
  const db = getLocalSqliteDb();
  const row = db
    .prepare(
      `SELECT id, name, objective, status, files_json, created_at_iso, updated_at_iso
       FROM evolution_workspaces WHERE id = ?`,
    )
    .get(workspaceId) as unknown as
    | {
        id: string;
        name: string;
        objective: string;
        status: WorkspaceRecord['status'];
        files_json: string;
        created_at_iso: string;
        updated_at_iso: string;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    objective: row.objective,
    basePath: path.join(WORKSPACES_DIR, row.id),
    status: row.status,
    files: JSON.parse(row.files_json) as string[],
    createdAtIso: row.created_at_iso,
    updatedAtIso: row.updated_at_iso,
  };
}

export function listWorkspaces(): WorkspaceRecord[] {
  ensureTables();
  const db = getLocalSqliteDb();
  const rows = db
    .prepare(
      `SELECT id, name, objective, status, files_json, created_at_iso, updated_at_iso
       FROM evolution_workspaces ORDER BY updated_at_iso DESC LIMIT 50`,
    )
    .all() as unknown as Array<{
    id: string;
    name: string;
    objective: string;
    status: WorkspaceRecord['status'];
    files_json: string;
    created_at_iso: string;
    updated_at_iso: string;
  }>;
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    objective: row.objective,
    basePath: path.join(WORKSPACES_DIR, row.id),
    status: row.status,
    files: JSON.parse(row.files_json) as string[],
    createdAtIso: row.created_at_iso,
    updatedAtIso: row.updated_at_iso,
  }));
}

export function writeWorkspaceFile(workspaceId: string, relPath: string, content: string): { relPath: string; sha256: string } {
  const ws = getWorkspace(workspaceId);
  if (!ws) throw new Error(`Workspace ${workspaceId} not found.`);
  const perm = evaluateEvolutionPermission({ operation: 'write_workspace_file', targetPath: relPath });
  if (!perm.allowed) throw new Error(perm.reason);

  const absTarget = resolveConfined(ws.basePath, relPath);
  const cleanRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  fs.mkdirSync(path.dirname(absTarget), { recursive: true });
  fs.writeFileSync(absTarget, content, 'utf8');

  const filesSet = new Set(ws.files);
  filesSet.add(cleanRel);
  const nextFiles = [...filesSet].sort();
  const nowIso = new Date().toISOString();
  getLocalSqliteDb()
    .prepare('UPDATE evolution_workspaces SET files_json = ?, updated_at_iso = ? WHERE id = ?')
    .run(JSON.stringify(nextFiles), nowIso, workspaceId);

  return { relPath: cleanRel, sha256: sha256(content) };
}

export function readWorkspaceFile(workspaceId: string, relPath: string): string {
  const ws = getWorkspace(workspaceId);
  if (!ws) throw new Error(`Workspace ${workspaceId} not found.`);
  const absTarget = resolveConfined(ws.basePath, relPath);
  if (!fs.existsSync(absTarget)) throw new Error(`File not found in workspace: ${relPath}`);
  return fs.readFileSync(absTarget, 'utf8');
}

export function readRepoFileSafe(relPath: string): { relPath: string; content: string; sha256: string; lineCount: number } {
  const absTarget = resolveConfined(process.cwd(), relPath);
  if (!fs.existsSync(absTarget) || !fs.statSync(absTarget).isFile()) {
    throw new Error(`File not found: ${relPath}`);
  }
  const content = fs.readFileSync(absTarget, 'utf8');
  return {
    relPath: relPath.replace(/\\/g, '/').replace(/^\/+/, ''),
    content: content.slice(0, 200_000),
    sha256: sha256(content),
    lineCount: content.split(/\r?\n/).length,
  };
}

export function computeWorkspaceDiff(workspaceId: string): Array<{
  relPath: string;
  status: 'added' | 'modified' | 'unchanged';
  addedLines: number;
  removedLines: number;
  preview: string;
}> {
  const ws = getWorkspace(workspaceId);
  if (!ws) throw new Error(`Workspace ${workspaceId} not found.`);
  const out: Array<{ relPath: string; status: 'added' | 'modified' | 'unchanged'; addedLines: number; removedLines: number; preview: string }> = [];

  for (const rel of ws.files) {
    const wsPath = resolveConfined(ws.basePath, rel);
    if (!fs.existsSync(wsPath)) continue;
    const wsText = fs.readFileSync(wsPath, 'utf8');
    const repoPath = resolveConfined(process.cwd(), rel);
    if (!fs.existsSync(repoPath)) {
      const addedLines = wsText.split(/\r?\n/).length;
      out.push({
        relPath: rel,
        status: 'added',
        addedLines,
        removedLines: 0,
        preview: wsText.split(/\r?\n/).slice(0, 20).map((l) => `+ ${l}`).join('\n'),
      });
      continue;
    }
    const repoText = fs.readFileSync(repoPath, 'utf8');
    if (sha256(wsText) === sha256(repoText)) {
      out.push({ relPath: rel, status: 'unchanged', addedLines: 0, removedLines: 0, preview: '' });
      continue;
    }
    const oldLines = repoText.split(/\r?\n/);
    const newLines = wsText.split(/\r?\n/);
    const diffPreview: string[] = [];
    let added = 0;
    let removed = 0;
    const maxLen = Math.max(oldLines.length, newLines.length);
    for (let i = 0; i < maxLen; i += 1) {
      if (oldLines[i] !== newLines[i]) {
        if (oldLines[i] !== undefined) {
          removed += 1;
          if (diffPreview.length < 24) diffPreview.push(`- ${oldLines[i]}`);
        }
        if (newLines[i] !== undefined) {
          added += 1;
          if (diffPreview.length < 24) diffPreview.push(`+ ${newLines[i]}`);
        }
      }
    }
    out.push({ relPath: rel, status: 'modified', addedLines: added, removedLines: removed, preview: diffPreview.join('\n') });
  }
  return out;
}

export function createVersionSnapshot(input: {
  workspaceId: string;
  label: string;
  summary: string;
  targetArea: string;
  autonomyLevel?: AutonomyLevel;
}): EvolutionVersionRecord {
  ensureDirs();
  ensureTables();
  const ws = getWorkspace(input.workspaceId);
  if (!ws) throw new Error(`Workspace ${input.workspaceId} not found.`);

  const versionId = `v_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const backupDir = path.join(VERSIONS_DIR, versionId);
  fs.mkdirSync(backupDir, { recursive: true, mode: 0o700 });

  const fileHashes: Record<string, string> = {};
  const backupFiles: string[] = [];

  for (const rel of ws.files) {
    const absFile = resolveConfined(ws.basePath, rel);
    if (!fs.existsSync(absFile)) continue;
    const content = fs.readFileSync(absFile);
    fileHashes[rel] = sha256(content);
    const dst = resolveConfined(backupDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, content);
    backupFiles.push(rel);
  }

  const nowIso = new Date().toISOString();
  const level = input.autonomyLevel ?? 1;
  getLocalSqliteDb()
    .prepare(
      `INSERT INTO evolution_versions
       (version_id, workspace_id, label, summary, target_area, autonomy_level, status, file_hashes_json, backup_files_json, created_at_iso, rolled_back_at_iso)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
    )
    .run(
      versionId,
      ws.id,
      input.label.slice(0, 100),
      input.summary.slice(0, 500),
      input.targetArea.slice(0, 60),
      level,
      'snapshot',
      JSON.stringify(fileHashes),
      JSON.stringify(backupFiles),
      nowIso,
    );

  appendAuditChainEntry({
    brain: 'release_manager',
    actionId: 'evolution.snapshot',
    tier: 'SAFE',
    decision: 'executed',
    inputs: { versionId, workspaceId: ws.id, label: input.label, files: backupFiles.length },
    resultSummary: `Created version snapshot ${versionId} (${input.label}).`,
  });

  return {
    versionId,
    workspaceId: ws.id,
    label: input.label.slice(0, 100),
    summary: input.summary.slice(0, 500),
    targetArea: input.targetArea.slice(0, 60),
    autonomyLevel: level,
    status: 'snapshot',
    fileHashes,
    backupFiles,
    createdAtIso: nowIso,
    rolledBackAtIso: null,
  };
}

export function listEvolutionVersions(): EvolutionVersionRecord[] {
  ensureTables();
  const rows = getLocalSqliteDb()
    .prepare(
      `SELECT version_id, workspace_id, label, summary, target_area, autonomy_level, status, file_hashes_json, backup_files_json, created_at_iso, rolled_back_at_iso
       FROM evolution_versions ORDER BY created_at_iso DESC LIMIT 100`,
    )
    .all() as unknown as Array<{
    version_id: string;
    workspace_id: string;
    label: string;
    summary: string;
    target_area: string;
    autonomy_level: number;
    status: EvolutionVersionRecord['status'];
    file_hashes_json: string;
    backup_files_json: string;
    created_at_iso: string;
    rolled_back_at_iso: string | null;
  }>;
  return rows.map((r) => ({
    versionId: r.version_id,
    workspaceId: r.workspace_id,
    label: r.label,
    summary: r.summary,
    targetArea: r.target_area,
    autonomyLevel: (r.autonomy_level === 2 || r.autonomy_level === 3 ? r.autonomy_level : 1) as AutonomyLevel,
    status: r.status,
    fileHashes: JSON.parse(r.file_hashes_json) as Record<string, string>,
    backupFiles: JSON.parse(r.backup_files_json) as string[],
    createdAtIso: r.created_at_iso,
    rolledBackAtIso: r.rolled_back_at_iso,
  }));
}

export function rollbackWorkspaceToVersion(versionId: string): { ok: true; restoredFiles: string[]; version: EvolutionVersionRecord } | { ok: false; error: string } {
  if (!/^v_[a-zA-Z0-9_]+$/.test(versionId)) {
    return { ok: false, error: 'Invalid version ID.' };
  }
  ensureTables();
  const version = listEvolutionVersions().find((v) => v.versionId === versionId);
  if (!version) return { ok: false, error: 'Version snapshot not found.' };
  const ws = getWorkspace(version.workspaceId);
  if (!ws) return { ok: false, error: 'Associated workspace not found.' };

  const backupDir = path.join(VERSIONS_DIR, versionId);
  const restoredFiles: string[] = [];
  for (const rel of version.backupFiles) {
    const src = resolveConfined(backupDir, rel);
    const dst = resolveConfined(ws.basePath, rel);
    if (!fs.existsSync(src)) continue;
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    restoredFiles.push(rel);
  }

  const nowIso = new Date().toISOString();
  getLocalSqliteDb()
    .prepare('UPDATE evolution_versions SET status = ?, rolled_back_at_iso = ? WHERE version_id = ?')
    .run('rolled_back', nowIso, versionId);
  getLocalSqliteDb()
    .prepare('UPDATE evolution_workspaces SET files_json = ?, updated_at_iso = ? WHERE id = ?')
    .run(JSON.stringify(restoredFiles), nowIso, ws.id);

  appendAuditChainEntry({
    brain: 'release_manager',
    actionId: 'evolution.rollback',
    tier: 'ASK',
    decision: 'undone',
    inputs: { versionId, workspaceId: ws.id },
    resultSummary: `Rolled back workspace ${ws.id} to snapshot ${versionId} (${restoredFiles.length} file(s)).`,
  });

  return {
    ok: true,
    restoredFiles,
    version: { ...version, status: 'rolled_back', rolledBackAtIso: nowIso },
  };
}
