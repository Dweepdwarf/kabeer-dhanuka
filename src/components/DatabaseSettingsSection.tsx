import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Cloud,
  Database,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../lib/firebase';
import {
  downloadDatabaseBackupApi,
  fetchDatabaseStatus,
  removeNeonCredentials,
  restoreDatabaseBackup,
  runNeonMigrationsApi,
  saveNeonCredentials,
  setDatabaseAutoSync,
  testNeonConnection,
  triggerDatabaseSync,
  type DatabaseStatusResponse,
} from '../services/aiClient';

export const DatabaseSettingsSection: React.FC = () => {
  const [status, setStatus] = useState<DatabaseStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [neonUrlInput, setNeonUrlInput] = useState('');
  const [showCredential, setShowCredential] = useState(false);
  const [savingNeon, setSavingNeon] = useState(false);
  const [testingNeon, setTestingNeon] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [removingNeon, setRemovingNeon] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadStatus = useCallback(async () => {
    setError(null);
    try {
      const data = await fetchDatabaseStatus();
      setStatus(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load database status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    const unsub = onAuthStateChanged(auth, () => {
      void loadStatus();
    });
    return () => unsub();
  }, [loadStatus]);

  const handleSaveNeon = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = neonUrlInput.trim();
    if (!clean || savingNeon) return;
    setSavingNeon(true);
    setError(null);
    setNotice(null);
    try {
      const res = await saveNeonCredentials(clean);
      setNeonUrlInput(''); // Immediately clear from browser memory/input
      setShowCredential(false);
      const presentCount = res.neon.tablesPresent?.length ?? 0;
      const missingCount = res.neon.tablesMissing?.length ?? 0;
      setNotice(
        res.neon.connected
          ? `Neon PostgreSQL connected (${res.neon.latencyMs ?? 0} ms) · Schema v${res.neon.schemaVersion ?? '?'} ready (${presentCount} tables verified${missingCount > 0 ? `, ${missingCount} missing` : ''}).`
          : `Neon credentials saved encrypted on the server, but connection check returned: ${res.neon.error ?? 'unreachable'}. Local SQLite remains active.`,
      );
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect Neon database.');
    } finally {
      setSavingNeon(false);
    }
  };

  const handleTestNeon = async () => {
    setTestingNeon(true);
    setError(null);
    setNotice(null);
    try {
      const draft = neonUrlInput.trim() || undefined;
      const res = await testNeonConnection(draft);
      setNotice(
        res.neon.connected
          ? `Connection successful (${res.neon.latencyMs ?? 0} ms · ${res.neon.host ?? 'Neon'}) · Schema v${res.neon.schemaVersion ?? 'not migrated yet'}.`
          : `Connection failed: ${res.neon.error ?? 'Unable to connect.'} Local SQLite remains intact.`,
      );
      if (!draft) {
        await loadStatus();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTestingNeon(false);
    }
  };

  const handleRunMigrations = async () => {
    setMigrating(true);
    setError(null);
    setNotice(null);
    try {
      const res = await runNeonMigrationsApi();
      setNotice(
        `Migrations complete · Schema v${res.version} (${res.tablesPresent.length} tables verified, ${res.tablesMissing.length} missing).`,
      );
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Migration failed.');
    } finally {
      setMigrating(false);
    }
  };

  const handleRemoveNeon = async () => {
    setRemovingNeon(true);
    setError(null);
    setNotice(null);
    try {
      await removeNeonCredentials();
      setNotice('Neon database disconnected. All local SQLite memories, projects, and history remain intact.');
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to disconnect Neon database.');
    } finally {
      setRemovingNeon(false);
    }
  };

  const handleSyncNow = async () => {
    setSyncing(true);
    setError(null);
    setNotice(null);
    try {
      const res = await triggerDatabaseSync();
      if (res.result.ok) {
        setNotice(
          `Sync complete · Pushed ${res.result.pushed}, pulled ${res.result.pulled}, conflicts ${res.result.conflicts}, skipped ${res.result.skipped}.`,
        );
      } else {
        setError(res.result.error ?? 'Sync did not finish cleanly. Local SQLite data was preserved.');
      }
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed.');
    } finally {
      setSyncing(false);
    }
  };

  const handleToggleAutoSync = async () => {
    if (!status) return;
    setError(null);
    try {
      await setDatabaseAutoSync(!status.autoSyncEnabled);
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update auto-sync setting.');
    }
  };

  const handleDownloadBackup = async () => {
    setError(null);
    try {
      const blob = await downloadDatabaseBackupApi();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `jarvis-local-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setNotice('Downloaded local SQLite JSON backup (no credentials included).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Backup download failed.');
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setRestoring(true);
    setError(null);
    setNotice(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const res = await restoreDatabaseBackup(parsed);
      setNotice(
        `Backup merged safely · Imported ${res.imported}, skipped ${res.skippedOlder} older record(s).`,
      );
      await loadStatus();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to restore backup file.');
    } finally {
      setRestoring(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const local = status?.local;
  const neon = status?.neon;
  const expectedSchema = neon?.expectedSchemaVersion ?? 2;
  const tableCount = neon?.tablesPresent?.length ?? 0;
  const missingCount = neon?.tablesMissing?.length ?? 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[16px] font-medium text-[#F2F2F5]">
            Database &amp; Synchronization
          </h2>
          <p className="mt-1 max-w-[68ch] text-[12.5px] text-[#8B8B96]">
            Local SQLite stores memories, chats, and AI learning offline with no login required. Connect your personal Neon PostgreSQL URL below to persist encrypted cloud backups scoped to your Firebase account.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0B0B0F] px-3 py-1.5 text-[12px] text-[#D4D4DC] hover:border-white/[0.15] hover:text-[#F2F2F5]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-950/20 px-4 py-3 text-[12.5px] text-red-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.1] bg-[#0E0E15] px-4 py-3 text-[12.5px] text-[#D4D4DC]">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--jarvis-accent-soft)]" />
          <span>{notice}</span>
        </div>
      )}

      {/* Status Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-[13.5px] font-medium text-[#F2F2F5]">
            <HardDrive className="h-4 w-4 text-[var(--jarvis-accent-soft)]" />
            <span>Local SQLite Database</span>
          </div>
          <div className="text-[12.5px] text-[#A1A1AA]">
            {local
              ? local.persistent
                ? `Active · Persistent on disk (schema v${local.schemaVersion})`
                : `Active · In-memory SQLite (schema v${local.schemaVersion})`
              : 'Checking local SQLite…'}
          </div>
          {local && (
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1 text-[12px] text-[#7A7A86]">
              <span>Memories: {local.memoriesCount}</span>
              <span>AI Learning: {local.learningRecordsCount ?? 0}</span>
              <span>Conversations: {local.conversationsCount}</span>
              <span>Messages: {local.messagesCount}</span>
              <span>Projects: {local.projectsCount}</span>
              <span>Preferences: {local.preferencesCount}</span>
            </div>
          )}
          {local?.cognitiveUpdatedAt && (
            <div className="text-[11px] text-[#6B6B76]">
              AI learning mirrored: {new Date(local.cognitiveUpdatedAt).toLocaleString()}
            </div>
          )}
          {status?.accountScope && (
            <div className="mt-2 rounded-lg border border-white/[0.06] bg-[#06060A] px-3 py-2 text-[11px] text-[#9A9AA6]">
              <div>
                Firebase Scope:{' '}
                <span className="text-[#E4E4EA]">
                  {status.accountScope.signedIn
                    ? status.accountScope.email || 'Signed In'
                    : 'Local Workspace (Offline)'}
                </span>
              </div>
              <div className="mt-0.5 text-[#6B6B76]">
                Sync ID: <code className="text-[#C4C4CE]">{status.accountScope.dataScope}</code>
                {status.accountScope.firebaseProjectId
                  ? ` · Project: ${status.accountScope.firebaseProjectId}`
                  : ''}
              </div>
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-2.5">
          <div className="flex items-center gap-2 text-[13.5px] font-medium text-[#F2F2F5]">
            <Cloud className="h-4 w-4 text-[var(--jarvis-accent-soft)]" />
            <span>Personal Neon PostgreSQL</span>
          </div>
          <div className="text-[12.5px] text-[#A1A1AA]">
            {neon
              ? neon.connected
                ? `Connected · ${neon.host ?? 'Neon'}${neon.latencyMs !== null ? ` (${neon.latencyMs} ms)` : ''}`
                : neon.configured
                  ? `Configured, unreachable · ${neon.error ?? 'Check connection'}`
                  : 'Not connected · Running offline on local SQLite'
              : 'Checking Neon status…'}
          </div>
          {status?.neonMaskedUrl && (
            <div className="truncate text-[11.5px] text-[#6B6B76]">
              Saved credential: {status.neonMaskedUrl}
            </div>
          )}
          {neon?.connected && (
            <div className="text-[11.5px] text-[#8B8B96]">
              Schema: v{neon.schemaVersion ?? 0} / v{expectedSchema}{' '}
              {neon.migrationUpToDate
                ? `· Up to date (${tableCount} tables)`
                : `· Needs migration (${missingCount} missing)`}
            </div>
          )}
          <div className="grid grid-cols-2 gap-x-4 gap-y-1 pt-1 text-[12px] text-[#7A7A86]">
            <span>Pending sync: {local?.pendingCount ?? 0}</span>
            <span>Failed sync: {local?.failedCount ?? 0}</span>
            <span>Conflicts: {local?.conflictCount ?? 0}</span>
            <span>Synced: {local?.syncedCount ?? 0}</span>
          </div>
          <div className="text-[11.5px] text-[#6B6B76]">
            Last successful sync:{' '}
            {local?.lastSuccessfulSyncAt
              ? new Date(local.lastSuccessfulSyncAt).toLocaleString()
              : 'Never'}
          </div>
        </div>
      </div>

      {/* Sync Controls */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-[13.5px] font-medium text-[#F2F2F5]">Synchronization &amp; Migrations</div>
          <p className="mt-0.5 text-[12px] text-[#8B8B96]">
            Local records remain safe during network failures. Sync merges new and updated records without duplicating or silently overwriting newer data.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void handleRunMigrations()}
            disabled={migrating || !neon?.connected}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] px-3 py-2 text-[12px] text-[#D4D4DC] hover:border-white/[0.16] hover:text-[#F2F2F5] disabled:opacity-40"
          >
            {migrating ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Database className="h-3.5 w-3.5" />
            )}
            Run migrations
          </button>
          <button
            type="button"
            onClick={() => void handleToggleAutoSync()}
            disabled={!neon?.configured}
            className={`rounded-xl border px-3 py-2 text-[12px] transition-colors disabled:opacity-40 ${
              status?.autoSyncEnabled
                ? 'border-[var(--jarvis-accent)]/50 bg-[#181426] text-[#F2F2F5]'
                : 'border-white/[0.08] text-[#A1A1AA] hover:text-[#F2F2F5]'
            }`}
          >
            Auto-sync: {status?.autoSyncEnabled ? 'ON' : 'OFF'}
          </button>
          <button
            type="button"
            onClick={() => void handleSyncNow()}
            disabled={syncing || !neon?.configured}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#F2F2F5] px-4 py-2 text-[12px] font-medium text-[#050507] hover:bg-white disabled:bg-white/[0.08] disabled:text-[#5C5C66]"
          >
            {syncing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Manual Sync
          </button>
        </div>
      </div>

      {/* Secure Personal Neon Credentials Form */}
      <form
        onSubmit={handleSaveNeon}
        className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 space-y-3"
      >
        <div className="flex items-center gap-2 text-[13.5px] font-medium text-[#F2F2F5]">
          <ShieldCheck className="h-4 w-4 text-[var(--jarvis-accent-soft)]" />
          <span>Connect Your Own Neon Database</span>
        </div>
        <p className="text-[12px] text-[#8B8B96]">
          Your Neon connection URL is encrypted with AES-256-GCM on the server, persists automatically across restarts, and never appears in browser storage or logs. All AI learning records, goals, conversations, and memories sync under your Firebase scope.
        </p>

        <div className="flex flex-col gap-2 sm:flex-row">
          <div className="relative min-w-0 flex-1">
            <input
              type={showCredential ? 'text' : 'password'}
              value={neonUrlInput}
              onChange={(e) => setNeonUrlInput(e.target.value)}
              placeholder="postgresql://user:password@ep-example.region.aws.neon.tech/neondb?sslmode=require"
              autoComplete="off"
              aria-label="Neon PostgreSQL connection string"
              className="w-full rounded-xl border border-white/[0.08] bg-[#050507] py-2 pl-3.5 pr-10 text-[13px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/50"
            />
            <button
              type="button"
              onClick={() => setShowCredential((v) => !v)}
              aria-label={showCredential ? 'Hide connection string' : 'Show connection string'}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7A7A86] hover:text-[#F2F2F5]"
            >
              {showCredential ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          <button
            type="submit"
            disabled={savingNeon || !neonUrlInput.trim()}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#F2F2F5] px-4 py-2 text-[12.5px] font-medium text-[#050507] hover:bg-white disabled:bg-white/[0.08] disabled:text-[#5C5C66]"
          >
            {savingNeon && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Connect Database
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => void handleTestNeon()}
            disabled={testingNeon || (!neonUrlInput.trim() && !neon?.configured)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] px-3 py-1.5 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5] disabled:opacity-40"
          >
            {testingNeon ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Database className="h-3.5 w-3.5" />}
            Test Connection
          </button>
          {neon?.configured && (
            <button
              type="button"
              onClick={() => void handleRemoveNeon()}
              disabled={removingNeon}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/20 px-3 py-1.5 text-[12px] text-red-300 hover:bg-red-950/25 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Disconnect Database
            </button>
          )}
        </div>
      </form>

      {/* Personal Neon Setup Guide */}
      <div className="rounded-2xl border border-white/[0.06] bg-[#08080C] p-5 space-y-2 text-[12px] text-[#8B8B96] leading-relaxed">
        <div className="text-[13px] font-medium text-[#D4D4DC]">
          Setup Guide: Using Your Own Neon Database
        </div>
        <ol className="list-decimal space-y-1 pl-4">
          <li>Create a free or paid account at neon.tech and create your own PostgreSQL project.</li>
          <li>Copy the pooled PostgreSQL connection string ending with <code className="text-[#C4C4CE]">?sslmode=require</code>.</li>
          <li>Paste it into the field above and click <span className="text-[#C4C4CE]">Test Connection</span> to verify access.</li>
          <li>Click <span className="text-[#C4C4CE]">Connect Database</span>—VISION encrypts it on the server, creates all 20 required tables, and immediately syncs your local memories &amp; AI learning records.</li>
          <li>Disconnecting Neon clears the saved URL cleanly without deleting your local SQLite memories; you can reconnect anytime to resume syncing.</li>
        </ol>
      </div>

      {/* Backup & Restore */}
      <div className="rounded-2xl border border-white/[0.07] bg-[#0B0B0F] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="text-[13.5px] font-medium text-[#F2F2F5]">Backup &amp; Restore</div>
          <p className="mt-0.5 text-[12px] text-[#8B8B96]">
            Export a JSON snapshot of local SQLite records (without credentials) or merge a previous backup without overwriting newer records.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDownloadBackup()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] px-3.5 py-2 text-[12px] text-[#D4D4DC] hover:border-white/[0.16] hover:text-[#F2F2F5]"
          >
            <Download className="h-3.5 w-3.5" />
            Export backup
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={(e) => void handleRestoreFile(e)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={restoring}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] px-3.5 py-2 text-[12px] text-[#D4D4DC] hover:border-white/[0.16] hover:text-[#F2F2F5] disabled:opacity-50"
          >
            {restoring ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            Restore backup
          </button>
        </div>
      </div>
    </div>
  );
};
