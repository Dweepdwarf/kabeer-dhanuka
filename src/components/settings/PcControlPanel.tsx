import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  FolderSearch,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Undo2,
  XCircle,
} from 'lucide-react';

interface PolicyRuleRow {
  actionId: string;
  category: string;
  tier: 'SAFE' | 'ASK' | 'BLOCKED';
  effectiveTier: 'SAFE' | 'ASK' | 'BLOCKED';
  description: string;
  reversible: boolean;
  allowTrustedOverride: boolean;
  trustedOverride: boolean;
}

interface AuditRow {
  seq: number;
  timestampIso: string;
  brain: string;
  actionId: string;
  tier: 'SAFE' | 'ASK' | 'BLOCKED';
  decision: string;
  resultSummary: string;
  undoHandle: { kind: string; label: string } | null;
  undone: boolean;
  entryHash: string;
}

interface KillSwitchState {
  engaged: boolean;
  reason: string | null;
  source: string | null;
  activeTasksCount: number;
  haltedTasksCount: number;
  micHalted: boolean;
  cameraHalted: boolean;
  networkHalted: boolean;
}

interface PendingConfirm {
  id: string;
  actionId: string;
  inputs: Record<string, unknown>;
  createdAtIso: string;
  policy: { reason: string; safetyGuardReview?: { riskScore: number; notes: string[] } };
}

interface DryRunPlan {
  planId: string;
  kind: string;
  targetCount: number;
  totalBytes: number;
  items: Array<{ relPath: string; action: string; destinationRel?: string; reason: string }>;
}

interface MacroRow {
  id: string;
  name: string;
  steps: Array<{ type: string; target?: string; value?: string }>;
}

interface DiagnosisPayload {
  metrics: {
    platform: string;
    cpuCores: number;
    cpuBusyPctEstimate: number;
    ramUsedPct: number;
    usedRamGb: number;
    totalRamGb: number;
    uptimeHours: number;
    alerts: string[];
  };
  diagnosis: string;
  proposedFixes: string[];
}

