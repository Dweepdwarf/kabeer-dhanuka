/**
 * JARVIS Phase 4 — Confined File Intelligence.
 *
 * Security invariants:
 *  - Every file operation is strictly confined inside `getFileSandboxRoot()`
 *    using `path.resolve` + trailing `path.sep` verification (no path traversal).
 *  - File contents are wrapped via `guardUntrustedData` (never executable commands).
 *  - Renames register real filesystem undo handles inside the hash-chain audit log.
 *  - Bulk delete / organize / auto-sort ALWAYS generate a dry-run preview and
 *    require explicit confirmation before mutating anything.
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  appendAuditChainEntry,
  registerUndoExecutor,
  type HashChainAuditEntry,
} from './auditChain.ts';
import { isKillSwitchEngaged } from './killSwitch.ts';
import { evaluateActionPolicy, guardUntrustedData } from './policyEngine.ts';

export interface IndexedFileEntry {
  relPath: string;
  name: string;
  ext: string;
  sizeBytes: number;
  mtimeMs: number;
  ageDays: number;
  snippet: string;
  injectionFlag: boolean;
}

export interface FilePlanItem {
  relPath: string;
  action: 'delete' | 'move' | 'rename';
  destinationRel?: string;
  reason: string;
  sizeBytes: number;
  ageDays: number;
}

export interface DryRunPlan {
  planId: string;
  kind: 'delete_older_than' | 'auto_sort_downloads';
  createdAtIso: string;
  targetCount: number;
  totalBytes: number;
  items: FilePlanItem[];
  requiresConfirmation: true;
}

const pendingPlans = new Map<string, DryRunPlan>();
let activeWatcher: fs.FSWatcher | null = null;
const watcherEvents: Array<{ atIso: string; event: string; file: string }> = [];

export function getFileSandboxRoot(): string {
  const override = (process.env.JARVIS_FILE_SANDBOX ?? '').trim();
  const root = override ? path.resolve(override) : path.resolve(process.cwd(), '.data', 'jarvis-files');
  if (!fs.existsSync(root)) {
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
  }
  return root;
}

export function resolveSafeSandboxPath(relPath: string): string {
  const root = getFileSandboxRoot();
  const cleanRel = relPath.replace(/^[/\\]+/, '');
  const resolved = path.resolve(root, cleanRel);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('Path traversal rejected: path escapes confined workspace.');
  }
  return resolved;
}

// Register one-click undo executor for reversible file rename/move actions
registerUndoExecutor('file_rename', (data) => {
  try {
    const fromRel = String(data.toRel ?? '');
    const toRel = String(data.fromRel ?? '');
    const src = resolveSafeSandboxPath(fromRel);
    const dst = resolveSafeSandboxPath(toRel);
    if (!fs.existsSync(src)) {
      return { ok: false, message: `Cannot undo: "${fromRel}" no longer exists.` };
    }
    fs.renameSync(src, dst);
    return { ok: true, message: `Restored "${fromRel}" back to "${toRel}".` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Undo failed.' };
  }
});

function categoryFolderForExt(ext: string): string {
  const e = ext.toLowerCase();
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg'].includes(e)) return 'Images';
  if (['.pdf', '.doc', '.docx', '.txt', '.md', '.csv', '.xlsx'].includes(e)) return 'Documents';
  if (['.zip', '.tar', '.gz', '.7z', '.rar'].includes(e)) return 'Archives';
  if (['.mp4', '.mov', '.mkv', '.mp3', '.wav'].includes(e)) return 'Media';
  if (['.ts', '.js', '.py', '.json', '.sql', '.rs'].includes(e)) return 'Code';
  return 'Other';
}

export function indexSandboxFiles(subDir = ''): IndexedFileEntry[] {
  const startDir = resolveSafeSandboxPath(subDir);
  if (!fs.existsSync(startDir)) return [];
  const root = getFileSandboxRoot();
  const out: IndexedFileEntry[] = [];
  const now = Date.now();

  const walk = (dir: string, depth: number) => {
    if (depth > 4 || out.length >= 500) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        const st = fs.statSync(full);
        const ext = path.extname(ent.name);
        let snippet = '';
        let injectionFlag = false;
        if (['.txt', '.md', '.json', '.csv', '.log', '.ts', '.js', '.py'].includes(ext.toLowerCase()) && st.size <= 64_000) {
          try {
            const raw = fs.readFileSync(full, 'utf8').slice(0, 400);
            const guarded = guardUntrustedData({ source: 'file', content: raw });
            snippet = raw.replace(/\s+/g, ' ').slice(0, 180);
            injectionFlag = guarded.injectionDetected;
          } catch {
            snippet = '';
          }
        }
        out.push({
          relPath: path.relative(root, full).replace(/\\/g, '/'),
          name: ent.name,
          ext,
          sizeBytes: st.size,
          mtimeMs: st.mtimeMs,
          ageDays: Number(((now - st.mtimeMs) / (24 * 60 * 60 * 1000)).toFixed(1)),
          snippet,
          injectionFlag,
        });
      }
    }
  };

  walk(startDir, 0);
  return out;
}

export function searchFilesNatural(query: string, subDir = ''): IndexedFileEntry[] {
  const tokens = query
    .toLowerCase()
    .replace(/[^a-z0-9.\s_-]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length >= 2);
  const all = indexSandboxFiles(subDir);
  if (tokens.length === 0) return all.slice(0, 50);

  return all
    .map((f) => {
      const hay = `${f.relPath} ${f.name} ${f.snippet}`.toLowerCase();
      const score = tokens.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
      return { f, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.f.mtimeMs - a.f.mtimeMs)
    .slice(0, 50)
    .map((x) => x.f);
}

export function renameFileWithUndo(fromRel: string, toRel: string): {
  ok: boolean;
  message: string;
  auditEntry?: HashChainAuditEntry;
} {
  if (isKillSwitchEngaged()) {
    return { ok: false, message: 'Kill switch engaged — file rename cancelled.' };
  }
  const policy = evaluateActionPolicy({
    actionId: 'file.rename',
    inputs: { fromRel, toRel },
    source: 'user',
  });
  if (policy.blocked) return { ok: false, message: policy.reason };

  try {
    const src = resolveSafeSandboxPath(fromRel);
    const dst = resolveSafeSandboxPath(toRel);
    if (!fs.existsSync(src)) {
      return { ok: false, message: `File not found: ${fromRel}` };
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.renameSync(src, dst);
    const auditEntry = appendAuditChainEntry({
      brain: 'pc_operator',
      actionId: 'file.rename',
      tier: 'SAFE',
      decision: 'executed',
      inputs: { fromRel, toRel },
      resultSummary: `Renamed "${fromRel}" → "${toRel}".`,
      undoHandle: {
        kind: 'file_rename',
        label: `Undo rename to ${fromRel}`,
        data: { fromRel, toRel },
      },
    });
    return { ok: true, message: `Renamed "${fromRel}" to "${toRel}".`, auditEntry };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : 'Rename failed.' };
  }
}

export function previewDeleteOlderThan(subDir: string, olderThanDays: number): DryRunPlan {
  const files = indexSandboxFiles(subDir).filter((f) => f.ageDays >= olderThanDays);
  const planId = `plan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const items: FilePlanItem[] = files.map((f) => ({
    relPath: f.relPath,
    action: 'delete',
    reason: `Older than ${olderThanDays} days (${f.ageDays}d old)`,
    sizeBytes: f.sizeBytes,
    ageDays: f.ageDays,
  }));
  const plan: DryRunPlan = {
    planId,
    kind: 'delete_older_than',
    createdAtIso: new Date().toISOString(),
    targetCount: items.length,
    totalBytes: items.reduce((s, i) => s + i.sizeBytes, 0),
    items,
    requiresConfirmation: true,
  };
  pendingPlans.set(planId, plan);
  appendAuditChainEntry({
    brain: 'pc_operator',
    actionId: 'file.organize_preview',
    tier: 'SAFE',
    decision: 'awaiting_confirm',
    inputs: { subDir, olderThanDays, targetCount: items.length, planId },
    resultSummary: `Dry-run preview: ${items.length} file(s) older than ${olderThanDays}d queued for deletion confirmation.`,
  });
  return plan;
}

export function previewAutoSortDownloads(subDir = 'Downloads'): DryRunPlan {
  const prefix = subDir ? `${subDir.replace(/^[/\\]+|[/\\]+$/g, '')}/` : '';
  const files = indexSandboxFiles(subDir).filter((f) => {
    const relWithin = prefix && f.relPath.startsWith(prefix) ? f.relPath.slice(prefix.length) : f.relPath;
    return !relWithin.includes('/');
  });
  const planId = `plan-sort-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const items: FilePlanItem[] = files.map((f) => ({
    relPath: f.relPath,
    action: 'move',
    destinationRel: `${prefix}${categoryFolderForExt(f.ext)}/${f.name}`,
    reason: `Sort into ${categoryFolderForExt(f.ext)} folder`,
    sizeBytes: f.sizeBytes,
    ageDays: f.ageDays,
  }));
  const plan: DryRunPlan = {
    planId,
    kind: 'auto_sort_downloads',
    createdAtIso: new Date().toISOString(),
    targetCount: items.length,
    totalBytes: items.reduce((s, i) => s + i.sizeBytes, 0),
    items,
    requiresConfirmation: true,
  };
  pendingPlans.set(planId, plan);
  return plan;
}

export function executeConfirmedDryRunPlan(planId: string): {
  ok: boolean;
  appliedCount: number;
  message: string;
} {
  if (isKillSwitchEngaged()) {
    return { ok: false, appliedCount: 0, message: 'Kill switch engaged — plan execution aborted.' };
  }
  const plan = pendingPlans.get(planId);
  if (!plan) return { ok: false, appliedCount: 0, message: 'Dry-run plan not found or expired.' };

  let applied = 0;
  for (const item of plan.items) {
    if (isKillSwitchEngaged()) break;
    try {
      const src = resolveSafeSandboxPath(item.relPath);
      if (!fs.existsSync(src)) continue;
      if (item.action === 'delete') {
        fs.unlinkSync(src);
        applied += 1;
      } else if (item.action === 'move' && item.destinationRel) {
        const dst = resolveSafeSandboxPath(item.destinationRel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.renameSync(src, dst);
        applied += 1;
      }
    } catch {
      // Skip individual failures cleanly
    }
  }
  pendingPlans.delete(planId);

  appendAuditChainEntry({
    brain: 'pc_operator',
    actionId: plan.kind === 'delete_older_than' ? 'file.delete' : 'file.move_many',
    tier: 'ASK',
    decision: 'executed',
    inputs: { planId, kind: plan.kind, appliedCount: applied },
    resultSummary: `Applied confirmed plan "${plan.kind}": ${applied}/${plan.targetCount} file(s).`,
  });

  return { ok: true, appliedCount: applied, message: `Executed ${applied} of ${plan.targetCount} planned file action(s).` };
}

export function listPendingDryRunPlans(): DryRunPlan[] {
  return Array.from(pendingPlans.values());
}

export function startFileWatcher(): { watching: boolean; root: string } {
  const root = getFileSandboxRoot();
  if (activeWatcher) return { watching: true, root };
  try {
    activeWatcher = fs.watch(root, { persistent: false }, (event, filename) => {
      if (!filename) return;
      watcherEvents.unshift({
        atIso: new Date().toISOString(),
        event,
        file: String(filename),
      });
      if (watcherEvents.length > 40) watcherEvents.pop();
    });
    return { watching: true, root };
  } catch {
    return { watching: false, root };
  }
}

export function stopFileWatcher(): void {
  activeWatcher?.close();
  activeWatcher = null;
}

export function getFileWatcherEvents() {
  return { watching: Boolean(activeWatcher), events: [...watcherEvents] };
}
