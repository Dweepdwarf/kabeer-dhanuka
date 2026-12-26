/**
 * VISION — Autonomous Evolution Engine: Build, Test, Debugging & Security Review (Phase 3).
 *
 * Security invariants:
 * - Runs ONLY allowlisted commands via child_process.execFile (never shell: true).
 * - Test/compile paths strictly confined to either the workspace or repository root.
 * - Security Review blocks promotion if critical findings exist.
 * - Never fakes test passes; always returns real stdout, stderr, exitCode, and durationMs.
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getLocalSqliteDb } from '../../db/sqliteStore.ts';
import {
  getWorkspace,
  isForbiddenPath,
  readWorkspaceFile,
  writeWorkspaceFile,
} from './workspaceAndVersion.ts';

export interface ParsedDiagnostic {
  file: string;
  line: number | null;
  column: number | null;
  code: string | null;
  message: string;
}

export interface CommandCheckResult {
  id: string;
  kind: 'tsc' | 'node_test' | 'python_syntax';
  ok: boolean;
  exitCode: number;
  durationMs: number;
  stdout: string;
  stderr: string;
  diagnostics: ParsedDiagnostic[];
  ranAtIso: string;
  target: string;
}

export interface SecurityFinding {
  severity: 'critical' | 'high' | 'medium' | 'low' | 'info';
  rule: string;
  file: string;
  line: number;
  snippet: string;
  recommendation: string;
}

export interface SecurityReviewReport {
  reviewedAtIso: string;
  target: string;
  passed: boolean;
  criticalCount: number;
  highCount: number;
  mediumCount: number;
  lowCount: number;
  findings: SecurityFinding[];
}

const SECURITY_RULES: Array<{
  severity: SecurityFinding['severity'];
  rule: string;
  regex: RegExp;
  recommendation: string;
}> = [
  {
    severity: 'critical',
    rule: 'hardcoded_secret_key',
    regex: /\b(sk-or-v1-[A-Za-z0-9]{20,}|nvapi-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{25,})\b/,
    recommendation: 'Remove hardcoded credentials and read from process.env or the encrypted server vault.',
  },
  {
    severity: 'high',
    rule: 'unsafe_html_injection',
    regex: /\b(dangerouslySetInnerHTML|\.innerHTML\s*=|document\.write\s*\()/,
    recommendation: 'Use safe framework JSX bindings instead of raw HTML injection.',
  },
  {
    severity: 'high',
    rule: 'dynamic_code_eval',
    regex: /\b(eval\s*\(|new\s+Function\s*\()/,
    recommendation: 'Avoid dynamic code evaluation; use deterministic parsers or allowlisted handlers.',
  },
  {
    severity: 'high',
    rule: 'shell_execution_true',
    regex: /\bshell\s*:\s*true\b|\bshell\s*=\s*True\b/,
    recommendation: 'Use execFile / subprocess argument arrays without invoking a shell.',
  },
  {
    severity: 'medium',
    rule: 'disable_auth_bypass',
    regex: /\b(skipAuth\s*:\s*true|disableAuth\s*=\s*true|rejectUnauthorized\s*:\s*false)\b/i,
    recommendation: 'Keep authentication and TLS verification enabled.',
  },
  {
    severity: 'medium',
    rule: 'weak_hash_algorithm',
    regex: /createHash\(\s*['"](?:md5|sha1)['"]\s*\)/i,
    recommendation: 'Use SHA-256 or stronger cryptographic hashing.',
  },
];

let testTableDb: object | null = null;

function ensureTestTable(): void {
  const db = getLocalSqliteDb();
  if (testTableDb === db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS evolution_test_runs (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      target TEXT NOT NULL,
      ok INTEGER NOT NULL,
      exit_code INTEGER NOT NULL,
      duration_ms INTEGER NOT NULL,
      summary TEXT NOT NULL,
      ran_at_iso TEXT NOT NULL
    );
  `);
  testTableDb = db;
}

function recordTestRun(res: CommandCheckResult): void {
  try {
    ensureTestTable();
    const summary = res.ok
      ? `${res.kind} passed (${res.durationMs}ms)`
      : `${res.kind} failed (exit ${res.exitCode}): ${res.diagnostics[0]?.message || res.stderr.slice(0, 120) || res.stdout.slice(0, 120)}`;
    getLocalSqliteDb()
      .prepare(
        `INSERT INTO evolution_test_runs (id, kind, target, ok, exit_code, duration_ms, summary, ran_at_iso)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(res.id, res.kind, res.target, res.ok ? 1 : 0, res.exitCode, res.durationMs, summary.slice(0, 300), res.ranAtIso);
  } catch {
    // non-fatal
  }
}

export function listRecentTestRuns(limit = 30): Array<{
  id: string;
  kind: string;
  target: string;
  ok: boolean;
  exitCode: number;
  durationMs: number;
  summary: string;
  ranAtIso: string;
}> {
  try {
    ensureTestTable();
    const rows = getLocalSqliteDb()
      .prepare(
        `SELECT id, kind, target, ok, exit_code, duration_ms, summary, ran_at_iso
         FROM evolution_test_runs ORDER BY ran_at_iso DESC LIMIT ?`,
      )
      .all(Math.max(1, Math.min(100, Math.round(limit)))) as unknown as Array<{
      id: string;
      kind: string;
      target: string;
      ok: number;
      exit_code: number;
      duration_ms: number;
      summary: string;
      ran_at_iso: string;
    }>;
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      target: r.target,
      ok: Boolean(r.ok),
      exitCode: r.exit_code,
      durationMs: r.duration_ms,
      summary: r.summary,
      ranAtIso: r.ran_at_iso,
    }));
  } catch {
    return [];
  }
}

function runExecFile(
  bin: string,
  args: string[],
  cwd: string,
  timeoutMs = 30_000,
): Promise<{ exitCode: number; stdout: string; stderr: string; durationMs: number }> {
  const start = Date.now();
  const childEnv: NodeJS.ProcessEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      { cwd, env: childEnv, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024, shell: false },
      (err, stdout, stderr) => {
        const exitCode =
          err && typeof (err as { code?: unknown }).code === 'number'
            ? ((err as { code: number }).code)
            : err
              ? 1
              : 0;
        resolve({
          exitCode,
          stdout: String(stdout ?? '').slice(0, 16_000),
          stderr: String(stderr ?? (err && !stderr ? err.message : '')).slice(0, 16_000),
          durationMs: Date.now() - start,
        });
      },
    );
  });
}

function parseTscDiagnostics(output: string): ParsedDiagnostic[] {
  const out: ParsedDiagnostic[] = [];
  for (const line of output.split(/\r?\n/)) {
    const m = line.match(/^([^:(]+)\((\d+),(\d+)\):\s+error\s+(TS\d+):\s+(.+)$/);
    if (m) {
      out.push({
        file: m[1].trim(),
        line: Number(m[2]),
        column: Number(m[3]),
        code: m[4],
        message: m[5].trim(),
      });
    }
  }
  return out.slice(0, 50);
}

export async function runTypeCheck(): Promise<CommandCheckResult> {
  const res = await runExecFile('npx', ['tsc', '--noEmit'], process.cwd(), 45_000);
  const combined = `${res.stdout}\n${res.stderr}`;
  const result: CommandCheckResult = {
    id: `chk_${Date.now()}_tsc`,
    kind: 'tsc',
    ok: res.exitCode === 0,
    exitCode: res.exitCode,
    durationMs: res.durationMs,
    stdout: res.stdout,
    stderr: res.stderr,
    diagnostics: parseTscDiagnostics(combined),
    ranAtIso: new Date().toISOString(),
    target: 'repository',
  };
  recordTestRun(result);
  return result;
}

export async function runNodeTests(
  relTestPath: string,
  options?: { workspaceId?: string },
): Promise<CommandCheckResult> {
  const cleanRel = relTestPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (isForbiddenPath(cleanRel) || !/\.(test|spec)\.(ts|js|mjs)$/.test(cleanRel)) {
    throw new Error(`Test runner only allows non-protected *.test.ts / *.spec.ts files: ${cleanRel}`);
  }

  let cwd = process.cwd();
  if (options?.workspaceId) {
    const ws = getWorkspace(options.workspaceId);
    if (!ws) throw new Error(`Workspace ${options.workspaceId} not found.`);
    cwd = ws.basePath;
  }

  const absTest = path.resolve(cwd, cleanRel);
  const prefix = cwd.endsWith(path.sep) ? cwd : `${cwd}${path.sep}`;
  if (!absTest.startsWith(prefix) || !fs.existsSync(absTest)) {
    throw new Error(`Test file not found inside allowed directory: ${cleanRel}`);
  }

  const tsxBin = path.resolve(process.cwd(), 'node_modules', '.bin', 'tsx');
  const bin = fs.existsSync(tsxBin) ? tsxBin : 'npx';
  const args = fs.existsSync(tsxBin) ? ['--test', absTest] : ['tsx', '--test', absTest];

  const res = await runExecFile(bin, args, cwd, 30_000);
  const diagnostics: ParsedDiagnostic[] = [];
  if (res.exitCode !== 0) {
    for (const line of `${res.stdout}\n${res.stderr}`.split(/\r?\n/)) {
      if (/^(not ok |AssertionError|Error:|TypeError:|ReferenceError:)/.test(line.trim())) {
        diagnostics.push({
          file: cleanRel,
          line: null,
          column: null,
          code: 'TEST_FAILURE',
          message: line.trim().slice(0, 240),
        });
      }
    }
  }

  const result: CommandCheckResult = {
    id: `chk_${Date.now()}_test`,
    kind: 'node_test',
    ok: res.exitCode === 0,
    exitCode: res.exitCode,
    durationMs: res.durationMs,
    stdout: res.stdout,
    stderr: res.stderr,
    diagnostics: diagnostics.slice(0, 20),
    ranAtIso: new Date().toISOString(),
    target: options?.workspaceId ? `${options.workspaceId}:${cleanRel}` : cleanRel,
  };
  recordTestRun(result);
  return result;
}

export async function runPythonSyntaxCheck(relPyPath: string): Promise<CommandCheckResult> {
  const cleanRel = relPyPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (isForbiddenPath(cleanRel) || !cleanRel.endsWith('.py')) {
    throw new Error(`Invalid Python file path: ${cleanRel}`);
  }
  const absTarget = path.resolve(process.cwd(), cleanRel);
  if (!fs.existsSync(absTarget)) throw new Error(`File not found: ${cleanRel}`);
  const res = await runExecFile('python3', ['-m', 'py_compile', absTarget], process.cwd(), 15_000);
  const result: CommandCheckResult = {
    id: `chk_${Date.now()}_py`,
    kind: 'python_syntax',
    ok: res.exitCode === 0,
    exitCode: res.exitCode,
    durationMs: res.durationMs,
    stdout: res.stdout,
    stderr: res.stderr,
    diagnostics: res.exitCode === 0 ? [] : [{ file: cleanRel, line: null, column: null, code: 'PY_SYNTAX', message: res.stderr.slice(0, 240) }],
    ranAtIso: new Date().toISOString(),
    target: cleanRel,
  };
  recordTestRun(result);
  return result;
}

export function scanCodeForSecurityIssues(files: Array<{ relPath: string; content: string }>, targetLabel: string): SecurityReviewReport {
  const findings: SecurityFinding[] = [];

  for (const file of files) {
    // Skip scanning this rule-definition file itself to avoid false positives on regex literals
    if (file.relPath.endsWith('buildTestSecurity.ts')) continue;
    const lines = file.content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      for (const rule of SECURITY_RULES) {
        if (rule.regex.test(line)) {
          findings.push({
            severity: rule.severity,
            rule: rule.rule,
            file: file.relPath,
            line: i + 1,
            snippet: line.trim().slice(0, 120),
            recommendation: rule.recommendation,
          });
        }
      }
    }
  }

  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const highCount = findings.filter((f) => f.severity === 'high').length;
  const mediumCount = findings.filter((f) => f.severity === 'medium').length;
  const lowCount = findings.filter((f) => f.severity === 'low').length;

  return {
    reviewedAtIso: new Date().toISOString(),
    target: targetLabel,
    passed: criticalCount === 0,
    criticalCount,
    highCount,
    mediumCount,
    lowCount,
    findings: findings.slice(0, 100),
  };
}

export function reviewWorkspaceSecurity(workspaceId: string): SecurityReviewReport {
  const ws = getWorkspace(workspaceId);
  if (!ws) throw new Error(`Workspace ${workspaceId} not found.`);
  const files = ws.files.map((rel) => ({
    relPath: rel,
    content: readWorkspaceFile(workspaceId, rel),
  }));
  return scanCodeForSecurityIssues(files, `workspace:${workspaceId}`);
}

export function reviewRepositorySecurity(): SecurityReviewReport {
  const roots = ['server.ts', 'src/services', 'pc_agent'];
  const files: Array<{ relPath: string; content: string }> = [];
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '__pycache__' || entry.name === '.venv') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx|py|js)$/.test(entry.name) && !/\.test\./.test(entry.name)) {
        try {
          files.push({
            relPath: path.relative(process.cwd(), full).replace(/\\/g, '/'),
            content: fs.readFileSync(full, 'utf8'),
          });
        } catch {
          // ignore unreadable
        }
      }
    }
  };
  for (const r of roots) {
    const abs = path.resolve(process.cwd(), r);
    if (!fs.existsSync(abs)) continue;
    if (fs.statSync(abs).isDirectory()) walk(abs);
    else {
      files.push({ relPath: r, content: fs.readFileSync(abs, 'utf8') });
    }
  }
  return scanCodeForSecurityIssues(files, 'repository');
}

/**
 * Attempts a deterministic, verified self-repair cycle inside an isolated workspace:
 * Runs test -> inspects failure -> applies provided patch function -> re-runs test.
 */
