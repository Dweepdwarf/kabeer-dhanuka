/**
 * VISION — Autonomous Evolution Engine: Self-Awareness & Codebase Intelligence (Phase 1).
 *
 * Indexes the real repository on disk, builds an architecture & dependency graph,
 * detects imports/exports/routes/components/tables/env-vars, identifies external
 * file modifications via SHA-256 hashes, and finds duplicate exports, oversized
 * modules, and test coverage gaps without stuffing the whole repo into an LLM prompt.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getLocalSqliteDb } from '../../db/sqliteStore.ts';

export type SubsystemId =
  | 'frontend'
  | 'settings'
  | 'sphere'
  | 'backend'
  | 'evolution'
  | 'integrations'
  | 'pc_control'
  | 'research'
  | 'voice'
  | 'memory'
  | 'education'
  | 'cognitive'
  | 'python_agent'
  | 'shared'
  | 'config';

export interface IndexedFileEntry {
  relPath: string;
  ext: string;
  subsystem: SubsystemId;
  sizeBytes: number;
  lineCount: number;
  sha256: string;
  imports: string[];
  resolvedDeps: string[];
  importedBy: string[];
  exports: string[];
  routes: Array<{ method: string; path: string }>;
  components: string[];
  sqliteTables: string[];
  envVars: string[];
  todoCount: number;
  isTest: boolean;
  modifiedAtIso: string;
}

export interface ArchitectureIssue {
  id: string;
  severity: 'info' | 'warning' | 'high';
  kind: 'oversized_file' | 'duplicate_export' | 'untested_service' | 'todo_marker' | 'orphan_module' | 'external_change';
  file: string;
  summary: string;
}

export interface CodebaseIndexSnapshot {
  indexedAtIso: string;
  rootDir: string;
  totalFiles: number;
  totalLines: number;
  totalBytes: number;
  subsystemCounts: Record<string, { files: number; lines: number }>;
  routesCount: number;
  componentsCount: number;
  testsCount: number;
  externalChanges: Array<{ relPath: string; change: 'added' | 'modified' | 'removed' }>;
  issues: ArchitectureIssue[];
  files: IndexedFileEntry[];
}

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  '.git',
  '.data',
  '.vision-evolution',
  '.venv',
  '__pycache__',
  'build',
  'coverage',
]);

const INDEXABLE_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.css', '.json']);
const MAX_FILE_BYTES = 512 * 1024;

let latestSnapshot: CodebaseIndexSnapshot | null = null;
let hashTableReadyDb: object | null = null;

function ensureHashTable(): void {
  const db = getLocalSqliteDb();
  if (hashTableReadyDb === db) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS evolution_file_hashes (
      rel_path TEXT PRIMARY KEY,
      sha256 TEXT NOT NULL,
      indexed_at_iso TEXT NOT NULL
    );
  `);
  hashTableReadyDb = db;
}

function classifySubsystem(relPath: string): SubsystemId {
  const p = relPath.replace(/\\/g, '/');
  if (p.startsWith('pc_agent/')) return 'python_agent';
  if (p.startsWith('src/services/evolution/') || p.includes('VisionStudioWorkspace')) return 'evolution';
  if (p.startsWith('src/services/integrations/')) return 'integrations';
  if (p.startsWith('src/services/pcControl/')) return 'pc_control';
  if (p.startsWith('src/services/research/')) return 'research';
  if (p.startsWith('src/services/voice/') || p.toLowerCase().includes('voice') || p.toLowerCase().includes('tts')) return 'voice';
  if (p.startsWith('src/services/memory/') || p.startsWith('src/db/')) return 'memory';
  if (p.startsWith('src/services/education/') || p.startsWith('src/components/education/')) return 'education';
  if (p.startsWith('src/services/cognitive/')) return 'cognitive';
  if (p.startsWith('src/components/sphere/') || p.includes('spherePalette') || p.includes('colorIntelligence')) return 'sphere';
  if (p.startsWith('src/components/settings/') || p.includes('SettingsPanel')) return 'settings';
  if (p === 'server.ts' || p.startsWith('src/middleware/')) return 'backend';
  if (p.startsWith('src/components/')) return 'frontend';
  if (p.startsWith('src/types/')) return 'shared';
  if (p.startsWith('src/services/')) return 'backend';
  if (!p.includes('/')) return 'config';
  return 'shared';
}

function walkFiles(rootDir: string, currentDir: string, out: string[]): void {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(currentDir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(rootDir, full, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (INDEXABLE_EXTS.has(ext)) {
        out.push(full);
      }
    }
  }
}

function resolveImportPath(fromRel: string, spec: string, allPaths: Set<string>): string | null {
  if (!spec.startsWith('.')) return null;
  const dir = path.posix.dirname(fromRel);
  const rawTarget = path.posix.normalize(path.posix.join(dir, spec));
  const candidates = [
    rawTarget,
    `${rawTarget}.ts`,
    `${rawTarget}.tsx`,
    `${rawTarget}.js`,
    `${rawTarget}.jsx`,
    `${rawTarget}/index.ts`,
    `${rawTarget}/index.tsx`,
  ];
  for (const c of candidates) {
    if (allPaths.has(c)) return c;
  }
  return null;
}

function extractFileMetadata(
  relPath: string,
  ext: string,
  content: string,
  stat: fs.Stats,
): Omit<IndexedFileEntry, 'resolvedDeps' | 'importedBy'> {
  const lines = content.split(/\r?\n/);
  const sha256 = crypto.createHash('sha256').update(content).digest('hex');

  const imports = new Set<string>();
  const exports = new Set<string>();
  const routes: Array<{ method: string; path: string }> = [];
  const components = new Set<string>();
  const sqliteTables = new Set<string>();
  const envVars = new Set<string>();

  if (ext === '.ts' || ext === '.tsx' || ext === '.js' || ext === '.jsx' || ext === '.mjs' || ext === '.cjs') {
    for (const m of content.matchAll(/(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]/g)) {
      imports.add(m[1]);
    }
    for (const m of content.matchAll(/export\s+(?:default\s+)?(?:async\s+)?(?:function|class|const|let|type|interface|enum)\s+([A-Za-z0-9_]+)/g)) {
      exports.add(m[1]);
      if (ext === '.tsx' && /^[A-Z]/.test(m[1])) {
        components.add(m[1]);
      }
    }
    for (const m of content.matchAll(/app\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g)) {
      routes.push({ method: m[1].toUpperCase(), path: m[2] });
    }
    for (const m of content.matchAll(/CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+([A-Za-z0-9_]+)/gi)) {
      sqliteTables.add(m[1]);
    }
    for (const m of content.matchAll(/process\.env(?:\.([A-Z0-9_]+)|\[['"]([A-Z0-9_]+)['"]\])/g)) {
      envVars.add(m[1] || m[2]);
    }
  } else if (ext === '.py') {
    for (const m of content.matchAll(/^(?:from\s+([A-Za-z0-9_.]+)\s+import|import\s+([A-Za-z0-9_.]+))/gm)) {
      imports.add(m[1] || m[2]);
    }
    for (const m of content.matchAll(/^def\s+([A-Za-z0-9_]+)\s*\(/gm)) {
      if (!m[1].startsWith('_')) exports.add(m[1]);
    }
    for (const m of content.matchAll(/@app\.(get|post|put|patch|delete)\(\s*['"]([^'"]+)['"]/g)) {
      routes.push({ method: m[1].toUpperCase(), path: m[2] });
    }
    for (const m of content.matchAll(/os\.environ\.get\(\s*['"]([A-Z0-9_]+)['"]/g)) {
      envVars.add(m[1]);
    }
  }

  const todoMatches = content.match(/\b(TODO|FIXME|HACK|XXX)\b/g);
  const isTest = /\.(test|spec)\.(ts|tsx|js|jsx|py)$/.test(relPath) || /^test_.*\.py$/.test(path.basename(relPath));

  return {
    relPath,
    ext,
    subsystem: classifySubsystem(relPath),
    sizeBytes: stat.size,
    lineCount: lines.length,
    sha256,
    imports: [...imports].slice(0, 60),
    exports: [...exports].slice(0, 60),
    routes: routes.slice(0, 80),
    components: [...components].slice(0, 30),
    sqliteTables: [...sqliteTables],
    envVars: [...envVars],
    todoCount: todoMatches?.length ?? 0,
    isTest,
    modifiedAtIso: stat.mtime.toISOString(),
  };
}

export function buildCodebaseIndex(rootDir = process.cwd(), persistHashes = true): CodebaseIndexSnapshot {
  const absRoot = path.resolve(rootDir);
  const discovered: string[] = [];
  walkFiles(absRoot, absRoot, discovered);

  const fileEntries: IndexedFileEntry[] = [];
  const allPaths = new Set<string>();

  for (const full of discovered) {
    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    if (stat.size > MAX_FILE_BYTES) continue;
    let content: string;
    try {
      content = fs.readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    const relPath = path.relative(absRoot, full).replace(/\\/g, '/');
    const ext = path.extname(relPath).toLowerCase();
    allPaths.add(relPath);
    fileEntries.push({
      ...extractFileMetadata(relPath, ext, content, stat),
      resolvedDeps: [],
      importedBy: [],
    });
  }

  // Build dependency graph
  const byPath = new Map<string, IndexedFileEntry>();
  for (const entry of fileEntries) byPath.set(entry.relPath, entry);

  for (const entry of fileEntries) {
    const resolved = new Set<string>();
    for (const imp of entry.imports) {
      const target = resolveImportPath(entry.relPath, imp, allPaths);
      if (target && target !== entry.relPath) {
        resolved.add(target);
      }
    }
    entry.resolvedDeps = [...resolved];
    for (const dep of entry.resolvedDeps) {
      const target = byPath.get(dep);
      if (target && !target.importedBy.includes(entry.relPath)) {
        target.importedBy.push(entry.relPath);
      }
    }
  }

  // Detect external modifications since last index
  const externalChanges: CodebaseIndexSnapshot['externalChanges'] = [];
  if (persistHashes) {
    try {
      ensureHashTable();
      const db = getLocalSqliteDb();
      const prevRows = db.prepare('SELECT rel_path, sha256 FROM evolution_file_hashes').all() as unknown as Array<{
        rel_path: string;
        sha256: string;
      }>;
      const prevMap = new Map<string, string>();
      for (const r of prevRows) prevMap.set(r.rel_path, r.sha256);

      if (prevMap.size > 0) {
        for (const f of fileEntries) {
          const old = prevMap.get(f.relPath);
          if (!old) externalChanges.push({ relPath: f.relPath, change: 'added' });
          else if (old !== f.sha256) externalChanges.push({ relPath: f.relPath, change: 'modified' });
        }
        for (const oldPath of prevMap.keys()) {
          if (!allPaths.has(oldPath)) externalChanges.push({ relPath: oldPath, change: 'removed' });
        }
      }

      const nowIso = new Date().toISOString();
      const upsert = db.prepare(
        `INSERT INTO evolution_file_hashes (rel_path, sha256, indexed_at_iso)
         VALUES (?, ?, ?)
         ON CONFLICT(rel_path) DO UPDATE SET sha256 = excluded.sha256, indexed_at_iso = excluded.indexed_at_iso`,
      );
      for (const f of fileEntries) upsert.run(f.relPath, f.sha256, nowIso);
    } catch {
      // Non-fatal if SQLite unavailable
    }
  }

  // Analyze architecture issues
  const issues: ArchitectureIssue[] = [];
  const exportOwners = new Map<string, string[]>();
  const testedNames = new Set(
    fileEntries
      .filter((f) => f.isTest)
      .map((f) => path.basename(f.relPath).replace(/\.(test|spec)\.(ts|tsx|js|jsx|py)$/, '').toLowerCase()),
  );

  for (const f of fileEntries) {
    if (f.lineCount > 900 && !f.isTest && f.ext !== '.json') {
      issues.push({
        id: `big:${f.relPath}`,
        severity: f.lineCount > 2500 ? 'high' : 'warning',
        kind: 'oversized_file',
        file: f.relPath,
        summary: `Large module (${f.lineCount} lines) — candidate for modular decomposition.`,
      });
    }
    if (f.todoCount > 0) {
      issues.push({
        id: `todo:${f.relPath}`,
        severity: 'info',
        kind: 'todo_marker',
        file: f.relPath,
        summary: `Contains ${f.todoCount} TODO/FIXME marker(s).`,
      });
    }
    if (
      f.relPath.startsWith('src/services/') &&
      !f.isTest &&
      f.ext === '.ts' &&
      !f.relPath.endsWith('types.ts') &&
      !f.relPath.endsWith('Contract.ts') &&
      !testedNames.has(path.basename(f.relPath, '.ts').toLowerCase())
    ) {
      issues.push({
        id: `untested:${f.relPath}`,
        severity: 'info',
        kind: 'untested_service',
        file: f.relPath,
        summary: `Service module has no matching *.test.ts file.`,
      });
    }
    if (f.importedBy.length === 0 && !f.isTest && f.relPath.startsWith('src/services/') && f.routes.length === 0) {
      issues.push({
        id: `orphan:${f.relPath}`,
        severity: 'info',
        kind: 'orphan_module',
        file: f.relPath,
        summary: `No internal static imports detected for this service file.`,
      });
    }
    if (!f.isTest) {
      for (const exp of f.exports) {
        if (exp.length < 6) continue;
        const arr = exportOwners.get(exp) ?? [];
        arr.push(f.relPath);
        exportOwners.set(exp, arr);
      }
    }
  }

  for (const [exp, owners] of exportOwners.entries()) {
    if (owners.length > 1) {
      issues.push({
        id: `dup:${exp}`,
        severity: 'warning',
        kind: 'duplicate_export',
        file: owners[0],
        summary: `Exported symbol "${exp}" is defined in ${owners.length} files (${owners.slice(0, 3).join(', ')}).`,
      });
    }
  }

  for (const ch of externalChanges.slice(0, 20)) {
    issues.push({
      id: `ext:${ch.relPath}`,
      severity: 'info',
      kind: 'external_change',
      file: ch.relPath,
      summary: `Detected ${ch.change} file change since previous index.`,
    });
  }

  const subsystemCounts: Record<string, { files: number; lines: number }> = {};
  let totalLines = 0;
  let totalBytes = 0;
  let routesCount = 0;
  let componentsCount = 0;
  let testsCount = 0;

  for (const f of fileEntries) {
    totalLines += f.lineCount;
    totalBytes += f.sizeBytes;
    routesCount += f.routes.length;
    componentsCount += f.components.length;
    if (f.isTest) testsCount += 1;
    const bucket = subsystemCounts[f.subsystem] ?? { files: 0, lines: 0 };
    bucket.files += 1;
    bucket.lines += f.lineCount;
    subsystemCounts[f.subsystem] = bucket;
  }

  const snapshot: CodebaseIndexSnapshot = {
    indexedAtIso: new Date().toISOString(),
    rootDir: absRoot,
    totalFiles: fileEntries.length,
    totalLines,
    totalBytes,
    subsystemCounts,
    routesCount,
    componentsCount,
    testsCount,
    externalChanges: externalChanges.slice(0, 80),
    issues: issues.slice(0, 160),
    files: fileEntries,
  };

  if (absRoot === path.resolve(process.cwd())) {
    latestSnapshot = snapshot;
  }
  return snapshot;
}

export function getCodebaseIndex(forceRefresh = false): CodebaseIndexSnapshot {
  if (!latestSnapshot || forceRefresh) {
    return buildCodebaseIndex(process.cwd(), true);
  }
  return latestSnapshot;
}

export function getArchitectureSummary(snapshot = getCodebaseIndex()): {
  indexedAtIso: string;
  totalFiles: number;
  totalLines: number;
  routesCount: number;
  componentsCount: number;
  testsCount: number;
  subsystemCounts: Record<string, { files: number; lines: number }>;
  topLargeFiles: Array<{ relPath: string; lineCount: number; subsystem: SubsystemId }>;
  externalChangesCount: number;
  issuesCount: number;
  dependencyEdges: number;
  documentationMarkdown: string;
} {
  const topLargeFiles = [...snapshot.files]
    .sort((a, b) => b.lineCount - a.lineCount)
    .slice(0, 12)
    .map((f) => ({ relPath: f.relPath, lineCount: f.lineCount, subsystem: f.subsystem }));

  const dependencyEdges = snapshot.files.reduce((sum, f) => sum + f.resolvedDeps.length, 0);
  const subLines = Object.entries(snapshot.subsystemCounts)
    .sort((a, b) => b[1].lines - a[1].lines)
    .map(([k, v]) => `- **${k}**: ${v.files} files (${v.lines.toLocaleString()} lines)`)
    .join('\n');

  const documentationMarkdown = [
    `# VISION Live Architecture Map`,
    `_Indexed: ${snapshot.indexedAtIso}_`,
    ``,
    `- **Total Files:** ${snapshot.totalFiles}`,
    `- **Total Lines:** ${snapshot.totalLines.toLocaleString()}`,
    `- **Express/FastAPI Routes:** ${snapshot.routesCount}`,
    `- **React Components:** ${snapshot.componentsCount}`,
    `- **Automated Test Files:** ${snapshot.testsCount}`,
    `- **Dependency Edges:** ${dependencyEdges}`,
    ``,
    `## Subsystems`,
    subLines,
  ].join('\n');

  return {
    indexedAtIso: snapshot.indexedAtIso,
    totalFiles: snapshot.totalFiles,
    totalLines: snapshot.totalLines,
    routesCount: snapshot.routesCount,
    componentsCount: snapshot.componentsCount,
    testsCount: snapshot.testsCount,
    subsystemCounts: snapshot.subsystemCounts,
    topLargeFiles,
    externalChangesCount: snapshot.externalChanges.length,
    issuesCount: snapshot.issues.length,
    dependencyEdges,
    documentationMarkdown,
  };
}

export function searchCodebase(
  query: string,
  limit = 20,
  snapshot = getCodebaseIndex(),
): Array<{
  relPath: string;
  subsystem: SubsystemId;
  score: number;
  lineCount: number;
  exports: string[];
  routes: Array<{ method: string; path: string }>;
  importedByCount: number;
}> {
  const tokens = query
    .toLowerCase()
    .split(/[^a-z0-9_/-]+/)
    .filter((t) => t.length >= 2);
  if (tokens.length === 0) return [];

  const scored: Array<{ entry: IndexedFileEntry; score: number }> = [];
  for (const entry of snapshot.files) {
    const pathLower = entry.relPath.toLowerCase();
    const exportsLower = entry.exports.join(' ').toLowerCase();
    const routesLower = entry.routes.map((r) => `${r.method} ${r.path}`).join(' ').toLowerCase();
    const compLower = entry.components.join(' ').toLowerCase();
    let score = 0;

    for (const tok of tokens) {
      if (pathLower.includes(tok)) score += 6;
      if (exportsLower.includes(tok)) score += 4;
      if (routesLower.includes(tok)) score += 5;
      if (compLower.includes(tok)) score += 4;
      if (entry.subsystem.toLowerCase().includes(tok)) score += 2;
      if (entry.envVars.some((e) => e.toLowerCase().includes(tok))) score += 3;
    }

    if (score > 0) {
      scored.push({ entry, score });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, Math.min(50, limit)))
    .map(({ entry, score }) => ({
      relPath: entry.relPath,
      subsystem: entry.subsystem,
      score,
      lineCount: entry.lineCount,
      exports: entry.exports.slice(0, 10),
      routes: entry.routes.slice(0, 6),
      importedByCount: entry.importedBy.length,
    }));
}

export function getFileDependencyNeighborhood(
  relPath: string,
  snapshot = getCodebaseIndex(),
): {
  file: IndexedFileEntry | null;
  dependsOn: string[];
  importedBy: string[];
} {
  const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const entry = snapshot.files.find((f) => f.relPath === clean) ?? null;
  return {
    file: entry,
    dependsOn: entry?.resolvedDeps ?? [],
    importedBy: entry?.importedBy ?? [],
  };
}
