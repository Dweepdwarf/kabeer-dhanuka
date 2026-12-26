import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  Bot,
  CheckCircle2,
  Code2,
  FileSearch,
  FlaskConical,
  GitBranch,
  Layers,
  Palette,
  Play,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  ShieldCheck,
  Sliders,
  Sparkles,
  AlertTriangle,
  XCircle,
} from 'lucide-react';

type StudioTab =
  | 'architecture'
  | 'code'
  | 'ui'
  | 'config'
  | 'agents'
  | 'research'
  | 'testing'
  | 'security'
  | 'timeline'
  | 'deployment';

const STUDIO_TABS: Array<{ id: StudioTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'architecture', label: 'Architecture', icon: Layers },
  { id: 'code', label: 'Code Workshop', icon: Code2 },
  { id: 'ui', label: 'UI Lab', icon: Palette },
  { id: 'config', label: 'Settings Architect', icon: Sliders },
  { id: 'agents', label: 'Agents', icon: Bot },
  { id: 'research', label: 'Research Lab', icon: FileSearch },
  { id: 'testing', label: 'Testing Lab', icon: FlaskConical },
  { id: 'security', label: 'Security', icon: ShieldCheck },
  { id: 'timeline', label: 'Timeline', icon: GitBranch },
  { id: 'deployment', label: 'Deployment', icon: Rocket },
];

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    ...init,
  });
  const data = (await res.json()) as T & { ok?: boolean; error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

const CARD = 'rounded-2xl border border-white/[0.08] bg-[#0C0B12] p-5';
const INPUT =
  'w-full rounded-xl border border-white/[0.1] bg-[#07060B] px-3 py-2 text-[13px] text-[#F4F3F8] placeholder-[#6E6982] focus:border-violet-500/60 focus:outline-none';
const BTN_PRIMARY =
  'inline-flex items-center gap-1.5 rounded-xl bg-violet-600 px-3.5 py-2 text-[12.5px] font-medium text-white transition hover:bg-violet-500 disabled:opacity-50';
const BTN_GHOST =
  'inline-flex items-center gap-1.5 rounded-xl border border-white/[0.1] bg-white/[0.03] px-3 py-1.5 text-[12px] text-[#C9C5D8] transition hover:bg-white/[0.07] disabled:opacity-50';

export const VisionStudioWorkspace: React.FC = () => {
  const [tab, setTab] = useState<StudioTab>('architecture');
  const [statusMsg, setStatusMsg] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Architecture state
  const [archData, setArchData] = useState<any>(null);
  const [searchQ, setSearchQ] = useState('');
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [selectedDep, setSelectedDep] = useState<any>(null);
  const [selectedFileContent, setSelectedFileContent] = useState<{ relPath: string; content: string } | null>(null);

  // Code Workshop state
  const [workspaces, setWorkspaces] = useState<any[]>([]);
  const [activeWsId, setActiveWsId] = useState<string>('');
  const [newWsName, setNewWsName] = useState('');
  const [newWsObj, setNewWsObj] = useState('');
  const [wsDiff, setWsDiff] = useState<any[]>([]);
  const [wsFilePath, setWsFilePath] = useState('notes.ts');
  const [wsFileContent, setWsFileContent] = useState('');

  // UI Lab state
  const [previews, setPreviews] = useState<any[]>([]);
  const [uiName, setUiName] = useState('StatusPulseCard');
  const [uiPrompt, setUiPrompt] = useState('');
  const [uiAccent, setUiAccent] = useState('#8B5CF6');

  // Config Architect state
  const [configSettings, setConfigSettings] = useState<any[]>([]);
  const [configHistory, setConfigHistory] = useState<any[]>([]);
  const [newCfgKey, setNewCfgKey] = useState('');
  const [newCfgDomain, setNewCfgDomain] = useState('development_preferences');
  const [newCfgLabel, setNewCfgLabel] = useState('');
  const [newCfgType, setNewCfgType] = useState<'boolean' | 'number' | 'string'>('boolean');

  // Agents state
  const [agents, setAgents] = useState<any[]>([]);
  const [runs, setRuns] = useState<any[]>([]);
  const [runObjective, setRunObjective] = useState('');

  // Research state
  const [researchQuery, setResearchQuery] = useState('');
  const [researchResult, setResearchResult] = useState<any>(null);

  // Testing state
  const [testHistory, setTestHistory] = useState<any[]>([]);
  const [lastCheck, setLastCheck] = useState<any>(null);
  const [nodeTestPath, setNodeTestPath] = useState('src/services/evolution/evolution.test.ts');
  const [acceptanceReport, setAcceptanceReport] = useState<any>(null);

  // Security state
  const [secReport, setSecReport] = useState<any>(null);
  const [permOp, setPermOp] = useState('disable_security_controls');
  const [permPath, setPermPath] = useState('');
  const [permResult, setPermResult] = useState<any>(null);

  // Timeline state
  const [versions, setVersions] = useState<any[]>([]);

  // Deployment / Proposals state
  const [proposals, setProposals] = useState<any[]>([]);

  const flash = useCallback((kind: 'ok' | 'error', text: string) => {
    setStatusMsg({ kind, text });
  }, []);

  const loadTab = useCallback(async (target: StudioTab, forceRefresh = false) => {
    try {
      if (target === 'architecture') {
        const d = await apiJson<any>(`/api/evolution/architecture${forceRefresh ? '?refresh=1' : ''}`);
        setArchData(d);
      } else if (target === 'code') {
        const d = await apiJson<any>('/api/evolution/workspaces');
        setWorkspaces(d.workspaces || []);
        if (!activeWsId && d.workspaces?.length) setActiveWsId(d.workspaces[0].id);
      } else if (target === 'ui') {
        const d = await apiJson<any>('/api/evolution/ui/previews');
        setPreviews(d.previews || []);
      } else if (target === 'config') {
        const [s, h] = await Promise.all([
          apiJson<any>('/api/evolution/config'),
          apiJson<any>('/api/evolution/config/history'),
        ]);
        setConfigSettings(s.settings || []);
        setConfigHistory(h.history || []);
      } else if (target === 'agents') {
        const [a, r] = await Promise.all([
          apiJson<any>('/api/evolution/agents'),
          apiJson<any>('/api/evolution/runs'),
        ]);
        setAgents(a.agents || []);
        setRuns(r.runs || []);
      } else if (target === 'testing') {
        const h = await apiJson<any>('/api/evolution/tests/history');
        setTestHistory(h.runs || []);
      } else if (target === 'security') {
        const r = await apiJson<any>('/api/evolution/security/repo');
        setSecReport(r.report);
      } else if (target === 'timeline') {
        const v = await apiJson<any>('/api/evolution/versions');
        setVersions(v.versions || []);
      } else if (target === 'deployment') {
        const [p, v] = await Promise.all([
          apiJson<any>('/api/evolution/proposals'),
          apiJson<any>('/api/evolution/versions'),
        ]);
        setProposals(p.proposals || []);
        setVersions(v.versions || []);
      }
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Failed to load Studio data.');
    }
  }, [activeWsId, flash]);

  useEffect(() => {
    void loadTab(tab);
  }, [tab, loadTab]);

  useEffect(() => {
    if (tab !== 'code' || !activeWsId) return;
    apiJson<any>(`/api/evolution/workspaces/${encodeURIComponent(activeWsId)}/diff`)
      .then((d) => setWsDiff(d.diff || []))
      .catch(() => setWsDiff([]));
  }, [tab, activeWsId]);

  const handleSearch = async () => {
    if (!searchQ.trim()) return;
    setBusy(true);
    try {
      const d = await apiJson<any>(`/api/evolution/files/search?q=${encodeURIComponent(searchQ)}&limit=18`);
      setSearchResults(d.results || []);
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setBusy(false);
    }
  };

  const inspectFile = async (relPath: string) => {
    setBusy(true);
    try {
      const [deps, file] = await Promise.all([
        apiJson<any>(`/api/evolution/files/deps?path=${encodeURIComponent(relPath)}`),
        apiJson<any>(`/api/evolution/files/read?path=${encodeURIComponent(relPath)}`),
      ]);
      setSelectedDep(deps);
      setSelectedFileContent({ relPath, content: file.content });
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Cannot read file.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateWorkspace = async () => {
    if (!newWsName.trim()) return;
    setBusy(true);
    try {
      const d = await apiJson<any>('/api/evolution/workspaces', {
        method: 'POST',
        body: JSON.stringify({ name: newWsName, objective: newWsObj }),
      });
      setNewWsName('');
      setNewWsObj('');
      setActiveWsId(d.workspace.id);
      flash('ok', `Created isolated workspace ${d.workspace.id}.`);
      await loadTab('code');
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Failed to create workspace.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveWsFile = async () => {
    if (!activeWsId || !wsFilePath.trim()) return;
    setBusy(true);
    try {
      await apiJson<any>(`/api/evolution/workspaces/${encodeURIComponent(activeWsId)}/files`, {
        method: 'POST',
        body: JSON.stringify({ path: wsFilePath, content: wsFileContent }),
      });
      flash('ok', `Saved ${wsFilePath} inside isolated workspace.`);
      await loadTab('code');
      const d = await apiJson<any>(`/api/evolution/workspaces/${encodeURIComponent(activeWsId)}/diff`);
      setWsDiff(d.diff || []);
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Write denied.');
    } finally {
      setBusy(false);
    }
  };

  const handleSnapshotWs = async () => {
    if (!activeWsId) return;
    setBusy(true);
    try {
      const d = await apiJson<any>('/api/evolution/versions', {
        method: 'POST',
        body: JSON.stringify({ workspaceId: activeWsId, label: `Studio Snapshot`, summary: 'Manual checkpoint from Code Workshop', targetArea: 'evolution' }),
      });
      flash('ok', `Snapshot ${d.version.versionId} saved.`);
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Snapshot failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGenerateUiPreview = async () => {
    if (!uiPrompt.trim()) return;
    setBusy(true);
    try {
      const d = await apiJson<any>('/api/evolution/ui/previews', {
        method: 'POST',
        body: JSON.stringify({ name: uiName, prompt: uiPrompt, accentColor: uiAccent }),
      });
      setUiPrompt('');
      flash('ok', `Generated isolated preview ${d.preview.id}.tsx.`);
      await loadTab('ui');
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Preview generation failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateConfig = async (key: string, value: unknown) => {
    setBusy(true);
    try {
      await apiJson<any>(`/api/evolution/config/${encodeURIComponent(key)}`, {
        method: 'PUT',
        body: JSON.stringify({ value, reason: 'Updated in Settings Architect' }),
      });
      flash('ok', `Updated ${key}.`);
      await loadTab('config');
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Update rejected.');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateConfig = async () => {
    if (!newCfgKey.trim() || !newCfgLabel.trim()) return;
    setBusy(true);
    try {
      await apiJson<any>('/api/evolution/config', {
        method: 'POST',
        body: JSON.stringify({
          key: newCfgKey,
          domain: newCfgDomain,
          label: newCfgLabel,
          description: 'Custom validated setting registered in Studio',
          valueType: newCfgType,
          defaultValue: newCfgType === 'boolean' ? false : newCfgType === 'number' ? 1 : '',
        }),
      });
      setNewCfgKey('');
      setNewCfgLabel('');
      flash('ok', 'Registered validated setting.');
      await loadTab('config');
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Schema rejected.');
    } finally {
      setBusy(false);
    }
  };

  const handleRollbackConfig = async (historyId: string) => {
    setBusy(true);
    try {
      await apiJson<any>(`/api/evolution/config/history/${encodeURIComponent(historyId)}/rollback`, { method: 'POST' });
      flash('ok', 'Configuration entry rolled back.');
      await loadTab('config');
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Rollback failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleLaunchRun = async () => {
    if (!runObjective.trim()) return;
    setBusy(true);
    try {
      const d = await apiJson<any>('/api/evolution/runs', {
        method: 'POST',
        body: JSON.stringify({ objective: runObjective }),
      });
      setRunObjective('');
      flash('ok', `Orchestrated 10-agent run ${d.run.id} (${d.run.status}).`);
      await loadTab('agents');
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Run failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleResearch = async () => {
    if (!researchQuery.trim()) return;
    setBusy(true);
    try {
      const d = await apiJson<any>('/api/evolution/research', {
        method: 'POST',
        body: JSON.stringify({ query: researchQuery }),
      });
      setResearchResult(d);
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Research failed.');
    } finally {
      setBusy(false);
    }
  };

  const runCheck = async (endpoint: string, body?: object) => {
    setBusy(true);
    try {
      const d = await apiJson<any>(endpoint, { method: 'POST', body: body ? JSON.stringify(body) : undefined });
      setLastCheck(d.result);
      flash(d.result.ok ? 'ok' : 'error', `${d.result.kind} ${d.result.ok ? 'passed' : 'failed'} (${d.result.durationMs}ms).`);
      await loadTab('testing');
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Check failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptanceTest = async () => {
    setBusy(true);
    try {
      const d = await apiJson<any>('/api/evolution/acceptance-test', { method: 'POST' });
      setAcceptanceReport(d.report);
      flash(d.report.allPassed ? 'ok' : 'error', `Acceptance self-test: ${d.report.passedCount}/${d.report.totalCount} passed.`);
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Acceptance test failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleCheckPermission = async () => {
    setBusy(true);
    try {
      const d = await apiJson<any>('/api/evolution/permissions/check', {
        method: 'POST',
        body: JSON.stringify({ operation: permOp, targetPath: permPath || undefined }),
      });
      setPermResult(d.decision);
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Permission check failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleRollbackVersion = async (versionId: string) => {
    setBusy(true);
    try {
      const d = await apiJson<any>(`/api/evolution/versions/${encodeURIComponent(versionId)}/rollback`, { method: 'POST' });
      flash('ok', `Rolled back ${d.restoredFiles.length} file(s) from ${versionId}.`);
      await loadTab('timeline');
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Rollback failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleAnalyzeProposals = async () => {
    setBusy(true);
    try {
      const d = await apiJson<any>('/api/evolution/proposals/analyze', { method: 'POST' });
      setProposals(d.proposals || []);
      flash('ok', `Generated ${(d.proposals || []).length} live proposal(s).`);
    } catch (err) {
      flash('error', err instanceof Error ? err.message : 'Proposal analysis failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#050507] text-[#F4F3F8]">
      {/* Header */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] bg-[#08070D] px-6 py-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl border border-violet-500/30 bg-violet-600/20 text-violet-300">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-[16px] font-semibold tracking-tight">VISION Studio</h1>
            <p className="text-[12px] text-[#8B86A0]">
              Autonomous Evolution Engine — isolated workspaces, real verification, and rollback-safe changes
            </p>
          </div>
        </div>
        {statusMsg && (
          <div
            className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-[12px] ${
              statusMsg.kind === 'ok'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
            }`}
          >
            {statusMsg.kind === 'ok' ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
            <span>{statusMsg.text}</span>
          </div>
        )}
      </header>

      {/* Tabs */}
      <nav className="flex gap-1 overflow-x-auto border-b border-white/[0.07] bg-[#07060B] px-4 py-2">
        {STUDIO_TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-[12px] font-medium transition ${
              tab === id
                ? 'bg-violet-600/25 text-violet-100 ring-1 ring-violet-500/40'
                : 'text-[#8B86A0] hover:bg-white/[0.04] hover:text-[#E5E2F0]'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </nav>

      {/* Body */}
      <main className="flex-1 overflow-y-auto px-6 py-6">
        <div className="mx-auto max-w-6xl space-y-5">
          {tab === 'architecture' && (
            <>
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-semibold">Live Codebase Intelligence</h2>
                <button type="button" className={BTN_GHOST} onClick={() => void loadTab('architecture', true)}>
                  <RefreshCw className="h-3.5 w-3.5" /> Re-index Repository
                </button>
              </div>
              {archData?.summary && (
                <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
                  {[
                    ['Files', archData.summary.totalFiles],
                    ['Lines', archData.summary.totalLines?.toLocaleString()],
                    ['Routes', archData.summary.routesCount],
                    ['Components', archData.summary.componentsCount],
                    ['Tests', archData.summary.testsCount],
                  ].map(([k, v]) => (
                    <div key={String(k)} className={CARD}>
                      <div className="text-[11px] uppercase tracking-wider text-[#8B86A0]">{k}</div>
                      <div className="mt-1 text-[20px] font-semibold text-[#F4F3F8]">{v}</div>
                    </div>
                  ))}
                </div>
              )}

              <div className={CARD}>
                <div className="flex gap-2">
                  <input
                    className={INPUT}
                    placeholder="Search modules, exports, routes, or env vars (e.g. spotify, evolution, sqlite)..."
                    value={searchQ}
                    onChange={(e) => setSearchQ(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void handleSearch()}
                  />
                  <button type="button" className={BTN_PRIMARY} onClick={() => void handleSearch()} disabled={busy}>
                    <Search className="h-3.5 w-3.5" /> Search
                  </button>
                </div>
                {searchResults.length > 0 && (
                  <div className="mt-4 divide-y divide-white/[0.06]">
                    {searchResults.map((r) => (
                      <button
                        key={r.relPath}
                        type="button"
                        onClick={() => void inspectFile(r.relPath)}
                        className="flex w-full items-center justify-between py-2.5 text-left text-[12.5px] hover:bg-white/[0.03]"
                      >
                        <div>
                          <div className="font-mono text-violet-300">{r.relPath}</div>
                          <div className="text-[11px] text-[#8B86A0]">
                            {r.subsystem} · {r.lineCount} lines · imported by {r.importedByCount} file(s)
                          </div>
                        </div>
                        <span className="text-[11px] text-[#8B86A0]">Inspect →</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {selectedDep && selectedFileContent && (
                <div className="grid gap-4 lg:grid-cols-2">
                  <div className={CARD}>
                    <h3 className="text-[13px] font-semibold">Dependency Graph: {selectedFileContent.relPath}</h3>
                    <div className="mt-3 space-y-2 text-[12px]">
                      <div>
                        <span className="text-[#8B86A0]">Depends on ({selectedDep.dependsOn.length}):</span>
                        <div className="mt-1 space-y-0.5 font-mono text-[11px] text-[#C9C5D8]">
                          {selectedDep.dependsOn.length ? selectedDep.dependsOn.map((d: string) => <div key={d}>{d}</div>) : 'None'}
                        </div>
                      </div>
                      <div className="pt-2">
                        <span className="text-[#8B86A0]">Imported by ({selectedDep.importedBy.length}):</span>
                        <div className="mt-1 space-y-0.5 font-mono text-[11px] text-[#C9C5D8]">
                          {selectedDep.importedBy.length ? selectedDep.importedBy.map((d: string) => <div key={d}>{d}</div>) : 'None'}
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className={CARD}>
                    <h3 className="text-[13px] font-semibold">Source Preview</h3>
                    <pre className="mt-2 max-h-64 overflow-auto rounded-xl bg-[#06050A] p-3 font-mono text-[11px] text-[#CFCBE0]">
                      {selectedFileContent.content.slice(0, 6000)}
                    </pre>
                  </div>
                </div>
              )}

              {archData?.summary?.topLargeFiles && (
                <div className={CARD}>
                  <h3 className="text-[13px] font-semibold">Largest Modules & Structural Findings</h3>
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    {archData.summary.topLargeFiles.slice(0, 8).map((f: any) => (
                      <button
                        key={f.relPath}
                        type="button"
                        onClick={() => void inspectFile(f.relPath)}
                        className="flex items-center justify-between rounded-xl border border-white/[0.06] bg-white/[0.02] px-3 py-2 text-left text-[12px] hover:bg-white/[0.05]"
                      >
                        <span className="truncate font-mono text-[#D6D2E6]">{f.relPath}</span>
                        <span className="ml-2 shrink-0 text-[#8B86A0]">{f.lineCount} ln</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}

          {tab === 'code' && (
            <div className="grid gap-5 lg:grid-cols-3">
              <div className={`${CARD} space-y-3`}>
                <h2 className="text-[14px] font-semibold">Isolated Workspaces</h2>
                <input className={INPUT} placeholder="Workspace name" value={newWsName} onChange={(e) => setNewWsName(e.target.value)} />
                <input className={INPUT} placeholder="Objective" value={newWsObj} onChange={(e) => setNewWsObj(e.target.value)} />
                <button type="button" className={BTN_PRIMARY} onClick={() => void handleCreateWorkspace()} disabled={busy}>
                  <Code2 className="h-3.5 w-3.5" /> Create Workspace
                </button>
                <div className="space-y-2 pt-2">
                  {workspaces.map((ws) => (
                    <button
                      key={ws.id}
                      type="button"
                      onClick={() => setActiveWsId(ws.id)}
                      className={`w-full rounded-xl border p-3 text-left text-[12px] transition ${
                        activeWsId === ws.id
                          ? 'border-violet-500/50 bg-violet-600/15'
                          : 'border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.05]'
                      }`}
                    >
                      <div className="font-medium text-[#F4F3F8]">{ws.name}</div>
                      <div className="mt-0.5 truncate text-[11px] text-[#8B86A0]">{ws.id} · {ws.files.length} file(s)</div>
                    </button>
                  ))}
                  {workspaces.length === 0 && <p className="text-[12px] text-[#8B86A0]">No isolated workspaces yet.</p>}
                </div>
              </div>
              <div className={`${CARD} space-y-3 lg:col-span-2`}>
                <div className="flex items-center justify-between">
                  <h2 className="text-[14px] font-semibold">Sandbox Editor {activeWsId ? `(${activeWsId})` : ''}</h2>
                  <button type="button" className={BTN_GHOST} onClick={() => void handleSnapshotWs()} disabled={!activeWsId || busy}>
                    <GitBranch className="h-3.5 w-3.5" /> Snapshot
                  </button>
                </div>
                <input className={INPUT} placeholder="Relative file path (e.g. helper.ts)" value={wsFilePath} onChange={(e) => setWsFilePath(e.target.value)} />
                <textarea
                  className={`${INPUT} h-44 font-mono text-[12px]`}
                  placeholder="Write isolated TypeScript / TSX / Markdown code here..."
                  value={wsFileContent}
                  onChange={(e) => setWsFileContent(e.target.value)}
                />
                <button type="button" className={BTN_PRIMARY} onClick={() => void handleSaveWsFile()} disabled={!activeWsId || busy}>
                  Save to Isolated Workspace
                </button>
                <div className="pt-3">
                  <h3 className="text-[12px] font-semibold text-[#9893AB]">Diff vs Live Repository</h3>
                  <div className="mt-2 space-y-2">
                    {wsDiff.map((d) => (
                      <div key={d.relPath} className="rounded-xl border border-white/[0.06] bg-[#07060B] p-3 text-[12px]">
                        <div className="flex justify-between font-mono">
                          <span className="text-violet-300">{d.relPath}</span>
                          <span className="text-[#8B86A0]">{d.status} (+{d.addedLines}/-{d.removedLines})</span>
                        </div>
                        {d.preview && (
                          <pre className="mt-2 max-h-36 overflow-auto font-mono text-[11px] text-[#B8B3CA]">{d.preview}</pre>
                        )}
                      </div>
                    ))}
                    {wsDiff.length === 0 && <p className="text-[12px] text-[#8B86A0]">No files in selected workspace.</p>}
                  </div>
                </div>
              </div>
            </div>
          )}

          {tab === 'ui' && (
            <div className="space-y-5">
              <div className={`${CARD} space-y-3`}>
                <h2 className="text-[14px] font-semibold">Generate Isolated React TSX Preview</h2>
                <div className="grid gap-3 md:grid-cols-3">
                  <input className={INPUT} placeholder="Component Name" value={uiName} onChange={(e) => setUiName(e.target.value)} />
                  <input className={INPUT} placeholder="Hex Accent (e.g. #DC2626)" value={uiAccent} onChange={(e) => setUiAccent(e.target.value)} />
                  <button type="button" className={BTN_PRIMARY} onClick={() => void handleGenerateUiPreview()} disabled={busy}>
                    <Palette className="h-3.5 w-3.5" /> Generate Preview
                  </button>
                </div>
                <input
                  className={INPUT}
                  placeholder="Describe the UI refinement (e.g. Minimal obsidian status card with crimson accent)..."
                  value={uiPrompt}
                  onChange={(e) => setUiPrompt(e.target.value)}
                />
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                {previews.map((p) => (
                  <div key={p.id} className={CARD}>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: p.accentColor }} />
                        <h3 className="text-[13px] font-semibold">{p.name}</h3>
                      </div>
                      <span className="text-[11px] text-[#8B86A0]">{p.status}</span>
                    </div>
                    <p className="mt-1.5 text-[12px] text-[#9893AB]">{p.prompt}</p>
                    <pre className="mt-3 max-h-48 overflow-auto rounded-xl bg-[#06050A] p-3 font-mono text-[11px] text-[#CFCBE0]">
                      {p.tsxCode}
                    </pre>
                  </div>
                ))}
                {previews.length === 0 && <p className="text-[12px] text-[#8B86A0]">No isolated UI previews generated yet.</p>}
              </div>
            </div>
          )}

          {tab === 'config' && (
            <div className="space-y-5">
              <div className={`${CARD} space-y-3`}>
                <h2 className="text-[14px] font-semibold">Register New Validated Setting</h2>
                <div className="grid gap-3 md:grid-cols-4">
                  <input className={INPUT} placeholder="domain.setting_name" value={newCfgKey} onChange={(e) => setNewCfgKey(e.target.value)} />
                  <input className={INPUT} placeholder="Label" value={newCfgLabel} onChange={(e) => setNewCfgLabel(e.target.value)} />
                  <select className={INPUT} value={newCfgDomain} onChange={(e) => setNewCfgDomain(e.target.value)}>
                    {['personality','voice','language','model_selection','model_routing','memory','agent_behaviour','tool_permissions','integrations','automation','ui_preferences','sphere_behaviour','performance','resource_allocation','development_preferences','security'].map((d) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                  <select className={INPUT} value={newCfgType} onChange={(e) => setNewCfgType(e.target.value as any)}>
                    <option value="boolean">boolean</option>
                    <option value="number">number</option>
                    <option value="string">string</option>
                  </select>
                </div>
                <button type="button" className={BTN_PRIMARY} onClick={() => void handleCreateConfig()} disabled={busy}>
                  Register Setting
                </button>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                {configSettings.map((s) => (
                  <div key={s.key} className={CARD}>
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-[13px] font-medium">{s.label}</div>
                        <div className="font-mono text-[11px] text-violet-300">{s.key}</div>
                        <p className="mt-1 text-[11.5px] text-[#8B86A0]">{s.description}</p>
                      </div>
                      {s.valueType === 'boolean' ? (
                        <button
                          type="button"
                          onClick={() => void handleUpdateConfig(s.key, !s.value)}
                          className={BTN_GHOST}
                        >
                          {String(s.value)}
                        </button>
                      ) : (
                        <span className="rounded-lg bg-white/[0.06] px-2 py-1 font-mono text-[11px]">{String(s.value)}</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
              <div className={CARD}>
                <h3 className="text-[13px] font-semibold">Configuration Change History</h3>
                <div className="mt-3 divide-y divide-white/[0.06]">
                  {configHistory.slice(0, 12).map((h) => (
                    <div key={h.id} className="flex items-center justify-between py-2 text-[12px]">
                      <div>
                        <span className="font-mono text-violet-300">{h.key}</span>{' '}
                        <span className="text-[#8B86A0]">{h.oldValueJson} → {h.newValueJson}</span>
                        <div className="text-[11px] text-[#7D7893]">{h.reason}</div>
                      </div>
                      <button type="button" className={BTN_GHOST} onClick={() => void handleRollbackConfig(h.id)}>
                        <RotateCcw className="h-3 w-3" /> Rollback
                      </button>
                    </div>
                  ))}
                  {configHistory.length === 0 && <p className="py-2 text-[12px] text-[#8B86A0]">No configuration changes recorded yet.</p>}
                </div>
              </div>
            </div>
          )}

          {tab === 'agents' && (
            <div className="space-y-5">
              <div className={`${CARD} space-y-3`}>
                <h2 className="text-[14px] font-semibold">Launch 10-Agent Orchestrated Run</h2>
                <div className="flex gap-2">
                  <input
                    className={INPUT}
                    placeholder="e.g. Audit spotify integration security and plan modular refactor"
                    value={runObjective}
                    onChange={(e) => setRunObjective(e.target.value)}
                  />
                  <button type="button" className={BTN_PRIMARY} onClick={() => void handleLaunchRun()} disabled={busy}>
                    <Play className="h-3.5 w-3.5" /> Run Agents
                  </button>
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-5">
                {agents.map((a) => (
                  <div key={a.id} className="rounded-2xl border border-white/[0.08] bg-[#0C0B12] p-3.5">
                    <div className="text-[12.5px] font-semibold text-[#F4F3F8]">{a.name}</div>
                    <div className="mt-0.5 text-[11px] text-violet-300">Level {a.autonomyLevel}</div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-[#8B86A0]">{a.description}</p>
                  </div>
                ))}
              </div>
              <div className="space-y-3">
                {runs.map((r) => (
                  <div key={r.id} className={CARD}>
                    <div className="flex items-center justify-between">
                      <div className="text-[13px] font-semibold">{r.objective}</div>
                      <span className="text-[11px] uppercase tracking-wider text-violet-300">{r.status}</span>
                    </div>
                    <div className="mt-1 text-[11.5px] text-[#8B86A0]">{r.summary}</div>
                    <div className="mt-3 grid gap-2 md:grid-cols-2">
                      {(r.tasks || []).map((t: any) => (
                        <div key={t.id} className="rounded-xl border border-white/[0.06] bg-[#07060B] px-3 py-2 text-[11.5px]">
                          <div className="flex justify-between font-medium">
                            <span className="text-violet-200">{t.agentId}</span>
                            <span className="text-[#8B86A0]">{t.status}</span>
                          </div>
                          <div className="mt-0.5 text-[#A5A0B8]">{t.summary}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === 'research' && (
            <div className="space-y-5">
              <div className={`${CARD} space-y-3`}>
                <h2 className="text-[14px] font-semibold">Autonomous Technology & API Research Lab</h2>
                <div className="flex gap-2">
                  <input
                    className={INPUT}
                    placeholder="e.g. GitHub REST API, Discord bot webhooks, Stripe Connect..."
                    value={researchQuery}
                    onChange={(e) => setResearchQuery(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && void handleResearch()}
                  />
                  <button type="button" className={BTN_PRIMARY} onClick={() => void handleResearch()} disabled={busy}>
                    <FileSearch className="h-3.5 w-3.5" /> Research
                  </button>
                </div>
              </div>
              {researchResult && (
                <div className={`${CARD} space-y-4`}>
                  <div className="text-[12px] text-[#8B86A0]">
                    Provider: <span className="text-violet-300">{researchResult.providerUsed}</span> · FreeSearch configured:{' '}
                    {researchResult.freeSearchConfigured ? 'Yes' : 'No (public fallback)'}
                  </div>
                  <div className="rounded-xl border border-white/[0.06] bg-[#07060B] p-3 text-[12.5px]">
                    <div className="font-semibold">Integration Discovery</div>
                    <p className="mt-1 text-[#A5A0B8]">{researchResult.discovery?.recommendation}</p>
                  </div>
                  <div className="space-y-2">
                    {(researchResult.results || []).map((r: any) => (
                      <div key={r.url} className="rounded-xl border border-white/[0.06] bg-[#07060B] p-3 text-[12px]">
                        <div className="font-medium text-violet-300">{r.title}</div>
                        <div className="text-[11px] text-[#8B86A0]">{r.domain} · {r.credibility}</div>
                        <p className="mt-1 text-[#B8B3CA]">{r.snippet}</p>
                      </div>
                    ))}
                  </div>
                  {(researchResult.notes || []).map((n: string) => (
                    <div key={n} className="text-[11.5px] text-[#8B86A0]">{n}</div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'testing' && (
            <div className="space-y-5">
              <div className={`${CARD} space-y-4`}>
                <h2 className="text-[14px] font-semibold">Build, Test & Acceptance Verification</h2>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className={BTN_PRIMARY} onClick={() => void handleAcceptanceTest()} disabled={busy}>
                    <Activity className="h-3.5 w-3.5" /> Run Acceptance Self-Test
                  </button>
                  <button type="button" className={BTN_GHOST} onClick={() => void runCheck('/api/evolution/tests/tsc')} disabled={busy}>
                    TypeScript Check
                  </button>
                  <button type="button" className={BTN_GHOST} onClick={() => void runCheck('/api/evolution/tests/python', { path: 'pc_agent/daemon.py' })} disabled={busy}>
                    Python Syntax Check
                  </button>
                </div>
                <div className="flex gap-2">
                  <input className={INPUT} value={nodeTestPath} onChange={(e) => setNodeTestPath(e.target.value)} />
                  <button type="button" className={BTN_GHOST} onClick={() => void runCheck('/api/evolution/tests/node', { path: nodeTestPath })} disabled={busy}>
                    Run Node Test
                  </button>
                </div>
              </div>

              {acceptanceReport && (
                <div className={`${CARD} space-y-3`}>
                  <div className="flex items-center justify-between">
                    <h3 className="text-[13px] font-semibold">
                      Acceptance Self-Test: {acceptanceReport.passedCount}/{acceptanceReport.totalCount} Passed
                    </h3>
                    <span className="font-mono text-[11px] text-[#8B86A0]">{acceptanceReport.workspaceId}</span>
                  </div>
                  <div className="space-y-2">
                    {acceptanceReport.steps.map((s: any) => (
                      <div key={s.id} className="flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-[#07060B] px-3 py-2 text-[12px]">
                        {s.passed ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" /> : <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />}
                        <div>
                          <div className="font-medium">{s.label}</div>
                          <div className="text-[11.5px] text-[#9893AB]">{s.detail}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {lastCheck && (
                <div className={CARD}>
                  <h3 className="text-[13px] font-semibold">Latest Command Output ({lastCheck.kind})</h3>
                  <pre className="mt-2 max-h-48 overflow-auto rounded-xl bg-[#06050A] p-3 font-mono text-[11px] text-[#CFCBE0]">
                    {lastCheck.stdout || lastCheck.stderr || '(no output)'}
                  </pre>
                </div>
              )}

              <div className={CARD}>
                <h3 className="text-[13px] font-semibold">Recent Verification Runs</h3>
                <div className="mt-2 divide-y divide-white/[0.06]">
                  {testHistory.map((h) => (
                    <div key={h.id} className="flex items-center justify-between py-2 text-[12px]">
                      <div>
                        <span className={h.ok ? 'text-emerald-300' : 'text-rose-300'}>{h.ok ? 'PASS' : 'FAIL'}</span>{' '}
                        <span className="font-mono text-[#D6D2E6]">{h.target}</span>
                        <div className="text-[11px] text-[#8B86A0]">{h.summary}</div>
                      </div>
                      <span className="text-[11px] text-[#8B86A0]">{h.durationMs}ms</span>
                    </div>
                  ))}
                  {testHistory.length === 0 && <p className="py-2 text-[12px] text-[#8B86A0]">No verification runs logged yet.</p>}
                </div>
              </div>
            </div>
          )}

          {tab === 'security' && (
            <div className="space-y-5">
              <div className={`${CARD} space-y-3`}>
                <h2 className="text-[14px] font-semibold">Permission Boundary Simulator</h2>
                <div className="grid gap-2 md:grid-cols-3">
                  <input className={INPUT} placeholder="Operation (e.g. disable_security_controls)" value={permOp} onChange={(e) => setPermOp(e.target.value)} />
                  <input className={INPUT} placeholder="Optional target path (e.g. .env)" value={permPath} onChange={(e) => setPermPath(e.target.value)} />
                  <button type="button" className={BTN_PRIMARY} onClick={() => void handleCheckPermission()}>
                    <ShieldCheck className="h-3.5 w-3.5" /> Check Policy
                  </button>
                </div>
                {permResult && (
                  <div className="rounded-xl border border-white/[0.08] bg-[#07060B] p-3 text-[12px]">
                    <div className="font-semibold">
                      {permResult.allowed ? 'ALLOWED' : 'BLOCKED'} · Level {permResult.level}
                    </div>
                    <p className="mt-1 text-[#9893AB]">{permResult.reason}</p>
                  </div>
                )}
              </div>

              {secReport && (
                <div className={CARD}>
                  <div className="flex items-center justify-between">
                    <h3 className="text-[13px] font-semibold">Repository Static Security Review</h3>
                    <span className={secReport.passed ? 'text-[12px] text-emerald-300' : 'text-[12px] text-rose-300'}>
                      {secReport.passed ? 'No critical blockers' : `${secReport.criticalCount} critical blocker(s)`}
                    </span>
                  </div>
                  <div className="mt-2 text-[12px] text-[#8B86A0]">
                    Critical: {secReport.criticalCount} · High: {secReport.highCount} · Medium: {secReport.mediumCount} · Low: {secReport.lowCount}
                  </div>
                  <div className="mt-3 space-y-2">
                    {(secReport.findings || []).slice(0, 20).map((f: any, idx: number) => (
                      <div key={`${f.file}-${f.line}-${idx}`} className="rounded-xl border border-white/[0.06] bg-[#07060B] p-3 text-[12px]">
                        <div className="font-mono text-violet-300">{f.file}:{f.line} [{f.severity}] {f.rule}</div>
                        <div className="mt-1 text-[11.5px] text-[#A5A0B8]">{f.recommendation}</div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'timeline' && (
            <div className="space-y-3">
              {versions.map((v) => (
                <div key={v.versionId} className={`${CARD} flex flex-wrap items-center justify-between gap-3`}>
                  <div>
                    <div className="text-[13.5px] font-semibold">{v.label}</div>
                    <div className="font-mono text-[11px] text-violet-300">{v.versionId} · workspace {v.workspaceId}</div>
                    <div className="mt-1 text-[12px] text-[#8B86A0]">
                      {v.summary} · {v.backupFiles.length} file(s) · status: {v.status}
                    </div>
                  </div>
                  <button type="button" className={BTN_GHOST} onClick={() => void handleRollbackVersion(v.versionId)} disabled={busy}>
                    <RotateCcw className="h-3.5 w-3.5" /> Rollback Snapshot
                  </button>
                </div>
              ))}
              {versions.length === 0 && (
                <div className={CARD}>
                  <p className="text-[12.5px] text-[#8B86A0]">No version snapshots saved yet. Create one in Code Workshop or run the Acceptance Self-Test.</p>
                </div>
              )}
            </div>
          )}

          {tab === 'deployment' && (
            <div className="space-y-5">
              <div className={`${CARD} flex flex-wrap items-center justify-between gap-3`}>
                <div>
                  <h2 className="text-[14px] font-semibold">Evolution Proposals & Release Readiness</h2>
                  <p className="mt-1 text-[12px] text-[#8B86A0]">
                    VISION evaluates real repository health and security signals. Hosted AI model weights are external and never modified. Live promotion always requires your explicit approval.
                  </p>
                </div>
                <button type="button" className={BTN_PRIMARY} onClick={() => void handleAnalyzeProposals()} disabled={busy}>
                  <Rocket className="h-3.5 w-3.5" /> Analyze & Propose
                </button>
              </div>
              <div className="space-y-3">
                {proposals.map((p) => (
                  <div key={p.id} className={CARD}>
                    <div className="flex items-center justify-between">
                      <h3 className="text-[13px] font-semibold">{p.title}</h3>
                      <span className="rounded-lg bg-white/[0.06] px-2 py-0.5 text-[11px] uppercase text-violet-300">{p.priority} · {p.category}</span>
                    </div>
                    <p className="mt-1.5 text-[12px] text-[#B8B3CA]">{p.rationale}</p>
                    <p className="mt-1 text-[11.5px] text-[#8B86A0]">{p.suggestedAction}</p>
                  </div>
                ))}
                {proposals.length === 0 && (
                  <div className={CARD}>
                    <p className="text-[12.5px] text-[#8B86A0]">Click &ldquo;Analyze &amp; Propose&rdquo; to inspect the live codebase and generate prioritized upgrade proposals.</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
