import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CloudDownload,
  CloudUpload,
  KeyRound,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  getCachedGoogleAccessToken,
  signInWithGoogle,
  auth,
} from '../../lib/firebase';
import {
  downloadEncryptedVaultFromDrive,
  uploadEncryptedVaultToDrive,
} from '../../services/googleDriveVaultClient';
import {
  clearCacheV2,
  clearLatencyV2,
  exportEncryptedVaultV2,
  fetchBrainsV2,
  fetchLatencyV2,
  fetchLogsV2,
  fetchVaultStatusV2,
  loadLastBrainInfo,
  restoreVaultV2,
  rotateVaultV2,
  triggerBrainDiscoveryV2,
  updateBrainV2,
  type AuditLogDto,
  type BrainSpecDto,
  type DiscoverySnapshotDto,
  type LatencySummaryDto,
} from '../../services/phase1Client';
import type { VaultStatusSummary } from '../../services/encryptedVault';
import type { JarvisSettings } from '../../types/jarvis';

// ---------------------------------------------------------------------------
// 1. Brains & Routing Tab
// ---------------------------------------------------------------------------
export const BrainsRoutingView: React.FC = () => {
  const [brains, setBrains] = useState<BrainSpecDto[]>([]);
  const [discovery, setDiscovery] = useState<DiscoverySnapshotDto | null>(null);
  const [loading, setLoading] = useState(true);
  const [discovering, setDiscovering] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftModel, setDraftModel] = useState('');
  const [draftTemp, setDraftTemp] = useState(0.3);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [usage, setUsage] = useState<{
    paidEscalationEnabled: boolean;
    spendCapUsd: number;
    usage: {
      totalRequests: number;
      freeRequests: number;
      localRequests: number;
      paidRequests: number;
      estimatedSpendUsd: number;
      requestsPerBrain: Record<string, number>;
    };
  } | null>(null);
  const lastBrain = loadLastBrainInfo();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [data, usageRes] = await Promise.all([
        fetchBrainsV2(),
        fetch('/api/v2/brains/usage'),
      ]);
      setBrains(data.brains);
      setDiscovery(data.discovery);
      if (usageRes.ok) {
        const u = await usageRes.json();
        setUsage(u.dashboard ?? null);
      }
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to load brains.' });
    } finally {
      setLoading(false);
    }
  }, []);

  const togglePaidPolicy = async () => {
    const next = !(usage?.paidEscalationEnabled ?? false);
    const res = await fetch('/api/v2/brains/paid-policy', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paidEscalationEnabled: next, spendCapUsd: next ? 5 : 0 }),
    });
    if (res.ok) {
      setNotice({
        ok: true,
        text: next ? 'Paid escalation explicitly enabled (cap $5).' : 'Strict $0 free-first budget enforced.',
      });
      await load();
    }
  };

  useEffect(() => {
    void load();
  }, [load]);

  const handleDiscover = async () => {
    setDiscovering(true);
    setNotice(null);
    try {
      const res = await triggerBrainDiscoveryV2();
      setDiscovery(res.discovery);
      await load();
      setNotice({
        ok: res.ok,
        text: res.ok
          ? `Verified ${res.discovery.freeModelCount} free ($0) OpenRouter models out of ${res.discovery.totalCatalogModels}.`
          : res.discovery.error || 'Discovery could not reach OpenRouter.',
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Discovery failed.' });
    } finally {
      setDiscovering(false);
    }
  };

  const handleSave = async (brain: BrainSpecDto) => {
    setSavingId(brain.id);
    setNotice(null);
    try {
      const updated = await updateBrainV2(brain.id, {
        primaryModel: draftModel.trim() || brain.primaryModel,
        temperature: draftTemp,
      });
      setBrains((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
      setEditingId(null);
      setNotice({ ok: true, text: `Updated ${updated.name}.` });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to save override.' });
    } finally {
      setSavingId(null);
    }
  };

  const toggleAllowPaid = async (brain: BrainSpecDto) => {
    setSavingId(brain.id);
    try {
      const updated = await updateBrainV2(brain.id, { allowPaid: !brain.allowPaid });
      setBrains((prev) => prev.map((b) => (b.id === updated.id ? updated : b)));
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <h2 className="text-[16px] font-medium text-[#F2F2F5]">Brains &amp; Routing</h2>
          <p className="mt-1 text-[12px] text-[#8B8B96]">
            One persona backed by 22 specialized brains + 2 extras. Default spend cap is $0/month.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleDiscover()}
          disabled={discovering}
          className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-[12px] font-medium text-[#F2F2F5] transition hover:bg-white/[0.08] disabled:opacity-50"
        >
          {discovering ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
          Verify $0 Models Now
        </button>
      </div>

      {/* Last Brain That Answered (Settings-only visibility) */}
      <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
        <div className="text-[11px] font-medium uppercase tracking-wider text-[#8B8B96]">
          Last Request Attribution (Settings Only)
        </div>
        {lastBrain ? (
          <div className="mt-2 grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-4">
            <div>
              <span className="text-[#8B8B96]">Brain:</span>{' '}
              <span className="font-medium text-[#F2F2F5]">{lastBrain.brainName || lastBrain.brain}</span>
            </div>
            <div>
              <span className="text-[#8B8B96]">Task:</span>{' '}
              <span className="text-[#F2F2F5]">{lastBrain.task}</span>
            </div>
            <div>
              <span className="text-[#8B8B96]">Route / TTFT:</span>{' '}
              <span className="text-[#F2F2F5]">
                {lastBrain.routeMs.toFixed(1)}ms / {lastBrain.firstTokenMs?.toFixed(0) ?? '—'}ms
              </span>
            </div>
            <div>
              <span className="text-[#8B8B96]">Path:</span>{' '}
              <span className="text-[#F2F2F5]">
                {lastBrain.fastPath ? 'Fast path' : lastBrain.cacheHit ? 'Cache hit' : lastBrain.model || 'Stream'}
              </span>
            </div>
          </div>
        ) : (
          <p className="mt-1.5 text-[12px] text-[#6E6E78]">Send a message on Home to inspect which brain answered.</p>
        )}
      </div>

      {/* Phase 3.5 Free-First Usage Dashboard */}
      {usage && (
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#8B8B96]">
              Usage Dashboard &amp; $0 Free-First Policy
            </div>
            <button
              type="button"
              onClick={() => void togglePaidPolicy()}
              className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                usage.paidEscalationEnabled
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              }`}
            >
              {usage.paidEscalationEnabled
                ? `Paid escalation ON ($${usage.spendCapUsd} cap)`
                : 'Paid escalation OFF ($0 budget)'}
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3 text-[12px] sm:grid-cols-5">
            <div>
              <span className="block text-[10px] uppercase text-[#6E6E78]">Total</span>
              <span className="text-[15px] font-medium text-[#F2F2F5]">{usage.usage.totalRequests}</span>
            </div>
            <div>
              <span className="block text-[10px] uppercase text-[#6E6E78]">Free</span>
              <span className="text-[15px] font-medium text-emerald-400">{usage.usage.freeRequests}</span>
            </div>
            <div>
              <span className="block text-[10px] uppercase text-[#6E6E78]">Local</span>
              <span className="text-[15px] font-medium text-sky-300">{usage.usage.localRequests}</span>
            </div>
            <div>
              <span className="block text-[10px] uppercase text-[#6E6E78]">Paid</span>
              <span className="text-[15px] font-medium text-amber-300">{usage.usage.paidRequests}</span>
            </div>
            <div>
              <span className="block text-[10px] uppercase text-[#6E6E78]">Est. Spend</span>
              <span className="text-[15px] font-medium text-[#F2F2F5]">${usage.usage.estimatedSpendUsd.toFixed(4)}</span>
            </div>
          </div>
        </div>
      )}

      {/* Discovery summary */}
      {discovery && (
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[12px] text-[#8B8B96]">
          <span>
            Free models verified: <strong className="text-[#F2F2F5]">{discovery.freeModelCount}</strong>
          </span>
          <span>
            Last checked:{' '}
            <strong className="text-[#F2F2F5]">
              {discovery.lastCheckedAt ? new Date(discovery.lastCheckedAt).toLocaleString() : 'Not yet checked'}
            </strong>
          </span>
          <span>
            Spend cap: <strong className="text-emerald-400">${discovery.spendCapUsd}</strong>
          </span>
        </div>
      )}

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

      {loading ? (
        <div className="flex items-center gap-2 py-8 text-[13px] text-[#8B8B96]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading 22 brains…
        </div>
      ) : (
        <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#0B0B10]/60">
          {brains.map((brain) => {
            const isEditing = editingId === brain.id;
            return (
              <div key={brain.id} className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] font-mono text-[#6E6E78]">
                        {brain.isExtra ? 'EX' : String(brain.index).padStart(2, '0')}
                      </span>
                      <span className="text-[13px] font-medium text-[#F2F2F5]">{brain.name}</span>
                      {brain.localOnly && (
                        <span className="text-[10px] font-medium uppercase tracking-wide text-amber-300">
                          Local only
                        </span>
                      )}
                      {!brain.phase1Active && (
                        <span className="text-[10px] font-medium uppercase tracking-wide text-[#6E6E78]">
                          Stub
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-[12px] text-[#8B8B96]">{brain.role}</p>
                    <div className="mt-1.5 font-mono text-[11px] text-[#B4B4BE]">
                      Primary: {brain.primaryModel}
                    </div>
                    {brain.fallbackModels.length > 0 && (
                      <div className="mt-0.5 font-mono text-[10px] text-[#6E6E78]">
                        Fallbacks: {brain.fallbackModels.join(' → ')}
                      </div>
                    )}
                    {brain.dataPolicyNote && (
                      <div className="mt-1 text-[10px] text-[#6E6E78]">{brain.dataPolicyNote}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-2">
                    {!brain.localOnly && (
                      <button
                        type="button"
                        disabled={savingId === brain.id}
                        onClick={() => void toggleAllowPaid(brain)}
                        className={`rounded-md border px-2.5 py-1 text-[11px] transition ${
                          brain.allowPaid
                            ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                            : 'border-white/[0.08] bg-white/[0.03] text-[#8B8B96] hover:text-[#F2F2F5]'
                        }`}
                      >
                        {brain.allowPaid ? 'Paid allowed' : '$0 only'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        if (isEditing) {
                          setEditingId(null);
                        } else {
                          setEditingId(brain.id);
                          setDraftModel(brain.primaryModel);
                          setDraftTemp(brain.temperature);
                        }
                      }}
                      className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 text-[11px] text-[#D4D4DC] hover:bg-white/[0.08]"
                    >
                      {isEditing ? 'Cancel' : 'Override'}
                    </button>
                  </div>
                </div>

                {isEditing && (
                  <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-white/[0.06] pt-3">
                    <label className="min-w-[220px] flex-1">
                      <span className="block text-[11px] text-[#8B8B96]">Primary model ID</span>
                      <input
                        type="text"
                        value={draftModel}
                        onChange={(e) => setDraftModel(e.target.value)}
                        className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 font-mono text-[12px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]"
                      />
                    </label>
                    <label className="w-28">
                      <span className="block text-[11px] text-[#8B8B96]">Temperature</span>
                      <input
                        type="number"
                        step="0.05"
                        min="0"
                        max="2"
                        value={draftTemp}
                        onChange={(e) => setDraftTemp(Number(e.target.value))}
                        className="mt-1 w-full rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 text-[12px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={savingId === brain.id}
                      onClick={() => void handleSave(brain)}
                      className="rounded-lg bg-[var(--jarvis-accent)] px-3.5 py-1.5 text-[12px] font-medium text-white hover:opacity-90 disabled:opacity-50"
                    >
                      {savingId === brain.id ? 'Saving…' : 'Save'}
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 2. Keys & Vault Tab (status only, never display raw keys)
// ---------------------------------------------------------------------------
export const KeysVaultView: React.FC<{
  onOpenSetupWizard: () => void;
  onCredentialsChanged?: () => void;
}> = ({ onOpenSetupWizard, onCredentialsChanged }) => {
  const [status, setStatus] = useState<VaultStatusSummary | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [newOrKey, setNewOrKey] = useState('');
  const [newNeonUrl, setNewNeonUrl] = useState('');
  const [oneTimePhrase, setOneTimePhrase] = useState<string | null>(null);
  const [restorePhrase, setRestorePhrase] = useState('');
  const [userEmail, setUserEmail] = useState<string | null>(() => auth.currentUser?.email ?? null);

  const load = useCallback(async () => {
    try {
      const s = await fetchVaultStatusV2();
      setStatus(s);
    } catch {
      // Ignore
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRotate = async () => {
    setBusy(true);
    setNotice(null);
    setOneTimePhrase(null);
    try {
      const res = await rotateVaultV2({
        openRouterApiKey: newOrKey.trim() || undefined,
        neonDatabaseUrl: newNeonUrl.trim() || undefined,
      });
      setStatus(res.vault);
      setOneTimePhrase(res.recoveryPhrase);
      setNewOrKey('');
      setNewNeonUrl('');
      onCredentialsChanged?.();
      setNotice({ ok: true, text: 'Master key rotated. Save the new one-time recovery phrase below.' });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Rotation failed.' });
    } finally {
      setBusy(false);
    }
  };

  const ensureGoogleToken = async (): Promise<string> => {
    const existing = getCachedGoogleAccessToken();
    if (existing) return existing;
    const cred = await signInWithGoogle();
    setUserEmail(cred.user.email ?? null);
    const next = getCachedGoogleAccessToken();
    if (!next) throw new Error('Google sign-in succeeded without a Drive appDataFolder access token.');
    return next;
  };

  const handleUploadDrive = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const token = await ensureGoogleToken();
      const bundle = await exportEncryptedVaultV2();
      await uploadEncryptedVaultToDrive(token, bundle);
      setNotice({ ok: true, text: 'Encrypted vault synced to Google Drive appDataFolder.' });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Drive sync failed.' });
    } finally {
      setBusy(false);
    }
  };

  const handleRestoreFromDrive = async () => {
    if (!restorePhrase.trim()) {
      setNotice({ ok: false, text: 'Enter your 12-word recovery phrase first.' });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const token = await ensureGoogleToken();
      const bundle = await downloadEncryptedVaultFromDrive(token);
      if (!bundle) {
        throw new Error('No encrypted vault backup found in Drive appDataFolder.');
      }
      const nextStatus = await restoreVaultV2({
        recoveryPhrase: restorePhrase.trim(),
        encryptedBundle: bundle,
      });
      setStatus(nextStatus);
      setRestorePhrase('');
      onCredentialsChanged?.();
      setNotice({ ok: true, text: 'Encrypted vault restored from Google Drive and unlocked.' });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Drive restore failed.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <h2 className="text-[16px] font-medium text-[#F2F2F5]">Keys &amp; Encrypted Vault</h2>
          <p className="mt-1 text-[12px] text-[#8B8B96]">
            Secrets are encrypted on-device with AES-256-GCM before Drive appDataFolder upload. Raw keys are never displayed or logged.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenSetupWizard}
          className="rounded-lg border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-[12px] font-medium text-[#F2F2F5] hover:bg-white/[0.08]"
        >
          Open 3-Step Setup Wizard
        </button>
      </div>

      {/* Status grid (status only — zero raw keys) */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">OpenRouter API Key</div>
          <div className={`mt-1.5 text-[14px] font-medium ${status?.hasOpenRouterKey ? 'text-emerald-400' : 'text-amber-300'}`}>
            {status?.hasOpenRouterKey ? 'Configured (hidden)' : 'Not configured'}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Neon Database URL</div>
          <div className={`mt-1.5 text-[14px] font-medium ${status?.hasNeonUrl ? 'text-emerald-400' : 'text-[#A1A1AA]'}`}>
            {status?.hasNeonUrl ? 'Configured (hidden)' : 'Optional / SQLite local mode'}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Vault Encryption</div>
          <div className="mt-1.5 flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            {status?.cipher ?? 'AES-256-GCM'} · v{status?.version ?? 0}
            {status?.keyFingerprint ? <span className="font-mono text-[11px] text-[#8B8B96]">({status.keyFingerprint})</span> : null}
          </div>
        </div>
        <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
          <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Google Drive AppData</div>
          <div className="mt-1.5 text-[13px] font-medium text-[#F2F2F5]">
            {userEmail ? userEmail : 'Not signed in'}
          </div>
        </div>
      </div>

      {notice && (
        <div
          className={`flex items-center gap-2 rounded-lg border px-3.5 py-2.5 text-[12px] ${
            notice.ok
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          {notice.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
          <span>{notice.text}</span>
        </div>
      )}

      {oneTimePhrase && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-amber-200">
              One-Time Recovery Phrase (shown once — save safely)
            </span>
            <button
              type="button"
              onClick={() => setOneTimePhrase(null)}
              className="text-[11px] text-amber-200 underline hover:text-white"
            >
              Hide
            </button>
          </div>
          <p className="mt-2 select-all rounded-lg bg-black/50 p-3 font-mono text-[13px] tracking-wide text-amber-100">
            {oneTimePhrase}
          </p>
        </div>
      )}

      {/* Rotate Key */}
      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
        <div className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
          <KeyRound className="h-4 w-4 text-[var(--jarvis-accent-soft)]" />
          Rotate Vault Master Key / Update Secrets
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <input
            type="password"
            placeholder="New OpenRouter API key (leave blank to keep)"
            value={newOrKey}
            onChange={(e) => setNewOrKey(e.target.value)}
            autoComplete="off"
            className="rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]"
          />
          <input
            type="password"
            placeholder="New Neon connection string (leave blank to keep)"
            value={newNeonUrl}
            onChange={(e) => setNewNeonUrl(e.target.value)}
            autoComplete="off"
            className="rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-2 text-[12px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]"
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRotate()}
            className="inline-flex items-center gap-2 rounded-lg bg-[var(--jarvis-accent)] px-3.5 py-2 text-[12px] font-medium text-white hover:opacity-90 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Rotate Master Key
          </button>
          <button
            type="button"
            disabled={busy || !status?.initialized}
            onClick={() => void handleUploadDrive()}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-[12px] font-medium text-[#F2F2F5] hover:bg-white/[0.08] disabled:opacity-50"
          >
            <CloudUpload className="h-3.5 w-3.5" /> Sync Encrypted Vault to Drive
          </button>
        </div>
      </div>

      {/* Restore from Google Drive + Recovery Phrase */}
      <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-4 space-y-3">
        <div className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
          <CloudDownload className="h-4 w-4 text-[var(--jarvis-accent-soft)]" />
          Restore From Google Drive
        </div>
        <p className="text-[12px] text-[#8B8B96]">
          On a fresh install, sign in with Google to download the encrypted vault and unlock it using your 12-word recovery phrase. Cross-device push approval is stubbed for a future desktop daemon release.
        </p>
        <input
          type="text"
          placeholder="Enter your 12-word recovery phrase"
          value={restorePhrase}
          onChange={(e) => setRestorePhrase(e.target.value)}
          className="w-full rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-2 font-mono text-[12px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]"
        />
        <button
          type="button"
          disabled={busy || !restorePhrase.trim()}
          onClick={() => void handleRestoreFromDrive()}
          className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-[12px] font-medium text-[#F2F2F5] hover:bg-white/[0.08] disabled:opacity-50"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudDownload className="h-3.5 w-3.5" />}
          Download &amp; Restore Vault
        </button>
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 3. Performance Mode Tab (Turbo / Balanced / Battery)
// ---------------------------------------------------------------------------
export const PerformanceModeView: React.FC<{
  settings: JarvisSettings;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
}> = ({ settings, onUpdateSettings }) => {
  const currentMode: 'turbo' | 'balanced' | 'battery' =
    settings.particleQuality === 'ultra' || settings.particleQuality === 'high'
      ? 'turbo'
      : settings.particleQuality === 'low' || settings.sphereAppearance.performanceMode
        ? 'battery'
        : 'balanced';

  const applyMode = (mode: 'turbo' | 'balanced' | 'battery') => {
    if (mode === 'turbo') {
      onUpdateSettings({
        particleQuality: 'high',
        animationSpeed: 1.1,
        reducedMotion: false,
        sphereAppearance: { ...settings.sphereAppearance, performanceMode: false, particleDensity: 1.15 },
      });
    } else if (mode === 'balanced') {
      onUpdateSettings({
        particleQuality: 'balanced',
        animationSpeed: 1.0,
        reducedMotion: false,
        sphereAppearance: { ...settings.sphereAppearance, performanceMode: false, particleDensity: 1.0 },
      });
    } else {
      onUpdateSettings({
        particleQuality: 'low',
        animationSpeed: 0.72,
        reducedMotion: true,
        sphereAppearance: { ...settings.sphereAppearance, performanceMode: true, particleDensity: 0.65 },
      });
    }
  };

  const options: Array<{ key: 'turbo' | 'balanced' | 'battery'; title: string; detail: string }> = [
    { key: 'turbo', title: 'Turbo', detail: 'High adaptive particle count, full glow & silky 60 FPS motion for plugged-in GPUs.' },
    { key: 'balanced', title: 'Balanced', detail: 'Adaptive particle budget balancing visual clarity and low CPU/GPU overhead.' },
    { key: 'battery', title: 'Battery', detail: 'Reduced particle count, softer glow, and lighter frame pacing to extend battery life.' },
  ];

  return (
    <div className="space-y-6">
      <div className="border-b border-white/[0.07] pb-5">
        <h2 className="text-[16px] font-medium text-[#F2F2F5]">Performance Mode</h2>
        <p className="mt-1 text-[12px] text-[#8B8B96]">
          Adaptive GPU scaling keeps the Three.js particle sphere at a smooth 60 FPS without blocking AI streaming.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {options.map((opt) => {
          const active = currentMode === opt.key;
          return (
            <button
              key={opt.key}
              type="button"
              onClick={() => applyMode(opt.key)}
              className={`rounded-xl border p-4 text-left transition ${
                active
                  ? 'border-[var(--jarvis-accent)] bg-[var(--jarvis-accent-tint)]'
                  : 'border-white/[0.08] bg-white/[0.02] hover:bg-white/[0.05]'
              }`}
            >
              <div className="text-[14px] font-medium text-[#F2F2F5]">{opt.title}</div>
              <p className="mt-1.5 text-[12px] text-[#8B8B96]">{opt.detail}</p>
            </button>
          );
        })}
      </div>
    </div>
  );
};

// ---------------------------------------------------------------------------
// 4. Latency Profiler Tab
// ---------------------------------------------------------------------------
export const LatencyProfilerView: React.FC = () => {
  const [summary, setSummary] = useState<LatencySummaryDto | null>(null);
  const [cacheStats, setCacheStats] = useState<{ memoryEntries: number; sqliteEntries: number }>({
    memoryEntries: 0,
    sqliteEntries: 0,
  });
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchLatencyV2(40);
      setSummary(res.summary);
      setCacheStats(res.cache);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleReset = async () => {
    await clearLatencyV2();
    await load();
  };

  const handleClearCache = async () => {
    await clearCacheV2();
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <h2 className="text-[16px] font-medium text-[#F2F2F5]">Latency Profiler</h2>
          <p className="mt-1 text-[12px] text-[#8B8B96]">
            Per-stage timing (route, first token, total) logged for every request.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:bg-white/[0.08]"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleClearCache()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:bg-white/[0.08]"
          >
            Clear Cache ({cacheStats.sqliteEntries})
          </button>
          <button
            type="button"
            onClick={() => void handleReset()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-[12px] text-rose-300 hover:bg-rose-500/10"
          >
            <Trash2 className="h-3.5 w-3.5" /> Reset
          </button>
        </div>
      </div>

      {loading && !summary ? (
        <div className="flex items-center gap-2 py-8 text-[13px] text-[#8B8B96]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading metrics…
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5">
              <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Avg Route</div>
              <div className="mt-1 text-[18px] font-medium text-[#F2F2F5]">{summary?.avgRouteMs ?? 0} ms</div>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5">
              <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Avg First Token</div>
              <div className="mt-1 text-[18px] font-medium text-[#F2F2F5]">{summary?.avgFirstTokenMs ?? 0} ms</div>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5">
              <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Avg Total</div>
              <div className="mt-1 text-[18px] font-medium text-[#F2F2F5]">{summary?.avgTotalMs ?? 0} ms</div>
            </div>
            <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-3.5">
              <div className="text-[11px] uppercase tracking-wider text-[#8B8B96]">Slowest Stage</div>
              <div className="mt-1 text-[16px] font-medium text-amber-300">
                {summary?.slowestStage === 'none' ? '—' : `${summary?.slowestStage} (${summary?.slowestStageAvgMs} ms)`}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-x-6 gap-y-1 text-[12px] text-[#8B8B96]">
            <span>Requests: <strong className="text-[#F2F2F5]">{summary?.totalRequests ?? 0}</strong></span>
            <span>p95 TTFT: <strong className="text-[#F2F2F5]">{summary?.p95FirstTokenMs ?? 0} ms</strong></span>
            <span>Cache hit rate: <strong className="text-[#F2F2F5]">{summary?.cacheHitRate ?? 0}%</strong></span>
            <span>Fast path: <strong className="text-[#F2F2F5]">{summary?.fastPathCount ?? 0}</strong></span>
            <span>Memory / SQLite cache: <strong className="text-[#F2F2F5]">{cacheStats.memoryEntries} / {cacheStats.sqliteEntries}</strong></span>
          </div>

          <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#0B0B10]/60">
            <table className="w-full text-left text-[12px]">
              <thead className="border-b border-white/[0.07] text-[10px] uppercase tracking-wider text-[#8B8B96]">
                <tr>
                  <th className="px-3.5 py-2.5">Task</th>
                  <th className="px-3.5 py-2.5">Brain</th>
                  <th className="px-3.5 py-2.5">Route</th>
                  <th className="px-3.5 py-2.5">TTFT</th>
                  <th className="px-3.5 py-2.5">Total</th>
                  <th className="px-3.5 py-2.5">Source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05] text-[#D4D4DC]">
                {(summary?.recent ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-3.5 py-6 text-center text-[#6E6E78]">
                      No requests recorded yet. Send a message on Home to capture timings.
                    </td>
                  </tr>
                ) : (
                  (summary?.recent ?? []).map((row) => (
                    <tr key={row.id}>
                      <td className="px-3.5 py-2">{row.task}</td>
                      <td className="px-3.5 py-2 font-mono text-[11px]">{row.brain}</td>
                      <td className="px-3.5 py-2">{row.routeMs} ms</td>
                      <td className="px-3.5 py-2">{row.firstTokenMs} ms</td>
                      <td className="px-3.5 py-2">{row.totalMs} ms</td>
                      <td className="px-3.5 py-2 text-[11px] text-[#8B8B96]">
                        {row.error
                          ? 'error'
                          : row.fastPath
                            ? 'fast-path'
                            : row.cacheHit
                              ? `cache:${row.cacheSource}`
                              : row.fallbackUsed
                                ? 'fallback'
                                : 'stream'}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};

// ---------------------------------------------------------------------------
// 5. Logs Tab (structured, zero secrets)
// ---------------------------------------------------------------------------
export const AuditLogsView: React.FC = () => {
  const [logs, setLogs] = useState<AuditLogDto[]>([]);
  const [category, setCategory] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await fetchLogsV2(120, category || undefined);
      setLogs(data);
    } finally {
      setLoading(false);
    }
  }, [category]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-5">
        <div>
          <h2 className="text-[16px] font-medium text-[#F2F2F5]">Logs</h2>
          <p className="mt-1 text-[12px] text-[#8B8B96]">
            Structured routing, discovery, vault, and safety logs. Secrets are automatically redacted.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="rounded-lg border border-white/[0.1] bg-[#0B0B10] px-3 py-1.5 text-[12px] text-[#F2F2F5] outline-none"
          >
            <option value="">All categories</option>
            <option value="route">route</option>
            <option value="stream">stream</option>
            <option value="discovery">discovery</option>
            <option value="vault">vault</option>
            <option value="cache">cache</option>
            <option value="safety">safety</option>
          </select>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3 py-1.5 text-[12px] text-[#F2F2F5] hover:bg-white/[0.08]"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
        </div>
      </div>

      {loading && logs.length === 0 ? (
        <div className="flex items-center gap-2 py-8 text-[13px] text-[#8B8B96]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading logs…
        </div>
      ) : (
        <div className="divide-y divide-white/[0.05] rounded-xl border border-white/[0.08] bg-[#0B0B10]/60 font-mono text-[11px]">
          {logs.length === 0 ? (
            <div className="px-4 py-8 text-center text-[#6E6E78]">No audit events recorded yet.</div>
          ) : (
            logs.map((entry) => (
              <div key={entry.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-2.5">
                <span className="text-[#6E6E78]">{new Date(entry.timestamp).toLocaleTimeString()}</span>
                <span
                  className={
                    entry.level === 'error'
                      ? 'text-rose-400'
                      : entry.level === 'warn'
                        ? 'text-amber-300'
                        : 'text-emerald-400'
                  }
                >
                  {entry.level.toUpperCase()}
                </span>
                <span className="text-[var(--jarvis-accent-soft)]">[{entry.category}]</span>
                <span className="flex-1 text-[#D4D4DC]">{entry.message}</span>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
