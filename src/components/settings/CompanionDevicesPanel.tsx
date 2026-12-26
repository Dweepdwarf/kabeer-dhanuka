import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  Copy,
  Laptop,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { optionalAuthHeaders } from '../../lib/firebase';

interface PairedDevice {
  deviceId: string;
  name: string;
  platform: string;
  pairedAt: string;
  lastHeartbeatAt: string | null;
  online: boolean;
  transport: 'websocket' | 'http' | 'offline';
  revoked: boolean;
}

interface CompanionCommand {
  commandId: string;
  deviceId: string;
  actionId: string;
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'BLOCKED';
  state: string;
  createdAt: string;
  error: string | null;
}

interface ActivityItem {
  id: string;
  timestampIso: string;
  service: string;
  action: string;
  status: 'ok' | 'error' | 'blocked';
  summary: string;
}

interface CustomApiItem {
  id: string;
  name: string;
  category: string;
  baseUrl: string;
  authScheme: string;
  hasApiKey: boolean;
  maskedKey: string | null;
  lastTestOk: boolean | null;
  lastTestMessage: string | null;
}

export const CompanionDevicesPanel: React.FC = () => {
  const [devices, setDevices] = useState<PairedDevice[]>([]);
  const [commands, setCommands] = useState<CompanionCommand[]>([]);
  const [activity, setActivity] = useState<ActivityItem[]>([]);
  const [customApis, setCustomApis] = useState<CustomApiItem[]>([]);
  const [pairingCode, setPairingCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [newName, setNewName] = useState('');
  const [newUrl, setNewUrl] = useState('');
  const [newScheme, setNewScheme] = useState<'none' | 'bearer' | 'x-api-key'>('bearer');
  const [newKey, setNewKey] = useState('');

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const [devRes, cmdRes, actRes, cusRes] = await Promise.all([
        fetch('/api/companion/devices', { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/companion/commands?limit=20', { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/integrations/activity?limit=25', { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
        fetch('/api/integrations/custom', { headers }).then((r) => (r.ok ? r.json() : null)).catch(() => null),
      ]);
      setDevices(devRes?.devices ?? []);
      setCommands(cmdRes?.commands ?? []);
      setActivity(actRes?.items ?? []);
      setCustomApis(cusRes?.items ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleGenerateCode = async () => {
    setBusy('pair');
    setNotice(null);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch('/api/companion/pair/code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ deviceLabel: 'Windows PC' }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not generate pairing code.');
      setPairingCode({ code: data.code, expiresAt: data.expiresAt });
      setNotice({ ok: true, text: 'Single-use pairing code generated (expires in 5 minutes).' });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Pairing failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleRevoke = async (deviceId: string) => {
    setBusy(deviceId);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      await fetch(`/api/companion/devices/${deviceId}/revoke`, { method: 'POST', headers });
      setNotice({ ok: true, text: 'Device revoked and active commands cancelled.' });
      await loadAll();
    } finally {
      setBusy(null);
    }
  };

  const handleKillSwitch = async () => {
    setBusy('kill');
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      await fetch('/api/companion/kill-switch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ reason: 'Manual emergency stop from Connected Devices.' }),
      });
      setNotice({ ok: true, text: 'Emergency stop broadcast to all paired devices.' });
      await loadAll();
    } finally {
      setBusy(null);
    }
  };

  const handleAddCustomApi = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newUrl.trim()) return;
    setBusy('custom_add');
    setNotice(null);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch('/api/integrations/custom', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({
          name: newName.trim(),
          baseUrl: newUrl.trim(),
          authScheme: newScheme,
          apiKey: newKey.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'Could not save custom API.');
      setNewName('');
      setNewUrl('');
      setNewKey('');
      setNotice({ ok: true, text: `Saved "${data.item.name}" encrypted server-side.` });
      await loadAll();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to save custom API.' });
    } finally {
      setBusy(null);
    }
  };

  const handleTestCustom = async (id: string) => {
    setBusy(`test_${id}`);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      const res = await fetch(`/api/integrations/custom/${id}/test`, { method: 'POST', headers });
      const data = await res.json();
      setNotice({ ok: Boolean(data.ok), text: data.message || 'Probe completed.' });
      await loadAll();
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteCustom = async (id: string) => {
    setBusy(`del_${id}`);
    try {
      const headers = await optionalAuthHeaders().catch(() => ({} as Record<string, string>));
      await fetch(`/api/integrations/custom/${id}`, { method: 'DELETE', headers });
      await loadAll();
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Pairing & Kill Switch */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0D0C14] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-[15px] font-semibold text-[#F4F3F8]">
              <Laptop className="h-4 w-4 text-violet-400" />
              Windows Companion Devices
            </h3>
            <p className="mt-0.5 text-[12.5px] text-[#9893AB]">
              Pair your Windows PC over /ws/companion with single-use codes and revocable per-device tokens.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleGenerateCode()}
              disabled={busy === 'pair'}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-violet-600 px-3 text-[12px] font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              {busy === 'pair' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              Generate Pairing Code
            </button>
            <button
              type="button"
              onClick={() => void handleKillSwitch()}
              disabled={busy === 'kill'}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-500/30 px-3 text-[12px] text-red-300 hover:bg-red-950/30"
            >
              <AlertOctagon className="h-3.5 w-3.5" />
              Emergency Stop
            </button>
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.1] px-2.5 text-[12px] text-[#D8D3E6] hover:bg-white/[0.06]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {pairingCode && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-violet-500/30 bg-violet-950/25 px-4 py-3 text-[13px]">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-violet-300">Single-Use Pairing Code</div>
              <div className="mt-0.5 font-mono text-[20px] font-bold tracking-widest text-white">{pairingCode.code}</div>
            </div>
            <button
              type="button"
              onClick={() => void navigator.clipboard?.writeText(pairingCode.code)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.15] px-3 py-1.5 text-[12px] text-white hover:bg-white/[0.08]"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Code
            </button>
          </div>
        )}

        {notice && (
          <div className={`rounded-lg border px-3 py-2 text-[12px] ${notice.ok ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200' : 'border-amber-500/25 bg-amber-950/20 text-amber-200'}`}>
            {notice.text}
          </div>
        )}

        {devices.length === 0 ? (
          <p className="text-[12.5px] text-[#8B86A0]">
            No Windows Companion devices paired yet. Generate a pairing code and run pc_agent/daemon.py with JARVIS_PC_AGENT_TOKEN set.
          </p>
        ) : (
          <div className="space-y-2">
            {devices.map((d) => (
              <div key={d.deviceId} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-white/[0.06] bg-black/35 px-3.5 py-2.5 text-[12px]">
                <div>
                  <div className="font-medium text-[#F4F3F8]">{d.name} <span className="font-mono text-[10.5px] text-[#7E7A90]">({d.deviceId})</span></div>
                  <div className="text-[11px] text-[#8B86A0]">
                    {d.platform} · {d.revoked ? 'Revoked' : d.online ? `Online (${d.transport})` : 'Offline'}
                    {d.lastHeartbeatAt ? ` · Last seen ${new Date(d.lastHeartbeatAt).toLocaleTimeString()}` : ''}
                  </div>
                </div>
                {!d.revoked && (
                  <button
                    type="button"
                    onClick={() => void handleRevoke(d.deviceId)}
                    disabled={busy === d.deviceId}
                    className="inline-flex items-center gap-1 rounded border border-red-500/30 px-2.5 py-1 text-[11.5px] text-red-300 hover:bg-red-950/30"
                  >
                    <Trash2 className="h-3 w-3" />
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {commands.length > 0 && (
          <div className="border-t border-white/[0.06] pt-3 space-y-1.5">
            <h4 className="text-[12px] font-medium text-[#C8C3D9]">Recent Device Commands</h4>
            <div className="max-h-44 space-y-1 overflow-y-auto pr-1 text-[11.5px]">
              {commands.map((c) => (
                <div key={c.commandId} className="flex items-center justify-between gap-2 rounded bg-black/35 px-2.5 py-1.5">
                  <span className="truncate font-mono text-[#E4E1EE]">{c.actionId}</span>
                  <span className="shrink-0 text-[#8B86A0]">{c.riskLevel} · <strong className="text-[#F4F3F8]">{c.state}</strong></span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Custom API Integrations */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0C0B12] p-5 space-y-4">
        <div>
          <h3 className="flex items-center gap-2 text-[14px] font-semibold text-[#F4F3F8]">
            <ShieldAlert className="h-4 w-4 text-violet-400" />
            Custom HTTPS API Integrations
          </h3>
          <p className="mt-0.5 text-[12px] text-[#8B86A0]">
            Add external REST APIs with encrypted credentials. Private, loopback, and metadata addresses are automatically blocked.
          </p>
        </div>

        <form onSubmit={handleAddCustomApi} className="grid gap-2 sm:grid-cols-4">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Service name"
            className="rounded-lg border border-white/[0.1] bg-black/50 px-3 py-2 text-[12px] text-white outline-none"
          />
          <input
            type="url"
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder="https://api.example.com"
            className="rounded-lg border border-white/[0.1] bg-black/50 px-3 py-2 text-[12px] font-mono text-white outline-none"
          />
          <select
            value={newScheme}
            onChange={(e) => setNewScheme(e.target.value as 'none' | 'bearer' | 'x-api-key')}
            className="rounded-lg border border-white/[0.1] bg-black/60 px-3 py-2 text-[12px] text-white outline-none"
          >
            <option value="bearer">Bearer Token</option>
            <option value="x-api-key">X-API-Key</option>
            <option value="none">No Auth</option>
          </select>
          <div className="flex gap-2">
            <input
              type="password"
              value={newKey}
              onChange={(e) => setNewKey(e.target.value)}
              placeholder="API key (optional)"
              className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-black/50 px-3 py-2 text-[12px] text-white outline-none"
            />
            <button
              type="submit"
              disabled={busy === 'custom_add' || !newName.trim() || !newUrl.trim()}
              className="shrink-0 rounded-lg bg-violet-600 px-3 py-2 text-[12px] font-medium text-white hover:bg-violet-500 disabled:opacity-50"
            >
              Add
            </button>
          </div>
        </form>

        {customApis.length > 0 && (
          <div className="space-y-1.5">
            {customApis.map((item) => (
              <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-black/35 px-3 py-2 text-[12px]">
                <div className="min-w-0">
                  <div className="font-medium text-[#F4F3F8]">{item.name}</div>
                  <div className="truncate font-mono text-[11px] text-[#8B86A0]">
                    {item.baseUrl}{item.hasApiKey ? ` · Key: ${item.maskedKey}` : ''}
                    {item.lastTestMessage ? ` · ${item.lastTestMessage}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleTestCustom(item.id)}
                    disabled={busy === `test_${item.id}`}
                    className="rounded border border-white/[0.12] px-2.5 py-1 text-[11px] text-[#E4E1EE] hover:bg-white/[0.06]"
                  >
                    Test
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteCustom(item.id)}
                    className="rounded border border-red-500/25 p-1 text-red-300 hover:bg-red-950/30"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Integration Activity Log */}
      <div className="rounded-xl border border-white/[0.08] bg-[#0C0B12] p-5 space-y-3">
        <h3 className="flex items-center gap-2 text-[14px] font-semibold text-[#F4F3F8]">
          <Activity className="h-4 w-4 text-violet-400" />
          Integration Activity Log
        </h3>
        {activity.length === 0 ? (
          <p className="text-[12px] text-[#8B86A0]">No integration activity recorded yet.</p>
        ) : (
          <div className="max-h-56 space-y-1.5 overflow-y-auto pr-1 text-[11.5px]">
            {activity.map((a) => (
              <div key={a.id} className="flex items-start justify-between gap-3 rounded-lg bg-black/35 px-3 py-2">
                <div className="min-w-0">
                  <span className="font-medium text-[#F4F3F8]">{a.service}</span>
                  <span className="mx-1.5 text-[#6E6A80]">·</span>
                  <span className="font-mono text-[#A1A1AA]">{a.action}</span>
                  <div className="text-[#8B86A0]">{a.summary}</div>
                </div>
                <span className={`shrink-0 text-[10.5px] font-medium ${a.status === 'ok' ? 'text-emerald-400' : a.status === 'blocked' ? 'text-red-300' : 'text-amber-300'}`}>
                  {a.status}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
