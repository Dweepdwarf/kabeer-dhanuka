import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  Edit3,
  Laptop,
  Loader2,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  Trash2,
  Wifi,
  WifiOff,
  XCircle,
} from 'lucide-react';

interface MemoryItem {
  id: string;
  memoryType: 'fact' | 'preference' | 'contact' | 'episode' | 'task';
  layer: string;
  content: string;
  tags: string[];
  importance: number;
  privacyLevel: 'public' | 'personal' | 'private';
  updatedAtMs: number;
}

interface DeviceItem {
  deviceId: string;
  name: string;
  platform: string;
  vaultKeyFingerprint: string | null;
  revoked: boolean;
  lastSeenAtMs: number;
}

interface OfflineInfo {
  state: {
    manualOffline: boolean;
    autoOffline: boolean;
    effectiveOffline: boolean;
    reason: string;
  };
  hardware: {
    cpuModel: string;
    cpuCores: number;
    totalRamGb: number;
    freeRamGb: number;
    gpuName: string | null;
    gpuVramGb: number | null;
    recommendedTextModel: string;
    recommendedVisionModel: string;
    recommendedQuant: string;
    rationale: string;
  };
  runtimes: {
    ollamaReachable: boolean;
    ollamaModels: string[];
    llamaCppReachable: boolean;
  };
}

interface OfflineBrainRow {
  id: string;
  index: number;
  name: string;
  offlineStatus: 'available_local' | 'available_limited' | 'unavailable_offline';
  engine: string;
  note: string;
}

interface SyncLogRow {
  id: number;
  direction: string;
  tableName: string;
  outcome: string;
  conflictsResolved: number;
  detail: string | null;
  createdAtMs: number;
}

