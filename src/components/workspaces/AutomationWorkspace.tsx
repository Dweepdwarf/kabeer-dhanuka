import React, { useCallback, useEffect, useState } from 'react';
import { MonitorCheck, MonitorOff, RefreshCw, ShieldAlert, Terminal, Workflow } from 'lucide-react';
import { PcControlPanel } from '../settings/PcControlPanel';
import { WorkflowsPanel } from '../settings/WorkflowsPanel';

interface AgentHealthItem {
  id: string;
  label: string;
  status: string;
  detail?: string;
}

interface AutomationWorkspaceProps {
  onOpenIntegrations?: () => void;
}

export const AutomationWorkspace: React.FC<AutomationWorkspaceProps> = ({
  onOpenIntegrations,
}) => {
  const [tab, setTab] = useState<'pc' | 'workflows'>('pc');
  const [agents, setAgents] = useState<AgentHealthItem[]>([]);
  const [checking, setChecking] = useState(false);
  const [stopNotice, setStopNotice] = useState<string | null>(null);

  const loadHealth = useCallback(async () => {
    setChecking(true);
    try {
      const res = await fetch('/api/integrations/health');
      if (!res.ok) return;
      const data = await res.json();
      const items: AgentHealthItem[] = Array.isArray(data?.items)
        ? data.items.filter(
            (it: AgentHealthItem) =>
              it.id === 'pc_agent' || it.id === 'playwright' || it.id === 'desktop',
          )
        : [];
      setAgents(items);
    } catch {
      setAgents([]);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  const handleEmergencyStop = async () => {
    setStopNotice(null);
    try {
      const res = await fetch('/api/integrations/emergency-stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Emergency stop triggered from Automation workspace.' }),
      });
      setStopNotice(
        res.ok
          ? 'Emergency stop engaged. Desktop automation, workflows, and active queues halted.'
          : 'Could not reach emergency stop endpoint. Check server status.',
      );
      void loadHealth();
    } catch {
      setStopNotice('Network error while triggering emergency stop.');
    }
  };

  const pcAgent = agents.find((a) => a.id === 'pc_agent');
  const playwright = agents.find((a) => a.id === 'playwright');
  const pcConnected = pcAgent?.status === 'connected';
  const pwConnected = playwright?.status === 'connected';

  return (
    <div className="h-full overflow-y-auto bg-[#050507] px-6 py-8 md:px-10">
      <div className="mx-auto max-w-5xl space-y-6">
        <header className="flex flex-col gap-4 border-b border-white/[0.06] pb-6 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-[11px] font-medium uppercase tracking-[0.18em] text-[#EF4444]/85">
              Automation &amp; Control
            </p>
            <h1 className="mt-1.5 text-[24px] font-medium tracking-[-0.02em] text-[#F2F2F5]">
              Automation
            </h1>
            <p className="mt-1.5 text-[13.5px] text-[#8B8B96]">
              Permission-gated desktop control, Windows PC Agent pairing, and cross-app workflows with audit logs.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadHealth()}
              disabled={checking}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0B0B0F] px-3 py-1.5 text-[12px] text-[#C4C4CE] transition hover:border-white/[0.18] hover:text-[#F2F2F5] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
              Refresh status
            </button>
            <button
              type="button"
              onClick={() => void handleEmergencyStop()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#DC2626]/45 bg-[#DC2626]/12 px-3 py-1.5 text-[12px] font-medium text-red-200 transition hover:bg-[#DC2626]/22"
            >
              <ShieldAlert className="h-3.5 w-3.5" />
              Emergency Stop
            </button>
          </div>
        </header>

        {stopNotice && (
          <div
            role="status"
            className="rounded-lg border border-[#DC2626]/40 bg-[#16080A] px-4 py-2.5 text-[12.5px] text-red-100"
          >
            {stopNotice}
          </div>
        )}

        {/* Honest Live Agent Status Strip */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.06] pb-5 text-[12.5px]">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <span className="inline-flex items-center gap-2">
              {pcConnected ? (
                <MonitorCheck className="h-4 w-4 text-emerald-400" />
              ) : (
                <MonitorOff className="h-4 w-4 text-[#787886]" />
              )}
              <span className="text-[#D4D4DC]">Windows PC Agent:</span>
              <span className={pcConnected ? 'text-emerald-300' : 'text-[#8B8B96]'}>
                {pcConnected ? 'Connected' : pcAgent?.detail || 'Offline / not paired'}
              </span>
            </span>

            <span className="inline-flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${pwConnected ? 'bg-emerald-400' : 'bg-[#4B4B55]'}`}
              />
              <span className="text-[#D4D4DC]">Browser Bridge:</span>
              <span className={pwConnected ? 'text-emerald-300' : 'text-[#8B8B96]'}>
                {pwConnected ? 'Connected' : playwright?.detail || 'Offline'}
              </span>
            </span>
          </div>

          {onOpenIntegrations && (
            <button
              type="button"
              onClick={onOpenIntegrations}
              className="text-[12px] text-[#9A9AA6] transition hover:text-[#EF4444]"
            >
              Configure agent pairing →
            </button>
          )}
        </div>

        {/* Workspace Tab Bar */}
        <div className="flex items-center gap-1 border-b border-white/[0.06] pb-3">
          <button
            type="button"
            onClick={() => setTab('pc')}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[12.5px] font-medium transition ${
              tab === 'pc'
                ? 'bg-[#DC2626]/14 text-[#F2F2F5]'
                : 'text-[#8B8B96] hover:bg-white/[0.04] hover:text-[#E4E4EA]'
            }`}
          >
            <Terminal className={`h-3.5 w-3.5 ${tab === 'pc' ? 'text-[#EF4444]' : 'text-[#6E6E7A]'}`} />
            Desktop Control &amp; Permissions
          </button>
          <button
            type="button"
            onClick={() => setTab('workflows')}
            className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-[12.5px] font-medium transition ${
              tab === 'workflows'
                ? 'bg-[#DC2626]/14 text-[#F2F2F5]'
                : 'text-[#8B8B96] hover:bg-white/[0.04] hover:text-[#E4E4EA]'
            }`}
          >
            <Workflow className={`h-3.5 w-3.5 ${tab === 'workflows' ? 'text-[#EF4444]' : 'text-[#6E6E7A]'}`} />
            Workflows &amp; Audit
          </button>
        </div>

        <div className="pb-10">
          {tab === 'pc' ? <PcControlPanel /> : <WorkflowsPanel />}
        </div>
      </div>
    </div>
  );
};
