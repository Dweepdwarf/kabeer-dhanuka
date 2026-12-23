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
export type NotificationSource =
  | 'gmail'
  | 'whatsapp'
  | 'instagram'
  | 'calendar'
  | 'pc_agent'
  | 'system';

export interface NotificationItem {
  id: string;
  source: NotificationSource;
  app: string;
  title: string;
  body: string;
  priority: 'high' | 'normal' | 'low';
  read: boolean;
  dismissed: boolean;
  injectionDetected: boolean;
  atIso: string;
}

export interface NotificationPreferences {
  quietHoursEnabled: boolean;
  quietHoursStart: string; // HH:MM
  quietHoursEnd: string;   // HH:MM
  enabledSources: Record<NotificationSource, boolean>;
}

const notifications: NotificationItem[] = [];
let notificationPrefs: NotificationPreferences = {
  quietHoursEnabled: false,
  quietHoursStart: '23:00',
  quietHoursEnd: '07:00',
  enabledSources: {
    gmail: true,
    whatsapp: true,
    instagram: true,
    calendar: true,
    pc_agent: true,
    system: true,
  },
};

function inferNotificationSource(app: string): NotificationSource {
  const lower = (app || '').toLowerCase();
  if (lower.includes('gmail') || lower.includes('mail')) return 'gmail';
  if (lower.includes('whatsapp')) return 'whatsapp';
  if (lower.includes('instagram') || lower.includes('insta')) return 'instagram';
  if (lower.includes('calendar')) return 'calendar';
  if (lower.includes('system') || lower.includes('vision') || lower.includes('jarvis')) return 'system';
  return 'pc_agent';
}

export function isWithinQuietHours(nowDate: Date = new Date()): boolean {
  if (!notificationPrefs.quietHoursEnabled) return false;
  const toMinutes = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map((n) => Number(n));
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : 0;
  };
  const now = nowDate.getHours() * 60 + nowDate.getMinutes();
  const start = toMinutes(notificationPrefs.quietHoursStart);
  const end = toMinutes(notificationPrefs.quietHoursEnd);
  if (start === end) return false;
  return start < end ? now >= start && now < end : now >= start || now < end;
}

export function getNotificationPreferences(): NotificationPreferences {
  return {
    ...notificationPrefs,
    enabledSources: { ...notificationPrefs.enabledSources },
  };
}

export function updateNotificationPreferences(
  patch: Partial<NotificationPreferences>,
): NotificationPreferences {
  const validTime = (s: unknown, fb: string) =>
    typeof s === 'string' && /^\d{2}:\d{2}$/.test(s) ? s : fb;
  notificationPrefs = {
    quietHoursEnabled:
      typeof patch.quietHoursEnabled === 'boolean'
        ? patch.quietHoursEnabled
        : notificationPrefs.quietHoursEnabled,
    quietHoursStart: validTime(patch.quietHoursStart, notificationPrefs.quietHoursStart),
    quietHoursEnd: validTime(patch.quietHoursEnd, notificationPrefs.quietHoursEnd),
    enabledSources: {
      ...notificationPrefs.enabledSources,
      ...(patch.enabledSources && typeof patch.enabledSources === 'object'
        ? patch.enabledSources
        : {}),
    },
  };
  return getNotificationPreferences();
}

