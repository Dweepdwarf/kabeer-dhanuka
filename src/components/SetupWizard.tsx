import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Database,
  KeyRound,
  Loader2,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  saveNeonCredentials,
  saveProviderApiKey,
  testNeonConnection,
} from '../services/aiClient';
import {
  auth,
  getCachedGoogleAccessToken,
  signInWithGoogle,
} from '../lib/firebase';
import {
  downloadEncryptedVaultFromDrive,
  testDriveAppDataConnection,
  uploadEncryptedVaultToDrive,
} from '../services/googleDriveVaultClient';
import {
  initVaultV2,
  restoreVaultV2,
  testOpenRouterKeyV2,
} from '../services/phase1Client';
import type { EmotionKey, JarvisSettings } from '../types/jarvis';

interface SetupWizardProps {
  open: boolean;
  settings: JarvisSettings;
  currentEmotion: EmotionKey;
  onUpdateSettings: (patch: Partial<JarvisSettings>) => void;
  onClose: (dismissed: boolean) => void;
  onComplete: () => void;
}

const STEP_TITLES = [
  'Connect your AI provider',
  'Enable NEON cloud memory',
  'Secure your VISION account',
];

export const SetupWizard: React.FC<SetupWizardProps> = ({
  open,
  onClose,
  onComplete,
}) => {
  const [step, setStep] = useState(0);

  // Step 1: OpenRouter API key
  const [orKey, setOrKey] = useState('');
  const [orBusy, setOrBusy] = useState(false);
  const [orResult, setOrResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Step 2: Neon connection string
  const [neonUrl, setNeonUrl] = useState('');
  const [neonBusy, setNeonBusy] = useState(false);
  const [neonResult, setNeonResult] = useState<{ ok: boolean; text: string } | null>(null);

  // Step 3: Google sign-in + AES-256-GCM vault
  const [googleEmail, setGoogleEmail] = useState<string | null>(null);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleResult, setGoogleResult] = useState<{ ok: boolean; text: string } | null>(null);
  const [recoveryPhrase, setRecoveryPhrase] = useState<string | null>(null);
  const [restorePhraseInput, setRestorePhraseInput] = useState('');
  const [hasRemoteVault, setHasRemoteVault] = useState(false);

  useEffect(() => {
    if (!open) return;
    setStep(0);
    setOrResult(null);
    setNeonResult(null);
    setGoogleResult(null);
    setRecoveryPhrase(null);
    setRestorePhraseInput('');
    setGoogleEmail(auth.currentUser?.email ?? null);
  }, [open]);

  if (!open) return null;

  const handleTestOpenRouter = async () => {
    setOrBusy(true);
    setOrResult(null);
    try {
      const res = await testOpenRouterKeyV2(orKey.trim());
      setOrResult({ ok: res.ok, text: res.message });
      if (res.ok && orKey.trim()) {
        await saveProviderApiKey('openrouter', orKey.trim());
      }
    } catch (err) {
      setOrResult({ ok: false, text: err instanceof Error ? err.message : 'Test failed.' });
    } finally {
      setOrBusy(false);
    }
  };

  const handleTestNeon = async () => {
    setNeonBusy(true);
    setNeonResult(null);
    try {
      if (!neonUrl.trim()) {
        setNeonResult({ ok: false, text: 'Enter a Neon Postgres connection string to test.' });
        return;
      }
      const res = await testNeonConnection(neonUrl.trim());
      const ok = Boolean(res.ok && res.neon.connected);
      setNeonResult({
        ok,
        text: ok
          ? `Connected to Neon Postgres successfully${res.neon.latencyMs ? ` (${res.neon.latencyMs} ms)` : ''}.`
          : res.neon.error || 'Connection failed.',
      });
      if (ok) {
        await saveNeonCredentials(neonUrl.trim());
      }
    } catch (err) {
      setNeonResult({ ok: false, text: err instanceof Error ? err.message : 'Connection failed.' });
    } finally {
      setNeonBusy(false);
    }
  };

  const handleGoogleSignInAndTest = async () => {
    setGoogleBusy(true);
    setGoogleResult(null);
    try {
      const cred = await signInWithGoogle();
      setGoogleEmail(cred.user.email ?? 'Signed in');
      const token = getCachedGoogleAccessToken() ?? '';
      const driveTest = await testDriveAppDataConnection(token);
      setHasRemoteVault(driveTest.hasRemoteVault);
      setGoogleResult({ ok: driveTest.ok, text: driveTest.message });
    } catch (err) {
      setGoogleResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Google sign-in failed.',
      });
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleCreateVaultAndUpload = async () => {
    setGoogleBusy(true);
    setGoogleResult(null);
    try {
      const { recoveryPhrase: phrase, encryptedBundle } = await initVaultV2({
        openRouterApiKey: orKey.trim(),
        neonDatabaseUrl: neonUrl.trim(),
      });
      setRecoveryPhrase(phrase);

      const token = getCachedGoogleAccessToken();
      if (token) {
        await uploadEncryptedVaultToDrive(token, encryptedBundle);
        setGoogleResult({
          ok: true,
          text: 'Vault encrypted (AES-256-GCM) and uploaded to Google Drive appDataFolder. Save your one-time recovery phrase below.',
        });
      } else {
        setGoogleResult({
          ok: true,
          text: 'Local AES-256-GCM vault created. Sign in with Google to sync it to Drive appDataFolder.',
        });
      }
    } catch (err) {
      setGoogleResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to create encrypted vault.',
      });
    } finally {
      setGoogleBusy(false);
    }
  };

  const handleRestoreFromDrive = async () => {
    setGoogleBusy(true);
    setGoogleResult(null);
    try {
      const token = getCachedGoogleAccessToken() ?? '';
      if (!token) throw new Error('Sign in with Google first.');
      const bundle = await downloadEncryptedVaultFromDrive(token);
      if (!bundle) throw new Error('No encrypted vault found in Google Drive appDataFolder.');
      await restoreVaultV2({
        recoveryPhrase: restorePhraseInput.trim(),
        encryptedBundle: bundle,
      });
      setGoogleResult({
        ok: true,
        text: 'Encrypted vault downloaded and unlocked successfully.',
      });
    } catch (err) {
      setGoogleResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Vault restore failed.',
      });
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-xl overflow-hidden rounded-3xl border border-red-500/20 bg-[#09090d] shadow-[0_30px_100px_rgba(0,0,0,.65)]">
        <div className="flex items-center justify-between border-b border-white/[0.07] bg-gradient-to-r from-red-950/30 to-transparent px-6 py-5">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[.2em] text-red-300/70">
              VISION INITIALISATION · STEP {step + 1} OF 3
            </div>
            <h2 className="mt-1 text-xl font-semibold tracking-tight text-[#F2F2F5]">{STEP_TITLES[step]}</h2>
          </div>
          <button
            type="button"
            onClick={() => onClose(true)}
            aria-label="Close setup wizard"
            className="rounded-lg p-1.5 text-[#8B8B96] hover:bg-white/[0.06] hover:text-[#F2F2F5]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Step progress bar */}
        <div className="flex gap-1.5 px-6 pt-4">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className={`h-1 flex-1 rounded-full transition-colors ${
                i <= step ? 'bg-[var(--jarvis-accent)]' : 'bg-white/[0.08]'
              }`}
            />
          ))}
        </div>

        <div className="px-6 py-5 space-y-4">
          {step === 0 && (
            <>
              <div className="flex items-start gap-3">
                <KeyRound className="mt-0.5 h-5 w-5 shrink-0 text-[var(--jarvis-accent-soft)]" />
                <p className="text-[13px] text-[#B4B4BE]">
                  Connect the model provider once. VISION stores the credential through its encrypted credential service; Google sign-in is only for account identity and optional encrypted Drive backup.
                </p>
              </div>
              <input
                type="password"
                value={orKey}
                onChange={(e) => setOrKey(e.target.value)}
                placeholder="sk-or-v1-..."
                autoComplete="off"
                className="w-full rounded-lg border border-white/[0.12] bg-[#06060A] px-3.5 py-2.5 font-mono text-[13px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]"
              />
              <button
                type="button"
                disabled={orBusy}
                onClick={() => void handleTestOpenRouter()}
                className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.05] px-4 py-2 text-[12px] font-medium text-[#F2F2F5] hover:bg-white/[0.1] disabled:opacity-50"
              >
                {orBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Test connection
              </button>
              {orResult && (
                <div
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-[12px] ${
                    orResult.ok
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {orResult.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
                  <span>{orResult.text}</span>
                </div>
              )}
            </>
          )}

          {step === 1 && (
            <>
              <div className="flex items-start gap-3">
                <Database className="mt-0.5 h-5 w-5 shrink-0 text-[var(--jarvis-accent-soft)]" />
                <p className="text-[13px] text-[#B4B4BE]">
                  Connect NEON once to enable cloud-backed memory and conversation sync. The connection string is stored through the server credential service, separately from Google authentication.
                </p>
              </div>
              <input
                type="password"
                value={neonUrl}
                onChange={(e) => setNeonUrl(e.target.value)}
                placeholder="postgresql://user:pass@host/db?sslmode=require"
                autoComplete="off"
                className="w-full rounded-lg border border-white/[0.12] bg-[#06060A] px-3.5 py-2.5 font-mono text-[13px] text-[#F2F2F5] outline-none focus:border-[var(--jarvis-accent)]"
              />
              <button
                type="button"
                disabled={neonBusy}
                onClick={() => void handleTestNeon()}
                className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-white/[0.05] px-4 py-2 text-[12px] font-medium text-[#F2F2F5] hover:bg-white/[0.1] disabled:opacity-50"
              >
                {neonBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                Test connection
              </button>
              {neonResult && (
                <div
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-[12px] ${
                    neonResult.ok
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {neonResult.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
                  <span>{neonResult.text}</span>
                </div>
              )}
            </>
          )}

          {step === 2 && (
            <>
              <div className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--jarvis-accent-soft)]" />
                <p className="text-[13px] text-[#B4B4BE]">
                  Sign in with Google (scopes: <span className="font-mono text-[11px]">openid, email, profile, drive.appdata</span>) to back up or restore your AES-256-GCM encrypted vault. Google login does not supply or replace your AI provider or NEON credentials.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={googleBusy}
                  onClick={() => void handleGoogleSignInAndTest()}
                  className="inline-flex items-center gap-2 rounded-lg bg-white px-4 py-2 text-[12px] font-medium text-[#0B0B10] hover:bg-white/90 disabled:opacity-50"
                >
                  {googleBusy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  {googleEmail ? `Test connection (${googleEmail})` : 'Sign in & test connection'}
                </button>
                <button
                  type="button"
                  disabled={googleBusy}
                  onClick={() => void handleCreateVaultAndUpload()}
                  className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-white/[0.05] px-4 py-2 text-[12px] font-medium text-[#F2F2F5] hover:bg-white/[0.1] disabled:opacity-50"
                >
                  Encrypt &amp; Save Vault
                </button>
              </div>

              {hasRemoteVault && (
                <div className="space-y-2 rounded-xl border border-white/[0.08] bg-white/[0.03] p-3">
                  <div className="text-[12px] text-[#D4D4DC]">
                    Existing Drive vault found — restore with your recovery phrase:
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={restorePhraseInput}
                      onChange={(e) => setRestorePhraseInput(e.target.value)}
                      placeholder="12-word recovery phrase"
                      className="flex-1 rounded-lg border border-white/[0.1] bg-[#06060A] px-3 py-1.5 font-mono text-[12px] text-[#F2F2F5] outline-none"
                    />
                    <button
                      type="button"
                      disabled={googleBusy || !restorePhraseInput.trim()}
                      onClick={() => void handleRestoreFromDrive()}
                      className="rounded-lg bg-[var(--jarvis-accent)] px-3 py-1.5 text-[12px] font-medium text-white disabled:opacity-50"
                    >
                      Restore
                    </button>
                  </div>
                </div>
              )}

              {recoveryPhrase && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5">
                  <div className="text-[11px] font-medium uppercase tracking-wider text-amber-200">
                    One-time recovery phrase (save this safely — shown once)
                  </div>
                  <p className="mt-1.5 select-all rounded-lg bg-black/50 p-2.5 font-mono text-[12px] text-amber-100">
                    {recoveryPhrase}
                  </p>
                </div>
              )}

              {googleResult && (
                <div
                  className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-[12px] ${
                    googleResult.ok
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
                  }`}
                >
                  {googleResult.ok ? <CheckCircle2 className="h-4 w-4 shrink-0" /> : <XCircle className="h-4 w-4 shrink-0" />}
                  <span>{googleResult.text}</span>
                </div>
              )}
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-white/[0.07] px-6 py-4">
          <button
            type="button"
            disabled={step === 0}
            onClick={() => setStep((s) => Math.max(0, s - 1))}
            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[12px] text-[#A1A1AA] hover:text-[#F2F2F5] disabled:opacity-30"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back
          </button>

          {step < 2 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(2, s + 1))}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--jarvis-accent)] px-4 py-2 text-[12px] font-medium text-white hover:opacity-90"
            >
              Next <ArrowRight className="h-3.5 w-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={onComplete}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--jarvis-accent)] px-4 py-2 text-[12px] font-medium text-white hover:opacity-90"
            >
              Finish
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
