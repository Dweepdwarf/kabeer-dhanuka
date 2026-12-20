/**
 * JARVIS Phase 4 — Task Manager, Diagnostics, Clipboard, Notifications,
 * Safe Dev Tools (execFile, ASK tier), and Presence Hooks (for Phase 6).
 */

import { execFile } from 'node:child_process';
import os from 'node:os';
import { promisify } from 'node:util';
import { appendAuditChainEntry } from './auditChain.ts';
import { isKillSwitchEngaged } from './killSwitch.ts';
import { evaluateActionPolicy, guardUntrustedData } from './policyEngine.ts';

const execFileAsync = promisify(execFile);

export interface SystemMetricsSnapshot {
  platform: string;
  hostname: string;
  uptimeHours: number;
  cpuCores: number;
  loadAvg1m: number;
  cpuBusyPctEstimate: number;
  totalRamGb: number;
  usedRamGb: number;
  ramUsedPct: number;
  alerts: string[];
  checkedAtIso: string;
}

export function getLiveSystemMetrics(): SystemMetricsSnapshot {
  const cpus = os.cpus();
  const cores = cpus.length || 1;
  const load1m = os.loadavg()[0] ?? 0;
  const totalBytes = os.totalmem();
  const freeBytes = os.freemem();
  const usedBytes = Math.max(0, totalBytes - freeBytes);
  const ramUsedPct = Number(((usedBytes / Math.max(1, totalBytes)) * 100).toFixed(1));
  const cpuBusyPctEstimate = Number(Math.min(100, (load1m / cores) * 100).toFixed(1));

  const alerts: string[] = [];
  if (ramUsedPct >= 85) alerts.push(`High RAM pressure (${ramUsedPct}%).`);
  if (cpuBusyPctEstimate >= 80) alerts.push(`High CPU load estimate (${cpuBusyPctEstimate}%).`);

  return {
    platform: os.platform(),
    hostname: os.hostname(),
    uptimeHours: Number((os.uptime() / 3600).toFixed(1)),
    cpuCores: cores,
    loadAvg1m: Number(load1m.toFixed(2)),
    cpuBusyPctEstimate,
    totalRamGb: Number((totalBytes / 1024 ** 3).toFixed(1)),
    usedRamGb: Number((usedBytes / 1024 ** 3).toFixed(1)),
    ramUsedPct,
    alerts,
    checkedAtIso: new Date().toISOString(),
  };
}

export function diagnoseSlowLaptop(): {
  metrics: SystemMetricsSnapshot;
  diagnosis: string;
  proposedFixes: string[];
} {
  const metrics = getLiveSystemMetrics();
  const fixes: string[] = [];
  if (metrics.ramUsedPct >= 75) {
    fixes.push('Close unused browser tabs or memory-heavy background apps.');
  }
  if (metrics.cpuBusyPctEstimate >= 60) {
    fixes.push('Inspect top CPU consumers and pause background indexers or updaters.');
  }
  if (metrics.uptimeHours >= 72) {
    fixes.push(`System uptime is ${metrics.uptimeHours}h — a quick restart clears leaked memory.`);
  }
  fixes.push('Review startup apps in Task Manager to reduce boot load.');
  fixes.push('Check free disk space (keep ≥ 15% free on SSD for swap performance).');

  const diagnosis =
    metrics.alerts.length > 0
      ? `Detected bottlenecks: ${metrics.alerts.join(' ')}`
      : `System looks healthy right now (RAM ${metrics.ramUsedPct}%, CPU est. ${metrics.cpuBusyPctEstimate}%, uptime ${metrics.uptimeHours}h).`;

  return { metrics, diagnosis, proposedFixes: fixes };
}

// --- Clipboard History & Smart Actions (local-only) ---
const clipboardHistory: Array<{ id: string; text: string; atIso: string; injectionFlag: boolean }> = [];

