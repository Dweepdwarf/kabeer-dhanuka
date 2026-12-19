import React, { useEffect, useState } from 'react';
import { Eye, EyeOff, KeyRound, Loader2, ShieldCheck, X } from 'lucide-react';
import type { CredentialProviderId } from '../services/credentialVaultContract';
import { saveProviderApiKey } from '../services/aiClient';

interface ApiKeyModalProps {
  open: boolean;
  provider: CredentialProviderId;
  providerLabel: string;
  initialVoiceId?: string;
  isReplacing?: boolean;
  onClose: () => void;
  onSaved: (result: {
    provider: CredentialProviderId;
    maskedKey: string | null;
    verified: boolean;
  }) => void;
}

export const ApiKeyModal: React.FC<ApiKeyModalProps> = ({
  open,
  provider,
  providerLabel,
  initialVoiceId = '',
  isReplacing = false,
  onClose,
  onSaved,
}) => {
  const [apiKey, setApiKey] = useState('');
  const [voiceId, setVoiceId] = useState(initialVoiceId);
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setApiKey('');
      setVoiceId(initialVoiceId);
      setShowKey(false);
      setSaving(false);
      setError(null);
    }
  }, [open, initialVoiceId, provider]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, saving, onClose]);

  if (!open) return null;

  const isElevenLabs = provider === 'elevenlabs';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = apiKey.trim();
    if (!trimmed) {
      setError(`Please enter your ${providerLabel} API key.`);
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const res = await saveProviderApiKey(provider, trimmed, {
        voiceId: isElevenLabs && voiceId.trim() ? voiceId.trim() : undefined,
      });
      setApiKey('');
      onSaved({
        provider,
        maskedKey: res.status.maskedKey,
        verified: Boolean(res.verification?.ok),
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : `Could not verify and save your ${providerLabel} key.`,
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-labelledby="api-key-modal-title"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#0B0B0F] p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/[0.08] bg-[#14141B] text-[#A78BFA]">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="api-key-modal-title"
                className="text-[15px] font-medium text-[#F2F2F5]"
              >
                {isReplacing ? `Change ${providerLabel} API Key` : `Add ${providerLabel} API Key`}
              </h2>
              <p className="text-[12px] text-[#8B8B96]">
                Verified live with {providerLabel} before saving.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close modal"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[#6E6E7A] hover:bg-white/[0.06] hover:text-[#F2F2F5] disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-4">
          <label className="block">
            <span className="text-[12px] font-medium text-[#C4C4CE]">
              {providerLabel} API key
            </span>
            <div className="relative mt-1.5">
              <input
                type={showKey ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                autoFocus
                disabled={saving}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={
                  provider === 'openrouter' ? 'sk-or-v1-...' : 'sk_... or ElevenLabs key'
                }
                aria-label={`${providerLabel} API key`}
                className="w-full rounded-xl border border-white/[0.1] bg-[#14141B] py-2.5 pl-3.5 pr-10 font-mono text-[13px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60 disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowKey((v) => !v)}
                aria-label={showKey ? 'Hide API key' : 'Show API key'}
                className="absolute inset-y-0 right-2 flex items-center px-1.5 text-[#6E6E7A] hover:text-[#F2F2F5]"
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </label>

          {isElevenLabs && (
            <label className="block">
              <span className="text-[12px] font-medium text-[#C4C4CE]">
                Preferred Voice ID <span className="font-normal text-[#6E6E7A]">(optional)</span>
              </span>
              <input
                type="text"
                disabled={saving}
                value={voiceId}
                onChange={(e) =>
                  setVoiceId(e.target.value.replace(/[^a-zA-Z0-9]/g, '').slice(0, 48))
                }
                placeholder="Leave blank for default deep British male voice"
                className="mt-1.5 w-full rounded-xl border border-white/[0.1] bg-[#14141B] px-3.5 py-2 font-mono text-[12px] text-[#F2F2F5] placeholder-[#5C5C66] outline-none focus:border-[#7C3AED]/60 disabled:opacity-60"
              />
            </label>
          )}

          <div className="flex items-start gap-2.5 rounded-xl border border-white/[0.06] bg-white/[0.02] px-3.5 py-2.5 text-[11px] leading-relaxed text-[#8B8B96]">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />
            <span>
              Your key is sent only to the local JARVIS server, encrypted with AES-256-GCM on disk, and never saved in browser localStorage or returned in full to the UI. Only a masked preview is shown afterward.
            </span>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-500/30 bg-red-950/25 px-3.5 py-2.5 text-[12px] text-red-200"
            >
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="rounded-lg border border-white/[0.1] px-4 py-2 text-[12px] font-medium text-[#A1A1AA] hover:text-[#F2F2F5] disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !apiKey.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#F2F2F5] px-4 py-2 text-[12px] font-medium text-[#050507] transition-colors hover:bg-white disabled:cursor-not-allowed disabled:bg-white/[0.12] disabled:text-[#5C5C66]"
            >
              {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
              {saving ? 'Verifying & saving…' : 'Save & verify'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
