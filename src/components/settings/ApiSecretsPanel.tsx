import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Copy,
  KeyRound,
  Loader2,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  CREDENTIAL_PROVIDER_CATALOG,
  type CredentialProviderId,
  type CredentialProviderMeta,
  type CredentialStatusSummary,
} from '../../services/credentialVaultContract';
import { optionalAuthHeaders } from '../../lib/firebase';

const GROUPS: Array<{
  key: CredentialProviderMeta['group'];
  title: string;
  subtitle: string;
}> = [
  {
    key: 'ai-voice',
    title: 'AI & Voice Engines',
    subtitle: 'OpenRouter 22-brain gateway and ElevenLabs primary streaming voice.',
  },
  {
    key: 'database',
    title: 'Cloud Database Sync',
    subtitle: 'Optional Neon PostgreSQL connection string for cross-device memory.',
  },
  {
    key: 'google',
    title: 'Google Extra APIs (Maps & YouTube)',
    subtitle: 'Workspace sign-in uses client-side Google OAuth. These optional server-side keys power Maps travel time and public YouTube search.',
  },
  {
    key: 'meta',
    title: 'Meta / Instagram Graph API',
    subtitle: 'Official Business/Creator account OAuth credentials (no scraping or personal passwords).',
  },
  {
    key: 'messaging',
    title: 'Official Messaging APIs',
    subtitle: 'WhatsApp Business Cloud API, Telegram Bot API, and Discord Bot API.',
  },
];

interface ApiSecretsPanelProps {
  onCredentialsChanged?: () => void;
}