export const MemorySyncPanel: React.FC = () => {
  const [memories, setMemories] = useState<MemoryItem[]>([]);
  const [privateMode, setPrivateMode] = useState(false);
  const [counts, setCounts] = useState({
    activeMemories: 0,
    tombstonedMemories: 0,
    dirtyMemories: 0,
    embeddings: 0,
  });
  const [query, setQuery] = useState('');
  const [searchLatencyMs, setSearchLatencyMs] = useState<number | null>(null);
  const [newContent, setNewContent] = useState('');
  const [newType, setNewType] = useState<MemoryItem['memoryType']>('fact');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState('');

  const [devices, setDevices] = useState<DeviceItem[]>([]);
  const [syncAdapter, setSyncAdapter] = useState<string>('none');
  const [syncLog, setSyncLog] = useState<SyncLogRow[]>([]);
  const [offline, setOffline] = useState<OfflineInfo | null>(null);
  const [matrix, setMatrix] = useState<OfflineBrainRow[]>([]);
  const [showMatrix, setShowMatrix] = useState(false);

  const [wipeOpen, setWipeOpen] = useState(false);
  const [wipeText, setWipeText] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);

  const loadAll = useCallback(async () => {
    try {
      const [memRes, syncRes, devRes, offRes, matRes] = await Promise.all([
        fetch('/api/v2/memory'),
        fetch('/api/v2/sync/status'),
        fetch('/api/v2/devices'),
        fetch('/api/v2/offline/status'),
        fetch('/api/v2/offline/brains-matrix'),
      ]);
      if (memRes.ok) {
        const d = await memRes.json();
        setMemories(d.memories ?? []);
        setPrivateMode(Boolean(d.privateMode));
        setCounts(d.counts ?? counts);
      }
      if (syncRes.ok) {
        const d = await syncRes.json();
        setSyncAdapter(d.adapterKind ?? 'none');
        setSyncLog(d.lastSyncLog ?? []);
      }
      if (devRes.ok) {
        const d = await devRes.json();
        setDevices(d.devices ?? []);
      }
      if (offRes.ok) {
        const d = await offRes.json();
        setOffline({ state: d.state, hardware: d.hardware, runtimes: d.runtimes });
      }
      if (matRes.ok) {
        const d = await matRes.json();
        setMatrix(d.brains ?? []);
      }
    } catch {
      setNotice({ ok: false, text: 'Unable to load memory & sync state.' });
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSemanticSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!query.trim()) {
      setSearchLatencyMs(null);
      await loadAll();
      return;
    }
    const res = await fetch('/api/v2/memory/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: query.trim(), topK: 15 }),
    });
    if (res.ok) {
      const d = await res.json();
      setSearchLatencyMs(d.latencyMs ?? null);
      setMemories((d.hits ?? []).map((h: { memory: MemoryItem }) => h.memory));
    }
  };

  const handleAddMemory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContent.trim()) return;
    setBusy(true);
    setNotice(null);
    try {
      const res = await fetch('/api/v2/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: newContent.trim(), memoryType: newType }),
      });
      const d = await res.json();
      if (!res.ok) {
        setNotice({ ok: false, text: d.error || 'Could not save memory.' });
      } else {
        setNewContent('');
        setNotice({ ok: true, text: 'Saved locally & indexed for semantic search.' });
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleSaveEdit = async (id: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v2/memory/${encodeURIComponent(id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: editDraft.trim() }),
      });
      const d = await res.json();
      if (!res.ok) setNotice({ ok: false, text: d.error || 'Update blocked.' });
      else {
        setEditingId(null);
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    await fetch(`/api/v2/memory/${encodeURIComponent(id)}`, { method: 'DELETE' });
    setNotice({ ok: true, text: 'Memory marked deleted (tombstone queued for sync).' });
    await loadAll();
  };

  const handleForgetLast = async () => {
    const res = await fetch('/api/v2/memory/forget-last', { method: 'POST' });
    const d = await res.json();
    setNotice({ ok: true, text: d.message || 'Done.' });
    await loadAll();
  };

  const handleTogglePrivate = async () => {
    const res = await fetch('/api/v2/memory/private-mode', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !privateMode }),
    });
    if (res.ok) {
      const d = await res.json();
      setPrivateMode(Boolean(d.privateMode));
      setNotice({
        ok: true,
        text: d.privateMode ? 'Private mode ON — nothing will be saved.' : 'Private mode OFF — local memory active.',
      });
    }
  };

  const handleToggleOffline = async () => {
    const nextManual = !(offline?.state.manualOffline ?? false);
    const res = await fetch('/api/v2/offline/mode', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ manualOffline: nextManual, source: 'manual_ui' }),
    });
    if (res.ok) {
      const d = await res.json();
      setNotice({
        ok: true,
        text: d.state.announcement || d.state.reason,
      });
      await loadAll();
    }
  };

  const handleSyncNow = async () => {
    setBusy(true);
    try {
      const res = await fetch('/api/v2/sync/run', { method: 'POST' });
      const d = await res.json();
      setNotice({
        ok: Boolean(d.ok),
        text: d.summary?.error
          ? d.summary.error
          : `Synced: pushed ${d.summary?.pushed ?? 0}, pulled ${d.summary?.pulled ?? 0}, conflicts merged ${d.summary?.conflictsResolved ?? 0}.`,
      });
      await loadAll();
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/v2/devices/${encodeURIComponent(deviceId)}/revoke`, {
        method: 'POST',
      });
      const d = await res.json();
      if (res.ok) {
        setNotice({
          ok: true,
          text: `Device revoked. Vault master key rotated (${d.newKeyFingerprint ?? 'updated'}).`,
        });
        await loadAll();
      } else {
        setNotice({ ok: false, text: d.error || 'Could not revoke device.' });
      }
    } finally {
      setBusy(false);
    }
  };

  const handleExport = () => {
    const link = document.createElement('a');
    link.href = '/api/v2/memory/export';
    link.download = 'jarvis-memory-export.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleConfirmWipe = async () => {
    if (wipeText.trim().toUpperCase() !== 'WIPE') return;
    setBusy(true);
    try {
      const res = await fetch('/api/v2/memory/wipe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirm: 'WIPE' }),
      });
      if (res.ok) {
        setWipeOpen(false);
        setWipeText('');
        setNotice({ ok: true, text: 'All memories and conversation history wiped.' });
        await loadAll();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <h2 className="text-[16px] font-medium text-[#F2F2F5]">Memory, Offline &amp; Sync</h2>
          <p className="mt-1 text-[12px] text-[#8B8B96]">
            Local-first SQLite memory with semantic search, Neon pgvector sync, offline Qwen readiness, and device revocation.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleTogglePrivate()}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition ${
              privateMode
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                : 'border-white/[0.1] bg-white/[0.04] text-[#D4D4DC] hover:bg-white/[0.08]'
            }`}
          >
            {privateMode ? <ShieldAlert className="h-3.5 w-3.5" /> : <Shield className="h-3.5 w-3.5" />}
            Private Mode: {privateMode ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            onClick={() => void handleToggleOffline()}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium transition ${
              offline?.state.effectiveOffline
                ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            }`}
          >
            {offline?.state.effectiveOffline ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
            {offline?.state.effectiveOffline ? 'Offline Mode' : 'Online'}
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-[12px] ${
            notice.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
          }`}
        >
          {notice.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Summary metrics */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Memories</div>
          <div className="mt-1 text-[18px] font-medium text-[#F2F2F5]">{counts.activeMemories}</div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Embeddings</div>
          <div className="mt-1 text-[18px] font-medium text-[#F2F2F5]">{counts.embeddings}</div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Pending Sync</div>
          <div className="mt-1 text-[18px] font-medium text-[#F2F2F5]">{counts.dirtyMemories}</div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5">
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Sync Target</div>
          <div className="mt-1 text-[15px] font-medium text-[#F2F2F5]">
            {syncAdapter === 'neon' ? 'Neon Postgres' : 'Local SQLite'}
          </div>
        </div>
      </div>

      {/* Add + Semantic Search */}
      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-4">
        <form onSubmit={(e) => void handleAddMemory(e)} className="flex flex-wrap gap-2">
          <select
            value={newType}
            onChange={(e) => setNewType(e.target.value as MemoryItem['memoryType'])}
            className="rounded-lg border border-white/[0.1] bg-[#06060A] px-2.5 py-2 text-[12px] text-[#F2F2F5]"
          >
            <option value="fact">Fact</option>
            <option value="preference">Preference</option>
            <option value="contact">Contact</option>
            <option value="episode">Episode</option>
            <option value="task">Task</option>
          </select>
          <input
            type="text"
            value={newContent}
            onChange={(e) => setNewContent(e.target.value)}
            placeholder="Add a durable memory (passwords, cards & IDs are automatically blocked)"
            className="min-w-[220px] flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]"
          />
          <button
            type="submit"
            disabled={busy || privateMode}
            className="rounded-lg bg-[var(--jarvis-accent)] px-3.5 py-2 text-[12px] font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            Save
          </button>
        </form>

        <form onSubmit={(e) => void handleSemanticSearch(e)} className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-[#6E6E78]" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Semantic search local embeddings (< 50 ms)…"
              className="w-full rounded-lg border border-white/[0.1] bg-[#06060A] py-2 pl-9 pr-3 text-[12px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-2 text-[12px] text-[#F2F2F5] hover:bg-white/[0.08]"
          >
            Search
          </button>
          <button
            type="button"
            onClick={() => void handleForgetLast()}
            className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-2 text-[12px] text-amber-200 hover:bg-amber-500/10"
          >
            Forget Last
          </button>
          {searchLatencyMs !== null && (
            <span className="font-mono text-[11px] text-emerald-400">{searchLatencyMs} ms</span>
          )}
        </form>

        <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.06] bg-[#0B0B10]/60">
          {memories.length === 0 ? (
            <div className="px-4 py-6 text-center text-[12px] text-[#6E6E78]">
              No stored memories yet. Tell Vision a fact or add one above.
            </div>
          ) : (
            memories.map((m) => (
              <div key={m.id} className="flex flex-wrap items-start justify-between gap-3 px-3.5 py-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[10px] uppercase tracking-wide text-[#8B8B96]">
                    <span>{m.memoryType}</span>
                    <span>·</span>
                    <span className={m.privacyLevel === 'private' ? 'text-rose-300' : ''}>{m.privacyLevel}</span>
                  </div>
                  {editingId === m.id ? (
                    <div className="mt-1.5 flex gap-2">
                      <input
                        type="text"
                        value={editDraft}
                        onChange={(e) => setEditDraft(e.target.value)}
                        className="flex-1 rounded border border-white/[0.15] bg-[#06060A] px-2.5 py-1 text-[12px] text-[#F2F2F5]"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveEdit(m.id)}
                        className="rounded bg-[var(--jarvis-accent)] px-2.5 py-1 text-[11px] text-white"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded border border-white/[0.1] px-2 py-1 text-[11px] text-[#8B8B96]"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <p className="mt-0.5 text-[12px] text-[#F2F2F5]">{m.content}</p>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="Edit memory"
                    onClick={() => {
                      setEditingId(m.id);
                      setEditDraft(m.content);
                    }}
                    className="rounded p-1.5 text-[#8B8B96] hover:bg-white/[0.06] hover:text-[#F2F2F5]"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Delete memory"
                    onClick={() => void handleDeleteMemory(m.id)}
                    className="rounded p-1.5 text-[#8B8B96] hover:bg-rose-500/15 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={handleExport}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:bg-white/[0.08]"
            >
              <Download className="h-3.5 w-3.5" /> Export JSON
            </button>
            <button
              type="button"
              onClick={() => void handleSyncNow()}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:bg-white/[0.08] disabled:opacity-50"
            >
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
              Sync Now
            </button>
          </div>
          <button
            type="button"
            onClick={() => setWipeOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[12px] text-rose-300 hover:bg-rose-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" /> Wipe Everything
          </button>
        </div>
      </div>

      {wipeOpen && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 space-y-3">
          <div className="text-[13px] font-medium text-rose-200">
            Confirm full wipe of all memories, embeddings, and local conversations
          </div>
          <p className="text-[12px] text-rose-200/80">
            Type <strong className="font-mono">WIPE</strong> to confirm permanent deletion from local SQLite (and Neon if connected).
          </p>
          <div className="flex flex-wrap gap-2">
            <input
              type="text"
              value={wipeText}
              onChange={(e) => setWipeText(e.target.value)}
              placeholder="Type WIPE"
              className="rounded-lg border border-rose-500/40 bg-[#06060A] px-3 py-1.5 font-mono text-[12px] text-[#F2F2F5]"
            />
            <button
              type="button"
              disabled={wipeText.trim().toUpperCase() !== 'WIPE' || busy}
              onClick={() => void handleConfirmWipe()}
              className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-[12px] font-medium text-white disabled:opacity-40"
            >
              Confirm Wipe
            </button>
            <button
              type="button"
              onClick={() => {
                setWipeOpen(false);
                setWipeText('');
              }}
              className="rounded-lg border border-white/[0.1] px-3 py-1.5 text-[12px] text-[#D4D4DC]"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Offline Hardware Advisor & Local Qwen Readiness */}
      {offline && (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
              <Cpu className="h-4 w-4 text-[var(--jarvis-accent-soft)]" />
              Offline Mode &amp; Hardware Advisor
            </div>
            <button
              type="button"
              onClick={() => setShowMatrix((v) => !v)}
              className="text-[12px] text-[var(--jarvis-accent-soft)] hover:underline"
            >
              {showMatrix ? 'Hide 22-Brain Matrix' : 'Show 22-Brain Matrix'}
            </button>
          </div>
          <div className="grid grid-cols-1 gap-2 text-[12px] text-[#A1A1AA] sm:grid-cols-2">
            <div>CPU / RAM: <strong className="text-[#F2F2F5]">{offline.hardware.cpuCores} cores · {offline.hardware.totalRamGb} GB</strong></div>
            <div>GPU: <strong className="text-[#F2F2F5]">{offline.hardware.gpuName ?? 'None detected (CPU mode)'}</strong></div>
            <div>Recommended Text: <strong className="font-mono text-[#F2F2F5]">{offline.hardware.recommendedTextModel}</strong></div>
            <div>Recommended Vision: <strong className="font-mono text-[#F2F2F5]">{offline.hardware.recommendedVisionModel}</strong></div>
            <div>Ollama: <strong className={offline.runtimes.ollamaReachable ? 'text-emerald-400' : 'text-[#8B8B96]'}>{offline.runtimes.ollamaReachable ? 'Connected' : 'Not running'}</strong></div>
            <div>llama.cpp: <strong className={offline.runtimes.llamaCppReachable ? 'text-emerald-400' : 'text-[#8B8B96]'}>{offline.runtimes.llamaCppReachable ? 'Connected' : 'Not running'}</strong></div>
          </div>
          <p className="text-[11px] text-[#8B8B96]">{offline.hardware.rationale}</p>

          {showMatrix && (
            <div className="overflow-x-auto rounded-lg border border-white/[0.06] bg-[#0B0B10]/60">
              <table className="w-full text-left text-[11px]">
                <thead className="border-b border-white/[0.06] text-[10px] uppercase tracking-wider text-[#8B8B96]">
                  <tr>
                    <th className="px-3 py-2">#</th>
                    <th className="px-3 py-2">Brain</th>
                    <th className="px-3 py-2">Offline</th>
                    <th className="px-3 py-2">Engine</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04] text-[#D4D4DC]">
                  {matrix.map((row) => (
                    <tr key={row.id}>
                      <td className="px-3 py-1.5 font-mono text-[#6E6E78]">{row.index}</td>
                      <td className="px-3 py-1.5 font-medium">{row.name}</td>
                      <td className="px-3 py-1.5">
                        <span
                          className={
                            row.offlineStatus === 'available_local'
                              ? 'text-emerald-400'
                              : row.offlineStatus === 'available_limited'
                                ? 'text-amber-300'
                                : 'text-rose-300'
                          }
                        >
                          {row.offlineStatus === 'available_local'
                            ? 'Ready'
                            : row.offlineStatus === 'available_limited'
                              ? 'Limited'
                              : 'Unavailable'}
                        </span>
                      </td>
                      <td className="px-3 py-1.5 text-[#8B8B96]">{row.engine}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Linked Devices & Revocation */}
      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
        <div className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
          <Laptop className="h-4 w-4 text-[var(--jarvis-accent-soft)]" />
          Linked Devices (Revoke rotates vault master key)
        </div>
        <div className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.06] bg-[#0B0B10]/60">
          {devices.map((dev) => (
            <div key={dev.deviceId} className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[12px]">
              <div>
                <div className="font-medium text-[#F2F2F5]">
                  {dev.name}{' '}
                  {dev.revoked && <span className="ml-1 text-[10px] uppercase text-rose-300">Revoked</span>}
                </div>
                <div className="font-mono text-[10px] text-[#6E6E78]">
                  {dev.deviceId} · {dev.platform} · key {dev.vaultKeyFingerprint ?? 'unsealed'}
                </div>
              </div>
              {!dev.revoked && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleRevokeDevice(dev.deviceId)}
                  className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20 disabled:opacity-50"
                >
                  Revoke &amp; Rotate Key
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Recent Sync Log */}
      {syncLog.length > 0 && (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-2">
          <div className="text-[12px] font-medium text-[#F2F2F5]">Recent Sync Events</div>
          <div className="divide-y divide-white/[0.05] font-mono text-[11px] text-[#A1A1AA]">
            {syncLog.slice(0, 8).map((row) => (
              <div key={row.id} className="flex flex-wrap justify-between gap-2 py-1.5">
                <span>{row.direction.toUpperCase()} · {row.tableName} · {row.outcome}</span>
                <span className="text-[#6E6E78]">{row.detail ?? ''}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
