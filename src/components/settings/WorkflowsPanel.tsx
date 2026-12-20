import React, { useCallback, useEffect, useState } from 'react';
import { Play, Plus, ShieldAlert, Trash2, Workflow } from 'lucide-react';
import type {
  WorkflowActionType,
  WorkflowRecord,
  WorkflowTriggerType,
} from '../../services/phase5/workflowEngine';

interface AuditEvent {
  id: string;
  eventType: string;
  summary: string;
  privacyBadge: string;
  createdAtIso: string;
}

export const WorkflowsPanel: React.FC = () => {
  const [workflows, setWorkflows] = useState<WorkflowRecord[]>([]);
  const [audit, setAudit] = useState<AuditEvent[]>([]);
  const [name, setName] = useState('');
  const [triggerType, setTriggerType] = useState<WorkflowTriggerType>('email');
  const [triggerFilter, setTriggerFilter] = useState('invoice');
  const [selectedActions, setSelectedActions] = useState<WorkflowActionType[]>([
    'save_attachment_drive',
    'add_calendar_reminder',
    'notify',
  ]);
  const [dryRunResult, setDryRunResult] = useState<{
    workflowName: string;
    wouldRun: boolean;
    injectionFlagged: boolean;
    injectionWarnings: string[];
    steps: Array<{ step: number; action: string; allowed: boolean; detail: string }>;
  } | null>(null);
  const [sampleText, setSampleText] = useState('Attached invoice #1042 due Friday.');

  const load = useCallback(async () => {
    const [wfRes, auRes] = await Promise.all([
      fetch('/api/phase5/workflows'),
      fetch('/api/phase5/audit'),
    ]);
    if (wfRes.ok) {
      const data = (await wfRes.json()) as { workflows?: WorkflowRecord[] };
      setWorkflows(data.workflows ?? []);
    }
    if (auRes.ok) {
      const data = (await auRes.json()) as { events?: AuditEvent[] };
      setAudit(data.events ?? []);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleAction = (a: WorkflowActionType) => {
    setSelectedActions((prev) =>
      prev.includes(a) ? prev.filter((x) => x !== a) : [...prev, a],
    );
  };

  const handleCreate = async (template?: boolean) => {
    const finalName = template
      ? 'Invoice Email → Drive + Calendar + Notify'
      : name.trim();
    if (!finalName) return;
    const actions = template
      ? [
          { type: 'save_attachment_drive' as const, label: 'Save attachment to Drive' },
          { type: 'add_calendar_reminder' as const, label: 'Add calendar reminder' },
          { type: 'notify' as const, label: 'Notify me' },
        ]
      : selectedActions.map((t) => ({ type: t, label: t.replace(/_/g, ' ') }));

    const res = await fetch('/api/phase5/workflows', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: finalName,
        triggerType: template ? 'email' : triggerType,
        triggerFilter: template ? 'invoice' : triggerFilter,
        actions,
        permissions: {
          canReadEmail: true,
          canReadInstagramDm: triggerType === 'instagram_dm',
          canWriteDrive: actions.some((a) => a.type === 'save_attachment_drive'),
          canWriteCalendar: actions.some((a) => a.type === 'add_calendar_reminder'),
          canDraftReply: actions.some((a) => a.type === 'draft_reply'),
          canNotify: actions.some((a) => a.type === 'notify'),
        },
      }),
    });
    if (res.ok) {
      setName('');
      await load();
    }
  };

  const handleDryRun = async (wf: WorkflowRecord) => {
    const res = await fetch(`/api/phase5/workflows/${wf.id}/dry-run`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subject: wf.triggerFilter || 'Test', text: sampleText }),
    });
    if (res.ok) {
      const json = await res.json();
      setDryRunResult({ workflowName: wf.name, ...json });
      await load();
    }
  };

  const handleDelete = async (id: string) => {
    await fetch(`/api/phase5/workflows/${id}`, { method: 'DELETE' });
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <h2 className="text-[16px] font-medium text-[#F2F2F5]">Cross-App Workflows</h2>
          <p className="mt-1 text-[12px] text-[#8B8B96]">
            Build trigger → action automations with per-workflow permissions, prompt-injection defense, and dry-run simulation.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleCreate(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-white/[0.04] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:bg-white/[0.09]"
        >
          <Workflow className="h-3.5 w-3.5" /> Add Invoice Template
        </button>
      </div>

      {/* Builder */}
      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Workflow name"
            className="rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
          />
          <select
            value={triggerType}
            onChange={(e) => setTriggerType(e.target.value as WorkflowTriggerType)}
            className="rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
          >
            <option value="email">Trigger: Email arrives</option>
            <option value="schedule">Trigger: Schedule</option>
            <option value="new_file">Trigger: New Drive file</option>
            <option value="instagram_dm">Trigger: Instagram DM</option>
          </select>
          <input
            value={triggerFilter}
            onChange={(e) => setTriggerFilter(e.target.value)}
            placeholder="Filter keyword (e.g. invoice)"
            className="rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
          />
        </div>

        <div className="flex flex-wrap gap-3 text-[12px] text-[#A1A1AA]">
          {(['save_attachment_drive', 'add_calendar_reminder', 'draft_reply', 'notify'] as const).map((a) => (
            <label key={a} className="inline-flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={selectedActions.includes(a)}
                onChange={() => toggleAction(a)}
              />
              {a.replace(/_/g, ' ')}
            </label>
          ))}
        </div>

        <button
          type="button"
          onClick={() => void handleCreate(false)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3.5 py-1.5 text-[12px] font-medium text-[#050507]"
        >
          <Plus className="h-3.5 w-3.5" /> Create Workflow
        </button>
      </div>

      {/* Dry-run sample */}
      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-2">
        <div className="text-[12px] font-medium text-[#D4D4DC]">Dry-Run Test Input</div>
        <input
          value={sampleText}
          onChange={(e) => setSampleText(e.target.value)}
          className="w-full rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5]"
        />
        {dryRunResult && (
          <div className="mt-2 space-y-1.5 rounded-lg border border-white/[0.06] bg-[#06060A] p-3 text-[12px]">
            <div className="font-medium text-[#F2F2F5]">
              Dry-Run: {dryRunResult.workflowName} — {dryRunResult.wouldRun ? 'Would execute (with confirms)' : 'Blocked / No match'}
            </div>
            {dryRunResult.injectionFlagged && (
              <div className="flex items-center gap-1.5 text-amber-300">
                <ShieldAlert className="h-3.5 w-3.5" />
                Injection detected &amp; blocked: {dryRunResult.injectionWarnings.join('; ')}
              </div>
            )}
            {dryRunResult.steps.map((s) => (
              <div key={s.step} className={s.allowed ? 'text-[#A1A1AA]' : 'text-red-300'}>
                {s.step}. {s.detail}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Saved Workflows */}
      <div className="space-y-2">
        {workflows.length === 0 ? (
          <p className="text-[12px] text-[#6E6E78]">No workflows created yet. Create one above or add the Invoice template.</p>
        ) : (
          workflows.map((wf) => (
            <div
              key={wf.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-white/[0.02] p-4"
            >
              <div>
                <div className="text-[13px] font-medium text-[#F2F2F5]">{wf.name}</div>
                <div className="text-[11px] text-[#8B8B96]">
                  Trigger: {wf.triggerType} ({wf.triggerFilter || 'any'}) · {wf.actions.length} action(s)
                </div>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void handleDryRun(wf)}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/[0.12] px-3 py-1 text-[11px] text-[#F2F2F5]"
                >
                  <Play className="h-3 w-3" /> Dry Run
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(wf.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-red-500/25 px-2.5 py-1 text-[11px] text-red-300"
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Audit log */}
      {audit.length > 0 && (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-2">
          <div className="text-[12px] font-medium text-[#D4D4DC]">Recent Phase 5 Privacy &amp; Action Log</div>
          <div className="max-h-48 space-y-1 overflow-y-auto text-[11px] text-[#8B8B96]">
            {audit.slice(0, 12).map((ev) => (
              <div key={ev.id}>
                <span className="text-[#C4C4CE]">{ev.eventType}</span> — {ev.summary}{' '}
                <span className="text-[#52525E]">({ev.privacyBadge})</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