export const ApiSecretsPanel: React.FC<ApiSecretsPanelProps> = ({ onCredentialsChanged }) => {
  const [statuses, setStatuses] = useState<Partial<Record<CredentialProviderId, CredentialStatusSummary>>>({});
  const [drafts, setDrafts] = useState<Partial<Record<CredentialProviderId, string>>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<Record<string, { ok: boolean; msg: string }>>({});
  const [callbackInfo, setCallbackInfo] = useState<{ redirectUri: string; webhookNote: string } | null>(null);
  const [copiedUri, setCopiedUri] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await optionalAuthHeaders();
      const [credRes, cbRes] = await Promise.all([
        fetch('/api/credentials', { headers }),
        fetch('/api/phase5/meta/callback-info'),
      ]);
      if (credRes.ok) {
        const data = (await credRes.json()) as { providers?: Partial<Record<CredentialProviderId, CredentialStatusSummary>> };
        setStatuses(data.providers ?? {});
      }
      if (cbRes.ok) {
        const cb = (await cbRes.json()) as { redirectUri?: string; webhookNote?: string };
        if (cb.redirectUri) {
          setCallbackInfo({ redirectUri: cb.redirectUri, webhookNote: cb.webhookNote ?? '' });
        }
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSave = async (meta: CredentialProviderMeta) => {
    const val = (drafts[meta.id] ?? '').trim();
    if (!val) {
      setFeedback((prev) => ({ ...prev, [meta.id]: { ok: false, msg: 'Enter a value before saving.' } }));
      return;
    }
    setBusyId(`save:${meta.id}`);
    setFeedback((prev) => {
      const next = { ...prev };
      delete next[meta.id];
      return next;
    });
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch(`/api/credentials/${meta.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ apiKey: val, skipTest: !meta.supportsTest || meta.id === 'whatsapp_token' }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; status?: CredentialStatusSummary };
      if (!res.ok) {
        throw new Error(json.error || `Failed to save ${meta.label}.`);
      }
      setDrafts((prev) => ({ ...prev, [meta.id]: '' }));
      setFeedback((prev) => ({
        ...prev,
        [meta.id]: { ok: true, msg: `${meta.label} saved to encrypted vault (${json.status?.maskedKey ?? 'masked'}).` },
      }));
      await load();
      onCredentialsChanged?.();
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        [meta.id]: { ok: false, msg: err instanceof Error ? err.message : 'Save failed.' },
      }));
    } finally {
      setBusyId(null);
    }
  };

  const handleTest = async (meta: CredentialProviderMeta) => {
    setBusyId(`test:${meta.id}`);
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch(`/api/credentials/${meta.id}/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({}),
      });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string; error?: string };
      if (!res.ok || json.ok === false) {
        throw new Error(json.error || 'Verification failed.');
      }
      setFeedback((prev) => ({
        ...prev,
        [meta.id]: { ok: true, msg: json.message || `${meta.label} verified.` },
      }));
      await load();
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        [meta.id]: { ok: false, msg: err instanceof Error ? err.message : 'Test failed.' },
      }));
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (meta: CredentialProviderMeta) => {
    setBusyId(`del:${meta.id}`);
    try {
      const headers = await optionalAuthHeaders();
      const res = await fetch(`/api/credentials/${meta.id}`, {
        method: 'DELETE',
        headers,
      });
      if (!res.ok) throw new Error('Failed to remove credential.');
      setFeedback((prev) => ({ ...prev, [meta.id]: { ok: true, msg: `${meta.label} removed from vault.` } }));
      await load();
      onCredentialsChanged?.();
    } catch (err) {
      setFeedback((prev) => ({
        ...prev,
        [meta.id]: { ok: false, msg: err instanceof Error ? err.message : 'Remove failed.' },
      }));
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyUri = async () => {
    if (!callbackInfo?.redirectUri) return;
    try {
      await navigator.clipboard.writeText(callbackInfo.redirectUri);
      setCopiedUri(true);
      setTimeout(() => setCopiedUri(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <h2 className="text-[16px] font-medium text-[#F2F2F5]">API Keys &amp; Secrets</h2>
          <p className="mt-1 max-w-[65ch] text-[12px] text-[#8B8B96]">
            Each service key is stored separately inside the server-side AES-256-GCM encrypted vault. Plaintext secrets are never returned to the browser, placed in localStorage, or logged.
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-[#A78BFA]">
          <ShieldCheck className="h-4 w-4" /> Encrypted Vault
        </div>
      </div>

      {loading && Object.keys(statuses).length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-10 text-[12px] text-[#8B8B96]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading encrypted vault status…
        </div>
      ) : (
        <div className="space-y-6">
          {GROUPS.map((group) => {
            const items = CREDENTIAL_PROVIDER_CATALOG.filter((p) => p.group === group.key);
            return (
              <section
                key={group.key}
                className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-5 space-y-4"
              >
                <div>
                  <h3 className="text-[14px] font-medium text-[#F2F2F5]">{group.title}</h3>
                  <p className="mt-0.5 text-[12px] text-[#8B8B96]">{group.subtitle}</p>
                </div>

                {group.key === 'meta' && callbackInfo && (
                  <div className="rounded-lg border border-white/[0.07] bg-[#06060A] p-3 text-[11px] text-[#A1A1AA] space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span>Valid OAuth Redirect URI for Meta Developer Console:</span>
                      <button
                        type="button"
                        onClick={() => void handleCopyUri()}
                        className="inline-flex items-center gap-1 text-[#C4B5FD] hover:text-white"
                      >
                        <Copy className="h-3 w-3" /> {copiedUri ? 'Copied' : 'Copy'}
                      </button>
                    </div>
                    <code className="block break-all font-mono text-[11px] text-[#F2F2F5]">
                      {callbackInfo.redirectUri}
                    </code>
                    {callbackInfo.webhookNote && (
                      <p className="text-[#6E6E78]">{callbackInfo.webhookNote}</p>
                    )}
                  </div>
                )}

                <div className="divide-y divide-white/[0.06]">
                  {items.map((meta) => {
                    const st = statuses[meta.id];
                    const fb = feedback[meta.id];
                    const draft = drafts[meta.id] ?? '';
                    const isSaving = busyId === `save:${meta.id}`;
                    const isTesting = busyId === `test:${meta.id}`;
                    const isRemoving = busyId === `del:${meta.id}`;

                    return (
                      <div key={meta.id} className="py-4 first:pt-1 last:pb-1 space-y-2.5">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div>
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-[13px] font-medium text-[#F2F2F5]">{meta.label}</span>
                              <span className="font-mono text-[10px] text-[#6E6E78]">{meta.envVar}</span>
                              <span
                                className={`text-[11px] font-medium ${
                                  st?.configured ? 'text-emerald-400' : 'text-[#6E6E78]'
                                }`}
                              >
                                {st?.configured
                                  ? st.source === 'vault'
                                    ? 'Configured (Vault)'
                                    : 'Configured (Env)'
                                  : 'Not set'}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[11px] text-[#8B8B96]">{meta.description}</p>
                            {st?.maskedKey && (
                              <p className="mt-1 font-mono text-[11px] text-[#C4C4CE]">
                                Active: {st.maskedKey}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type={meta.isSecret ? 'password' : 'text'}
                            value={draft}
                            autoComplete="off"
                            onChange={(e) =>
                              setDrafts((prev) => ({ ...prev, [meta.id]: e.target.value }))
                            }
                            placeholder={st?.configured ? `Replace ${meta.label}…` : meta.placeholder}
                            className="min-w-[220px] flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 font-mono text-[12px] text-[#F2F2F5] placeholder-[#52525E] outline-none focus:border-[var(--jarvis-accent)]"
                          />
                          <button
                            type="button"
                            disabled={isSaving || !draft.trim()}
                            onClick={() => void handleSave(meta)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#F2F2F5] px-3 py-1.5 text-[12px] font-medium text-[#050507] hover:bg-white disabled:opacity-40"
                          >
                            {isSaving ? <Loader2 className="h-3 w-3 animate-spin" /> : <KeyRound className="h-3 w-3" />}
                            Save
                          </button>
                          {meta.supportsTest && (
                            <button
                              type="button"
                              disabled={!st?.configured || isTesting}
                              onClick={() => void handleTest(meta)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 py-1.5 text-[12px] text-[#D4D4DC] hover:bg-white/[0.07] disabled:opacity-40"
                            >
                              {isTesting ? <Loader2 className="h-3 w-3 animate-spin" /> : <Activity className="h-3 w-3" />}
                              Test
                            </button>
                          )}
                          {st?.source === 'vault' && (
                            <button
                              type="button"
                              disabled={isRemoving}
                              onClick={() => void handleRemove(meta)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-500/25 px-2.5 py-1.5 text-[12px] text-red-300 hover:bg-red-950/30 disabled:opacity-40"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>

                        {fb && (
                          <div
                            className={`flex items-center gap-1.5 text-[11px] ${
                              fb.ok ? 'text-emerald-300' : 'text-red-300'
                            }`}
                          >
                            {fb.ok ? <CheckCircle2 className="h-3.5 w-3.5 shrink-0" /> : <XCircle className="h-3.5 w-3.5 shrink-0" />}
                            <span>{fb.msg}</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
};