export function pushNotification(input: {
  app: string;
  title: string;
  body: string;
  source?: NotificationSource;
}): NotificationItem {
  const source = input.source ?? inferNotificationSource(input.app);
  const guarded = guardUntrustedData({ source: 'notification', content: `${input.title}\n${input.body}` });
  const priority: NotificationItem['priority'] =
    /\b(urgent|deadline|call|security|alert|missed|otp|failed|critical)\b/i.test(`${input.title} ${input.body}`)
      ? 'high'
      : /\b(promo|newsletter|sale|digest|like|liked your|follow)\b/i.test(`${input.title} ${input.body}`)
        ? 'low'
        : 'normal';
  const item: NotificationItem = {
    id: `ntf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    source,
    app: input.app.slice(0, 60),
    title: input.title.slice(0, 120),
    body: input.body.slice(0, 300),
    priority,
    read: false,
    dismissed: false,
    injectionDetected: guarded.injectionDetected,
    atIso: new Date().toISOString(),
  };
  notifications.unshift(item);
  if (notifications.length > 100) notifications.pop();
  return item;
}

export function dismissNotification(id?: string): { ok: boolean; dismissedCount: number } {
  if (!id) {
    let count = 0;
    for (const n of notifications) {
      if (!n.dismissed) {
        n.dismissed = true;
        n.read = true;
        count++;
      }
    }
    return { ok: true, dismissedCount: count };
  }
  const match = notifications.find((n) => n.id === id);
  if (!match) return { ok: false, dismissedCount: 0 };
  match.dismissed = true;
  match.read = true;
  return { ok: true, dismissedCount: 1 };
}

export function markNotificationRead(id: string): boolean {
  const match = notifications.find((n) => n.id === id);
  if (!match) return false;
  match.read = true;
  return true;
}

export function listUnifiedNotifications(options?: {
  source?: NotificationSource | 'all';
  query?: string;
  includeDismissed?: boolean;
}) {
  const q = (options?.query ?? '').trim().toLowerCase();
  const filtered = notifications.filter((n) => {
    if (!options?.includeDismissed && n.dismissed) return false;
    if (!notificationPrefs.enabledSources[n.source]) return false;
    if (options?.source && options.source !== 'all' && n.source !== options.source) return false;
    if (q && !`${n.app} ${n.title} ${n.body}`.toLowerCase().includes(q)) return false;
    return true;
  });

  const unreadBySource: Record<NotificationSource, number> = {
    gmail: 0,
    whatsapp: 0,
    instagram: 0,
    calendar: 0,
    pc_agent: 0,
    system: 0,
  };
  for (const n of notifications) {
    if (!n.dismissed && !n.read && notificationPrefs.enabledSources[n.source]) {
      unreadBySource[n.source]++;
    }
  }

  return {
    items: filtered.slice(0, 50),
    totalUnread: Object.values(unreadBySource).reduce((a, b) => a + b, 0),
    unreadBySource,
    quietHoursActive: isWithinQuietHours(),
    preferences: getNotificationPreferences(),
  };
}

export function buildConversationalNotificationSummary(connectionFlags?: {
  gmailConnected?: boolean;
  whatsappConnected?: boolean;
  instagramConnected?: boolean;
  calendarConnected?: boolean;
}): { spokenSummary: string; unreadBySource: Record<NotificationSource, number>; totalUnread: number } {
  const data = listUnifiedNotifications();
  const u = data.unreadBySource;
  const parts: string[] = [];

  if (u.gmail > 0) parts.push(`${u.gmail} unread email${u.gmail === 1 ? '' : 's'}`);
  if (u.whatsapp > 0) parts.push(`${u.whatsapp} WhatsApp notification${u.whatsapp === 1 ? '' : 's'}`);
  if (u.instagram > 0) parts.push(`${u.instagram} Instagram update${u.instagram === 1 ? '' : 's'}`);
  if (u.calendar > 0) parts.push(`${u.calendar} calendar alert${u.calendar === 1 ? '' : 's'}`);
  if (u.pc_agent > 0) parts.push(`${u.pc_agent} desktop alert${u.pc_agent === 1 ? '' : 's'}`);
  if (u.system > 0) parts.push(`${u.system} system alert${u.system === 1 ? '' : 's'}`);

  const disconnected: string[] = [];
  if (connectionFlags) {
    if (!connectionFlags.gmailConnected) disconnected.push('Gmail');
    if (!connectionFlags.whatsappConnected) disconnected.push('WhatsApp');
    if (!connectionFlags.instagramConnected) disconnected.push('Instagram');
  }

  let spokenSummary =
    parts.length > 0
      ? `You have ${parts.join(', ')}.`
      : 'You have no unread notifications right now.';
  if (disconnected.length > 0) {
    spokenSummary += ` ${disconnected.join(', ')} ${disconnected.length === 1 ? 'is' : 'are'} not connected yet.`;
  }
  if (data.quietHoursActive) {
    spokenSummary += ' Quiet hours are currently active.';
  }
  return { spokenSummary, unreadBySource: u, totalUnread: data.totalUnread };
}

export function summarizeNotifications() {
  const active = notifications.filter((n) => !n.dismissed);
  const high = active.filter((n) => n.priority === 'high');
  const normal = active.filter((n) => n.priority === 'normal');
  const low = active.filter((n) => n.priority === 'low');
  return {
    total: active.length,
    highCount: high.length,
    normalCount: normal.length,
    lowCount: low.length,
    summary:
      active.length === 0
        ? 'No unread notifications.'
        : `${high.length} high-priority, ${normal.length} normal, ${low.length} low-priority notification(s).`,
    items: active.slice(0, 20),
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
