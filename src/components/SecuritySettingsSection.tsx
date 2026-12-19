import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  HardDrive,
  Loader2,
  Lock,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  deleteAllCredentials,
  exportNonSecretConfigApi,
  fetchCredentialsOverview,
  fetchDatabaseStatus,
  type CredentialsOverview,
  type DatabaseStatusResponse,
} from '../services/aiClient';

interface SecuritySettingsSectionProps {
  onCredentialsChanged?: () => void;
}

export const SecuritySettingsSection: React.FC<SecuritySettingsSectionProps> = ({
  onCredentialsChanged,
}) => {
  const [overview, setOverview] = useState<CredentialsOverview | null>(null);
  const [dbStatus, setDbStatus] = useState<DatabaseStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [confirmClear, setConfirmClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [creds, db] = await Promise.all([
        fetchCredentialsOverview(),
        fetchDatabaseStatus().catch(() => null),
      ]);
      setOverview(creds);
      if (db) setDbStatus(db);
    } catch (err) {
      setMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Unable to load security status.',
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleExportConfig = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const data = await exportNonSecretConfigApi();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `jarvis-config-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setMessage({
        ok: true,
        text: 'Exported configuration JSON (model & voice preferences only — zero API keys or database URLs).',
      });
    } catch (err) {
      setMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to export configuration.',
      });
    } finally {
      setBusy(false);
    }
  };

  const handleClearAllCredentials = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const res = await deleteAllCredentials();
      setConfirmClear(false);
      await loadData();
      onCredentialsChanged?.();
      setMessage({
        ok: true,
        text:
          res.removed.length > 0
            ? `Deleted ${res.removed.length} stored credential(s) from the encrypted vault. Your local memories, conversations, and projects remain intact.`
            : 'No vaulted credentials were stored for this workspace.',
      });
    } catch (err) {
      setMessage({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to clear credentials.',
      });
    } finally {
      setBusy(false);
    }
  };

  if (loading && !overview) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-12 text-[13px] text-[#8B8B96]">
        <Loader2 className="h-4 w-4 animate-spin text-[#A78BFA]" />
        <span>Loading Security Centre…</span>
      </div>
    );
  }

  const providerRows = [
    { label: 'OpenRouter API key', status: overview?.providers.openrouter },
    { label: 'ElevenLabs API key', status: overview?.providers.elevenlabs },
    { label: 'Personal Neon PostgreSQL URL', status: overview?.providers.neon },
  ];

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#14141B] text-[#A78BFA]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-[15px] font-medium text-[#F2F2F5]">
              Credential Storage &amp; Vault Security
            </h2>
            <p className="mt-1 max-w-[65ch] text-[12px] leading-relaxed text-[#8B8B96]">
              Personal API keys and database URLs are managed inside JARVIS and encrypted server-side. Complete secrets are never sent to the browser, stored in localStorage, written to logs, or included in exports.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-[12px]">
          <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4">
            <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">
              Active vault
            </div>
            <div className="mt-1 font-medium text-[#F2F2F5]">
              {overview?.storage.encryption ?? 'AES-256-GCM'}
            </div>
            <div className="mt-0.5 text-[11px] text-[#8B8B96]">
              {overview?.storage.mode ?? 'Encrypted server-side vault'}
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4">
            <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">
              Encryption key source
            </div>
            <div className="mt-1 font-mono text-[12px] text-[#F2F2F5]">
              {overview?.storage.keySource ?? 'managed'}
            </div>
            <div className="mt-0.5 text-[11px] text-[#8B8B96]">
              Scope: {overview?.scope === 'user' ? 'Signed-in Google account' : 'Local workspace'}
            </div>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4">
            <div className="text-[11px] uppercase tracking-[0.06em] text-[#6E6E7A]">
              Native desktop target
            </div>
            <div className="mt-1 font-medium text-[#F2F2F5]">
              {overview?.storage.desktopTarget ?? 'Windows Credential Manager / DPAPI'}
            </div>
            <div className="mt-0.5 text-[11px] text-[#8B8B96]">
              Requires Tauri/Electron wrapper
            </div>
          </div>
        </div>

        {/* Masked provider summary */}
        <div className="rounded-xl border border-white/[0.06] bg-[#08080B] divide-y divide-white/[0.05]">
          {providerRows.map((row) => (
            <div
              key={row.label}
              className="flex flex-col gap-1.5 px-4 py-3 sm:flex-row sm:items-center sm:justify-between text-[12px]"
            >
              <div className="flex items-center gap-2 text-[#E4E4EA]">
                <Lock className="h-3.5 w-3.5 text-[#6E6E7A]" />
                <span>{row.label}</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                {row.status?.configured ? (
                  <>
                    <span className="text-[#C4C4CE]">{row.status.maskedKey ?? '••••••'}</span>
                    <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-sans text-[10px] font-medium text-emerald-300">
                      {row.status.source === 'env' ? 'Server env' : 'Encrypted vault'}
                    </span>
                  </>
                ) : (
                  <span className="font-sans text-[#6E6E7A]">Not stored</span>
                )}
              </div>
            </div>
          ))}
        </div>

        {message && (
          <div
            className={`flex items-start gap-2 rounded-xl border px-3.5 py-2.5 text-[12px] ${
              message.ok
                ? 'border-emerald-500/25 bg-emerald-950/20 text-emerald-200'
                : 'border-red-500/25 bg-red-950/20 text-red-200'
            }`}
          >
            {message.ok ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            <span>{message.text}</span>
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-3 border-t border-white/[0.06] pt-4">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleExportConfig()}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-[#14141B] px-4 py-2 text-[12px] font-medium text-[#F2F2F5] hover:border-white/[0.25] disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Export config (no secrets)
          </button>

          {!confirmClear ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirmClear(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-950/20 px-4 py-2 text-[12px] font-medium text-red-200 hover:bg-red-950/40 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete all stored credentials
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-red-500/35 bg-red-950/30 px-3 py-2 text-[12px]">
              <span className="text-red-200">Remove all vaulted keys &amp; Neon URL?</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleClearAllCredentials()}
                className="rounded-md bg-red-500 px-3 py-1 text-[11px] font-medium text-white hover:bg-red-400 disabled:opacity-40"
              >
                {busy ? 'Deleting…' : 'Confirm delete'}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setConfirmClear(false)}
                className="rounded-md border border-white/[0.15] px-2.5 py-1 text-[11px] text-[#E4E4EA] hover:bg-white/[0.05]"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Local Storage & Identity Separation */}
      <section className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <HardDrive className="h-4 w-4 text-[#A78BFA]" />
          <h3 className="text-[14px] font-medium text-[#F2F2F5]">
            Storage &amp; Identity Boundaries
          </h3>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 text-[12px]">
          <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4 space-y-1">
            <div className="font-medium text-[#E4E4EA]">Local SQLite database path</div>
            <div className="font-mono text-[11px] break-all text-[#A78BFA]">
              {dbStatus?.local.dbPath ?? '.data/jarvis-local.sqlite'}
            </div>
            <p className="pt-1 text-[11px] text-[#8B8B96]">
              Primary offline memory works immediately without sign-in. Configured via server-level <code className="font-mono">SQLITE_DB_PATH</code> if customized by the host operator.
            </p>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#08080B] p-4 space-y-1">
            <div className="font-medium text-[#E4E4EA]">Google Sign-In &amp; Neon separation</div>
            <p className="text-[11px] leading-relaxed text-[#8B8B96]">
              Google/Firebase Auth is used strictly for optional identity and workspace scoping. Your personal Neon PostgreSQL connection string is never sent to Firebase or shared across users.
            </p>
          </div>
        </div>

        <p className="text-[11px] leading-relaxed text-[#6E6E7A]">
          Browser web apps cannot access OS-level keychains directly. This server-hosted build protects credentials using server-side AES-256-GCM encryption; true Windows Credential Manager / DPAPI storage requires packaging JARVIS inside a native Windows desktop host (Tauri or Electron).
        </p>
      </section>
    </div>
  );
};