export const PcControlPanel: React.FC = () => {
  const [matrix, setMatrix] = useState<PolicyRuleRow[]>([]);
  const [trusted, setTrusted] = useState<string[]>([]);
  const [audit, setAudit] = useState<AuditRow[]>([]);
  const [tierFilter, setTierFilter] = useState<'ALL' | 'SAFE' | 'ASK' | 'BLOCKED'>('ALL');
  const [verifyStatus, setVerifyStatus] = useState<{ valid: boolean; checkedCount: number; reason: string | null } | null>(null);
  const [killSwitch, setKillSwitch] = useState<KillSwitchState | null>(null);
  const [confirmations, setConfirmations] = useState<PendingConfirm[]>([]);
  const [plans, setPlans] = useState<DryRunPlan[]>([]);
  const [macros, setMacros] = useState<MacroRow[]>([]);
  const [diag, setDiag] = useState<DiagnosisPayload | null>(null);
  const [fileQuery, setFileQuery] = useState('');
  const [fileResults, setFileResults] = useState<Array<{ relPath: string; ageDays: number; sizeBytes: number; injectionFlag: boolean }>>([]);
  const [fastCmd, setFastCmd] = useState('open Chrome and snap it left');
  const [banner, setBanner] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const tierParam = tierFilter === 'ALL' ? '' : `&tier=${tierFilter}`;
      const [polRes, audRes, ksRes, cfmRes, macRes, diagRes] = await Promise.all([
        fetch('/api/v2/pc/policy'),
        fetch(`/api/v2/pc/audit?limit=40${tierParam}`),
        fetch('/api/v2/pc/kill-switch'),
        fetch('/api/v2/pc/confirmations'),
        fetch('/api/v2/pc/macros'),
        fetch('/api/v2/pc/system/diagnose'),
      ]);
      if (polRes.ok) {
        const d = await polRes.json();
        setMatrix(d.matrix ?? []);
        setTrusted(d.trustedActions ?? []);
      }
      if (audRes.ok) {
        const d = await audRes.json();
        setAudit(d.entries ?? []);
      }
      if (ksRes.ok) {
        const d = await ksRes.json();
        setKillSwitch(d.state ?? null);
      }
      if (cfmRes.ok) {
        const d = await cfmRes.json();
        setConfirmations(d.confirmations ?? []);
        setPlans(d.plans ?? []);
      }
      if (macRes.ok) {
        const d = await macRes.json();
        setMacros(d.macros ?? []);
      }
      if (diagRes.ok) {
        const d = await diagRes.json();
        setDiag({ metrics: d.metrics, diagnosis: d.diagnosis, proposedFixes: d.proposedFixes ?? [] });
      }
    } catch {
      setBanner('Could not reach PC Control endpoints.');
    }
  }, [tierFilter]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleToggleKillSwitch = async () => {
    const endpoint = killSwitch?.engaged ? '/api/v2/pc/kill-switch/reset' : '/api/v2/pc/kill-switch/engage';
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'ui', reason: 'Manual toggle in Settings' }),
    });
    if (res.ok) {
      const d = await res.json();
      setKillSwitch(d.state);
      setBanner(d.state.engaged ? 'Kill switch engaged — automation and tasks halted.' : 'Kill switch reset.');
      void loadAll();
    }
  };

  const handleVerifyChain = async () => {
    const res = await fetch('/api/v2/pc/audit/verify');
    if (res.ok) {
      const d = await res.json();
      setVerifyStatus({ valid: d.valid, checkedCount: d.checkedCount, reason: d.reason });
    }
  };

  const handleUndo = async (seq: number) => {
    const res = await fetch(`/api/v2/pc/audit/${seq}/undo`, { method: 'POST' });
    const d = await res.json();
    setBanner(d.message ?? (d.ok ? 'Undone.' : 'Undo failed.'));
    void loadAll();
  };

  const handleToggleTrusted = async (actionId: string) => {
    const next = trusted.includes(actionId)
      ? trusted.filter((id) => id !== actionId)
      : [...trusted, actionId];
    const res = await fetch('/api/v2/pc/policy/trusted', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ trustedActions: next }),
    });
    if (res.ok) {
      const d = await res.json();
      setTrusted(d.trusted ?? []);
      setMatrix(d.matrix ?? []);
    }
  };

  const handleConfirmAction = async (id: string, approve: boolean) => {
    const res = await fetch(`/api/v2/pc/confirmations/${id}/${approve ? 'confirm' : 'reject'}`, { method: 'POST' });
    if (res.ok) {
      setBanner(approve ? 'Action confirmed and logged.' : 'Pending action rejected.');
      void loadAll();
    }
  };

  const handleConfirmPlan = async (planId: string) => {
    const res = await fetch(`/api/v2/pc/files/plans/${planId}/confirm`, { method: 'POST' });
    const d = await res.json();
    setBanner(d.message ?? 'Plan processed.');
    void loadAll();
  };

  const handleRunFastCmd = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch('/api/v2/pc/fast-command', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: fastCmd }),
    });
    if (res.ok) {
      const d = await res.json();
      setBanner(d.matched ? `${d.replyText} (${d.totalMs} ms)` : 'Did not match a compound OS fast path.');
      void loadAll();
    }
  };

  const handleSearchFiles = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch(`/api/v2/pc/files/search?q=${encodeURIComponent(fileQuery)}`);
    if (res.ok) {
      const d = await res.json();
      setFileResults(d.files ?? []);
    }
  };

  const handlePreviewDelete = async () => {
    const res = await fetch('/api/v2/pc/files/preview-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subDir: 'Downloads', olderThanDays: 30 }),
    });
    if (res.ok) {
      const d = await res.json();
      setBanner(`Dry-run preview created: ${d.plan.targetCount} file(s) older than 30 days.`);
      void loadAll();
    }
  };

  const handleRunMacro = async (id: string) => {
    const res = await fetch(`/api/v2/pc/macros/${id}/replay`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userConfirmed: true }),
    });
    const d = await res.json();
    setBanner(d.message ?? 'Macro finished.');
    void loadAll();
  };

  const handleDeleteMacro = async (id: string) => {
    await fetch(`/api/v2/pc/macros/${id}`, { method: 'DELETE' });
    void loadAll();
  };

  return (
    <div className="space-y-6">
      {/* Kill Switch Banner */}
      <div
        className={`flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4 ${
          killSwitch?.engaged
            ? 'border-red-500/40 bg-red-500/10'
            : 'border-white/[0.08] bg-white/[0.025]'
        }`}
      >
        <div className="flex items-start gap-3">
          <ShieldAlert className={`mt-0.5 h-5 w-5 ${killSwitch?.engaged ? 'text-red-400' : 'text-[#A1A1AA]'}`} />
          <div>
            <h2 className="text-[14px] font-medium text-[#F2F2F5]">
              Global Kill Switch {killSwitch?.engaged ? '— ENGAGED' : '— Ready'}
            </h2>
            <p className="text-[12px] text-[#8B8B96]">
              Shortcut: <span className="text-[#D4D4DC]">Ctrl+Shift+Escape</span>, voice phrase &ldquo;kill switch&rdquo;, or system tray.
              {killSwitch?.engaged && ` Halted ${killSwitch.haltedTasksCount} task(s); mic/camera/network paused.`}
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleToggleKillSwitch}
          className={`rounded-lg px-4 py-2 text-[12px] font-medium transition-colors ${
            killSwitch?.engaged
              ? 'bg-emerald-600 text-white hover:bg-emerald-500'
              : 'bg-red-600 text-white hover:bg-red-500'
          }`}
        >
          {killSwitch?.engaged ? 'Reset Kill Switch' : 'Engage Kill Switch'}
        </button>
      </div>

      {banner && (
        <div className="flex items-center justify-between rounded-lg border border-white/[0.08] bg-[#0E0E14] px-3.5 py-2 text-[12px] text-[#D4D4DC]">
          <span>{banner}</span>
          <button type="button" onClick={() => setBanner(null)} className="text-[#8B8B96] hover:text-white">
            Dismiss
          </button>
        </div>
      )}

      {/* One-Click Desktop Apps & Window Controls */}
      <div className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#0A0614]/80 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-[13.5px] font-medium text-white">Desktop Apps &amp; Quick Controls</h3>
            <p className="text-[11.5px] text-[#9891AF]">
              Allowlisted apps routed through the local Windows PC Agent (127.0.0.1:8788).
            </p>
          </div>
          <span className="text-[11px] text-[#847D9B]">12 apps · policy gated</span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-6">
          {[
            'Chrome',
            'Edge',
            'VS Code',
            'Spotify',
            'WhatsApp',
            'File Explorer',
            'Notepad',
            'Calculator',
            'Terminal',
            'Task Manager',
            'Settings',
            'Firefox',
          ].map((appName) => (
            <button
              key={appName}
              type="button"
              onClick={async () => {
                const res = await fetch('/api/v2/pc/execute', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ actionId: 'window.open_app', inputs: { app: appName } }),
                });
                const d = (await res.json().catch(() => ({}))) as { resultSummary?: string; error?: string };
                setBanner(d.resultSummary || d.error || `Requested launch for ${appName}.`);
                void loadAll();
              }}
              className="rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-center text-[12px] text-[#E4DFF2] transition hover:border-red-500/45 hover:bg-red-500/10 hover:text-white"
            >
              {appName}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap gap-2 border-t border-white/[0.06] pt-3">
          {[
            { label: 'Snap Left', actionId: 'window.snap', inputs: { position: 'left' } },
            { label: 'Snap Right', actionId: 'window.snap', inputs: { position: 'right' } },
            { label: 'Maximize', actionId: 'window.snap', inputs: { position: 'maximize' } },
            { label: 'Minimize', actionId: 'window.snap', inputs: { position: 'minimize' } },
            { label: 'Screenshot', actionId: 'system.screenshot', inputs: { target: 'full' } },
            { label: 'Mute Audio', actionId: 'audio.mute', inputs: { muted: true } },
            { label: 'Lock PC', actionId: 'system.lock', inputs: {} },
          ].map((ctrl) => (
            <button
              key={ctrl.label}
              type="button"
              onClick={async () => {
                const res = await fetch('/api/v2/pc/execute', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ actionId: ctrl.actionId, inputs: ctrl.inputs }),
                });
                const d = (await res.json().catch(() => ({}))) as { resultSummary?: string; error?: string };
                setBanner(d.resultSummary || d.error || `Requested ${ctrl.label}.`);
                void loadAll();
              }}
              className="rounded-lg border border-white/[0.09] bg-[#0D0918] px-3 py-1.5 text-[11.5px] font-medium text-[#D5D0E6] transition hover:border-violet-400/50 hover:text-white"
            >
              {ctrl.label}
            </button>
          ))}
        </div>
      </div>

      {/* Quick Compound Fast-Path Runner */}
      <form onSubmit={handleRunFastCmd} className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
        <input
          type="text"
          value={fastCmd}
          onChange={(e) => setFastCmd(e.target.value)}
          placeholder='Try "open Chrome and snap it left"'
          className="min-w-[220px] flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]"
        />
        <button type="submit" className="rounded-lg bg-[var(--jarvis-accent)] px-3.5 py-2 text-[12px] font-medium text-white hover:opacity-90">
          Run OS Fast Path
        </button>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-2 text-[12px] text-[#D4D4DC] hover:bg-white/[0.08]"
        >
          <RefreshCw className="h-3.5 w-3.5" /> Refresh
        </button>
      </form>

      {/* Pending Confirmations & Dry-Run Plans */}
      {(confirmations.length > 0 || plans.length > 0) && (
        <div className="space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/[0.05] p-4">
          <h3 className="text-[13px] font-medium text-amber-300">Pending Confirmations & Dry-Run Previews</h3>
          {confirmations.map((c) => (
            <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#09090D] p-3 text-[12px]">
              <div>
                <div className="font-medium text-[#F2F2F5]">{c.actionId}</div>
                <div className="text-[#8B8B96]">{c.policy.reason}</div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleConfirmAction(c.id, true)}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-emerald-500"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" /> Confirm
                </button>
                <button
                  type="button"
                  onClick={() => void handleConfirmAction(c.id, false)}
                  className="inline-flex items-center gap-1 rounded-md border border-white/[0.12] px-3 py-1.5 text-[11px] text-[#D4D4DC] hover:bg-white/[0.06]"
                >
                  <XCircle className="h-3.5 w-3.5" /> Reject
                </button>
              </div>
            </div>
          ))}
          {plans.map((p) => (
            <div key={p.planId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#09090D] p-3 text-[12px]">
              <div>
                <div className="font-medium text-[#F2F2F5]">Dry-run: {p.kind} ({p.targetCount} files)</div>
                <div className="text-[#8B8B96]">{p.items.slice(0, 3).map((i) => i.relPath).join(', ') || 'No matching files'}</div>
              </div>
              <button
                type="button"
                onClick={() => void handleConfirmPlan(p.planId)}
                className="rounded-md bg-amber-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-amber-500"
              >
                Confirm Plan
              </button>
            </div>
          ))}
        </div>
      )}

      {/* System Diagnostics / Task Manager */}
      {diag && (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
          <div className="flex items-center justify-between">
            <h3 className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
              <Cpu className="h-4 w-4 text-[var(--jarvis-accent)]" /> Task Manager & Diagnostics
            </h3>
            <span className="text-[11px] text-[#8B8B96]">{diag.metrics.platform} · {diag.metrics.cpuCores} cores</span>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg bg-[#07070B] p-3">
              <div className="text-[11px] text-[#8B8B96]">CPU Load Est.</div>
              <div className="mt-0.5 text-[16px] font-medium text-[#F2F2F5]">{diag.metrics.cpuBusyPctEstimate}%</div>
            </div>
            <div className="rounded-lg bg-[#07070B] p-3">
              <div className="text-[11px] text-[#8B8B96]">RAM Usage</div>
              <div className="mt-0.5 text-[16px] font-medium text-[#F2F2F5]">{diag.metrics.ramUsedPct}%</div>
            </div>
            <div className="rounded-lg bg-[#07070B] p-3">
              <div className="text-[11px] text-[#8B8B96]">Memory</div>
              <div className="mt-0.5 text-[16px] font-medium text-[#F2F2F5]">{diag.metrics.usedRamGb}/{diag.metrics.totalRamGb} GB</div>
            </div>
            <div className="rounded-lg bg-[#07070B] p-3">
              <div className="text-[11px] text-[#8B8B96]">Uptime</div>
              <div className="mt-0.5 text-[16px] font-medium text-[#F2F2F5]">{diag.metrics.uptimeHours} h</div>
            </div>
          </div>
          <p className="mt-3 text-[12px] text-[#D4D4DC]">{diag.diagnosis}</p>
        </div>
      )}

      {/* Tamper-Evident Audit Log */}
      <div className="space-y-3 rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
            <Activity className="h-4 w-4 text-[var(--jarvis-accent)]" /> Tamper-Evident Audit Log (SHA-256 Chain)
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={tierFilter}
              onChange={(e) => setTierFilter(e.target.value as 'ALL' | 'SAFE' | 'ASK' | 'BLOCKED')}
              className="rounded-lg border border-white/[0.1] bg-[#06060A] px-2.5 py-1 text-[11px] text-[#D4D4DC]"
            >
              <option value="ALL">All Tiers</option>
              <option value="SAFE">SAFE</option>
              <option value="ASK">ASK</option>
              <option value="BLOCKED">BLOCKED</option>
            </select>
            <button
              type="button"
              onClick={() => void handleVerifyChain()}
              className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] text-[#D4D4DC] hover:bg-white/[0.08]"
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Verify Hash Chain
            </button>
          </div>
        </div>
        {verifyStatus && (
          <div
            className={`rounded-lg px-3 py-2 text-[12px] ${
              verifyStatus.valid ? 'bg-emerald-500/10 text-emerald-300' : 'bg-red-500/15 text-red-300'
            }`}
          >
            {verifyStatus.valid
              ? `Chain verified intact across ${verifyStatus.checkedCount} entries.`
              : verifyStatus.reason ?? 'Chain verification failed.'}
          </div>
        )}
        <div className="max-h-72 space-y-1.5 overflow-y-auto pr-1">
          {audit.length === 0 && <p className="text-[12px] text-[#8B8B96]">No audit entries recorded yet.</p>}
          {audit.map((row) => (
            <div key={row.seq} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[#07070B] px-3 py-2 text-[11px]">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[#6B6B76]">#{row.seq}</span>
                  <span className="font-medium text-[#F2F2F5]">{row.actionId}</span>
                  <span
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      row.tier === 'BLOCKED'
                        ? 'bg-red-500/20 text-red-300'
                        : row.tier === 'ASK'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                    }`}
                  >
                    {row.tier}
                  </span>
                  <span className="text-[#8B8B96]">{row.decision}</span>
                </div>
                <div className="truncate text-[#A1A1AA]">{row.resultSummary}</div>
              </div>
              {row.undoHandle && !row.undone && (
                <button
                  type="button"
                  onClick={() => void handleUndo(row.seq)}
                  className="inline-flex items-center gap-1 rounded border border-white/[0.12] px-2 py-1 text-[11px] text-[#F2F2F5] hover:bg-white/[0.08]"
                >
                  <Undo2 className="h-3 w-3" /> Undo
                </button>
              )}
              {row.undone && <span className="text-[10px] text-[#6B6B76]">Undone</span>}
            </div>
          ))}
        </div>
      </div>

      {/* Confined Files & Dry-Run */}
      <div className="space-y-3 rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
        <h3 className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
          <FolderSearch className="h-4 w-4 text-[var(--jarvis-accent)]" /> File Intelligence (Confined Workspace)
        </h3>
        <form onSubmit={handleSearchFiles} className="flex flex-wrap gap-2">
          <input
            type="text"
            value={fileQuery}
            onChange={(e) => setFileQuery(e.target.value)}
            placeholder="Search filenames or snippets..."
            className="min-w-[200px] flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5] outline-none"
          />
          <button type="submit" className="rounded-lg bg-white/[0.08] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:bg-white/[0.12]">
            Search
          </button>
          <button type="button" onClick={() => void handlePreviewDelete()} className="rounded-lg border border-amber-500/30 px-3 py-1.5 text-[12px] text-amber-300 hover:bg-amber-500/10">
            Preview Delete &gt;30d
          </button>
        </form>
        {fileResults.length > 0 && (
          <div className="space-y-1 text-[11px] text-[#D4D4DC]">
            {fileResults.slice(0, 8).map((f) => (
              <div key={f.relPath} className="flex justify-between rounded bg-[#07070B] px-2.5 py-1.5">
                <span className="truncate">{f.relPath} {f.injectionFlag && <span className="ml-1 text-red-400">[DATA ONLY]</span>}</span>
                <span className="text-[#8B8B96]">{f.ageDays}d</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Macros */}
      <div className="space-y-3 rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
        <h3 className="text-[13px] font-medium text-[#F2F2F5]">Recorded Macros (Kill-Switch Interruptible)</h3>
        {macros.length === 0 ? (
          <p className="text-[12px] text-[#8B8B96]">No recorded macros yet.</p>
        ) : (
          <div className="space-y-1.5">
            {macros.map((m) => (
              <div key={m.id} className="flex items-center justify-between rounded-lg bg-[#07070B] px-3 py-2 text-[12px]">
                <div>
                  <span className="font-medium text-[#F2F2F5]">{m.name}</span>
                  <span className="ml-2 text-[#8B8B96]">{m.steps.length} step(s)</span>
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleRunMacro(m.id)}
                    className="inline-flex items-center gap-1 rounded bg-white/[0.08] px-2.5 py-1 text-[11px] text-[#F2F2F5] hover:bg-white/[0.14]"
                  >
                    <Play className="h-3 w-3" /> Run
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteMacro(m.id)}
                    className="rounded border border-white/[0.08] p-1 text-[#8B8B96] hover:text-red-400"
                    aria-label="Delete macro"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Permission Matrix & Trusted Actions */}
      <div className="space-y-3 rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
        <div>
          <h3 className="text-[13px] font-medium text-[#F2F2F5]">Permission Matrix & Trusted Actions</h3>
          <p className="text-[12px] text-[#8B8B96]">
            Promote eligible ASK actions to auto-run. BLOCKED security rules are locked and cannot be overridden.
          </p>
        </div>
        <div className="max-h-80 overflow-y-auto pr-1">
          <table className="w-full text-left text-[11px]">
            <thead className="border-b border-white/[0.08] text-[#8B8B96]">
              <tr>
                <th className="py-1.5 pr-2">Action</th>
                <th className="py-1.5 pr-2">Tier</th>
                <th className="py-1.5 pr-2">Description</th>
                <th className="py-1.5 text-right">Trusted</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.04]">
              {matrix.map((r) => (
                <tr key={r.actionId}>
                  <td className="py-1.5 pr-2 font-mono text-[#D4D4DC]">{r.actionId}</td>
                  <td className="py-1.5 pr-2">
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        r.effectiveTier === 'BLOCKED'
                          ? 'bg-red-500/20 text-red-300'
                          : r.effectiveTier === 'ASK'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {r.effectiveTier}
                    </span>
                  </td>
                  <td className="py-1.5 pr-2 text-[#A1A1AA]">{r.description}</td>
                  <td className="py-1.5 text-right">
                    {r.tier === 'BLOCKED' ? (
                      <span className="inline-flex items-center gap-1 text-[#6B6B76]">
                        <Lock className="h-3 w-3" /> Locked
                      </span>
                    ) : r.allowTrustedOverride ? (
                      <input
                        type="checkbox"
                        checked={trusted.includes(r.actionId)}
                        onChange={() => void handleToggleTrusted(r.actionId)}
                        aria-label={`Trust ${r.actionId}`}
                        className="accent-[var(--jarvis-accent)]"
                      />
                    ) : (
                      <span className="text-[#6B6B76]">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