export async function runIsolatedRepairCycle(input: {
  workspaceId: string;
  targetFile: string;
  testFile: string;
  patchTransform: (source: string, failureOutput: string) => { nextSource: string; description: string } | null;
}): Promise<{
  initialResult: CommandCheckResult;
  repaired: boolean;
  patchDescription: string | null;
  finalResult: CommandCheckResult;
}> {
  const initialResult = await runNodeTests(input.testFile, { workspaceId: input.workspaceId });
  if (initialResult.ok) {
    return {
      initialResult,
      repaired: false,
      patchDescription: 'Initial test run already passed; no repair required.',
      finalResult: initialResult,
    };
  }

  const currentSource = readWorkspaceFile(input.workspaceId, input.targetFile);
  const patch = input.patchTransform(currentSource, `${initialResult.stdout}\n${initialResult.stderr}`);
  if (!patch || patch.nextSource === currentSource) {
    return {
      initialResult,
      repaired: false,
      patchDescription: null,
      finalResult: initialResult,
    };
  }

  writeWorkspaceFile(input.workspaceId, input.targetFile, patch.nextSource);
  const finalResult = await runNodeTests(input.testFile, { workspaceId: input.workspaceId });
  return {
    initialResult,
    repaired: finalResult.ok,
    patchDescription: patch.description,
    finalResult,
  };
}
