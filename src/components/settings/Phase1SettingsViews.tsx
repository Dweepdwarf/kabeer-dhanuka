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
// 1. AI (Single Model & 22 Specialist Brains)
// ---------------------------------------------------------------------------
export const BrainsRoutingView: React.FC<{ onOpenSecurityTab?: () => void }> = ({
  onOpenSecurityTab,
}) => {
  const [brains, setBrains] = useState<BrainSpecDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [testingHealth, setTestingHealth] = useState(false);
  const [modelHealth, setModelHealth] = useState<{
    configured?: boolean;
    modelId?: string;
    provider?: string;
    source?: string;
    endpoint?: string;
    status?: string;
  } | null>(null);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const lastBrain = loadLastBrainInfo();

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [data, healthRes, credRes] = await Promise.all([
        fetchBrainsV2(),
        fetch('/api/v2/model/health').catch(() => null),
        fetch('/api/credentials').catch(() => null),
      ]);
      setBrains(data.brains);
      const hJson = healthRes && healthRes.ok ? await healthRes.json().catch(() => null) : null;
      const cJson = credRes && credRes.ok ? await credRes.json().catch(() => null) : null;
      const orStatus = cJson?.providers?.openrouter;
      setModelHealth({
        configured: Boolean(orStatus?.configured),
        source: orStatus?.source ?? 'none',
        modelId: hJson?.health?.modelId || 'nvidia/nemotron-3.5-super-vl:free',
        provider: 'openrouter',
        endpoint: hJson?.health?.endpoint,
        status: hJson?.health?.status,
      });
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'Failed to load AI status.' });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTestOpenRouter = async () => {
    setTestingHealth(true);
    setNotice(null);
    try {
      const res = await fetch('/api/credentials/openrouter/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'OpenRouter verification failed.');
      }
      setNotice({ ok: true, text: json.message || 'OpenRouter connection verified.' });
      await load();
    } catch (err) {
      setNotice({ ok: false, text: err instanceof Error ? err.message : 'OpenRouter test failed.' });
    } finally {
      setTestingHealth(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <h2 className="text-[16px] font-medium text-[#F2F2F5]">AI</h2>
          <p className="mt-1 text-[12px] text-[#8B8B96]">
            Single central intelligence powered by NVIDIA Nemotron 3.5 Super VL through OpenRouter across all 22 specialist brains.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleTestOpenRouter()}
            disabled={testingHealth}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.04] px-3.5 py-2 text-[12px] font-medium text-[#F2F2F5] transition hover:bg-white/[0.08] disabled:opacity-50"
          >
            {testingHealth ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Test OpenRouter
          </button>
          {onOpenSecurityTab && (
            <button
              type="button"
              onClick={onOpenSecurityTab}
              className="rounded-lg border border-[var(--jarvis-accent)]/40 bg-[var(--jarvis-accent-tint)] px-3.5 py-2 text-[12px] font-medium text-[#F2F2F5] hover:opacity-90"
            >
              Manage API Keys
            </button>
          )}
        </div>
      </div>

      {/* Central Model & Provider Status */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-white/[0.08] bg-white/[0.025] p-4 sm:grid-cols-3">
        <div>
          <div className="text-[10px] font-medium uppercase tracking-wider text-[#8B8B96]">Central Model (Locked)</div>
          <div className="mt-1 font-mono text-[12px] text-[#F2F2F5]">
            {modelHealth?.modelId || 'nvidia/nemotron-3.5-super-vl:free'}
          </div>
        </div>
        <div>
          <div className="text-[10px] font-medium uppercase tracking-wider text-[#8B8B96]">Provider</div>
          <div className="mt-1 text-[13px] font-medium text-[#F2F2F5]">OpenRouter</div>
        </div>
        <div>
          <div className="text-[10px] font-medium uppercase tracking-wider text-[#8B8B96]">Connection Status</div>
          <div
            className={`mt-1 text-[13px] font-medium ${
              modelHealth?.configured ? 'text-emerald-400' : 'text-amber-300'
            }`}
          >
            {modelHealth?.configured
              ? `Configured (${modelHealth.source ?? 'vault'})`
              : 'Not configured'}
          </div>
        </div>
      </div>

      {/* Last Brain That Answered */}
      <div className="rounded-xl border border-white/[0.08] bg-white/[0.025] p-4">
        <div className="text-[11px] font-medium uppercase tracking-wider text-[#8B8B96]">
          Last Request Attribution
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
              <span className="text-[#8B8B96]">Model:</span>{' '}
              <span className="font-mono text-[11px] text-[#F2F2F5]">
                {lastBrain.fastPath ? 'Fast path' : lastBrain.cacheHit ? 'Cache hit' : lastBrain.model || 'nvidia/nemotron-3.5-super-vl:free'}
              </span>
            </div>
          </div>
        ) : (
          <p className="mt-1.5 text-[12px] text-[#6E6E78]">Send a message on Home to inspect which specialist brain answered.</p>
        )}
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

      {/* 22 Specialist Brains List */}
      <div className="space-y-2">
        <div className="text-[12px] font-medium text-[#D4D4DC]">
          Specialist Brains ({brains.length}) — Shared Single Model
        </div>
        {loading ? (
          <div className="flex items-center gap-2 py-8 text-[13px] text-[#8B8B96]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading specialist brains…
          </div>
        ) : (
          <div className="divide-y divide-white/[0.06] rounded-xl border border-white/[0.08] bg-[#0B0B10]/60">
            {brains.map((brain) => (
              <div key={brain.id} className="flex flex-wrap items-start justify-between gap-3 p-3.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-[11px] font-mono text-[#6E6E78]">
                      {brain.isExtra ? 'EX' : String(brain.index).padStart(2, '0')}
                    </span>
                    <span className="text-[13px] font-medium text-[#F2F2F5]">{brain.name}</span>
                    {brain.localOnly && (
                      <span className="text-[10px] font-medium uppercase tracking-wide text-sky-300">
                        Tool / Local
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[12px] text-[#8B8B96]">{brain.role}</p>
                </div>
                <span className="font-mono text-[10px] text-[#8B8B96]">
                  {brain.localOnly ? 'Connected service/tool' : brain.primaryModel}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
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