export function addClipboardEntry(text: string) {
  const clean = text.slice(0, 4000);
  const guarded = guardUntrustedData({ source: 'screen', content: clean });
  const item = {
    id: `clip-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    text: clean,
    atIso: new Date().toISOString(),
    injectionFlag: guarded.injectionDetected,
  };
  clipboardHistory.unshift(item);
  if (clipboardHistory.length > 30) clipboardHistory.pop();
  return item;
}

export function getClipboardHistory() {
  return [...clipboardHistory];
}

// --- Notification Queue & Summarizer (strictly DATA, never commands) ---
interface NotificationItem {
  id: string;
  app: string;
  title: string;
  body: string;
  priority: 'high' | 'normal' | 'low';
  injectionDetected: boolean;
  atIso: string;
}

const notifications: NotificationItem[] = [];

export function pushNotification(input: { app: string; title: string; body: string }): NotificationItem {
  const guarded = guardUntrustedData({ source: 'notification', content: `${input.title}\n${input.body}` });
  const priority: NotificationItem['priority'] =
    /\b(urgent|deadline|call|security|alert|missed)\b/i.test(`${input.title} ${input.body}`)
      ? 'high'
      : /\b(promo|newsletter|sale|digest)\b/i.test(`${input.title} ${input.body}`)
        ? 'low'
        : 'normal';
  const item: NotificationItem = {
    id: `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
    app: input.app.slice(0, 60),
    title: input.title.slice(0, 120),
    body: input.body.slice(0, 300),
    priority,
    injectionDetected: guarded.injectionDetected,
    atIso: new Date().toISOString(),
  };
  notifications.unshift(item);
  if (notifications.length > 50) notifications.pop();
  return item;
}

export function summarizeNotifications() {
  const high = notifications.filter((n) => n.priority === 'high');
  const normal = notifications.filter((n) => n.priority === 'normal');
  const low = notifications.filter((n) => n.priority === 'low');
  return {
    total: notifications.length,
    highCount: high.length,
    normalCount: normal.length,
    lowCount: low.length,
    summary:
      notifications.length === 0
        ? 'No unread notifications.'
        : `${high.length} high-priority, ${normal.length} normal, ${low.length} low-priority notification(s).`,
    items: notifications.slice(0, 20),
  };
}

// --- Safe Dev Tools (allowlisted binaries, no shell: true) ---
const ALLOWED_DEV_BINARIES = new Set(['git', 'node', 'npm', 'python3']);

export async function runSafeDevTool(input: {
  binary: string;
  args: string[];
  userConfirmed?: boolean;
}): Promise<{ ok: boolean; stdout: string; stderr: string; message: string }> {
  if (isKillSwitchEngaged()) {
    return { ok: false, stdout: '', stderr: '', message: 'Kill switch engaged — command cancelled.' };
  }
  const actionId =
    input.binary === 'git' && ['status', 'diff', 'log'].includes(input.args[0] ?? '')
      ? 'dev.git_status'
      : 'dev.run_shell';

  const policy = evaluateActionPolicy({
    actionId,
    inputs: { binary: input.binary, args: input.args },
    source: 'user',
    userConfirmed: input.userConfirmed,
  });
  if (policy.blocked || policy.requiresConfirmation) {
    appendAuditChainEntry({
      brain: 'coder',
      actionId,
      tier: policy.effectiveTier,
      decision: policy.blocked ? 'blocked' : 'awaiting_confirm',
      inputs: { binary: input.binary, args: input.args },
      resultSummary: policy.reason,
    });
    return { ok: false, stdout: '', stderr: '', message: policy.reason };
  }
  if (!ALLOWED_DEV_BINARIES.has(input.binary)) {
    return { ok: false, stdout: '', stderr: '', message: `Binary "${input.binary}" is not on the dev-tools allowlist.` };
  }

  try {
    const { stdout, stderr } = await execFileAsync(input.binary, input.args.slice(0, 12), {
      cwd: process.cwd(),
      timeout: 5000,
      maxBuffer: 256 * 1024,
    });
    appendAuditChainEntry({
      brain: 'coder',
      actionId,
      tier: policy.effectiveTier,
      decision: 'executed',
      inputs: { binary: input.binary, args: input.args },
      resultSummary: `Executed ${input.binary} ${input.args.join(' ')}`.slice(0, 140),
    });
    return { ok: true, stdout: stdout.slice(0, 4000), stderr: stderr.slice(0, 2000), message: 'Command succeeded.' };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Command failed';
    return { ok: false, stdout: '', stderr: msg.slice(0, 2000), message: msg.slice(0, 200) };
  }
}

// --- Presence Hooks (exposed for Phase 6 lock/wake integration) ---
let presenceState: { status: 'active' | 'away'; sinceIso: string } = {
  status: 'active',
  sinceIso: new Date().toISOString(),
};
const presenceLog: Array<{ status: 'active' | 'away'; atIso: string; source: string }> = [];

export function emitPresenceEvent(status: 'active' | 'away', source = 'idle_hook') {
  presenceState = { status, sinceIso: new Date().toISOString() };
  presenceLog.unshift({ status, atIso: presenceState.sinceIso, source });
  if (presenceLog.length > 20) presenceLog.pop();
  return { state: presenceState, recentEvents: [...presenceLog] };
}

export function getPresenceState() {
  return { state: presenceState, recentEvents: [...presenceLog] };
}
