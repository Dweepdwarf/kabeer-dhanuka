import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Cloud,
  Copy,
  HardDrive,
  Laptop,
  Loader2,
  X,
  XCircle,
} from 'lucide-react';
import {
  fetchCredentialsOverview,
  saveNeonCredentials,
  saveProviderApiKey,
  testNeonConnection,
} from '../services/aiClient';
import { auth, signInWithGoogle } from '../lib/firebase';
import { testOpenRouterKeyV2 } from '../services/phase1Client';
import type { EmotionKey, JarvisSettings } from '../types/jarvis';

interface SetupWizardProps {
  open: boolean;
  settings: JarvisSettings;
  currentEmotion: EmotionKey;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onClose: (dismissed: boolean) => void;
  onComplete: () => void;
}

type ModeChoice = 'web' | 'neon' | 'desktop';

const PC_AGENT_CMD = 'cd pc_agent && python -m venv .venv && .\\.venv\\Scripts\\activate && pip install -r requirements.txt && python tray_and_startup.py';

export const SetupWizard: React.FC<SetupWizardProps> = ({
  open,
  onClose,
  onComplete,
}) => {
  const [step, setStep] = useState<0 | 1>(0);
  const [mode, setMode] = useState<ModeChoice>('web');

  // Step 1: Google sign-in + AI status auto-detect
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleNote, setGoogleNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [aiConfiguredLabel, setAiConfiguredLabel] = useState<string | null>(null);
  const [orKey, setOrKey] = useState('');
  const [orBusy, setOrBusy] = useState(false);
  const [orResult, setOrResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Step 2: Optional Neon URL or PC Agent copy
  const [neonUrl, setNeonUrl] = useState('');
  const [neonBusy, setNeonBusy] = useState(false);
  const [neonResult, setNeonResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [copiedCmd, setCopiedCmd] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setOrResult(null);
    setNeonResult(null);
    setGoogleNote(null);
    setCopiedCmd(false);
    setGoogleEmail(auth.currentUser?.email ?? null);

    void fetchCredentialsOverview()
      .then((res) => {
        const providers = (res as { providers?: Record<string, { configured?: boolean }> }).providers ?? {};
        const ready: string[] = [];
        if (providers.openrouter?.configured) ready.push('OpenRouter');
        if (providers.nvidia?.configured) ready.push('NVIDIA Direct');
        if (providers.gemini?.configured) ready.push('Gemini');
        setAiConfiguredLabel(ready.length > 0 ? ready.join(', ') : null);
      })
      .catch(() => setAiConfiguredLabel(null));
  }, [open]);

  if (!open) return null;

  const handleGoogleSignIn = async () => {
    setGoogleBusy(true);
    setGoogleNote(null);
    try {
      const cred = await signInWithGoogle();
      setGoogleEmail(cred.user.email ?? 'Signed in');
      setGoogleNote({ ok: true, text: `Signed in as ${cred.user.email ?? 'Google account'}.` });
    } catch (err) {
      setGoogleNote({ ok: false, text: err instanceof Error ? err.message : 'Google sign-in failed.' });
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleSaveOpenRouter = async () => {
    if (!orKey.trim()) return;
    setOrBusy(true);
    setOrResult(null);
    try {
      const res = await testOpenRouterKeyV2(orKey.trim());
      if (res.ok) {
        await saveProviderApiKey('openrouter', orKey.trim());
        setAiConfiguredLabel('OpenRouter');
        setOrKey('');
      }
      setOrResult({ ok: res.ok, text: res.message });
    } catch (err) {
      setOrResult({ ok: false, text: err instanceof Error ? err.message : 'Failed to verify key.' });
    } finally {
      setOrBusy(false);
    }
  };

  const handleConnectNeon = async () => {
    const clean = neonUrl.trim();
    if (!clean) return;
    setNeonBusy(true);
    setNeonResult(null);
    try {
      const test = await testNeonConnection(clean);
      if (!test.ok || !test.neon.connected) {
        setNeonResult({ ok: false, text: test.neon.error || 'Could not reach Neon PostgreSQL.' });
        return;
      }
      await saveNeonCredentials(clean);
      setNeonUrl('');
      setNeonResult({
        ok: true,
        text: `Connected to Neon${test.neon.latencyMs ? ` (${test.neon.latencyMs} ms)` : ''} and synced your account.`,
      });
    } catch (err) {
      setNeonResult({ ok: false, text: err instanceof Error ? err.message : 'Connection failed.' });
    } finally {
      setNeonBusy(false);
    }
  };

  const handleCopyCmd = async () => {
    try {
      await navigator.clipboard.writeText(PC_AGENT_CMD);
      setCopiedCmd(true);
      window.setTimeout(() => setCopiedCmd(false), 2000);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-white/[0.1] bg-[#0B0A10] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-6 py-4">
          <div>
            <p className="text-[12px] text-[#8B86A0]">Step {step + 1} of 2</p>
            <h2 className="mt-0.5 text-[18px] font-semibold text-[#F4F3F8]">
              {step === 0 ? 'Sign in & AI provider' : 'Choose how you want to run VISION'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onClose(true)}
            aria-label="Close setup wizard"
            className="rounded-lg p-1.5 text-[#8B86A0] hover:bg-white/[0.06] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-5 px-6 py-5">
          {step === 0 ? (
            <>
              <div className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.08] bg-[#100F17] p-4">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-medium text-[#F4F3F8]">Google Account</div>
                  <div className="mt-0.5 truncate text-[12px] text-[#8B86A0]">
                    {googleEmail ? `Signed in as ${googleEmail}` : 'Optional · scopes your synced memories'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleGoogleSignIn()}
                  disabled={googleBusy}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#F4F3F8] px-3.5 text-[12.5px] font-medium text-[#09080E] hover:bg-white disabled:opacity-50 whitespace-nowrap"
                >
                  {googleBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {googleEmail ? 'Switch' : 'Sign in'}
                </button>
              </div>
              {googleNote && (
                <p className={`text-[12px] ${googleNote.ok ? 'text-emerald-300' : 'text-red-300'}`}>
                  {googleNote.text}
                </p>
              )}

              <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#100F17] p-4">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13.5px] font-medium text-[#F4F3F8]">AI Provider</span>
                  <span className="text-[12px] text-[#9893AB]">
                    {aiConfiguredLabel ? `Ready: ${aiConfiguredLabel}` : 'Not configured yet'}
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="password"
                    value={orKey}
                    onChange={(e) => setOrKey(e.target.value)}
                    placeholder={aiConfiguredLabel ? 'Optional: replace OpenRouter key' : 'Paste OpenRouter API key (sk-or-...)'}
                    className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#07060B] px-3 py-2 text-[13px] text-[#F4F3F8] placeholder-[#635E75] outline-none focus:border-white/[0.25]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleSaveOpenRouter()}
                    disabled={orBusy || !orKey.trim()}
                    className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.12] px-3.5 text-[12.5px] font-medium text-[#F4F3F8] hover:bg-white/[0.06] disabled:opacity-40 whitespace-nowrap"
                  >
                    {orBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                    Verify &amp; Save
                  </button>
                </div>
                {orResult && (
                  <div className={`flex items-center gap-1.5 text-[12px] ${orResult.ok ? 'text-emerald-300' : 'text-red-300'}`}>
                    {orResult.ok ? <CheckCircle2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                    <span>{orResult.text}</span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                {[
                  { id: 'web' as const, icon: HardDrive, title: 'Web Only', desc: 'Zero setup, local SQLite' },
                  { id: 'neon' as const, icon: Cloud, title: 'Cloud Sync', desc: 'Connect Neon Postgres' },
                  { id: 'desktop' as const, icon: Laptop, title: 'PC Agent', desc: 'Open native Windows apps' },
                ].map((opt) => {
                  const Icon = opt.icon;
                  const active = mode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setMode(opt.id)}
                      className={`rounded-xl border p-3.5 text-left transition-colors ${
                        active
                          ? 'border-red-500/60 bg-red-500/[0.08] text-white'
                          : 'border-white/[0.08] bg-[#100F17] text-[#C8C3D9] hover:border-white/[0.18]'
                      }`}
                    >
                      <Icon className="h-4 w-4 mb-2" />
                      <div className="text-[13px] font-medium">{opt.title}</div>
                      <div className="mt-0.5 text-[11.5px] text-[#8B86A0]">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>

              {mode === 'web' && (
                <p className="rounded-xl border border-white/[0.07] bg-[#100F17] p-4 text-[13px] text-[#A8A1BF]">
                  You&apos;re ready to go. Conversations and memories save locally in SQLite with no database setup required.
                </p>
              )}

              {mode === 'neon' && (
                <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#100F17] p-4">
                  <label className="text-[12.5px] font-medium text-[#E4E1EE]">
                    Neon PostgreSQL URL
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="password"
                      value={neonUrl}
                      onChange={(e) => setNeonUrl(e.target.value)}
                      placeholder="postgresql://user:pass@ep-....neon.tech/neondb?sslmode=require"
                      className="min-w-0 flex-1 rounded-lg border border-white/[0.1] bg-[#07060B] px-3 py-2 text-[13px] text-[#F4F3F8] placeholder-[#635E75] outline-none focus:border-white/[0.25]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleConnectNeon()}
                      disabled={neonBusy || !neonUrl.trim()}
                      className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[#F4F3F8] px-3.5 text-[12.5px] font-medium text-[#09080E] disabled:opacity-40 whitespace-nowrap"
                    >
                      {neonBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                      Connect
                    </button>
                  </div>
                  {neonResult && (
                    <p className={`text-[12px] ${neonResult.ok ? 'text-emerald-300' : 'text-red-300'}`}>
                      {neonResult.text}
                    </p>
                  )}
                </div>
              )}

              {mode === 'desktop' && (
                <div className="space-y-2.5 rounded-xl border border-white/[0.08] bg-[#100F17] p-4">
                  <p className="text-[12.5px] text-[#A8A1BF]">
                    Run this in PowerShell on Windows to enable native app launching (Spotify, VS Code, Chrome, WhatsApp):
                  </p>
                  <div className="flex items-start gap-2 rounded-lg border border-white/[0.08] bg-[#07060B] p-3">
                    <code className="min-w-0 flex-1 break-all font-mono text-[11.5px] text-[#E4E1EE]">
                      {PC_AGENT_CMD}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopyCmd()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-white/[0.12] px-2.5 py-1 text-[11.5px] text-[#E4E1EE] hover:bg-white/[0.06]"
                    >
                      <Copy className="h-3 w-3" />
                      {copiedCmd ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.08] px-6 py-4">
          {step === 0 ? (
            <button
              type="button"
              onClick={() => onClose(true)}
              className="text-[13px] text-[#8B86A0] hover:text-white"
            >
              Skip for now
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setStep(0)}
              className="inline-flex items-center gap-1.5 text-[13px] text-[#A8A1BF] hover:text-white"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
          )}

          {step === 0 ? (
            <button
              type="button"
              onClick={() => setStep(1)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#F4F3F8] px-4 text-[13px] font-medium text-[#09080E] hover:bg-white"
            >
              Next
              <ArrowRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onComplete}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#F4F3F8] px-4 text-[13px] font-medium text-[#09080E] hover:bg-white"
            >
              Finish Setup
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
