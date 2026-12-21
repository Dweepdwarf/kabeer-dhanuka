import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  CREDENTIAL_GROUP_LABELS,
  CREDENTIAL_PROVIDER_CATALOG,
  type CredentialGroup,
  type CredentialProviderId,
  type CredentialProviderMeta,
  type CredentialStatusSummary,
} from '../../services/credentialVaultContract';
import { optionalAuthHeaders } from '../../lib/firebase';

interface ApiSecretsPanelProps {
  onCredentialsChanged?: () => void;
}

const GROUP_ORDER: CredentialGroup[] = [
  'ai-voice',
  'google-meta',
  'communication',
  'media',
  'productivity',
  'desktop',
];

export const ApiSecretsPanel: React.FC<ApiSecretsPanelProps> = ({ onCredentialsChanged }) => {
  const [statuses, setStatuses] = useState<Partial<Record<CredentialProviderId, CredentialStatusSummary>>>({});
  const [drafts, setDrafts] = useState<Partial<Record<CredentialProviderId, string>>>({});
  const [revealed, setRevealed] = useState<Partial<Record<CredentialProviderId, boolean>>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeGroup, setActiveGroup] = useState<CredentialGroup | 'all'>('all');
  const [feedback, setFeedback] = useState<Record<string, { ok: boolean; msg: string }>>({});

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await optionalAuthHeaders();
      const credRes = await fetch('/api/credentials', { headers });
      if (credRes.ok) {
        const data = (await credRes.json()) as {
          providers?: Partial<Record<CredentialProviderId, CredentialStatusSummary>>;
        };
        setStatuses(data.providers ?? {});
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
      // Save without blocking on paired credentials (e.g. WhatsApp token + phone ID, Spotify client ID + secret)
      const skipAutoTest =
        !meta.supportsTest ||
        meta.id === 'whatsapp_token' ||
        meta.id === 'whatsapp_phone_id' ||
        meta.id === 'pc_agent_token';
      const res = await fetch(`/api/credentials/${meta.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify({ apiKey: val, skipTest: skipAutoTest }),
      });
      const json = (await res.json().catch(() => ({}))) as { error?: string; status?: CredentialStatusSummary };
      if (!res.ok) {
        throw new Error(json.error || `Failed to save ${meta.label}.`);
      }
      setDrafts((prev) => ({ ...prev, [meta.id]: '' }));
      setRevealed((prev) => ({ ...prev, [meta.id]: false }));
      setFeedback((prev) => ({
        ...prev,
        [meta.id]: {
          ok: true,
          msg: `${meta.label} saved to encrypted vault (${json.status?.maskedKey ?? 'masked'}).`,
        },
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

  const configuredCount = CREDENTIAL_PROVIDER_CATALOG.filter((m) => statuses[m.id]?.configured).length;
  const groupsToRender = activeGroup === 'all' ? GROUP_ORDER : [activeGroup];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.07] pb-5">
        <div>
          <h2 className="text-[16px] font-medium text-[#F2F2F5]">VISION Key Vault</h2>
          <p className="mt-1 max-w-[68ch] text-[12px] text-[#8B8B96]">
            Central AES-256-GCM server-side secrets manager. Store, mask, test, replace, and revoke credentials across AI/Voice, Google &amp; Meta, Communication, Spotify, Productivity, and your local Windows PC Agent.
          </p>
        </div>
        <div className="flex items-center gap-1.5 text-[11px] text-emerald-400">
          <ShieldCheck className="h-4 w-4" />
          <span>{configuredCount}/{CREDENTIAL_PROVIDER_CATALOG.length} configured</span>
        </div>
      </div>

      {/* Category Filter */}
      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={() => setActiveGroup('all')}
          className={`rounded-md px-2.5 py-1 text-[11px] transition ${
            activeGroup === 'all'
              ? 'bg-[#DC2626]/20 text-[#F2F2F5] ring-1 ring-[#DC2626]/40'
              : 'text-[#8B8B96] hover:bg-white/[0.04] hover:text-[#E4E4EA]'
          }`}
        >
          All ({CREDENTIAL_PROVIDER_CATALOG.length})
        </button>
        {GROUP_ORDER.map((group) => {
          const items = CREDENTIAL_PROVIDER_CATALOG.filter((m) => m.group === group);
          const count = items.filter((m) => statuses[m.id]?.configured).length;
          return (
            <button
              key={group}
              type="button"
              onClick={() => setActiveGroup(group)}
              className={`rounded-md px-2.5 py-1 text-[11px] transition ${
                activeGroup === group
                  ? 'bg-[#DC2626]/20 text-[#F2F2F5] ring-1 ring-[#DC2626]/40'
                  : 'text-[#8B8B96] hover:bg-white/[0.04] hover:text-[#E4E4EA]'
              }`}
            >
              {CREDENTIAL_GROUP_LABELS[group]} ({count}/{items.length})
            </button>
          );
        })}
      </div>

      {loading && Object.keys(statuses).length === 0 ? (
        <div className="flex items-center justify-center gap-2 rounded-xl border border-white/[0.07] bg-white/[0.02] p-10 text-[12px] text-[#8B8B96]">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading encrypted vault status…
        </div>
      ) : (
        <div className="space-y-5">
          {groupsToRender.map((group) => {
            const entries = CREDENTIAL_PROVIDER_CATALOG.filter((m) => m.group === group);
            return (
              <section key={group} className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-5 space-y-4">
                <div>
                  <h3 className="text-[14px] font-medium text-[#F2F2F5]">{CREDENTIAL_GROUP_LABELS[group]}</h3>
                  <p className="mt-0.5 text-[11px] text-[#8B8B96]">
                    Encrypted server-side with AES-256-GCM. Plaintext keys are never returned to the browser, stored in localStorage, or logged.
                  </p>
                </div>

                <div className="divide-y divide-white/[0.06]">
                  {entries.map((meta) => {
                    const st = statuses[meta.id];
                    const fb = feedback[meta.id];
                    const draft = drafts[meta.id] ?? '';
                    const showDraft = Boolean(revealed[meta.id]);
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
                                  st?.configured
                                    ? st.lastVerificationOk === false
                                      ? 'text-red-400'
                                      : 'text-emerald-400'
                                    : 'text-amber-300'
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
                                {st.lastVerifiedAt
                                  ? ` · ${st.lastVerificationOk ? 'Verified' : 'Last check failed'} ${new Date(st.lastVerifiedAt).toLocaleString()}`
                                  : ''}
                              </p>
                            )}
                            {st?.lastVerificationOk === false && st.lastError && (
                              <p className="mt-0.5 text-[11px] text-rose-300">{st.lastError}</p>
                            )}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <div className="relative min-w-[220px] flex-1">
                            <input
                              type={meta.isSecret && !showDraft ? 'password' : 'text'}
                              value={draft}
                              autoComplete="off"
                              onChange={(e) =>
                                setDrafts((prev) => ({ ...prev, [meta.id]: e.target.value }))
                              }
                              placeholder={st?.configured ? `Replace ${meta.label}…` : meta.placeholder}
                              className="w-full rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 pr-9 font-mono text-[12px] text-[#F2F2F5] placeholder-[#52525E] outline-none focus:border-[var(--jarvis-accent)]"
                            />
                            {meta.isSecret && (
                              <button
                                type="button"
                                onClick={() =>
                                  setRevealed((prev) => ({ ...prev, [meta.id]: !prev[meta.id] }))
                                }
                                aria-label={showDraft ? 'Hide input' : 'Show input'}
                                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#6E6E78] hover:text-[#D4D4DC]"
                              >
                                {showDraft ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                              </button>
                            )}
                          </div>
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
                              aria-label={`Remove ${meta.label}`}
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

      <section className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-5 space-y-3">
        <div className="flex items-center gap-2 text-[13px] font-medium text-[#F2F2F5]">
          <Lock className="h-4 w-4 text-[var(--jarvis-accent)]" />
          Privacy Controls &amp; Security Guarantees
        </div>
        <div className="grid grid-cols-1 gap-3 text-[12px] text-[#A1A1AA] sm:grid-cols-2">
          <div className="rounded-lg border border-white/[0.06] bg-[#06060A] p-3">
            <div className="font-medium text-[#F2F2F5]">Server-Side AES-256-GCM Storage</div>
            <p className="mt-1 text-[11px] text-[#8B8B96]">
              Credentials are encrypted server-side and never written to localStorage, browser logs, or frontend bundles.
            </p>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#06060A] p-3">
            <div className="font-medium text-[#F2F2F5]">Preserved Core Architecture</div>
            <p className="mt-1 text-[11px] text-[#8B8B96]">
              NVIDIA Nemotron 3.5 Super VL (NVIDIA Direct / OpenRouter) and ElevenLabs voice synthesis remain the preserved primary AI &amp; voice pipeline.
            </p>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#06060A] p-3">
            <div className="font-medium text-[#F2F2F5]">Confirm-Before-Send Policy</div>
            <p className="mt-1 text-[11px] text-[#8B8B96]">
              Emails, WhatsApp/Telegram/Discord sends, and consequential PC actions require explicit confirmation by default.
            </p>
          </div>
          <div className="rounded-lg border border-white/[0.06] bg-[#06060A] p-3">
            <div className="font-medium text-[#F2F2F5]">Local Camera &amp; Emergency Stop</div>
            <p className="mt-1 text-[11px] text-[#8B8B96]">
              MediaPipe tracking runs locally. Use Emergency Stop in Quick Settings or Integrations to halt camera, AI queue, and PC Agent actions immediately.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
};
